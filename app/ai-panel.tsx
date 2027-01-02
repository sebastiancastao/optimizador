"use client";

import { AlertTriangle, ArrowRight, Check, CheckCircle2, Clock3, Info, Loader2, Plus, RefreshCw, Sparkles } from "lucide-react";
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { type AIEntry, type AIInsight, type AIKind, backupReason, cachedInsight, hasAccessCode, type PlanTask, requestInsight, signatureOf } from "./ai";
import SystemMap from "./system-map";
import { durationLabel, goalLabel, type Task } from "./tasks";

const toneIcons = { positive: CheckCircle2, warning: AlertTriangle, neutral: Info };

/** An answer that is out of date is redone on its own at most this often: on a busy day the tasks change all the time. */
const AUTO_EVERY = 6 * 60 * 60_000;

/** The context the user wrote for the analyses. Every AI request carries it. */
export const AnalysisContextText = createContext("");
/** Builds the summary of your state for the analyses. New check-ins do not make an answer out of date. */
export const WellbeingSummary = createContext<() => object | null>(() => null);
/** What you study and what you could learn, for the analyses. */
export const KnowledgeSummary = createContext<() => object | null>(() => null);

/**
 * A card that asks ChatGPT about some data and shows the answer.
 * build() is only called on request; signature should change when the answer would.
 */
export default function AIPanel({ kind, cacheKey, title, description, build, signature, tasks, now, open, minutesLabel, compact = false, empty, auto = false, addTask, isAdded, extra }: {
  kind: AIKind; cacheKey: string; title: string; description: string;
  build: () => object; signature: string; tasks: Task[]; now: number; open: (id: string) => void;
  /** How to read the minutes of a recommended action, e.g. "Tiempo sugerido". */
  minutesLabel: string;
  compact?: boolean;
  /** When set, there is nothing to analyze yet and this explains why. */
  empty?: string;
  /** Run on its own when there is no up-to-date answer and the AI was already unlocked in this tab. */
  auto?: boolean;
  /** For proposed tasks (kind "plan"): adds one to the day, and tells whether it is already there. */
  addTask?: (task: PlanTask) => void;
  isAdded?: (task: PlanTask) => boolean;
  /** What else to show of the answer. */
  extra?: (result: AIInsight) => ReactNode;
}) {
  const [savedEntry, setEntry] = useState<AIEntry | null>(null);
  const entry = empty ? null : savedEntry;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [needsCode, setNeedsCode] = useState(false);
  const request = useRef<AbortController | null>(null);
  const autoTried = useRef("");
  const context = useContext(AnalysisContextText).trim();
  const wellbeing = useContext(WellbeingSummary);
  const knowledge = useContext(KnowledgeSummary);
  // A new context makes the last answer out of date, like new data does.
  const hashed = signatureOf(signature + (context ? "\u0000" + context : ""));

  useEffect(() => {
    setEntry(cachedInsight(cacheKey));
    setError("");
    setLoading(false);
    setNeedsCode(false);
    return () => request.current?.abort();
  }, [cacheKey]);

  async function generate(code?: string) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError("");
    const bienestar = wellbeing();
    const conocimiento = knowledge();
    const data = { ...build(), ...(context ? { contextoDelUsuario: context } : {}), ...(bienestar ? { bienestar } : {}), ...(conocimiento ? { conocimiento } : {}) };
    const reply = await requestInsight(kind, cacheKey, data, hashed, controller.signal, code);
    if (controller.signal.aborted) return;
    setLoading(false);
    setNeedsCode("error" in reply && Boolean(reply.needsCode));
    if ("entry" in reply) setEntry(reply.entry);
    else setError(reply.error);
  }

  const known = new Map(tasks.map((task) => [task.id, task]));
  const stale = entry !== null && entry.signature !== hashed;

  // One automatic try per version of the data, and only once the user unlocked the AI in this tab.
  useEffect(() => {
    if (!auto || empty || loading || needsCode || (entry && (!stale || Date.now() - entry.at < AUTO_EVERY)) || autoTried.current === cacheKey + hashed || !hasAccessCode()) return;
    autoTried.current = cacheKey + hashed;
    void generate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, empty, entry, stale, cacheKey, hashed]);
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
        <p className="ai-empty">{kind === "system" ? "El análisis incluye descripciones, clientes, pasos pendientes, tiempos y premios."
          : kind === "learn" ? "ChatGPT propondrá conceptos y prácticas para tu trabajo. No busca en internet: para una investigación con fuentes, pídesela a Claude."
          : kind === "plan" ? "ChatGPT leerá tu contexto, tus patrones y tus rutinas para proponer tareas que todavía no haces."
          : "ChatGPT revisará estos datos y te dará conclusiones y próximos pasos."}{" "}
          {auto ? "Los datos de tus tareas y tu bienestar se envían a OpenAI (o a tu IA de respaldo, si la configuraste) cuando pulsas el botón, o solos si ya desbloqueaste la IA en esta pestaña." : "Los datos de tus tareas y tu bienestar se envían a OpenAI (o a tu IA de respaldo, si la configuraste) solo cuando pulsas el botón."}</p>
      )}
      {!entry && map}
      {loading && !entry && <div className="ai-skeleton" aria-hidden="true"><i /><i /><i /></div>}

      {entry && (
        <div className={"ai-result" + (loading ? " loading" : "")}>
          {stale && !loading && <p className="ai-stale"><Info size={14} aria-hidden="true" />Tus datos cambiaron desde este análisis. Pulsa «Actualizar» para rehacerlo.</p>}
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
          {entry.result.tasks && entry.result.tasks.length > 0 && (
            <ul className="plan-list ai-plan-list">
              {entry.result.tasks.map((task) => {
                const added = isAdded?.(task) ?? false;
                return (
                  <li key={task.title}>
                    <span className="plan-time">{task.start ?? "—"}</span>
                    <span className="plan-body">
                      <strong>{task.title}</strong>
                      <span className="plan-meta">
                        {task.client && <span>{task.client}</span>}
                        {task.minutes !== null && <span><Clock3 size={12} aria-hidden="true" />{durationLabel(task.minutes)}</span>}
                      </span>
                      {task.why && <span className="plan-why">{task.why}</span>}
                      {task.check && <span className="plan-check">Para comprobarlo: {task.check}</span>}
                    </span>
                    {addTask && (
                      <button className={"button " + (added ? "secondary" : "primary") + " plan-add"} disabled={added} onClick={() => addTask(task)}>
                        {added ? <><Check size={14} aria-hidden="true" />Añadida</> : <><Plus size={14} aria-hidden="true" />Añadir</>}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {extra?.(entry.result)}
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
          {entry.backup && <p className="ai-stale"><Info size={14} aria-hidden="true" />Respondió tu IA de respaldo, que es más limitada. {backupReason(entry.backup)}</p>}
          <p className="ai-footnote">Generado con {entry.backup ? "la IA de respaldo" : "ChatGPT"}{entry.model ? " (" + entry.model + ")" : ""}{entry.usage && entry.usage.input > 0 && " · " + (entry.usage.input + entry.usage.output).toLocaleString("es-CO") + " tokens" + (entry.usage.cached ? " (" + entry.usage.cached.toLocaleString("es-CO") + " en caché)" : "")} · {goalLabel(entry.at, now)}. Revisa las recomendaciones antes de actuar.</p>
        </div>
      )}
    </section>
  );
}
