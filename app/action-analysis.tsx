"use client";

import { Bot, ChevronDown, ChevronRight, Layers, Play, Repeat, TrendingDown, TrendingUp } from "lucide-react";
import { Fragment, useState } from "react";
import { actionTypeLabels, type ActionGroupStat, type RepeatedAction, minutesIn } from "./actions";
import { ClientDot } from "./client-ui";
import type { Period } from "./productivity";
import { durationLabel, goalLabel, shownStatus, statusLabel, statusOf, type Task } from "./tasks";

const minutes = (value: number) => durationLabel(Math.round(value));
const percent = (share: number) => Math.round(share * 100) + " %";

export function ActionBreakdown({ byType, byCategory }: { byType: ActionGroupStat[]; byCategory: ActionGroupStat[] }) {
  const [by, setBy] = useState<"type" | "category">("type");
  const rows = by === "type" ? byType : byCategory;
  const peak = Math.max(0, ...rows.map((row) => row.minutes));
  return (
    <section className="card insight-card action-card" aria-labelledby="action-types-heading">
      <div className="analysis-card-heading">
        <div>
          <h2 id="action-types-heading">Tiempo por tipo de acción</h2>
          <p>{by === "type" ? "Cada tarea se clasifica por lo que haces en ella (reuniones, correo, informes…) según su nombre y descripción." : "Tus tareas agrupadas por la categoría que elegiste al crearlas."}</p>
        </div>
        <div className="range-filter" role="group" aria-label="Agrupar por">
          <button aria-pressed={by === "type"} onClick={() => setBy("type")}>Tipo de acción</button>
          <button aria-pressed={by === "category"} onClick={() => setBy("category")}>Categoría</button>
        </div>
      </div>
      {rows.length === 0 ? (
        <div className="empty-list"><Layers size={25} /><p>No hay tareas en este periodo.</p></div>
      ) : (
        <ul className="action-list">
          {rows.map((row) => {
            const summary = row.label + ": " + minutes(row.minutes) + " (" + percent(row.share) + " del tiempo), " + row.tasks + (row.tasks === 1 ? " tarea" : " tareas") +
              (row.average !== null ? ", " + minutes(row.average) + " por tarea" : "") + (row.onTime !== null ? ", " + percent(row.onTime) + " a tiempo." : ".");
            return (
              <li key={row.id} tabIndex={0} aria-label={summary}>
                <span className="balance-name" aria-hidden="true"><strong>{row.label}</strong><small>{row.tasks} {row.tasks === 1 ? "tarea" : "tareas"} · {row.finished} {row.finished === 1 ? "terminada" : "terminadas"}{row.agent > 0 && " · " + row.agent + " por IA"}</small></span>
                <span className="balance-track" aria-hidden="true">{row.minutes > 0 && <span className="balance-fill" style={{ width: (peak ? row.minutes / peak : 0) * 100 + "%" }} />}</span>
                <span className="balance-share" aria-hidden="true">{minutes(row.minutes)}<small> · {percent(row.share)}</small></span>
                <span className="action-facts" aria-hidden="true">
                  <span>{row.average === null ? "—" : minutes(row.average)}<small>por tarea</small></span>
                  <span className={row.onTime !== null && row.onTime < 0.6 ? "warn" : undefined}>{row.onTime === null ? "—" : percent(row.onTime)}<small>a tiempo</small></span>
                </span>
                <span className="chart-tooltip" aria-hidden="true">
                  <strong>{row.label}</strong>
                  <span>Tiempo: {minutes(row.minutes)} ({percent(row.share)})</span>
                  <span>Promedio por tarea: {row.average === null ? "sin tiempo registrado" : minutes(row.average)}</span>
                  {row.estimate !== null && <span>Real frente a previsto: {Math.round(row.estimate * 100)} %</span>}
                  <span>A tiempo: {row.onTime === null ? "sin metas terminadas" : percent(row.onTime)}</span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function RepeatedActions({ actions, period, now, edit, start }: {
  actions: RepeatedAction[]; period: Period; now: number; edit: (id: string) => void; start: (id: string) => void;
}) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) => setExpanded((current) => {
    const next = new Set(current);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const potential = actions.reduce((sum, action) => sum + (action.savedPerRun ?? 0) * action.tasks.length, 0);

  return (
    <section className="card analysis-table-card repeated-card" aria-labelledby="repeated-heading">
      <div className="analysis-card-heading">
        <div>
          <h2 id="repeated-heading">Acciones repetidas</h2>
          <p>Tareas con nombres parecidos (sin contar cliente, fechas ni números) o marcadas como recurrentes. Son las mejores candidatas para una plantilla o un agente de IA.</p>
        </div>
        {potential > 0 && <span className="insight-badge"><Bot size={14} aria-hidden="true" />Hasta {minutes(potential)} delegables</span>}
      </div>
      {actions.length === 0 ? (
        <div className="empty-list"><Repeat size={25} /><p>Todavía no hay acciones repetidas en este periodo. Aparecen cuando haces la misma tarea dos veces o la marcas como recurrente.</p></div>
      ) : (
        <table className="task-table repeated-table">
          <thead><tr>
            <th scope="col">Acción</th><th scope="col">Veces</th><th scope="col">Tiempo por vez</th><th scope="col">A tiempo</th><th scope="col">Con IA</th>
            <th scope="col"><span className="sr-only">Acciones</span></th>
          </tr></thead>
          <tbody>{actions.map((action) => {
            const open = expanded.has(action.id);
            const panelId = "repeated-" + action.id;
            const trendText = action.trend === null || Math.abs(action.trend) < 0.1 ? null : action.trend < 0 ? Math.round(-action.trend * 100) + " % más rápido" : Math.round(action.trend * 100) + " % más lento";
            return (
              <Fragment key={action.id}>
                <tr className={open ? "expanded" : undefined}>
                  <td>
                    <button className="task-title" onClick={() => toggle(action.id)} aria-expanded={open} aria-controls={open ? panelId : undefined}>
                      <span className="task-title-text"><strong>{action.label}</strong>
                        <small className="task-subtitle">
                          <span>{actionTypeLabels[action.type]}</span>
                          {action.recurring && <span className="quality-badge link"><Repeat size={11} aria-hidden="true" />Recurrente</span>}
                          {action.clients.slice(0, 3).map((name) => <span key={name} className="repeated-client"><ClientDot name={name} />{name}</span>)}
                          {action.clients.length > 3 && <span>+{action.clients.length - 3}</span>}
                        </small>
                      </span>
                    </button>
                  </td>
                  <td className="repeated-count"><strong>{action.tasks.length}</strong><small>{action.finished} {action.finished === 1 ? "terminada" : "terminadas"}</small></td>
                  <td className="repeated-time">
                    <strong>{action.average === null ? "—" : minutes(action.average)}</strong>
                    <small>{action.planned !== null ? "Previsto " + minutes(action.planned) : minutes(action.minutes) + " en el periodo"}</small>
                    {trendText && <small className={action.trend! < 0 ? "good" : "bad"}>{action.trend! < 0 ? <TrendingDown size={11} aria-hidden="true" /> : <TrendingUp size={11} aria-hidden="true" />}{trendText}</small>}
                  </td>
                  <td>{action.onTime === null ? <span className="muted-value">—</span> : <span className={"outcome " + (action.onTime >= 0.8 ? "onTime" : action.onTime >= 0.5 ? "overdue" : "late")}>{percent(action.onTime)}</span>}</td>
                  <td className="repeated-agent"><strong>{action.savedPerRun === null ? "—" : "~" + minutes(action.savedPerRun) + " por vez"}</strong><small>{action.agent.agent}</small></td>
                  <td>
                    <div className="row-actions">
                      {action.next && statusOf(action.next) !== "running" &&
                        <button className="icon-button row-track" title={"Iniciar «" + action.next.title + "»"} aria-label={"Iniciar " + action.next.title} onClick={() => start(action.next!.id)}><Play size={15} fill="currentColor" /></button>}
                      <button className="icon-button history-toggle" aria-expanded={open} aria-controls={open ? panelId : undefined}
                        title={open ? "Ocultar tareas" : "Ver tareas"} aria-label={(open ? "Ocultar" : "Ver") + " las tareas de " + action.label} onClick={() => toggle(action.id)}>
                        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      </button>
                    </div>
                  </td>
                </tr>
                {open && (
                  <tr className="history-row" id={panelId}>
                    <td colSpan={6}>
                      <ul className="repeated-members">
                        {action.tasks.map((task: Task) => (
                          <li key={task.id}>
                            <button className="link-button" onClick={() => edit(task.id)}>{task.title}</button>
                            <span className={"task-status " + shownStatus(task)}><i />{statusLabel(task)}</span>
                            <small>{goalLabel(task.finishedAt ?? task.goal ?? task.createdAt, now)} · {minutes(minutesIn(task, period, now))} en el periodo</small>
                          </li>
                        ))}
                      </ul>
                      <p className="repeated-hint"><Bot size={13} aria-hidden="true" />{action.agent.agent}: {action.agent.recommendation}</p>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}</tbody>
        </table>
      )}
    </section>
  );
}
