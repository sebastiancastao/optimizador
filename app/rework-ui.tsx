"use client";

import { Check, ChevronDown, Play, Plus, RotateCcw, Target } from "lucide-react";
import { type FormEvent, useState } from "react";
import type { Period } from "./productivity";
import { reworkAdvice, type ReworkCase, reworkCases, reworkStats } from "./reworks";
import { dayKey, durationLabel, fromLocalTime, goalLabel, isRework, REWORK_LIMIT, REWORK_NOTE_LIMIT, reworkCauses, type ReworkCause, type Task, type TaskFields } from "./tasks";

const times = (count: number) => count + (count === 1 ? " vez" : " veces");
const minutesLabel = (value: number) => durationLabel(Math.round(value));

export type ReworkRequest = { cause: ReworkCause; note: string; goal: number | null };

/** Nothing changes until it is saved: opening a finished task again affects its points and goals. */
export function ReworkForm({ task, now, save, close }: { task: Task; now: number; save: (request: ReworkRequest, start: boolean) => void; close: () => void }) {
  const [cause, setCause] = useState<ReworkCause | "">("");
  const [note, setNote] = useState("");
  const [time, setTime] = useState("");
  const [date, setDate] = useState(dayKey(now));
  const [error, setError] = useState("");
  const full = (task.reworks?.length ?? 0) >= REWORK_LIMIT;
  return (
    <form className="task-form" onSubmit={(event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const goal = time ? fromLocalTime(date, time) : null;
      if (goal !== null && !(goal > Date.now())) return setError("La nueva hora meta debe estar en el futuro.");
      if (cause) save({ cause, note, goal }, (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "start");
    }}>
      <p className="dialog-description"><strong>{task.title}</strong><br />Se abre de nuevo para rehacerla. Su tiempo anterior se conserva y el nuevo se cuenta como reproceso.</p>
      <label>¿Por qué hay que rehacerla?<span className="select-wrap"><select required autoFocus value={cause} onChange={(event) => setCause(event.target.value as ReworkCause)}>
        <option value="">Elige el motivo</option>{Object.entries(reworkCauses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select><ChevronDown aria-hidden="true" size={14} /></span></label>
      <label>¿Qué hay que corregir? <span className="optional">(opcional)</span>
        <textarea rows={2} maxLength={REWORK_NOTE_LIMIT} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Ej. Faltó la sección de precios" /></label>
      <div className="form-grid">
        <label>Nueva hora meta <span className="optional">(opcional)</span><input type="time" value={time} onChange={(event) => { setTime(event.target.value); setError(""); }} /></label>
        <label>Fecha de la meta<input type="date" required={Boolean(time)} value={date} onChange={(event) => { setDate(event.target.value); setError(""); }} /></label>
      </div>
      {error && <div className="form-error" role="alert">{error}</div>}
      {full && <div className="form-error" role="alert">Esta tarea llegó al límite de {REWORK_LIMIT} reprocesos. Crea una tarea nueva.</div>}
      <div className="dialog-footer">
        <button type="button" className="button secondary" onClick={close}>Cancelar</button>
        <button type="submit" className="button secondary" disabled={full}>Dejar pendiente</button>
        <button type="submit" value="start" className="button primary" disabled={full}><Play size={15} />Rehacer ahora</button>
      </div>
    </form>
  );
}

export function ReworkBadge({ task }: { task: Task }) {
  const last = task.reworks?.at(-1);
  if (!last) return null;
  const count = task.reworks!.length;
  return <span className={"quality-badge rework" + (isRework(task) ? " open" : "")} title={reworkCauses[last.cause] + (last.note ? ": " + last.note : "")}>
    <RotateCcw size={11} aria-hidden="true" />{isRework(task) ? "Reproceso" : "Reprocesada"}{count > 1 && " ×" + count}</span>;
}

/** Every round of a task, in its editor. */
export function ReworkHistory({ task, now }: { task: Task; now: number }) {
  const cases = reworkCases(task, now);
  if (!cases.length) return null;
  return (
    <div className="rework-history"><strong>Reprocesos</strong><ol>{cases.map(({ rework, before, minutes, finishedAt }) => (
      <li key={rework.at}>{goalLabel(rework.at, now)} · {reworkCauses[rework.cause]}{rework.note && ": " + rework.note}
        <small>Antes {minutesLabel(before)}, reproceso {minutesLabel(minutes)}{finishedAt === null && " hasta ahora"}. La habías terminado {goalLabel(rework.finishedAt, now)}.</small></li>
    ))}</ol></div>
  );
}

export function ReworkAnalysis({ tasks, period, now, open, add }: { tasks: Task[]; period: Period; now: number; open: (id: string) => void; add: (fields: TaskFields) => void }) {
  const stats = reworkStats(tasks, period, now);
  const advice = reworkAdvice(stats);
  const peak = stats.causes[0]?.cases.length ?? 0;
  const added = advice !== null && tasks.some((task) => task.finishedAt === null && task.title === advice.task.title);
  const caseText = ({ task, rework, minutes, finishedAt }: ReworkCase) => (
    <li key={task.id + rework.at}><button className="link-button" onClick={() => open(task.id)}>{task.title}</button>
      {" · "}{minutes >= 1 ? minutesLabel(minutes) : "sin tiempo registrado"}{finishedAt === null && ", sin terminar"}{rework.note && ". " + rework.note}</li>
  );
  return (
    <section className="card insight-card" aria-labelledby="rework-heading">
      <div className="analysis-card-heading">
        <div>
          <h2 id="rework-heading">Lo que tuviste que rehacer</h2>
          <p>{stats.cases.length ? (stats.cases.length === 1 ? "1 reproceso" : stats.cases.length + " reprocesos") + (stats.open ? ", " + stats.open + " sin terminar" : "") + "." : "Las tareas terminadas que vuelves a abrir, por qué y cuánto tiempo cuestan."}
            {stats.reworked > 0 && " Volvieron " + stats.reworked + " de " + stats.deliveries + " entregas del periodo (" + Math.round(stats.reworked / stats.deliveries * 100) + " %)."}</p>
        </div>
        {stats.minutes >= 1 && <span className="insight-badge"><RotateCcw size={14} aria-hidden="true" />{minutesLabel(stats.minutes)} de reproceso</span>}
      </div>
      {stats.cases.length === 0 ? (
        <div className="empty-list"><RotateCcw size={25} /><p>No hay reprocesos en este periodo. Para rehacer una tarea terminada, cambia su estado a «En reproceso».</p></div>
      ) : (
        <>
          <ul className="bottleneck-causes">{stats.causes.map((stat) => (
            <li key={stat.cause}>
              <div className="bottleneck-cause"><strong>{stat.label}</strong>
                <span className="balance-track" aria-hidden="true"><span className="balance-fill" style={{ width: stat.cases.length / peak * 100 + "%" }} /></span>
                <span>{times(stat.cases.length)}{stat.minutes >= 1 && <small> · {minutesLabel(stat.minutes)}</small>}</span></div>
              <ul>{stat.cases.slice(0, 3).map(caseText)}{stat.cases.length > 3 && <li>y {stat.cases.length - 3} más</li>}</ul>
            </li>
          ))}</ul>
          {advice && (
            <div className="balance-focus"><Target size={18} aria-hidden="true" />
              <div><strong>{advice.title}</strong><span>{advice.detail}{advice.stat.cases.length === 1 && " Por ahora es un solo caso: si se repite, será un patrón."}</span><span>Para comprobarlo: {advice.check}</span></div>
              <button className="button secondary" disabled={added} onClick={() => add({ ...advice.task, client: null, goal: null, recurring: false, execution: "personal", plannedStart: null, subtasks: [], quality: null })}>
                {added ? <><Check size={14} aria-hidden="true" />Añadida</> : <><Plus size={14} aria-hidden="true" />Añadir tarea</>}</button></div>
          )}
          <ul className="bottleneck-facts">
            {stats.agents.deliveries > 0 && stats.own.deliveries > 0 && <li>Se rehicieron {stats.agents.reworked} de {stats.agents.deliveries} entregas de agentes de IA y {stats.own.reworked} de {stats.own.deliveries} tuyas.</li>}
            {stats.client && <li>El cliente con más reprocesos es {stats.client.name}: {times(stats.client.count)}.</li>}
            {stats.repeated.length > 0 && <li>Rehechas más de una vez: {stats.repeated.slice(0, 5).map((task, index) => <span key={task.id}>{index > 0 && ", "}<button className="link-button" onClick={() => open(task.id)}>{task.title}</button> ({task.reworks!.length})</span>)}.</li>}
          </ul>
        </>
      )}
    </section>
  );
}
