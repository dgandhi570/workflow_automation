import React from "react";

const PHASES = [
  { key:"gathering",  label:"Gathering",  gradient:"linear-gradient(135deg,#4f46e5,#7c3aed)", color:"#4f46e5" },
  { key:"confirming", label:"Confirming", gradient:"linear-gradient(135deg,#f59e0b,#f97316)", color:"#d97706" },
  { key:"generated",  label:"Generated",  gradient:"linear-gradient(135deg,#10b981,#14b8a6)", color:"#059669" },
  { key:"complete",   label:"Saved",      gradient:"linear-gradient(135deg,#10b981,#14b8a6)", color:"#059669" },
];

export default function PhaseIndicator({ phase }) {
  if (!phase || phase === "idle") return null;
  const currentIndex = PHASES.findIndex(p => p.key === phase);

  return (
    <div style={{ display:"flex", alignItems:"center" }}>
      {PHASES.map((p, i) => {
        const isActive = p.key === phase;
        const isDone   = i < currentIndex;
        const isFuture = i > currentIndex;

        return (
          <React.Fragment key={p.key}>
            <div style={{
              display:"flex", alignItems:"center", gap:"6px",
              opacity: isFuture ? 0.45 : 1,
              transition:"all var(--transition-base)",
            }}>
              {/* Circle */}
              <div style={{
                width:"22px", height:"22px", borderRadius:"50%",
                display:"flex", alignItems:"center", justifyContent:"center",
                fontSize:"10px", fontWeight:"700", flexShrink:0,
                background: isDone
                  ? "linear-gradient(135deg,#10b981,#14b8a6)"
                  : isActive
                  ? p.gradient
                  : "var(--bg-elevated)",
                border: isFuture ? "1.5px solid var(--border-strong)" : "none",
                color: (isDone || isActive) ? "#fff" : "var(--text-muted)",
                boxShadow: isActive ? `0 2px 10px ${p.color}40` : isDone ? "0 2px 6px rgba(16,185,129,0.3)" : "none",
                transition:"all var(--transition-base)",
              }}>
                {isDone ? "✓" : i + 1}
              </div>
              {/* Label */}
              <span style={{
                fontSize:"11px",
                fontWeight: isActive ? "600" : "400",
                color: isDone ? "var(--success)" : isActive ? p.color : "var(--text-muted)",
                whiteSpace:"nowrap",
              }}>
                {p.label}
              </span>
            </div>

            {/* Connector */}
            {i < PHASES.length - 1 && (
              <div style={{
                width:"20px", height:"2px", margin:"0 6px",
                borderRadius:"2px", flexShrink:0,
                background: isDone
                  ? "linear-gradient(90deg, #10b981, rgba(16,185,129,0.4))"
                  : "var(--border-strong)",
                transition:"background var(--transition-slow)",
              }} />
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
}
