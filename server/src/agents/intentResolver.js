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

/**
 * Maps each intent key (context field) → zone + deterministic node generator.
 * No LLM needed — nodes are built from extracted context values.
 */
const INTENT_DEFINITIONS = {
  data_collection_steps: {
    zone: 'collection',
    contextKey: 'data_collection_steps',
    extractNodes: (value) => {
      const steps = Array.isArray(value) ? value : [value];
      return steps.filter(Boolean).map((step) => {
        const name = typeof step === 'string' ? step : `Collect Data`;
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
        name: `${api} Check`,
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
      const variable = context.variables_needed?.[0] || 'credit_decision';
      return [{
        uuid: uuidv4(),
        type: 'conditional',
        name: 'Credit Decision',
        outputs: [],
        properties: {
          condition_type: { value: 'WF', label: 'WF' },
          variable: { value: variable, label: variable },
          comparator_type: { value: 'equals', label: 'equals' },
          comparator: 'approved',
        },
        _state: 'inferring',
        _zone: 'decision',
      }];
    },
  },

  approval_actions: {
    zone: 'approval',
    contextKey: 'approval_actions',
    extractNodes: (value, context) => {
      const msgId = uuidv4();
      const stopId = uuidv4();
      const template = Array.isArray(value) ? value[0] : (value || 'Your loan application has been approved!');
      return [
        {
          uuid: msgId,
          type: 'textMessage',
          name: 'Approval Notification',
          outputs: [stopId],
          properties: {
            template: typeof template === 'string' ? template : 'Your application has been approved!',
            template_frequency: { value: 'Send only once', label: 'Send only once' },
          },
          _state: 'inferring',
          _zone: 'approval',
        },
        {
          uuid: stopId,
          type: 'stop',
          name: 'Approved End',
          outputs: [],
          properties: {},
          _state: 'inferring',
          _zone: 'approval',
        },
      ];
    },
  },

  rejection_actions: {
    zone: 'rejection',
    contextKey: 'rejection_actions',
    extractNodes: (value) => {
      const msgId = uuidv4();
      const stopId = uuidv4();
      const template = Array.isArray(value) ? value[0] : (value || 'We regret to inform you that your application has been declined.');
      return [
        {
          uuid: msgId,
          type: 'textMessage',
          name: 'Rejection Notification',
          outputs: [stopId],
          properties: {
            template: typeof template === 'string' ? template : 'Your application has been declined.',
            template_frequency: { value: 'Send only once', label: 'Send only once' },
          },
          _state: 'inferring',
          _zone: 'rejection',
        },
        {
          uuid: stopId,
          type: 'stop',
          name: 'Rejected End',
          outputs: [],
          properties: {},
          _state: 'inferring',
          _zone: 'rejection',
        },
      ];
    },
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
        name: typeof p === 'string' ? p : 'Sub-Process',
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
        name: `Wait: ${evt}`,
        outputs: [],
        properties: { item_type: { value: evt, label: evt } },
        _state: 'inferring',
        _zone: 'validation',
      })),
  },
};

/**
 * Compares current context against already-resolved intents and returns
 * newly resolvable intents with their generated nodes.
 *
 * @param {object} context - Extracted session context
 * @param {string[]} alreadyResolved - Intent keys already processed
 * @returns {{ intentKey, zone, nodes }[]}
 */
function resolveNewIntents(context, alreadyResolved = []) {
  const newIntents = [];

  for (const [intentKey, def] of Object.entries(INTENT_DEFINITIONS)) {
    if (alreadyResolved.includes(intentKey)) continue;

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
    } catch (_) {
      // Non-fatal: skip intent if extraction fails
    }
  }

  return newIntents;
}

module.exports = { resolveNewIntents, ZONE_X, ZONE_Y_BASE, INTENT_DEFINITIONS };
