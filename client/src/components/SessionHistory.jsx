import React, { useState, useEffect, useCallback } from "react";
import { sessionApi } from "../services/api";

const PHASE_BADGE = {
  gathering:  { label:"Gathering",  bg:"rgba(79,70,229,0.1)",  color:"#4f46e5",  border:"rgba(79,70,229,0.25)"  },
  confirming: { label:"Confirming", bg:"rgba(217,119,6,0.1)",  color:"#d97706",  border:"rgba(217,119,6,0.25)"  },
  generated:  { label:"Generated",  bg:"rgba(5,150,105,0.1)",  color:"#059669",  border:"rgba(5,150,105,0.25)"  },
  complete:   { label:"Saved",      bg:"rgba(5,150,105,0.1)",  color:"#059669",  border:"rgba(5,150,105,0.25)"  },
};

function timeAgo(date) {
  const diff = Date.now() - new Date(date).getTime();
  const m = Math.floor(diff / 60000);
  const h = Math.floor(diff / 3600000);
  const d = Math.floor(diff / 86400000);
  if (d > 0)  return `${d}d ago`;
  if (h > 0)  return `${h}h ago`;
  if (m > 0)  return `${m}m ago`;
  return "just now";
}

export default function SessionHistory({ onResume, currentSessionId }) {
  const [open,     setOpen]     = useState(false);
  const [sessions, setSessions] = useState([]);
  const [loading,  setLoading]  = useState(false);

  const fetchSessions = useCallback(async () => {
    setLoading(true);
    try {
      const data = await sessionApi.list();
      setSessions(data.sessions || []);
    } catch (_) {
      setSessions([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) fetchSessions();
  }, [open, fetchSessions]);

  const handleResume = (sessionId) => {
    setOpen(false);
    onResume(sessionId);
  };

  return (
    <>
      {/* Trigger button */}
      <button
        onClick={() => setOpen(true)}
        style={{
          background:"rgba(255,255,255,0.15)", border:"1px solid rgba(255,255,255,0.25)",
          color:"#fff", padding:"6px 14px", borderRadius:"var(--radius-sm)",
          cursor:"pointer", fontSize:"12px", fontFamily:"var(--font-sans)", fontWeight:"500",
          display:"flex", alignItems:"center", gap:"6px",
          transition:"all var(--transition-fast)",
        }}
        onMouseEnter={e => e.currentTarget.style.background="rgba(255,255,255,0.25)"}
        onMouseLeave={e => e.currentTarget.style.background="rgba(255,255,255,0.15)"}
      >
        <span>🕐</span> Sessions
      </button>

      {/* Backdrop */}
      {open && (
        <div
          onClick={() => setOpen(false)}
          style={{
            position:"fixed", inset:0, background:"rgba(0,0,0,0.35)",
            zIndex:100, backdropFilter:"blur(2px)",
          }}
        />
      )}

      {/* Drawer */}
      {open && (
        <div style={{
          position:"fixed", top:0, right:0, bottom:0, width:"400px",
          background:"var(--bg-secondary)",
          borderLeft:"1px solid var(--border-strong)",
          zIndex:101, display:"flex", flexDirection:"column",
          boxShadow:"-4px 0 24px rgba(0,0,0,0.12)",
          animation:"fadeSlideIn 0.2s ease",
        }}>
          {/* Header */}
          <div style={{
            padding:"18px 20px", borderBottom:"1px solid var(--border-strong)",
            display:"flex", alignItems:"center", justifyContent:"space-between",
            background:"var(--gradient-brand)",
          }}>
            <div>
              <div style={{ fontSize:"15px", fontWeight:"700", color:"#fff" }}>Recent Sessions</div>
              <div style={{ fontSize:"11px", color:"rgba(255,255,255,0.65)", marginTop:"2px" }}>
                {sessions.length} session{sessions.length !== 1 ? "s" : ""} · persisted for 7 days
              </div>
            </div>
            <button
              onClick={() => setOpen(false)}
              style={{
                background:"rgba(255,255,255,0.15)", border:"1px solid rgba(255,255,255,0.25)",
                color:"#fff", width:"30px", height:"30px", borderRadius:"50%",
                cursor:"pointer", fontSize:"16px", display:"flex",
                alignItems:"center", justifyContent:"center",
              }}
            >
              ×
            </button>
          </div>

          {/* List */}
          <div style={{ flex:1, overflow:"auto", padding:"12px" }}>
            {loading ? (
              <div style={{ textAlign:"center", padding:"40px", color:"var(--text-muted)", fontSize:"13px" }}>
                Loading…
              </div>
            ) : sessions.length === 0 ? (
              <div style={{ textAlign:"center", padding:"40px", color:"var(--text-muted)", fontSize:"13px" }}>
                No sessions yet
              </div>
            ) : sessions.map(s => {
              const badge  = PHASE_BADGE[s.phase] || PHASE_BADGE.gathering;
              const isActive = s.sessionId === currentSessionId;
              return (
                <div
                  key={s.sessionId}
                  style={{
                    background: isActive ? "rgba(79,70,229,0.05)" : "var(--bg-card)",
                    border:`1px solid ${isActive ? "var(--accent-border)" : "var(--border-strong)"}`,
                    borderRadius:"var(--radius-md)",
                    padding:"14px 16px",
                    marginBottom:"8px",
                    boxShadow:"var(--shadow-xs)",
                    cursor:"default",
                  }}
                >
                  {/* Top row */}
                  <div style={{ display:"flex", alignItems:"flex-start", justifyContent:"space-between", gap:"8px", marginBottom:"8px" }}>
                    <div style={{ flex:1, minWidth:0 }}>
                      <div style={{
                        fontSize:"13px", fontWeight:"600",
                        color:"var(--text-primary)",
                        overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap",
                      }}>
                        {s.workflowName || "Untitled Session"}
                      </div>
                      <div style={{ fontSize:"11px", color:"var(--text-muted)", marginTop:"2px" }}>
                        {s.messageCount} messages · {timeAgo(s.updatedAt)}
                      </div>
                    </div>
                    <span style={{
                      fontSize:"10px", fontWeight:"600", padding:"2px 8px",
                      borderRadius:"20px", whiteSpace:"nowrap",
                      background:badge.bg, color:badge.color, border:`1px solid ${badge.border}`,
                    }}>
                      {badge.label}
                    </span>
                  </div>

                  {/* Context tags */}
                  {s.context && Object.keys(s.context).length > 0 && (
                    <div style={{ display:"flex", flexWrap:"wrap", gap:"4px", marginBottom:"10px" }}>
                      {[
                        s.context.target_customer_type,
                        s.context.loan_product,
                        s.context.workflow_name,
                      ].filter(Boolean).slice(0, 3).map((tag, i) => (
                        <span key={i} style={{
                          fontSize:"10px", padding:"1px 7px", borderRadius:"20px",
                          background:"var(--bg-elevated)", border:"1px solid var(--border)",
                          color:"var(--text-secondary)",
                        }}>
                          {String(tag).slice(0, 24)}
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Actions */}
                  <div style={{ display:"flex", gap:"6px" }}>
                    {isActive ? (
                      <span style={{
                        fontSize:"11px", color:"var(--accent)", fontWeight:"500",
                        display:"flex", alignItems:"center", gap:"4px",
                      }}>
                        ● Active session
                      </span>
                    ) : (
                      <button
                        onClick={() => handleResume(s.sessionId)}
                        style={{
                          background:"var(--gradient-brand)", border:"none",
                          color:"#fff", padding:"5px 14px", borderRadius:"var(--radius-sm)",
                          cursor:"pointer", fontSize:"11.5px", fontWeight:"600",
                          boxShadow:"var(--shadow-brand)",
                          transition:"all var(--transition-fast)",
                        }}
                        onMouseEnter={e => e.currentTarget.style.opacity="0.88"}
                        onMouseLeave={e => e.currentTarget.style.opacity="1"}
                      >
                        Resume →
                      </button>
                    )}
                    <button
                      onClick={() => {
                        navigator.clipboard.writeText(s.sessionId);
                      }}
                      title="Copy session ID"
                      style={{
                        background:"var(--bg-elevated)", border:"1px solid var(--border-strong)",
                        color:"var(--text-muted)", padding:"5px 10px",
                        borderRadius:"var(--radius-sm)", cursor:"pointer", fontSize:"11px",
                      }}
                    >
                      ID
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
}
