"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle, ArrowRight, ChevronDown, ChevronUp, Clock3, Compass, GripVertical, ListOrdered, Lock, Play, Plus, RotateCcw, Telescope, ThumbsDown,
} from "lucide-react";
import type { PlanTask } from "./ai";
import AIPanel from "./ai-panel";
import { ClientTag } from "./client-ui";
import { dayWord, tasksForDay } from "./day";
import { armText, type Learned, MIN_FACTOR } from "./learning";
import { type DayOrder, moveInOrder, type OrderStep } from "./day-order";
import { type DaySuggestion, dayPlanPayload, suggestionTask } from "./day-plan";
import type { Findings } from "./patterns";
import { clockTime, dayKey, durationLabel, fromLocalTime, type Task, type TaskFields } from "./tasks";

const minute = 60_000;
const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

/** A proposal: nothing is created until the user presses Añadir. */
function Suggestion({ item, add, open, dismiss }: { item: DaySuggestion; add: (fields: TaskFields, item: DaySuggestion) => void; open: (id: string) => void; dismiss: (item: DaySuggestion) => void }) {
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
        ? <span className="plan-answer">
            <button className="button primary plan-add" onClick={() => add(fields, item)}><Plus size={14} aria-hidden="true" />Añadir</button>
            <button className="icon-button" onClick={() => dismiss(item)} aria-label={"No me sirve: " + item.title} title="No me sirve"><ThumbsDown size={15} /></button>
          </span>
        : item.taskId && <button className="button secondary plan-add" onClick={() => open(item.taskId!)}>Ver tarea<ArrowRight size={13} aria-hidden="true" /></button>}
    </li>
  );
}

/**
 * The open tasks of the day in the order to do them, with the reason for each place.
 * The user can drag a task or use its arrows to change the order; tasks held at their own time stay there.
 */
export function DayOrderCard({ order, date, now, open, start, reorder }: {
  order: DayOrder; date: string; now: number; open: (id: string) => void; start: (id: string) => void;
  /** Saves the user's order for the day; null goes back to the suggested one. */
  reorder: (ids: string[] | null) => void;
}) {
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  if (!order.steps.length && !order.later.length) return null;
  const word = dayWord(date, now);
  const today = date === dayKey(now);
  const first = order.steps.find((step) => !step.fixed && step.kind !== "continue");
  // What can move, in the order shown; tasks that do not fit today keep their place after them.
  const movable = [...order.steps.filter((step) => !step.fixed).map((step) => step.taskId), ...order.later.map((item) => item.taskId)];
  const move = (id: string, to: number) => {
    const ids = to >= 0 && to < movable.length ? moveInOrder(movable, id, movable[to]) : null;
    if (ids) reorder(ids);
  };
  const drop = (target: string) => {
    if (dragging && dragging !== target) move(dragging, movable.indexOf(target));
    setDragging(null);
    setOver(null);
  };

  const row = (step: OrderStep, index: number) => {
    const position = movable.indexOf(step.taskId);
    const canMove = !step.fixed;
    const classes = [step.fixed ? "fixed" : "", dragging === step.taskId ? "dragging" : "", over === step.taskId && dragging !== step.taskId ? "drop-target" : ""]
      .filter(Boolean).join(" ");
    return (
      <li key={step.taskId} className={classes || undefined} draggable={canMove}
        onDragStart={canMove ? (event) => { setDragging(step.taskId); event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", step.taskId); } : undefined}
        onDragOver={canMove && dragging ? (event) => { event.preventDefault(); event.dataTransfer.dropEffect = "move"; setOver(step.taskId); } : undefined}
        onDrop={canMove ? (event) => { event.preventDefault(); drop(step.taskId); } : undefined}
        onDragEnd={() => { setDragging(null); setOver(null); }}>
        <span className="order-handle" aria-hidden="true" title={canMove ? "Arrastra para cambiar el orden" : "Tiene hora fija: cambia su hora para moverla"}>
          {canMove ? <GripVertical size={15} /> : <Lock size={13} />}
        </span>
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
        <span className="order-actions">
          {canMove && (
            <span className="order-move">
              <button className="icon-button" disabled={position <= 0} onClick={() => move(step.taskId, position - 1)}
                aria-label={"Subir " + step.title} title="Subir"><ChevronUp size={16} /></button>
              <button className="icon-button" disabled={position >= movable.length - 1} onClick={() => move(step.taskId, position + 1)}
                aria-label={"Bajar " + step.title} title="Bajar"><ChevronDown size={16} /></button>
            </span>
          )}
          {today && step === first
            ? <button className="button primary plan-add" onClick={() => start(step.taskId)}><Play size={13} aria-hidden="true" />Empezar</button>
            : <button className="button secondary plan-add" onClick={() => open(step.taskId)}>Ver<ArrowRight size={13} aria-hidden="true" /></button>}
        </span>
      </li>
    );
  };

  return (
    <section className="card day-plan day-order" aria-labelledby="day-order-heading">
      <div className="system-insights-heading">
        <span className="icon-tile indigo"><ListOrdered size={18} /></span>
        <div>
          <h2 id="day-order-heading">Orden de tus tareas para {word}</h2>
          <p>{order.custom
            ? "Sigues el orden que elegiste. Pulso recalcula las horas y te avisa si una tarea no llega a su meta."
            : "Pulso propone este orden. Arrastra una tarea o usa sus flechas para cambiarlo; las de hora fija se quedan en su hora."}</p>
        </div>
        {order.custom && (
          <button className="button secondary order-reset" onClick={() => reorder(null)}><RotateCcw size={14} aria-hidden="true" />Volver al sugerido</button>
        )}
      </div>
      <ol className="plan-list order-list">{order.steps.map(row)}</ol>
      {order.later.length > 0 && (
        <p className="order-later">No caben {word}: {order.later.map((item, index) => (
          <span key={item.taskId}>{index > 0 && ", "}<button className="link-button" onClick={() => open(item.taskId)}>{item.title}</button></span>
        ))}</p>
      )}
      {order.notes.map((note) => <p key={note} className="order-note">{note}</p>)}
    </section>
  );
}

/**
 * Systemic tasks proposed for the day being viewed: what already works, changes to the system that the history points to,
 * and (with ChatGPT) new ideas from the user's context. They are only proposals: nothing is created until the user adds it.
 */
export default function DayPlanCard({ suggestions, tasks, findings, date, now, add, open, learned, shown, dismiss }: {
  suggestions: DaySuggestion[]; tasks: Task[]; findings: Findings; date: string; now: number;
  /** item: the suggestion it comes from; the ideas of the AI have none. */
  add: (fields: TaskFields, item?: DaySuggestion) => void; open: (id: string) => void;
  learned: Learned; shown: (items: DaySuggestion[]) => void; dismiss: (item: DaySuggestion) => void;
}) {
  const word = dayWord(date, now);
  const dayTasks = tasksForDay(tasks, date, now);
  const dayIds = new Set(dayTasks.map((task) => task.id));
  // Advice about a task already in the day belongs to the order above, not to the proposals.
  const proposals = suggestions.filter((item) => !(item.taskId && dayIds.has(item.taskId)));
  const works = proposals.filter((item) => item.group === "works");
  const beyond = proposals.filter((item) => item.group === "beyond");
  // Only what you saw on its own day teaches something.
  const offered = date === dayKey(now) ? proposals.filter((item) => item.draft) : [];
  useEffect(() => {
    if (offered.length) shown(offered);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, offered.map(({ id }) => id).join("|")]);
  const dayTitles = new Set(dayTasks.map((task) => plain(task.title)));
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
          <h2 id="day-plan-heading">Tareas sistémicas sugeridas para {word}</h2>
          <p>Propuestas a partir de lo que tu historial dice que te funciona y de cambios al sistema que todavía no haces. No se crean solas: añade solo las que quieras.</p>
        </div>
      </div>
      {proposals.length === 0 && (
        <p className="ai-empty">No hay tareas nuevas que proponer para {word}: lo que te funciona ya está en la agenda. Pide ideas nuevas a la IA aquí abajo.</p>
      )}
      {works.length > 0 && (
        <>
          <h3 className="ai-subtitle">Lo que ya te funciona</h3>
          <ul className="plan-list">{works.map((item) => <Suggestion key={item.id} item={item} add={add} open={open} dismiss={dismiss} />)}</ul>
        </>
      )}
      {beyond.length > 0 && (
        <>
          <h3 className="ai-subtitle"><Telescope size={14} aria-hidden="true" />Más allá de tu rutina</h3>
          <ul className="plan-list">{beyond.map((item) => <Suggestion key={item.id} item={item} add={add} open={open} dismiss={dismiss} />)}</ul>
        </>
      )}
      {learned.arms.length > 0 && (
        <details className="plan-learned">
          <summary>Lo que Pulso aprendió de tus respuestas</summary>
          <p>Lo que haces aparece antes. Lo que rechazas o dejas pasar muchas veces deja de salir y vuelve más adelante, por si cambiaste. Se calcula en la app, sin usar IA.</p>
          <ul>{learned.arms.slice(0, 12).map((arm) => <li key={arm.arm}><strong>{arm.title}</strong> {armText(arm)} · {arm.factor >= 1.1 ? "sube" : arm.factor < MIN_FACTOR ? "en pausa" : arm.factor <= 0.9 ? "baja" : "igual"}</li>)}</ul>
        </details>
      )}
      <AIPanel kind="plan" cacheKey={"plan:" + date} compact auto
        title="Ideas nuevas con IA"
        description="ChatGPT cruza tu contexto, tus patrones y tus clientes para proponer tareas que no salen de tu historial."
        build={() => dayPlanPayload(tasks, date, now, findings, suggestions, learned)} signature={signature} tasks={tasks} now={now} open={open}
        minutesLabel="Tiempo sugerido" addTask={addPlanTask} isAdded={(task) => dayTitles.has(plain(task.title))} />
    </section>
  );
}
