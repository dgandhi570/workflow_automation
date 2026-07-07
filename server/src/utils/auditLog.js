const fs = require("fs");
const path = require("path");
const logger = require("./logger");

/**
 * auditLog.js
 *
 * Append-only audit trail for workflow save attempts. Because the system pushes
 * AI-generated workflows into a production lending engine, every save decision
 * — blocked / confirmation-required / succeeded / failed / deduped — must leave
 * a durable record of WHAT workflow, by WHOM, WHEN, and with what validation
 * outcome.
 *
 * Stored as JSON-lines under server/data/audit/ (git-ignored) and mirrored to
 * the structured logger. Logging is best-effort: a failure here must never
 * block or break a save.
 *
 * NOTE: `actor` is currently "unauthenticated" until authn/authz lands (P0 #1);
 * the field exists now so the audit record is ready to carry real identity.
 */

const AUDIT_DIR = path.join(__dirname, "../../data/audit");
const AUDIT_FILE = path.join(AUDIT_DIR, "save-audit.jsonl");

const SAVE_EVENTS = new Set([
  "save_blocked_invalid",
  "save_confirmation_required",
  "save_succeeded",
  "save_failed",
  "save_deduped",
]);

/**
 * @param {object} e
 * @param {string} e.event       one of SAVE_EVENTS
 * @param {string} [e.sessionId]
 * @param {string} [e.actor]
 * @param {string} [e.workflowName]
 * @param {string} [e.hash]       workflow content hash (idempotency key)
 * @param {object} [e.validation] structural validation result
 * @param {string} [e.railsId]    backend id on success/dedup
 * @param {string} [e.error]      error message on failure (server-side only)
 */
function recordSaveEvent(e = {}) {
  if (!SAVE_EVENTS.has(e.event)) {
    logger.warn(`auditLog: unknown save event "${e.event}"`);
  }

  const v = e.validation || {};
  const entry = {
    at: new Date().toISOString(),
    event: e.event,
    sessionId: e.sessionId || null,
    actor: e.actor || "unauthenticated",
    workflowName: e.workflowName || null,
    hash: e.hash || null,
    railsId: e.railsId ?? null,
    validation: {
      is_valid: v.is_valid ?? null,
      errors: v.errors || [],
      warnings: v.warnings || [],
      node_count: v.node_count ?? null,
    },
    error: e.error || null,
  };

  // Always surface to the structured logger (stdout / aggregators).
  logger.info(`save-audit: ${entry.event}`, {
    sessionId: entry.sessionId,
    actor: entry.actor,
    workflowName: entry.workflowName,
    hash: entry.hash ? entry.hash.slice(0, 12) : null,
    railsId: entry.railsId,
    valid: entry.validation.is_valid,
  });

  try {
    if (!fs.existsSync(AUDIT_DIR)) fs.mkdirSync(AUDIT_DIR, { recursive: true });
    fs.appendFileSync(AUDIT_FILE, JSON.stringify(entry) + "\n", "utf8");
  } catch (err) {
    logger.warn("auditLog: could not persist audit entry", { error: err.message });
  }

  return entry;
}

module.exports = { recordSaveEvent, AUDIT_FILE };
