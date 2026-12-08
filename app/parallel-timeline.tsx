"use client";

import { Bot, ChartNoAxesGantt, Clock3, Flag, Pause, Play, Square, UserRound } from "lucide-react";
import { useState } from "react";
import { buildTimeline, timelineDay, type TimelineEntry } from "./parallel";
import { clockTime, dayKey, elapsed, isAgentTask, type Session, statusLabels, statusOf, type Task, timerLabel } from "./tasks";

type Track = (id: string, action: "start" | "pause" | "finish") => void;
type Timeline = ReturnType<typeof buildTimeline>;

function intervalLabel(range: Session, day: number) {
  return clockTime(range.start) + " a " + (range.end === day + timelineDay ? "24:00" : clockTime(range.end));
}

export default function ParallelTimeline({ tasks, now, compact = false, date: fixedDate, edit, track }: {
  tasks: Task[]; now: number; compact?: boolean;
  /** Shows this day instead of letting the timeline pick one (the summary passes the day being viewed). */
  date?: string;
  edit: (id: string) => void; track: Track;
}) {
  const [selectedDate, setSelectedDate] = useState("");
  const today = dayKey(now);
  const date = fixedDate ?? (selectedDate || today);
  const model = buildTimeline(tasks, date, now, compact);
  const agentCount = tasks.filter((task) => isAgentTask(task) && task.runningSince !== null).length;
  const awaitingSchedule = model.unscheduled.filter((task) => isAgentTask(task));

  return (
    <section className={"parallel-card card" + (compact ? " compact" : "")} aria-labelledby="parallel-timeline-heading">
      <div className="parallel-header">
        <span className="icon-tile violet parallel-icon"><ChartNoAxesGantt size={21} /></span>
        <div className="parallel-heading">
          <h2 id="parallel-timeline-heading">{compact ? "En paralelo" : "Línea de tiempo"}</h2>
          <p>{compact ? "Tus tareas y las de IA, en el mismo horario" : "Horario de Bogotá (UTC−5)"}</p>
        </div>
        {compact ? (
          <a className="button secondary parallel-cta" href="#paralelo">Ver línea de tiempo</a>
        ) : (
          <div className="parallel-date">
            {date !== today && <button className="button secondary" onClick={() => setSelectedDate("")}>Hoy</button>}
            <input aria-label="Fecha de la línea de tiempo" type="date" value={date} onChange={(event) => setSelectedDate(event.target.value)} />
          </div>
        )}
      </div>

      {(model.entries.length > 0 || agentCount > 0) && (
        <div className="parallel-meta">
          {model.entries.length > 0 && (
            <div className="parallel-legend" aria-label="Leyenda">
              {compact && <><span><i className="legend-personal" />Yo</span><span><i className="legend-agent" />Agente de IA</span></>}
              <span><i className="legend-recorded" />Registrado</span>
              <span><i className="legend-planned" />Previsto</span>
              <span><i className="legend-overlap" />En simultáneo</span>
            </div>
          )}
          {agentCount > 0 && <span className="parallel-live"><i />{agentCount} {agentCount === 1 ? "tarea de IA activa" : "tareas de IA activas"}</span>}
        </div>
      )}

      {model.entries.length > 0 ? (
        <div className="parallel-scroll" tabIndex={compact ? undefined : 0} role="region" aria-label="Línea de tiempo de tareas">
          <div className="parallel-chart" role="group" aria-label="Gráfico horario">
            {model.overlaps.length > 0 && <p className="sr-only">Horarios en simultáneo. {model.overlaps.map((range) => intervalLabel(range, model.day)).join(", ")}.</p>}
            <div className="parallel-grid parallel-axis">
              <span>Tarea</span>
              <div className="parallel-axis-scale" aria-hidden="true">
                {model.ticks.map((time, index) => (
                  <span className={index === 0 ? "start-edge" : index === model.ticks.length - 1 ? "end-edge" : ""} key={time} style={{ left: model.position(time) + "%" }}>
                    {time === model.day + timelineDay ? "24:00" : clockTime(time)}
                  </span>
                ))}
              </div>
              {!compact && <span>Acciones</span>}
            </div>
            {([false, true] as const).map((agent) => {
              const entries = model.entries.filter(({ task }) => isAgentTask(task) === agent);
              if (!entries.length) return null;
              const Icon = agent ? Bot : UserRound;
              return (
                <div key={String(agent)} className={"parallel-lane " + (agent ? "agent" : "personal")} role="group" aria-label={agent ? "Agentes de IA" : "Tareas personales"}>
                  {!compact && <div className="parallel-lane-title"><Icon size={16} />{agent ? "Agentes de IA" : "Yo"}</div>}
                  {entries.map((entry) => <TimelineRow key={entry.task.id} entry={entry} model={model} now={now} edit={edit} track={track} compact={compact} />)}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="parallel-empty">
          <Clock3 size={19} />
          <p>{compact ? "Asigna una tarea a un agente de IA, inicia su cronómetro o ponle un horario para verla aquí." : "Aún no hay tareas ubicadas en este día. Puedes fijar un horario o iniciar el cronómetro."}</p>
        </div>
      )}

      {compact && awaitingSchedule.length > 0 && (
        <div className="parallel-unscheduled-mini">
          <Bot size={16} />
          <span>IA sin horario</span>
          {awaitingSchedule.slice(0, 2).map((task) => <button key={task.id} onClick={() => edit(task.id)}>{task.title}</button>)}
          {awaitingSchedule.length > 2 && <span>+{awaitingSchedule.length - 2}</span>}
        </div>
      )}

      {!compact && model.unscheduled.length > 0 && (
        <div className="parallel-unscheduled">
          <h3>Pendientes sin horario</h3>
          {model.unscheduled.map((task) => (
            <div className={"parallel-unscheduled-row " + (isAgentTask(task) ? "agent" : "personal")} key={task.id}>
              <TaskLabel task={task} edit={edit} compact={false} />
              <TaskActions task={task} track={track} />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function TaskLabel({ task, edit, compact, now }: { task: Task; edit: (id: string) => void; compact: boolean; now?: number }) {
  const agent = isAgentTask(task);
  const Icon = agent ? Bot : UserRound;
  const status = statusLabels[statusOf(task)];
  return (
    <button className="parallel-task" onClick={() => edit(task.id)} title={"Editar " + task.title}>
      <span className="parallel-task-icon"><Icon size={compact ? 14 : 16} /></span>
      <span className="parallel-task-label"><strong>{task.title}</strong><small>{compact ? (agent ? "Agente de IA" : "Yo") : status}{!compact && now !== undefined && task.runningSince !== null && " · " + timerLabel(elapsed(task, now))}</small></span>
    </button>
  );
}

function TimelineRow({ entry, model, now, edit, track, compact }: {
  entry: TimelineEntry; model: Timeline; now: number; edit: (id: string) => void; track: Track; compact: boolean;
}) {
  const { task, recorded, planned, startMarker, goalMarker } = entry;
  const position = (time: number) => model.position(time) + "%";
  const geometry = (interval: Session) => ({
    left: position(interval.start),
    width: model.position(interval.end) - model.position(interval.start) + "%",
  });
  return (
    <div className="parallel-grid parallel-row">
      <TaskLabel task={task} edit={edit} compact={compact} now={model.today ? now : undefined} />
      <div className="parallel-track">
        <div className="parallel-drawing" aria-hidden="true">
          {model.overlaps.map((range) => <i className="parallel-band" key={range.start} style={geometry(range)} />)}
          {model.ticks.slice(1, -1).map((time) => <i className="parallel-tick-line" key={time} style={{ left: position(time) }} />)}
          {planned && <span className="parallel-bar planned" title={"Previsto " + intervalLabel(planned, model.day)} style={geometry(planned)} />}
          {recorded.map((range, index) => <span className="parallel-bar recorded" key={index} title={"Registrado " + intervalLabel(range, model.day)} style={geometry(range)} />)}
          {startMarker !== null && <span className="parallel-point" title={"Inicio previsto " + clockTime(startMarker)} style={{ left: position(startMarker) }} />}
          {goalMarker !== null && <span className="parallel-goal" title={"Hora meta " + clockTime(goalMarker)} style={{ left: position(goalMarker) }}><Flag size={13} /></span>}
          {model.nowInRange && <i className="parallel-now" title={"Ahora " + clockTime(now)} style={{ left: position(now) }} />}
        </div>
        <span className="sr-only">
          {recorded.map((range) => "Registrado " + intervalLabel(range, model.day) + ". ")}
          {planned && "Previsto " + intervalLabel(planned, model.day) + ". "}
          {startMarker !== null && "Inicio previsto " + clockTime(startMarker) + ". "}
          {goalMarker !== null && "Hora meta " + clockTime(goalMarker) + "."}
        </span>
      </div>
      {!compact && <TaskActions task={task} track={track} />}
    </div>
  );
}

function TaskActions({ task, track }: { task: Task; track: Track }) {
  if (task.finishedAt !== null) return <div className="parallel-actions" />;
  const running = task.runningSince !== null;
  const playLabel = running ? "Pausar" : task.startedAt !== null ? "Reanudar" : "Iniciar";
  const Icon = running ? Pause : Play;
  return (
    <div className="parallel-actions">
      <button className={"icon-button parallel-action " + (running ? "is-running" : "")} title={playLabel + " tarea"} aria-label={playLabel + " " + task.title} onClick={() => track(task.id, running ? "pause" : "start")}><Icon size={15} fill="currentColor" /></button>
      {task.startedAt !== null && <button className="icon-button parallel-action" title="Terminar tarea" aria-label={"Terminar " + task.title} onClick={() => track(task.id, "finish")}><Square size={13} fill="currentColor" /></button>}
    </div>
  );
}
