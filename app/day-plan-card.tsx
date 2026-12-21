"use client";

import { AlertTriangle, ArrowRight, Clock3, Compass, ListOrdered, Play, Plus, Telescope } from "lucide-react";
import type { PlanTask } from "./ai";
import AIPanel from "./ai-panel";
import { ClientTag } from "./client-ui";
import { dayWord, tasksForDay } from "./day";
import type { DayOrder } from "./day-order";
import { type DaySuggestion, dayPlanPayload, suggestionTask } from "./day-plan";
import type { Findings } from "./patterns";
import { clockTime, dayKey, durationLabel, fromLocalTime, type Task, type TaskFields } from "./tasks";

const minute = 60_000;
const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

function Suggestion({ item, add, open }: { item: DaySuggestion; add: (fields: TaskFields) => void; open: (id: string) => void }) {
  const fields = item.draft && suggestionTask(item);
  return (
    <li>
      <span className="plan-time">{item.start === null ? "—" : clockTime(item.start)}</span>
      <span className="plan-body">
        <strong>{item.title}</strong>
        <span className="plan-meta">
          {item.draft?.client && <ClientTag name={item.draft.client} />}
          <span><Clock3 size={12} aria-hidden="true" />{durationLabel(item.minutes)}</span>
        </span>
        <span className="plan-why">{item.why}</span>
        <span className="plan-check">Para comprobarlo: {item.check}</span>
      </span>
      {fields
        ? <button className="button primary plan-add" onClick={() => add(fields)}><Plus size={14} aria-hidden="true" />Añadir</button>
        : item.taskId && <button className="button secondary plan-add" onClick={() => open(item.taskId!)}>Ver tarea<ArrowRight size={13} aria-hidden="true" /></button>}
    </li>
  );
}

/** The open tasks of the day in the order to do them, with the reason for each place. */
function Order({ order, today, open, start }: { order: DayOrder; today: boolean; open: (id: string) => void; start: (id: string) => void }) {
  const first = order.steps.find((step) => step.kind !== "fixed" && step.kind !== "continue");
  return (
    <>
      <h3 className="ai-subtitle"><ListOrdered size={14} aria-hidden="true" />Orden sugerido</h3>
      <ol className="plan-list order-list">
        {order.steps.map((step, index) => (
          <li key={step.taskId} className={step.kind === "fixed" ? "fixed" : undefined}>
            <span className="plan-time"><span className="order-number">{index + 1}</span>{clockTime(step.start)}</span>
            <span className="plan-body">
              <strong>{step.title}</strong>
              <span className="plan-meta">
                {step.client && <ClientTag name={step.client} />}
                <span><Clock3 size={12} aria-hidden="true" />{durationLabel(step.minutes)}</span>
              </span>
              <span className="plan-why">{step.reasons.slice(0, 3).join(" · ")}</span>
              {step.warning && <span className="order-warning"><AlertTriangle size={12} aria-hidden="true" />{step.warning}</span>}
            </span>
            {today && step === first
              ? <button className="button primary plan-add" onClick={() => start(step.taskId)}><Play size={13} aria-hidden="true" />Empezar</button>
              : <button className="button secondary plan-add" onClick={() => open(step.taskId)}>Ver<ArrowRight size={13} aria-hidden="true" /></button>}
          </li>
        ))}
      </ol>
      {order.later.length > 0 && (
        <p className="order-later">No caben hoy: {order.later.map((item, index) => (
          <span key={item.taskId}>{index > 0 && ", "}<button className="link-button" onClick={() => open(item.taskId)}>{item.title}</button></span>
        ))}</p>
      )}
      {order.notes.map((note) => <p key={note} className="order-note">{note}</p>)}
    </>
  );
}

/**
 * Systemic tasks for the day being viewed: what already works, changes to the system that the history points to,
 * and (with ChatGPT) new ideas from the user's context. Nothing is created until the user adds it.
 */
export default function DayPlanCard({ suggestions, order, tasks, findings, date, now, add, open, start }: {
  suggestions: DaySuggestion[]; order: DayOrder; tasks: Task[]; findings: Findings; date: string; now: number;
  add: (fields: TaskFields) => void; open: (id: string) => void; start: (id: string) => void;
}) {
  const works = suggestions.filter((item) => item.group === "works");
  const beyond = suggestions.filter((item) => item.group === "beyond");
  const word = dayWord(date, now);
  const dayTitles = new Set(tasksForDay(tasks, date, now).map((task) => plain(task.title)));
  const addPlanTask = (task: PlanTask) => {
    const start = task.start ? fromLocalTime(date, task.start) : null;
    const minutes = task.minutes ?? 30;
    add({
      title: task.title, client: task.client, category: task.category,
      description: "Sugerida por Pulso con IA. " + task.why + (task.check ? " Para comprobarlo: " + task.check : ""),
      goal: start === null ? null : start + minutes * minute, effort: minutes, recurring: false, execution: "personal",
      plannedStart: start, subtasks: [], quality: null, reward: "auto",
    });
  };
  // Only the day and the context matter: adding a proposed task must not make the answer look out of date.
  const signature = JSON.stringify([date, findings.workDays]);

  return (
    <section className="card day-plan" aria-labelledby="day-plan-heading">
      <div className="system-insights-heading">
        <span className="icon-tile indigo"><Compass size={18} /></span>
        <div>
          <h2 id="day-plan-heading">Tareas sistémicas para {word}</h2>
          <p>Pulso ordena tus tareas y arma el día con lo que tu historial dice que te funciona y con cambios al sistema que todavía no haces. Añade solo las que quieras.</p>
        </div>
      </div>
      {order.steps.length > 0 && <Order order={order} today={date === dayKey(now)} open={open} start={start} />}
      {suggestions.length === 0 && (
        <p className="ai-empty">No hay tareas nuevas que sugerir para {word}: lo que te funciona ya está en la agenda. Pide ideas nuevas a la IA aquí abajo.</p>
      )}
      {works.length > 0 && (
        <>
          <h3 className="ai-subtitle">Lo que ya te funciona</h3>
          <ul className="plan-list">{works.map((item) => <Suggestion key={item.id} item={item} add={add} open={open} />)}</ul>
        </>
      )}
      {beyond.length > 0 && (
        <>
          <h3 className="ai-subtitle"><Telescope size={14} aria-hidden="true" />Más allá de tu rutina</h3>
          <ul className="plan-list">{beyond.map((item) => <Suggestion key={item.id} item={item} add={add} open={open} />)}</ul>
        </>
      )}
      <AIPanel kind="plan" cacheKey={"plan:" + date} compact auto
        title="Ideas nuevas con IA"
        description="ChatGPT cruza tu contexto, tus patrones y tus clientes para proponer tareas que no salen de tu historial."
        build={() => dayPlanPayload(tasks, date, now, findings, suggestions)} signature={signature} tasks={tasks} now={now} open={open}
        minutesLabel="Tiempo sugerido" addTask={addPlanTask} isAdded={(task) => dayTitles.has(plain(task.title))} />
    </section>
  );
}
