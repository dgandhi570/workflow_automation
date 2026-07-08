const { chatJson } = require("./claudeClient");
const { getValidatorPrompt } = require("../prompts/systemPrompt");
const { analyzeIR } = require("../ir/irAnalysis");
const logger = require("../utils/logger");

/**
 * Workflow Validator Agent
 * Validates generated workflow JSON for structural correctness plus semantic quality.
 *
 * @param {object} workflowJson  the compiled internal workflow
 * @param {object} [ir]          the Workflow-Spec IR the workflow was compiled from.
 *   When present, semantic warnings are computed DETERMINISTICALLY from the IR graph
 *   (analyzeIR) — precise, no LLM. This replaces the llama-3.1-8b path-analysis that emitted
 *   false positives (e.g. "approval path skips disbursement"). The AI path remains only as a
 *   fallback for IR-less callers (e.g. the /validate route on arbitrary uploaded JSON).
 */
async function validateWorkflow(workflowJson, ir = null) {
  // Always run fast local structural checks first.
  const localResult = localValidate(workflowJson);
  if (!localResult.is_valid) {
    return localResult;
  }

  // Preferred path: deterministic IR-aware semantic analysis.
  if (ir && Array.isArray(ir.steps) && ir.steps.length) {
    const { warnings: semanticWarnings, quality_score } = analyzeIR(ir);
    return {
      is_valid: true,
      errors: localResult.errors || [],
      warnings: [...(localResult.warnings || []), ...semanticWarnings],
      quality_score,
      node_count: workflowJson.nodes?.length || 0,
      has_start: localResult.has_start,
      has_stop: localResult.has_stop,
      summary:
        semanticWarnings.length === 0
          ? "Structurally valid; no semantic issues detected."
          : `Structurally valid; ${semanticWarnings.length} semantic note(s) to review.`,
    };
  }

  // Fallback (no IR): legacy AI semantic check. Degrades gracefully to local on error.
  try {
    const prompt = getValidatorPrompt(workflowJson);
    const result = await chatJson(
      [{ role: "user", content: prompt }],
      "You are a workflow validation expert. Return only valid JSON.",
      { model: "llama-3.1-8b-instant", max_tokens: 1024 }
    );
    return {
      is_valid: localResult.is_valid,
      errors: localResult.errors || [],
      warnings: [...(localResult.warnings || []), ...(result.semantic_warnings || [])],
      quality_score: result.quality_score || "acceptable",
      node_count: workflowJson.nodes?.length || 0,
      has_start: localResult.has_start,
      has_stop: localResult.has_stop,
      summary: result.summary || localResult.summary,
    };
  } catch (error) {
    logger.error("ValidatorAgent error", { error: error.message });
    return localValidate(workflowJson);
  }
}

/**
 * Fast, synchronous local validation without AI.
 */
function localValidate(workflow) {
  const errors = [];
  const warnings = [];

  if (!workflow || typeof workflow !== "object") {
    return { is_valid: false, errors: ["Workflow is not a valid object"], warnings: [], has_start: false, has_stop: false };
  }

  const nodes = workflow.nodes || [];
  const journey = workflow.journey || {};

  const startNodes = nodes.filter((n) => n.type === "start");
  const stopNodes = nodes.filter((n) => n.type === "stop");

  const has_start = startNodes.length > 0;
  const has_stop = stopNodes.length > 0;

  if (startNodes.length === 0) errors.push("Workflow must have exactly one 'start' node.");
  if (startNodes.length > 1) errors.push("Workflow has multiple 'start' nodes — only one allowed.");
  if (stopNodes.length === 0) errors.push("Workflow must have at least one 'stop' node.");

  // Check UUID uniqueness
  const uuids = nodes.map((n) => n.uuid);
  const uniqueUuids = new Set(uuids);
  if (uniqueUuids.size !== uuids.length) {
    errors.push("Duplicate node UUIDs detected.");
  }

  // Check all output UUIDs exist
  const uuidSet = new Set(uuids);
  for (const node of nodes) {
    if (node.outputs && Array.isArray(node.outputs)) {
      for (const outUuid of node.outputs) {
        if (!uuidSet.has(outUuid)) {
          errors.push(`Node "${node.name || node.uuid}" has output pointing to unknown UUID: ${outUuid}`);
        }
      }
    }
  }

  // Check journey metadata references
  const apiCallNames = new Set((journey.apiCalls || []).map((a) => (typeof a === "string" ? a : a.value)));
  const variableNames = new Set((journey.variables || []).map((v) => (typeof v === "string" ? v : v.value)));
  const userActionNames = new Set((journey.userActions || []).map((u) => (typeof u === "string" ? u : u.value)));
  const teamNames = new Set((journey.teams || []).map((t) => (typeof t === "string" ? t : t.value)));

  for (const node of nodes) {
    if (node.type === "apiCall" && node.api_call) {
      const name = node.api_call.value || node.api_call;
      if (!apiCallNames.has(name)) {
        warnings.push(`API call "${name}" in node "${node.name}" is not listed in journey.apiCalls.`);
      }
    }
    if (node.type === "review" && node.teams) {
      const teams = Array.isArray(node.teams) ? node.teams : [node.teams];
      for (const t of teams) {
        const tName = t.value || t;
        if (!teamNames.has(tName)) {
          warnings.push(`Team "${tName}" in review node "${node.name}" is not listed in journey.teams.`);
        }
      }
    }
    if (node.type === "userInteraction" && node.actions) {
      const actions = Array.isArray(node.actions) ? node.actions : [node.actions];
      for (const a of actions) {
        const aName = a.value || a;
        if (!userActionNames.has(aName)) {
          warnings.push(`User action "${aName}" in node "${node.name}" is not listed in journey.userActions.`);
        }
      }
    }
  }

  if (nodes.length < 2) {
    warnings.push("Workflow has fewer than 2 nodes — likely incomplete.");
  }

  // ── Conditional node checks ──────────────────────────────────────────────
  for (const node of nodes) {
    if (node.type === "conditional") {
      const outputCount = Array.isArray(node.outputs) ? node.outputs.length : 0;
      if (outputCount !== 2) {
        errors.push(
          `Conditional node "${node.name || node.uuid}" must have exactly 2 outputs (true/false paths) — found ${outputCount}.`
        );
      }
    }
  }

  // ── {value, label} format checks ─────────────────────────────────────────
  // These fields must be objects like { value: "...", label: "..." }, never plain strings.
  const valueLabelFields = {
    apiCall:        ["api_call"],
    conditional:    ["condition_type", "variable", "comparator_type"],
    userInteraction:["actions"],       // actions is an array — each item must be {value,label}
    textMessage:    ["template_frequency"],
    review:         [],                // teams array — items must be {value,label}
    setVariable:    ["variable", "value_type"],
    delay:          ["delay_type"],
    wait_for_event: ["item_type"],
    triggerProcess: ["process_name", "sub_process"],
  };

  for (const node of nodes) {
    const fields = valueLabelFields[node.type] || [];
    for (const field of fields) {
      const val = node[field];
      if (val === undefined || val === null) continue; // absence handled elsewhere
      if (field === "actions") {
        // actions is an array of {value,label}
        if (!Array.isArray(val) || val.length === 0) {
          warnings.push(
            `userInteraction node "${node.name || node.uuid}" has no actions array — the customer journey step won't have a defined action.`
          );
        } else {
          val.forEach((item, i) => {
            if (typeof item !== "object" || !item.value) {
              warnings.push(
                `userInteraction node "${node.name || node.uuid}" actions[${i}] must be { value, label }, got: ${JSON.stringify(item)}`
              );
            }
          });
        }
      } else if (typeof val === "string") {
        warnings.push(
          `Node "${node.name || node.uuid}" field "${field}" must be { "value": "...", "label": "..." } but is a plain string ("${val}"). This will break the export.`
        );
      }
    }

    // review: teams items must be {value,label}
    if (node.type === "review" && Array.isArray(node.teams)) {
      node.teams.forEach((t, i) => {
        if (typeof t !== "object" || !t.value) {
          warnings.push(
            `Review node "${node.name || node.uuid}" teams[${i}] must be { value, label }, got: ${JSON.stringify(t)}`
          );
        }
      });
    }
  }

  // ── userInteraction without actions at all ────────────────────────────────
  for (const node of nodes) {
    if (node.type === "userInteraction" && !node.actions) {
      warnings.push(
        `userInteraction node "${node.name || node.uuid}" is missing the "actions" array.`
      );
    }
  }

  // ── Edge format checks ───────────────────────────────────────────────────
  const edges = workflow.edges || [];
  const edgesMissingSourceHandle = edges.filter(
    (e) => e.sourceHandle === undefined || e.sourceHandle === null
  );
  if (edgesMissingSourceHandle.length > 0) {
    warnings.push(
      `${edgesMissingSourceHandle.length} edge(s) are missing "sourceHandle". ` +
      `Use "b" for standard edges and "a"/"b" for conditional true/false paths. ` +
      `The visual editor will route connections incorrectly without this.`
    );
  }

  // ── Positions check ──────────────────────────────────────────────────────
  if (!workflow.positions || Object.keys(workflow.positions).length === 0) {
    warnings.push(
      `"positions" object is missing or empty. Every node needs an {x, y} position for the visual editor.`
    );
  } else {
    const missingPositions = nodes.filter((n) => !workflow.positions[n.uuid]);
    if (missingPositions.length > 0) {
      warnings.push(
        `${missingPositions.length} node(s) are missing from "positions": ${missingPositions.map((n) => n.name || n.uuid).join(", ")}`
      );
    }
  }

  return {
    is_valid: errors.length === 0,
    errors,
    warnings,
    node_count: nodes.length,
    has_start,
    has_stop,
    summary: errors.length === 0 ? "Workflow is structurally valid." : `${errors.length} error(s) found.`,
  };
}

module.exports = { validateWorkflow, localValidate };
