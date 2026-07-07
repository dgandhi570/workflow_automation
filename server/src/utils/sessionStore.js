const { MongoClient } = require("mongodb");
const logger = require("./logger");

const MONGO_URI     = process.env.MONGO_URI     || "mongodb://localhost:27017";
const DB_NAME       = process.env.MONGO_DB_NAME || "yabx_workflow";

// Two collections:
//   sessions        — all sessions, kept forever (no TTL)
//   session_archive — completed workflows; permanent; enriched for RAG + fine-tuning
const COL_SESSIONS = "sessions";
const COL_ARCHIVE  = "session_archive";

let db     = null;
let _ready = false;

// ── Connection ────────────────────────────────────────────────────────────────

async function connect() {
  try {
    const client = new MongoClient(MONGO_URI, {
      serverSelectionTimeoutMS: 5000,
      connectTimeoutMS: 10_000,
    });
    await client.connect();
    db = client.db(DB_NAME);

    // Plain index on updatedAt for efficient queries (no TTL — sessions kept forever)
    await db.collection(COL_SESSIONS).createIndex(
      { updatedAt: 1 },
      { background: true, name: "sessions_updated_at" }
    );

    // Indexes on archive for the future ML/RAG queries
    await db.collection(COL_ARCHIVE).createIndex(
      { "context.loan_product": 1, completedAt: -1 },
      { background: true, sparse: true, name: "archive_loan_product" }
    );
    await db.collection(COL_ARCHIVE).createIndex(
      { qualityScore: 1, workflowSaved: 1 },
      { background: true, name: "archive_quality" }
    );

    _ready = true;
    logger.info(`MongoDB: connected — db="${DB_NAME}"`);
    return true;
  } catch (e) {
    logger.warn("MongoDB: connection failed — sessions will only live in-memory (restart = data loss)", {
      error: e.message,
      uri: MONGO_URI.replace(/:\/\/.*@/, "://***@"), // redact credentials
    });
    return false;
  }
}

function isReady() {
  return _ready;
}

// ── Load ──────────────────────────────────────────────────────────────────────

/**
 * Load all sessions that are still within the in-memory TTL into a plain object
 * { [sessionId]: sessionObject }. Called once at startup to warm the Map.
 */
async function loadAll(inMemoryTtlMs) {
  if (!_ready) return {};
  try {
    const cutoff = new Date(Date.now() - inMemoryTtlMs);
    const docs   = await db.collection(COL_SESSIONS).find({ updatedAt: { $gte: cutoff } }).toArray();
    const result = {};
    for (const { _id, ...rest } of docs) {
      // Restore Date objects serialised as strings by BSON round-trip
      result[_id] = {
        ...rest,
        id:        _id,
        createdAt: new Date(rest.createdAt),
        updatedAt: new Date(rest.updatedAt),
      };
    }
    logger.info(`MongoDB: loaded ${docs.length} session(s) into memory`);
    return result;
  } catch (e) {
    logger.warn("MongoDB: loadAll failed — starting with empty session store", { error: e.message });
    return {};
  }
}

// ── Write-through ─────────────────────────────────────────────────────────────

/**
 * Persist a single session. Strips intentGraph (ephemeral progressive-build
 * state — large, meaningless after the generation turn ends).
 * Fire-and-forget: never awaited by callers so it never blocks the request path.
 */
function persist(session) {
  if (!_ready) return;
  // eslint-disable-next-line no-unused-vars
  const { intentGraph, ...doc } = session; // intentGraph is ephemeral — don't store
  db.collection(COL_SESSIONS)
    .replaceOne({ _id: session.id }, { _id: session.id, ...doc }, { upsert: true })
    .catch((e) => logger.warn("MongoDB: persist failed", { sessionId: session.id, error: e.message }));
}

// ── Archive (permanent, training-ready) ──────────────────────────────────────

/**
 * Write an enriched, permanent record of a completed session to session_archive.
 * Called once when a workflow is successfully saved to the Rails backend.
 *
 * Schema is designed for future use as:
 *   - Fine-tuning dataset: (turns + context) → workflow
 *   - RAG corpus: embeddingText → top-k retrieval at generation time
 *   - Analytics: qualityScore, loan_product, api_integrations distributions
 *
 * The `embedding` field is null for now; populate it with a background job
 * once you add an embedding model (e.g., text-embedding-3-small or nomic-embed).
 */
function archive(session) {
  if (!_ready) return;

  const doc = {
    _id:          session.id,
    status:       "complete",
    completedAt:  new Date(),
    createdAt:    session.createdAt,

    // ── Conversation (fine-tuning gold) ───────────────────────────────────
    turns: session.messages
      .filter((m) => m.role === "user" || m.role === "assistant")
      .map((m) => ({ role: m.role, content: m.content })),
    turnCount: session.messages.filter((m) => m.role === "user").length,

    // ── Structured requirements (RAG query surface) ───────────────────────
    context: session.context,

    // ── Generated workflow (fine-tuning target) ───────────────────────────
    workflow:         session.workflow,
    workflowSaved:    !!(session.lastSave?.id),
    railsWorkflowId:  session.lastSave?.id || null,

    // ── Quality signals (filter training data on these) ───────────────────
    qualityScore:        session.lastValidation?.quality_score  || null,
    validationErrors:    session.lastValidation?.errors         || [],
    validationWarnings:  session.lastValidation?.warnings       || [],
    generationAttempts:  session.generationAttempts             || 1,

    // ── RAG retrieval text ─────────────────────────────────────────────────
    // A background job should embed this string and write the result into `embedding`.
    embeddingText: _buildEmbeddingText(session.context, session.workflow),
    embedding:     null, // placeholder — populate via background embedding job
  };

  db.collection(COL_ARCHIVE)
    .replaceOne({ _id: session.id }, doc, { upsert: true })
    .then(() => logger.info("MongoDB: session archived", { sessionId: session.id }))
    .catch((e) => logger.warn("MongoDB: archive failed", { sessionId: session.id, error: e.message }));
}

function _buildEmbeddingText(context = {}, workflow = {}) {
  return [
    context.workflow_name,
    context.loan_product,
    context.target_customer_type,
    ...(context.api_integrations   || []),
    ...(context.teams_for_review   || []),
    ...(context.sub_processes      || []),
    workflow?.journey?.name,
    workflow?.journey?.targetType,
  ].filter(Boolean).join(" ").toLowerCase();
}

module.exports = { connect, isReady, loadAll, persist, archive };
