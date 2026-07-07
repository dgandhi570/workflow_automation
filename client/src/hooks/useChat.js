import { useState, useCallback, useRef, useEffect } from "react";
import { sessionApi, workflowApi } from "../services/api";

// In development, connect directly to the Express backend to avoid Vite proxy
// buffering SSE streams. In production the app and API share the same origin.
const SSE_BASE = import.meta.env.DEV ? "http://localhost:3001" : "";

// Key under which the active session ID is persisted across page reloads.
// Cleared when the user explicitly starts a new session (reset / "New Workflow").
const SESSION_STORAGE_KEY = "yabx_workflow_session_id";

const STARTER_PROMPTS = [
  "Create a personal loan journey for salaried employees",
  "Build a KYC verification workflow for new customers",
  "Design a business loan application flow with manual review",
  "Create a credit card application journey with risk checks",
];

// ── Save-result message helpers ────────────────────────────────────────────
function saveSuccessMessage(res) {
  if (res?.status === "saved") return `✅ **Workflow saved successfully!** Workflow ID: \`${res.savedId || "saved"}\``;
  if (res?.status === "deduped") return "ℹ️ This exact workflow was already saved in this session — nothing to do.";
  return null;
}

function saveErrorMessage(err) {
  // The server returns 422 + a validation payload when the structural gate fails.
  if (err?.status === 422 || err?.data?.status === "invalid") {
    const errs = (err?.data?.validation?.errors || []).map((e) => `- ⚠️ ${e}`).join("\n");
    return `❌ This workflow can't be saved — it has structural errors:\n${errs || err.message}`;
  }
  return `❌ Failed to save: ${err?.message || "unknown error"}`;
}

export function useChat() {
  const [sessionId, setSessionId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [phase, setPhase] = useState("idle");
  const [currentWorkflow, setCurrentWorkflow] = useState(null);
  const [progressiveWorkflow, setProgressiveWorkflow] = useState(null);
  const [sseConnected, setSseConnected] = useState(false);
  const [validation, setValidation] = useState(null);
  const [error, setError] = useState(null);
  const [isSaving, setIsSaving] = useState(false);
  const [pendingSave, setPendingSave] = useState(null); // { validation, workflowName } when awaiting confirm
  const [context, setContext] = useState({});
  const abortRef = useRef(null);
  const sessionIdRef = useRef(null);
  const sseRef = useRef(null);

  useEffect(() => {
    sessionIdRef.current = sessionId;
  }, [sessionId]);

  // Open SSE connection when a session is established
  useEffect(() => {
    if (!sessionId) return;

    // Bypass Vite dev-proxy by connecting directly to the Express server.
    // Vite's proxy buffers HTTP responses, breaking SSE streaming.
    const sse = new EventSource(`${SSE_BASE}/api/workflow/stream/${sessionId}`);
    sseRef.current = sse;

    sse.onopen = () => setSseConnected(true);
    sse.onerror = () => setSseConnected(false);

    sse.addEventListener("node_added", (e) => {
      const { node } = JSON.parse(e.data);
      setProgressiveWorkflow((prev) => {
        const nodes = [...(prev?.nodes || []), node];
        const positions = { ...(prev?.positions || {}) };
        if (node.position) positions[node.uuid] = node.position;
        return {
          journey: prev?.journey || {},
          edges: prev?.edges || [],
          ...prev,
          nodes,
          positions,
          _progressive: true,
        };
      });
    });

    sse.addEventListener("node_removed", (e) => {
      const { nodeId } = JSON.parse(e.data);
      setProgressiveWorkflow((prev) => {
        if (!prev) return prev;
        const nodes = prev.nodes.filter((n) => n.uuid !== nodeId);
        const positions = { ...(prev.positions || {}) };
        delete positions[nodeId];
        return { ...prev, nodes, positions };
      });
    });

    sse.addEventListener("edge_added", (e) => {
      const { edge } = JSON.parse(e.data);
      setProgressiveWorkflow((prev) => ({
        journey: prev?.journey || {},
        nodes: prev?.nodes || [],
        positions: prev?.positions || {},
        ...prev,
        edges: [...(prev?.edges || []), edge],
        _progressive: true,
      }));
    });

    sse.addEventListener("edge_removed", (e) => {
      const { edgeId } = JSON.parse(e.data);
      setProgressiveWorkflow((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          edges: (prev.edges || []).filter((ed) => ed.id !== edgeId),
        };
      });
    });

    sse.addEventListener("node_state", (e) => {
      const { nodeId, state } = JSON.parse(e.data);
      setProgressiveWorkflow((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          nodes: prev.nodes.map((n) =>
            n.uuid === nodeId ? { ...n, _state: state } : n
          ),
        };
      });
    });

    // Final workflow generated — clear progressive view (chat response has the real workflow)
    sse.addEventListener("generation_done", () => {
      setProgressiveWorkflow(null);
      setSseConnected(false);
    });

    return () => {
      sse.close();
      sseRef.current = null;
      setSseConnected(false);
    };
  }, [sessionId]);

  const addMessage = useCallback((role, content, meta = {}) => {
    setMessages((prev) => [
      ...prev,
      {
        id: Date.now() + Math.random(),
        role,
        content,
        timestamp: new Date(),
        ...meta,
      },
    ]);
  }, []);

  const resumeSession = useCallback(async (sessionId) => {
    try {
      setIsLoading(true);
      setError(null);

      // Close any existing SSE connection
      if (sseRef.current) { sseRef.current.close(); sseRef.current = null; }

      // Fetch session state + message history in parallel
      const [session, { messages: history }, workflowData] = await Promise.all([
        sessionApi.get(sessionId),
        sessionApi.getMessages(sessionId),
        sessionApi.get(sessionId).then(s =>
          s.hasWorkflow ? workflowApi.getWorkflow(sessionId).catch(() => null) : null
        ),
      ]);

      // Restore state
      setSessionId(sessionId);
      setPhase(session.phase || "gathering");
      setContext(session.context || {});
      setValidation(null);
      setProgressiveWorkflow(null);
      setSseConnected(false);
      setPendingSave(null);
      setCurrentWorkflow(workflowData?.workflow || null);

      // Rebuild message list from stored history
      const restored = history
        .filter((m) => m.role === "user" || m.role === "assistant")
        .map((m, i) => ({
          id: i,
          role: m.role,
          content: m.content,
          timestamp: new Date(),
          hasWorkflow: m.role === "assistant" && !!workflowData?.workflow && i === history.length - 1,
        }));
      setMessages(restored);
      return restored.length; // let initialize() know whether there's history to show
    } catch (err) {
      setError(err.message);
      throw err; // re-throw so initialize() can detect a failed resume and create a new session
    } finally {
      setIsLoading(false);
    }
  }, []);

  const initialize = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      // Resume existing session if one is stored — avoids creating a new session
      // on every page reload. resumeSession re-throws on 404/expired so we fall
      // through to the create-new path below.
      const savedId = localStorage.getItem(SESSION_STORAGE_KEY);
      if (savedId) {
        try {
          const messageCount = await resumeSession(savedId);
          if (messageCount > 0) return; // Has history — show it, skip welcome
          // Session exists but is empty — fall through to show welcome message
        } catch {
          // Session expired or server restarted — start fresh
          localStorage.removeItem(SESSION_STORAGE_KEY);
        }
      }

      // No stored session or expired — create a new one
      if (!localStorage.getItem(SESSION_STORAGE_KEY)) {
        const { sessionId: sid } = await sessionApi.create();
        localStorage.setItem(SESSION_STORAGE_KEY, sid);
        setSessionId(sid);
      }
      setPhase("gathering");
      addMessage("assistant", `Hello! I'm your **Workflow Architect AI**. 👋

I'll help you design a customer journey workflow by asking you the right questions, then generate the complete workflow JSON that your platform can use directly.

**To get started**, describe the workflow you want to create. For example:
- "Create a personal loan journey for salaried employees"
- "Build a KYC verification flow for new customers"
- "Design a credit underwriting workflow"

Or pick one of the quick starts below, or describe your own use case in detail.`);
      setMessages((prev) => [
        ...prev,
        {
          id: "starters",
          role: "system",
          type: "starters",
          starters: STARTER_PROMPTS,
        },
      ]);
    } catch (err) {
      setError(err.message);
      addMessage("system_error", `Failed to connect: ${err.message}. Make sure the middleware server is running on port 3001.`);
    } finally {
      setIsLoading(false);
    }
  }, [addMessage, resumeSession]);

  const sendMessage = useCallback(async (message) => {
    if (!sessionId || isLoading || !message.trim()) return;

    addMessage("user", message);
    setIsLoading(true);
    setError(null);

    try {
      const result = await workflowApi.chat(sessionId, message);

      setPhase(result.phase || "gathering");

      if (result.workflow) {
        setCurrentWorkflow(result.workflow);
        setProgressiveWorkflow(null); // final workflow replaces progressive view
      }
      if (result.validation) {
        setValidation(result.validation);
      }

      if (sessionId) {
        sessionApi.get(sessionId).then((s) => {
          if (s.context && Object.keys(s.context).length > 0) {
            setContext(s.context);
          }
        }).catch(() => {});
      }

      addMessage("assistant", result.reply, {
        hasWorkflow: !!result.workflow,
        phase: result.phase,
      });
    } catch (err) {
      setError(err.message);
      addMessage("assistant", `Sorry, I encountered an error: **${err.message}**\n\nPlease try again.`, {
        isError: true,
      });
    } finally {
      setIsLoading(false);
    }
  }, [sessionId, isLoading, addMessage]);

  // Step 1: request a save. The server refuses invalid workflows (422) and,
  // for valid ones, returns "confirmation_required" WITHOUT pushing — we then
  // surface a human-in-the-loop confirm step rather than saving silently.
  const saveWorkflow = useCallback(async () => {
    if (!sessionId || !currentWorkflow || isSaving) return;
    setIsSaving(true);
    try {
      const res = await workflowApi.save(sessionId, false);
      const success = saveSuccessMessage(res);
      if (success) {
        setPendingSave(null);
        addMessage("assistant", success);
      } else if (res.status === "confirmation_required" || res.requiresConfirmation) {
        setPendingSave({ validation: res.validation || null, workflowName: res.workflowName });
      } else {
        addMessage("assistant", "Couldn't save right now. Please try again.");
      }
    } catch (err) {
      setPendingSave(null);
      addMessage("assistant", saveErrorMessage(err));
    } finally {
      setIsSaving(false);
    }
  }, [sessionId, currentWorkflow, isSaving, addMessage]);

  // Step 2: the human approved — push to the backend.
  const confirmSave = useCallback(async () => {
    if (!sessionId || isSaving) return;
    setIsSaving(true);
    try {
      const res = await workflowApi.save(sessionId, true);
      setPendingSave(null);
      addMessage("assistant", saveSuccessMessage(res) || "Couldn't save right now. Please try again.");
    } catch (err) {
      setPendingSave(null);
      addMessage("assistant", saveErrorMessage(err));
    } finally {
      setIsSaving(false);
    }
  }, [sessionId, isSaving, addMessage]);

  const cancelSave = useCallback(() => setPendingSave(null), []);

  const reset = useCallback(() => {
    if (sseRef.current) {
      sseRef.current.close();
      sseRef.current = null;
    }
    // Clear persisted session so initialize() creates a new one instead of resuming
    localStorage.removeItem(SESSION_STORAGE_KEY);
    setMessages([]);
    setSessionId(null);
    setPhase("idle");
    setCurrentWorkflow(null);
    setProgressiveWorkflow(null);
    setSseConnected(false);
    setValidation(null);
    setError(null);
    setContext({});
    setPendingSave(null);
    initialize();
  }, [initialize]);

  return {
    sessionId,
    messages,
    isLoading,
    phase,
    currentWorkflow,
    progressiveWorkflow,
    sseConnected,
    validation,
    error,
    isSaving,
    pendingSave,
    context,
    initialize,
    sendMessage,
    saveWorkflow,
    confirmSave,
    cancelSave,
    reset,
    resumeSession,
  };
}
