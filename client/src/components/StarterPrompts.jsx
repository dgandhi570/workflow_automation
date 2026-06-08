import React from "react";

const CARDS = [
  { icon:"⚡", gradient:"linear-gradient(135deg,#4f46e5,#7c3aed)", light:"rgba(79,70,229,0.06)", border:"rgba(79,70,229,0.18)", hover:"rgba(79,70,229,0.09)", color:"#4f46e5" },
  { icon:"🔐", gradient:"linear-gradient(135deg,#0ea5e9,#14b8a6)", light:"rgba(14,165,233,0.06)", border:"rgba(14,165,233,0.18)", hover:"rgba(14,165,233,0.09)", color:"#0ea5e9" },
  { icon:"🏦", gradient:"linear-gradient(135deg,#10b981,#14b8a6)", light:"rgba(16,185,129,0.06)", border:"rgba(16,185,129,0.18)", hover:"rgba(16,185,129,0.09)", color:"#059669" },
  { icon:"💳", gradient:"linear-gradient(135deg,#f59e0b,#f97316)", light:"rgba(245,158,11,0.06)", border:"rgba(245,158,11,0.18)", hover:"rgba(245,158,11,0.09)", color:"#d97706" },
];

export default function StarterPrompts({ prompts, onSelect }) {
  return (
    <div style={{ padding:"4px 0 20px 0" }}>
      <p style={{ fontSize:"11px", fontWeight:"600", color:"var(--text-muted)", textTransform:"uppercase", letterSpacing:"0.8px", marginBottom:"10px", paddingLeft:"42px" }}>
        Quick starts
      </p>
      <div style={{ display:"flex", flexWrap:"wrap", gap:"8px", paddingLeft:"42px" }}>
        {prompts.map((p, i) => {
          const c = CARDS[i % CARDS.length];
          return (
            <button
              key={i}
              onClick={() => onSelect(p)}
              style={{
                background: c.light,
                border:`1px solid ${c.border}`,
                borderRadius:"var(--radius-md)",
                padding:"9px 14px",
                color:"var(--text-primary)",
                cursor:"pointer", fontSize:"12.5px",
                transition:"all var(--transition-fast)",
                fontFamily:"var(--font-sans)",
                display:"flex", alignItems:"center", gap:"8px",
                fontWeight:"500",
                boxShadow:"var(--shadow-xs)",
                maxWidth:"260px",
                textAlign:"left",
              }}
              onMouseEnter={e => {
                e.currentTarget.style.background = c.hover;
                e.currentTarget.style.borderColor = c.color;
                e.currentTarget.style.boxShadow = `0 4px 14px ${c.color}20`;
                e.currentTarget.style.transform = "translateY(-2px)";
              }}
              onMouseLeave={e => {
                e.currentTarget.style.background = c.light;
                e.currentTarget.style.borderColor = c.border;
                e.currentTarget.style.boxShadow = "var(--shadow-xs)";
                e.currentTarget.style.transform = "translateY(0)";
              }}
            >
              {/* Colored icon badge */}
              <div style={{
                width:"28px", height:"28px", borderRadius:"var(--radius-sm)", flexShrink:0,
                background: c.gradient,
                display:"flex", alignItems:"center", justifyContent:"center",
                fontSize:"14px",
                boxShadow:`0 2px 6px ${c.color}30`,
              }}>
                {c.icon}
              </div>
              {p}
            </button>
          );
        })}
      </div>
    </div>
  );
}
