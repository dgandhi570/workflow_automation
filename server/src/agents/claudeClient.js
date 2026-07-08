const OpenAI = require("openai");
const https = require("https");
const dns = require("dns");
const logger = require("../utils/logger");

let client = null;

// ── DNS hardening ─────────────────────────────────────────────────────────────
// Some networks (corporate / VPN) push a secondary nameserver that intermittently
// SERVFAILs on api.groq.com, surfacing as the OpenAI SDK's generic "Connection error.".
// The middleware's ONLY external dependency is Groq (Rails + Mongo are localhost), so we
// pin Groq's DNS to reliable public resolvers, with the OS resolver as a fallback. This
// never depends on the flaky pushed nameservers and can't affect other apps or VPN hosts.
// Override the public resolvers with GROQ_DNS_SERVERS="1.1.1.1,8.8.8.8" if needed.
const PUBLIC_DNS = (process.env.GROQ_DNS_SERVERS || "1.1.1.1,8.8.8.8")
  .split(",").map((s) => s.trim()).filter(Boolean);

const groqResolver = new dns.promises.Resolver();
groqResolver.setServers(PUBLIC_DNS);

// Custom lookup: try the pinned public resolver first; on any failure fall back to
// the OS resolver so we never regress below default behavior.
function pinnedLookup(hostname, options, callback) {
  if (typeof options === "function") { callback = options; options = {}; }
  groqResolver.resolve4(hostname)
    .then((addrs) => {
      if (!addrs || addrs.length === 0) throw new Error("no A records");
      if (options && options.all) callback(null, addrs.map((address) => ({ address, family: 4 })));
      else callback(null, addrs[0], 4);
    })
    .catch(() => dns.lookup(hostname, options, callback));
}

const groqHttpsAgent = new https.Agent({ keepAlive: true, lookup: pinnedLookup });

function getClient() {
  if (!client) {
    if (!process.env.GROQ_API_KEY) {
      throw new Error("GROQ_API_KEY environment variable is not set.");
    }
    client = new OpenAI({
      apiKey: process.env.GROQ_API_KEY,
      baseURL: "https://api.groq.com/openai/v1",
      timeout: 20000,
      httpAgent: groqHttpsAgent,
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

      const choice = response.choices[0];
      const finish_reason = choice.finish_reason;
      const text = choice.message.content;

      // Detect truncated output — silent truncation causes extractWorkflowJson to return
      // null and the turn falls through to generating_failed with no explanation.
      if (finish_reason === "length") {
        const msg = `Response truncated (finish_reason=length, max_tokens=${max_tokens})`;
        if (options.failOnTruncation) {
          logger.warn(msg, { model });
          throw new Error(
            "The generated workflow was too large and got cut off. " +
            "Try requesting a simpler workflow or break it into smaller sub-processes."
          );
        }
        logger.warn(msg, { model });
      }

      logger.info(
        `Groq response | finish_reason: ${finish_reason} | ` +
        `prompt_tokens: ${response.usage.prompt_tokens} | completion_tokens: ${response.usage.completion_tokens}`
      );
      return text;
    } catch (e) {
      lastError = e;
      if (attempt < MAX_RETRIES) {
        const delayMs = 200 * Math.pow(4, attempt - 1);
        logger.warn(`Groq API attempt ${attempt}/${MAX_RETRIES} failed, retrying in ${delayMs}ms`, { error: e.message, model });
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
  }

  logger.error(`Groq API failed after ${MAX_RETRIES} attempts`, { error: lastError.message, model });
  throw lastError;
}

/**
 * Like chat() but forces JSON output via response_format: json_object.
 * Returns a parsed object directly — never a raw string.
 * Retries on both API errors and JSON parse failures.
 *
 * Rules:
 *   - The system prompt MUST mention "JSON" (Groq requirement for json_object mode).
 *   - Use for extraction + validation agents, NOT for generation (which needs free-text + JSON).
 */
async function chatJson(messages, system, options = {}) {
  const grok = getClient();

  const model = options.model || "llama-3.3-70b-versatile";
  const max_tokens = options.max_tokens || 2048;

  logger.info(`Groq JSON API call | model: ${model} | messages: ${messages.length}`);

  const MAX_RETRIES = 3;
  let lastError;

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const response = await grok.chat.completions.create({
        model,
        max_tokens,
        messages: [{ role: "system", content: system }, ...messages],
        response_format: { type: "json_object" },
      });

      const choice = response.choices[0];
      const finish_reason = choice.finish_reason;
      const text = choice.message.content;

      if (finish_reason === "length") {
        logger.warn(`chatJson: output truncated (finish_reason=length)`, { model, attempt });
        lastError = new Error("JSON response truncated — increase max_tokens or simplify the request");
        if (attempt < MAX_RETRIES) {
          await new Promise((r) => setTimeout(r, 200 * Math.pow(4, attempt - 1)));
          continue;
        }
        throw lastError;
      }

      try {
        const parsed = JSON.parse(text);
        logger.info(
          `Groq JSON response | prompt_tokens: ${response.usage.prompt_tokens} | ` +
          `completion_tokens: ${response.usage.completion_tokens}`
        );
        return parsed;
      } catch (parseError) {
        logger.warn(`chatJson: JSON parse failed on attempt ${attempt}`, {
          error: parseError.message,
          snippet: text.slice(0, 120),
        });
        lastError = parseError;
        if (attempt < MAX_RETRIES) {
          await new Promise((r) => setTimeout(r, 200 * Math.pow(4, attempt - 1)));
        }
      }
    } catch (e) {
      lastError = e;
      if (attempt < MAX_RETRIES) {
        const delayMs = 200 * Math.pow(4, attempt - 1);
        logger.warn(`Groq JSON API attempt ${attempt}/${MAX_RETRIES} failed`, { error: e.message, model });
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
  }

  logger.error(`Groq JSON API failed after ${MAX_RETRIES} attempts`, { error: lastError.message, model });
  throw lastError;
}

/**
 * Strict schema-constrained generation via Groq Structured Outputs.
 * Uses response_format: json_schema with strict:true — constrained decoding guarantees the
 * output matches the schema exactly (no invalid JSON, no missing/extra keys).
 *
 * IMPORTANT: strict mode is only supported on select models (gpt-oss-120b / gpt-oss-20b / kimi).
 * Default model is gpt-oss-120b — the planner's IR correctness is worth the model switch.
 *
 * @param {Array}  messages  [{role, content}]
 * @param {string} system    system prompt
 * @param {object} opts       { schema (JSON Schema), schemaName, model, max_tokens }
 * @returns {object} the parsed, schema-conformant object
 */
async function chatSchema(messages, system, opts = {}) {
  const grok = getClient();
  const model = opts.model || "openai/gpt-oss-120b";
  const max_tokens = opts.max_tokens || 8000;
  const schemaName = opts.schemaName || "response";
  if (!opts.schema) throw new Error("chatSchema requires opts.schema (a JSON Schema object).");

  logger.info(`Groq schema call | model: ${model} | schema: ${schemaName} | messages: ${messages.length}`);

  const MAX_RETRIES = 3;
  let lastError;

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const response = await grok.chat.completions.create({
        model,
        max_tokens,
        messages: [{ role: "system", content: system }, ...messages],
        response_format: {
          type: "json_schema",
          json_schema: { name: schemaName, schema: opts.schema, strict: true },
        },
      });

      const choice = response.choices[0];
      const text = choice.message.content;

      if (choice.finish_reason === "length") {
        logger.warn("chatSchema: output truncated (finish_reason=length)", { model, attempt, max_tokens });
        lastError = new Error("Schema response truncated — increase max_tokens or reduce scope");
        if (attempt < MAX_RETRIES) { await new Promise((r) => setTimeout(r, 200 * Math.pow(4, attempt - 1))); continue; }
        throw lastError;
      }

      const parsed = JSON.parse(text); // strict mode guarantees valid JSON; parse defensively anyway
      logger.info(
        `Groq schema response | finish_reason: ${choice.finish_reason} | ` +
        `prompt_tokens: ${response.usage.prompt_tokens} | completion_tokens: ${response.usage.completion_tokens}`
      );
      return parsed;
    } catch (e) {
      lastError = e;
      if (attempt < MAX_RETRIES) {
        const delayMs = 200 * Math.pow(4, attempt - 1);
        logger.warn(`Groq schema attempt ${attempt}/${MAX_RETRIES} failed, retrying in ${delayMs}ms`, { error: e.message, model });
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
  }

  logger.error(`Groq schema API failed after ${MAX_RETRIES} attempts`, { error: lastError.message, model });
  throw lastError;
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

module.exports = { chat, chatJson, chatSchema, extractWorkflowJson };
