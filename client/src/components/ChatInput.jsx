import React, { useState, useRef, useEffect } from "react";

export default function ChatInput({ onSend, isLoading, disabled }) {
  const [value, setValue] = useState("");
  const [focused, setFocused] = useState(false);
  const textareaRef = useRef(null);

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height = Math.min(textareaRef.current.scrollHeight, 160) + "px";
    }
  }, [value]);

  const handleSend = () => {
    if (!value.trim() || isLoading || disabled) return;
    onSend(value.trim());
    setValue("");
  };

  const handleKey = (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); handleSend(); }
  };

  const canSend = !!value.trim() && !isLoading && !disabled;

  return (
    <div style={{
      padding:"14px 20px 12px",
      background:"var(--bg-secondary)",
      borderTop:"1px solid var(--border-strong)",
      flexShrink:0,
      boxShadow:"0 -2px 12px rgba(79,70,229,0.06)",
    }}>
      {/* Input wrapper with gradient border on focus */}
      <div style={{
        position:"relative",
        borderRadius:"var(--radius-lg)",
        background: focused ? "var(--gradient-brand)" : "var(--border-strong)",
        padding:"1.5px",
        boxShadow: focused ? "var(--shadow-brand)" : "var(--shadow-sm)",
        transition:"all var(--transition-base)",
      }}>
        <div style={{
          display:"flex", gap:"10px", alignItems:"flex-end",
          background:"var(--bg-primary)",
          borderRadius:"calc(var(--radius-lg) - 1.5px)",
          padding:"10px 12px 10px 16px",
        }}>
          <textarea
            ref={textareaRef}
            value={value}
            onChange={e => setValue(e.target.value)}
            onKeyDown={handleKey}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            placeholder={isLoading ? "AI is thinking…" : disabled ? "Starting session…" : "Describe your workflow or answer a question…"}
            disabled={isLoading || disabled}
            rows={1}
            style={{
              flex:1, background:"none", border:"none", outline:"none",
              color:"var(--text-primary)", fontSize:"13.5px", lineHeight:"1.55",
              resize:"none", fontFamily:"var(--font-sans)",
              minHeight:"22px", maxHeight:"160px",
              caretColor:"var(--indigo)",
            }}
          />
          <button
            onClick={handleSend}
            disabled={!canSend}
            style={{
              width:"36px", height:"36px", borderRadius:"50%", border:"none",
              background: canSend ? "var(--gradient-brand)" : "var(--bg-elevated)",
              color: canSend ? "#fff" : "var(--text-muted)",
              cursor: canSend ? "pointer" : "not-allowed",
              display:"flex", alignItems:"center", justifyContent:"center",
              flexShrink:0, fontSize:"16px",
              transition:"all var(--transition-fast)",
              boxShadow: canSend ? "var(--shadow-brand)" : "none",
              transform: canSend ? "scale(1)" : "scale(0.9)",
            }}
            onMouseEnter={e => { if (canSend) e.currentTarget.style.transform="scale(1.08)"; }}
            onMouseLeave={e => { e.currentTarget.style.transform=canSend?"scale(1)":"scale(0.9)"; }}
          >
            {isLoading ? (
              <span style={{
                width:"13px", height:"13px",
                border:"2px solid rgba(79,70,229,0.25)",
                borderTop:"2px solid var(--indigo)",
                borderRadius:"50%", animation:"spin 0.7s linear infinite", display:"inline-block",
              }} />
            ) : "↑"}
          </button>
        </div>
      </div>

      {/* Hints row */}
      <div style={{ display:"flex", justifyContent:"center", gap:"20px", marginTop:"8px" }}>
        {[
          { code:"/generate", label:"build immediately" },
          { code:"save",      label:"push to backend"  },
          { code:"⇧ Enter",  label:"newline"           },
        ].map(hint => (
          <span key={hint.code} style={{ fontSize:"10.5px", color:"var(--text-muted)", display:"flex", alignItems:"center", gap:"4px" }}>
            <code style={{
              fontSize:"10px", background:"var(--bg-elevated)",
              border:"1px solid var(--border-strong)", padding:"1px 5px",
              borderRadius:"4px", color:"var(--indigo)", fontFamily:"var(--font-mono)",
            }}>
              {hint.code}
            </code>
            {hint.label}
          </span>
        ))}
      </div>
    </div>
  );
}
