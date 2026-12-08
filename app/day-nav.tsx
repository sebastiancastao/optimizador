"use client";

import { AlertTriangle, CalendarCheck, CalendarDays, ChevronLeft, ChevronRight, Clock3, Flag } from "lucide-react";
import AIPanel from "./ai-panel";
import { ClientDot } from "./client-ui";
import { DAY, dayPayload, dayWord, focusOnDay, longDay, shiftDay, tasksForDay } from "./day";
import { weekdayOf } from "./productivity";
import { clientOf, clockTime, dayKey, durationLabel, fromLocalTime, goalLabel, isAgentTask, statusLabels, statusOf, type Task } from "./tasks";

export type DayScope = "day" | "all";
const minute = 60_000;
const weekdayInitials = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];

/** Picks the day whose tasks are shown: arrows, a week strip with the task count of each day, and a date field. */
export function DayNav({ date, now, tasks, setDate, scope, setScope }: {
  date: string; now: number; tasks: Task[]; setDate: (date: string) => void;
  /** Without these, the view always shows one day. */
  scope?: DayScope; setScope?: (scope: DayScope) => void;
}) {
  const today = dayKey(now);
  const byDay = scope !== "all";
  const monday = shiftDay(date, -weekdayOf(fromLocalTime(date) + DAY / 2));
  const week = Array.from({ length: 7 }, (_, index) => shiftDay(monday, index));

  return (
    <section className="day-nav card" aria-label="Elegir día">
      <div className="day-nav-top">
        {setScope && (
          <div className="range-filter" role="group" aria-label="Qué tareas mostrar">
            <button aria-pressed={byDay} onClick={() => setScope("day")}><CalendarDays size={14} />Por día</button>
            <button aria-pressed={!byDay} onClick={() => setScope("all")}>Todas las tareas</button>
          </div>
        )}
        {byDay && (
          <div className="day-nav-controls">
            <button className="icon-button" aria-label="Día anterior" title="Día anterior" onClick={() => setDate(shiftDay(date, -1))}><ChevronLeft size={18} /></button>
            <strong className="day-nav-label" aria-live="polite">{date === today ? "Hoy · " : ""}{longDay(date)}</strong>
            <button className="icon-button" aria-label="Día siguiente" title="Día siguiente" onClick={() => setDate(shiftDay(date, 1))}><ChevronRight size={18} /></button>
            {date !== today && <button className="button secondary day-today" onClick={() => setDate(today)}>Hoy</button>}
            <input className="day-input" aria-label="Ir a una fecha" type="date" value={date} onChange={(event) => event.target.value && setDate(event.target.value)} />
          </div>
        )}
      </div>
      {byDay && (
        <div className="week-strip" role="group" aria-label="Días de la semana">
          {week.map((day, index) => {
            const count = tasksForDay(tasks, day, now).length;
            const label = weekdayInitials[index] + " " + Number(day.slice(8)) + ": " + count + (count === 1 ? " tarea" : " tareas") + (day === today ? " (hoy)" : "");
            return (
              <button key={day} className={"week-day" + (day === today ? " today" : "")} aria-pressed={day === date} aria-label={label} onClick={() => setDate(day)}>
                <span>{weekdayInitials[index]}</span>
                <strong>{Number(day.slice(8))}</strong>
                <small>{count ? count : "·"}</small>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

/** Progress of the day, its upcoming goals and the ChatGPT summary. */
export function DayOverview({ tasks, dayTasks, date, now, edit }: {
  tasks: Task[]; dayTasks: Task[]; date: string; now: number; edit: (id: string) => void;
}) {
  const start = fromLocalTime(date);
  const today = dayKey(now);
  const done = dayTasks.filter((task) => task.finishedAt !== null && task.finishedAt >= start && task.finishedAt < start + DAY);
  const counted = dayTasks.filter((task) => task.finishedAt === null || done.includes(task));
  const progress = counted.length ? done.length / counted.length : 0;
  const focus = Math.round(focusOnDay(tasks, date, now) / minute);
  const planned = counted.filter((task) => !isAgentTask(task)).reduce((sum, task) => sum + (task.effort ?? 0), 0);
  const limit = Math.min(now, start + DAY);
  const open = dayTasks.filter((task) => task.finishedAt === null);
  const overdue = open.filter((task) => task.goal !== null && task.goal < limit);
  const upcoming = open.filter((task) => task.goal !== null).sort((a, b) => a.goal! - b.goal!).slice(0, 5);
  const word = dayWord(date, now);
  const signature = JSON.stringify(dayTasks.map((task) => [task.id, task.title, statusOf(task), task.goal, task.plannedStart, task.effort, task.client]));

  return (
    <div className="day-overview">
      <section className="card day-progress" aria-labelledby="day-progress-heading">
        <div className="analysis-card-heading">
          <div>
            <h2 id="day-progress-heading">Plan {word === "hoy" ? "de hoy" : word.startsWith("el ") ? "del día" : "de " + word}</h2>
            <p>{counted.length === 0 ? "No hay tareas para este día." : done.length + " de " + counted.length + (counted.length === 1 ? " tarea terminada" : " tareas terminadas")}{overdue.length > 0 && " · " + overdue.length + (overdue.length === 1 ? " vencida" : " vencidas")}</p>
          </div>
          <span className="day-percent">{Math.round(progress * 100)}%</span>
        </div>
        <div className="day-bar" role="progressbar" aria-label="Avance del día" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
          <span style={{ width: progress * 100 + "%" }} />
        </div>
        <div className="day-facts">
          <span><Clock3 size={14} aria-hidden="true" />{durationLabel(focus)} registrados</span>
          <span><CalendarCheck size={14} aria-hidden="true" />{planned ? durationLabel(planned) + " previstos" : "Sin tiempo previsto"}</span>
          {planned > 0 && date >= today && <span className={focus > planned ? "over" : undefined}>{focus >= planned ? "Superaste lo previsto" : "Quedan " + durationLabel(planned - focus) + " de trabajo"}</span>}
        </div>
        {upcoming.length > 0 && (
          <>
            <h3 className="day-subtitle"><Flag size={13} aria-hidden="true" />{date === today ? "Próximas metas" : "Metas del día"}</h3>
            <ul className="day-goals">
              {upcoming.map((task) => {
                const late = task.goal! < limit;
                const client = clientOf(task);
                return (
                  <li key={task.id}>
                    <button onClick={() => edit(task.id)}>
                      <time className={late ? "late" : undefined}>{dayKey(task.goal!) === date ? clockTime(task.goal!) : goalLabel(task.goal!, now)}</time>
                      <span className="day-goal-title">{client && <ClientDot name={client} />}{task.title}</span>
                      <small className={late ? "late" : undefined}>{late ? <><AlertTriangle size={11} aria-hidden="true" />Vencida</> : statusLabels[statusOf(task)]}</small>
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </section>
      <AIPanel kind="day" cacheKey={"day:" + date} compact
        title={"Resumen con IA"}
        description={"ChatGPT revisa las tareas " + (word.startsWith("el ") ? "de ese día" : "de " + word) + " y te propone prioridades."}
        build={() => dayPayload(tasks, dayTasks, date, now)} signature={signature} tasks={tasks} now={now} open={edit}
        minutesLabel="Tiempo sugerido" empty={dayTasks.length ? undefined : "Añade tareas a este día para pedir un resumen."} />
    </div>
  );
}
