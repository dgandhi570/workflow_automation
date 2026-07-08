/**
 * Verifier Agent — grounding & completeness critic for a planned IR.
 * ------------------------------------------------
 * Structural validity is guaranteed by the deterministic compiler, so this critic focuses on
 * the two failure modes the compiler CANNOT catch:
 *   - MISSING: a step the user explicitly asked for that the plan omitted.
 *   - HALLUCINATED: a step in the plan the user never requested.
 * It compares the IR against the transcript (the ground truth) and returns a structured verdict
 * used by the orchestrator's bounded repair loop.
 */
const { chatJson } = require("./claudeClient");
const { buildTranscript } = require("./plannerAgent");
const logger = require("../utils/logger");

const VERIFIER_MODEL = "openai/gpt-oss-120b";

const VERIFIER_SYSTEM = `You are a strict grounding auditor for workflow plans. You are given a user↔assistant
conversation and a PLAN (list of steps). Judge ONLY against what the USER explicitly requested.
The assistant's suggestions are NOT requirements. Return valid JSON only.

Report:
- "missing": user-requested steps/APIs/screens/decisions that are absent from the plan (short phrases).
- "hallucinated": steps present in the plan that the user never asked for (short phrases). Be strict:
  invented API checks (e.g. KYC), invented numeric criteria (age/salary/amount thresholds), or extra
  screens the user didn't mention all count as hallucinated.
- "issues": flow problems (a decision with no reject path, a path that never reaches an end, wrong order).
Return {"missing":[],"hallucinated":[],"issues":[]} exactly (empty arrays when clean).`;

function irToSummary(ir) {
  return (ir.steps || [])
    .map((s, i) => {
      const detail =
        s.kind === "api_call" ? `${s.service || ""}.${s.operation || ""}` :
        s.kind === "collect_screen" ? s.template :
        s.kind === "branch" ? `if ${s.condition_variable} ${s.condition_operator} ${s.condition_value} → true:${s.on_true} false:${s.on_false}` :
        s.kind === "message" ? `"${s.text}"` :
        s.kind === "review" ? `teams:${(s.teams || []).join(",")}` : "";
      return `${i + 1}. [${s.kind}] ${s.id} ${detail}`.trim();
    })
    .join("\n");
}

/**
 * @returns {{ ok: boolean, missing: string[], hallucinated: string[], issues: string[] }}
 */
async function verifyPlan(session, ir) {
  const transcript = buildTranscript(session);
  const userMsg =
    `<conversation>\n${transcript}\n</conversation>\n\n` +
    `<plan>\n${irToSummary(ir)}\n</plan>\n\n` +
    `Audit the plan against what the USER explicitly requested. Return the JSON verdict.`;

  try {
    const res = await chatJson([{ role: "user", content: userMsg }], VERIFIER_SYSTEM, {
      model: VERIFIER_MODEL,
      max_tokens: 1500,
    });
    const missing = Array.isArray(res.missing) ? res.missing : [];
    const hallucinated = Array.isArray(res.hallucinated) ? res.hallucinated : [];
    const issues = Array.isArray(res.issues) ? res.issues : [];
    const ok = missing.length === 0 && hallucinated.length === 0 && issues.length === 0;
    logger.info(`Verifier: ok=${ok} missing=${missing.length} hallucinated=${hallucinated.length} issues=${issues.length}`);
    return { ok, missing, hallucinated, issues };
  } catch (e) {
    // Non-fatal — verification is a safety net, not a gate. Degrade to "ok" so generation proceeds.
    logger.warn("Verifier failed (non-fatal), skipping critique", { error: e.message });
    return { ok: true, missing: [], hallucinated: [], issues: [] };
  }
}

module.exports = { verifyPlan, irToSummary };
