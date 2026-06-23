/**
 * FEW-SHOT WORKFLOW EXAMPLES
 * Injected into the system prompt so the LLM sees correct node shapes before generating.
 *
 * Prompt 5 fix: conditional node fields (condition_type, variable, comparator_type,
 * comparator) are FLAT on the node object — NOT nested inside "properties: {}".
 * The compact renderer surfaces {value,label} field shapes and sourceHandle "a"/"b"
 * edge samples so the model always sees the correct format.
 *
 * Two examples kept here (always in system prompt). Larger library is in workflowLibrary.js
 * and is injected only at generation time for the most-relevant match.
 */

const WORKFLOW_EXAMPLES = [
  {
    name: "Consumer Finance - Personal Loan",
    description:
      "Personal loan for salaried customers. Runs credit rules, checks salary eligibility via conditional, collects extra details if eligible, runs credit decision, routes to approval or rejection.",
    keywords: ["personal loan", "consumer finance", "salaried", "credit rule", "credit decision"],
    workflow: {
      journey: {
        name: "Consumer Finance",
        targetType: "Customer",
        teams: [],
        variables: ["salary", "available_credit_limit"],
        apiCalls: ["Credit Rule", "Credit Decision"],
        userActions: ["additional_details", "congratulations", "reject"],
        processNames: [],
      },
      nodes: [
        {
          uuid: "cf-start",
          type: "start",
          name: "Start",
          outputs: ["cf-credit-rule"],
          notes: "",
          help: "",
        },
        {
          uuid: "cf-credit-rule",
          type: "apiCall",
          name: "Run Credit Rules",
          api_call: { value: "Credit Rule", label: "Credit Rule" },
          parameters: "{}",
          outputs: ["cf-check-salary"],
          notes: "",
          help: "",
        },
        {
          // Conditional fields are FLAT here — NOT inside "properties: {}"
          uuid: "cf-check-salary",
          type: "conditional",
          name: "Check Loan Eligibility",
          condition_type: { value: "WF", label: "WF" },
          variable: { value: "salary", label: "salary" },
          comparator_type: { value: "greater_than", label: "greater_than" },
          comparator: "35000",
          outputs: ["cf-add-details", "cf-credit-decision"],
          notes: "outputs[0]=true (salary>35000 → extra details); outputs[1]=false (skip to decision)",
          help: "",
        },
        {
          uuid: "cf-add-details",
          type: "userInteraction",
          name: "Collect Additional Details",
          actions: [{ value: "additional_details", label: "additional_details" }],
          parameters: "{}",
          enable_payload: true,
          enable_extraction: true,
          outputs: ["cf-credit-decision"],
          notes: "",
          help: "",
        },
        {
          uuid: "cf-credit-decision",
          type: "apiCall",
          name: "Run Credit Decision",
          api_call: { value: "Credit Decision", label: "Credit Decision" },
          parameters: "{}",
          outputs: ["cf-check-limit"],
          notes: "",
          help: "",
        },
        {
          uuid: "cf-check-limit",
          type: "conditional",
          name: "Credit Limit Available?",
          condition_type: { value: "WF", label: "WF" },
          variable: { value: "available_credit_limit", label: "available_credit_limit" },
          comparator_type: { value: "greater_than", label: "greater_than" },
          comparator: "0",
          outputs: ["cf-congratulations", "cf-reject"],
          notes: "outputs[0]=true (credit approved); outputs[1]=false (rejected)",
          help: "",
        },
        {
          uuid: "cf-congratulations",
          type: "userInteraction",
          name: "Show Congratulations",
          actions: [{ value: "congratulations", label: "congratulations" }],
          parameters: "{}",
          enable_payload: true,
          enable_extraction: false,
          outputs: ["cf-stop-approved"],
          notes: "",
          help: "",
        },
        {
          uuid: "cf-reject",
          type: "userInteraction",
          name: "Show Rejection",
          actions: [{ value: "reject", label: "reject" }],
          parameters: "{}",
          enable_payload: false,
          enable_extraction: false,
          outputs: ["cf-stop-rejected"],
          notes: "",
          help: "",
        },
        {
          uuid: "cf-stop-approved",
          type: "stop",
          name: "Loan Approved",
          outputs: [],
          notes: "",
          help: "",
        },
        {
          uuid: "cf-stop-rejected",
          type: "stop",
          name: "Application Rejected",
          outputs: [],
          notes: "",
          help: "",
        },
      ],
      edges: [
        { source: "cf-start", sourceHandle: "b", target: "cf-credit-rule", targetHandle: null },
        { source: "cf-credit-rule", sourceHandle: "b", target: "cf-check-salary", targetHandle: null },
        { source: "cf-check-salary", sourceHandle: "a", target: "cf-add-details", targetHandle: null },
        { source: "cf-check-salary", sourceHandle: "b", target: "cf-credit-decision", targetHandle: null },
        { source: "cf-add-details", sourceHandle: "b", target: "cf-credit-decision", targetHandle: null },
        { source: "cf-credit-decision", sourceHandle: "b", target: "cf-check-limit", targetHandle: null },
        { source: "cf-check-limit", sourceHandle: "a", target: "cf-congratulations", targetHandle: null },
        { source: "cf-check-limit", sourceHandle: "b", target: "cf-reject", targetHandle: null },
        { source: "cf-congratulations", sourceHandle: "b", target: "cf-stop-approved", targetHandle: null },
        { source: "cf-reject", sourceHandle: "b", target: "cf-stop-rejected", targetHandle: null },
      ],
      positions: {
        "cf-start": { x: 100, y: 200 },
        "cf-credit-rule": { x: 350, y: 200 },
        "cf-check-salary": { x: 600, y: 200 },
        "cf-add-details": { x: 850, y: 100 },
        "cf-credit-decision": { x: 1100, y: 200 },
        "cf-check-limit": { x: 1350, y: 200 },
        "cf-congratulations": { x: 1600, y: 100 },
        "cf-reject": { x: 1600, y: 350 },
        "cf-stop-approved": { x: 1850, y: 100 },
        "cf-stop-rejected": { x: 1850, y: 350 },
      },
    },
  },

  {
    name: "Mandate Setup",
    description:
      "Checks if a payment mandate already exists. True path (sourceHandle 'a') skips setup. False path (sourceHandle 'b') prompts customer to set up a new mandate.",
    keywords: ["mandate", "payment mandate", "mandate setup"],
    workflow: {
      journey: {
        name: "Mandate Setup",
        targetType: "Customer",
        teams: [],
        variables: ["is_mandate_present"],
        apiCalls: [],
        userActions: ["setup_new_mandate"],
        processNames: [],
      },
      nodes: [
        {
          uuid: "ms-start",
          type: "start",
          name: "Start",
          outputs: ["ms-check-mandate"],
          notes: "",
          help: "",
        },
        {
          uuid: "ms-check-mandate",
          type: "conditional",
          name: "Mandate Already Present?",
          condition_type: { value: "WF", label: "WF" },
          variable: { value: "is_mandate_present", label: "is_mandate_present" },
          comparator_type: { value: "equals", label: "equals" },
          comparator: "true",
          outputs: ["ms-stop-exists", "ms-setup"],
          notes: "outputs[0]/handle 'a'=exists → skip; outputs[1]/handle 'b'=missing → collect",
          help: "",
        },
        {
          uuid: "ms-setup",
          type: "userInteraction",
          name: "Setup New Mandate",
          actions: [{ value: "setup_new_mandate", label: "setup_new_mandate" }],
          parameters: "{}",
          enable_payload: true,
          enable_extraction: true,
          outputs: ["ms-stop-done"],
          notes: "",
          help: "",
        },
        {
          uuid: "ms-stop-exists",
          type: "stop",
          name: "Mandate Already Exists",
          outputs: [],
          notes: "",
          help: "",
        },
        {
          uuid: "ms-stop-done",
          type: "stop",
          name: "Mandate Created",
          outputs: [],
          notes: "",
          help: "",
        },
      ],
      edges: [
        { source: "ms-start", sourceHandle: "b", target: "ms-check-mandate", targetHandle: null },
        { source: "ms-check-mandate", sourceHandle: "a", target: "ms-stop-exists", targetHandle: null },
        { source: "ms-check-mandate", sourceHandle: "b", target: "ms-setup", targetHandle: null },
        { source: "ms-setup", sourceHandle: "b", target: "ms-stop-done", targetHandle: null },
      ],
      positions: {
        "ms-start": { x: 100, y: 200 },
        "ms-check-mandate": { x: 350, y: 200 },
        "ms-stop-exists": { x: 600, y: 100 },
        "ms-setup": { x: 600, y: 350 },
        "ms-stop-done": { x: 850, y: 350 },
      },
    },
  },
];

/**
 * Returns formatted few-shot examples for injection into the system prompt.
 *
 * Each node is rendered on one line with all type-specific fields shown in
 * {value,label} shape. Conditional fields are flat — never inside "properties".
 * A set of key edges follows to teach the sourceHandle "a"/"b" convention.
 */
function getExamplesForPrompt() {
  return WORKFLOW_EXAMPLES.map((ex) => {
    const nodeLines = ex.workflow.nodes
      .map((n) => {
        const parts = [`type: "${n.type}"`, `uuid: "${n.uuid}"`];

        if (n.type === "apiCall" && n.api_call) {
          parts.push(`api_call: ${JSON.stringify(n.api_call)}`);
        }
        if (n.type === "userInteraction") {
          if (n.actions) {
            parts.push(`actions: [${n.actions.map((a) => JSON.stringify(a)).join(", ")}]`);
          }
          if (n.enable_payload !== undefined) parts.push(`enable_payload: ${n.enable_payload}`);
          if (n.enable_extraction !== undefined) parts.push(`enable_extraction: ${n.enable_extraction}`);
        }
        // Conditional fields rendered FLAT — this is the correct shape
        if (n.type === "conditional") {
          if (n.condition_type) parts.push(`condition_type: ${JSON.stringify(n.condition_type)}`);
          if (n.variable) parts.push(`variable: ${JSON.stringify(n.variable)}`);
          if (n.comparator_type) parts.push(`comparator_type: ${JSON.stringify(n.comparator_type)}`);
          if (n.comparator !== undefined) parts.push(`comparator: "${n.comparator}"`);
        }
        if (n.type === "review" && n.teams) {
          parts.push(`teams: ${JSON.stringify(n.teams)}`);
        }
        if (n.type === "textMessage") {
          if (n.template_frequency) parts.push(`template_frequency: ${JSON.stringify(n.template_frequency)}`);
        }
        if (n.type === "triggerProcess" && n.sub_process) {
          parts.push(`sub_process: ${JSON.stringify(n.sub_process)}`);
        }
        if (n.type === "wait_for_event" && n.item_type) {
          parts.push(`item_type: ${JSON.stringify(n.item_type)}`);
        }

        if (n.outputs && n.outputs.length > 0) {
          parts.push(`outputs: [${n.outputs.map((o) => `"${o}"`).join(", ")}]`);
        }
        // notes and help are required on every node (usually empty string)
        parts.push(`notes: "", help: ""`);
        return `  - ${n.name}: { ${parts.join(", ")} }`;
      })
      .join("\n");

    // Show every "a" (true/approved) edge + TWO "b" edges — so the model sees that
    // ALL standard edges (not just the first) must have sourceHandle "b".
    const aEdges = ex.workflow.edges.filter((e) => e.sourceHandle === "a");
    const bEdges = ex.workflow.edges.filter((e) => e.sourceHandle === "b").slice(0, 2);
    const sampleEdges = [...aEdges, ...bEdges];
    const edgeLines = sampleEdges
      .map(
        (e) =>
          `  { source: "${e.source}", sourceHandle: "${e.sourceHandle}", target: "${e.target}", targetHandle: null }`
      )
      .join("\n");

    const j = ex.workflow.journey;
    return `### Example: "${ex.name}"
Description: ${ex.description}
Journey metadata:
  name: "${j.name}", targetType: "${j.targetType}"
  teams: [${j.teams.map((t) => `"${t}"`).join(", ")}]
  variables: [${j.variables.map((v) => `"${v}"`).join(", ")}]
  apiCalls: [${j.apiCalls.map((a) => `"${a}"`).join(", ")}]
  userActions: [${j.userActions.map((u) => `"${u}"`).join(", ")}]
Nodes (${ex.workflow.nodes.length} total):
${nodeLines}
Key edges (sourceHandle "a"=true/approved path, "b"=standard/false path — every non-conditional edge uses "b"):
${edgeLines}
  ... (all remaining ${ex.workflow.edges.length - sampleEdges.length} edges also use sourceHandle "b")
Total edges: ${ex.workflow.edges.length}`;
  }).join("\n\n");
}

module.exports = { WORKFLOW_EXAMPLES, getExamplesForPrompt };
