const { chatJson } = require("./claudeClient");
const { getExtractionPrompt } = require("../prompts/systemPrompt");
const logger = require("../utils/logger");

const isPlainObject = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v);

// Case-insensitive dedup that preserves the first-seen casing.
function dedupeCaseInsensitive(arr) {
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    const key = String(item).trim().toLowerCase();
    if (key && !seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}

// Collapse the many ways users/models name the same integration into one
// canonical Yabx name, so "CIBIL API", "credit bureau API", and
// "credit bureau checks (CIBIL, Equifax, etc.)" don't become three entries.
const API_ALIAS_RULES = [
  { re: /\b(cibil|equifax|experian|bureau|credit\s*bureau)\b/i, canonical: "Bureau" },
  { re: /\bkyc\b/i,                                             canonical: "KYC API" },
  { re: /\b(disburse|disbursement|disbursal)\b/i,               canonical: "Disburse Loan" },
  { re: /\bcde\b/i,                                             canonical: "CDE" },
  { re: /\b(rule\s*engine|credit\s*rule)\b/i,                   canonical: "Credit Rule" },
  { re: /\b(background\s*check|employer\s*verification)\b/i,     canonical: "Background Check" },
];

function canonicalizeApiName(name) {
  const s = String(name).trim();
  for (const rule of API_ALIAS_RULES) {
    if (rule.re.test(s)) return rule.canonical;
  }
  return s;
}

/**
 * Information Extraction Agent
 * Parses each user message and extracts structured context (variables, APIs, steps, etc.)
 * Uses a fast, cheap model since this is a simple extraction task.
 */
async function extractContext(userMessage, currentContext = {}, recentHistory = []) {
  try {
    const prompt = getExtractionPrompt(userMessage, currentContext, recentHistory);

    const extracted = await chatJson(
      [{ role: "user", content: prompt }],
      "You are a precise information extraction assistant. Extract structured data from text and return valid JSON only.",
      { model: "llama-3.1-8b-instant", max_tokens: 1024 }
    );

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
      if (value === null || value === undefined) continue;

      if (Array.isArray(value)) {
        if (value.length === 0) continue;
        if (key === "api_integrations") {
          // Canonicalize BOTH sides so historic duplicates collapse too
          const existing = (merged[key] || []).map(canonicalizeApiName);
          const incoming = value.map(canonicalizeApiName);
          merged[key] = dedupeCaseInsensitive([...existing, ...incoming]);
        } else {
          const existing = merged[key] || [];
          merged[key] = dedupeCaseInsensitive([...existing, ...value]);
        }
      } else if (isPlainObject(value)) {
        // Deep-merge plain objects (e.g. eligibility_criteria) so a later partial
        // update never clobbers earlier keys (was dropping age / credit_score).
        const base = isPlainObject(merged[key]) ? merged[key] : {};
        merged[key] = { ...base, ...value };
      } else {
        merged[key] = value;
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

    // Targeted guard: loan_amount_range must describe a loan amount/tenure — not a
    // screen/form ("2 user collection screens") and not an eligibility threshold
    // ("greater than 35000", which is a salary criterion). Both have been mis-routed
    // here by the small model.
    if (typeof merged.loan_amount_range === "string") {
      const v = merged.loan_amount_range.toLowerCase().trim();
      const looksLikeScreen = /\b(screens?|forms?|steps?|details|pages?)\b/.test(v);
      const hasRangeOrTenure =
        /(lakh|crore|thousand|million|sar|inr|\brs\b|tenure|month|year|\bto\b|[-–]|up to|between|range)/.test(v);
      // A bare "greater than N" / "minimum N" phrase with no range/tenure signal is an
      // eligibility threshold, not a loan amount.
      const isBareThreshold =
        /^(greater|less|more|minimum|maximum|at least|at most|above|below|under|over)\b/.test(v) &&
        !hasRangeOrTenure;
      if ((looksLikeScreen && !hasRangeOrTenure) || isBareThreshold) {
        logger.warn("ExtractionAgent: dropped mis-mapped loan_amount_range", { value: merged.loan_amount_range });
        delete merged.loan_amount_range;
      }
    }

    // Cross-field dedup: a data-collection screen must not also appear in
    // user_actions_needed (which is for NON-collection screens like confirmation /
    // loan-option selection). The small model often duplicates them across both.
    if (Array.isArray(merged.user_actions_needed) && Array.isArray(merged.data_collection_steps)) {
      const collectionSet = new Set(merged.data_collection_steps.map((s) => String(s).trim().toLowerCase()));
      merged.user_actions_needed = merged.user_actions_needed.filter(
        (a) => !collectionSet.has(String(a).trim().toLowerCase())
      );
      if (merged.user_actions_needed.length === 0) delete merged.user_actions_needed;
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
  const present = (k) => {
    const v = context[k];
    if (!v) return false;
    if (Array.isArray(v)) return v.length > 0;
    if (typeof v === "object") return Object.keys(v).length > 0;
    return true;
  };

  // Anchor on a substantive subject (who/what the journey is for). Do NOT hard-require
  // workflow_name — it's a cosmetic label the small extractor frequently misses, and
  // gating on it would trap the conversation short of generation.
  const hasSubject = present("target_customer_type") || present("loan_product");

  const recommended = [
    "loan_product",
    "target_customer_type",
    "data_collection_steps",
    "api_integrations",
    "decision_criteria",
    "eligibility_criteria",
    "approval_actions",
  ];
  const recCount = recommended.filter(present).length;

  return hasSubject && recCount >= 3;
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
