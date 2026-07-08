/**
 * IR graph analysis — deterministic reasoning over the Workflow-Spec IR.
 * ------------------------------------------------
 * Two consumers:
 *   - analyzeIR(ir):  semantic warnings + quality_score for the IR-aware validator
 *                     (replaces the unreliable llama-3.1-8b path-analysis that emitted
 *                     false positives like "approval path skips disbursement").
 *   - detectGaps(ir): user-facing clarifying questions for logical gaps, surfaced at
 *                     confirmation so the user can fill them before generating.
 * Both are PURE functions on the IR graph — precise, no LLM.
 */

const humanize = (s) =>
  String(s || "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim().replace(/\b\w/g, (c) => c.toUpperCase());

function buildGraph(ir) {
  const steps = Array.isArray(ir.steps) ? ir.steps : [];
  const byId = new Map(steps.map((s) => [s.id, s]));
  const succ = (s) =>
    s.kind === "branch" || s.kind === "review"
      ? [s.on_true, s.on_false].filter(Boolean)
      : s.next ? [s.next] : [];
  return { steps, byId, succ };
}

// Steps reachable from the start step (or first step).
function reachableFrom(ir) {
  const { steps, byId, succ } = buildGraph(ir);
  const start = steps.find((s) => s.kind === "start") || steps[0];
  const seen = new Set();
  const stack = start ? [start.id] : [];
  while (stack.length) {
    const id = stack.pop();
    if (seen.has(id)) continue;
    seen.add(id);
    const s = byId.get(id);
    if (s) for (const n of succ(s)) if (!seen.has(n)) stack.push(n);
  }
  return seen;
}

// Does any forward path from `startId` hit a message/collect_screen before a stop?
function pathShowsCustomer(ir, startId) {
  const { byId, succ } = buildGraph(ir);
  const seen = new Set();
  const stack = [startId];
  while (stack.length) {
    const id = stack.pop();
    if (id == null || seen.has(id)) continue;
    seen.add(id);
    const s = byId.get(id);
    if (!s) continue;
    if (s.kind === "message" || s.kind === "collect_screen" || s.kind === "review") return true;
    if (s.kind === "stop") continue; // this branch of the path ended with no communication
    for (const n of succ(s)) stack.push(n);
  }
  return false;
}

// Variables produced by any step that can precede `targetId` on some path from start.
function producedBefore(ir, targetId) {
  const { steps, byId, succ } = buildGraph(ir);
  const start = steps.find((s) => s.kind === "start") || steps[0];
  const produced = new Set();
  let sawUpstreamProducer = false;
  // DFS collecting produces along paths, stopping when we reach the target.
  const seen = new Set();
  const walk = (id) => {
    if (id == null || seen.has(id)) return;
    if (id === targetId) return;
    seen.add(id);
    const s = byId.get(id);
    if (!s) return;
    (s.produces || []).forEach((v) => produced.add(v));
    if (s.kind === "api_call" || s.kind === "collect_screen") sawUpstreamProducer = true;
    for (const n of succ(s)) walk(n);
  };
  if (start) walk(start.id);
  return { produced, sawUpstreamProducer };
}

/**
 * Deterministic semantic analysis for the validator.
 * @returns {{ warnings: string[], quality_score: "good"|"acceptable"|"needs_review" }}
 */
function analyzeIR(ir) {
  const warnings = [];
  const { steps, byId } = buildGraph(ir);
  const reachable = reachableFrom(ir);

  // 1. Unreachable steps.
  for (const s of steps) {
    if (s.kind === "start") continue;
    if (!reachable.has(s.id)) warnings.push(`Step "${s.id}" is unreachable from the start.`);
  }

  // 2. Rejection paths must communicate before ending.
  for (const s of steps) {
    if ((s.kind === "branch" || s.kind === "review") && s.on_false) {
      if (!pathShowsCustomer(ir, s.on_false)) {
        warnings.push(`The "false/reject" path of "${humanize(s.condition_variable) || s.id}" ends without showing the customer any message or screen.`);
      }
    }
  }

  // 3. Disbursement without a prior offer/acceptance step (universal best practice).
  const disburse = steps.find((s) => s.kind === "api_call" && /disburse/i.test(s.operation || ""));
  if (disburse) {
    const hasAcceptance = steps.some(
      (x) => (x.kind === "collect_screen" || x.kind === "message") &&
             /(offer|accept|terms|confirm)/i.test(x.template || x.text || "")
    );
    if (!hasAcceptance) warnings.push("The loan is disbursed without a step where the customer accepts the offer/terms.");
  }

  // 4. Dangling checks — a check-like API whose result gates nothing.
  const branchVars = new Set(steps.filter((s) => s.kind === "branch").map((s) => s.condition_variable));
  for (const s of steps) {
    if (s.kind !== "api_call") continue;
    const name = `${s.operation || ""} ${s.service || ""}`.toLowerCase();
    if (!/(check|eligib|verif|validate|score|assess|consent|kyc)/.test(name)) continue;
    const nextStep = byId.get(s.next);
    const feedsBranch = (nextStep && nextStep.kind === "branch") || (s.produces || []).some((v) => branchVars.has(v));
    if (!feedsBranch) warnings.push(`The "${humanize(s.operation || s.service)}" check result is not used in any decision (no branch depends on it).`);
  }

  // 5. Variable provenance (lenient — avoids false positives when the producing API doesn't
  //    declare `produces`). Warn only when a branch variable is neither produced upstream nor
  //    is there ANY upstream api_call/collect_screen that could plausibly set it.
  for (const s of steps) {
    if (s.kind !== "branch" || !s.condition_variable) continue;
    const { produced, sawUpstreamProducer } = producedBefore(ir, s.id);
    if (!produced.has(s.condition_variable) && !sawUpstreamProducer) {
      warnings.push(`Branch on "${s.condition_variable}" has no upstream step that sets it.`);
    }
  }

  const quality_score = warnings.length === 0 ? "good" : warnings.length <= 2 ? "acceptable" : "needs_review";
  return { warnings, quality_score };
}

/**
 * User-facing clarifying questions for logical gaps — surfaced at confirmation so the user
 * can decide to fill them (or generate as-is). Capped to avoid overwhelming.
 * @returns {string[]}
 */
function detectGaps(ir) {
  const gaps = [];
  const { steps, byId } = buildGraph(ir);
  const branchVars = new Set(steps.filter((s) => s.kind === "branch").map((s) => s.condition_variable));

  for (const s of steps) {
    if (s.kind === "api_call") {
      const name = `${s.operation || ""} ${s.service || ""}`.toLowerCase();
      const looksLikeCheck = /(check|eligib|verif|validate|score|assess)/.test(name);
      const nextStep = byId.get(s.next);
      const feedsBranch = (nextStep && nextStep.kind === "branch") || (s.produces || []).some((v) => branchVars.has(v));
      if (looksLikeCheck && !feedsBranch) {
        gaps.push(`The **${humanize(s.operation || s.service)}** step looks like a check, but the journey doesn't branch on its result. What should happen if it fails or returns a negative result?`);
      }
    }
  }

  const disburse = steps.find((s) => s.kind === "api_call" && /disburse/i.test(s.operation || ""));
  if (disburse) {
    const hasAcceptance = steps.some(
      (x) => (x.kind === "collect_screen" || x.kind === "message") &&
             /(offer|accept|terms|confirm)/i.test(x.template || x.text || "")
    );
    if (!hasAcceptance) {
      gaps.push(`The loan is disbursed without the customer accepting the offer/terms first. Do you want an offer-acceptance screen before disbursement?`);
    }
  }

  // Dedupe and cap.
  return [...new Set(gaps)].slice(0, 3);
}

module.exports = { analyzeIR, detectGaps };
