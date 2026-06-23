  const OpenAI = require("openai");
const logger = require("../utils/logger");

let client = null;

function getClient() {
  if (!client) {
    if (!process.env.GROQ_API_KEY) {
      throw new Error("GROQ_API_KEY environment variable is not set.");
    }
    client = new OpenAI({
      apiKey: process.env.GROQ_API_KEY,
      baseURL: "https://api.groq.com/openai/v1",
      timeout: 20000,
    });
  }
  return client;
}

/**
 * Send a multi-turn conversation to Grok and get a response.
 * @param {Array} messages - Array of {role, content} objects
 * @param {string} system - System prompt
 * @param {Object} options - model, max_tokens, temperature
 * @returns {string} - The assistant's text response
 */
async function chat(messages, system, options = {}) {
  const grok = getClient();

  const model = options.model || "llama-3.3-70b-versatile";
  const max_tokens = options.max_tokens || 4096;

  logger.info(`Groq API call | model: ${model} | messages: ${messages.length}`);

  const MAX_RETRIES = 3;
  let lastError;

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const response = await grok.chat.completions.create({
        model,
        max_tokens,
        messages: [{ role: "system", content: system }, ...messages],
      });

      const text = response.choices[0].message.content;
      logger.info(`Groq response | prompt_tokens: ${response.usage.prompt_tokens} | completion_tokens: ${response.usage.completion_tokens}`);
      return text;
    } catch (e) {
      lastError = e;
      if (attempt < MAX_RETRIES) {
        const delayMs = 200 * Math.pow(4, attempt - 1); // 200ms, 800ms, 3200ms
        logger.warn(`Groq API attempt ${attempt}/${MAX_RETRIES} failed, retrying in ${delayMs}ms`, { error: e.message, model });
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
  }

  logger.error(`Groq API failed after ${MAX_RETRIES} attempts`, { error: lastError.message, model });
  throw lastError;
}

/**
 * Extract JSON from Grok's response (handles code blocks and raw JSON).
 */
function extractJson(text) {
  // Try to find JSON in a code block
  const codeBlockMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (codeBlockMatch) {
    try {
      return JSON.parse(codeBlockMatch[1].trim());
    } catch (e) {
      // Fall through
    }
  }

  // Try raw JSON parse
  try {
    return JSON.parse(text.trim());
  } catch (e) {
    // Try to find the first { and last }
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start !== -1 && end !== -1) {
      try {
        return JSON.parse(text.substring(start, end + 1));
      } catch (e2) {
        return null;
      }
    }
    return null;
  }
}

/**
 * Extract the workflow JSON block from a mixed text+JSON response.
 * Prefers the LAST code block whose parsed content contains both "nodes" and "journey"
 * keys — this avoids picking up fragment examples the model may emit before the
 * full workflow.
 */
function extractWorkflowJson(text) {
  const allMatches = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)];
  if (allMatches.length === 0) return null;

  // Walk backwards: first block that parses as an object with nodes + journey wins
  for (let i = allMatches.length - 1; i >= 0; i--) {
    try {
      const parsed = JSON.parse(allMatches[i][1].trim());
      if (parsed && parsed.nodes && parsed.journey) return parsed;
    } catch (_) {
      // Not valid JSON — try the next block
    }
  }

  // Fallback: last block that parses as any valid object
  for (let i = allMatches.length - 1; i >= 0; i--) {
    try {
      const parsed = JSON.parse(allMatches[i][1].trim());
      if (parsed && typeof parsed === "object") return parsed;
    } catch (_) {
      // skip
    }
  }

  logger.warn("extractWorkflowJson: no parseable JSON code block found");
  return null;
}

module.exports = { chat, extractJson, extractWorkflowJson };
