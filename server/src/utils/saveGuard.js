const crypto = require("crypto");
const { localValidate } = require("../agents/validatorAgent");

/**
 * saveGuard.js
 *
 * The single, shared authority for deciding whether a workflow may be saved to
 * the production backend. Both the conversational save path (orchestrator) and
 * the REST /save route run through `evaluateSaveGate` so the rules cannot be
 * bypassed by hitting a different entry point.
 *
 * Blocking criterion = STRUCTURAL validity (localValidate). AI semantic
 * warnings are advisory and never block a save.
 */

/**
 * Deterministic JSON serialization (keys sorted recursively) so the same
 * logical workflow always hashes identically regardless of key insertion order.
 */
function stableStringify(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(",")}}`;
}

/** Content hash of a workflow — used as the idempotency key for saves. */
function hashWorkflow(workflow) {
  return crypto.createHash("sha256").update(stableStringify(workflow)).digest("hex");
}

/**
 * Evaluate the save gate for a workflow.
 * @returns {{ ok: boolean, reason: string, hash: string|null, validation: object }}
 *   reason ∈ "valid" | "invalid" | "no_workflow"
 */
function evaluateSaveGate(workflow) {
  if (!workflow || typeof workflow !== "object") {
    return {
      ok: false,
      reason: "no_workflow",
      hash: null,
      validation: { is_valid: false, errors: ["No workflow provided."], warnings: [], node_count: 0 },
    };
  }

  const validation = localValidate(workflow);
  return {
    ok: validation.is_valid,
    reason: validation.is_valid ? "valid" : "invalid",
    hash: hashWorkflow(workflow),
    validation,
  };
}

module.exports = { evaluateSaveGate, hashWorkflow, stableStringify };
