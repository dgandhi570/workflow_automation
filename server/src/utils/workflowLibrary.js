/**
 * WORKFLOW LIBRARY — Generation-Time Reference Examples
 *
 * These are production Yabx workflows converted to internal AI format.
 * Unlike workflowExamples.js (always in system prompt), these are injected
 * only during triggerGeneration() — one full example, the best keyword match
 * for the current session context.
 *
 * Internal AI format rules applied:
 *  - conditional fields (condition_type, variable, comparator_type, comparator) flat on node
 *  - all {value,label} references are single objects (not arrays like production format)
 *  - comparator_type stores the OPERATOR (equals/greater_than/less_than), not the data type
 *  - sub_process is a {value,label} object on triggerProcess nodes
 *  - review nodes have 2 outputs: outputs[0]=approved (handle "a"), outputs[1]=rejected (handle "b")
 */

const WORKFLOW_LIBRARY = [
  // ─────────────────────────────────────────────────────────────────────────────
  // KYC VERIFICATION — linear 5-step data collection (national ID + biometric)
  // Source: workflow_KYC Workflow_v1
  // Use when: user requests KYC, identity verification, onboarding data collection
  // ─────────────────────────────────────────────────────────────────────────────
  {
    name: "KYC Verification Journey",
    description: "Linear customer identity verification. Collects national ID, runs Nafath biometric verification, then gathers personal info, address proof, and address details.",
    keywords: ["kyc", "verification", "identity", "national id", "nafath", "onboarding", "id verification"],
    loan_products: [],
    customer_types: ["customer", "salaried", "self-employed", "sme"],
    workflow: {
      journey: {
        name: "KYC Workflow",
        targetType: "Customer",
        teams: [],
        variables: [],
        apiCalls: [],
        userActions: [
          "national_id",
          "nafath",
          "personal_information",
          "address_proof",
          "address_details",
        ],
        processNames: [],
      },
      nodes: [
        {
          uuid: "kyc-start",
          type: "start",
          name: "Start",
          outputs: ["kyc-national-id"],
          notes: "",
          help: "",
        },
        {
          uuid: "kyc-national-id",
          type: "userInteraction",
          name: "National ID",
          actions: [{ value: "national_id", label: "national_id" }],
          parameters: "{}",
          enable_payload: true,
          enable_extraction: true,
          outputs: ["kyc-nafath"],
          notes: "",
          help: "",
        },
        {
          uuid: "kyc-nafath",
          type: "userInteraction",
          name: "Nafath Verification",
          actions: [{ value: "nafath", label: "nafath" }],
          parameters: "{}",
          enable_payload: true,
          enable_extraction: true,
          outputs: ["kyc-personal-info"],
          notes: "",
          help: "",
        },
        {
          uuid: "kyc-personal-info",
          type: "userInteraction",
          name: "Personal Information",
          actions: [{ value: "personal_information", label: "personal_information" }],
          parameters: "{}",
          enable_payload: true,
          enable_extraction: true,
          outputs: ["kyc-address-proof"],
          notes: "",
          help: "",
        },
        {
          uuid: "kyc-address-proof",
          type: "userInteraction",
          name: "Address Proof",
          actions: [{ value: "address_proof", label: "address_proof" }],
          parameters: "{}",
          enable_payload: true,
          enable_extraction: true,
          outputs: ["kyc-address-details"],
          notes: "",
          help: "",
        },
        {
          uuid: "kyc-address-details",
          type: "userInteraction",
          name: "Address Details",
          actions: [{ value: "address_details", label: "address_details" }],
          parameters: "{}",
          enable_payload: true,
          enable_extraction: true,
          outputs: ["kyc-stop"],
          notes: "",
          help: "",
        },
        {
          uuid: "kyc-stop",
          type: "stop",
          name: "KYC Complete",
          outputs: [],
          notes: "",
          help: "",
        },
      ],
      edges: [
        { source: "kyc-start", sourceHandle: "b", target: "kyc-national-id", targetHandle: null },
        { source: "kyc-national-id", sourceHandle: "b", target: "kyc-nafath", targetHandle: null },
        { source: "kyc-nafath", sourceHandle: "b", target: "kyc-personal-info", targetHandle: null },
        { source: "kyc-personal-info", sourceHandle: "b", target: "kyc-address-proof", targetHandle: null },
        { source: "kyc-address-proof", sourceHandle: "b", target: "kyc-address-details", targetHandle: null },
        { source: "kyc-address-details", sourceHandle: "b", target: "kyc-stop", targetHandle: null },
      ],
      positions: {
        "kyc-start": { x: 100, y: 200 },
        "kyc-national-id": { x: 350, y: 200 },
        "kyc-nafath": { x: 600, y: 200 },
        "kyc-personal-info": { x: 850, y: 200 },
        "kyc-address-proof": { x: 1100, y: 200 },
        "kyc-address-details": { x: 1350, y: 200 },
        "kyc-stop": { x: 1600, y: 200 },
      },
    },
  },

  // ─────────────────────────────────────────────────────────────────────────────
  // PERSONAL LOAN JOURNEY — sub-process chain with KYC gate + underwriting
  // Source: workflow_PL Journey_v1
  // Use when: personal loan, salaried, mentions KYC sub-process or underwriting sub-process
  // ─────────────────────────────────────────────────────────────────────────────
  {
    name: "Personal Loan Journey",
    description: "Personal loan journey with sub-processes. Triggers KYC verification, checks if KYC passed, then routes to underwriting or rejects.",
    keywords: ["personal loan", "pl", "pl journey", "salaried employee", "underwriting sub-process"],
    loan_products: ["personal loan", "pl", "consumer loan"],
    customer_types: ["salaried", "customer"],
    workflow: {
      journey: {
        name: "PL Journey",
        targetType: "Customer",
        teams: [],
        variables: ["kyc_approval_status"],
        apiCalls: [],
        userActions: ["rejection_screen"],
        processNames: ["KYC Workflow", "PL Underwriting Process"],
      },
      nodes: [
        {
          uuid: "pl-start",
          type: "start",
          name: "Start",
          outputs: ["pl-kyc"],
          notes: "",
          help: "",
        },
        {
          uuid: "pl-kyc",
          type: "triggerProcess",
          name: "KYC Verification",
          sub_process: { value: "KYC Workflow", label: "KYC Workflow" },
          outputs: ["pl-check-kyc"],
          notes: "",
          help: "",
        },
        {
          uuid: "pl-check-kyc",
          type: "conditional",
          name: "KYC Approved?",
          condition_type: { value: "WF", label: "WF" },
          variable: { value: "kyc_approval_status", label: "kyc_approval_status" },
          comparator_type: { value: "equals", label: "equals" },
          comparator: "approved",
          outputs: ["pl-underwriting", "pl-rejected"],
          notes: "outputs[0]=KYC passed → underwriting; outputs[1]=KYC failed → reject",
          help: "",
        },
        {
          uuid: "pl-underwriting",
          type: "triggerProcess",
          name: "PL Underwriting",
          sub_process: { value: "PL Underwriting Process", label: "PL Underwriting Process" },
          outputs: ["pl-stop-approved"],
          notes: "",
          help: "",
        },
        {
          uuid: "pl-rejected",
          type: "userInteraction",
          name: "Show Rejection Screen",
          actions: [{ value: "rejection_screen", label: "rejection_screen" }],
          parameters: "{}",
          enable_payload: false,
          enable_extraction: false,
          outputs: ["pl-stop-rejected"],
          notes: "",
          help: "",
        },
        {
          uuid: "pl-stop-approved",
          type: "stop",
          name: "Loan Processed",
          outputs: [],
          notes: "",
          help: "",
        },
        {
          uuid: "pl-stop-rejected",
          type: "stop",
          name: "KYC Failed - Rejected",
          outputs: [],
          notes: "",
          help: "",
        },
      ],
      edges: [
        { source: "pl-start", sourceHandle: "b", target: "pl-kyc", targetHandle: null },
        { source: "pl-kyc", sourceHandle: "b", target: "pl-check-kyc", targetHandle: null },
        { source: "pl-check-kyc", sourceHandle: "a", target: "pl-underwriting", targetHandle: null },
        { source: "pl-check-kyc", sourceHandle: "b", target: "pl-rejected", targetHandle: null },
        { source: "pl-underwriting", sourceHandle: "b", target: "pl-stop-approved", targetHandle: null },
        { source: "pl-rejected", sourceHandle: "b", target: "pl-stop-rejected", targetHandle: null },
      ],
      positions: {
        "pl-start": { x: 100, y: 200 },
        "pl-kyc": { x: 350, y: 200 },
        "pl-check-kyc": { x: 600, y: 200 },
        "pl-underwriting": { x: 850, y: 100 },
        "pl-stop-approved": { x: 1100, y: 100 },
        "pl-rejected": { x: 850, y: 350 },
        "pl-stop-rejected": { x: 1100, y: 350 },
      },
    },
  },

  // ─────────────────────────────────────────────────────────────────────────────
  // HOME LOAN JOURNEY — with KYC sub-process, credit check, manual review
  // Source: workflow_HL Journey_v1
  // Use when: home loan, housing loan, mortgage, mentions manual underwriting review
  // ─────────────────────────────────────────────────────────────────────────────
  {
    name: "Home Loan Journey",
    description: "Home loan application with KYC verification sub-process, credit rule check, manual underwriting review, and approval/rejection decision.",
    keywords: ["home loan", "hl", "hl journey", "housing loan", "mortgage", "property loan"],
    loan_products: ["home loan", "housing loan", "mortgage", "hl"],
    customer_types: ["salaried", "self-employed", "customer"],
    workflow: {
      journey: {
        name: "HL Journey",
        targetType: "Customer",
        teams: ["Underwriting"],
        variables: ["kyc_approval_status", "hl_decision"],
        apiCalls: ["Credit Rule"],
        userActions: ["hl_application", "hl_documents", "rejection_screen", "kyc_rejection_screen"],
        processNames: ["KYC Workflow", "HL Underwriting Process"],
      },
      nodes: [
        {
          uuid: "hl-start",
          type: "start",
          name: "Start",
          outputs: ["hl-application"],
          notes: "",
          help: "",
        },
        {
          uuid: "hl-application",
          type: "userInteraction",
          name: "Home Loan Application",
          actions: [{ value: "hl_application", label: "hl_application" }],
          parameters: "{}",
          enable_payload: true,
          enable_extraction: true,
          outputs: ["hl-documents"],
          notes: "",
          help: "",
        },
        {
          uuid: "hl-documents",
          type: "userInteraction",
          name: "Upload Documents",
          actions: [{ value: "hl_documents", label: "hl_documents" }],
          parameters: "{}",
          enable_payload: true,
          enable_extraction: true,
          outputs: ["hl-kyc"],
          notes: "",
          help: "",
        },
        {
          uuid: "hl-kyc",
          type: "triggerProcess",
          name: "KYC Verification",
          sub_process: { value: "KYC Workflow", label: "KYC Workflow" },
          outputs: ["hl-check-kyc"],
          notes: "",
          help: "",
        },
        {
          uuid: "hl-check-kyc",
          type: "conditional",
          name: "KYC Passed?",
          condition_type: { value: "WF", label: "WF" },
          variable: { value: "kyc_approval_status", label: "kyc_approval_status" },
          comparator_type: { value: "equals", label: "equals" },
          comparator: "approved",
          outputs: ["hl-credit-rule", "hl-kyc-rejection-screen"],
          notes: "outputs[0]=KYC passed → credit check; outputs[1]=KYC failed → rejection screen",
          help: "",
        },
        {
          uuid: "hl-credit-rule",
          type: "apiCall",
          name: "Credit Rule Check",
          api_call: { value: "Credit Rule", label: "Credit Rule" },
          parameters: "{}",
          outputs: ["hl-review"],
          notes: "",
          help: "",
        },
        {
          uuid: "hl-review",
          type: "review",
          name: "Underwriting Review",
          teams: [{ value: "Underwriting", label: "Underwriting" }],
          outputs: ["hl-check-decision", "hl-rejection-screen"],
          notes: "outputs[0]=reviewer approved; outputs[1]=reviewer rejected → rejection screen",
          help: "",
        },
        {
          uuid: "hl-check-decision",
          type: "conditional",
          name: "Loan Approved?",
          condition_type: { value: "WF", label: "WF" },
          variable: { value: "hl_decision", label: "hl_decision" },
          comparator_type: { value: "equals", label: "equals" },
          comparator: "approved",
          outputs: ["hl-stop-approved", "hl-rejection-screen"],
          notes: "outputs[0]=final approved; outputs[1]=final rejected → rejection screen",
          help: "",
        },
        {
          uuid: "hl-stop-approved",
          type: "stop",
          name: "Loan Approved",
          outputs: [],
          notes: "",
          help: "",
        },
        {
          uuid: "hl-kyc-rejection-screen",
          type: "userInteraction",
          name: "KYC Rejection Notice",
          actions: [{ value: "kyc_rejection_screen", label: "kyc_rejection_screen" }],
          parameters: "{}",
          enable_payload: false,
          enable_extraction: false,
          outputs: ["hl-stop-kyc-rejected"],
          notes: "Shown to customer when KYC verification fails",
          help: "",
        },
        {
          uuid: "hl-stop-kyc-rejected",
          type: "stop",
          name: "KYC Rejected",
          outputs: [],
          notes: "",
          help: "",
        },
        {
          uuid: "hl-rejection-screen",
          type: "userInteraction",
          name: "Rejection Notice",
          actions: [{ value: "rejection_screen", label: "rejection_screen" }],
          parameters: "{}",
          enable_payload: false,
          enable_extraction: false,
          outputs: ["hl-stop-rejected"],
          notes: "Shown to customer on underwriting review rejection or final decision rejection",
          help: "",
        },
        {
          uuid: "hl-stop-rejected",
          type: "stop",
          name: "Application Rejected",
          outputs: [],
          notes: "",
          help: "",
        },
      ],
      edges: [
        { source: "hl-start", sourceHandle: "b", target: "hl-application", targetHandle: null },
        { source: "hl-application", sourceHandle: "b", target: "hl-documents", targetHandle: null },
        { source: "hl-documents", sourceHandle: "b", target: "hl-kyc", targetHandle: null },
        { source: "hl-kyc", sourceHandle: "b", target: "hl-check-kyc", targetHandle: null },
        { source: "hl-check-kyc", sourceHandle: "a", target: "hl-credit-rule", targetHandle: null },
        { source: "hl-check-kyc", sourceHandle: "b", target: "hl-kyc-rejection-screen", targetHandle: null },
        { source: "hl-kyc-rejection-screen", sourceHandle: "b", target: "hl-stop-kyc-rejected", targetHandle: null },
        { source: "hl-credit-rule", sourceHandle: "b", target: "hl-review", targetHandle: null },
        { source: "hl-review", sourceHandle: "a", target: "hl-check-decision", targetHandle: null },
        { source: "hl-review", sourceHandle: "b", target: "hl-rejection-screen", targetHandle: null },
        { source: "hl-check-decision", sourceHandle: "a", target: "hl-stop-approved", targetHandle: null },
        { source: "hl-check-decision", sourceHandle: "b", target: "hl-rejection-screen", targetHandle: null },
        { source: "hl-rejection-screen", sourceHandle: "b", target: "hl-stop-rejected", targetHandle: null },
      ],
      positions: {
        "hl-start": { x: 100, y: 250 },
        "hl-application": { x: 350, y: 250 },
        "hl-documents": { x: 600, y: 250 },
        "hl-kyc": { x: 850, y: 250 },
        "hl-check-kyc": { x: 1100, y: 250 },
        "hl-credit-rule": { x: 1350, y: 150 },
        "hl-review": { x: 1600, y: 150 },
        "hl-check-decision": { x: 1850, y: 150 },
        "hl-stop-approved": { x: 2100, y: 100 },
        "hl-kyc-rejection-screen": { x: 1350, y: 420 },
        "hl-stop-kyc-rejected": { x: 1600, y: 420 },
        "hl-rejection-screen": { x: 2100, y: 320 },
        "hl-stop-rejected": { x: 2350, y: 320 },
      },
    },
  },

  // ─────────────────────────────────────────────────────────────────────────────
  // PL UNDERWRITING PROCESS — background check, credit check, review, disburse
  // Source: workflow_PL Underwriting Process_v1
  // Use when: underwriting, credit check, background check, loan disbursal, mentions mandate
  // ─────────────────────────────────────────────────────────────────────────────
  {
    name: "PL Underwriting Process",
    description: "Personal loan underwriting. Runs background and credit checks, routes to manual underwriting review, then either disbures the loan (via mandate setup and loan offer) or rejects.",
    keywords: [
      "underwriting", "pl underwriting", "credit underwriting", "background check",
      "credit check", "disburse", "disbursement", "loan disbursal",
    ],
    loan_products: ["personal loan", "consumer loan"],
    customer_types: ["salaried", "customer"],
    workflow: {
      journey: {
        name: "PL Underwriting Process",
        targetType: "Application",
        teams: ["Underwriting"],
        variables: ["underwriting_decision"],
        apiCalls: ["Background Check", "Credit Check", "Disburse Loan"],
        userActions: ["loan_offer", "rejection_screen"],
        processNames: ["Mandate Setup"],
      },
      nodes: [
        {
          uuid: "uw-start",
          type: "start",
          name: "Start",
          outputs: ["uw-background"],
          notes: "",
          help: "",
        },
        {
          uuid: "uw-background",
          type: "apiCall",
          name: "Background Check",
          api_call: { value: "Background Check", label: "Background Check" },
          parameters: "{}",
          outputs: ["uw-credit"],
          notes: "",
          help: "",
        },
        {
          uuid: "uw-credit",
          type: "apiCall",
          name: "Credit Check",
          api_call: { value: "Credit Check", label: "Credit Check" },
          parameters: "{}",
          outputs: ["uw-review"],
          notes: "",
          help: "",
        },
        {
          uuid: "uw-review",
          type: "review",
          name: "Underwriting Review",
          teams: [{ value: "Underwriting", label: "Underwriting" }],
          outputs: ["uw-check-decision", "uw-rejected"],
          notes: "outputs[0]=reviewer approved; outputs[1]=reviewer rejected",
          help: "",
        },
        {
          uuid: "uw-check-decision",
          type: "conditional",
          name: "Underwriting Approved?",
          condition_type: { value: "WF", label: "WF" },
          variable: { value: "underwriting_decision", label: "underwriting_decision" },
          comparator_type: { value: "equals", label: "equals" },
          comparator: "approved",
          outputs: ["uw-mandate", "uw-rejected"],
          notes: "outputs[0]=approved → proceed to mandate + disburse; outputs[1]=rejected",
          help: "",
        },
        {
          uuid: "uw-mandate",
          type: "triggerProcess",
          name: "Setup Mandate",
          sub_process: { value: "Mandate Setup", label: "Mandate Setup" },
          outputs: ["uw-loan-offer"],
          notes: "",
          help: "",
        },
        {
          uuid: "uw-loan-offer",
          type: "userInteraction",
          name: "Show Loan Offer",
          actions: [{ value: "loan_offer", label: "loan_offer" }],
          parameters: "{}",
          enable_payload: true,
          enable_extraction: false,
          outputs: ["uw-disburse"],
          notes: "Customer accepts terms before disbursement (Islamic finance requirement)",
          help: "",
        },
        {
          uuid: "uw-disburse",
          type: "apiCall",
          name: "Disburse Loan",
          api_call: { value: "Disburse Loan", label: "Disburse Loan" },
          parameters: "{}",
          outputs: ["uw-stop-approved"],
          notes: "",
          help: "",
        },
        {
          uuid: "uw-rejected",
          type: "userInteraction",
          name: "Show Rejection Screen",
          actions: [{ value: "rejection_screen", label: "rejection_screen" }],
          parameters: "{}",
          enable_payload: false,
          enable_extraction: false,
          outputs: ["uw-stop-rejected"],
          notes: "",
          help: "",
        },
        {
          uuid: "uw-stop-approved",
          type: "stop",
          name: "Loan Disbursed",
          outputs: [],
          notes: "",
          help: "",
        },
        {
          uuid: "uw-stop-rejected",
          type: "stop",
          name: "Application Rejected",
          outputs: [],
          notes: "",
          help: "",
        },
      ],
      edges: [
        { source: "uw-start", sourceHandle: "b", target: "uw-background", targetHandle: null },
        { source: "uw-background", sourceHandle: "b", target: "uw-credit", targetHandle: null },
        { source: "uw-credit", sourceHandle: "b", target: "uw-review", targetHandle: null },
        { source: "uw-review", sourceHandle: "a", target: "uw-check-decision", targetHandle: null },
        { source: "uw-review", sourceHandle: "b", target: "uw-rejected", targetHandle: null },
        { source: "uw-check-decision", sourceHandle: "a", target: "uw-mandate", targetHandle: null },
        { source: "uw-check-decision", sourceHandle: "b", target: "uw-rejected", targetHandle: null },
        { source: "uw-mandate", sourceHandle: "b", target: "uw-loan-offer", targetHandle: null },
        { source: "uw-loan-offer", sourceHandle: "b", target: "uw-disburse", targetHandle: null },
        { source: "uw-disburse", sourceHandle: "b", target: "uw-stop-approved", targetHandle: null },
        { source: "uw-rejected", sourceHandle: "b", target: "uw-stop-rejected", targetHandle: null },
      ],
      positions: {
        "uw-start": { x: 100, y: 250 },
        "uw-background": { x: 350, y: 250 },
        "uw-credit": { x: 600, y: 250 },
        "uw-review": { x: 850, y: 250 },
        "uw-check-decision": { x: 1100, y: 150 },
        "uw-mandate": { x: 1350, y: 100 },
        "uw-loan-offer": { x: 1600, y: 100 },
        "uw-disburse": { x: 1850, y: 100 },
        "uw-stop-approved": { x: 2100, y: 100 },
        "uw-rejected": { x: 1100, y: 400 },
        "uw-stop-rejected": { x: 1350, y: 400 },
      },
    },
  },

  // ─────────────────────────────────────────────────────────────────────────────
  // SME BUSINESS LOAN JOURNEY — KYC gate, KYC sub-process, credit check, underwriting
  // Source: workflow_SMEL Journey_v2
  // Use when: business loan, SME loan, SMEL, corporate, self-employed business
  // ─────────────────────────────────────────────────────────────────────────────
  {
    name: "SME Business Loan Journey",
    description: "Business loan for SME customers. Checks if KYC already approved; if not triggers SMEL KYC journey. Then runs KYC API check and routes to SME underwriting or rejection.",
    keywords: [
      "sme", "smel", "business loan", "small business", "corporate", "business customer",
      "self-employed business", "sme loan", "b2b",
    ],
    loan_products: ["business loan", "sme loan", "smel", "corporate loan"],
    customer_types: ["sme", "business", "self-employed", "corporate"],
    workflow: {
      journey: {
        name: "SMEL Journey",
        targetType: "Customer",
        teams: [],
        variables: ["kyc_approval_status", "kyc_decision"],
        apiCalls: ["KYC API"],
        userActions: ["rejection_screen"],
        processNames: ["SMEL KYC Journey", "SMEL Underwriting Flow"],
      },
      nodes: [
        {
          uuid: "smel-start",
          type: "start",
          name: "Start",
          outputs: ["smel-check-kyc"],
          notes: "",
          help: "",
        },
        {
          uuid: "smel-check-kyc",
          type: "conditional",
          name: "KYC Already Approved?",
          condition_type: { value: "WF", label: "WF" },
          variable: { value: "kyc_approval_status", label: "kyc_approval_status" },
          comparator_type: { value: "equals", label: "equals" },
          comparator: "approved",
          outputs: ["smel-api-check", "smel-kyc-journey"],
          notes: "outputs[0]=already approved → skip KYC collection; outputs[1]=not yet → trigger KYC journey",
          help: "",
        },
        {
          uuid: "smel-kyc-journey",
          type: "triggerProcess",
          name: "SMEL KYC Journey",
          sub_process: { value: "SMEL KYC Journey", label: "SMEL KYC Journey" },
          outputs: ["smel-api-check"],
          notes: "",
          help: "",
        },
        {
          uuid: "smel-api-check",
          type: "apiCall",
          name: "KYC Verification API",
          api_call: { value: "KYC API", label: "KYC API" },
          parameters: "{}",
          outputs: ["smel-check-decision"],
          notes: "",
          help: "",
        },
        {
          uuid: "smel-check-decision",
          type: "conditional",
          name: "KYC Decision Approved?",
          condition_type: { value: "WF", label: "WF" },
          variable: { value: "kyc_decision", label: "kyc_decision" },
          comparator_type: { value: "equals", label: "equals" },
          comparator: "approved",
          outputs: ["smel-underwriting", "smel-rejected"],
          notes: "outputs[0]=KYC approved → underwriting; outputs[1]=rejected",
          help: "",
        },
        {
          uuid: "smel-underwriting",
          type: "triggerProcess",
          name: "SMEL Underwriting",
          sub_process: { value: "SMEL Underwriting Flow", label: "SMEL Underwriting Flow" },
          outputs: ["smel-stop-approved"],
          notes: "",
          help: "",
        },
        {
          uuid: "smel-rejected",
          type: "userInteraction",
          name: "Show Rejection Screen",
          actions: [{ value: "rejection_screen", label: "rejection_screen" }],
          parameters: "{}",
          enable_payload: false,
          enable_extraction: false,
          outputs: ["smel-stop-rejected"],
          notes: "",
          help: "",
        },
        {
          uuid: "smel-stop-approved",
          type: "stop",
          name: "Application Processed",
          outputs: [],
          notes: "",
          help: "",
        },
        {
          uuid: "smel-stop-rejected",
          type: "stop",
          name: "Application Rejected",
          outputs: [],
          notes: "",
          help: "",
        },
      ],
      edges: [
        { source: "smel-start", sourceHandle: "b", target: "smel-check-kyc", targetHandle: null },
        { source: "smel-check-kyc", sourceHandle: "a", target: "smel-api-check", targetHandle: null },
        { source: "smel-check-kyc", sourceHandle: "b", target: "smel-kyc-journey", targetHandle: null },
        { source: "smel-kyc-journey", sourceHandle: "b", target: "smel-api-check", targetHandle: null },
        { source: "smel-api-check", sourceHandle: "b", target: "smel-check-decision", targetHandle: null },
        { source: "smel-check-decision", sourceHandle: "a", target: "smel-underwriting", targetHandle: null },
        { source: "smel-check-decision", sourceHandle: "b", target: "smel-rejected", targetHandle: null },
        { source: "smel-underwriting", sourceHandle: "b", target: "smel-stop-approved", targetHandle: null },
        { source: "smel-rejected", sourceHandle: "b", target: "smel-stop-rejected", targetHandle: null },
      ],
      positions: {
        "smel-start": { x: 100, y: 250 },
        "smel-check-kyc": { x: 350, y: 250 },
        "smel-api-check": { x: 700, y: 150 },
        "smel-kyc-journey": { x: 600, y: 400 },
        "smel-check-decision": { x: 950, y: 150 },
        "smel-underwriting": { x: 1200, y: 100 },
        "smel-rejected": { x: 1200, y: 300 },
        "smel-stop-approved": { x: 1450, y: 100 },
        "smel-stop-rejected": { x: 1450, y: 300 },
      },
    },
  },
];

/**
 * Scores a library entry against the current session context.
 * Higher score = better match.
 */
function scoreEntry(entry, context) {
  let score = 0;
  const loanProduct = (context.loan_product || "").toLowerCase();
  const customerType = (context.target_customer_type || "").toLowerCase();
  const workflowName = (context.workflow_name || "").toLowerCase();
  const subProcesses = (context.sub_processes || []).join(" ").toLowerCase();
  const apis = (context.api_integrations || []).join(" ").toLowerCase();

  // Loan product exact / partial match (highest weight)
  for (const p of entry.loan_products) {
    const pl = p.toLowerCase();
    if (loanProduct && (loanProduct.includes(pl) || pl.includes(loanProduct))) {
      score += 5;
    }
  }

  // Customer type match
  for (const t of entry.customer_types) {
    if (customerType && customerType.includes(t.toLowerCase())) {
      score += 3;
    }
  }

  // Keyword match across all context text
  const contextText = [loanProduct, customerType, workflowName, subProcesses, apis].join(" ");
  for (const kw of entry.keywords) {
    if (contextText.includes(kw.toLowerCase())) {
      score += 2;
    }
  }

  // Bonus: context mentions manual review and this example has a review node
  if (
    context.manual_review_needed === true ||
    context.manual_review_needed === "true"
  ) {
    if (entry.workflow.nodes.some((n) => n.type === "review")) {
      score += 3;
    }
  }

  // Bonus: context mentions sub-processes and this example uses triggerProcess
  if (
    (context.sub_processes || []).length > 0 ||
    context.parallel_checks_needed === true
  ) {
    if (entry.workflow.nodes.some((n) => n.type === "triggerProcess")) {
      score += 2;
    }
  }

  return score;
}

/**
 * Returns the most relevant library entry for the given session context,
 * or null if no meaningful match is found (score < 2).
 *
 * @param {object} context - session.context from orchestrator
 * @returns {{ name, description, workflow } | null}
 */
function findBestExample(context) {
  if (!context || Object.keys(context).length === 0) return null;

  let bestScore = 0;
  let bestEntry = null;

  for (const entry of WORKFLOW_LIBRARY) {
    const s = scoreEntry(entry, context);
    if (s > bestScore) {
      bestScore = s;
      bestEntry = entry;
    }
  }

  return bestScore >= 2 ? bestEntry : null;
}

module.exports = { WORKFLOW_LIBRARY, findBestExample };
