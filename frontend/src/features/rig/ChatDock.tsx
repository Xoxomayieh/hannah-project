import React, { useState, useRef, useEffect } from "react";
import { MessageSquare, X, Send, AlertCircle, Compass, RefreshCw, HelpCircle, FileText } from "lucide-react";
import { useAppStore } from "@/lib/store";
import { sendChat, type Citation, type TripParams } from "./chatService";
import { ConfirmTripCard } from "./ConfirmTripCard";
import ReactMarkdown from "react-markdown";

interface Message {
  id: string;
  sender: "user" | "bot";
  text: string;
  isStreaming?: boolean;
  citations?: Citation[];
  pendingConfirm?: TripParams;
}

const newId = () => crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;

export default function ChatDock() {
  const { plan, showPlan, openLogs, downloadLogs, rigOpen: isOpen, setRigOpen: setIsOpen } = useAppStore();
  const [message, setMessage] = useState("");
  const [messages, setMessages] = useState<Message[]>([
    {
      id: "welcome",
      sender: "bot",
      text: "Rig here, dispatcher on duty. Tell me where you're headed and I'll plan the haul, or ask me about the hours-of-service rules."
    }
  ]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  
  // One conversation per tab
  const [threadId] = useState(() => {
    const saved = sessionStorage.getItem("rig_thread_id");
    if (saved) return saved;
    const id = newId();
    sessionStorage.setItem("rig_thread_id", id);
    return id;
  });

  const chatEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (isOpen) inputRef.current?.focus();
  }, [isOpen]);

  const close = () => {
    setIsOpen(false);
    requestAnimationFrame(() => toggleRef.current?.focus());
  };

  // Scroll to bottom when message arrives
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isOpen]);

  const addMessage = (sender: "user" | "bot", text: string, extra?: Partial<Message>) => {
    const id = newId();
    setMessages(prev => [...prev, { id, sender, text, ...extra }]);
    return id;
  };

  const handleSend = async (textToSend: string, isConfirm: boolean = false) => {
    if (!textToSend.trim() && !isConfirm) return;

    setError(null);
    setLoading(true);

    if (!isConfirm) {
      addMessage("user", textToSend);
      setMessage("");
    } else {
      // Add visual confirmation note in chat and remove the pending confirm card from state
      setMessages(prev => prev.filter(m => !m.pendingConfirm));
      addMessage("user", "Plan it.");
    }

    // Set up assistant message skeleton (loading indicator).
    const assistantMsgId = addMessage("bot", "", { isStreaming: true });

    try {
      const resp = await sendChat({
        message: isConfirm ? "" : textToSend,
        thread_id: threadId,
        confirm: isConfirm,
        trip_id: plan?.trip_id ?? undefined,
      });

      // Apply UI actions from the tools the agent ran.
      for (const action of resp.ui_actions) {
        showPlan(action.payload.plan);
        if (action.type === "SHOW_LOG_SHEET") openLogs(action.payload.day - 1);
        if (action.type === "DOWNLOAD_LOGS") downloadLogs();
      }

      const replyText =
        resp.reply ||
        (resp.needs_confirmation
          ? "Check these details and I'll plan it:"
          : resp.ui_actions.length > 0
            ? "Done. It's on your screen, driver."
            : "I came up empty on that one. Try asking another way.");

      setMessages(prev => {
        let next = prev.map(m =>
          m.id === assistantMsgId
            ? {
                ...m,
                isStreaming: false,
                text: replyText,
                citations: resp.citations.length ? resp.citations : m.citations,
              }
            : m
        );
        // Append the confirmation card if the agent is asking to confirm a trip.
        if (resp.needs_confirmation) {
          next = [
            ...next,
            {
              id: newId(),
              sender: "bot" as const,
              text: "",
              pendingConfirm: resp.needs_confirmation,
            },
          ];
        }
        return next;
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Connection failed.");
      setMessages(prev => prev.filter(m => m.id !== assistantMsgId));
    } finally {
      setLoading(false);
      setMessages(prev => prev.map(m => m.id === assistantMsgId ? { ...m, isStreaming: false } : m));
    }
  };

  const handleStarterChip = (query: string) => {
    handleSend(query);
  };

  return (
    <div className="fixed bottom-6 right-6 z-50 flex flex-col items-end">
      {/* Floating Toggle Bubble */}
      {!isOpen && (
        <button
          ref={toggleRef}
          type="button"
          aria-label="Open Rig, the AI copilot"
          onClick={() => setIsOpen(true)}
          className="relative flex h-14 w-14 items-center justify-center rounded-full bg-green text-black transition-all shadow-glow hover:scale-105 active:scale-95 group"
        >
          <span className="gps-fix absolute -inset-0.5 rounded-full border border-green/30" />
          <MessageSquare size={22} className="transition-transform group-hover:rotate-6" />
        </button>
      )}

      {/* Chat window sheet */}
      {isOpen && (
        <div
          role="dialog"
          aria-label="Rig, AI copilot"
          onKeyDown={(e) => e.key === "Escape" && close()}
          className="panel chat-dock-panel flex h-[550px] max-h-[calc(100svh-3rem)] w-[380px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden border border-hairline bg-[#050505] shadow-[0_0_25px_rgba(34,197,94,0.15)] animate-in fade-in slide-in-from-bottom-5 duration-300">
          {/* Header */}
          <div className="relative border-b border-hairline bg-panel px-4 py-3 flex items-center justify-between">
            <div className="absolute inset-x-0 bottom-0 h-0.5 bg-gradient-to-r from-transparent via-green/30 to-transparent animate-scanline" />
            <div className="flex items-center gap-3">
              <div className="relative flex-shrink-0 w-9 h-9 rounded-full overflow-hidden border border-green/40 shadow-[0_0_10px_rgba(34,197,94,0.3)]">
                <img src="/rig_ai_avatar.jpg" alt="Rig AI Avatar" className="w-full h-full object-cover" />
              </div>
              <div>
                <h3 className="font-mono text-sm font-bold uppercase tracking-[0.15em] text-white">
                  Rig
                </h3>
                <span className="text-xs text-gray">AI copilot</span>
              </div>
            </div>
            <button
              type="button"
              aria-label="Close Rig"
              onClick={close}
              className="rounded p-2 text-gray hover:bg-white/5 hover:text-white transition-colors"
            >
              <X size={16} />
            </button>
          </div>

          {/* Messages list */}
          <div role="log" aria-live="polite" className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex flex-col ${m.sender === "user" ? "items-end" : "items-start"}`}
              >
                {/* Text Bubble */}
                {(m.text || m.isStreaming) && (
                  <div className={`flex gap-2 max-w-[95%] ${m.sender === "user" ? "flex-row-reverse" : "flex-row"}`}>
                    {m.sender === "bot" && (
                      <div className="flex-shrink-0 w-7 h-7 rounded-full overflow-hidden border border-green/40 shadow-[0_0_10px_rgba(34,197,94,0.3)] mt-auto mb-1">
                        <img src="/rig_ai_avatar.jpg" alt="Rig AI" className="w-full h-full object-cover" />
                      </div>
                    )}
                    <div
                      className={`rounded-xl px-4 py-2.5 text-sm leading-relaxed ${
                        m.sender === "user"
                          ? "bg-green text-black font-medium rounded-br-sm shadow-sm"
                          : "bg-panel border border-hairline text-gray-200 rounded-bl-sm shadow-sm"
                      }`}
                    >
                      {m.sender === "bot" ? (
                        <div className="react-markdown-container">
                          <ReactMarkdown
                            components={{
                              strong: ({node, ...props}) => <strong className="text-white font-semibold drop-shadow-[0_0_8px_rgba(255,255,255,0.3)]" {...props} />,
                              a: ({node, ...props}) => <a className="text-green hover:text-green-bright hover:drop-shadow-[0_0_5px_rgba(34,197,94,0.5)] transition-all underline decoration-green/30 underline-offset-4" target="_blank" rel="noopener noreferrer" {...props} />,
                              p: ({node, ...props}) => <p className="my-1.5" {...props} />,
                              ul: ({node, ...props}) => <ul className="my-1.5 pl-5 list-disc marker:text-green/60" {...props} />,
                              ol: ({node, ...props}) => <ol className="my-1.5 pl-5 list-decimal marker:text-green/60" {...props} />,
                              li: ({node, ...props}) => <li className="my-0.5" {...props} />,
                              code: ({node, ...props}) => <code className="bg-void px-1.5 py-0.5 rounded-md text-green font-mono text-[0.8em] border border-hairline shadow-inner" {...props} />,
                              h1: ({node, ...props}) => <h1 className="text-lg font-bold text-white mt-4 mb-2 drop-shadow-[0_0_10px_rgba(255,255,255,0.4)]" {...props} />,
                              h2: ({node, ...props}) => <h2 className="text-base font-bold text-white mt-3 mb-1.5" {...props} />,
                              h3: ({node, ...props}) => <h3 className="text-sm font-bold text-white mt-2 mb-1" {...props} />,
                              blockquote: ({node, ...props}) => <blockquote className="border-l-2 border-green/50 pl-3 my-2 text-gray-200 italic" {...props} />,
                            }}
                          >
                            {m.text}
                          </ReactMarkdown>
                        </div>
                      ) : (
                        <span style={{ whiteSpace: "pre-line" }}>{m.text}</span>
                      )}
                      {m.isStreaming && (
                        <span role="status" className="flex h-5 items-center gap-1.5 text-gray">
                          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-green" /> Checking…
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {/* Confirm Trip Custom Card */}
                {m.pendingConfirm && (
                  <ConfirmTripCard
                    params={m.pendingConfirm}
                    onConfirm={() => handleSend("", true)}
                    onCancel={() => {
                      setMessages(prev => prev.filter(msg => msg.id !== m.id));
                    }}
                    disabled={loading}
                  />
                )}

                {/* Citations List */}
                {m.citations && m.citations.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5 max-w-[85%]">
                    {m.citations.map((c, i) => {
                      const isWeb = typeof c.source === "string" && /^https?:\/\//.test(c.source);
                      let host = "";
                      if (isWeb) {
                        try { host = new URL(c.source).hostname.replace(/^www\./, ""); } catch { host = c.source; }
                      }
                      const citationLabel = c.source === "fmcsa-hos-guide"
                        ? `FMCSA p. ${c.page_range}`
                        : isWeb
                          ? (c.title?.slice(0, 28) || host)
                          : "App FAQ";
                      const chipClass = "group relative rounded-full border border-hairline bg-void/50 px-2 py-0.5 font-mono text-[0.65rem] text-green hover:border-green/50 transition-colors";
                      const inner = (
                        <span className="flex items-center gap-1">
                          {isWeb ? <Compass size={10} /> : <FileText size={10} />}
                          {citationLabel}
                        </span>
                      );
                      return isWeb ? (
                        <a
                          key={i}
                          href={c.source}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={chipClass + " cursor-pointer"}
                          title={c.title || c.source}
                        >
                          {inner}
                        </a>
                      ) : (
                        <div key={i} className={chipClass + " cursor-help"} title={c.snippet}>
                          {inner}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
            <div ref={chatEndRef} />
          </div>

          {/* Error Banner */}
          {error && (
            <div className="flex items-start gap-2 bg-danger/10 border-t border-b border-danger/25 px-4 py-2 text-xs text-danger">
              <AlertCircle size={14} className="mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Starter Chips */}
          {messages.length === 1 && !loading && (
            <div className="px-4 py-2 flex flex-col gap-1.5 border-t border-hairline bg-panel/30">
              <span className="font-mono text-[0.6rem] uppercase tracking-wider text-gray-dim">Suggested prompts</span>
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    ...(plan
                      ? [
                          ["Why these stops?", "Explain why each stop on my trip is where it is.", HelpCircle],
                          ["Download my logs", "Download my logs as a PDF.", FileText],
                        ]
                      : [["Plan a trip", "Plan Dallas to Chicago, pickup in Tulsa, 22 hours used on my cycle.", Compass]]),
                    ["The 14-hour rule", "Explain the 14-hour rule.", HelpCircle],
                    ["34-hour restart", "How does the 34-hour restart work?", RefreshCw],
                  ] as [string, string, React.ComponentType<any>][]
                ).map(([label, query, Icon]) => (
                  <button
                    key={label}
                    onClick={() => handleStarterChip(query)}
                    className="flex items-center gap-1 rounded-full border border-hairline bg-panel px-2.5 py-1 font-mono text-[0.65rem] text-gray hover:border-green/50 hover:text-white transition-colors"
                  >
                    <Icon size={10} />
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Input Box */}
          <div className="border-t border-hairline bg-panel p-3">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSend(message);
              }}
              className="flex gap-2"
            >
              <input
                ref={inputRef}
                type="text"
                aria-label="Message Rig"
                maxLength={2000}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                disabled={loading}
                placeholder="Ask about your trip or the rules"
                className="flex-1 rounded border border-hairline bg-void px-3 py-2 font-mono text-sm text-white placeholder-gray-dim focus:border-green/50 focus:outline-none disabled:opacity-50"
              />
              <button
                type="submit"
                aria-label="Send"
                disabled={loading || !message.trim()}
                className="flex h-9 w-9 items-center justify-center rounded bg-green text-black hover:bg-green-bright transition-colors disabled:opacity-50 disabled:pointer-events-none"
              >
                <Send size={14} />
              </button>
            </form>
            <p className="mt-2 text-center text-xs text-gray-dim">
              Rig can be wrong. Check answers against the regulations.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
