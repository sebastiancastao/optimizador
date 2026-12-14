"use client";

import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, Clock3, History, Target } from "lucide-react";
import { Fragment, useState } from "react";
import { ActionBreakdown, RepeatedActions } from "./action-analysis";
import { actionsPayload, breakdown, repeatedActions, tasksInPeriod } from "./actions";
import AIPanel from "./ai-panel";
import { TaskSubtitle } from "./client-ui";
import { ClientBalanceCard, HourChart, ProductivityMetrics, WeekdayChart } from "./insights";
import { patternsPayload, type Findings } from "./patterns";
import { type Period, productivity } from "./productivity";
import { Rewards } from "./reward-ui";
import { SYSTEM_CACHE_KEY, SYSTEM_REFRESH, systemPayload, systemSample } from "./system";
import SystemInsights from "./system-insights";
import {
  dayKey, durationLabel, fromLocalTime, goalLabel, type StatusChange, statusHistory, statusLabels, statusOf, type Task,
  type ClientTargets,
} from "./tasks";

const minute = 60_000;
const day = 86_400_000;
const chartLimit = 12;

type Range = "today" | "week" | "month" | "all";
const ranges: { id: Range; label: string }[] = [
  { id: "today", label: "Hoy" }, { id: "week", label: "7 días" }, { id: "month", label: "30 días" }, { id: "all", label: "Todo" },
];

export type Outcome = "onTime" | "late" | "overdue" | "upcoming";
const outcomeLabels: Record<Outcome, string> = { onTime: "A tiempo", late: "Tarde", overdue: "Vencida", upcoming: "En plazo" };

export type AnalysisRow = {
  task: Task;
  goal: number;
  outcome: Outcome;
  /** Minutes between the goal and the finish time (or now, if still open). Positive means after the goal. */
  delta: number;
  history: StatusChange[];
};

export function periodFor(range: Range, now: number): Period {
  const midnight = fromLocalTime(dayKey(now));
  const start = range === "today" ? midnight : range === "week" ? midnight - 6 * day : range === "month" ? midnight - 29 * day : -Infinity;
  return { start, end: range === "all" ? Infinity : midnight + day };
}

export function analysisRows(tasks: Task[], now: number, range: Range): AnalysisRow[] {
  const { start, end } = periodFor(range, now);
  return tasks.flatMap((task) => {
    const goal = task.goal;
    if (goal === null || goal < start || goal >= end) return [];
    const finishedAt = task.finishedAt;
    const outcome: Outcome = finishedAt !== null ? (finishedAt <= goal ? "onTime" : "late") : now > goal ? "overdue" : "upcoming";
    return [{ task, goal, outcome, delta: Math.round(((finishedAt ?? now) - goal) / minute), history: statusHistory(task) }];
  }).sort((a, b) => b.goal - a.goal);
}

function span(minutes: number) {
  const value = Math.abs(minutes);
  if (value < 1440) return durationLabel(value);
  const days = Math.floor(value / 1440);
  const hours = Math.round((value % 1440) / 60);
  return days + " d" + (hours ? " " + hours + " h" : "");
}

function relativeToGoal(minutes: number) {
  if (minutes === 0) return "a la hora meta";
  return span(minutes) + (minutes < 0 ? " antes de la meta" : " después de la meta");
}

function resultLabel({ outcome, delta }: AnalysisRow) {
  if (outcome === "overdue") return "Vencida hace " + span(delta);
  if (outcome === "upcoming") return delta === 0 ? "La meta es ahora" : "Faltan " + span(delta);
  return delta === 0 ? "Justo a la hora meta" : span(delta) + (delta < 0 ? " antes" : " tarde");
}

const average = (values: number[]) => values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : null;

const niceSteps = [5, 10, 15, 30, 60, 120, 180, 240, 360, 480, 720, 1440, 2880, 4320, 10080, 20160, 43200];
const niceScale = (value: number) => niceSteps.find((step) => step >= value) ?? Math.ceil(value / 43200) * 43200;

export default function Analysis({ tasks, now, edit, start, clientTargets, saveClientTargets, findings }: {
  tasks: Task[]; now: number; edit: (id: string) => void; start: (id: string) => void;
  clientTargets: ClientTargets; saveClientTargets: (targets: ClientTargets) => void;
  /** Habits, routines and day patterns, computed by the workspace. */
  findings: Findings;
}) {
  const [range, setRange] = useState<Range>("week");
  const rows = analysisRows(tasks, now, range);
  const insight = productivity(tasks, now, periodFor(range, now));
  const finished = rows.filter(({ outcome }) => outcome === "onTime" || outcome === "late");
  const onTime = finished.filter(({ outcome }) => outcome === "onTime");
  const late = finished.filter(({ outcome }) => outcome === "late");
  const averageLate = average(late.map(({ delta }) => delta));
  const averageMargin = average(onTime.map(({ delta }) => -delta));
  const overdue = rows.filter(({ outcome }) => outcome === "overdue").length;
  const withoutGoal = tasks.filter((task) => task.goal === null).length;
  const period = periodFor(range, now);
  const periodTasks = tasksInPeriod(tasks, period, now);
  const byType = breakdown(periodTasks, period, now, "type");
  const byCategory = breakdown(periodTasks, period, now, "category");
  const repeated = repeatedActions(periodTasks, period, now);
  const rangeLabel = ranges.find(({ id }) => id === range)!.label;
  const periodLabel = range === "today" ? "hoy" : range === "all" ? "todo el historial" : "últimos " + rangeLabel;
  // The systemic analysis keeps its own scope, so it can stay up to date whatever period you look at.
  const systemTasks = tasksInPeriod(tasks, periodFor("month", now), now);
  const sample = systemSample(systemTasks);
  const systemSignature = JSON.stringify([
    sample.map((task) => [task.id, task.title, statusOf(task), task.goal, task.effort, task.client, task.recurring]),
    findings.factors.map((factor) => {
      const main = factor.main && factor.effects[factor.main];
      return [factor.id, factor.main, main ? Math.round((main.change ?? 0) * 10) : null, factor.frequency?.days];
    }),
  ]);
  const scope = (sample.length < systemTasks.length
    ? "Incluye " + sample.length + " de tus " + systemTasks.length + " tareas de los últimos 30 días"
    : "Incluye tus tareas de los últimos 30 días") + " y los patrones de tus últimos " + findings.windowDays + " días.";
  const signature = range + JSON.stringify(periodTasks.map((task) => [task.id, task.title, statusOf(task), task.goal, task.effort, task.client, task.recurring]));

  const statistics = [
    { icon: Target, tone: "indigo", name: "Terminadas a tiempo", value: finished.length ? Math.round(onTime.length / finished.length * 100) + "%" : "—", detail: onTime.length + " de " + finished.length + " terminadas con meta" },
    { icon: CheckCircle2, tone: "mint", name: "Margen promedio", value: averageMargin === null ? "—" : span(averageMargin), detail: "Antes de la meta, en las a tiempo" },
    { icon: Clock3, tone: "amber", name: "Retraso promedio", value: averageLate === null ? "—" : span(averageLate), detail: late.length === 1 ? "En 1 tarea tardía" : "En " + late.length + " tareas tardías" },
    { icon: AlertTriangle, tone: "rose", name: "Vencidas sin terminar", value: String(overdue), detail: "Con la hora meta ya pasada" },
  ];

  return (
    <div className="analysis">
      <h2 className="analysis-section-title">Pensamiento sistémico</h2>
      <SystemInsights findings={findings} open={edit} />
      <AIPanel kind="system" cacheKey={SYSTEM_CACHE_KEY} title="Pensamiento sistémico con IA" auto={SYSTEM_REFRESH}
        description={"Se actualiza solo cuando cambian tus datos: conecta tus hábitos, tareas y retrasos en ciclos y propone experimentos. " + scope}
        build={() => systemPayload(sample, systemTasks.length, "últimos 30 días", now, patternsPayload(findings))}
        signature={systemSignature} tasks={sample} now={now} open={edit} minutesLabel="Tiempo sugerido"
        empty={sample.length ? undefined : "No hay tareas en los últimos 30 días. Registra algunas para que Pulso pueda analizar tu sistema."} />

      <h2 className="analysis-section-title">Por periodo</h2>
      <div className="range-filter" role="group" aria-label="Periodo del análisis">
        {ranges.map(({ id, label }) => <button key={id} aria-pressed={range === id} onClick={() => setRange(id)}>{label}</button>)}
      </div>

      <Rewards tasks={tasks} period={period} label={"Premios · " + rangeLabel} now={now} open={edit} />
      <h2 className="analysis-section-title">Productividad</h2>
      <ProductivityMetrics data={insight} />
      <div className="insight-grid">
        <WeekdayChart data={insight} />
        <HourChart data={insight} />
      </div>

      <h2 className="analysis-section-title">Clientes</h2>
      <ClientBalanceCard tasks={tasks} data={insight} targets={clientTargets} saveTargets={saveClientTargets} edit={edit} start={start} />

      <h2 className="analysis-section-title">Acciones</h2>
      <AIPanel kind="actions" cacheKey={"actions:" + range} title="Análisis de acciones con IA"
        description={"ChatGPT revisa tus tipos de acción y acciones repetidas (" + rangeLabel.toLocaleLowerCase("es") + ") y te dice qué automatizar, agrupar o reprogramar."}
        build={() => actionsPayload(periodLabel, insight, byType, byCategory, repeated,
          { finished: finished.length, onTime: onTime.length, overdue })}
        signature={signature} tasks={tasks} now={now} open={edit} minutesLabel="Ahorro por semana"
        empty={periodTasks.length ? undefined : "No hay tareas en este periodo para analizar."} />
      <ActionBreakdown byType={byType} byCategory={byCategory} />
      <RepeatedActions actions={repeated} period={period} now={now} edit={edit} start={start} />

      <h2 className="analysis-section-title">Cumplimiento de la hora meta</h2>
      <section className="metrics" aria-label="Indicadores de cumplimiento">
        {statistics.map(({ icon: Icon, tone, name, value, detail }) => (
          <article className="metric card" key={name}>
            <div className="metric-label"><span className={"icon-tile " + tone}><Icon size={17} strokeWidth={2} /></span><span>{name}</span></div>
            <div className="metric-value">{value}</div>
            <div className="metric-detail">{detail}</div>
          </article>
        ))}
      </section>

      <DeviationChart rows={finished} now={now} />

      <section className="card analysis-table-card" aria-labelledby="analysis-table-heading">
        <div className="analysis-card-heading">
          <div>
            <h2 id="analysis-table-heading">Hora meta y cambios de estado</h2>
            <p>Cada cambio de estado comparado con la hora meta de la tarea.</p>
          </div>
        </div>
        {rows.length === 0 ? (
          <div className="empty-list"><Target size={25} /><p>No hay tareas con hora meta en este periodo.{withoutGoal > 0 && " " + (withoutGoal === 1 ? "1 tarea no tiene" : withoutGoal + " tareas no tienen") + " hora meta."}</p></div>
        ) : <AnalysisTable rows={rows} now={now} edit={edit} />}
      </section>
    </div>
  );
}

function DeviationChart({ rows, now }: { rows: AnalysisRow[]; now: number }) {
  const shown = [...rows].sort((a, b) => b.task.finishedAt! - a.task.finishedAt!).slice(0, chartLimit).sort((a, b) => a.delta - b.delta);
  const scale = niceScale(Math.max(1, ...shown.map(({ delta }) => Math.abs(delta))));
  return (
    <section className="card deviation-card" aria-labelledby="deviation-heading">
      <div className="analysis-card-heading">
        <div>
          <h2 id="deviation-heading">Terminación frente a la hora meta</h2>
          <p>{rows.length > chartLimit ? "Las " + chartLimit + " terminadas más recientes del periodo." : "Tareas terminadas del periodo."} El valor completo de cada una está en la tabla.</p>
        </div>
        {shown.length > 0 && (
          <div className="deviation-legend" aria-label="Leyenda">
            <span><i className="early" />Antes de la meta</span>
            <span><i className="late" />Después de la meta</span>
          </div>
        )}
      </div>
      {shown.length === 0 ? (
        <div className="empty-list"><CheckCircle2 size={25} /><p>Termina tareas con hora meta para ver cuánto antes o después las completas.</p></div>
      ) : (
        <div className="deviation-chart">
          {shown.map((row) => {
            const width = Math.abs(row.delta) / scale * 50;
            const side = row.delta < 0 ? "early" : "late";
            const summary = row.task.title + ": " + resultLabel(row).toLowerCase() + ". Meta " + goalLabel(row.goal, now) + ", terminada " + goalLabel(row.task.finishedAt!, now) + ".";
            return (
              <div className="deviation-row" key={row.task.id} tabIndex={0} aria-label={summary}>
                <span className="deviation-label" aria-hidden="true">{row.task.title}</span>
                <span className="deviation-track" aria-hidden="true">
                  {row.delta !== 0 && <span className={"deviation-bar " + side} style={{ width: width + "%", [side === "early" ? "right" : "left"]: "50%" }} />}
                </span>
                <span className="deviation-value" aria-hidden="true">{row.delta === 0 ? "En la meta" : (row.delta < 0 ? "−" : "+") + span(row.delta)}</span>
                <span className="deviation-tooltip" aria-hidden="true">
                  <strong>{row.task.title}</strong>
                  <span>Meta: {goalLabel(row.goal, now)}</span>
                  <span>Terminada: {goalLabel(row.task.finishedAt!, now)}</span>
                  <span>{resultLabel(row)}</span>
                </span>
              </div>
            );
          })}
          <div className="deviation-axis" aria-hidden="true">
            <span />
            <span className="deviation-ticks"><span>−{span(scale)}</span><span>Hora meta</span><span>+{span(scale)}</span></span>
            <span />
          </div>
        </div>
      )}
    </section>
  );
}

function AnalysisTable({ rows, now, edit }: { rows: AnalysisRow[]; now: number; edit: (id: string) => void }) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) => setExpanded((current) => {
    const next = new Set(current);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  return (
    <table className="task-table analysis-table">
      <thead><tr>
        <th scope="col">Tarea</th><th scope="col">Hora meta</th><th scope="col">Último cambio de estado</th><th scope="col">Resultado</th>
        <th scope="col"><span className="sr-only">Historial</span></th>
      </tr></thead>
      <tbody>{rows.map((row) => {
        const last = row.history.at(-1)!;
        const open = expanded.has(row.task.id);
        const panelId = "history-" + row.task.id;
        return (
          <Fragment key={row.task.id}>
            <tr className={open ? "expanded" : undefined}>
              <td><button className="task-title" onClick={() => edit(row.task.id)}><span className="task-title-text"><strong>{row.task.title}</strong><TaskSubtitle task={row.task} /></span></button></td>
              <td className="table-goal"><span><Clock3 size={14} aria-hidden="true" />{goalLabel(row.goal, now)}</span></td>
              <td className="analysis-last">
                <span className={"task-status " + last.status}><i />{statusLabels[last.status]}</span>
                <small>{goalLabel(last.at, now)} · {relativeToGoal(Math.round((last.at - row.goal) / minute))}</small>
              </td>
              <td><span className={"outcome " + row.outcome}>{outcomeLabels[row.outcome]}</span><small className="outcome-detail">{resultLabel(row)}</small></td>
              <td>
                <button className="icon-button history-toggle" aria-expanded={open} aria-controls={open ? panelId : undefined}
                  title={open ? "Ocultar historial" : "Ver historial"} aria-label={(open ? "Ocultar" : "Ver") + " historial de estados de " + row.task.title} onClick={() => toggle(row.task.id)}>
                  <History size={15} />{open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                </button>
              </td>
            </tr>
            {open && (
              <tr className="history-row" id={panelId}>
                <td colSpan={5}>
                  <ol className="status-timeline">
                    {row.history.map((change, index) => {
                      const offset = Math.round((change.at - row.goal) / minute);
                      return (
                        <li key={index} className={offset > 0 ? "after-goal" : undefined}>
                          <span className={"task-status " + change.status}><i />{statusLabels[change.status]}</span>
                          <time dateTime={new Date(change.at).toISOString()}>{goalLabel(change.at, now)}</time>
                          <span className="timeline-offset">{relativeToGoal(offset)}</span>
                        </li>
                      );
                    })}
                  </ol>
                </td>
              </tr>
            )}
          </Fragment>
        );
      })}</tbody>
    </table>
  );
}
