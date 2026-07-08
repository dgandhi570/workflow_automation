/**
 * Workflow-Spec IR (Intermediate Representation)
 * ------------------------------------------------
 * The ordered, branch-aware, evidence-grounded representation of a customer journey.
 * This is the single source of truth between the Planner (NL → IR) and the deterministic
 * Compiler (IR → nodes/edges). It captures what the old flat "context bag" could not:
 * sequence, branches, conditions, and per-step provenance.
 *
 * The schema below is written to satisfy Groq's STRICT Structured Outputs rules:
 *   - every property listed in "required"
 *   - "additionalProperties": false everywhere
 *   - optionality expressed as nullable unions (e.g. ["string", "null"]), not omitted keys
 * so a strict-capable model (gpt-oss-120b) guarantees a schema-valid object via constrained decoding.
 */

// Step "kinds" and the node type each compiles to (see compileWorkflow.js):
//   start         → start
//   stop          → stop
//   api_call      → apiCall
//   collect_screen→ userInteraction (Tetris data screen)
//   branch        → conditional (2 outputs)
//   message       → textMessage (screen/notification)
//   review        → review (manual human review, 2 outputs)
const STEP_KINDS = ["start", "stop", "api_call", "collect_screen", "branch", "message", "review"];
const TARGET_TYPES = ["Customer", "Lead", "Application"];

const STEP_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    id: { type: "string", description: "Unique id for this step, referenced by next/on_true/on_false." },
    kind: { type: "string", enum: STEP_KINDS },
    // api_call
    service: { type: ["string", "null"], description: "For api_call: the backend/service, e.g. LMS, Tetris, Scoring." },
    operation: { type: ["string", "null"], description: "For api_call: the operation name, e.g. check_consent, disburse_loan." },
    // collect_screen
    template: { type: ["string", "null"], description: "For collect_screen: the Tetris template/screen name, e.g. 'Personal Details'." },
    // message
    text: { type: ["string", "null"], description: "For message: the text shown to the customer." },
    // review
    teams: { type: ["array", "null"], items: { type: "string" }, description: "For review: team names that perform the review." },
    // branch
    condition_variable: { type: ["string", "null"], description: "For branch: the variable evaluated." },
    condition_operator: { type: ["string", "null"], description: "For branch: one of == != > < >= <= (or 'is true'/'is false')." },
    condition_value: { type: ["string", "null"], description: "For branch: the value compared against (use 'true'/'false' for boolean gates)." },
    // data flow
    produces: { type: "array", items: { type: "string" }, description: "Variables this step sets (empty array if none)." },
    // control flow
    next: { type: ["string", "null"], description: "id of the next step for linear steps (null for branch/stop)." },
    on_true: { type: ["string", "null"], description: "For branch: id of the step when the condition is TRUE/approved." },
    on_false: { type: ["string", "null"], description: "For branch: id of the step when the condition is FALSE/rejected." },
    // provenance (anti-hallucination)
    evidence: { type: "string", description: "The user statement/turn that justifies this step. Every step MUST cite one." },
  },
  required: [
    "id", "kind", "service", "operation", "template", "text", "teams",
    "condition_variable", "condition_operator", "condition_value",
    "produces", "next", "on_true", "on_false", "evidence",
  ],
};

const IR_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    name: { type: "string", description: "Short human-readable journey name." },
    target_type: { type: "string", enum: TARGET_TYPES },
    variables: { type: "array", items: { type: "string" }, description: "All workflow variables used across steps." },
    steps: { type: "array", items: STEP_SCHEMA },
  },
  required: ["name", "target_type", "variables", "steps"],
};

/**
 * Lightweight runtime validator — a defense layer independent of the model's schema adherence.
 * Returns { ok, errors }. Structural coherence only (referential integrity + start/stop presence);
 * it does NOT judge business correctness (that's the verifier).
 */
function validateIR(ir) {
  const errors = [];
  if (!ir || typeof ir !== "object") return { ok: false, errors: ["IR is not an object"] };
  if (!Array.isArray(ir.steps) || ir.steps.length === 0) return { ok: false, errors: ["IR has no steps"] };

  const ids = new Set();
  for (const s of ir.steps) {
    if (!s || typeof s !== "object") { errors.push("A step is not an object"); continue; }
    if (!s.id) errors.push("A step is missing 'id'");
    if (ids.has(s.id)) errors.push(`Duplicate step id: ${s.id}`);
    ids.add(s.id);
    if (!STEP_KINDS.includes(s.kind)) errors.push(`Step "${s.id}" has invalid kind: ${s.kind}`);
  }

  const has = (id) => id == null || ids.has(id);
  for (const s of ir.steps) {
    if (s.kind === "branch") {
      if (!s.condition_variable) errors.push(`Branch "${s.id}" missing condition_variable`);
      if (!has(s.on_true)) errors.push(`Branch "${s.id}" on_true points to unknown step: ${s.on_true}`);
      if (!has(s.on_false)) errors.push(`Branch "${s.id}" on_false points to unknown step: ${s.on_false}`);
    } else if (s.kind !== "stop") {
      if (!has(s.next)) errors.push(`Step "${s.id}" next points to unknown step: ${s.next}`);
    }
    if (s.kind === "api_call" && !s.operation && !s.service) {
      errors.push(`api_call "${s.id}" has neither service nor operation`);
    }
    if (s.kind === "collect_screen" && !s.template) {
      errors.push(`collect_screen "${s.id}" missing template`);
    }
  }

  const kinds = ir.steps.map((s) => s.kind);
  if (!kinds.includes("start")) errors.push("IR has no 'start' step");
  if (!kinds.includes("stop")) errors.push("IR has no 'stop' step");

  return { ok: errors.length === 0, errors };
}

module.exports = { IR_JSON_SCHEMA, STEP_KINDS, TARGET_TYPES, validateIR };
