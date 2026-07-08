/**
 * Planner Agent — natural-language conversation → Workflow-Spec IR.
 * ------------------------------------------------
 * Reads the FULL transcript (the ground truth) and emits an ordered, branch-aware,
 * evidence-grounded IR via Groq strict Structured Outputs. It deliberately does NOT read
 * the flat extracted context — that bag is where hallucinations (phantom age/KYC/amount)
 * and the loss of sequence/branches happened. The transcript is authoritative.
 */
const { chatSchema, chatJson } = require("./claudeClient");
const { IR_JSON_SCHEMA, validateIR } = require("../ir/workflowSpecSchema");
const logger = require("../utils/logger");

const PLANNER_MODEL = "openai/gpt-oss-120b"; // strict-schema capable

const PLANNER_SYSTEM = `You are the Planner for a multi-partner loan/customer-journey platform (Yabx).
Convert a requirements CONVERSATION into a precise Workflow-Spec IR — an ordered, branch-aware plan.
A separate deterministic compiler turns your IR into the final node/edge JSON, so your ONLY job is to
capture the flow correctly and completely. Do not produce node JSON — produce the IR.

## PLATFORM MODEL
- APIs (LMS / Tetris / Scoring / third-party) are "api_call" steps with a service + operation.
- Customer data is collected via named Tetris screens/templates → "collect_screen" steps.
- Decisions/gates (consent given? eligible? score>X?) are "branch" steps.
- On-screen messages / notifications to the customer are "message" steps.
- Human review is a "review" step (2 outcomes).
- The journey begins with a single "start" step and every path must end at a "stop" step.

## HOW TO MODEL COMMON PATTERNS
- "call API X, if it passes do A else B": an api_call step that PRODUCES a variable, then a
  branch step on that variable (on_true → A, on_false → B).
- Boolean gates (consent/eligibility that return true/false): branch with condition_operator "=="
  and condition_value "true".
- A rejection/decline path must show the customer a message, then reach a stop.
- Linear steps use "next"; branch/review use on_true/on_false; stop has no next.

## GROUNDING RULES (CRITICAL — prevents hallucinated workflows)
- Build the plan ONLY from what the USER explicitly asked for. Every step's "evidence" field MUST
  quote or reference the specific user statement that justifies it.
- The ASSISTANT's suggestions/examples in the transcript are NOT requirements. Do not add a step
  (e.g. a KYC check, a credit-score threshold, an age check, a loan amount) unless the USER asked for it.
- Never invent numeric criteria (ages, salaries, amounts, thresholds) the user did not state.
- If eligibility is delegated to an API returning true/false, model it as an api_call + boolean branch —
  do NOT invent field-level eligibility conditions.
- Preserve the ORDER the user described. Include every API call, screen, save, and decision they mentioned.
- Prefer omission over invention: if unsure a step was requested, leave it out.`;

function buildTranscript(session) {
  return (session.messages || [])
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((m) => `${m.role === "user" ? "USER" : "ASSISTANT"}: ${m.content}`)
    .join("\n\n");
}

// Compact IR shape hint for the DRAFT path (llama-70b via json_object has no strict schema,
// so we describe the shape inline). compileIR/validateIR are defensive about missing fields.
const IR_SHAPE_HINT =
  `Output ONLY this JSON shape:\n` +
  `{"name":string,"target_type":"Customer"|"Lead"|"Application","variables":string[],` +
  `"steps":[{"id":string,"kind":"start"|"stop"|"api_call"|"collect_screen"|"branch"|"message"|"review",` +
  `"service":string|null,"operation":string|null,"template":string|null,"text":string|null,` +
  `"teams":string[]|null,"condition_variable":string|null,"condition_operator":string|null,` +
  `"condition_value":string|null,"produces":string[],"next":string|null,"on_true":string|null,` +
  `"on_false":string|null,"evidence":string}]}\n` +
  `Linear steps use "next"; branch/review use on_true/on_false; exactly one "start" and at least one "stop".`;

/**
 * Plan a workflow from the session transcript.
 * @param {object} session
 * @param {string} [feedback] optional reviewer feedback to correct a prior plan (repair pass)
 * @param {object} [opts] { draft } — draft uses a fast model (llama-70b, json_object, no repair)
 *   for throwaway live previews during gathering; the strict gpt-oss-120b path is the default.
 * @returns {{ ir: object, valid: boolean, errors: string[] }}
 */
async function planWorkflow(session, feedback, opts = {}) {
  const transcript = buildTranscript(session);
  const userMsg =
    `Here is the full requirements conversation between a user and the assistant:\n\n` +
    `<conversation>\n${transcript}\n</conversation>\n\n` +
    `Produce the Workflow-Spec IR for the journey the USER described. ` +
    `Ground every step in a user statement via its "evidence" field.` +
    (feedback ? `\n\n<reviewer_feedback>\n${feedback}\n</reviewer_feedback>\nApply the reviewer feedback; it does NOT introduce new requirements.` : "");

  // DRAFT: fast, best-effort preview. Faster model, no strict schema, no repair pass.
  if (opts.draft) {
    const ir = await chatJson(
      [{ role: "user", content: `${userMsg}\n\n${IR_SHAPE_HINT}` }],
      PLANNER_SYSTEM,
      { model: "llama-3.3-70b-versatile", max_tokens: 4000 }
    );
    const check = validateIR(ir);
    return { ir, valid: check.ok, errors: check.errors };
  }

  let ir = await chatSchema([{ role: "user", content: userMsg }], PLANNER_SYSTEM, {
    schema: IR_JSON_SCHEMA,
    schemaName: "workflow_spec",
    model: PLANNER_MODEL,
    max_tokens: 8000,
  });

  let check = validateIR(ir);
  if (!check.ok) {
    logger.warn("Planner: IR failed structural validation, attempting one repair", { errors: check.errors });
    const repairMsg =
      userMsg +
      `\n\nYour previous IR had these structural problems — fix them and return a corrected IR:\n` +
      check.errors.map((e) => `- ${e}`).join("\n");
    ir = await chatSchema([{ role: "user", content: repairMsg }], PLANNER_SYSTEM, {
      schema: IR_JSON_SCHEMA,
      schemaName: "workflow_spec",
      model: PLANNER_MODEL,
      max_tokens: 8000,
    });
    check = validateIR(ir);
  }

  logger.info(`Planner: produced IR with ${ir.steps?.length || 0} steps (valid=${check.ok})`);
  return { ir, valid: check.ok, errors: check.errors };
}

module.exports = { planWorkflow, buildTranscript, PLANNER_MODEL };
