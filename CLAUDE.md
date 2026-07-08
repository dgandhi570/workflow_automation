# Workflow AI Middleware — Project Reference

## What This Project Does

An AI-powered middleware that conducts a conversational interview with users and generates production-ready workflow JSON for the Yabx financial services platform. Users describe a loan/customer journey in natural language; the AI asks clarifying questions, extracts structured context, and outputs a complete workflow that can be saved directly to the Yabx workflow editor backend (Rails).

---

## Architecture

```
React UI (port 5173) → Express Server (port 3001) → Groq LLM API
                                                   → Rails Backend (port 3000)
```

### Multi-Agent System (server/src/agents/)

| Agent | File | Model | Role |
|-------|------|-------|------|
| Orchestrator | `orchestrator.js` | — | Session manager, conversation state machine, command dispatcher |
| Claude Client | `claudeClient.js` | `llama-3.3-70b-versatile` | Groq API wrapper (OpenAI-compatible). `chat`, `chatJson` (json_object), `chatSchema` (strict json_schema) |
| Extraction Agent | `extractionAgent.js` | `llama-3.1-8b-instant` | Context parser for gathering/gating; runs after each user turn (blocking) |
| **Planner Agent** | `plannerAgent.js` | `openai/gpt-oss-120b` | **Transcript → Workflow-Spec IR** via strict Structured Outputs. The generation brain. |
| **Verifier Agent** | `verifierAgent.js` | `openai/gpt-oss-120b` | Grounding/completeness critic: audits the IR vs. transcript (missing / hallucinated steps) |
| Validator Agent | `validatorAgent.js` | `llama-3.1-8b-instant` | Two-tier validation: fast local structural checks + optional semantic AI check |

### Generation Pipeline — Plan → Compile → Verify (IR-centric)

Workflow generation does NOT free-generate JSON from the flat context bag (that was lossy for
complex branched journeys — it dropped sequence/branches/steps and hallucinated entities). Instead:

```
transcript ──Planner(gpt-oss-120b, strict schema)──► Workflow-Spec IR ──compileIR() [pure code]──► nodes/edges
                                                          │                                            │
                                              Verifier audits IR vs transcript              validateWorkflow()
                                              (missing/hallucinated → 1 repair)
```

- **IR** (`src/ir/workflowSpecSchema.js`): ordered, branch-aware, evidence-grounded step list — the single source of truth. Stored on `session.ir`.
- **Compiler** (`src/ir/compileWorkflow.js`): `compileIR(ir)` deterministically emits the internal `{journey,nodes,edges,positions}`. Structural invariants (2-output conditionals, `{value,label}`, positions, journey metadata) are **correct by construction** — `normalizeWorkflow` is now just a belt-and-suspenders.
- **Confirmation shows the IR**: entering `confirming`, the orchestrator plans and renders the IR as a numbered flow. On "yes" it compiles the *already-shown* plan (fast, ~1s, no LLM). `/generate` re-plans fresh; refinement is just another planning turn (re-plan from the transcript incl. the change).
- **Grounding**: every IR step carries an `evidence` field citing the user statement that justifies it — this is what prevents phantom nodes (KYC/age/amount) and the loss of user-stated steps.

**Note**: Despite the repo name, this uses **Groq API** (OpenAI-compatible), not Anthropic Claude.

---

## Conversation Phase State Machine

```
idle → gathering → confirming → generated → complete
```

- **gathering**: AI asks clarifying questions; extraction agent silently builds context
- **confirming**: AI summarizes requirements and asks user to confirm before generating
- **generated**: Workflow JSON produced; user can refine or save
- **complete**: Workflow saved to Rails

Rules enforced by orchestrator:
- Minimum 3 user turns before generation is allowed
- Falls back to gathering if user rejects confirmation
- Commands: `/generate`, `/reset`, `save`

---

## Key Files

```
server/src/
├── index.js                  # Express entry, CORS, helmet, rate-limit (30/min), routes
├── agents/
│   ├── claudeClient.js       # Groq wrapper; chat() + JSON block extractor
│   ├── orchestrator.js       # In-memory session store (Map, TTL 1hr), phase logic
│   ├── extractionAgent.js    # Async context extraction → merged into session
│   └── validatorAgent.js     # Local schema checks + optional AI semantic check
├── routes/
│   ├── workflow.js           # /chat, /validate, /save, /export, /existing
│   └── session.js            # /create, /:sessionId
├── services/
│   └── railsService.js       # Rails backend fetch/save (gracefully degrades)
├── prompts/
│   └── systemPrompt.js       # Auto-built system prompt from nodeSchema
└── utils/
    ├── nodeSchema.js          # All 12+ node type definitions + valid properties
    ├── workflowExamples.js    # Few-shot examples injected into system prompt
    └── workflowExporter.js   # Internal AI format → production Yabx format transform

client/src/
├── hooks/useChat.js           # All chat state: session, messages, phase, workflow, context
├── components/
│   ├── MessageBubble.jsx      # Markdown + JSON syntax highlighting
│   ├── WorkflowPanel.jsx      # Right sidebar: workflow JSON + validation results + save
│   ├── WorkflowVisualizer.jsx # Visual DAG of the workflow
│   ├── PhaseIndicator.jsx     # Phase progress UI
│   ├── ContextPanel.jsx       # Shows extracted context (APIs, teams, variables)
│   └── StarterPrompts.jsx     # Quick-start example buttons
└── services/api.js            # Axios wrapper for all API calls
```

---

## Workflow JSON: Two Formats

### Internal AI Format (what the LLM generates)
```json
{
  "journey": {
    "name": "Workflow Name",
    "targetType": "Customer",
    "teams": ["CDE", "Credit Rule"],
    "variables": ["credit_decision"],
    "apiCalls": ["CDE", "Rule Engine"],
    "userActions": ["get_personal_info"]
  },
  "nodes": [
    {
      "uuid": "node-id",
      "type": "start|stop|conditional|apiCall|userInteraction|review|setVariable|...",
      "name": "Display Name",
      "outputs": ["next-node-uuid"],
      "properties": {}
    }
  ],
  "edges": [
    { "source": "a", "sourceHandle": "b", "target": "c", "targetHandle": null }
  ],
  "positions": { "node-uuid": { "x": 100, "y": 100 } }
}
```

### Production Format (what `workflowExporter.js` outputs for Rails/Yabx website)
```json
{
  "name": "...",
  "description": null,
  "target_type": "Customer",
  "nodes": [...],          // Backend node definitions
  "flow": {
    "nodes": [...],        // React Flow nodes with visual config + dimensions
    "edges": [...],        // React Flow edges
    "globalData": {...}    // Journey metadata
  },
  "variables": [...],
  "teams": [...],
  "api_calls": [...],
  "user_actions": [...]
}
```

Key transformations in `workflowExporter.js`:
- Normalizes all references to `{ label, value }` format
- Maps conditional operators (`"greater"` → `">"`)
- Adds visual React Flow config (node type, dimensions, styling)
- Builds input maps for bidirectional edge tracking

---

## Node Types (defined in `utils/nodeSchema.js`)

| Type | Outputs | Key Properties |
|------|---------|----------------|
| `start` | 1 | — |
| `stop` | 0 | — |
| `conditional` | 2 (a=true, b=false) | condition_type, variable, comparator, comparator_type |
| `apiCall` | 1 | api_call, parameters |
| `userInteraction` | 1 | actions[], parameters, enable_payload, enable_extraction |
| `review` | 2 (approve/reject) | teams[] |
| `setVariable` | 1 | variable, value_type, type_of_value, value |
| `textMessage` | 1 | template, template_frequency |
| `delay` | 1 | delay_type, delay_duration |
| `wait_for_event` | 1 | item_type |
| `split` | n | code |
| `join` | 1 | — |
| `triggerProcess` | 1 | process_name |

---

## API Endpoints

| Method | Path | Purpose |
|--------|------|---------|
| POST | `/api/session/create` | Start a new conversation session |
| GET | `/api/session/:sessionId` | Get full session state |
| POST | `/api/workflow/chat` | Send message → get AI reply + workflow |
| POST | `/api/workflow/validate` | Validate a workflow JSON |
| POST | `/api/workflow/save` | Save session workflow to Rails |
| GET | `/api/workflow/session/:sessionId/workflow` | Get current workflow JSON |
| POST | `/api/workflow/export` | Transform internal → production format |
| GET | `/api/workflow/existing` | List workflows from Rails |

---

## Environment Variables (server/.env)

```
GROQ_API_KEY=...                         # Required — Groq LLM API
PORT=3001
NODE_ENV=development
RAILS_BACKEND_URL=http://localhost:3000  # Rails workflow backend
RAILS_AUTH_TOKEN=...                     # JWT for Rails auth
ALLOWED_ORIGINS=http://localhost:5173,http://localhost:3000
RATE_LIMIT_WINDOW_MS=60000               # 60s window
RATE_LIMIT_MAX=30                        # 30 req/min
```

---

## Running the Project

```bash
# Root — both client + server with concurrently
npm run dev

# Server only
cd server && npm run dev     # nodemon on port 3001

# Client only
cd client && npm run dev     # vite on port 5173

# Production (Docker)
docker-compose up
```

---

## Design Decisions & Constraints

- **Dual-layer sessions**: In-memory Map (L1 hot cache, 7-day TTL) + MongoDB (system of record, 90-day TTL). Server restarts reload active sessions from MongoDB. `session_archive` collection stores completed workflows permanently for future RAG / fine-tuning.
- **Session persistence**: Client stores `sessionId` in `localStorage` (`yabx_workflow_session_id`). On reload, the client resumes from the stored ID rather than creating a new session.
- **Extraction agent**: Runs synchronously (awaited) after each user turn. If it fails, conversation continues with the previous context.
- **Save authority**: All saves flow through `requestSave()` in orchestrator — the single gated path that enforces validation → idempotency → content-bound human confirmation → audit. No direct bypass exists.
- **Two-tier validation**: Local structural checks always run; AI semantic validation is optional and degrades gracefully.
- **Format separation**: AI generates in an internal format optimized for reasoning; `workflowExporter.js` is the single transformation layer to production format.
- **Few-shot prompting**: Real workflow examples in `workflowExamples.js` are injected into the system prompt to teach the LLM exact JSON conventions.
- **Minimum turn gate**: Orchestrator blocks generation until ≥3 user turns to ensure sufficient requirements gathering.
- **Rails graceful fallback**: If Rails backend is unavailable, generation and refinement still work; only save/list fail.

---

## Domain Context (Yabx Financial Services)

Workflows model customer journeys for financial products:
- **Target types**: Customer, Lead, Application
- **Common teams**: CDE (Customer Data Enrichment), Credit Rule, Underwriting, Operations
- **Common APIs**: CDE, Rule Engine, KYC, Bureau
- **Common variables**: `credit_decision`, `credit_limit`, `eligibility_status`, `loan_amount`
- **Typical flow**: Collect info → API checks → conditional credit decision → review → approve/reject → notify

All generated workflows must be importable into the Yabx React-Flow-based workflow editor via the Rails backend.

### Platform architecture & where this project fits (READ THIS)

Yabx is a **multi-partner** Loan Management System built on **config-over-code**: each lending partner has a different journey, so the journey is *configured*, not coded. Components:
- **Rails LMS** — eligibility, loan creation, disbursement, EMI, repayment.
- **Scoring Engine** — risk/eligibility scores.
- **Tetris (KYC service)** — defines **dynamic form templates** (named screens like "Customer Details", "Employment Details" with fields/validations). Data collection uses these templates — **not ad-hoc documents**. The workflow references a template; the Retailer Portal renders it.
- **Retailer Portal** — thin frontend; renders whatever the Workflow returns. No business logic.
- **Workflow Engine** — the runtime orchestrator/state machine that executes a workflow config.

**Canonical journey:** identify customer → check eligibility (LMS) → customer confirmation → scoring → display loan options (tenure/repayment) → collect KYC (Tetris templates) → create loan (LMS) → disburse (LMS) → success.

**This project = the Agentic AI middleware that automates *creation* of those workflow configs** (previously a manual, days-to-weeks job per partner). It does NOT change execution — the Workflow Engine runs the generated config exactly as today. Because the platform is multi-partner, **do not bake in market/religion-specific assumptions** (e.g. Islamic-finance-only rules) — keep validation and prompts partner-agnostic.

Full detail lives in the auto-memory: `reference_lms_system_architecture.md`.
