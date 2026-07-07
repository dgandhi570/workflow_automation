import React, { useEffect, useRef } from "react";
import { useChat } from "./hooks/useChat";
import MessageBubble from "./components/MessageBubble";
import ChatInput from "./components/ChatInput";
import WorkflowPanel from "./components/WorkflowPanel";
import PhaseIndicator from "./components/PhaseIndicator";
import StarterPrompts from "./components/StarterPrompts";
import ContextPanel from "./components/ContextPanel";
import SessionHistory from "./components/SessionHistory";

export default function App() {
  const {
    sessionId, messages, isLoading, phase,
    currentWorkflow, progressiveWorkflow, sseConnected,
    validation, isSaving, pendingSave, context,
    initialize, sendMessage, saveWorkflow, confirmSave, cancelSave, reset, resumeSession,
  } = useChat();

  const messagesEndRef = useRef(null);
  const didInitRef = useRef(false);

  // Guard against React 18 StrictMode double-invoking effects in development.
  // reset() calls initialize() directly so it bypasses this guard correctly.
  useEffect(() => {
    if (didInitRef.current) return;
    didInitRef.current = true;
    initialize();
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isLoading]);

  return (
    <div style={{ display:"flex", height:"100vh", overflow:"hidden", flexDirection:"column" }}>

      {/* ── Gradient Header ── */}
      <header style={{
        height: "58px",
        background: "var(--gradient-brand)",
        display: "flex", alignItems: "center", justifyContent: "space-between",
        padding: "0 20px",
        flexShrink: 0,
        zIndex: 20,
        boxShadow: "0 2px 16px rgba(79,70,229,0.3)",
        position: "relative",
        overflow: "hidden",
      }}>
        {/* Decorative mesh overlay */}
        <div style={{
          position:"absolute", inset:0, pointerEvents:"none",
          backgroundImage:`radial-gradient(circle at 20% 50%, rgba(255,255,255,0.08) 0%, transparent 50%),
                           radial-gradient(circle at 80% 50%, rgba(255,255,255,0.06) 0%, transparent 50%)`,
        }}/>

        {/* Logo */}
        <div style={{ display:"flex", alignItems:"center", gap:"12px", position:"relative" }}>
          <div style={{
            width:"34px", height:"34px", borderRadius:"10px",
            background:"rgba(255,255,255,0.2)",
            border:"1.5px solid rgba(255,255,255,0.3)",
            backdropFilter:"blur(8px)",
            display:"flex", alignItems:"center", justifyContent:"center",
            fontSize:"12px", fontWeight:"800", color:"#fff",
            boxShadow:"0 2px 8px rgba(0,0,0,0.15)",
            letterSpacing:"-0.5px",
          }}>
            WF
          </div>
          <div>
            <div style={{ fontSize:"15px", fontWeight:"700", color:"#fff", letterSpacing:"-0.3px", textShadow:"0 1px 2px rgba(0,0,0,0.1)" }}>
              Workflow AI Builder
            </div>
            <div style={{ fontSize:"10px", color:"rgba(255,255,255,0.65)", marginTop:"1px", letterSpacing:"0.2px" }}>
              Powered by Groq · Yabx Platform
            </div>
          </div>
        </div>

        {/* Right controls */}
        <div style={{ display:"flex", alignItems:"center", gap:"10px", position:"relative" }}>
          {sseConnected && !currentWorkflow && (
            <div style={{
              display:"flex", alignItems:"center", gap:"6px",
              fontSize:"11px", fontWeight:"600", color:"#fff",
              background:"rgba(255,255,255,0.15)", border:"1px solid rgba(255,255,255,0.25)",
              padding:"4px 12px", borderRadius:"20px",
              backdropFilter:"blur(8px)",
              animation:"fadeIn 0.3s ease",
            }}>
              <span style={{ width:"7px", height:"7px", borderRadius:"50%", background:"#a5f3fc", display:"block", animation:"pulse 1.5s ease-in-out infinite" }} />
              Live canvas
            </div>
          )}
          {currentWorkflow && (
            <div style={{
              display:"flex", alignItems:"center", gap:"6px",
              fontSize:"11px", fontWeight:"600", color:"#fff",
              background:"rgba(16,185,129,0.3)", border:"1px solid rgba(255,255,255,0.25)",
              padding:"4px 12px", borderRadius:"20px",
            }}>
              ✓ Workflow ready
            </div>
          )}
          <SessionHistory onResume={resumeSession} currentSessionId={sessionId} />
          <button
            onClick={reset}
            style={{
              background:"rgba(255,255,255,0.15)", border:"1px solid rgba(255,255,255,0.25)",
              color:"#fff", padding:"6px 14px", borderRadius:"var(--radius-sm)",
              cursor:"pointer", fontSize:"12px", fontFamily:"var(--font-sans)", fontWeight:"500",
              backdropFilter:"blur(8px)", transition:"all var(--transition-fast)",
              display:"flex", alignItems:"center", gap:"6px",
            }}
            onMouseEnter={e => { e.currentTarget.style.background="rgba(255,255,255,0.25)"; }}
            onMouseLeave={e => { e.currentTarget.style.background="rgba(255,255,255,0.15)"; }}
          >
            <span style={{ fontSize:"13px" }}>↺</span> New Session
          </button>
        </div>
      </header>

      {/* ── Main ── */}
      <div style={{ display:"flex", flex:1, overflow:"hidden", background:"var(--bg-base)" }}>

        {/* ── Chat ── */}
        <div style={{ flex:1, display:"flex", flexDirection:"column", overflow:"hidden" }}>

          {/* Phase bar */}
          {phase !== "idle" && (
            <div style={{
              background:"var(--bg-secondary)",
              borderBottom:"1px solid var(--border-strong)",
              padding:"0 20px", display:"flex", alignItems:"center",
              height:"46px", gap:"12px", flexShrink:0,
              boxShadow:"var(--shadow-xs)",
            }}>
              <PhaseIndicator phase={phase} />
              {sessionId && (
                <span style={{
                  marginLeft:"auto", fontSize:"10px", color:"var(--text-muted)",
                  fontFamily:"var(--font-mono)", background:"var(--bg-elevated)",
                  padding:"2px 8px", borderRadius:"var(--radius-xs)",
                  border:"1px solid var(--border)",
                }}>
                  {sessionId.slice(0, 8)}
                </span>
              )}
            </div>
          )}

          <ContextPanel context={context} phase={phase} />

          {/* Messages */}
          <div style={{
            flex:1, overflow:"auto", padding:"24px 28px",
            display:"flex", flexDirection:"column",
            background:`url("data:image/svg+xml,%3Csvg width='60' height='60' viewBox='0 0 60 60' xmlns='http://www.w3.org/2000/svg'%3E%3Cg fill='none' fill-rule='evenodd'%3E%3Cg fill='%234f46e5' fill-opacity='0.02'%3E%3Cpath d='M36 34v-4h-2v4h-4v2h4v4h2v-4h4v-2h-4zm0-30V0h-2v4h-4v2h4v4h2V6h4V4h-4zM6 34v-4H4v4H0v2h4v4h2v-4h4v-2H6zM6 4V0H4v4H0v2h4v4h2V6h4V4H6z'/%3E%3C/g%3E%3C/g%3E%3C/svg%3E")`,
          }}>
            {messages.map(msg => {
              if (msg.type === "starters") return <StarterPrompts key={msg.id} prompts={msg.starters} onSelect={sendMessage} />;
              return <MessageBubble key={msg.id} message={msg} />;
            })}

            {/* Typing indicator */}
            {isLoading && (
              <div style={{ display:"flex", alignItems:"center", gap:"10px", padding:"4px 0", animation:"fadeSlideIn 0.2s ease" }}>
                <div style={{
                  width:"36px", height:"36px", borderRadius:"50%",
                  background:"var(--gradient-brand)",
                  display:"flex", alignItems:"center", justifyContent:"center",
                  fontSize:"11px", fontWeight:"700", color:"#fff", flexShrink:0,
                  boxShadow:"var(--shadow-brand)",
                }}>
                  AI
                </div>
                <div style={{
                  display:"flex", gap:"5px", alignItems:"center",
                  background:"var(--bg-secondary)",
                  border:"1px solid var(--border-strong)",
                  borderRadius:"20px", padding:"10px 18px",
                  boxShadow:"var(--shadow-card)",
                }}>
                  {[0,1,2].map(i => (
                    <div key={i} style={{
                      width:"7px", height:"7px", borderRadius:"50%",
                      background:`hsl(${245 + i*20},80%,60%)`,
                      animation:"bounce 1.2s infinite ease-in-out",
                      animationDelay:`${i * 0.18}s`,
                    }} />
                  ))}
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          <ChatInput onSend={sendMessage} isLoading={isLoading} disabled={!sessionId} />
        </div>

        {/* ── Workflow Panel ── */}
        <WorkflowPanel
          workflow={currentWorkflow}
          progressiveWorkflow={progressiveWorkflow}
          validation={validation}
          isSaving={isSaving}
          onSave={saveWorkflow}
          pendingSave={pendingSave}
          onConfirmSave={confirmSave}
          onCancelSave={cancelSave}
        />
      </div>
    </div>
  );
}
