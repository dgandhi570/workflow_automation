const express = require("express");
const router = express.Router();
const { processMessage, getSession, requestSave, normalizeWorkflow } = require("../agents/orchestrator");
const { compileIR } = require("../ir/compileWorkflow");
const { validateWorkflow } = require("../agents/validatorAgent");
const railsService = require("../services/railsService");
const { transformToExportFormat } = require("../utils/workflowExporter");
const sseManager = require("../utils/sseManager");
const logger = require("../utils/logger");

// Map a requestSave() status to an HTTP status code.
function saveStatusToHttp(status) {
  switch (status) {
    case "saved":
    case "deduped":
    case "confirmation_required":
      return 200;
    case "invalid":
      return 422;
    case "no_workflow":
    case "not_found":
      return 404;
    case "failed":
      return 502;
    default:
      return 400;
  }
}

// Build a client-safe response body from a requestSave() result.
// Never leaks the raw backend error message (info-leak).
function toSaveResponse(result) {
  const body = { status: result.status, validation: result.validation || null };
  switch (result.status) {
    case "saved":
    case "deduped":
      body.success = true;
      body.savedId = result.savedId;
      break;
    case "confirmation_required":
      body.requiresConfirmation = true;
      body.workflowName = result.workflowName;
      break;
    case "invalid":
      body.error = "Workflow is structurally invalid and cannot be saved.";
      break;
    case "no_workflow":
      body.error = "No workflow generated yet.";
      break;
    case "not_found":
      body.error = "Session not found or expired.";
      break;
    case "failed":
      body.error = "Failed to save workflow to the backend.";
      break;
    default:
      body.error = "Could not process the save request.";
  }
  return body;
}

/**
 * POST /api/workflow/chat
 * Main conversational endpoint. Send a message and get a reply.
 *
 * Body: { sessionId: string, message: string }
 * Response: { reply, phase, workflow, validation, sessionId }
 */
router.post("/chat", async (req, res) => {
  const { sessionId, message } = req.body;

  if (!sessionId || typeof sessionId !== "string") {
    return res.status(400).json({ error: "sessionId is required." });
  }
  if (!message || typeof message !== "string" || message.trim().length === 0) {
    return res.status(400).json({ error: "message is required." });
  }

  const session = getSession(sessionId);
  if (!session) {
    return res.status(404).json({ error: "Session not found or expired. Please create a new session." });
  }

  try {
    const result = await processMessage(sessionId, message.trim());
    res.json({ ...result, sessionId });
  } catch (error) {
    logger.error("Workflow chat error", { error: error.message, sessionId });
    const isConnectionError =
      error.message === "Connection error." ||
      ["ECONNREFUSED", "ENOTFOUND", "ETIMEDOUT", "ECONNRESET"].includes(error.code);
    if (isConnectionError) {
      return res.status(503).json({
        error: "AI service is temporarily unavailable — please try again in a moment.",
      });
    }
    res.status(500).json({
      error: "Failed to process message.",
      details: error.message,
    });
  }
});

/**
 * POST /api/workflow/validate
 * Validates a workflow JSON without saving.
 *
 * Body: { workflow: object }
 */
router.post("/validate", async (req, res) => {
  const { workflow } = req.body;
  if (!workflow) {
    return res.status(400).json({ error: "workflow JSON is required." });
  }

  try {
    const result = await validateWorkflow(workflow);
    res.json(result);
  } catch (error) {
    logger.error("Workflow validate error", { error: error.message });
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /api/workflow/save
 * Saves a workflow to the production backend — gated and audited.
 *
 * Body: { sessionId: string, confirm?: boolean }  (preferred)
 *   or  { workflow: object, confirm?: boolean }   (direct)
 *
 * Two-step, human-in-the-loop contract:
 *   - First call (confirm omitted/false) → 200 { status:"confirmation_required" }
 *     for a valid workflow, or 422 { status:"invalid", validation } for a bad one.
 *     Nothing is pushed to the backend.
 *   - Second call (confirm:true) → 200 { status:"saved", savedId } on success.
 *   - Repeat of an already-saved workflow → 200 { status:"deduped" } (idempotent).
 */
router.post("/save", async (req, res) => {
  const { sessionId, confirm } = req.body;

  // All saves must go through the orchestrator's requestSave() — the single
  // authority that enforces validation → idempotency → content-bound confirmation
  // → audit in order. There is no direct-workflow path: removing it ensures there
  // is only one way to push to the backend, and it cannot be bypassed.
  if (!sessionId) {
    return res.status(400).json({ error: "sessionId is required to save a workflow." });
  }

  const result = await requestSave(sessionId, { confirm: confirm === true });
  return res.status(saveStatusToHttp(result.status)).json(toSaveResponse(result));
});

/**
 * GET /api/workflow/session/:sessionId/workflow
 * Returns the current workflow JSON for a session.
 */
router.get("/session/:sessionId/workflow", (req, res) => {
  const session = getSession(req.params.sessionId);
  if (!session) {
    return res.status(404).json({ error: "Session not found." });
  }
  // Final, saveable workflow.
  if (session.workflow) {
    return res.json({ workflow: session.workflow, phase: session.phase });
  }
  // Mid-confirmation: no final workflow yet, but a planned IR exists — return a compiled DRAFT
  // preview so a page reload rehydrates the live canvas instead of showing an empty panel.
  if (session.ir) {
    try {
      return res.json({ preview: normalizeWorkflow(compileIR(session.ir)), phase: session.phase });
    } catch (e) {
      logger.warn("Preview compile on GET failed", { error: e.message });
    }
  }
  return res.status(404).json({ error: "No workflow generated yet." });
});

/**
 * POST /api/workflow/export
 * Transforms the AI-generated internal workflow JSON into the production export
 * format that the Yabx workflow website accepts for upload/import.
 *
 * Body: { workflow: object }  (the internal AI format with journey/nodes/edges/positions)
 * Response: production-format JSON ready for website upload
 */
router.post("/export", (req, res) => {
  const { workflow } = req.body;
  if (!workflow) {
    return res.status(400).json({ error: "workflow is required." });
  }
  try {
    const exported = transformToExportFormat(workflow);
    res.json(exported);
  } catch (error) {
    logger.error("Workflow export transform error", { error: error.message });
    res.status(500).json({ error: `Export failed: ${error.message}` });
  }
});

/**
 * GET /api/workflow/session/:sessionId/export
 * Returns the current session workflow in production export format.
 */
router.get("/session/:sessionId/export", (req, res) => {
  const session = getSession(req.params.sessionId);
  if (!session) return res.status(404).json({ error: "Session not found." });
  if (!session.workflow) return res.status(404).json({ error: "No workflow generated yet." });
  try {
    const exported = transformToExportFormat(session.workflow);
    res.json(exported);
  } catch (error) {
    logger.error("Session export error", { error: error.message });
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/workflow/stream/:sessionId
 * Server-Sent Events (SSE) endpoint — pushes live workflow updates to the client.
 *
 * Events pushed:
 *   preview         → { workflow }   live DRAFT compiled from a background plan during gathering
 *   generation_done → { nodeCount }  final workflow is ready
 */
router.get("/stream/:sessionId", (req, res) => {
  const session = getSession(req.params.sessionId);
  if (!session) {
    return res.status(404).json({ error: "Session not found." });
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no"); // disable nginx buffering
  res.flushHeaders();

  sseManager.addConnection(req.params.sessionId, res);

  // If final workflow already exists, signal immediately
  if (session.workflow) {
    res.write(`event: generation_done\ndata: ${JSON.stringify({ nodeCount: session.workflow.nodes?.length || 0 })}\n\n`);
  }

  const keepAlive = setInterval(() => {
    try { res.write(": keepalive\n\n"); } catch (_) {}
  }, 25000);

  req.on("close", () => {
    clearInterval(keepAlive);
    sseManager.removeConnection(req.params.sessionId);
  });
});

/**
 * GET /api/workflow/existing
 * Returns list of workflows from the Rails backend (for reference).
 */
router.get("/existing", async (req, res) => {
  try {
    const workflows = await railsService.getWorkflowList();
    res.json({ workflows });
  } catch (error) {
    logger.error("Fetch existing workflows error", { error: error.message });
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
