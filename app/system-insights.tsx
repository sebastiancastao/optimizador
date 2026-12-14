"use client";

import { AlertTriangle, ArrowRight, CheckCircle2, Info, Sparkles, TrendingDown, TrendingUp, Waypoints } from "lucide-react";
import {
  changeLabel, type Comparison, effectLabels, type EffectId, type Factor, factorKindLabels, type Findings, isClear, MIN_DAYS,
} from "./patterns";
import { clockTime, durationLabel, fromLocalTime } from "./tasks";

const toneIcons = { positive: CheckCircle2, warning: AlertTriangle, neutral: Info };
const effectOrder: EffectId[] = ["sameDay", "nextDay", "after", "completed", "onTime"];
const confidenceLabels = { insuficiente: "Pocos datos", baja: "Evidencia baja", media: "Evidencia media", alta: "Evidencia alta" };

function valueLabel(comparison: Comparison, side: "with" | "without") {
  const value = comparison[side];
  if (comparison.unit === "rate") return Math.round(value * 100) + " %";
  if (comparison.unit === "tasks") return (Math.round(value * 10) / 10).toLocaleString("es-CO");
  return durationLabel(Math.round(value));
}

const perWeek = (value: number) => {
  const rounded = Math.round(value * 10) / 10;
  return rounded < 1 ? "Menos de 1 vez por semana" : rounded.toLocaleString("es-CO") + (rounded === 1 ? " vez" : " veces") + " por semana";
};

function Actions({ findings, open, limit }: { findings: Findings; open: (id: string) => void; limit: number }) {
  const shown = findings.actions.slice(0, limit);
  return (
    <ol className="system-actions">
      {shown.map((action) => {
        const Icon = toneIcons[action.tone];
        return (
          <li key={action.id} className={action.tone}>
            <Icon size={16} aria-hidden="true" />
            <span>
              <strong>{action.title}</strong>
              <span>{action.detail}</span>
              {action.taskId && <button className="link-button" onClick={() => open(action.taskId!)}>Ver la tarea<ArrowRight size={12} aria-hidden="true" /></button>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function FactorCard({ factor, open }: { factor: Factor; open: (id: string) => void }) {
  const { frequency, timing } = factor;
  const facts = frequency ? [
    perWeek(frequency.recentPerWeek) + " (últimas 4 semanas)",
    frequency.usualStart !== null && "Hacia las " + clockTime(fromLocalTime("2026-01-01") + frequency.usualStart * 60_000),
    frequency.usualDays.length > 0 && frequency.usualDays.join(", "),
    frequency.minutes !== null && durationLabel(Math.round(frequency.minutes)) + " por vez",
    frequency.lastDaysAgo === 0 ? "Hoy" : frequency.lastDaysAgo === 1 ? "Última vez ayer" : "Última vez hace " + frequency.lastDaysAgo + " días",
  ].filter((fact): fact is string => Boolean(fact)) : [];
  const trend = frequency?.trend ?? null;
  return (
    <article className="factor-card">
      <header>
        <h3>{factor.label}</h3>
        <span className="factor-kind">{factorKindLabels[factor.kind]}</span>
        <span className={"factor-confidence " + factor.confidence}>{confidenceLabels[factor.confidence]}</span>
      </header>
      {facts.length > 0 && (
        <p className="factor-facts">
          {facts.map((fact) => <span key={fact}>{fact}</span>)}
          {trend !== null && Math.abs(trend) >= 0.15 && (
            <span className={trend > 0 ? "up" : "down"}>
              {trend > 0 ? <TrendingUp size={13} aria-hidden="true" /> : <TrendingDown size={13} aria-hidden="true" />}
              {(trend > 0 ? "+" : "−") + Math.round(Math.abs(trend) * 100)} % frente al mes anterior
            </span>
          )}
        </p>
      )}
      <table className="factor-effects">
        <caption className="sr-only">Efectos de {factor.label}</caption>
        <thead>
          <tr><th scope="col">Efecto</th><th scope="col">{factor.withLabel}</th><th scope="col">{factor.withoutLabel}</th><th scope="col">Cambio</th></tr>
        </thead>
        <tbody>
          {effectOrder.flatMap((id) => {
            const comparison = factor.effects[id];
            if (!comparison) return [];
            const clear = isClear(comparison);
            const enough = Math.min(comparison.daysWith, comparison.daysWithout) >= MIN_DAYS;
            return [(
              <tr key={id} className={id === factor.main ? "main" : undefined}>
                <th scope="row">{effectLabels[id]}</th>
                <td>{valueLabel(comparison, "with")}<small>{comparison.daysWith} {comparison.daysWith === 1 ? "día" : "días"}</small></td>
                <td>{valueLabel(comparison, "without")}<small>{comparison.daysWithout} {comparison.daysWithout === 1 ? "día" : "días"}</small></td>
                <td>
                  <span className={"factor-change " + (clear ? (comparison.change! > 0 ? "up" : "down") : "flat")}>
                    {clear ? changeLabel(comparison) : enough ? "Sin efecto claro" : "Pocos datos"}
                  </span>
                </td>
              </tr>
            )];
          })}
        </tbody>
      </table>
      {timing && (
        <p className="factor-timing">
          Trabajo ese día si lo haces por la mañana: <strong>{durationLabel(Math.round(timing.morning))}</strong> ({timing.daysMorning} días) ·
          a partir del mediodía: <strong>{durationLabel(Math.round(timing.later))}</strong> ({timing.daysLater} días)
        </p>
      )}
      {factor.taskId && <button className="link-button" onClick={() => open(factor.taskId!)}>Ver la tarea más reciente<ArrowRight size={12} aria-hidden="true" /></button>}
    </article>
  );
}

/** What your habits, routines and day patterns do to your work, computed on its own from your history. */
export default function SystemInsights({ findings, open, compact = false, aiHeadline }: {
  findings: Findings; open: (id: string) => void; compact?: boolean; aiHeadline?: string;
}) {
  const ready = findings.workDays >= MIN_DAYS;
  return (
    <section className={"card system-insights" + (compact ? " compact" : "")} aria-labelledby={compact ? "system-insights-compact" : "system-insights-heading"}>
      <div className="system-insights-heading">
        <span className="icon-tile indigo"><Waypoints size={18} /></span>
        <div>
          <h2 id={compact ? "system-insights-compact" : "system-insights-heading"}>{compact ? "Lo que revela tu sistema" : "Hábitos, rutinas y sus consecuencias"}</h2>
          <p>
            Pulso analiza por su cuenta tus últimos {findings.windowDays} {findings.windowDays === 1 ? "día" : "días"} ({findings.workDays} de trabajo):
            qué haces, con qué frecuencia y a qué hora, y cómo cambia tu productividad los días que lo haces.
          </p>
        </div>
        {compact && <a className="button secondary" href="#analisis">Ver el análisis<ArrowRight size={15} aria-hidden="true" /></a>}
      </div>
      {aiHeadline && <p className="system-ai-headline"><Sparkles size={14} aria-hidden="true" />{aiHeadline}</p>}
      {!ready && (
        <p className="ai-empty">
          Registra tu tiempo durante al menos {MIN_DAYS} días de trabajo para ver patrones. Incluye tus hábitos, como el ejercicio o el descanso,
          como tareas personales con el cronómetro: Pulso comparará los días que los haces con los que no.
        </p>
      )}
      {ready && findings.actions.length === 0 && (
        <p className="ai-empty">Todavía no hay un efecto claro. Pulso seguirá comparando tus días a medida que registres más tiempo.</p>
      )}
      {ready && findings.actions.length > 0 && (
        <>
          {!compact && <h3 className="ai-subtitle">Acciones sistémicas que puedes probar</h3>}
          <Actions findings={findings} open={open} limit={compact ? 3 : 8} />
        </>
      )}
      {!compact && ready && findings.factors.length > 0 && (
        <>
          <h3 className="ai-subtitle">Qué haces y cómo te afecta</h3>
          <div className="factor-grid">
            {findings.factors.map((factor) => <FactorCard key={factor.id} factor={factor} open={open} />)}
          </div>
          <p className="ai-footnote">
            Cada efecto compara tus días de trabajo con y sin ese factor (hoy no cuenta, porque aún no termina). Son correlaciones: muestran qué
            acompaña a tus días más productivos, no prueban la causa. Hace falta un cambio de al menos un 10 % y {MIN_DAYS} días a cada lado para
            considerarlo claro.
          </p>
        </>
      )}
    </section>
  );
}
