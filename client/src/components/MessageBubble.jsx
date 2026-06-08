import React, { useState } from "react";
import ReactMarkdown from "react-markdown";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import { oneLight } from "react-syntax-highlighter/dist/esm/styles/prism";

function CodeBlock({ language, value }) {
  const [copied, setCopied] = useState(false);
  const copy = () => { navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 2000); };
  return (
    <div style={{ margin:"10px 0", borderRadius:"var(--radius-md)", overflow:"hidden", border:"1px solid var(--border-strong)", boxShadow:"var(--shadow-sm)" }}>
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", padding:"6px 12px", background:"var(--bg-elevated)", borderBottom:"1px solid var(--border)" }}>
        <span style={{ fontSize:"11px", color:"var(--text-muted)", fontFamily:"var(--font-mono)", textTransform:"uppercase", letterSpacing:"0.5px" }}>{language || "code"}</span>
        <button onClick={copy} style={{
          background: copied ? "rgba(5,150,105,0.1)" : "white",
          border:`1px solid ${copied ? "rgba(5,150,105,0.3)" : "var(--border-strong)"}`,
          color: copied ? "var(--success)" : "var(--text-secondary)",
          borderRadius:"var(--radius-xs)", padding:"2px 10px",
          cursor:"pointer", fontSize:"11px", transition:"all var(--transition-fast)",
        }}>
          {copied ? "✓ copied" : "copy"}
        </button>
      </div>
      <SyntaxHighlighter language={language||"text"} style={oneLight}
        customStyle={{ margin:0, fontSize:"12.5px", maxHeight:"400px", background:"#f8fafc" }}
        showLineNumbers={language==="json"} wrapLines>
        {value}
      </SyntaxHighlighter>
    </div>
  );
}

function formatTime(date) {
  return new Date(date).toLocaleTimeString([], { hour:"2-digit", minute:"2-digit" });
}

export default function MessageBubble({ message }) {
  const { role, content, timestamp, isError, hasWorkflow } = message;

  if (role === "system_error") return (
    <div style={{
      padding:"10px 14px", background:"var(--error-dim)",
      border:"1px solid rgba(220,38,38,0.2)", borderRadius:"var(--radius-sm)",
      color:"var(--error)", fontSize:"13px", marginBottom:"14px",
    }}>⚠️ {content}</div>
  );

  if (role === "system") return null;

  const isUser = role === "user";

  return (
    <div style={{
      display:"flex", flexDirection:isUser ? "row-reverse" : "row",
      alignItems:"flex-start", gap:"10px", marginBottom:"20px",
      animation:"fadeSlideIn 0.25s ease",
    }}>
      {/* Avatar */}
      <div style={{
        width:"34px", height:"34px", borderRadius:"50%",
        display:"flex", alignItems:"center", justifyContent:"center",
        fontSize:"11px", fontWeight:"700", flexShrink:0, marginTop:"2px",
        background: isUser ? "var(--gradient-brand)" : "linear-gradient(135deg,#e0e7ff,#c7d2fe)",
        color: isUser ? "#fff" : "var(--indigo)",
        boxShadow: isUser ? "var(--shadow-brand)" : "var(--shadow-sm)",
        border: isUser ? "none" : "1.5px solid rgba(79,70,229,0.15)",
      }}>
        {isUser ? "U" : "AI"}
      </div>

      <div style={{ maxWidth:"80%" }}>
        {/* Sender label */}
        <div style={{
          fontSize:"10.5px", fontWeight:"600", marginBottom:"4px",
          color: isUser ? "var(--indigo)" : "var(--text-muted)",
          textAlign: isUser ? "right" : "left",
          letterSpacing:"0.3px",
        }}>
          {isUser ? "You" : "Workflow AI"}
        </div>

        {/* Bubble */}
        <div style={{
          padding:"13px 16px",
          borderRadius: isUser ? "16px 4px 16px 16px" : "4px 16px 16px 16px",
          background: isError
            ? "var(--error-dim)"
            : isUser
            ? "var(--gradient-brand)"
            : "var(--bg-secondary)",
          border: isError
            ? "1px solid rgba(220,38,38,0.2)"
            : isUser
            ? "none"
            : "1px solid var(--border-strong)",
          boxShadow: isUser
            ? "var(--shadow-brand)"
            : "var(--shadow-card)",
          color: isUser ? "#fff" : "var(--text-primary)",
          lineHeight:"1.65", wordBreak:"break-word",
          position:"relative",
        }}>
          {/* AI bubble left accent bar */}
          {!isUser && !isError && (
            <div style={{
              position:"absolute", left:0, top:"12px", bottom:"12px",
              width:"3px", borderRadius:"0 3px 3px 0",
              background:"var(--gradient-brand)", opacity:0.6,
            }} />
          )}

          <ReactMarkdown components={{
            code({ node, inline, className, children, ...props }) {
              const match = /language-(\w+)/.exec(className||"");
              if (!inline && match) return <CodeBlock language={match[1]} value={String(children).replace(/\n$/,"")} />;
              return (
                <code style={{
                  fontFamily:"var(--font-mono)", fontSize:"12px",
                  background: isUser ? "rgba(255,255,255,0.2)" : "rgba(79,70,229,0.08)",
                  color: isUser ? "#fff" : "var(--indigo)",
                  padding:"1px 5px", borderRadius:"4px",
                }} {...props}>{children}</code>
              );
            },
            p: ({children}) => <p style={{marginBottom:"8px"}}>{children}</p>,
            ul: ({children}) => <ul style={{paddingLeft:"18px",marginBottom:"8px"}}>{children}</ul>,
            ol: ({children}) => <ol style={{paddingLeft:"18px",marginBottom:"8px"}}>{children}</ol>,
            li: ({children}) => <li style={{marginBottom:"3px"}}>{children}</li>,
            strong: ({children}) => <strong style={{fontWeight:600,color:isUser?"#fff":"var(--text-primary)"}}>{children}</strong>,
            h2: ({children}) => <h2 style={{fontSize:"15px",fontWeight:700,marginBottom:"6px",marginTop:"10px",color:isUser?"#fff":"var(--indigo)"}}>{children}</h2>,
            h3: ({children}) => <h3 style={{fontSize:"13px",fontWeight:600,marginBottom:"5px",marginTop:"8px"}}>{children}</h3>,
            blockquote: ({children}) => (
              <blockquote style={{
                borderLeft:"3px solid var(--amber)", paddingLeft:"12px",
                margin:"8px 0", color:isUser?"rgba(255,255,255,0.8)":"var(--text-secondary)", fontStyle:"italic",
              }}>{children}</blockquote>
            ),
          }}>
            {content}
          </ReactMarkdown>
          {hasWorkflow && (
            <div style={{
              display:"inline-flex", alignItems:"center", gap:"5px",
              background:"rgba(5,150,105,0.12)", border:"1px solid rgba(5,150,105,0.25)",
              color:"var(--success)", borderRadius:"20px",
              padding:"3px 10px", fontSize:"11px", fontWeight:"600", marginTop:"10px",
            }}>
              ✓ Workflow JSON generated
            </div>
          )}
        </div>

        {timestamp && (
          <div style={{ fontSize:"10px", color:"var(--text-muted)", marginTop:"4px", textAlign:isUser?"right":"left" }}>
            {formatTime(timestamp)}
          </div>
        )}
      </div>
    </div>
  );
}
