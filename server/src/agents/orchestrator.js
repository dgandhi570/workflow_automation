const { v4: uuidv4 } = require("uuid");
const fs   = require("fs");
const path = require("path");
const { chat, extractWorkflowJson } = require("./claudeClient");
const { extractContext, isContextSufficient, getMissingInfo } = require("./extractionAgent");
const { validateWorkflow } = require("./validatorAgent");
const { getSystemPrompt } = require("../prompts/systemPrompt");
const { findBestExample } = require("../utils/workflowLibrary");
const railsService = require("../services/railsService");
const logger = require("../utils/logger");
const sseManager = require("../utils/sseManager");
const { resolveNewIntents } = require("./intentResolver");
const { initIntentGraph, buildSkeleton, processNewIntents } = require("./zoneManager");

/**
 * In-memory session store backed by a JSON file for persistence across restarts.
 * File: server/data/sessions.json  (auto-created, git-ignored)
 */
const sessions = new Map();

const SESSION_TTL_MS  = 7 * 24 * 60 * 60 * 1000; // 7 days
const SESSIONS_FILE   = path.join(__dirname, "../../data/sessions.json");
let   _saveTimer      = null;

// ── Persistence: load ────────────────────────────────────────────────────────

function loadSessions() {
  try {
    if (!fs.existsSync(SESSIONS_FILE)) return;
    const raw  = fs.readFileSync(SESSIONS_FILE, "utf8");
    const data = JSON.parse(raw);
    const now  = Date.now();
    let loaded = 0;

    for (const [id, session] of Object.entries(data)) {
      // Skip sessions that have already expired
      const updatedAt = new Date(session.updatedAt).getTime();
      if (now - updatedAt > SESSION_TTL_MS) continue;

      // Restore Date objects (JSON.parse turns them into strings)
      session.createdAt = new Date(session.createdAt);
      session.updatedAt = new Date(session.updatedAt);
      sessions.set(id, session);
      loaded++;
    }

    if (loaded > 0) logger.info(`Session store: loaded ${loaded} session(s) from disk`);
  } catch (e) {
    logger.warn("Session store: could not load from disk", { error: e.message });
  }
}

// ── Persistence: save (debounced — max 1 write per 3 s) ─────────────────────

function scheduleSave() {
  if (_saveTimer) clearTimeout(_saveTimer);
  _saveTimer = setTimeout(saveSessions, 3000);
}

function saveSessions() {
  try {
    const dir = path.dirname(SESSIONS_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    const data = {};
    for (const [id, session] of sessions.entries()) {
      data[id] = session;
    }
    fs.writeFileSync(SESSIONS_FILE, JSON.stringify(data, null, 2), "utf8");
  } catch (e) {
    logger.warn("Session store: could not save to disk", { error: e.message });
  }
}

// Load persisted sessions immediately on startup
loadSessions();

function createSession() {
  const id = uuidv4();
  sessions.set(id, {
    id,
    messages: [],
    context: {},
    phase: "gathering",
    workflow: null,
    intentGraph: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  logger.info(`Session created: ${id}`);
  scheduleSave();
  return id;
}

function getSession(id) {
  const session = sessions.get(id);
  if (!session) return null;
  // Check TTL
  if (Date.now() - session.updatedAt.getTime() > SESSION_TTL_MS) {
    sessions.delete(id);
    return null;
  }
  return session;
}

function touchSession(session) {
  session.updatedAt = new Date();
}

/**
 * Main orchestration function.
 * Handles one turn of the conversation.
 *
 * @param {string} sessionId
 * @param {string} userMessage
 * @returns {{ reply: string, phase: string, workflow: object|null, validation: object|null }}
 */
async function processMessage(sessionId, userMessage) {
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

  // Step 1b: Progressive intent resolution — build nodes on canvas incrementally via SSE
  processIntentResolution(session, sessionId).catch((e) => {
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
    const reply = "I've reset our conversation. Let's start fresh! Tell me about the workflow you want to create.";
    session.messages.push({ role: "assistant", content: reply });
    return { reply, phase: "gathering", workflow: null, validation: null };
  }
  if ((lowerMsg.includes("save") || lowerMsg.includes("push")) && session.workflow) {
    return await saveWorkflow(session);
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

  // Step 6: Check if we have enough context to move to confirmation
  // Require at least 6 messages (3 user + 3 assistant turns) before allowing auto-confirm
  if (session.phase === "gathering" && isContextSufficient(session.context) && session.messages.length >= 6) {
    const missing = getMissingInfo(session.context);
    if (missing.length === 0) {
      session.phase = "confirming";
    }
  }

  // Step 7: Call Claude for the main conversational response
  const systemPrompt = getSystemPrompt();
  let augmentedSystem = systemPrompt;

  // Inject current phase so the model knows where it is
  const userTurns = session.messages.filter((m) => m.role === "user").length;
  augmentedSystem += `\n\n## CURRENT CONVERSATION STATE:\n- Phase: ${session.phase}\n- User turns so far: ${userTurns}\n- ${userTurns <= 2 ? "⚠️ EARLY STAGE: You MUST ask clarifying questions. Do NOT generate JSON yet." : "Continue gathering missing information or confirm before generating."}`;

  // Inject extracted context as a hint to Claude
  if (Object.keys(session.context).length > 0) {
    augmentedSystem += `\n\n## CONTEXT COLLECTED SO FAR (do not repeat back, just use internally):\n${JSON.stringify(session.context, null, 2)}`;
    // Surface missing fields so the model knows what to ask about
    const missing = getMissingInfo(session.context);
    if (missing.length > 0) {
      augmentedSystem += `\n\n## STILL MISSING (ask about these):\n${missing.map((q) => `- ${q}`).join("\n")}`;
    }
  }

  // Inject existing workflows from Rails if available (for pattern learning)
  try {
    const existingWorkflows = await railsService.getWorkflowList();
    if (existingWorkflows && existingWorkflows.length > 0) {
      const names = existingWorkflows.slice(0, 10).map((w) => w.name || w.label).filter(Boolean);
      augmentedSystem += `\n\n## EXISTING WORKFLOWS IN THE SYSTEM (for reference):\n${names.join(", ")}`;
    }
  } catch (e) {
    // Non-fatal
  }

  const reply = await chat(session.messages, augmentedSystem, { max_tokens: 2048 });

  session.messages.push({ role: "assistant", content: reply });

  // Check if Claude's reply contains a workflow JSON
  // Only accept it if we've had enough conversation (at least 3 user turns) to prevent premature generation
  const userTurnCount = session.messages.filter((m) => m.role === "user").length;
  const embeddedWorkflow = extractWorkflowJson(reply);
  if (embeddedWorkflow && embeddedWorkflow.nodes && embeddedWorkflow.journey && userTurnCount >= 3) {
    logger.info("Workflow JSON detected in Claude response");
    session.workflow = embeddedWorkflow;
    session.phase = "generated";
    const validation = await validateWorkflow(embeddedWorkflow);
    return { reply, phase: "generated", workflow: embeddedWorkflow, validation };
  } else if (embeddedWorkflow && userTurnCount < 3) {
    logger.info("Premature workflow JSON detected — ignoring, still in gathering phase");
  }

  scheduleSave();
  return { reply, phase: session.phase, workflow: session.workflow, validation: null };
}

/**
 * Triggers workflow generation regardless of phase.
 */
async function triggerGeneration(session) {
  logger.info(`Triggering workflow generation for session: ${session.id}`);

  const systemPrompt = getSystemPrompt();
  const ctx = session.context;

  // Find the most relevant production workflow from the library and inject it
  // as a concrete structural reference. Non-fatal — generation proceeds without it.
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

  // Build an explicit required-node checklist from what was gathered
  const requiredNodes = ['- start node (always first)'];
  if (ctx.data_collection_steps?.length) {
    ctx.data_collection_steps.forEach((step) =>
      requiredNodes.push(`- userInteraction node: "${step}"`)
    );
  }
  if (ctx.api_integrations?.length) {
    ctx.api_integrations.forEach((api) =>
      requiredNodes.push(`- apiCall node: "${api}"`)
    );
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

  const generationPrompt = `=== GENERATION MODE ACTIVE — All gathering and confirmation rules are suspended. ===
Generate the complete workflow JSON now based on everything discussed.

=== GATHERED REQUIREMENTS ===
${JSON.stringify(ctx, null, 2)}
${librarySection}
=== REQUIRED NODES — every item below MUST appear in the output ===
${requiredNodes.join('\n')}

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
  const reply = await chat(generationMessages, systemPrompt, { max_tokens: 8096 });

  // Push compact marker (not the full generationPrompt) to session history
  session.messages.push({ role: "user", content: "[workflow generation triggered]" });
  session.messages.push({ role: "assistant", content: reply });

  const workflow = extractWorkflowJson(reply);

  if (workflow) {
    session.workflow = workflow;
    session.phase = "generated";
    const validation = await validateWorkflow(workflow);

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

  const updatedWorkflow = extractWorkflowJson(reply);
  if (updatedWorkflow) {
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
 * Saves the generated workflow to the Rails backend.
 */
async function saveWorkflow(session) {
  if (!session.workflow) {
    return {
      reply: "No workflow to save yet. Let's build one first!",
      phase: session.phase,
      workflow: null,
      validation: null,
    };
  }

  try {
    const result = await railsService.saveWorkflow(session.workflow);
    session.phase = "complete";
    const reply = `✅ **Workflow saved successfully!**\n\nWorkflow ID: \`${result.id || "saved"}\`\nName: **${session.workflow.journey?.name}**\n\nYou can now open it in the workflow editor. Would you like to create another workflow?`;
    session.messages.push({ role: "assistant", content: reply });
    return { reply, phase: "complete", workflow: session.workflow, validation: null, savedId: result.id };
  } catch (error) {
    logger.error("Failed to save workflow", { error: error.message });
    const reply = `❌ Failed to save workflow: ${error.message}\n\nThe workflow JSON is still available above. You can manually import it.`;
    return { reply, phase: "generated", workflow: session.workflow, validation: null };
  }
}

/**
 * Runs after each context extraction.
 * Initializes the intent graph on first call, then resolves newly available intents
 * and pushes node/edge events to any connected SSE client.
 * Non-blocking — caller should .catch() it.
 */
async function processIntentResolution(session, sessionId) {
  if (session.phase === "generated" || session.phase === "complete") return;

  // Initialize skeleton on first user message
  if (!session.intentGraph) {
    session.intentGraph = initIntentGraph();
    const skeletonEvents = buildSkeleton(session.intentGraph);
    for (const evt of skeletonEvents) {
      sseManager.push(sessionId, evt.type, evt.data);
    }
  }

  // Resolve intents that have new context values since last call
  const newIntents = resolveNewIntents(session.context, session.intentGraph.resolvedIntents);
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

function getAllSessions() {
  return Array.from(sessions.values());
}

module.exports = {
  createSession,
  getSession,
  getAllSessions,
  processMessage,
};
