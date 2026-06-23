const { chat, extractJson } = require("./claudeClient");
const { getExtractionPrompt } = require("../prompts/systemPrompt");
const logger = require("../utils/logger");

/**
 * Information Extraction Agent
 * Parses each user message and extracts structured context (variables, APIs, steps, etc.)
 * Uses a fast, cheap model since this is a simple extraction task.
 */
async function extractContext(userMessage, currentContext = {}, recentHistory = []) {
  try {
    const prompt = getExtractionPrompt(userMessage, currentContext, recentHistory);

    const response = await chat(
      [{ role: "user", content: prompt }],
      "You are a precise information extraction assistant. Extract structured data from text and return valid JSON only.",
      { model: "llama-3.1-8b-instant", max_tokens: 1024 }
    );

    const extracted = extractJson(response);
    if (!extracted) {
      logger.warn("ExtractionAgent: Could not parse JSON response");
      return currentContext;
    }

    // Process deletions FIRST — before merging any new additions.
    // The extraction model populates _deletions when the user explicitly revokes
    // something (e.g. "remove KYC", "actually no manual review", "forget that step").
    const merged = { ...currentContext };
    if (extracted._deletions && typeof extracted._deletions === "object") {
      for (const [field, val] of Object.entries(extracted._deletions)) {
        if (!val) continue;
        if (Array.isArray(val) && Array.isArray(merged[field])) {
          // Remove specific items from an array field (case-insensitive)
          merged[field] = merged[field].filter(
            (item) => !val.some((d) => String(item).toLowerCase() === String(d).toLowerCase())
          );
          if (merged[field].length === 0) delete merged[field];
        } else {
          // Truthy scalar value means clear the field entirely
          delete merged[field];
        }
      }
    }
    delete extracted._deletions; // prevent it from polluting the context store

    // Merge additions into the (now-patched) context
    for (const [key, value] of Object.entries(extracted)) {
      if (value !== null && value !== undefined) {
        if (Array.isArray(value) && value.length > 0) {
          // Merge arrays, deduplicate
          const existing = merged[key] || [];
          merged[key] = [...new Set([...existing, ...value])];
        } else if (!Array.isArray(value)) {
          merged[key] = value;
        }
      }
    }

    // Sanitize: strip junk values the small extraction model sometimes returns.
    // Patterns to remove:
    //   - literal "null" / "undefined" / "" strings
    //   - schema type annotations like "string or null", "array of strings describing..."
    //   - arrays containing only the above junk values
    const isJunkString = (v) =>
      !v ||
      v === 'null' ||
      v === 'undefined' ||
      v === 'string or null' ||
      /^string\s+or\s+null/i.test(v) ||
      /^array\s+of\s+/i.test(v) ||
      /^boolean\s+or\s+null/i.test(v);

    for (const key of Object.keys(merged)) {
      const val = merged[key];
      if (typeof val === 'string' && isJunkString(val)) {
        delete merged[key];
      } else if (Array.isArray(val)) {
        const cleaned = val.filter((v) => typeof v === 'string' && !isJunkString(v));
        if (cleaned.length === 0) {
          delete merged[key];
        } else {
          merged[key] = cleaned;
        }
      }
    }

    logger.info("ExtractionAgent: Context updated", { keys: Object.keys(merged) });
    return merged;
  } catch (error) {
    logger.error("ExtractionAgent error", { error: error.message });
    return currentContext;
  }
}

/**
 * Checks if enough context has been collected to attempt workflow generation.
 */
function isContextSufficient(context) {
  const required = ["workflow_name", "target_customer_type"];
  const recommended = [
    "loan_product",
    "data_collection_steps",
    "api_integrations",
    "decision_criteria",
  ];

  const hasRequired = required.every((k) => context[k]);
  const hasRecommended = recommended.filter((k) => {
    const v = context[k];
    return v && (Array.isArray(v) ? v.length > 0 : true);
  }).length;

  return hasRequired && hasRecommended >= 2;
}

/**
 * Determines what information is still missing.
 */
function getMissingInfo(context) {
  const checks = [
    { key: "workflow_name", question: "What should this workflow be called?" },
    { key: "target_customer_type", question: "Who is the target customer? (e.g., salaried employee, self-employed, SME)" },
    { key: "loan_product", question: "What loan product is this journey for?" },
    { key: "eligibility_criteria", question: "What are the eligibility criteria? (e.g., minimum salary, employment tenure, age range)" },
    { key: "loan_amount_range", question: "What is the loan amount range and tenure options?" },
    { key: "data_collection_steps", question: "What information / documents do you need to collect from the customer?" },
    { key: "api_integrations", question: "What external systems or API checks are needed? (e.g., credit bureau, KYC, income verification)" },
    { key: "decision_criteria", question: "What are the approval/rejection criteria? (minimum credit score, debt-to-income ratio, etc.)" },
    { key: "approval_actions", question: "What happens when the application is approved? (notify customer, show loan offer, disburse, etc.)" },
    { key: "rejection_actions", question: "What happens when the application is rejected? (reason shown, re-apply option, etc.)" },
  ];

  const isJunk = (v) =>
    !v ||
    v === 'null' ||
    v === 'undefined' ||
    /^string\s+or\s+null/i.test(v) ||
    /^array\s+of\s+/i.test(v) ||
    /^boolean\s+or\s+null/i.test(v);

  const missing = [];
  for (const check of checks) {
    const val = context[check.key];
    const isEmpty =
      val === null ||
      val === undefined ||
      (typeof val === 'string' && (val.trim() === '' || isJunk(val))) ||
      (Array.isArray(val) && (val.length === 0 || val.every((v) => isJunk(String(v)))));
    if (isEmpty) {
      missing.push(check.question);
    }
  }
  return missing;
}

module.exports = { extractContext, isContextSufficient, getMissingInfo };
