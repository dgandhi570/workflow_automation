const { v4: uuidv4 } = require('uuid');
const { ZONE_X, ZONE_Y_BASE } = require('./intentResolver');

/**
 * Inter-zone edge rules — defines how zones connect to each other.
 * 'output_a' = true/yes path (conditional slot 0)
 * 'output_b' = false/no path (conditional slot 1)
 * 'last_to_first' = last node in fromZone connects to first node in toZone
 */
const ZONE_EDGE_RULES = [
  { id: 'entry-collection',      from: 'entry',      to: 'collection', rule: 'last_to_first', status: 'pending' },
  { id: 'collection-validation', from: 'collection', to: 'validation', rule: 'last_to_first', status: 'pending' },
  { id: 'validation-decision',   from: 'validation', to: 'decision',   rule: 'last_to_first', status: 'pending' },
  { id: 'decision-approval',     from: 'decision',   to: 'approval',   rule: 'output_a',      status: 'pending' },
  { id: 'decision-rejection',    from: 'decision',   to: 'rejection',  rule: 'output_b',      status: 'pending' },
];

function initIntentGraph() {
  return {
    zones: {
      entry:      { nodes: [], status: 'empty', placeholderId: null },
      collection: { nodes: [], status: 'empty', placeholderId: null },
      validation: { nodes: [], status: 'empty', placeholderId: null },
      decision:   { nodes: [], status: 'empty', placeholderId: null },
      approval:   { nodes: [], status: 'empty', placeholderId: null },
      rejection:  { nodes: [], status: 'empty', placeholderId: null },
      error:      { nodes: [], status: 'empty', placeholderId: null },
    },
    resolvedIntents: [],
    progressiveNodes: [],
    progressiveEdges: [],
    pendingEdgeRules: ZONE_EDGE_RULES.map((r) => ({ ...r })),
    initialized: false,
  };
}

/**
 * Builds the initial skeleton: start node + labeled zone placeholders.
 * Returns SSE-ready events to emit.
 */
function buildSkeleton(intentGraph) {
  const events = [];

  // Entry: start node (always confirmed)
  const startId = uuidv4();
  const startNode = {
    uuid: startId,
    type: 'start',
    name: 'Start',
    outputs: [],
    _state: 'confirmed',
    _zone: 'entry',
    position: { x: ZONE_X.entry, y: ZONE_Y_BASE.entry },
  };
  intentGraph.zones.entry.nodes.push(startNode);
  intentGraph.zones.entry.status = 'complete';
  intentGraph.progressiveNodes.push(startNode);
  events.push({ type: 'node_added', data: { node: startNode } });

  // One labeled placeholder per zone (shown until real nodes arrive)
  const placeholderDefs = [
    { zone: 'collection', label: 'Data Collection' },
    { zone: 'validation', label: 'API Validation'  },
    { zone: 'decision',   label: 'Decision'         },
    { zone: 'approval',   label: 'Approval'         },
    { zone: 'rejection',  label: 'Rejection'        },
  ];

  for (const { zone, label } of placeholderDefs) {
    const pid = uuidv4();
    const placeholder = {
      uuid: pid,
      type: '_placeholder',
      name: label,
      outputs: [],
      _state: 'placeholder',
      _zone: zone,
      _isPlaceholder: true,
      position: { x: ZONE_X[zone], y: ZONE_Y_BASE[zone] },
    };
    intentGraph.zones[zone].placeholderId = pid;
    intentGraph.progressiveNodes.push(placeholder);
    events.push({ type: 'node_added', data: { node: placeholder } });
  }

  // Tentative edge: start → collection placeholder (shows intended flow)
  const collPid = intentGraph.zones.collection.placeholderId;
  if (collPid) {
    const edge = {
      id: 'edge-entry-collection',
      source: startId,
      target: collPid,
      sourceHandle: null,
      targetHandle: null,
      _tentative: true,
    };
    intentGraph.progressiveEdges.push(edge);
    events.push({ type: 'edge_added', data: { edge } });
  }

  intentGraph.initialized = true;
  return events;
}

/**
 * Processes newly resolved intents: removes placeholders, positions real nodes,
 * and triggers inter-zone edge resolution.
 * Returns SSE-ready events to emit.
 */
function processNewIntents(intentGraph, newIntents) {
  const events = [];

  for (const { intentKey, zone, nodes } of newIntents) {
    const zoneData = intentGraph.zones[zone];
    if (!zoneData) continue;

    // Remove placeholder for this zone
    if (zoneData.placeholderId) {
      const pid = zoneData.placeholderId;
      events.push({ type: 'node_removed', data: { nodeId: pid } });
      intentGraph.progressiveNodes = intentGraph.progressiveNodes.filter((n) => n.uuid !== pid);

      // Remove edges attached to placeholder
      const staleEdges = intentGraph.progressiveEdges.filter(
        (e) => e.source === pid || e.target === pid
      );
      for (const e of staleEdges) {
        events.push({ type: 'edge_removed', data: { edgeId: e.id } });
      }
      intentGraph.progressiveEdges = intentGraph.progressiveEdges.filter(
        (e) => e.source !== pid && e.target !== pid
      );
      zoneData.placeholderId = null;
    }

    // Assign positions (stack vertically within zone)
    const baseX = ZONE_X[zone] ?? 600;
    const baseY = ZONE_Y_BASE[zone] ?? 200;
    const existingCount = zoneData.nodes.length;

    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      node.position = { x: baseX, y: baseY + (existingCount + i) * 100 };
      zoneData.nodes.push(node);
      intentGraph.progressiveNodes.push(node);
      events.push({ type: 'node_added', data: { node } });
    }

    // Add within-zone edges between nodes returned by this same intent
    // (e.g. approval: textMessage → stop)
    for (let i = 0; i < nodes.length - 1; i++) {
      const src = nodes[i];
      const tgt = nodes[i + 1];
      // Only if the source node already declares the target in outputs
      if (src.outputs?.includes(tgt.uuid)) {
        const intraEdge = {
          id: `edge-intra-${src.uuid}-${tgt.uuid}`,
          source: src.uuid,
          target: tgt.uuid,
          sourceHandle: null,
          targetHandle: null,
          _tentative: false,
        };
        intentGraph.progressiveEdges.push(intraEdge);
        events.push({ type: 'edge_added', data: { edge: intraEdge } });
      }
    }

    zoneData.status = 'partial';
    intentGraph.resolvedIntents.push(intentKey);

    // Try to resolve inter-zone edges now that this zone has real nodes
    const edgeEvents = resolveEdges(intentGraph);
    events.push(...edgeEvents);
  }

  return events;
}

/**
 * Scans all pending inter-zone edge rules. When both sides have real nodes,
 * emits a confirmed edge (replacing any tentative edge for that rule).
 */
function resolveEdges(intentGraph) {
  const events = [];

  for (const rule of intentGraph.pendingEdgeRules) {
    if (rule.status === 'resolved') continue;

    const fromReal = intentGraph.zones[rule.from].nodes.filter((n) => !n._isPlaceholder);
    const toReal   = intentGraph.zones[rule.to  ].nodes.filter((n) => !n._isPlaceholder);

    if (fromReal.length === 0 || toReal.length === 0) continue;

    const lastFrom  = fromReal[fromReal.length - 1];
    const firstTo   = toReal[0];
    const sourceHandle = rule.rule === 'output_a' ? 'a' : rule.rule === 'output_b' ? 'b' : null;

    // Skip if this exact edge already exists
    if (intentGraph.progressiveEdges.some(
      (e) => e.source === lastFrom.uuid && e.target === firstTo.uuid
    )) {
      rule.status = 'resolved';
      continue;
    }

    // Remove any existing tentative edge for this rule pair
    const tentative = intentGraph.progressiveEdges.find(
      (e) => e._tentative && e.id.includes(rule.from) && e.id.includes(rule.to)
    );
    if (tentative) {
      events.push({ type: 'edge_removed', data: { edgeId: tentative.id } });
      intentGraph.progressiveEdges = intentGraph.progressiveEdges.filter(
        (e) => e.id !== tentative.id
      );
    }

    const confirmedEdge = {
      id: `edge-${rule.from}-${rule.to}-confirmed`,
      source: lastFrom.uuid,
      target: firstTo.uuid,
      sourceHandle,
      targetHandle: null,
      _tentative: false,
    };

    intentGraph.progressiveEdges.push(confirmedEdge);
    events.push({ type: 'edge_added', data: { edge: confirmedEdge } });
    rule.status = 'resolved';

    // Update outputs on the source node so WorkflowVisualizer can use it
    if (!lastFrom.outputs) lastFrom.outputs = [];
    if (sourceHandle === 'a')      lastFrom.outputs[0] = firstTo.uuid;
    else if (sourceHandle === 'b') lastFrom.outputs[1] = firstTo.uuid;
    else                           lastFrom.outputs[0]  = firstTo.uuid;
  }

  return events;
}

module.exports = { initIntentGraph, buildSkeleton, processNewIntents, resolveEdges };
