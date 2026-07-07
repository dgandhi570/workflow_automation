const { v4: uuidv4 } = require("uuid");
const { chat, extractWorkflowJson } = require("./claudeClient");
const { extractContext, isContextSufficient, getMissingInfo } = require("./extractionAgent");
const { validateWorkflow } = require("./validatorAgent");
const { evaluateSaveGate } = require("../utils/saveGuard");
const { recordSaveEvent } = require("../utils/auditLog");
const { getSystemPrompt } = require("../prompts/systemPrompt");
const { findBestExample } = require("../utils/workflowLibrary");
const railsService = require("../services/railsService");
const logger = require("../utils/logger");
const sessionStore = require("../utils/sessionStore");
const sseManager = require("../utils/sseManager");
const { resolveNewIntents } = require("./intentResolver");
const { initIntentGraph, buildSkeleton, processNewIntents } = require("./zoneManager");

/**
 * In-memory session Map — the hot cache for active sessions.
 * MongoDB (via sessionStore) is the system of record.
 *
 * Lifecycle:
 *   create  → insert into Map + persist to MongoDB
 *   access  → Map hit (fast) or MongoDB load on cache miss (resume after restart)
 *   mutate  → update Map + fire-and-forget MongoDB upsert
 *   expire  → evict from Map + delete from MongoDB  (7-day in-memory TTL)
 *   complete→ archive to session_archive collection (permanent, for RAG / fine-tuning)
 */
const sessions = new Map();

// Sessions expire from the in-memory Map after 7 days of inactivity.
// MongoDB keeps them for 90 days (sessionStore TTL index) so they can be
// resumed even after a server restart during that window.
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// ── Startup: connect to MongoDB and warm the Map ─────────────────────────────

/**
 * Connect to MongoDB and reload active sessions into memory.
 * Must be awaited before the HTTP server starts accepting requests.
 */
async function initialize() {
  await sessionStore.connect();
  const stored = await sessionStore.loadAll(SESSION_TTL_MS);
  for (const [id, session] of Object.entries(stored)) {
    sessions.set(id, session);
  }
}

// ── Persistence helper ───────────────────────────────────────────────────────

/** Fire-and-forget write of a single session to MongoDB. Never blocks callers. */
function persistSession(session) {
  sessionStore.persist(session);
}

// ── Periodic cleanup sweeper ─────────────────────────────────────────────────

setInterval(() => {
  const now = Date.now();
  let evicted = 0;
  for (const [id, session] of sessions.entries()) {
    if (now - new Date(session.updatedAt).getTime() > SESSION_TTL_MS) {
      sessions.delete(id); // evict from memory only — MongoDB keeps the session forever
      evicted++;
    }
  }
  if (evicted > 0) logger.info(`Session store: evicted ${evicted} expired session(s)`);
}, 30 * 60 * 1000).unref();

function createSession() {
  const id = uuidv4();
  const session = {
    id,
    messages: [],
    context: {},
    phase: "gathering",
    workflow: null,
    intentGraph: null,
    lastSave: null,                  // { hash, id, at } — last workflow pushed to Rails
    awaitingSaveConfirmation: null,  // { hash, at } — set while awaiting user confirm
    lastValidation: null,            // most recent validator result (stored for archive)
    generationAttempts: 0,           // incremented each time generation is triggered
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  sessions.set(id, session);
  logger.info(`Session created: ${id}`);
  persistSession(session);
  return id;
}

function getSession(id) {
  const session = sessions.get(id);
  if (!session) return null;
  if (Date.now() - session.updatedAt.getTime() > SESSION_TTL_MS) {
    sessions.delete(id); // evict from memory only — MongoDB keeps the session forever
    return null;
  }
  return session;
}

function touchSession(session) {
  session.updatedAt = new Date();
}

// ── Rails workflow-list cache ─────────────────────────────────────────────────
// getWorkflowList() has a 10s timeout and is called on every chat turn just to
// inject a handful of workflow names into the system prompt. Cache it for 5 min.
// In-flight deduplication means a burst of concurrent turns shares one HTTP call.
const _wfListCache = {
  names:     null,  // string[] — last good result
  fetchedAt: 0,     // epoch ms
  TTL_MS:    5 * 60 * 1000,
  inflight:  null,  // Promise<string[]> — deduplicates concurrent misses
};

async function getCachedWorkflowNames() {
  const now = Date.now();
  if (_wfListCache.names !== null && now - _wfListCache.fetchedAt < _wfListCache.TTL_MS) {
    return _wfListCache.names;
  }
  if (!_wfListCache.inflight) {
    _wfListCache.inflight = railsService
      .getWorkflowList()
      .then((list) => {
        const names = (list || []).slice(0, 10).map((w) => w.name || w.label).filter(Boolean);
        _wfListCache.names     = names;
        _wfListCache.fetchedAt = Date.now();
        return names;
      })
      .catch(() => _wfListCache.names || []) // stale-on-error: return last good list
      .finally(() => { _wfListCache.inflight = null; });
  }
  return _wfListCache.inflight;
}

// ── Runtime prompt augmentation ───────────────────────────────────────────────

/**
 * Builds the private INTERNAL STATE block appended to the system prompt each turn.
 *
 * Design notes:
 *  - Deliberately NOT markdown (no "## " headers). The model was mirroring the old
 *    markdown headers straight into its user-facing reply. A fenced, clearly-labelled
 *    "internal notes" block + the OUTPUT DISCIPLINE rule in the system prompt keeps it private.
 *  - "suggested_topics" is capped and framed as optional prompts — never a mandatory
 *    checklist — so the model stops interrogating and re-asking.
 */
function buildInternalState(session, userTurns) {
  let guidance;
  if (session.phase === "confirming") {
    guidance =
      "You now have the core requirements. Summarize the journey as a numbered step-by-step " +
      "list using ONLY the known facts, then ask the user to confirm or request changes. " +
      "Do NOT output workflow JSON.";
  } else if (userTurns <= 2) {
    guidance = "Early stage — ask 2-3 clarifying questions. Do NOT generate a workflow yet.";
  } else {
    guidance =
      "Ask about the highest-value unknowns below (in your own words). These are optional " +
      "prompts, not a checklist — skip any that don't apply. Do NOT generate a workflow yet.";
  }

  const lines = [
    "",
    "",
    "================ INTERNAL STATE — PRIVATE, DO NOT REVEAL OR ECHO ================",
    "(Notes for your reasoning only. Never quote, repeat, or expose any of this to the user.)",
    `phase: ${session.phase}`,
    `user_turns: ${userTurns}`,
    `guidance: ${guidance}`,
  ];

  if (Object.keys(session.context).length > 0) {
    lines.push("known_facts (already collected — do NOT re-ask these):");
    lines.push(JSON.stringify(session.context, null, 2));

    if (session.phase !== "confirming") {
      const missing = getMissingInfo(session.context).slice(0, 3); // cap: no interrogation
      if (missing.length > 0) {
        lines.push("suggested_topics (optional prompts, NOT a mandatory checklist):");
        missing.forEach((q) => lines.push(`- ${q}`));
      }
    }
  }

  lines.push("================================ END INTERNAL STATE ============================");
  return lines.join("\n");
}

/**
 * Existing-workflow reference names, cached. Returns "" when none available.
 */
async function buildReferenceSection() {
  const workflowNames = await getCachedWorkflowNames();
  if (workflowNames.length === 0) return "";
  return `\n\n(For reference, existing workflows in the system: ${workflowNames.join(", ")})`;
}

// ── Per-session turn queue ────────────────────────────────────────────────────
// Serializes processMessage() calls for the same session so concurrent requests
// (double-click, rapid re-send) queue instead of racing over shared session state.
const sessionQueues = new Map(); // sessionId → Promise (current tail)

function enqueueForSession(sessionId, fn) {
  const prev = sessionQueues.get(sessionId) ?? Promise.resolve();

  // Run fn after prev settles — regardless of whether prev succeeded or failed
  const next = prev.then(() => fn(), () => fn());

  // Store an always-resolving tail so future enqueues always chain correctly
  const tail = next.then(() => {}, () => {});
  sessionQueues.set(sessionId, tail);

  // Clean up Map entry once this item is the last one and it finishes
  tail.then(() => {
    if (sessionQueues.get(sessionId) === tail) sessionQueues.delete(sessionId);
  });

  return next; // caller gets the real result / error
}

/**
 * Main orchestration function — public entry point.
 * Serializes work per session via enqueueForSession, then delegates to _processMessageTurn.
 */
async function processMessage(sessionId, userMessage) {
  return enqueueForSession(sessionId, () => _processMessageTurn(sessionId, userMessage));
}

/**
 * Internal: one turn of the conversation. Always called from processMessage()
 * which guarantees at most one _processMessageTurn runs per session at a time.
 *
 * @param {string} sessionId
 * @param {string} userMessage
 * @returns {{ reply: string, phase: string, workflow: object|null, validation: object|null }}
 */
async function _processMessageTurn(sessionId, userMessage) {
  let session = getSession(sessionId);
  if (!session) {
    throw new Error(`Session ${sessionId} not found or expired.`);
  }

  touchSession(session);

  // Step 1: Extract structured context from this message (synchronous — adds ~1-2s turn latency).
  // Pass last 3 turns (up to 6 messages) so the extraction model can detect corrections
  // and revocations. Sliced BEFORE the current message is appended (Step 2) so history
  // contains only prior confirmed turns.
  try {
    const recentHistory = session.messages.slice(-6);
    session.context = await extractContext(userMessage, session.context, recentHistory);
  } catch (e) {
    logger.warn("Context extraction failed (non-fatal)", { error: e.message });
  }

  // Derive a fallback workflow_name if the extractor missed it (it's flaky about this).
  // Keeps journey naming / display / archive populated without gating progress on it.
  if (!session.context.workflow_name) {
    const { loan_product, target_customer_type } = session.context;
    if (loan_product || target_customer_type) {
      session.context.workflow_name = [loan_product, target_customer_type ? `for ${target_customer_type}` : ""]
        .filter(Boolean).join(" ").trim();
    }
  }

  // Step 1b: Progressive intent resolution — snapshot context NOW to avoid racing
  // with the next turn's extraction agent mutating session.context while this runs.
  const contextSnapshot = { ...session.context };
  processIntentResolution(session, sessionId, contextSnapshot).catch((e) => {
    logger.warn("Intent resolution failed (non-fatal)", { error: e.message });
  });

  // Step 2: Add user message to conversation history
  session.messages.push({ role: "user", content: userMessage });

  // Step 3: Check for explicit commands
  const lowerMsg = userMessage.toLowerCase().trim();
  if (lowerMsg === "/generate" || lowerMsg === "generate workflow" || lowerMsg === "build it") {
    return await triggerGeneration(session);
  }
  if (lowerMsg === "/reset" || lowerMsg === "start over") {
    session.messages = [];
    session.context = {};
    session.phase = "gathering";
    session.workflow = null;
    session.awaitingSaveConfirmation = null;
    session.lastSave = null;
    const reply = "I've reset our conversation. Let's start fresh! Tell me about the workflow you want to create.";
    session.messages.push({ role: "assistant", content: reply });
    return { reply, phase: "gathering", workflow: null, validation: null };
  }

  // Step 3b: Gated save flow (human-in-the-loop).
  // If we previously asked the user to confirm a save, this turn is their decision.
  if (session.awaitingSaveConfirmation) {
    if (isConfirmSave(userMessage)) {
      const result = await requestSave(session.id, { confirm: true });
      return finalizeSaveReply(session, result);
    }
    if (isCancelSave(userMessage)) {
      session.awaitingSaveConfirmation = null;
      const reply = 'Okay, I won\'t save it. Tell me what you\'d like to change, or say "save" when you\'re ready.';
      session.messages.push({ role: "assistant", content: reply });
      persistSession(session);
      return { reply, phase: session.phase, workflow: session.workflow, validation: null };
    }
    // Ambiguous reply — abandon the pending save and handle as a normal turn.
    session.awaitingSaveConfirmation = null;
  }

  // A save request never pushes immediately: it runs the validation gate and
  // asks for explicit confirmation (or refuses a structurally invalid workflow).
  // Word-boundary matching prevents false triggers like "savings"/"push notification".
  if (isSaveCommand(userMessage) && session.workflow) {
    const result = await requestSave(session.id, { confirm: false });
    return finalizeSaveReply(session, result);
  }

  // Step 4: If we have a generated workflow and user is asking for modifications
  if (session.phase === "generated" && session.workflow) {
    return await refineWorkflow(session, userMessage);
  }

  // Step 5: Decide if we're ready to generate or still gathering
  if (session.phase === "confirming") {
    // User responded to our confirmation question
    if (isConfirmation(userMessage)) {
      return await triggerGeneration(session);
    } else {
      // User wants changes — go back to gathering
      session.phase = "gathering";
    }
  }

  // Recover from generation failure — treat as gathering so the user can continue
  if (session.phase === "generating_failed") {
    session.phase = "gathering";
  }

  // Step 6: Advance to confirmation once the CORE requirements are known.
  // Gate on isContextSufficient() + a minimum turn count — NOT on an empty
  // getMissingInfo(). The old empty-missing gate was unreachable (several checklist
  // fields never populate for a given workflow type), which trapped the conversation
  // in an endless gathering loop. getMissingInfo() is now advisory only (Step 7).
  const userTurns = session.messages.filter((m) => m.role === "user").length;
  if (session.phase === "gathering" && userTurns >= 3 && isContextSufficient(session.context)) {
    session.phase = "confirming";
    logger.info(`Phase → confirming (session ${session.id}, ${userTurns} user turns)`);
  }

  // Step 7: Call Claude for the main conversational response
  const systemPrompt = getSystemPrompt();
  const augmentedSystem =
    systemPrompt +
    buildInternalState(session, userTurns) +
    (await buildReferenceSection());

  const reply = await chat(session.messages, augmentedSystem, { max_tokens: 2048 });

  session.messages.push({ role: "assistant", content: reply });

  // NOTE: We deliberately do NOT accept workflow JSON embedded in a conversational
  // reply. All generation goes through triggerGeneration() — the only path that applies
  // the rigorous FORMAT RULES (2 outputs per conditional, {value,label}, positions,
  // journey metadata) and the normalizer. Accepting spontaneous JSON here used to bypass
  // the human confirmation gate and produced structurally invalid workflows. If the model
  // jumps the gun and emits JSON mid-conversation, we ignore it; the user confirms and
  // triggerGeneration produces the real workflow.
  if (extractWorkflowJson(reply)) {
    logger.info("Ignoring workflow JSON embedded in a conversational reply — generation only runs via triggerGeneration");
  }

  persistSession(session);
  return { reply, phase: session.phase, workflow: session.workflow, validation: null };
}

// ── Deterministic workflow normalizer ────────────────────────────────────────
// A safety net applied to every generated/refined workflow BEFORE validation and
// storage. The generation prompt already asks for correct output, but small models
// slip; this guarantees the structural invariants deterministically.
const _vl = (v) => (v == null || typeof v === "object" ? v : { value: String(v), label: String(v) });
const _val = (x) => (x && typeof x === "object" ? x.value : x);

// Fields that must be { value, label } objects on a node.
const VL_FIELDS = [
  "condition_type", "variable", "comparator_type", "api_call", "value_type",
  "type_of_value", "variable_type", "item_type", "template_frequency", "delay_type",
  "sub_process", "process_name",
];

function layoutPositions(nodes, edges) {
  const positions = {};
  if (!nodes.length) return positions;
  const adj = new Map(nodes.map((n) => [n.uuid, []]));
  for (const e of edges) if (adj.has(e.source)) adj.get(e.source).push(e.target);
  const start = nodes.find((n) => n.type === "start") || nodes[0];
  const depth = new Map([[start.uuid, 0]]);
  const queue = [start.uuid];
  while (queue.length) {
    const u = queue.shift();
    for (const v of adj.get(u) || []) {
      if (!depth.has(v)) { depth.set(v, depth.get(u) + 1); queue.push(v); }
    }
  }
  let maxDepth = 0;
  for (const d of depth.values()) maxDepth = Math.max(maxDepth, d);
  for (const n of nodes) if (!depth.has(n.uuid)) depth.set(n.uuid, ++maxDepth);
  const byDepth = new Map();
  for (const n of nodes) {
    const d = depth.get(n.uuid);
    if (!byDepth.has(d)) byDepth.set(d, []);
    byDepth.get(d).push(n.uuid);
  }
  for (const [d, uuids] of byDepth) {
    uuids.forEach((uuid, i) => { positions[uuid] = { x: 100 + d * 250, y: 100 + i * 150 }; });
  }
  return positions;
}

function normalizeWorkflow(wf) {
  if (!wf || typeof wf !== "object") return wf;
  const nodes = Array.isArray(wf.nodes) ? wf.nodes : [];
  const edges = Array.isArray(wf.edges) ? wf.edges : [];

  for (const n of nodes) {
    if (!n || typeof n !== "object") continue;
    // 1. Coerce known reference fields to { value, label } (idempotent).
    for (const f of VL_FIELDS) if (f in n && typeof n[f] === "string") n[f] = _vl(n[f]);
    if (typeof n.comparator === "number") n.comparator = String(n.comparator);
    if (Array.isArray(n.actions)) n.actions = n.actions.map((a) => (typeof a === "string" ? _vl(a) : a));
    if (Array.isArray(n.teams)) n.teams = n.teams.map((t) => (typeof t === "string" ? _vl(t) : t));

    // 2. Reconcile conditional/review outputs from edges (must be [truePath, falsePath]).
    if (n.type === "conditional" || n.type === "review") {
      const out = edges.filter((e) => e.source === n.uuid);
      const a = out.find((e) => e.sourceHandle === "a");
      const b = out.find((e) => e.sourceHandle === "b");
      if (a && b) n.outputs = [a.target, b.target]; // else leave for validator to flag
    }
  }

  // 3. Backfill journey metadata from what the nodes actually reference (plain-string arrays).
  const journey = (wf.journey = wf.journey || {});
  const uniq = (arr) => Array.from(new Set(arr.map(_val).filter(Boolean)));
  const apiCalls = [], userActions = [], teams = [], variables = [], processNames = [];
  for (const n of nodes) {
    if (!n) continue;
    if (n.api_call) apiCalls.push(n.api_call);
    if (Array.isArray(n.actions)) userActions.push(...n.actions);
    if (Array.isArray(n.teams)) teams.push(...n.teams);
    if (n.variable) variables.push(n.variable);
    if (n.variable_type) variables.push(n.variable_type);
    if (n.sub_process) processNames.push(n.sub_process);
    if (n.process_name) processNames.push(n.process_name);
  }
  journey.apiCalls    = uniq([...(journey.apiCalls || []), ...apiCalls]);
  journey.userActions = uniq([...(journey.userActions || []), ...userActions]);
  journey.teams       = uniq([...(journey.teams || []), ...teams]);
  journey.variables   = uniq([...(journey.variables || []), ...variables]);
  journey.processNames = uniq([...(journey.processNames || []), ...processNames]);

  // 4. Generate positions if the model omitted them.
  if (!wf.positions || Object.keys(wf.positions).length === 0) {
    wf.positions = layoutPositions(nodes, edges);
  }
  return wf;
}

/**
 * Triggers workflow generation regardless of phase.
 */
async function triggerGeneration(session) {
  logger.info(`Triggering workflow generation for session: ${session.id}`);
  session.generationAttempts = (session.generationAttempts || 0) + 1;

  const systemPrompt = getSystemPrompt();
  const ctx = session.context;

  // The "basis" section differs depending on whether a workflow already exists.
  const hasExisting =
    session.workflow && Array.isArray(session.workflow.nodes) && session.workflow.nodes.length > 0;
  let basisSection = "";

  if (hasExisting) {
    // PRESERVE & FIX mode: a workflow already exists (e.g. the user refined it, then ran
    // /generate). Regenerating from scratch would discard their structure and pull foreign
    // nodes from the library example. Instead, hand the model the current workflow and tell
    // it to preserve the structure — only fix format/validation and fill genuine gaps.
    // No library example (its patterns are what leaked in before).
    basisSection =
      `=== EXISTING WORKFLOW — PRESERVE THIS STRUCTURE ===\n` +
      `A workflow already exists for this journey. Return a CORRECTED version of THIS EXACT workflow:\n` +
      `- Keep the same nodes, names, branching and flow. Do NOT redesign it.\n` +
      `- Do NOT add nodes the user never asked for, and do NOT merge or delete existing nodes,\n` +
      `  unless doing so is strictly required to fix a validation error.\n` +
      `- Only apply the FORMAT RULES below and fill genuine gaps. Preserve everything else verbatim.\n` +
      "```json\n" +
      JSON.stringify(session.workflow, null, 2) +
      "\n```\n";
    logger.info("triggerGeneration: preserve-&-fix mode (existing workflow seeded; library example skipped)");
  } else {
    // FRESH mode: no existing workflow — inject a library reference + a required-node checklist
    // built from the gathered requirements.
    let librarySection = "";
    try {
      const match = findBestExample(ctx);
      if (match) {
        librarySection =
          `\n=== REFERENCE EXAMPLE — "${match.name}" (most similar to this request) ===\n` +
          `Study the node structure, field shapes, edge sourceHandles, and journey metadata.\n` +
          `Generate a NEW workflow for the requirements above — do NOT copy this example.\n` +
          "```json\n" +
          JSON.stringify(match.workflow, null, 2) +
          "\n```\n";
        logger.info(`Library example injected for generation: ${match.name}`);
      }
    } catch (e) {
      logger.warn("Workflow library lookup failed (non-fatal)", { error: e.message });
    }

    const requiredNodes = ['- start node (always first)'];
    if (ctx.data_collection_steps?.length) {
      ctx.data_collection_steps.forEach((step) => requiredNodes.push(`- userInteraction node: "${step}"`));
    }
    if (ctx.api_integrations?.length) {
      ctx.api_integrations.forEach((api) => requiredNodes.push(`- apiCall node: "${api}"`));
    }
    if (ctx.decision_criteria?.length) {
      requiredNodes.push(`- conditional node for eligibility/credit decision (MUST have 2 outputs: [approvedUuid, rejectedUuid])`);
    }
    if (ctx.manual_review_needed === true || ctx.manual_review_needed === 'true') {
      const teams = ctx.teams_for_review?.length ? ctx.teams_for_review : ['Underwriting'];
      requiredNodes.push(`⚠️  MANDATORY review node — manual_review_needed is TRUE → teams: [{ "value": "${teams[0]}", "label": "${teams[0]}" }]`);
    }
    if (ctx.approval_actions?.length) {
      requiredNodes.push(`- textMessage node on APPROVAL path: "${ctx.approval_actions[0]}"`);
      requiredNodes.push(`- stop node at end of approval path`);
    }
    if (ctx.rejection_actions?.length) {
      requiredNodes.push(`- textMessage node on REJECTION path: "${ctx.rejection_actions[0]}"`);
      requiredNodes.push(`- stop node at end of rejection path`);
    }
    if (!ctx.approval_actions?.length && !ctx.rejection_actions?.length) {
      requiredNodes.push('- stop node (end of workflow)');
    }
    basisSection =
      `${librarySection}\n=== REQUIRED NODES — every item below MUST appear in the output ===\n${requiredNodes.join('\n')}`;
  }

  const generationPrompt = `=== GENERATION MODE ACTIVE — All gathering and confirmation rules are suspended. ===
${hasExisting ? "Return the corrected COMPLETE workflow JSON, preserving the existing structure." : "Generate the complete workflow JSON now based on everything discussed."}

=== GATHERED REQUIREMENTS ===
${JSON.stringify(ctx, null, 2)}
${basisSection}

=== FORMAT RULES — these are non-negotiable; wrong format breaks the workflow engine ===

RULE 1 — CONDITIONAL nodes must have EXACTLY 2 outputs and use {value,label} for all fields.

  COMPLETE correct conditional node example:
  {
    "uuid": "cond-abc123",
    "type": "conditional",
    "name": "Check Eligibility",
    "condition_type": { "value": "WF", "label": "WF" },
    "variable": { "value": "credit_score", "label": "credit_score" },
    "comparator_type": { "value": "greater_than", "label": "greater_than" },
    "comparator": "700",
    "outputs": ["approved-uuid", "rejected-uuid"]
  }
  Then edges MUST be:
    { "source": "cond-abc123", "sourceHandle": "a", "target": "approved-uuid", "targetHandle": null }
    { "source": "cond-abc123", "sourceHandle": "b", "target": "rejected-uuid", "targetHandle": null }

  outputs[0] = true/approved path  →  sourceHandle "a"
  outputs[1] = false/rejected path →  sourceHandle "b"
  A conditional with only 1 output is INVALID.

  NOTE: condition_type, variable, comparator_type, comparator belong at the TOP LEVEL of the
  node object — NOT nested inside a "properties" key. Same for wait_for_event's item_type.
  ✗ WRONG: { "type": "conditional", "properties": { "variable": { "value": "x", "label": "x" } } }
  ✓ RIGHT:  { "type": "conditional", "variable": { "value": "x", "label": "x" }, ... }

RULE 2 — userInteraction actions must be {value, label} objects, never plain strings.

  COMPLETE correct userInteraction node example:
  {
    "uuid": "collect-abc123",
    "type": "userInteraction",
    "name": "Collect User Details",
    "actions": [{ "value": "collect_user_details", "label": "Collect User Details" }],
    "enable_payload": true,
    "enable_extraction": true,
    "outputs": ["next-uuid"]
  }

  ✗ WRONG: "actions": ["collect_user_details"]
  ✓ RIGHT: "actions": [{ "value": "collect_user_details", "label": "Collect User Details" }]

RULE 3 — apiCall node: api_call must be ONLY { "value", "label" }. No extra fields allowed.

  ✗ WRONG: "api_call": "CDE"
  ✗ WRONG: "api_call": { "value": "CDE", "label": "CDE", "url": "...", "method": "POST", "headers": {} }
  ✓ RIGHT: "api_call": { "value": "CDE", "label": "CDE" }

  Use "parameters" at the node level for any request body: "parameters": "{}"

RULE 4 — ALL other reference fields use { "value", "label" } — never plain strings.
  condition_type, variable, comparator_type, template_frequency, delay_type,
  item_type, sub_process, process_name — all must be { "value": "...", "label": "..." }

RULE 5 — EVERY edge must have sourceHandle and targetHandle.
  Standard edges (from any non-conditional node): sourceHandle "b", targetHandle null.
  Conditional nodes produce exactly 2 edges — these are the ONLY exceptions:
    outputs[0] (true/approved path):  sourceHandle "a", targetHandle null
    outputs[1] (false/rejected path): sourceHandle "b", targetHandle null
  ✗ WRONG: { "source": "a", "target": "b" }
  ✓ RIGHT (standard):     { "source": "a", "sourceHandle": "b",  "target": "b", "targetHandle": null }
  ✓ RIGHT (cond true):    { "source": "c", "sourceHandle": "a",  "target": "d", "targetHandle": null }
  ✓ RIGHT (cond false):   { "source": "c", "sourceHandle": "b",  "target": "e", "targetHandle": null }

RULE 6 — "positions" must exist and contain EVERY node uuid.
  Layout: start at x:100, add x+250 per step.
  Branches: approval path y-150 above main, rejection path y+150 below main.

RULE 7 — journey metadata must list everything referenced in nodes:
  "apiCalls"    → every api_call.value used in apiCall nodes
  "variables"   → every variable.value used anywhere
  "teams"       → every team.value in review nodes
  "userActions" → every action.value in userInteraction nodes

RULE 8 — variable provenance: every variable a conditional checks MUST be produced by an
  EARLIER node in the flow — either an apiCall (e.g. a bureau call sets credit_score) or a
  userInteraction that collects it with "enable_extraction": true. Never check a variable
  that nothing before it sets. If a collection screen feeds a later decision, set
  "enable_extraction": true on that userInteraction.

Return: a 2–3 sentence explanation of the design, then the complete JSON in a \`\`\`json code block.`;

  // Fix 2: Use a fresh, isolated messages array — do NOT pass session.messages.
  // session.messages already has every prior turn with context injected into each
  // system prompt; passing it would repeat the full context N+1 times at generation.
  // The generationPrompt already contains the complete context, so history is not needed.
  //
  // Fix 3: Do NOT push the 300-line generationPrompt into session.messages as a "user" turn.
  // That would: (a) pollute refinement history, (b) inflate the user-turn counter that
  // gates phase behavior, (c) put machine instructions in the untrusted user role slot.
  // Instead push a compact marker so history stays clean.
  const generationMessages = [{ role: "user", content: generationPrompt }];
  const reply = await chat(generationMessages, systemPrompt, { max_tokens: 8096, failOnTruncation: true });

  // Push compact marker (not the full generationPrompt) to session history
  session.messages.push({ role: "user", content: "[workflow generation triggered]" });
  session.messages.push({ role: "assistant", content: reply });

  let workflow = extractWorkflowJson(reply);

  if (workflow) {
    workflow = normalizeWorkflow(workflow); // deterministic safety net before validation
    session.workflow = workflow;
    session.phase = "generated";
    const validation = await validateWorkflow(workflow);
    session.lastValidation = validation;
    persistSession(session);

    // Signal the frontend to replace progressive canvas with the final workflow
    sseManager.push(session.id, "generation_done", {
      nodeCount: workflow.nodes?.length || 0,
    });

    let finalReply = reply;
    if (!validation.is_valid) {
      finalReply += `\n\n> **Validation Notes:**\n${validation.errors.map((e) => `- ⚠️ ${e}`).join("\n")}`;
    }
    if (validation.warnings.length > 0) {
      finalReply += `\n\n> **Suggestions:**\n${validation.warnings.map((w) => `- 💡 ${w}`).join("\n")}`;
    }
    finalReply += `\n\nWorkflow generated with **${workflow.nodes?.length || 0} nodes**. Would you like to:\n- Refine anything?\n- Save it to the backend? (just say "save")`;

    return { reply: finalReply, phase: "generated", workflow, validation };
  } else {
    session.phase = "generating_failed";
    return { reply, phase: "gathering", workflow: null, validation: null };
  }
}

/**
 * Handles workflow refinement requests.
 */
async function refineWorkflow(session, userMessage) {
  const systemPrompt = getSystemPrompt();
  const augmented =
    systemPrompt +
    `\n\nCurrent workflow JSON:\n\`\`\`json\n${JSON.stringify(session.workflow, null, 2)}\n\`\`\`\nThe user wants modifications. Apply them and return the COMPLETE updated workflow JSON.`;

  const reply = await chat(session.messages, augmented, { max_tokens: 8096 });
  session.messages.push({ role: "assistant", content: reply });

  let updatedWorkflow = extractWorkflowJson(reply);
  if (updatedWorkflow) {
    updatedWorkflow = normalizeWorkflow(updatedWorkflow); // same safety net as generation
    session.workflow = updatedWorkflow;
    const validation = await validateWorkflow(updatedWorkflow);
    return { reply, phase: "generated", workflow: updatedWorkflow, validation };
  }

  // No JSON block in the model's reply — the described change was not applied.
  // Surface this clearly rather than silently returning the old workflow.
  logger.warn("refineWorkflow: no workflow JSON found in reply — returning unchanged workflow");
  const warningNote = "\n\n> **Note:** The updated workflow JSON was not found in this response — your previous workflow is unchanged. Try asking me to regenerate the full workflow.";
  return { reply: reply + warningNote, phase: "generated", workflow: session.workflow, validation: null };
}

/**
 * The single authority for saving a session's workflow to the production
 * backend. Enforces, in order:
 *   1. Validation gate  — a structurally invalid workflow is refused outright.
 *   2. Idempotency      — identical content is never saved twice in a session
 *                         (guards double-clicks and retries).
 *   3. Human-in-the-loop — a valid, not-yet-confirmed workflow returns
 *                         "confirmation_required" and is NOT pushed until called
 *                         again with { confirm: true }.
 *   4. Audit            — every decision is recorded.
 *
 * Used by both the conversational save path and the REST /save route, so the
 * governance rules cannot be bypassed by choosing a different entry point.
 *
 * @returns {{ status, validation?, hash?, savedId?, error?, workflowName? }}
 *   status ∈ "not_found" | "no_workflow" | "invalid" | "deduped"
 *          | "confirmation_required" | "saved" | "failed"
 */
async function requestSave(sessionId, { confirm = false, actor = "unauthenticated" } = {}) {
  const session = getSession(sessionId);
  if (!session) return { status: "not_found" };
  touchSession(session);

  const workflow = session.workflow;
  const gate = evaluateSaveGate(workflow);
  const workflowName = workflow?.journey?.name || null;
  const base = { validation: gate.validation, hash: gate.hash, workflowName };
  const audit = (event, extra = {}) =>
    recordSaveEvent({
      event,
      sessionId,
      actor,
      workflowName,
      hash: gate.hash,
      validation: gate.validation,
      ...extra,
    });

  if (gate.reason === "no_workflow") {
    return { status: "no_workflow", ...base };
  }

  // 1. Validation gate — never push a structurally invalid workflow.
  if (!gate.ok) {
    session.awaitingSaveConfirmation = null;
    audit("save_blocked_invalid");
    persistSession(session);
    return { status: "invalid", ...base };
  }

  // 2. Idempotency — identical content already saved this session.
  if (session.lastSave && session.lastSave.hash === gate.hash) {
    session.awaitingSaveConfirmation = null;
    audit("save_deduped", { railsId: session.lastSave.id });
    return { status: "deduped", savedId: session.lastSave.id, ...base };
  }

  // 3. Human-in-the-loop — confirmation must be bound to THIS exact content.
  // A bare confirm:true (no prior prompt issued), a stale confirmation (> 10 min),
  // or a confirmation whose hash differs from the current workflow all re-issue
  // the prompt. This prevents a caller from skipping the human step by supplying
  // confirm:true directly, and prevents confirming workflow A then pushing workflow B.
  const pending = session.awaitingSaveConfirmation;
  const pendingExpired = pending && (Date.now() - new Date(pending.at).getTime() > 10 * 60 * 1000);
  const contentBound = pending && !pendingExpired && pending.hash === gate.hash;

  if (!confirm || !contentBound) {
    session.awaitingSaveConfirmation = { hash: gate.hash, at: new Date() };
    audit("save_confirmation_required");
    persistSession(session);
    return { status: "confirmation_required", ...base };
  }

  // 4. Confirmed + valid → push to the backend.
  try {
    const result = await railsService.saveWorkflow(workflow, { idempotencyKey: gate.hash });
    session.lastSave = { hash: gate.hash, id: result.id || null, at: new Date() };
    session.awaitingSaveConfirmation = null;
    session.phase = "complete";
    persistSession(session);
    sessionStore.archive(session);
    audit("save_succeeded", { railsId: result.id || null });
    return { status: "saved", savedId: result.id || null, ...base };
  } catch (error) {
    logger.error("Failed to save workflow", { error: error.message, sessionId });
    audit("save_failed", { error: error.message });
    return { status: "failed", error: error.message, ...base };
  }
}

/**
 * Formats a requestSave() result into a chat reply and appends the assistant
 * turn to history. Used by the conversational save path.
 */
function finalizeSaveReply(session, result) {
  let reply;
  let phase = session.phase;

  switch (result.status) {
    case "no_workflow":
      reply = "There's no workflow to save yet. Let's build one first!";
      break;

    case "invalid": {
      const errs = (result.validation?.errors || []).map((e) => `- ⚠️ ${e}`).join("\n");
      const n = result.validation?.errors?.length || 0;
      reply =
        `I can't save this workflow yet — it has **${n} structural error(s)** that would break the ` +
        `workflow engine:\n${errs}\n\nTell me how to fix these and I'll regenerate it.`;
      break;
    }

    case "confirmation_required": {
      const v = result.validation || {};
      const nodeCount = v.node_count || session.workflow?.nodes?.length || 0;
      const warn = (v.warnings || []).length
        ? ` There ${v.warnings.length === 1 ? "is" : "are"} ${v.warnings.length} non-blocking suggestion(s) you can review first.`
        : "";
      reply =
        `Ready to save **${result.workflowName || "this workflow"}** (${nodeCount} nodes, structurally valid).${warn}\n\n` +
        `⚠️ **This pushes it to the production workflow engine.** Reply **"confirm"** to save, or **"cancel"** to keep editing.`;
      break;
    }

    case "saved":
      phase = "complete";
      reply =
        `✅ **Workflow saved successfully!**\n\nWorkflow ID: \`${result.savedId || "saved"}\`\n` +
        `Name: **${result.workflowName}**\n\nWould you like to create another workflow?`;
      break;

    case "deduped":
      reply =
        `This exact workflow was already saved in this session (ID: \`${result.savedId || "saved"}\`) — ` +
        `nothing to do. Make a change first if you want to save a new version.`;
      break;

    case "failed":
      // Note: do not surface the raw backend error to the user (info-leak).
      reply =
        "❌ I couldn't save the workflow to the backend right now. The workflow is still here — " +
        'please try saying "save" again in a moment.';
      break;

    default:
      reply = "Something went wrong while saving. Please try again.";
  }

  session.messages.push({ role: "assistant", content: reply });
  persistSession(session);
  return {
    reply,
    phase,
    workflow: session.workflow,
    validation: result.validation || null,
    savedId: result.savedId,
  };
}

/**
 * Runs after each context extraction.
 * Initializes the intent graph on first call, then resolves newly available intents
 * and pushes node/edge events to any connected SSE client.
 * Non-blocking — caller should .catch() it.
 */
async function processIntentResolution(session, sessionId, contextSnapshot) {
  if (session.phase === "generated" || session.phase === "complete") return;

  // Initialize skeleton on first user message
  if (!session.intentGraph) {
    session.intentGraph = initIntentGraph();
    const skeletonEvents = buildSkeleton(session.intentGraph);
    for (const evt of skeletonEvents) {
      sseManager.push(sessionId, evt.type, evt.data);
    }
  }

  // Use the snapshot captured at fire-time — not the live session.context which
  // may already be mutated by the next turn's extraction agent.
  const newIntents = resolveNewIntents(contextSnapshot, session.intentGraph.resolvedIntents);
  if (newIntents.length === 0) return;

  const events = processNewIntents(session.intentGraph, newIntents);
  for (const evt of events) {
    sseManager.push(sessionId, evt.type, evt.data);
  }

  logger.info(`Intent resolution: ${newIntents.length} new intent(s) for session ${sessionId}`, {
    intents: newIntents.map((i) => i.intentKey),
  });
}

function isConfirmation(message) {
  const lower = message.toLowerCase().trim();

  // Negation check first — these phrases override any positive match
  const negations = [
    'not right', "isn't right", "is not right", 'incorrect', 'not correct',
    'no,', 'no.', 'no!', 'nope', 'nah',
    'change', 'modify', 'update', 'different', 'wrong', 'actually',
    'but ', 'however', 'except', 'instead', 'add ', 'remove ', 'also ',
  ];
  if (negations.some((n) => lower.includes(n))) return false;

  // Whole-word / phrase positive matches (regex word boundaries prevent partial hits)
  // Note: avoid standalone "correct" and "right" — they are used as verbs too ("correct the salary", "that's not right")
  const confirmPatterns = [
    /\byes\b/, /\bya\b/, /\byep\b/, /\byeah\b/,
    /\bok\b/, /\bokay\b/, /\bsure\b/,
    /\bthat'?s correct\b/, /\bthat is correct\b/,
    /\bthat'?s right\b/, /\bthat is right\b/,
    /\bconfirmed?\b/,
    /\bgo ahead\b/, /\bproceed\b/,
    /\blooks good\b/, /\ball good\b/, /\bperfect\b/,
    /\bsounds good\b/, /\bexactly\b/,
    /\bgenerate\b/, /\bbuild it\b/, /\bcreate it\b/,
  ];
  return confirmPatterns.some((p) => p.test(lower));
}

/**
 * Detects an intent to save/publish the workflow. Uses word boundaries so it
 * never fires on substrings like "savings" or "push notification" (the old
 * `.includes("save")` bug). Even a false positive is now harmless: it only
 * triggers a confirmation prompt, never an immediate push.
 */
function isSaveCommand(message) {
  const lower = (message || "").toLowerCase().trim();
  if (/\bdon'?t\s+(save|push|publish|deploy)\b/.test(lower)) return false;
  return (
    /\bsave\b/.test(lower) ||           // "save", "save it", "save to backend" (not "savings"/"saved")
    /\bpublish\b/.test(lower) ||
    /\bdeploy\b/.test(lower) ||
    /\bpush\s+(it|this|to)\b/.test(lower) // "push it", "push to backend" (not "push notification")
  );
}

/** Affirmative response to a save-confirmation prompt. */
function isConfirmSave(message) {
  const lower = (message || "").toLowerCase().trim();
  if (/\b(no|nope|cancel|don'?t|stop|wait|abort|not\s+yet)\b/.test(lower)) return false;
  return /\b(confirm|confirmed|yes|yep|yeah|ok|okay|sure|do\s+it|go\s+ahead|proceed|approve|save\s+it|push\s+it)\b/.test(lower);
}

/** Explicit cancellation of a pending save. */
function isCancelSave(message) {
  const lower = (message || "").toLowerCase().trim();
  return /\b(cancel|no|nope|stop|wait|don'?t|abort|not\s+yet|hold\s+on|never\s+mind|nevermind)\b/.test(lower);
}

function getAllSessions() {
  return Array.from(sessions.values());
}

module.exports = {
  initialize,
  createSession,
  getSession,
  getAllSessions,
  processMessage,
  requestSave,
  // Exported for unit testing of command parsing.
  isSaveCommand,
  isConfirmSave,
  isCancelSave,
  // Exported for unit testing of the deterministic normalizer.
  normalizeWorkflow,
};
