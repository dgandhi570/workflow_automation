# Workflow AI Builder — Project Synopsis
> Complete context document for business overview, investor pitch, or product brief.
> Last updated: June 2026

---

## 1. What Is This?

**Workflow AI Builder** is an AI-powered product that lets non-technical business users design complex customer journey workflows through a natural conversation — no coding, no drag-and-drop, no training required.

A user types: *"Create a personal loan eligibility workflow for salaried employees"* — and through a guided Q&A conversation, the AI builds a complete, production-ready workflow that can be deployed directly into the Yabx financial services platform.

**The core insight:** Business analysts and product managers understand their workflows. They just can't express them in the technical JSON format that workflow engines require. This product bridges that gap.

---

## 2. The Problem Being Solved

### For Yabx (B2B SaaS — Financial Services Platform)
- Yabx provides a workflow engine to banks, NBFCs, and fintechs to model customer journeys (loan applications, KYC, credit underwriting, etc.)
- **Current pain:** Customers need technical teams to configure workflows using a visual editor. This creates a bottleneck — business teams must wait for developers.
- **The ask:** Can business users describe what they want in plain language and get a production-ready workflow?

### The Gap This Fills
| Without AI Builder | With AI Builder |
|---|---|
| BA writes requirements → Developer codes workflow | BA describes workflow in chat → AI generates it instantly |
| Days/weeks of back-and-forth | Minutes |
| Technical knowledge required | Zero technical knowledge required |
| Error-prone manual JSON editing | Validated, production-ready output |

---

## 3. How It Works (User Journey)

```
1. User opens the app and types their workflow idea
   e.g. "I need a personal loan journey for salaried employees"

2. AI asks targeted clarifying questions:
   → Who is the target customer?
   → What eligibility criteria apply? (salary, credit score, age)
   → What documents/data to collect?
   → Which APIs need to be called? (credit bureau, KYC, etc.)
   → What happens on approval? On rejection?
   → Any manual review steps needed?

3. As the user answers, a live canvas preview builds in real-time
   → Nodes appear progressively on the right panel
   → Start → Collect Info → API Check → Decision → Approve/Reject

4. Once all information is gathered, the AI generates the complete workflow JSON

5. User can review, refine, export, or push directly to the Yabx backend
```

---

## 4. Product Architecture

```
┌─────────────────────────────────────────────────────────┐
│                    React UI (port 5173)                  │
│  Chat Panel (left)        │  Live Canvas (right)         │
│  • Conversation history   │  • Real-time node preview    │
│  • Phase progress bar     │  • Final workflow diagram    │
│  • Context extraction     │  • JSON / Overview / Nodes   │
└───────────────────────────┴─────────────────────────────┘
                            │
                     HTTP + SSE (Server-Sent Events)
                            │
┌─────────────────────────────────────────────────────────┐
│               Express.js API Server (port 3001)          │
│                                                          │
│  ┌─────────────────────────────────────────────────┐    │
│  │              Multi-Agent Pipeline                │    │
│  │                                                  │    │
│  │  1. Orchestrator      — Session state machine    │    │
│  │  2. Extraction Agent  — Background context parser│    │
│  │  3. Main LLM          — Conversational AI        │    │
│  │  4. Intent Resolver   — Deterministic node builder│   │
│  │  5. Zone Manager      — Canvas layout + SSE emit │    │
│  │  6. Validator Agent   — Structural + semantic QA │    │
│  └─────────────────────────────────────────────────┘    │
│                                                          │
│  Session Store: In-memory Map + JSON file persistence    │
└──────────────────────────┬──────────────────────────────┘
                           │
              ┌────────────┴──────────────┐
              │                           │
    Groq LLM API                   Rails Backend
    (llama-3.3-70b)                (Yabx Platform)
    fast + cheap                   Save/deploy workflows
```

---

## 5. Tech Stack

| Layer | Technology | Why |
|---|---|---|
| Frontend | React 18 + Vite | Fast, component-based |
| Styling | Inline CSS + CSS variables | No build-time deps, themeable |
| Backend | Node.js + Express | Lightweight, async-friendly |
| LLM Provider | Groq API (OpenAI-compatible) | Fast inference, cheap |
| Main model | `llama-3.3-70b-versatile` | Quality conversational AI |
| Extraction model | `llama-3.1-8b-instant` | Fast background extraction |
| Real-time | Server-Sent Events (SSE) | Progressive canvas updates |
| Persistence | JSON file (`server/data/sessions.json`) | Zero dependencies |
| Workflow target | Yabx Rails 7 backend | Production deployment |

---

## 6. Key Features Built

### 6.1 Intelligent Requirement Gathering
- AI asks **focused, specific questions** — never assumes, never skips
- Enforces minimum 6 conversation turns before generation
- Tracks 20+ context fields: eligibility criteria, data collection steps, API integrations, approval/rejection actions, teams, variables, SLAs, manual review needs
- Context is extracted silently in the background after each message (non-blocking)
- **Anti-assumption rule**: AI is explicitly forbidden from saying "I'll assume..." — it must ask

### 6.2 Progressive Live Canvas
- Canvas starts building **immediately** with the first message — not after generation
- Zone-based layout: Entry → Collection → Validation → Decision → Approval/Rejection
- As user answers questions, real nodes replace placeholder nodes in real-time via SSE
- Smart node type detection: given any action description, selects the right node type (apiCall, textMessage, userInteraction, conditional, review, etc.)
- Final generated workflow replaces the progressive preview seamlessly

### 6.3 Smart Node Generation (No LLM Needed)
The `intentResolver` maps extracted context to nodes deterministically:
- `data_collection_steps` → `userInteraction` nodes (collection zone)
- `api_integrations` → `apiCall` nodes (validation zone)
- `eligibility_criteria` or `decision_criteria` → `conditional` node (decision zone)
- `approval_actions` → smart chain: analyzes text to pick `apiCall` or `textMessage` (approval zone)
- `rejection_actions` → same smart chain (rejection zone)
- `manual_review_needed` → `review` node with team assignment
- `parallel_checks_needed` → `split` + `join` nodes
- `timeouts_or_delays` → `timeout` node
- Multiple actions → multiple nodes chained with proper edges

### 6.4 Workflow Generation & Validation
- Generates complete workflow JSON following exact Yabx schema
- Generation prompt includes: required-node checklist from context, format rules with WRONG/RIGHT examples, conditional 2-output enforcement, `{value, label}` object format for all references
- Two-tier validation: fast local structural checks (start/stop presence, UUID uniqueness, output validity, edge format, positions, `{value,label}` format) + optional AI semantic validation
- Validator catches: missing outputs, wrong formats, missing positions, wrong `sourceHandle`
- Validation warnings shown inline in the chat after generation

### 6.5 Workflow Visualizer
- Light-themed SVG canvas
- **Vertical layout** for both progressive (zone-based) and final (BFS depth) workflows
- Fits panel width — no horizontal scrolling
- Colored nodes by type (emerald=start, orange=userInteraction, sky=apiCall, indigo=conditional, rose=stop, etc.)
- Smooth bezier curves for edges, Yes/No labels on conditional branches
- Hover tooltips with node details
- Inferring state: dashed border + pulse animation
- Placeholder nodes: greyed out with "TBD" label

### 6.6 Session Persistence
- Sessions survive server restarts via `server/data/sessions.json`
- 7-day TTL (was 1 hour)
- Debounced writes (3 seconds) to avoid disk hammering
- **Recent Sessions panel** in the UI — slide-in drawer from header
- Shows: workflow name, phase badge, message count, time ago, context tags
- One-click **Resume** — restores full conversation history + workflow state

### 6.7 Export & Deploy
- Internal AI format → Production Yabx format transformation (`workflowExporter.js`)
- Normalizes all `{value, label}` references
- Adds React Flow visual config (node dimensions, styling, positioning)
- Copy JSON, Download JSON, or Push to Rails backend
- `/generate` command for instant generation
- `save` command to push to backend

---

## 7. Multi-Agent System — Deep Dive

The backend is not a single LLM call — it is a **pipeline of 6 specialised agents**, each with a distinct role, model, and responsibility. This separation keeps the system fast, cheap, and resilient.

```
User message
     │
     ▼
┌─────────────────────────────────────────────────────────────────┐
│ 1. ORCHESTRATOR  (no model — pure logic)                        │
│    • Manages session state machine                              │
│    • Routes to the correct handler                              │
│    • Enforces phase gates and turn counts                       │
│    • Calls all other agents in the right order                  │
└────────────────────────┬────────────────────────────────────────┘
                         │  fires in parallel (non-blocking)
          ┌──────────────┴───────────────┐
          ▼                              ▼
┌──────────────────┐          ┌──────────────────────────────────┐
│ 2. EXTRACTION    │          │ 3. INTENT RESOLVER +             │
│    AGENT         │          │    ZONE MANAGER                  │
│    llama-3.1-8b  │          │    (no model — deterministic)    │
│                  │          │                                  │
│ Silently parses  │          │ Maps extracted context fields    │
│ each user msg,   │          │ to workflow nodes & zones.       │
│ extracts 20+     │          │ Emits SSE events to update the   │
│ context fields   │          │ live canvas in the browser.      │
│ into structured  │          │                                  │
│ JSON             │          │ No LLM — fully deterministic.    │
└──────────────────┘          └──────────────────────────────────┘
          │
          ▼
┌──────────────────────────────────────────────────────────────────┐
│ 4. MAIN CONVERSATION LLM  (via Claude Client wrapper)            │
│    llama-3.3-70b-versatile                                       │
│                                                                  │
│ • Conducts the actual Q&A conversation                           │
│ • Has full session context + "STILL MISSING" list injected       │
│ • Forbidden from making assumptions (enforced by system prompt)  │
│ • Generates the final workflow JSON when phase = confirming      │
└────────────────────────────────┬─────────────────────────────────┘
                                 │  only after generation
                                 ▼
                    ┌────────────────────────────┐
                    │ 5. VALIDATOR AGENT         │
                    │    llama-3.1-8b-instant     │
                    │                            │
                    │ Two-tier validation:        │
                    │ Tier 1: fast local checks  │
                    │ Tier 2: AI semantic check  │
                    └────────────────────────────┘
```

### Agent 1 — Orchestrator (`orchestrator.js`)
- **Model:** None — pure Node.js logic
- **Role:** Central coordinator. Manages the in-memory session store, enforces the phase state machine (`gathering → confirming → generated → complete`), and routes each message to the correct handler.
- **Key rules enforced:**
  - Minimum 6 messages before phase can advance to `confirming`
  - Minimum 3 user turns before generated JSON is accepted
  - `isConfirmation()` — word-boundary regex with negation detection to avoid false triggers ("that's not right" does NOT trigger generation)
  - Premature JSON guard — LLM-generated JSON is silently discarded if too few turns have happened
- **Session structure per session:**
  ```
  { id, messages[], context{}, phase, workflow, intentGraph, createdAt, updatedAt }
  ```
- **Persistence:** Sessions saved to `server/data/sessions.json` with 3-second debounce. 7-day TTL. Loaded on startup.

### Agent 2 — Extraction Agent (`extractionAgent.js`)
- **Model:** `llama-3.1-8b-instant` (Groq) — fast, cheap
- **Role:** After every user message, silently extracts structured context into 20 named fields. Runs in the background — never blocks the main AI reply.
- **Extracted fields include:**
  `workflow_name`, `target_customer_type`, `loan_product`, `eligibility_criteria`, `loan_amount_range`, `data_collection_steps[]`, `api_integrations[]`, `decision_criteria[]`, `teams_for_review[]`, `approval_actions[]`, `rejection_actions[]`, `variables_needed[]`, `user_actions_needed[]`, `manual_review_needed`, `parallel_checks_needed`, `error_handling_needed`, `event_dependencies[]`, `timeouts_or_delays[]`, `sub_processes[]`, `missing_critical_info[]`
- **Sanitization pass** after every extraction:
  - Removes literal `"null"` / `"string or null"` / `"array of strings describing..."` strings the small LLM sometimes returns verbatim
  - Filters empty arrays, merges new values into existing context without losing prior extractions
- **`isContextSufficient()`** — returns true when 4 of 6 core fields are populated: `data_collection_steps`, `api_integrations`, `decision_criteria`, `approval_actions`, `rejection_actions`, `user_actions_needed`
- **`getMissingInfo()`** — returns a list of plain-English questions for every field still empty (used to inject `## STILL MISSING` into the main LLM's system prompt)

### Agent 3 — Intent Resolver (`intentResolver.js`)
- **Model:** None — fully deterministic rule engine
- **Role:** Maps extracted context fields → workflow nodes without any LLM call. The source of the progressive canvas.
- **Intent-to-node mappings:**

  | Context field | Node type(s) created | Zone |
  |---|---|---|
  | `data_collection_steps` | `userInteraction` (one per step) | collection |
  | `api_integrations` | `apiCall` (one per API) | validation |
  | `decision_criteria` | `conditional` ("Credit Decision") | decision |
  | `eligibility_criteria` | `conditional` ("Eligibility Check") | decision |
  | `approval_actions` | smart chain: `apiCall`/`textMessage` per action + `stop` | approval |
  | `rejection_actions` | smart chain: `apiCall`/`textMessage` per action + `stop` | rejection |
  | `manual_review_needed=true` | `review` with team assignment | decision |
  | `parallel_checks_needed=true` | `split` + `join` | validation |
  | `timeouts_or_delays` | `timeout` | error |
  | `error_handling_needed=true` | `error` | error |
  | `sub_processes` | `triggerProcess` (one per sub-process) | validation |
  | `event_dependencies` | `wait_for_event` (one per event) | validation |

- **Smart node type detection:** For `approval_actions` and `rejection_actions`, each action text is scored against regex patterns to pick the right type:
  - Contains `api`, `call`, `fetch`, `hit`, `lms`, `disburse`, `invoke` → `apiCall`
  - Contains `show`, `notify`, `display`, `message`, `sms`, `email` → `textMessage`
- **Deduplication guard:** If both `decision_criteria` and `eligibility_criteria` are present, only the first to resolve fires — no duplicate conditional nodes.

### Agent 4 — Zone Manager (`zoneManager.js`)
- **Model:** None — pure state management
- **Role:** Manages the intent graph (zone-based canvas state), handles SSE event emission, positions nodes, resolves edges between zones.
- **Skeleton building:** On first message, emits:
  - 1 `start` node (confirmed)
  - 5 placeholder nodes (collection, validation, decision, approval, rejection)
  - 1 tentative edge (start → collection)
- **When real nodes arrive:** Removes placeholder → adds real nodes → resolves inter-zone edges (last node in fromZone → first node in toZone)
- **Inter-zone edge rules:**
  - `entry → collection` (last_to_first)
  - `collection → validation` (last_to_first)
  - `validation → decision` (last_to_first)
  - `decision → approval` (output_a = true/yes path)
  - `decision → rejection` (output_b = false/no path)
- **SSE events emitted:** `node_added`, `node_removed`, `edge_added`, `edge_removed`, `generation_done`

### Agent 5 — Claude Client / LLM Wrapper (`claudeClient.js`)
- **Model:** `llama-3.3-70b-versatile` (via Groq API, OpenAI-compatible interface)
- **Role:** Thin wrapper that handles API calls, JSON extraction from mixed text responses, and error handling.
- **`chat(messages, systemPrompt, opts)`** — main function, returns assistant reply text
- **`extractWorkflowJson(text)`** — finds and parses the first valid JSON code block from a response that may also contain natural language explanation
- **`extractJson(text)`** — simpler extractor used by the extraction and validator agents

### Agent 6 — Validator Agent (`validatorAgent.js`)
- **Model:** `llama-3.1-8b-instant` for semantic tier (Tier 2 is optional/graceful fallback)
- **Role:** Two-tier validation of the generated workflow JSON before it is shown to the user.

---

## 8. Validation System — Deep Dive

Validation runs automatically every time a workflow is generated (via `/generate`, confirmation, or refinement). Results are shown as inline notes in the chat message.

### Tier 1 — Local Structural Validation (always runs, synchronous)

All checks run in milliseconds without any LLM call:

| Check | Error or Warning | What it catches |
|---|---|---|
| Start node exists | 🔴 Error | No `start` type node in the workflow |
| Single start node | 🔴 Error | More than one `start` node |
| Stop node exists | 🔴 Error | No `stop` type node (every path needs a terminal) |
| Unique UUIDs | 🔴 Error | Duplicate node IDs — causes edge routing failures |
| Dangling outputs | 🔴 Error | A node's outputs[] references a UUID that doesn't exist |
| Conditional has 2 outputs | 🔴 Error | Conditional node with only 1 output — one branch is unreachable |
| `{value,label}` format | ⚠️ Warning | `api_call`, `condition_type`, `variable`, `comparator_type` etc. are plain strings instead of `{ "value": "...", "label": "..." }` — breaks the exporter |
| `actions[]` format | ⚠️ Warning | `userInteraction` node's actions are plain strings not `{value,label}` objects |
| `sourceHandle` on edges | ⚠️ Warning | Edges missing `sourceHandle` — visual editor routes connections incorrectly |
| `positions` coverage | ⚠️ Warning | `positions` object missing or doesn't include all node UUIDs — visual editor fails |
| Journey metadata completeness | ⚠️ Warning | `apiCalls`, `variables`, `teams`, `userActions` in journey don't match what's actually used in nodes |
| Minimum node count | ⚠️ Warning | Fewer than 2 nodes — likely incomplete |

### Tier 2 — AI Semantic Validation (optional, graceful degradation)

Runs `llama-3.1-8b-instant` to check:
- Does the workflow logic make sense for the described use case?
- Are there unreachable nodes or logical contradictions?
- Are variable names consistent across nodes?
- Does the approval/rejection flow terminate correctly?

If the AI model fails or returns unparseable JSON, Tier 1 results are returned with a note: `"AI validation skipped"`.

### How Results Surface to the User

```
After generation, the chat reply includes:

> **Validation Notes:**          ← only if is_valid = false
> - ⚠️ Conditional node "Check Eligibility" must have exactly 2 outputs

> **Suggestions:**               ← always shown if any warnings
> - 💡 Node "Credit Score API" field "api_call" must be { "value": "...", "label": "..." }
> - 💡 5 edges are missing "sourceHandle"

Workflow generated with **10 nodes**. Would you like to:
- Refine anything?
- Save it to the backend?
```

The `is_valid` flag determines whether the Save to Backend button is highlighted or dimmed.

---

## 9. System Prompt Engineering

The main LLM's behaviour is controlled by a carefully constructed system prompt in `systemPrompt.js`. Key sections:

### Critical Rules (enforced via prompt)
1. **Anti-assumption rule** — Explicitly forbids "I'll assume..." phrases. The AI must ask for missing information, never fill it in.
2. **Phase gate** — AI must not generate JSON until all 6 required topics are covered.
3. **STILL MISSING injection** — At runtime, the orchestrator appends a `## STILL MISSING` list derived from `getMissingInfo()`. The AI treats this as a mandatory to-do list.
4. **Early stage warning** — For the first 2 turns: `"⚠️ EARLY STAGE: You MUST ask clarifying questions. Do NOT generate JSON yet."`

### Generation Format Rules (injected at generation time)
When generation is triggered, the prompt includes:
- A **required-node checklist** auto-built from the extracted context (e.g. `"⚠️ MANDATORY review node — manual_review_needed is TRUE"`)
- **7 explicit format rules** with `WRONG ✗` / `RIGHT ✓` examples:
  1. All reference fields must be `{value, label}` objects
  2. Conditional nodes must have exactly 2 outputs + correct `sourceHandle` on edges
  3. `userInteraction` actions must be `[{value, label}]` not plain strings
  4. `apiCall.api_call` must be ONLY `{value, label}` — no `url`, `method`, `headers` inside it
  5. Every edge must have `sourceHandle` and `targetHandle`
  6. `positions` must cover every node UUID
  7. Journey metadata must list everything referenced in nodes

### Few-Shot Examples
`workflowExamples.js` injects real conversation examples into the system prompt showing:
- Multi-turn Q&A patterns (what good question-asking looks like)
- Correct JSON format examples with proper `{value, label}` structure
- Both approval and rejection paths with correct `sourceHandle` values

---

| Node Type | Purpose |
|---|---|
| `start` | Workflow entry point |
| `stop` | Terminal node (one per path) |
| `userInteraction` | Collect input from customer |
| `apiCall` | Call external API/system |
| `conditional` | Branch on a condition (Yes/No) |
| `textMessage` | Send message/notification to customer |
| `review` | Manual review by a team |
| `setVariable` | Set a workflow variable |
| `delay` | Wait for a duration |
| `wait_for_event` | Wait for an external event |
| `split` | Parallel execution |
| `join` | Merge parallel paths |
| `triggerProcess` | Trigger a sub-workflow |
| `error` | Error handling |
| `timeout` | SLA timeout handler |
| `subProcess` | Nested sub-process |
| `parallel` | Parallel branch execution |

---

## 10. Conversation Phase State Machine

```
idle → gathering → confirming → generated → complete
```

| Phase | What Happens |
|---|---|
| `gathering` | AI asks clarifying questions, extraction builds context |
| `confirming` | AI presents full summary, awaits user confirmation |
| `generated` | Workflow JSON produced, user can refine or save |
| `complete` | Workflow pushed to Yabx Rails backend |

---

## 11. Output Format

The system produces two formats:

**Internal AI format** (what the LLM reasons in):
```json
{
  "journey": { "name": "...", "targetType": "Customer", "teams": [], "variables": [], "apiCalls": [], "userActions": [] },
  "nodes": [{ "uuid": "...", "type": "userInteraction", "name": "...", "outputs": ["next-uuid"], "actions": [{"value":"...","label":"..."}] }],
  "edges": [{ "source": "a", "sourceHandle": "b", "target": "b", "targetHandle": null }],
  "positions": { "uuid": { "x": 100, "y": 100 } }
}
```

**Production Yabx format** (what the platform accepts):
```json
{
  "name": "...", "target_type": "Customer",
  "flow": { "nodes": [...], "edges": [...], "globalData": {...} },
  "variables": [...], "teams": [...], "api_calls": [...], "user_actions": [...]
}
```

---

## 12. Domain Context (Yabx Financial Services)

Workflows model **customer journeys** for financial products:
- **Use cases:** Personal loans, business loans, KYC verification, credit underwriting, BNPL, credit cards
- **Target types:** Customer, Lead, Application
- **Common teams:** CDE (Customer Data Enrichment), Credit Rule, Underwriting, Operations
- **Common APIs:** CDE, Rule Engine, KYC, Credit Bureau, LMS (Loan Management System)
- **Common variables:** `credit_decision`, `credit_limit`, `eligibility_status`, `loan_amount`
- **Typical flow:** Collect info → API checks → Conditional credit decision → Review → Approve/Reject → Notify

---

## 13. What's Working Well

- ✅ Requirement gathering is thorough — AI asks all 6 required topics before generating
- ✅ Progressive canvas correctly shows nodes as context is extracted
- ✅ Final workflow visualizer is clean, readable, and correctly structured
- ✅ Node types are intelligently determined from plain-text descriptions
- ✅ Generated workflows are structurally valid (pass validation)
- ✅ Session persistence survives server restarts
- ✅ Resume any session from the Sessions drawer

---

## 14. Known Limitations & Next Steps

### Immediate (code improvements)
- [ ] `conditional` node fields (`condition_type`, `variable`, `comparator_type`) still generate as plain strings instead of `{value, label}` — needs few-shot examples in `workflowExamples.js`
- [ ] `userInteraction` actions also generate as plain strings
- [ ] **Root fix:** Add 5-6 real production workflow examples to `workflowExamples.js` as few-shot examples

### Near-term (product features)
- [ ] User authentication — sessions tied to a user account
- [ ] Multiple workflow templates (KYC, credit, collections, onboarding)
- [ ] Edit/delete sessions
- [ ] Workflow versioning (v1, v2 of the same journey)
- [ ] Shared sessions (team collaboration)

### Architecture (scale)
- [ ] Replace in-memory + JSON file with Redis or PostgreSQL for multi-instance
- [ ] Separate the SSE streaming into a dedicated service
- [ ] Add proper logging and monitoring (Datadog, Sentry)
- [ ] Docker deployment with health checks

---

## 15. API Endpoints Reference

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/session/create` | Start a new session |
| `GET` | `/api/session` | List all sessions (most recent first) |
| `GET` | `/api/session/:id` | Get session state + context |
| `GET` | `/api/session/:id/messages` | Full message history |
| `POST` | `/api/workflow/chat` | Send message → AI reply + workflow |
| `GET` | `/api/workflow/stream/:id` | SSE stream for live canvas |
| `POST` | `/api/workflow/validate` | Validate a workflow JSON |
| `GET` | `/api/workflow/session/:id/workflow` | Get generated workflow |
| `POST` | `/api/workflow/export` | Internal → Production format |
| `POST` | `/api/workflow/save` | Push workflow to Rails backend |
| `GET` | `/api/workflow/existing` | List workflows from Rails |

---

## 16. GitHub & Deployment

- **Repository:** `https://github.com/dgandhi570/workflow_automation`
- **Branch:** `develop` (has SSE + progressive canvas)
- **Main branch:** Stable version

### Running Locally
```bash
# Both client + server
cd workflow_middleware && npm run dev

# Separate terminals
cd server && node src/index.js          # port 3001
cd client && node ./node_modules/vite/bin/vite.js  # port 5173
```

### Environment Variables (`server/.env`)
```
GROQ_API_KEY=...                  # Required — get from console.groq.com
RAILS_BACKEND_URL=http://localhost:3000
RAILS_AUTH_TOKEN=...
ALLOWED_ORIGINS=http://localhost:5173
```

---

## 17. The Business Opportunity

### Who Buys This
- **Yabx customers** (banks, NBFCs, fintechs) who use the workflow engine but don't want to hire developers to configure journeys
- **Yabx itself** as a premium AI add-on feature to differentiate its platform

### Value Proposition
1. **Speed:** Journey configuration from days → minutes
2. **Accessibility:** Business teams can own their workflows without engineering support
3. **Accuracy:** AI asks the right questions, validation catches errors before deployment
4. **Live feedback:** Progressive canvas shows the workflow being built in real-time

### Potential Pricing Model
- Included in Yabx enterprise tier
- Or: per-workflow generation credits
- Or: AI-assisted tier add-on (e.g. +$X/month)

---

## 18. Team / Context

- **Developer:** Deepak (shitanshu.gupta@yabx.co)
- **Platform:** Yabx Financial Services
- **Built with:** Claude Code (Anthropic) as AI pair programmer
- **Development period:** This session covered UI redesign, progressive canvas fixes, session persistence, and smart node type detection
