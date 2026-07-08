/**
 * Deterministic IR → Workflow compiler.
 * ------------------------------------------------
 * Turns a validated Workflow-Spec IR into the internal workflow format that the
 * validator and workflowExporter consume: { journey, nodes, edges, positions }.
 *
 * This is PURE code — no LLM. Every structural invariant the model used to get wrong
 * (2 outputs per conditional, {value,label} reference fields, positions, journey metadata)
 * is now correct BY CONSTRUCTION. The LLM's job ends at producing the IR.
 */

// IR condition operators → node comparator_type (nodeSchema supports these 5).
const OP_MAP = {
  "==": "equals", "=": "equals", "equals": "equals", "is": "equals", "is true": "equals", "is false": "equals",
  "!=": "not_equals", "<>": "not_equals", "not_equals": "not_equals",
  ">": "greater_than", ">=": "greater_than", "greater_than": "greater_than", "greater": "greater_than",
  "<": "less_than", "<=": "less_than", "less_than": "less_than", "less": "less_than",
  contains: "contains",
};

const slugId = (id) => String(id).trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
const slugAction = (s) => String(s).trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
const humanize = (s) =>
  String(s || "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
const shortText = (t, n = 40) => {
  const s = String(t || "").trim();
  return s.length <= n ? s : s.slice(0, n - 1) + "…";
};

function mapOperator(op) {
  if (!op) return "equals";
  return OP_MAP[String(op).trim().toLowerCase()] || "equals";
}

// Simple left-to-right BFS layout by depth from the start node.
function layoutPositions(nodes, edges) {
  const positions = {};
  if (!nodes.length) return positions;
  const adj = new Map(nodes.map((n) => [n.uuid, []]));
  for (const e of edges) if (adj.has(e.source)) adj.get(e.source).push(e.target);
  const start = nodes.find((n) => n.type === "start") || nodes[0];
  const depth = new Map([[start.uuid, 0]]);
  const queue = [start.uuid];
  while (queue.length) {
    const u = queue.shift();
    for (const v of adj.get(u) || []) if (!depth.has(v)) { depth.set(v, depth.get(u) + 1); queue.push(v); }
  }
  let maxDepth = 0;
  for (const d of depth.values()) maxDepth = Math.max(maxDepth, d);
  for (const n of nodes) if (!depth.has(n.uuid)) depth.set(n.uuid, ++maxDepth);
  const byDepth = new Map();
  for (const n of nodes) {
    const d = depth.get(n.uuid);
    if (!byDepth.has(d)) byDepth.set(d, []);
    byDepth.get(d).push(n.uuid);
  }
  for (const [d, uuids] of byDepth) {
    uuids.forEach((uuid, i) => { positions[uuid] = { x: 100 + d * 260, y: 120 + i * 160 }; });
  }
  return positions;
}

/**
 * Compile an IR object into { journey, nodes, edges, positions }.
 * Assumes the IR passed validateIR(); still guards against dangling references.
 */
function compileIR(ir) {
  const steps = Array.isArray(ir.steps) ? ir.steps : [];
  const idToUuid = new Map();
  for (const s of steps) idToUuid.set(s.id, slugId(s.id));
  const uuidOf = (id) => (id != null && idToUuid.has(id) ? idToUuid.get(id) : null);

  const nodes = [];
  const edges = [];
  const apiCalls = new Set();
  const userActions = new Set();
  const teams = new Set();
  const variables = new Set(Array.isArray(ir.variables) ? ir.variables : []);

  const pushEdge = (source, sourceHandle, targetId) => {
    const target = uuidOf(targetId);
    if (source && target) edges.push({ source, sourceHandle, target, targetHandle: null });
  };

  for (const s of steps) {
    const uuid = slugId(s.id);
    (s.produces || []).forEach((v) => variables.add(v));

    switch (s.kind) {
      case "start":
        nodes.push({ uuid, type: "start", name: "Start", outputs: uuidOf(s.next) ? [uuidOf(s.next)] : [], notes: "", help: "" });
        pushEdge(uuid, "b", s.next);
        break;

      case "stop":
        nodes.push({ uuid, type: "stop", name: humanize(s.text) || "Stop", outputs: [], notes: s.text || "", help: "" });
        break;

      case "api_call": {
        const name = s.operation || s.service || "API Call";
        apiCalls.add(name);
        nodes.push({
          uuid, type: "apiCall", name: humanize(name),
          api_call: { value: name, label: humanize(name) },
          parameters: "{}",
          outputs: uuidOf(s.next) ? [uuidOf(s.next)] : [], notes: "", help: "",
        });
        pushEdge(uuid, "b", s.next);
        break;
      }

      case "collect_screen": {
        const action = slugAction(s.template);
        userActions.add(action);
        nodes.push({
          uuid, type: "userInteraction", name: humanize(s.template),
          actions: [{ value: action, label: humanize(s.template) }],
          parameters: "{}",
          enable_payload: true,
          enable_extraction: (s.produces || []).length > 0,
          outputs: uuidOf(s.next) ? [uuidOf(s.next)] : [], notes: "", help: "",
        });
        pushEdge(uuid, "b", s.next);
        break;
      }

      case "message":
        nodes.push({
          uuid, type: "textMessage", name: shortText(s.text) || "Message",
          template: s.text || "",
          template_frequency: { value: "Send only once", label: "Send only once" },
          outputs: uuidOf(s.next) ? [uuidOf(s.next)] : [], notes: "", help: "",
        });
        pushEdge(uuid, "b", s.next);
        break;

      case "branch": {
        const op = mapOperator(s.condition_operator);
        const trueU = uuidOf(s.on_true);
        const falseU = uuidOf(s.on_false);
        if (s.condition_variable) variables.add(s.condition_variable);
        nodes.push({
          uuid, type: "conditional", name: humanize(s.condition_variable) ? `Check ${humanize(s.condition_variable)}` : "Check",
          condition_type: { value: "WF", label: "WF" },
          variable: { value: s.condition_variable || "", label: s.condition_variable || "" },
          comparator_type: { value: op, label: op },
          comparator: s.condition_value != null ? String(s.condition_value) : "true",
          outputs: [trueU, falseU].filter(Boolean), notes: "", help: "",
        });
        pushEdge(uuid, "a", s.on_true);
        pushEdge(uuid, "b", s.on_false);
        break;
      }

      case "review": {
        const t = (s.teams && s.teams.length ? s.teams : ["Underwriting"]);
        t.forEach((x) => teams.add(x));
        const trueU = uuidOf(s.on_true) || uuidOf(s.next);
        const falseU = uuidOf(s.on_false) || uuidOf(s.next);
        nodes.push({
          uuid, type: "review", name: humanize(s.text) || "Manual Review",
          teams: t.map((x) => ({ value: x, label: x })),
          outputs: [trueU, falseU].filter(Boolean), notes: "", help: "",
        });
        pushEdge(uuid, "a", s.on_true || s.next);
        pushEdge(uuid, "b", s.on_false || s.next);
        break;
      }

      default:
        // Unknown kind — skip (validateIR should have caught it).
        break;
    }
  }

  // Defensive: ensure a start node exists.
  if (!nodes.some((n) => n.type === "start")) {
    const first = nodes[0];
    const startUuid = "start";
    nodes.unshift({ uuid: startUuid, type: "start", name: "Start", outputs: first ? [first.uuid] : [], notes: "", help: "" });
    if (first) edges.unshift({ source: startUuid, sourceHandle: "b", target: first.uuid, targetHandle: null });
  }

  const journey = {
    name: ir.name || "Workflow",
    targetType: ir.target_type || "Customer",
    teams: [...teams],
    variables: [...variables],
    apiCalls: [...apiCalls],
    userActions: [...userActions],
    processNames: [],
  };

  const positions = layoutPositions(nodes, edges);
  return { journey, nodes, edges, positions };
}

module.exports = { compileIR, layoutPositions };
