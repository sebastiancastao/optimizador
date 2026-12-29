"use client";

import { Check, ChevronDown, Hourglass, Plus, Target } from "lucide-react";
import { type FormEvent, useState } from "react";
import { bottleneckAdvice, bottleneckStats } from "./bottlenecks";
import type { Period } from "./productivity";
import {
  BOTTLENECK_LOST_LIMIT, BOTTLENECK_NOTE_LIMIT, bottleneckCauses, type BottleneckCause, bottleneckOf, type BottleneckReport, durationLabel, emptyReport, type Task, type TaskFields,
} from "./tasks";

export function BottleneckFields({ value, change, required }: { value: BottleneckReport; change: (value: BottleneckReport) => void; required?: boolean }) {
  return (
    <>
      <label>¿Por qué fue un cuello de botella?<span className="select-wrap">
        <select required={required} value={value.cause ?? ""} onChange={(event) => change({ ...value, cause: (event.target.value || null) as BottleneckCause | null })}>
          <option value="">Elige el motivo</option>
          {Object.entries(bottleneckCauses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select><ChevronDown aria-hidden="true" size={14} /></span></label>
      <label>¿Qué pasó? <span className="optional">(opcional)</span>
        <textarea rows={2} maxLength={BOTTLENECK_NOTE_LIMIT} value={value.note} placeholder="Ej. El cliente tardó tres días en enviar los accesos" onChange={(event) => change({ ...value, note: event.target.value })} /></label>
      <label>Tiempo perdido <span className="optional">(min, opcional)</span>
        <input type="number" min="1" max={BOTTLENECK_LOST_LIMIT} step="1" value={value.lost ?? ""} placeholder="Ej. 45" onChange={(event) => change({ ...value, lost: event.target.value ? Number(event.target.value) : null })} /></label>
    </>
  );
}

/** Asks why, right after the task is marked. Closing it keeps the task as a bottleneck without a cause. */
export function BottleneckForm({ task, save, close }: { task: Task; save: (report: BottleneckReport) => void; close: () => void }) {
  const [report, setReport] = useState<BottleneckReport>(() => bottleneckOf(task) ?? emptyReport);
  return (
    <form className="task-form" onSubmit={(event: FormEvent) => { event.preventDefault(); save(report); }}>
      <p className="dialog-description"><strong>{task.title}</strong><br />Cuenta como terminada. Tu respuesta entra en el análisis.</p>
      <BottleneckFields value={report} change={setReport} required />
      <div className="dialog-footer">
        <button type="button" className="button secondary" onClick={close}>Ahora no</button>
        <button type="submit" className="button primary">Guardar motivo</button>
      </div>
    </form>
  );
}

/** Opens the report from the task list; says the cause once there is one. */
export function BottleneckButton({ task, report }: { task: Task; report: () => void }) {
  const value = bottleneckOf(task);
  if (!value) return null;
  const label = value.cause ? bottleneckCauses[value.cause] : "Reportar motivo";
  return <button className={"bottleneck-report" + (value.cause ? "" : " missing")} title={value.note || label} aria-label={label + ": " + (value.cause ? "editar el motivo de " : "") + task.title} onClick={report}>{label}</button>;
}

const times = (count: number) => count + (count === 1 ? " vez" : " veces");

export function BottleneckAnalysis({ tasks, period, report, add }: {
  tasks: Task[]; period: Period; report: (id: string) => void; add: (fields: TaskFields) => void;
}) {
  const stats = bottleneckStats(tasks, period);
  const advice = bottleneckAdvice(stats);
  // A task being redone keeps its old report in the figures, but it can no longer be edited.
  const link = (task: Task) => tasks.some((item) => item.id === task.id && item.finishedAt === task.finishedAt)
    ? <button className="link-button" onClick={() => report(task.id)}>{task.title}</button> : <span>{task.title} (rehecha)</span>;
  const peak = stats.causes[0]?.tasks.length ?? 0;
  const { bottlenecks, others } = stats.goals;
  const added = advice !== null && tasks.some((task) => task.finishedAt === null && task.title === advice.task.title);
  return (
    <section className="card insight-card" aria-labelledby="bottleneck-heading">
      <div className="analysis-card-heading">
        <div>
          <h2 id="bottleneck-heading">Qué te frenó</h2>
          <p>{stats.tasks.length === 0 ? "Los motivos que reportas al marcar una tarea como cuello de botella."
            : (stats.tasks.length === 1 ? "1 cuello de botella" : stats.tasks.length + " cuellos de botella") + " en " + (stats.finished === 1 ? "1 tarea terminada" : stats.finished + " tareas terminadas") + "."}</p>
        </div>
        {stats.lost > 0 && <span className="insight-badge"><Hourglass size={14} aria-hidden="true" />{durationLabel(stats.lost)} perdidos{stats.lostReports < stats.tasks.length && " en " + stats.lostReports + " de " + stats.tasks.length}</span>}
      </div>
      {stats.tasks.length === 0 ? (
        <div className="empty-list"><Hourglass size={25} /><p>No hay cuellos de botella en este periodo. Cuando una tarea te frene, cambia su estado a «Cuello de botella» y di por qué.</p></div>
      ) : (
        <>
          {stats.causes.length > 0 && (
            <ul className="bottleneck-causes">
              {stats.causes.map((stat) => (
                <li key={stat.cause}>
                  <div className="bottleneck-cause">
                    <strong>{stat.label}</strong>
                    <span className="balance-track" aria-hidden="true"><span className="balance-fill" style={{ width: stat.tasks.length / peak * 100 + "%" }} /></span>
                    <span>{times(stat.tasks.length)}{stat.lost > 0 && <small> · {durationLabel(stat.lost)}</small>}</span>
                  </div>
                  <ul>{stat.tasks.slice(0, 3).map((task) => (
                    <li key={task.id + task.finishedAt}>{link(task)}{bottleneckOf(task)!.note && ": " + bottleneckOf(task)!.note}</li>
                  ))}{stat.tasks.length > 3 && <li>y {stat.tasks.length - 3} más</li>}</ul>
                </li>
              ))}
            </ul>
          )}
          {advice && (
            <div className="balance-focus">
              <Target size={18} aria-hidden="true" />
              <div><strong>{advice.title}</strong><span>{advice.detail}{advice.stat.tasks.length === 1 && " Por ahora es un solo caso: si se repite, será un patrón."}</span><span>Para comprobarlo: {advice.check}</span></div>
              <button className="button secondary" disabled={added} onClick={() => add(remedyFields(advice.task))}>{added ? <><Check size={14} aria-hidden="true" />Añadida</> : <><Plus size={14} aria-hidden="true" />Añadir tarea</>}</button>
            </div>
          )}
          <ul className="bottleneck-facts">
            {bottlenecks.total > 0 && others.total > 0 && <li>Metas a tiempo: {bottlenecks.met} de {bottlenecks.total} en los cuellos de botella y {others.met} de {others.total} en las demás tareas.</li>}
            {stats.client && <li>El cliente con más cuellos de botella es {stats.client.name}: {times(stats.client.count)}.</li>}
            {stats.unreported.length > 0 && <li>Falta el motivo de {stats.unreported.slice(0, 5).map((task, index) => <span key={task.id + task.finishedAt}>{index > 0 && ", "}{link(task)}</span>)}{stats.unreported.length > 5 && " y " + (stats.unreported.length - 5) + " más"}.</li>}
          </ul>
        </>
      )}
    </section>
  );
}

const remedyFields = (task: { title: string; category: Task["category"]; effort: number; description: string }): TaskFields =>
  ({ ...task, client: null, goal: null, recurring: false, execution: "personal", plannedStart: null, subtasks: [], quality: null });
