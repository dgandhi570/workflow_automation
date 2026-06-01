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
| Claude Client | `claudeClient.js` | `llama-3.3-70b-versatile` | Groq API wrapper (OpenAI-compatible), JSON extraction from mixed text |
| Extraction Agent | `extractionAgent.js` | `llama-3.1-8b-instant` | Non-blocking background context parser after each user turn |
| Validator Agent | `validatorAgent.js` | `llama-3.1-8b-instant` | Two-tier validation: fast local structural checks + optional semantic AI check |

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

- **In-memory sessions**: Fast, no external deps; TTL 1hr auto-cleanup. Not multi-instance safe — would need Redis for production scale.
- **Non-blocking extraction**: Extraction agent fires after each message but never blocks the reply. If it fails, conversation continues.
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
