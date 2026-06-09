const { v4: uuidv4 } = require('uuid');

/**
 * Zone X positions — left-to-right layout.
 * These are used by zoneManager to position nodes in the SSE-driven canvas.
 */
const ZONE_X = {
  entry:      80,
  collection: 330,
  validation: 600,
  decision:   870,
  approval:   1140,
  rejection:  1140,
  error:      600,
};

const ZONE_Y_BASE = {
  entry:      200,
  collection: 200,
  validation: 200,
  decision:   200,
  approval:   80,
  rejection:  500,
  error:      640,
};

// ── Helpers ──────────────────────────────────────────────────────────────────

function isApiAction(text) {
  return /\b(api|call|fetch|hit|invoke|request|trigger|post|get|lms|bureau|crm|endpoint|send to|update|disburse|notify via|webhook)\b/i.test(text);
}

function isMessageAction(text) {
  return /\b(show|notify|display|message|notification|tell|inform|alert|sms|email|popup|screen|page)\b/i.test(text);
}

function nodeName(text, max = 28) {
  if (!text || typeof text !== 'string') return 'Action';
  return text.length > max ? text.slice(0, max - 1) + '…' : text;
}

function createActionNode(actionText, zone) {
  const name = nodeName(actionText);
  if (isApiAction(actionText)) {
    return {
      uuid: uuidv4(),
      type: 'apiCall',
      name,
      outputs: [],
      properties: {
        api_call: { value: name.toLowerCase().replace(/\s+/g, '_'), label: name },
        parameters: '{}',
      },
      _state: 'inferring',
      _zone: zone,
    };
  }
  return {
    uuid: uuidv4(),
    type: 'textMessage',
    name,
    outputs: [],
    properties: {
      template: actionText,
      template_frequency: { value: 'Send only once', label: 'Send only once' },
    },
    _state: 'inferring',
    _zone: zone,
  };
}

function buildActionChain(actions, zone, stopName) {
  const items = (Array.isArray(actions) ? actions : [actions]).filter(Boolean);
  if (!items.length) return [];

  const nodes = items.map(a => createActionNode(a, zone));
  const stopNode = {
    uuid: uuidv4(),
    type: 'stop',
    name: stopName,
    outputs: [],
    properties: {},
    _state: 'inferring',
    _zone: zone,
  };

  for (let i = 0; i < nodes.length - 1; i++) {
    nodes[i].outputs = [nodes[i + 1].uuid];
  }
  nodes[nodes.length - 1].outputs = [stopNode.uuid];
  return [...nodes, stopNode];
}

// ── Intent definitions ────────────────────────────────────────────────────────

const INTENT_DEFINITIONS = {
  data_collection_steps: {
    zone: 'collection',
    contextKey: 'data_collection_steps',
    extractNodes: (value) => {
      const steps = Array.isArray(value) ? value : [value];
      return steps.filter(Boolean).map((step) => {
        const name = nodeName(typeof step === 'string' ? step : 'Collect Data');
        return {
          uuid: uuidv4(),
          type: 'userInteraction',
          name,
          outputs: [],
          properties: {
            actions: [{ value: name.toLowerCase().replace(/\s+/g, '_'), label: name }],
            enable_payload: true,
            enable_extraction: true,
          },
          _state: 'inferring',
          _zone: 'collection',
        };
      });
    },
  },

  api_integrations: {
    zone: 'validation',
    contextKey: 'api_integrations',
    extractNodes: (value) => {
      const apis = Array.isArray(value) ? value : [value];
      return apis.filter(Boolean).map((api) => ({
        uuid: uuidv4(),
        type: 'apiCall',
        name: nodeName(`${api} Check`),
        outputs: [],
        properties: {
          api_call: { value: api, label: api },
          parameters: '{}',
        },
        _state: 'inferring',
        _zone: 'validation',
      }));
    },
  },

  decision_criteria: {
    zone: 'decision',
    contextKey: 'decision_criteria',
    extractNodes: (value, context) => {
      const variable = context.variables_needed?.[0] || 'eligibility_status';
      const name = context.eligibility_criteria ? 'Eligibility Check' : 'Credit Decision';
      return [{
        uuid: uuidv4(),
        type: 'conditional',
        name,
        outputs: [],
        properties: {
          condition_type:  { value: 'WF',     label: 'WF' },
          variable:        { value: variable,  label: variable },
          comparator_type: { value: 'equals',  label: 'equals' },
          comparator:      'approved',
        },
        _state: 'inferring',
        _zone: 'decision',
      }];
    },
  },

  eligibility_criteria: {
    zone: 'decision',
    contextKey: 'eligibility_criteria',
    extractNodes: (value, context) => {
      const variable = context.variables_needed?.[0] || 'eligibility_status';
      return [{
        uuid: uuidv4(),
        type: 'conditional',
        name: 'Eligibility Check',
        outputs: [],
        properties: {
          condition_type:  { value: 'WF',     label: 'WF' },
          variable:        { value: variable,  label: variable },
          comparator_type: { value: 'equals',  label: 'equals' },
          comparator:      'eligible',
        },
        _state: 'inferring',
        _zone: 'decision',
      }];
    },
  },

  approval_actions: {
    zone: 'approval',
    contextKey: 'approval_actions',
    extractNodes: (value) => buildActionChain(value, 'approval', 'Approved End'),
  },

  rejection_actions: {
    zone: 'rejection',
    contextKey: 'rejection_actions',
    extractNodes: (value) => buildActionChain(value, 'rejection', 'Rejected End'),
  },

  manual_review_needed: {
    zone: 'decision',
    contextKey: 'manual_review_needed',
    condition: (v) => v === true || v === 'true' || v === 'yes',
    extractNodes: (value, context) => {
      const teams = context.teams_for_review?.length ? context.teams_for_review : ['Underwriting'];
      return [{
        uuid: uuidv4(),
        type: 'review',
        name: 'Manual Review',
        outputs: [],
        properties: {
          teams: teams.map((t) => ({ value: t, label: t })),
        },
        _state: 'inferring',
        _zone: 'decision',
      }];
    },
  },

  parallel_checks_needed: {
    zone: 'validation',
    contextKey: 'parallel_checks_needed',
    condition: (v) => v === true || v === 'true' || v === 'yes',
    extractNodes: () => {
      const splitId = uuidv4();
      const joinId = uuidv4();
      return [
        {
          uuid: splitId,
          type: 'split',
          name: 'Parallel Checks',
          outputs: [],
          properties: { code: '[]' },
          _state: 'inferring',
          _zone: 'validation',
        },
        {
          uuid: joinId,
          type: 'join',
          name: 'Merge Results',
          outputs: [],
          properties: {},
          _state: 'inferring',
          _zone: 'validation',
        },
      ];
    },
  },

  sla_requirements: {
    zone: 'error',
    contextKey: 'timeouts_or_delays',
    condition: (v) => v && (Array.isArray(v) ? v.length > 0 : String(v).trim() !== ''),
    extractNodes: () => [{
      uuid: uuidv4(),
      type: 'timeout',
      name: 'SLA Timeout',
      outputs: [],
      properties: {
        timeout_type: { value: 'Hours', label: 'Hours' },
        timeout_duration: '48',
      },
      _state: 'inferring',
      _zone: 'error',
    }],
  },

  error_handling_needed: {
    zone: 'error',
    contextKey: 'error_handling_needed',
    condition: (v) => v === true || v === 'true' || v === 'yes',
    extractNodes: () => [{
      uuid: uuidv4(),
      type: 'error',
      name: 'Error Handler',
      outputs: [],
      properties: {},
      _state: 'inferring',
      _zone: 'error',
    }],
  },

  sub_processes_needed: {
    zone: 'validation',
    contextKey: 'sub_processes',
    condition: (v) => v && (Array.isArray(v) ? v.length > 0 : String(v).trim() !== ''),
    extractNodes: (value) => {
      const procs = Array.isArray(value) ? value : [value];
      return procs.filter(Boolean).map((p) => ({
        uuid: uuidv4(),
        type: 'triggerProcess',
        name: nodeName(typeof p === 'string' ? p : 'Sub-Process'),
        outputs: [],
        properties: { sub_process: { value: p, label: p } },
        _state: 'inferring',
        _zone: 'validation',
      }));
    },
  },

  event_dependencies: {
    zone: 'validation',
    contextKey: 'event_dependencies',
    condition: (v) => v && Array.isArray(v) && v.length > 0,
    extractNodes: (value) =>
      value.filter(Boolean).map((evt) => ({
        uuid: uuidv4(),
        type: 'wait_for_event',
        name: nodeName(`Wait: ${evt}`),
        outputs: [],
        properties: { item_type: { value: evt, label: evt } },
        _state: 'inferring',
        _zone: 'validation',
      })),
  },
};

const DECISION_INTENTS = ['decision_criteria', 'eligibility_criteria'];

function resolveNewIntents(context, alreadyResolved = []) {
  const newIntents = [];
  const decisionAlreadyFired = DECISION_INTENTS.some(k => alreadyResolved.includes(k));

  for (const [intentKey, def] of Object.entries(INTENT_DEFINITIONS)) {
    if (alreadyResolved.includes(intentKey)) continue;
    if (DECISION_INTENTS.includes(intentKey) && decisionAlreadyFired) continue;

    const value = context[def.contextKey];
    if (value === null || value === undefined) continue;
    if (Array.isArray(value) && value.length === 0) continue;
    if (typeof value === 'string' && value.trim() === '') continue;
    if (def.condition && !def.condition(value)) continue;

    try {
      const nodes = def.extractNodes(value, context);
      if (nodes && nodes.length > 0) {
        newIntents.push({ intentKey, zone: def.zone, nodes });
      }
    } catch (_) { /* non-fatal */ }
  }

  return newIntents;
}

module.exports = { resolveNewIntents, ZONE_X, ZONE_Y_BASE, INTENT_DEFINITIONS };
