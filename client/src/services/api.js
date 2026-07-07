import axios from "axios";

const api = axios.create({
  baseURL: "/api",
  timeout: 120000, // 2 minutes for AI responses
  headers: { "Content-Type": "application/json" },
});

api.interceptors.response.use(
  (res) => res.data,
  (err) => {
    const data = err.response?.data;
    const msg = data?.error || data?.message || err.message || "Network error";
    const error = new Error(msg);
    // Preserve status + body so callers can react to e.g. a 422 validation gate.
    error.status = err.response?.status;
    error.data = data;
    return Promise.reject(error);
  }
);

export const sessionApi = {
  create:      ()         => api.post("/session/create"),
  get:         (id)       => api.get(`/session/${id}`),
  list:        ()         => api.get("/session"),
  getMessages: (id)       => api.get(`/session/${id}/messages`),
};

export const workflowApi = {
  chat: (sessionId, message) => api.post("/workflow/chat", { sessionId, message }),
  validate: (workflow) => api.post("/workflow/validate", { workflow }),
  save: (sessionId, confirm = false) => api.post("/workflow/save", { sessionId, confirm }),
  getWorkflow: (sessionId) => api.get(`/workflow/session/${sessionId}/workflow`),
  exportWorkflow: (workflow) => api.post("/workflow/export", { workflow }),
  getExisting: () => api.get("/workflow/existing"),
};
