"use client";

import { AlertTriangle, ArrowRight, CheckCircle2, Info, Loader2, RefreshCw, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { type AIEntry, type AIKind, cachedInsight, hasAccessCode, requestInsight, signatureOf } from "./ai";
import SystemMap from "./system-map";
import { durationLabel, goalLabel, type Task } from "./tasks";

const toneIcons = { positive: CheckCircle2, warning: AlertTriangle, neutral: Info };

/**
 * A card that asks ChatGPT about some data and shows the answer.
 * build() is only called on request; signature should change when the answer would.
 */
export default function AIPanel({ kind, cacheKey, title, description, build, signature, tasks, now, open, minutesLabel, compact = false, empty, auto }: {
  kind: AIKind; cacheKey: string; title: string; description: string;
  build: () => object; signature: string; tasks: Task[]; now: number; open: (id: string) => void;
  /** How to read the minutes of a recommended action, e.g. "Tiempo sugerido". */
  minutesLabel: string;
  compact?: boolean;
  /** When set, there is nothing to analyze yet and this explains why. */
  empty?: string;
  /**
   * Refresh on its own: when there is no analysis yet, or the data changed and the last one is at least this many
   * milliseconds old. Without an access code in this tab, it asks for the code once.
   */
  auto?: number;
}) {
  const [savedEntry, setEntry] = useState<AIEntry | null>(null);
  const entry = empty ? null : savedEntry;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [needsCode, setNeedsCode] = useState(false);
  const request = useRef<AbortController | null>(null);
  /** The signature an automatic refresh was last attempted for, so a failure is not retried in a loop. */
  const attempted = useRef("");
  const hashed = signatureOf(signature);

  useEffect(() => {
    setEntry(cachedInsight(cacheKey));
    setError("");
    setLoading(false);
    setNeedsCode(false);
    return () => request.current?.abort();
  }, [cacheKey]);

  useEffect(() => {
    if (!auto || empty || attempted.current === hashed) return;
    const cached = cachedInsight(cacheKey);
    if (cached && (cached.signature === hashed || Date.now() - cached.at < auto)) return;
    attempted.current = hashed;
    void generate();
    // generate() only reads the latest props; now re-checks the age of the analysis as time passes.
  }, [auto, empty, cacheKey, hashed, now]);

  async function generate(code?: string) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError("");
    const reply = await requestInsight(kind, cacheKey, build(), hashed, controller.signal, code);
    if (controller.signal.aborted) return;
    setLoading(false);
    setNeedsCode("error" in reply && Boolean(reply.needsCode));
    if ("entry" in reply) setEntry(reply.entry);
    else setError(reply.error);
  }

  const known = new Map(tasks.map((task) => [task.id, task]));
  const stale = entry !== null && entry.signature !== hashed;
  const headingId = "ai-heading-" + kind;
  const map = kind === "system" && <SystemMap tasks={known} model={entry?.result.system} open={open} />;

  return (
    <section className={"card ai-panel" + (compact ? " compact" : "")} aria-labelledby={headingId} aria-busy={loading}>
      <div className="ai-panel-heading">
        <span className="icon-tile violet"><Sparkles size={18} /></span>
        <div>
          <h2 id={headingId}>{title}</h2>
          <p>{description}</p>
        </div>
        {!needsCode && <button className={"button " + (entry ? "secondary" : "primary")} onClick={() => generate()} disabled={loading || Boolean(empty)}>
          {loading ? <Loader2 size={16} className="spin" /> : entry ? <RefreshCw size={15} /> : <Sparkles size={16} />}
          {loading ? "Analizando…" : entry ? "Actualizar" : "Analizar con IA"}
        </button>}
      </div>

      {needsCode && !empty && auto && (
        <p className="ai-empty">Pulso mantiene este análisis al día por su cuenta. Escribe tu código privado una vez y se actualizará solo mientras esta pestaña siga abierta.</p>
      )}
      {needsCode && !empty && (
        <form className="ai-access" onSubmit={(event) => {
          event.preventDefault();
          const code = String(new FormData(event.currentTarget).get("code")).trim();
          if (code) void generate(code);
        }}>
          <label>Código privado de Pulso
            <input type="password" name="code" required autoFocus autoComplete="off" maxLength={128} disabled={loading} />
          </label>
          <button className="button primary" type="submit" disabled={loading}>{loading ? "Analizando…" : "Analizar con IA"}</button>
          <button className="button secondary" type="button" disabled={loading}
            onClick={() => { setNeedsCode(false); setError(""); }}>Cancelar</button>
        </form>
      )}
      {error && <p className="ai-error" role="alert"><AlertTriangle size={15} aria-hidden="true" />{error}</p>}
      {empty && <p className="ai-empty">{empty}</p>}
      {!empty && !entry && !error && !loading && !needsCode && (
        <p className="ai-empty">{kind === "system" ? "El análisis incluye tus hábitos y sus efectos, descripciones, clientes, pasos pendientes, tiempos y premios." : "ChatGPT revisará estos datos y te dará conclusiones y próximos pasos."} {auto
            ? "Los datos de tus tareas se envían a OpenAI cuando el análisis se actualiza."
            : "Los datos de tus tareas se envían a OpenAI solo cuando pulsas el botón."}</p>
      )}
      {!entry && map}
      {loading && !entry && <div className="ai-skeleton" aria-hidden="true"><i /><i /><i /></div>}

      {entry && (
        <div className={"ai-result" + (loading ? " loading" : "")}>
          {stale && !loading && <p className="ai-stale"><Info size={14} aria-hidden="true" />Tus datos cambiaron desde este análisis. {auto && hasAccessCode()
            ? "Se actualizará solo " + (entry.at + auto > now ? "en unos " + durationLabel(Math.ceil((entry.at + auto - now) / 60_000)) : "en breve") + ", o pulsa «Actualizar»."
            : "Pulsa «Actualizar» para rehacerlo."}</p>}
          <p className="ai-headline">{entry.result.headline}</p>
          {entry.result.summary && <p className="ai-summary">{entry.result.summary}</p>}
          {map}
          {entry.result.insights.length > 0 && (
            <ul className="ai-insights">
              {entry.result.insights.map((insight, index) => {
                const Icon = toneIcons[insight.tone];
                return (
                  <li key={index} className={insight.tone}>
                    <Icon size={15} aria-hidden="true" />
                    <span><strong>{insight.title}</strong>{insight.detail && <> {insight.detail}</>}</span>
                  </li>
                );
              })}
            </ul>
          )}
          {entry.result.actions.length > 0 && (
            <>
              <h3 className="ai-subtitle">{kind === "system" ? "Cambios que puedes probar" : "Próximos pasos"}</h3>
              <ol className="ai-actions">
                {entry.result.actions.map((action, index) => {
                  const task = action.taskId ? known.get(action.taskId) : undefined;
                  return (
                    <li key={index}>
                      <span className="ai-step" aria-hidden="true">{index + 1}</span>
                      <span className="ai-action-text">
                        <strong>{action.title}</strong>
                        {action.detail && <span>{action.detail}</span>}
                        {(task || action.minutes !== null) && (
                          <span className="ai-action-meta">
                            {action.minutes !== null && <small>{minutesLabel}: {durationLabel(action.minutes)}</small>}
                            {task && <button className="link-button" onClick={() => open(task.id)}>{task.title}<ArrowRight size={12} aria-hidden="true" /></button>}
                          </span>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </>
          )}
          <p className="ai-footnote">Generado con ChatGPT{entry.model ? " (" + entry.model + ")" : ""} · {goalLabel(entry.at, now)}. Revisa las recomendaciones antes de actuar.</p>
        </div>
      )}
    </section>
  );
}
