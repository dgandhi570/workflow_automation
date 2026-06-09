import React, { useState, useMemo, useEffect } from "react";

// ── Node type colours (fill on light background) ─────────────────────────────
const NODE_CFG = {
  start:           { fill:"#10b981", text:"#fff", label:"Start"        },
  stop:            { fill:"#ef4444", text:"#fff", label:"End"           },
  conditional:     { fill:"#4f46e5", text:"#fff", label:"Condition"     },
  apiCall:         { fill:"#0ea5e9", text:"#fff", label:"API Call"      },
  userInteraction: { fill:"#f97316", text:"#fff", label:"User Screen"   },
  setVariable:     { fill:"#64748b", text:"#fff", label:"Set Variable"  },
  textMessage:     { fill:"#8b5cf6", text:"#fff", label:"Message"       },
  review:          { fill:"#10b981", text:"#fff", label:"Review"        },
  delay:           { fill:"#a78bfa", text:"#fff", label:"Delay"         },
  split:           { fill:"#84cc16", text:"#fff", label:"Split"         },
  join:            { fill:"#fb923c", text:"#fff", label:"Join"          },
  error:           { fill:"#ec4899", text:"#fff", label:"Error"         },
  timeout:         { fill:"#ec4899", text:"#fff", label:"Timeout"       },
  triggerProcess:  { fill:"#94a3b8", text:"#fff", label:"Sub-Process"   },
  wait_for_event:  { fill:"#f59e0b", text:"#fff", label:"Wait Event"    },
  subProcess:      { fill:"#34d399", text:"#fff", label:"Sub-Process"   },
  parallel:        { fill:"#f472b6", text:"#fff", label:"Parallel"      },
  _placeholder:    { fill:"#e2e8f0", text:"#94a3b8", label:"TBD"       },
};

const NW  = 152;   // node width
const NH  = 50;    // node height
const HG  = 24;    // horizontal gap between branch columns
const VG  = 68;    // vertical gap between rows
const PAD = 24;    // canvas padding
const CW  = 376;   // canvas width — fits the panel

// ── Layout 1: Zone-based (for progressive / SSE workflows) ───────────────────
// Uses the `_zone` field stamped by intentResolver.js.
// Progressive nodes have outputs:[] so BFS would fail; _zone is the source of truth.
const ZONE_SEQUENCE = ['entry', 'collection', 'validation', 'decision', 'approval', 'rejection', 'error'];
const BRANCH_ZONES  = new Set(['approval', 'rejection']);

function zoneLayout(nodes) {
  const byZone = {};
  nodes.forEach(n => {
    const z = n._zone || 'unknown';
    if (!byZone[z]) byZone[z] = [];
    byZone[z].push(n);
  });

  const positions = {};
  let row = 0;

  // Sequential (non-branching) zones
  for (const zone of ZONE_SEQUENCE) {
    if (BRANCH_ZONES.has(zone)) continue;       // handled separately
    const zNodes = byZone[zone] || [];
    if (!zNodes.length) continue;
    zNodes.forEach((n, i) => {
      positions[n.uuid] = {
        x: (CW - NW) / 2,
        y: PAD + (row + i) * (NH + VG),
      };
    });
    row += zNodes.length;
  }

  // Branching zones (approval / rejection) — side by side at same rows
  const leftNodes  = byZone['approval']  || [];
  const rightNodes = byZone['rejection'] || [];
  if (leftNodes.length || rightNodes.length) {
    const lx = PAD;
    const rx = CW - NW - PAD;
    const maxLen = Math.max(leftNodes.length, rightNodes.length);
    leftNodes.forEach((n, i)  => { positions[n.uuid] = { x: lx, y: PAD + (row + i) * (NH + VG) }; });
    rightNodes.forEach((n, i) => { positions[n.uuid] = { x: rx, y: PAD + (row + i) * (NH + VG) }; });
    row += maxLen;
  }

  // Error zone
  (byZone['error'] || []).forEach((n, i) => {
    positions[n.uuid] = { x: (CW - NW) / 2, y: PAD + (row + i) * (NH + VG) };
    row++;
  });

  // Unknown / unzoned — tuck at bottom
  (byZone['unknown'] || []).forEach((n, i) => {
    positions[n.uuid] = { x: PAD, y: PAD + (row + i) * (NH + VG) };
    row++;
  });

  return positions;
}

// ── Layout 2: BFS depth (for final generated workflows) ──────────────────────
// Uses node.outputs when present; falls back to the edges array when outputs
// is missing (LLM sometimes omits it on the start node).
function bfsLayout(nodes, edges = []) {
  if (!nodes.length) return {};

  // Build a fallback adjacency map from edges
  const edgeAdj = {};
  edges.forEach(e => {
    if (!edgeAdj[e.source]) edgeAdj[e.source] = [];
    edgeAdj[e.source].push(e.target);
  });

  const byUuid = Object.fromEntries(nodes.map(n => [n.uuid, n]));
  const startNode = nodes.find(n => n.type === "start") || nodes[0];

  const depth = { [startNode.uuid]: 0 };
  const queue = [startNode.uuid];
  while (queue.length) {
    const uid = queue.shift();
    const node = byUuid[uid];
    // Prefer node.outputs; fall back to edges if outputs is absent/empty
    const children = (node?.outputs?.length > 0)
      ? node.outputs
      : (edgeAdj[uid] || []);
    children.forEach(child => {
      if (!(child in depth)) { depth[child] = depth[uid] + 1; queue.push(child); }
    });
  }

  // Any node still unvisited — try reaching via edges from any visited node
  let changed = true;
  while (changed) {
    changed = false;
    edges.forEach(e => {
      if (e.source in depth && !(e.target in depth)) {
        depth[e.target] = depth[e.source] + 1;
        changed = true;
      }
    });
  }

  // Anything still unreachable gets placed at the bottom
  const maxDepth = Math.max(0, ...Object.values(depth));
  nodes.forEach(n => { if (!(n.uuid in depth)) depth[n.uuid] = maxDepth + 1; });

  const byDepth = {};
  nodes.forEach(n => {
    const d = depth[n.uuid];
    if (!byDepth[d]) byDepth[d] = [];
    byDepth[d].push(n);
  });

  const depthKeys = Object.keys(byDepth).map(Number).sort((a, b) => a - b);
  const depthToRow = Object.fromEntries(depthKeys.map((d, i) => [d, i]));

  const positions = {};
  depthKeys.forEach(d => {
    const row      = depthToRow[d];
    const rowNodes = byDepth[d];
    const count    = rowNodes.length;
    const totalW   = count * NW + (count - 1) * HG;
    const startX   = Math.max(PAD, (CW - totalW) / 2);
    rowNodes.forEach((n, i) => {
      positions[n.uuid] = {
        x: startX + i * (NW + HG),
        y: PAD + row * (NH + VG),
      };
    });
  });

  return positions;
}

// ── Smooth vertical bezier edge ───────────────────────────────────────────────
function edgePath(fp, tp, srcHandle) {
  const fromCenterX = fp.x + NW / 2;
  const toCenterX   = tp.x + NW / 2;
  const isBranching = Math.abs(fromCenterX - toCenterX) > 20; // nodes are in different columns

  // For branching edges, exit from the bottom-left or bottom-right of source
  const fx = !isBranching ? fromCenterX
    : srcHandle === "a"   ? fp.x + NW * 0.3   // left-ish (approval/yes)
    : srcHandle === "b"   ? fp.x + NW * 0.7   // right-ish (rejection/no)
    : fromCenterX;

  const fy = fp.y + NH;
  const tx = toCenterX;
  const ty = tp.y;
  const cy = (fy + ty) / 2;
  return `M ${fx} ${fy} C ${fx} ${cy}, ${tx} ${cy}, ${tx} ${ty}`;
}

// ── Edge label midpoint ───────────────────────────────────────────────────────
function edgeMid(fp, tp) {
  return {
    x: (fp.x + NW / 2 + tp.x + NW / 2) / 2,
    y: (fp.y + NH + tp.y) / 2,
  };
}

// ── Main component ────────────────────────────────────────────────────────────
export default function WorkflowVisualizer({ workflow }) {
  const [tooltip, setTooltip] = useState(null);
  const [hoveredEdge, setHoveredEdge] = useState(null);
  const [pulse, setPulse] = useState(false);

  const isProgressive = !!workflow?._progressive;

  useEffect(() => {
    if (!isProgressive) return;
    const t = setInterval(() => setPulse(p => !p), 850);
    return () => clearInterval(t);
  }, [isProgressive]);

  const { nodes = [], edges = [] } = workflow || {};

  // Progressive nodes have _zone but no outputs[] — use zone layout.
  // Final workflow nodes use BFS depth layout, with edges as fallback
  // when node.outputs is missing (LLM sometimes omits it on start node).
  const positions = useMemo(() => {
    const hasZones = nodes.some(n => n._zone);
    return hasZones ? zoneLayout(nodes) : bfsLayout(nodes, edges);
  }, [nodes, edges, isProgressive]);

  const canvasH = useMemo(() => {
    if (!Object.keys(positions).length) return 300;
    return Math.max(300, Math.max(...Object.values(positions).map(p => p.y + NH + PAD)));
  }, [positions]);

  // ── Empty state ──────────────────────────────────────────────────────────
  if (!workflow || !nodes.length) {
    return (
      <div style={{
        display:"flex", alignItems:"center", justifyContent:"center",
        height:"220px", flexDirection:"column", gap:"10px",
        background:"var(--bg-elevated)", borderRadius:"var(--radius-md)",
        border:"1px dashed var(--border-strong)",
      }}>
        <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{ opacity:0.4 }}>
          <rect x="3" y="3" width="7" height="7" rx="1.5"/>
          <rect x="14" y="3" width="7" height="7" rx="1.5"/>
          <rect x="3" y="14" width="7" height="7" rx="1.5"/>
          <path d="M17 17h.01M14 20h6M20 14v6"/>
        </svg>
        <div style={{ fontSize:"12.5px", color:"var(--text-muted)", textAlign:"center", lineHeight:1.6 }}>
          Answer the AI's questions<br/>to see nodes appear here
        </div>
      </div>
    );
  }

  const posOf = uuid => positions[uuid] || { x: PAD, y: PAD };

  // ── Build edge metadata ──────────────────────────────────────────────────
  const edgeList = edges.map((e, i) => {
    const fp = posOf(e.source);
    const tp = posOf(e.target);
    const isYes = e.sourceHandle === "a";
    const isNo  = e.sourceHandle === "b" && edges.some(x => x.source === e.source && x.sourceHandle === "a");
    const color = isYes ? "#10b981" : isNo ? "#ef4444" : "#94a3b8";
    const label = isYes ? "Yes" : isNo ? "No" : "";
    return { ...e, fp, tp, color, label, isYes, isNo, isTentative: !!e._tentative, key: i };
  });

  const nodeTypes = [...new Set(
    nodes.filter(n => n.type && n.type !== "_placeholder").map(n => n.type)
  )];

  return (
    <div style={{ borderRadius:"var(--radius-md)", border:"1px solid var(--border-strong)", overflow:"hidden", boxShadow:"var(--shadow-card)" }}>

      {/* ── Legend ── */}
      <div style={{
        padding:"8px 12px", background:"var(--bg-secondary)",
        borderBottom:"1px solid var(--border)",
        display:"flex", flexWrap:"wrap", gap:"10px", alignItems:"center",
      }}>
        {nodeTypes.slice(0, 5).map(type => {
          const cfg = NODE_CFG[type] || { fill:"#94a3b8" };
          return (
            <div key={type} style={{ display:"flex", alignItems:"center", gap:"4px" }}>
              <div style={{ width:"10px", height:"10px", borderRadius:"3px", background:cfg.fill, flexShrink:0 }} />
              <span style={{ fontSize:"10px", color:"var(--text-secondary)", whiteSpace:"nowrap" }}>
                {cfg.label || type}
              </span>
            </div>
          );
        })}
        <div style={{ marginLeft:"auto", display:"flex", gap:"10px", alignItems:"center" }}>
          {isProgressive && (
            <div style={{ display:"flex", alignItems:"center", gap:"4px" }}>
              <div style={{ width:"10px", height:"10px", borderRadius:"3px", border:"1.5px dashed var(--accent)", flexShrink:0 }} />
              <span style={{ fontSize:"10px", color:"var(--accent)" }}>Inferring</span>
            </div>
          )}
          <div style={{ display:"flex", alignItems:"center", gap:"4px" }}>
            <div style={{ width:"14px", height:"1.5px", background:"#10b981", borderRadius:"1px" }} />
            <span style={{ fontSize:"10px", color:"#059669" }}>Yes</span>
          </div>
          <div style={{ display:"flex", alignItems:"center", gap:"4px" }}>
            <div style={{ width:"14px", height:"1.5px", background:"#ef4444", borderRadius:"1px" }} />
            <span style={{ fontSize:"10px", color:"#ef4444" }}>No</span>
          </div>
        </div>
      </div>

      {/* ── Canvas ── */}
      <div style={{ overflow:"auto", background:"#f7f8ff" }}>
        <svg
          width={CW}
          height={canvasH}
          style={{ display:"block" }}
          onMouseLeave={() => { setTooltip(null); setHoveredEdge(null); }}
        >
          <defs>
            {/* Arrow markers */}
            {[
              { id:"arr-default",   color:"#94a3b8" },
              { id:"arr-yes",       color:"#10b981" },
              { id:"arr-no",        color:"#ef4444" },
              { id:"arr-tentative", color:"#cbd5e1" },
              { id:"arr-hover",     color:"#4f46e5" },
            ].map(({ id, color }) => (
              <marker key={id} id={id} markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto">
                <path d="M0,0 L0,6 L8,3 z" fill={color} />
              </marker>
            ))}

            {/* Drop shadow filter for nodes */}
            <filter id="node-shadow" x="-20%" y="-20%" width="140%" height="140%">
              <feDropShadow dx="0" dy="2" stdDeviation="3" floodColor="rgba(0,0,0,0.12)" />
            </filter>
            <filter id="node-shadow-glow" x="-30%" y="-30%" width="160%" height="160%">
              <feDropShadow dx="0" dy="0" stdDeviation="6" floodColor="rgba(79,70,229,0.3)" />
            </filter>

            {/* Subtle dot-grid background pattern */}
            <pattern id="dot-grid" x="0" y="0" width="20" height="20" patternUnits="userSpaceOnUse">
              <circle cx="10" cy="10" r="1" fill="rgba(79,70,229,0.07)" />
            </pattern>
          </defs>

          {/* Background */}
          <rect width={CW} height={canvasH} fill="url(#dot-grid)" />

          {/* ── Edges ── */}
          {edgeList.map(e => {
            const isHovered = hoveredEdge === e.key;
            const markerId = e.isTentative ? "arr-tentative"
              : isHovered  ? "arr-hover"
              : e.isYes    ? "arr-yes"
              : e.isNo     ? "arr-no"
              : "arr-default";
            const strokeColor = e.isTentative ? "#cbd5e1"
              : isHovered  ? "var(--indigo)"
              : e.color;
            const strokeW = isHovered ? 2.5 : 1.8;

            return (
              <g key={e.key}>
                {/* Hover hit-area */}
                <path
                  d={edgePath(e.fp, e.tp, e.sourceHandle)}
                  fill="none" stroke="transparent" strokeWidth="12"
                  style={{ cursor:"pointer" }}
                  onMouseEnter={() => !e.isTentative && setHoveredEdge(e.key)}
                  onMouseLeave={() => setHoveredEdge(null)}
                />
                {/* Visible edge */}
                <path
                  d={edgePath(e.fp, e.tp, e.sourceHandle)}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth={strokeW}
                  strokeDasharray={e.isTentative ? "6 4" : "none"}
                  markerEnd={`url(#${markerId})`}
                  style={{ transition:"stroke 0.15s, stroke-width 0.15s", pointerEvents:"none" }}
                />
                {/* Yes/No label */}
                {e.label && !e.isTentative && (() => {
                  const mid = edgeMid(e.fp, e.tp);
                  return (
                    <g style={{ pointerEvents:"none" }}>
                      <rect
                        x={mid.x - 16} y={mid.y - 9}
                        width={32} height={18} rx={9}
                        fill="white"
                        stroke={e.color}
                        strokeWidth={1.5}
                      />
                      <text
                        x={mid.x} y={mid.y + 4.5}
                        textAnchor="middle"
                        fill={e.color}
                        fontSize={9.5}
                        fontFamily="Inter, sans-serif"
                        fontWeight="700"
                      >
                        {e.label}
                      </text>
                    </g>
                  );
                })()}
              </g>
            );
          })}

          {/* ── Nodes ── */}
          {nodes.map(node => {
            const pos = posOf(node.uuid);
            const isPlaceholder = node._isPlaceholder || node.type === "_placeholder";
            const isInferring   = !isPlaceholder && node._state === "inferring";
            const cfg = NODE_CFG[node.type] || { fill:"#94a3b8", text:"#fff", label:node.type };

            const isRounded = node.type === "start" || node.type === "stop";
            const rx = isRounded ? NH / 2 : 10;
            const w  = isRounded ? NH * 2 : NW;
            const xOff = isRounded ? (NW - w) / 2 : 0;

            const rawLabel = isPlaceholder ? node.name : (node.name || node.type);
            const label = rawLabel?.length > 18 ? rawLabel.slice(0, 17) + "…" : rawLabel;
            const sublabel = isPlaceholder ? "TBD" : (NODE_CFG[node.type]?.label || node.type);

            const fillOpacity = isPlaceholder ? 1 : isInferring ? (pulse ? 0.55 : 0.9) : 1;

            return (
              <g
                key={node.uuid}
                transform={`translate(${pos.x + xOff}, ${pos.y})`}
                style={{ cursor: isPlaceholder ? "default" : "pointer" }}
                onMouseEnter={() => !isPlaceholder && setTooltip({ x: pos.x + xOff + w / 2, y: pos.y - 8, node })}
                onMouseLeave={() => setTooltip(null)}
              >
                {/* Node body */}
                <rect
                  x={0} y={0}
                  width={w} height={NH} rx={rx}
                  fill={isPlaceholder ? "#e2e8f0" : cfg.fill}
                  fillOpacity={fillOpacity}
                  stroke={isPlaceholder ? "#cbd5e1" : isInferring ? "#4f46e5" : "rgba(0,0,0,0.06)"}
                  strokeWidth={isInferring ? 2 : 1}
                  strokeDasharray={isPlaceholder || isInferring ? "5 3" : "none"}
                  filter={isPlaceholder ? "none" : "url(#node-shadow)"}
                  style={{ transition:"fill-opacity 0.4s ease" }}
                />

                {/* Inferring glow ring */}
                {isInferring && (
                  <rect
                    x={-4} y={-4} width={w + 8} height={NH + 8} rx={rx + 4}
                    fill="none"
                    stroke="#4f46e5"
                    strokeWidth={1.5}
                    strokeOpacity={pulse ? 0.5 : 0.1}
                    strokeDasharray="4 3"
                    style={{ transition:"stroke-opacity 0.45s ease" }}
                  />
                )}

                {/* Node name */}
                <text
                  x={w / 2}
                  y={isPlaceholder ? NH / 2 - 2 : NH / 2 - 5}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fill={isPlaceholder ? "#94a3b8" : cfg.text}
                  fontSize={isPlaceholder ? 10.5 : 11.5}
                  fontFamily="Inter, sans-serif"
                  fontWeight={isPlaceholder ? "400" : "600"}
                  fontStyle={isPlaceholder ? "italic" : "normal"}
                  style={{ pointerEvents:"none", userSelect:"none" }}
                >
                  {label}
                </text>

                {/* Type sub-label */}
                {!isRounded && (
                  <text
                    x={w / 2} y={NH - 9}
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fill={isPlaceholder ? "#cbd5e1" : "rgba(255,255,255,0.65)"}
                    fontSize={8}
                    fontFamily="Inter, sans-serif"
                    style={{ pointerEvents:"none", userSelect:"none" }}
                  >
                    {sublabel}
                  </text>
                )}
              </g>
            );
          })}

          {/* ── Tooltip ── */}
          {tooltip && (() => {
            const { node } = tooltip;
            const lines = [
              node.name && `Name: ${node.name}`,
              `Type: ${node.type}`,
              `UUID: ${node.uuid?.slice(0, 10)}…`,
              node._state && `State: ${node._state}`,
              node.outputs?.length && `Outputs: ${node.outputs.length}`,
            ].filter(Boolean);
            const bw = 180, bh = lines.length * 16 + 16;
            const tx = Math.min(Math.max(tooltip.x - bw / 2, 4), CW - bw - 4);
            const ty = Math.max(tooltip.y - bh - 6, 4);
            return (
              <g style={{ pointerEvents:"none" }}>
                {/* Shadow */}
                <rect x={tx + 2} y={ty + 2} width={bw} height={bh} rx={8} fill="rgba(0,0,0,0.06)" />
                {/* Card */}
                <rect x={tx} y={ty} width={bw} height={bh} rx={8} fill="white" stroke="rgba(79,70,229,0.2)" strokeWidth={1} />
                {/* Accent top bar */}
                <rect x={tx} y={ty} width={bw} height={4} rx="4 4 0 0" fill="var(--gradient-brand)" style={{ fill:"#4f46e5" }} />
                {lines.map((line, i) => (
                  <text key={i} x={tx + 10} y={ty + 18 + i * 16}
                    fill="#334155" fontSize={10.5} fontFamily="Inter, sans-serif">
                    {line}
                  </text>
                ))}
              </g>
            );
          })()}
        </svg>
      </div>

      {/* ── Stats footer ── */}
      <div style={{
        padding:"6px 12px", background:"var(--bg-secondary)",
        borderTop:"1px solid var(--border)",
        display:"flex", justifyContent:"space-between", alignItems:"center",
        fontSize:"10.5px", color:"var(--text-muted)",
      }}>
        <span style={{ display:"flex", gap:"10px" }}>
          <span>
            <strong style={{ color:"var(--text-secondary)" }}>
              {nodes.filter(n => !n._isPlaceholder && n.type !== "_placeholder").length}
            </strong> nodes
          </span>
          <span>
            <strong style={{ color:"var(--text-secondary)" }}>
              {edges.filter(e => !e._tentative).length}
            </strong> edges
          </span>
          {isProgressive && nodes.some(n => n._state === "inferring") && (
            <span style={{ color:"var(--accent)", fontWeight:"500" }}>
              ⊙ {nodes.filter(n => n._state === "inferring").length} inferring
            </span>
          )}
          {isProgressive && nodes.some(n => n._isPlaceholder) && (
            <span style={{ color:"var(--text-muted)" }}>
              {nodes.filter(n => n._isPlaceholder).length} TBD
            </span>
          )}
        </span>
        <span style={{ color:"var(--text-muted)" }}>
          {isProgressive ? "Building…" : "Hover nodes for details"}
        </span>
      </div>
    </div>
  );
}
