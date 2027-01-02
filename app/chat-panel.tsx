"use client";

import { AlertTriangle, Check, Loader2, MessageCircle, Plus, SendHorizontal, Trash2, X } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { backupReason, type ChatActivity, type ChatReply, requestChat } from "./ai";
import { type ChatMessage, MESSAGE_LIMIT, readChat, storeChat } from "./chat";
import { durationLabel } from "./tasks";

/** What was recorded from a message, with a way back. */
export type Recorded = { labels: string[]; undo: () => void };

type Extra = { backup?: string; recorded?: Recorded; undone?: boolean; planned: ChatActivity[]; added: string[] };

const starters = ["Te cuento qué estoy haciendo", "¿Cómo va mi día como sistema?", "Dormí mal y estoy sin energía"];

/** Tell Pulso what you do and how you are: it answers, records it and uses it in the analyses. */
export default function ChatPanel({ build, record, add }: {
  build: (messages: ChatMessage[]) => object;
  record: (reply: ChatReply) => Recorded | undefined;
  add: (activity: ChatActivity) => void;
}) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [extras, setExtras] = useState<Record<number, Extra>>({});
  const [suggestions, setSuggestions] = useState<string[]>(starters);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [needsCode, setNeedsCode] = useState(false);
  const request = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setMessages(readChat());
    return () => request.current?.abort();
  }, []);
  useEffect(() => { if (open) end.current?.scrollIntoView({ block: "end" }); }, [open, messages, busy]);
  useEffect(() => { if (open) input.current?.focus(); }, [open]);

  function close() {
    setOpen(false);
    toggle.current?.focus();
  }

  /** Asks about a conversation that ends with your message. It is kept, so a failed question can be retried. */
  async function ask(conversation: ChatMessage[], code?: string) {
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    const answer = await requestChat(build(conversation), controller.signal, code);
    if (controller.signal.aborted) return;
    setBusy(false);
    if ("error" in answer) {
      setNeedsCode(Boolean(answer.needsCode));
      return setError(answer.error);
    }
    setNeedsCode(false);
    const reply: ChatMessage = { from: "pulso", text: answer.result.reply, at: Date.now() };
    const next = [...conversation, reply];
    setMessages(next);
    storeChat(next);
    setSuggestions(answer.result.suggestions);
    // Outside the state update: React may run that twice, and this saves data.
    const recorded = record(answer.result);
    setExtras((current) => ({
      ...current,
      [reply.at]: { backup: answer.backup, recorded, planned: answer.result.activities.filter(({ state }) => state === "planned"), added: [] },
    }));
  }

  function send(text: string) {
    const clean = text.trim().slice(0, MESSAGE_LIMIT);
    if (!clean || busy) return;
    const next: ChatMessage[] = [...messages, { from: "user", text: clean, at: Date.now() }];
    setMessages(next);
    storeChat(next);
    setDraft("");
    setSuggestions([]);
    void ask(next);
  }

  function clear() {
    request.current?.abort();
    setBusy(false);
    setMessages([]);
    setExtras({});
    setSuggestions(starters);
    setError("");
    storeChat([]);
  }

  const update = (at: number, change: Partial<Extra>) => setExtras((current) => ({ ...current, [at]: { ...current[at], ...change } }));

  return (
    <>
      <button ref={toggle} className="chat-toggle" aria-expanded={open} aria-controls="pulso-chat" onClick={() => open ? close() : setOpen(true)}>
        {open ? <X size={22} aria-hidden="true" /> : <MessageCircle size={22} aria-hidden="true" />}
        <span>{open ? "Cerrar" : "Cuéntale a Pulso"}</span>
      </button>
      {open && (
        <section id="pulso-chat" className="card chat-panel" aria-label="Chat con Pulso" onKeyDown={(event) => { if (event.key === "Escape") close(); }}>
          <header>
            <div><h2>Habla con Pulso</h2><p>Lo que cuentas se registra y entra en tus análisis.</p></div>
            {messages.length > 0 && <button className="icon-button" aria-label="Borrar la conversación" title="Borrar la conversación" onClick={clear}><Trash2 size={17} /></button>}
          </header>
          <div className="chat-messages" role="log" aria-live="polite">
            {messages.length === 0 && (
              <p className="chat-note">Dime qué hiciste, qué estás haciendo o cómo te sientes. Tus mensajes, tareas y registros de bienestar se envían a OpenAI (o a tu IA de respaldo, si la configuraste) para responderte.</p>
            )}
            {messages.map((message) => {
              const extra = extras[message.at];
              return (
                <div key={message.at + message.from} className={"chat-message " + message.from}>
                  <span className="sr-only">{message.from === "user" ? "Tú: " : "Pulso: "}</span>
                  <p>{message.text}</p>
                  {extra?.backup && <p className="chat-note">Respondió tu IA de respaldo, que no guarda cómo estás: anótalo en <a className="link-button" href="#bienestar">Bienestar</a>. {backupReason(extra.backup)}</p>}
                  {extra?.recorded && (
                    <div className="chat-recorded">
                      <span><Check size={13} aria-hidden="true" />{extra.undone ? "Deshecho" : extra.recorded.labels.join(" · ")}</span>
                      {!extra.undone && <button className="link-button" onClick={() => { extra.recorded!.undo(); update(message.at, { undone: true }); input.current?.focus(); }}>Deshacer</button>}
                    </div>
                  )}
                  {extra?.planned.map((activity) => {
                    const added = extra.added.includes(activity.title);
                    return (
                      <div className="chat-recorded" key={activity.title}>
                        <span>{activity.title}{activity.minutes ? " · " + durationLabel(activity.minutes) : ""}</span>
                        <button className="link-button" disabled={added} onClick={() => { add(activity); update(message.at, { added: [...extra.added, activity.title] }); input.current?.focus(); }}>
                          {added ? "Añadida" : <><Plus size={12} aria-hidden="true" />Añadir</>}
                        </button>
                      </div>
                    );
                  })}
                </div>
              );
            })}
            {busy && <p className="chat-note"><Loader2 size={14} className="spin" aria-hidden="true" /> Pensando…</p>}
            <div ref={end} />
          </div>
          {error && (
            <p className="ai-error" role="alert"><AlertTriangle size={15} aria-hidden="true" /><span>{error}{" "}
              {!needsCode && messages.at(-1)?.from === "user" && <button className="link-button" onClick={() => void ask(messages)}>Reintentar</button>}</span></p>
          )}
          {needsCode ? (
            <form className="ai-access" onSubmit={(event) => {
              event.preventDefault();
              const code = String(new FormData(event.currentTarget).get("code")).trim();
              if (code) void ask(messages, code);
            }}>
              <label>Código privado de Pulso<input type="password" name="code" required autoFocus autoComplete="off" maxLength={128} disabled={busy} /></label>
              <button className="button primary" type="submit" disabled={busy}>Continuar</button>
            </form>
          ) : (
            <>
              {suggestions.length > 0 && !busy && (
                <div className="chat-suggestions">{suggestions.map((text) => <button key={text} onClick={() => send(text)}>{text}</button>)}</div>
              )}
              <form className="chat-form" onSubmit={(event: FormEvent) => { event.preventDefault(); send(draft); }}>
                <label className="sr-only" htmlFor="chat-text">Mensaje</label>
                <textarea id="chat-text" ref={input} rows={2} value={draft} maxLength={MESSAGE_LIMIT} placeholder="Ej.: llevo 40 min con el informe y estoy cansado"
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(draft); } }} />
                <button className="button primary" type="submit" aria-label="Enviar" disabled={busy || !draft.trim()}><SendHorizontal size={18} /></button>
              </form>
            </>
          )}
        </section>
      )}
    </>
  );
}
