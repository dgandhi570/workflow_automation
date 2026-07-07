import React, { useState, useEffect } from "react";
import WorkflowVisualizer from "./WorkflowVisualizer";
import { workflowApi } from "../services/api";

const styles = {
  panel: {
    width: "420px",
    flexShrink: 0,
    background: "var(--bg-primary)",
    borderLeft: "1px solid var(--border-strong)",
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
    position: "relative",
    boxShadow: "-2px 0 12px rgba(79,70,229,0.05)",
  },
  header: {
    padding: "14px 18px",
    borderBottom: "1px solid var(--border-strong)",
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    background: "var(--bg-secondary)",
    boxShadow: "var(--shadow-xs)",
  },
  title: {
    fontSize: "13px",
    fontWeight: "700",
    color: "var(--text-primary)",
    display: "flex",
    alignItems: "center",
    gap: "8px",
  },
  badge: (color) => ({
    fontSize: "10px",
    padding: "2px 9px",
    borderRadius: "20px",
    background: `rgba(${color}, 0.1)`,
    border: `1px solid rgba(${color}, 0.22)`,
    color: `rgb(${color})`,
    fontWeight: "700",
    letterSpacing: "0.2px",
  }),
  content: {
    flex: 1,
    overflow: "auto",
    padding: "16px",
  },
  emptyState: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    height: "100%",
    gap: "12px",
    color: "var(--text-muted)",
    textAlign: "center",
    padding: "20px",
  },
  emptyIcon: {
    fontSize: "40px",
    opacity: 0.4,
  },
  section: {
    marginBottom: "16px",
  },
  sectionTitle: {
    fontSize: "11px",
    fontWeight: "600",
    color: "var(--text-muted)",
    textTransform: "uppercase",
    letterSpacing: "0.8px",
    marginBottom: "8px",
    display: "flex",
    alignItems: "center",
    gap: "6px",
  },
  metaGrid: {
    display: "grid",
    gridTemplateColumns: "1fr 1fr",
    gap: "8px",
  },
  metaCard: {
    background: "var(--bg-card)",
    border: "1px solid var(--border)",
    borderRadius: "var(--radius-sm)",
    padding: "10px 12px",
  },
  metaLabel: {
    fontSize: "10px",
    color: "var(--text-muted)",
    textTransform: "uppercase",
    letterSpacing: "0.5px",
    marginBottom: "4px",
  },
  metaValue: {
    fontSize: "16px",
    fontWeight: "700",
    color: "var(--text-primary)",
  },
  tagList: {
    display: "flex",
    flexWrap: "wrap",
    gap: "5px",
  },
  tag: (color) => ({
    fontSize: "11px",
    padding: "2px 9px",
    borderRadius: "20px",
    background: `rgba(${color}, 0.1)`,
    border: `1px solid rgba(${color}, 0.2)`,
    color: `rgb(${color})`,
  }),
  nodeList: {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
  },
  nodeItem: (type) => ({
    display: "flex",
    alignItems: "center",
    gap: "10px",
    padding: "8px 12px",
    background: "var(--bg-card)",
    border: "1px solid var(--border)",
    borderRadius: "var(--radius-sm)",
    fontSize: "12px",
  }),
  nodeDot: (color) => ({
    width: "8px",
    height: "8px",
    borderRadius: "50%",
    background: color,
    flexShrink: 0,
  }),
  validationBox: (valid) => ({
    padding: "12px",
    borderRadius: "var(--radius-md)",
    background: valid ? "rgba(16,185,129,0.08)" : "rgba(239,68,68,0.08)",
    border: `1px solid ${valid ? "rgba(16,185,129,0.3)" : "rgba(239,68,68,0.3)"}`,
    marginBottom: "12px",
  }),
  validTitle: (valid) => ({
    fontSize: "12px",
    fontWeight: "600",
    color: valid ? "#10b981" : "#ef4444",
    marginBottom: "6px",
    display: "flex",
    alignItems: "center",
    gap: "6px",
  }),
  issueList: {
    listStyle: "none",
    fontSize: "11px",
    color: "var(--text-secondary)",
    display: "flex",
    flexDirection: "column",
    gap: "3px",
  },
  footer: {
    padding: "12px 16px",
    borderTop: "1px solid var(--border-strong)",
    display: "flex",
    gap: "8px",
    background: "var(--bg-secondary)",
  },
  btn: (variant) => ({
    flex: variant === "primary" ? 2 : 1,
    padding: "9px",
    borderRadius: "var(--radius-sm)",
    border: variant === "primary" ? "none" : "1px solid var(--border-strong)",
    background: variant === "primary"
      ? "var(--gradient-brand)"
      : "var(--bg-elevated)",
    color: variant === "primary" ? "#fff" : "var(--text-secondary)",
    cursor: "pointer",
    fontSize: "12px",
    fontWeight: "600",
    transition: "all var(--transition-fast)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    gap: "5px",
    boxShadow: variant === "primary" ? "var(--shadow-brand)" : "none",
  }),
};

const NODE_COLORS = {
  start: "#10b981",
  stop: "#ef4444",
  conditional: "#4f46e5",
  apiCall: "#0ea5e9",
  userInteraction: "#f97316",
  setVariable: "#94a3b8",
  textMessage: "#64748b",
  review: "#10b981",
  delay: "#fb923c",
  split: "#84cc16",
  join: "#fb923c",
  error: "#ec4899",
  timeout: "#ec4899",
  triggerProcess: "#e2e8f0",
  wait_for_event: "#d97706",
};

export default function WorkflowPanel({ workflow, progressiveWorkflow, validation, isSaving, onSave, pendingSave, onConfirmSave, onCancelSave }) {
  const [activeTab, setActiveTab] = useState("visual");
  const [copied, setCopied] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  const displayWorkflow = workflow || progressiveWorkflow;
  const isProgressive = !workflow && !!progressiveWorkflow;

  // Switch to visual tab automatically when progressive nodes start arriving
  useEffect(() => {
    if (isProgressive && progressiveWorkflow?.nodes?.length > 0) {
      setActiveTab("visual");
    }
  }, [isProgressive, progressiveWorkflow?.nodes?.length]);

  if (!displayWorkflow) {
    const NODE_PREVIEW = [
      { label:"Start",        color:"#10b981", gradient:"linear-gradient(135deg,#10b981,#14b8a6)" },
      { label:"Collect Info", color:"#f97316", gradient:"linear-gradient(135deg,#f97316,#f59e0b)" },
      { label:"API Check",    color:"#0ea5e9", gradient:"linear-gradient(135deg,#0ea5e9,#14b8a6)" },
      { label:"Decision",     color:"#4f46e5", gradient:"linear-gradient(135deg,#4f46e5,#7c3aed)" },
      { label:"Approve",      color:"#10b981", gradient:"linear-gradient(135deg,#10b981,#14b8a6)" },
      { label:"Reject",       color:"#f43f5e", gradient:"linear-gradient(135deg,#f43f5e,#ec4899)" },
    ];
    return (
      <div style={styles.panel}>
        {/* Panel header with gradient accent */}
        <div style={{
          ...styles.header,
          background:"var(--gradient-brand)",
          border:"none",
        }}>
          <span style={{ ...styles.title, color:"#fff" }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.5">
              <rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/>
              <rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>
            </svg>
            Workflow Preview
          </span>
          <span style={{ fontSize:"10px", color:"rgba(255,255,255,0.6)", fontFamily:"var(--font-mono)", background:"rgba(255,255,255,0.12)", padding:"2px 8px", borderRadius:"20px" }}>
            waiting…
          </span>
        </div>

        {/* Empty state */}
        <div style={{ flex:1, display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center", padding:"28px 24px", position:"relative", overflow:"hidden" }}>
          {/* Soft radial gradient bg */}
          <div style={{ position:"absolute", inset:0, background:"radial-gradient(ellipse at 50% 40%, rgba(79,70,229,0.05) 0%, transparent 70%)", pointerEvents:"none" }} />
          {/* Dot grid */}
          <div style={{ position:"absolute", inset:0, backgroundImage:"radial-gradient(circle, rgba(79,70,229,0.07) 1px, transparent 1px)", backgroundSize:"22px 22px", pointerEvents:"none" }} />

          {/* Floating icon */}
          <div style={{ position:"relative", marginBottom:"24px", animation:"float 4s ease-in-out infinite" }}>
            <div style={{ position:"absolute", inset:"-18px", borderRadius:"50%", border:"1.5px solid rgba(79,70,229,0.12)", animation:"ripple 3s ease-out infinite" }} />
            <div style={{ position:"absolute", inset:"-18px", borderRadius:"50%", border:"1.5px solid rgba(124,58,237,0.08)", animation:"ripple 3s ease-out 1.2s infinite" }} />
            <div style={{
              width:"64px", height:"64px", borderRadius:"20px",
              background:"var(--gradient-brand)",
              display:"flex", alignItems:"center", justifyContent:"center",
              boxShadow:"var(--shadow-brand), 0 8px 24px rgba(79,70,229,0.2)",
            }}>
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>
              </svg>
            </div>
          </div>

          {/* Heading */}
          <div style={{ fontSize:"16px", fontWeight:"800", color:"var(--text-primary)", marginBottom:"6px", letterSpacing:"-0.3px" }}>
            Canvas is ready
          </div>
          <div style={{ fontSize:"12.5px", color:"var(--text-muted)", lineHeight:"1.7", maxWidth:"210px", margin:"0 auto 24px", textAlign:"center" }}>
            Nodes will appear here as you answer the AI's questions.
          </div>

          {/* Node type preview */}
          <div style={{ width:"100%", marginBottom:"20px" }}>
            <p style={{ fontSize:"10px", fontWeight:"600", color:"var(--text-muted)", textTransform:"uppercase", letterSpacing:"0.8px", marginBottom:"10px", textAlign:"center" }}>
              Node types you'll get
            </p>
            <div style={{ display:"flex", flexWrap:"wrap", gap:"6px", justifyContent:"center" }}>
              {NODE_PREVIEW.map(n => (
                <div key={n.label} style={{
                  display:"flex", alignItems:"center", gap:"6px",
                  background:"var(--bg-secondary)", border:"1px solid var(--border-strong)",
                  borderRadius:"var(--radius-sm)", padding:"5px 10px",
                  fontSize:"11.5px", fontWeight:"500", color:"var(--text-secondary)",
                  boxShadow:"var(--shadow-xs)",
                }}>
                  <div style={{ width:"8px", height:"8px", borderRadius:"50%", background:n.gradient, flexShrink:0, boxShadow:`0 1px 4px ${n.color}50` }} />
                  {n.label}
                </div>
              ))}
            </div>
          </div>

          {/* Feature pills */}
          <div style={{ display:"flex", gap:"8px", flexWrap:"wrap", justifyContent:"center" }}>
            {[["⚡","Live preview"],["🔗","Auto-wired edges"],["📐","Zone layout"]].map(([icon,label]) => (
              <div key={label} style={{
                display:"flex", alignItems:"center", gap:"5px",
                fontSize:"11px", fontWeight:"500",
                background:"var(--accent-dim)", border:"1px solid var(--accent-border)",
                color:"var(--indigo)", borderRadius:"20px", padding:"4px 11px",
              }}>
                <span>{icon}</span> {label}
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const { journey, nodes = [] } = displayWorkflow;
  const realNodes = nodes.filter((n) => !n._isPlaceholder && n.type !== "_placeholder");

  const nodeCounts = realNodes.reduce((acc, n) => {
    acc[n.type] = (acc[n.type] || 0) + 1;
    return acc;
  }, {});

  const getExportJson = async () => {
    try {
      return await workflowApi.exportWorkflow(workflow);
    } catch (e) {
      console.error("Export transform failed, falling back to raw format", e);
      return workflow;
    }
  };

  const copyJson = async () => {
    const exported = await getExportJson();
    navigator.clipboard.writeText(JSON.stringify(exported, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const downloadJson = async () => {
    setIsExporting(true);
    try {
      const exported = await getExportJson();
      const blob = new Blob([JSON.stringify(exported, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `workflow_${(journey?.name || "workflow").replace(/\s+/g, "_")}_v1_${new Date()
        .toISOString()
        .replace(/[-:T.]/g, "")
        .slice(0, 14)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setIsExporting(false);
    }
  };

  // During progressive mode only show nodes + visual; json/overview need the final workflow
  const tabs = isProgressive ? ["nodes", "visual"] : ["overview", "nodes", "visual", "json"];

  return (
    <div style={styles.panel}>
      <div style={{
        ...styles.header,
        background: isProgressive ? "linear-gradient(135deg,#7c3aed,#a855f7)" : "var(--gradient-brand)",
        border:"none",
      }}>
        <span style={{ ...styles.title, color:"#fff", fontSize:"13px" }}>
          <span>{isProgressive ? "⚙" : "✦"}</span>
          {isProgressive ? (journey?.name || "Building Workflow…") : (journey?.name || "Workflow")}
        </span>
        <span style={{
          fontSize:"10px", fontWeight:"700",
          background:"rgba(255,255,255,0.18)", border:"1px solid rgba(255,255,255,0.25)",
          color:"#fff", padding:"2px 9px", borderRadius:"20px", letterSpacing:"0.2px",
        }}>
          {isProgressive ? `${realNodes.length} nodes · building` : `${realNodes.length} nodes`}
        </span>
      </div>

      {/* Progressive build status bar */}
      {isProgressive && (
        <div style={{
          padding: "7px 18px",
          background: "linear-gradient(90deg, rgba(79,70,229,0.04) 0%, rgba(99,102,241,0.02) 100%)",
          borderBottom: "1px solid rgba(79,70,229,0.15)",
          fontSize: "11px", fontWeight: "500",
          color: "var(--accent)",
          display: "flex", alignItems: "center", gap: "8px",
        }}>
          <span style={{
            width: "14px", height: "14px",
            border: "2px solid rgba(79,70,229,0.2)",
            borderTop: "2px solid var(--accent)",
            borderRadius: "50%",
            display: "inline-block",
            animation: "spin 0.9s linear infinite",
            flexShrink: 0,
          }} />
          Mapping intents to nodes in real-time
          <span style={{ color: "rgba(79,70,229,0.4)", marginLeft: "auto", fontWeight: "400" }}>
            confirm when ready
          </span>
        </div>
      )}

      {/* Tabs */}
      <div style={{
        display: "flex",
        borderBottom: "1px solid var(--border)",
        padding: "0 14px",
        background: "var(--bg-secondary)",
        gap: "2px",
      }}>
        {tabs.map((tab) => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            style={{
              background: "none",
              border: "none",
              color: activeTab === tab ? "var(--accent-light)" : "var(--text-muted)",
              borderBottom: activeTab === tab ? "2px solid var(--accent)" : "2px solid transparent",
              padding: "9px 12px",
              cursor: "pointer",
              fontSize: "11.5px",
              fontWeight: activeTab === tab ? "600" : "400",
              textTransform: "capitalize",
              transition: "all var(--transition-fast)",
              marginBottom: "-1px",
              letterSpacing: "0.1px",
            }}
            onMouseEnter={e => { if (activeTab !== tab) e.currentTarget.style.color = "var(--text-secondary)"; }}
            onMouseLeave={e => { if (activeTab !== tab) e.currentTarget.style.color = "var(--text-muted)"; }}
          >
            {tab}
          </button>
        ))}
      </div>

      <div style={styles.content}>
        {activeTab === "overview" && (
          <>
            {/* Validation */}
            {validation && (
              <div style={styles.validationBox(validation.is_valid)}>
                <div style={styles.validTitle(validation.is_valid)}>
                  {validation.is_valid ? "✓ Valid Workflow" : "✗ Issues Found"}
                </div>
                {validation.errors?.length > 0 && (
                  <ul style={styles.issueList}>
                    {validation.errors.map((e, i) => <li key={i}>⚠️ {e}</li>)}
                  </ul>
                )}
                {validation.warnings?.length > 0 && (
                  <ul style={{ ...styles.issueList, marginTop: "6px" }}>
                    {validation.warnings.map((w, i) => <li key={i}>💡 {w}</li>)}
                  </ul>
                )}
              </div>
            )}

            {/* Stats */}
            <div style={styles.section}>
              <div style={styles.sectionTitle}>📊 Stats</div>
              <div style={styles.metaGrid}>
                <div style={styles.metaCard}>
                  <div style={styles.metaLabel}>Nodes</div>
                  <div style={styles.metaValue}>{realNodes.length}</div>
                </div>
                <div style={styles.metaCard}>
                  <div style={styles.metaLabel}>Target</div>
                  <div style={{ fontSize: "13px", fontWeight: "600", color: "var(--text-primary)" }}>
                    {journey?.targetType || "Customer"}
                  </div>
                </div>
                <div style={styles.metaCard}>
                  <div style={styles.metaLabel}>APIs</div>
                  <div style={styles.metaValue}>{(journey?.apiCalls || []).length}</div>
                </div>
                <div style={styles.metaCard}>
                  <div style={styles.metaLabel}>Variables</div>
                  <div style={styles.metaValue}>{(journey?.variables || []).length}</div>
                </div>
              </div>
            </div>

            {/* Teams */}
            {journey?.teams?.length > 0 && (
              <div style={styles.section}>
                <div style={styles.sectionTitle}>👥 Teams</div>
                <div style={styles.tagList}>
                  {journey.teams.map((t, i) => (
                    <span key={i} style={styles.tag("245, 158, 11")}>
                      {typeof t === "string" ? t : t.label || t.value}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* API Calls */}
            {journey?.apiCalls?.length > 0 && (
              <div style={styles.section}>
                <div style={styles.sectionTitle}>🔌 API Integrations</div>
                <div style={styles.tagList}>
                  {journey.apiCalls.map((a, i) => (
                    <span key={i} style={styles.tag("245, 158, 11")}>
                      {typeof a === "string" ? a : a.label || a.value}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Variables */}
            {journey?.variables?.length > 0 && (
              <div style={styles.section}>
                <div style={styles.sectionTitle}>📦 Variables</div>
                <div style={styles.tagList}>
                  {journey.variables.map((v, i) => (
                    <span key={i} style={styles.tag("148, 163, 184")}>
                      {typeof v === "string" ? v : v.label || v.value}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        {activeTab === "nodes" && (
          <div style={styles.nodeList}>
            {nodes.map((node, i) => {
              const isPlaceholder = node._isPlaceholder || node.type === "_placeholder";
              const isInferring = !isPlaceholder && node._state === "inferring";
              return (
                <div key={i} style={{
                  ...styles.nodeItem(node.type),
                  opacity: isPlaceholder ? 0.4 : 1,
                  border: isInferring ? "1px dashed rgba(79,70,229,0.3)" : "1px solid var(--border)",
                }}>
                  <div style={{
                    ...styles.nodeDot(NODE_COLORS[node.type] || "#64748b"),
                    background: isPlaceholder ? "#374151" : (NODE_COLORS[node.type] || "#64748b"),
                  }} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{
                      fontWeight: "500", overflow: "hidden",
                      textOverflow: "ellipsis", whiteSpace: "nowrap",
                      fontStyle: isPlaceholder ? "italic" : "normal",
                      color: isPlaceholder ? "var(--text-muted)" : undefined,
                    }}>
                      {node.name || node.type}
                    </div>
                    <div style={{ fontSize: "10px", color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.5px" }}>
                      {isPlaceholder ? "TBD" : node.type}
                      {isInferring && <span style={{ color: "var(--accent)", marginLeft: "4px" }}>· inferring</span>}
                    </div>
                  </div>
                  {!isPlaceholder && node.outputs?.length > 0 && (
                    <span style={{ fontSize: "10px", color: "var(--text-muted)" }}>
                      → {node.outputs.length}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {activeTab === "visual" && (
          <WorkflowVisualizer workflow={displayWorkflow} />
        )}

        {activeTab === "json" && (
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px", gap: "6px" }}>
              <span style={{ fontSize: "10px", color: "var(--text-muted)" }}>
                Production-ready format for website upload
              </span>
              <div style={{ display: "flex", gap: "6px" }}>
                <button
                  onClick={copyJson}
                  style={{ ...styles.btn("secondary"), flex: "none", padding: "5px 12px" }}
                >
                  {copied ? "✓ copied" : "copy"}
                </button>
                <button
                  onClick={downloadJson}
                  disabled={isExporting}
                  style={{ ...styles.btn("secondary"), flex: "none", padding: "5px 12px", opacity: isExporting ? 0.7 : 1 }}
                >
                  {isExporting ? "..." : "⬇ download"}
                </button>
              </div>
            </div>
            <pre style={{
              fontSize: "11px",
              color: "var(--text-secondary)",
              background: "#0d1117",
              border: "1px solid var(--border)",
              borderRadius: "var(--radius-md)",
              padding: "12px",
              overflow: "auto",
              maxHeight: "500px",
              lineHeight: "1.6",
            }}>
              {JSON.stringify(workflow, null, 2)}
            </pre>
          </div>
        )}
      </div>

      {!isProgressive && (
        pendingSave ? (
          /* Human-in-the-loop confirmation — pushing to the production engine. */
          <div style={{ ...styles.footer, flexDirection: "column", gap: "10px", alignItems: "stretch" }}>
            <div style={{ fontSize: "12px", color: "var(--text-secondary)", lineHeight: 1.5 }}>
              <strong style={{ color: "var(--text-primary)" }}>⚠️ Confirm save to backend</strong>
              <br />
              This pushes <strong>{pendingSave.workflowName || "this workflow"}</strong> to the
              production workflow engine.
              {pendingSave.validation?.warnings?.length > 0 && (
                <span style={{ display: "block", marginTop: "4px", color: "#d97706" }}>
                  {pendingSave.validation.warnings.length} non-blocking suggestion(s) — review the
                  Overview tab first if needed.
                </span>
              )}
            </div>
            <div style={{ display: "flex", gap: "8px" }}>
              <button style={styles.btn("secondary")} onClick={onCancelSave} disabled={isSaving}>
                Cancel
              </button>
              <button
                style={{ ...styles.btn("primary"), opacity: isSaving ? 0.7 : 1 }}
                onClick={onConfirmSave}
                disabled={isSaving}
              >
                {isSaving ? "Saving..." : "✓ Confirm & Save"}
              </button>
            </div>
          </div>
        ) : (
          <div style={styles.footer}>
            <button style={styles.btn("secondary")} onClick={copyJson}>
              {copied ? "✓ Copied" : "📋 Copy"}
            </button>
            <button style={{ ...styles.btn("secondary"), opacity: isExporting ? 0.7 : 1 }} onClick={downloadJson} disabled={isExporting}>
              {isExporting ? "Exporting..." : "⬇ Export"}
            </button>
            <button
              style={{ ...styles.btn("primary"), opacity: isSaving ? 0.7 : 1 }}
              onClick={onSave}
              disabled={isSaving}
            >
              {isSaving ? "Saving..." : "💾 Save to Backend"}
            </button>
          </div>
        )
      )}
    </div>
  );
}
