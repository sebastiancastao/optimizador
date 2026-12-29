import {
  categories, clientOf, clockTime, dayKey, elapsed, fromLocalTime, isAgentTask, personalIntervals, bottleneckText, reworkText, statusLabel, type Task,
} from "./tasks";
import { linkText } from "./projects";

const minute = 60_000;
const hour = 60 * minute;
export const DAY = 24 * hour;

const shortDay = new Intl.DateTimeFormat("es-CO", { timeZone: "America/Bogota", weekday: "long", day: "numeric", month: "long" });
const tinyDay = new Intl.DateTimeFormat("es-CO", { timeZone: "America/Bogota", day: "numeric", month: "short" });

/** Noon of a day, a safe timestamp to format it. */
const noon = (date: string) => fromLocalTime(date) + 12 * hour;

export function shiftDay(date: string, days: number) {
  return dayKey(noon(date) + days * DAY);
}

/** "hoy", "ayer", "mañana" or "el 5 dic." */
export function dayWord(date: string, now: number) {
  const today = dayKey(now);
  if (date === today) return "hoy";
  if (date === shiftDay(today, -1)) return "ayer";
  if (date === shiftDay(today, 1)) return "mañana";
  return "el " + tinyDay.format(noon(date));
}

/** "Resumen de hoy" or "Resumen del lunes, 5 de diciembre". */
export function dayHeading(prefix: string, date: string, now: number) {
  const word = dayWord(date, now);
  return word.startsWith("el ") ? prefix + " del " + shortDay.format(noon(date)) : prefix + " de " + word;
}

export function longDay(date: string) {
  return shortDay.format(noon(date));
}

/** Time logged on the task within the day. */
export function timeOnDay(task: Task, date: string, now: number) {
  const start = fromLocalTime(date);
  return elapsed(task, now, start) - elapsed(task, now, start + DAY);
}

/** Your own time on the day; time on two tasks at once counts once. */
export function focusOnDay(tasks: Task[], date: string, now: number) {
  const start = fromLocalTime(date);
  return personalIntervals(tasks, now, start).reduce((total, interval) => total + Math.max(0, Math.min(interval.end, start + DAY) - interval.start), 0);
}

/**
 * The tasks that belong to a day: what was due, planned, finished or worked on that day,
 * open tasks whose planned window covers it, undated tasks created that day,
 * and, for today, every open task that is undated or overdue.
 */
export function tasksForDay(tasks: Task[], date: string, now: number) {
  const start = fromLocalTime(date);
  const end = start + DAY;
  const isToday = date === dayKey(now);
  const within = (time: number | null | undefined) => time != null && time >= start && time < end;
  return tasks.filter((task) => {
    if (within(task.goal) || within(task.plannedStart) || within(task.finishedAt)) return true;
    if (timeOnDay(task, date, now) > 0) return true;
    const undated = task.goal === null && task.plannedStart == null;
    if (undated) return within(task.createdAt) || (isToday && task.finishedAt === null && task.createdAt < end);
    if (task.finishedAt !== null) return false;
    const from = task.plannedStart ?? task.goal!;
    const to = task.goal ?? task.plannedStart!;
    return (from < end && to >= start) || (isToday && to < start);
  });
}

/** The data ChatGPT receives to analyze a day. */
export function dayPayload(tasks: Task[], dayTasks: Task[], date: string, now: number) {
  const today = dayKey(now);
  const start = fromLocalTime(date);
  const minutes = (ms: number) => Math.round(ms / minute);
  const time = (value: number | null | undefined) => value == null ? null : (dayKey(value) === date ? "" : dayKey(value) + " ") + clockTime(value);
  const done = dayTasks.filter((task) => task.finishedAt !== null && task.finishedAt >= start && task.finishedAt < start + DAY);
  return {
    fecha: date,
    momento: date === today ? "hoy, son las " + clockTime(now) : date < today ? "día pasado" : "día futuro",
    resumen: {
      tareas: dayTasks.length,
      terminadas: done.length,
      minutosDeEnfoque: minutes(focusOnDay(tasks, date, now)),
      minutosPrevistos: dayTasks.filter((task) => !isAgentTask(task)).reduce((sum, task) => sum + (task.effort ?? 0), 0),
      vencidas: dayTasks.filter((task) => task.finishedAt === null && task.goal !== null && task.goal < Math.min(now, start + DAY)).length,
    },
    tareas: dayTasks.slice(0, 60).map((task) => {
      const subtasks = task.subtasks ?? [];
      return {
        id: task.id,
        titulo: task.title,
        cliente: clientOf(task),
        ...linkText(task, tasks),
        categoria: categories[task.category],
        quien: isAgentTask(task) ? "agente de IA" : "yo",
        estado: statusLabel(task),
        cuelloDeBotella: bottleneckText(task),
        reproceso: reworkText(task),
        horaMeta: time(task.goal),
        inicioPrevisto: time(task.plannedStart),
        terminada: time(task.finishedAt),
        minutosPrevistos: task.effort,
        minutosRegistradosEnElDia: minutes(timeOnDay(task, date, now)),
        minutosRegistradosEnTotal: minutes(elapsed(task, now)),
        recurrente: task.recurring,
        subtareas: subtasks.length ? subtasks.filter((item) => item.done).length + "/" + subtasks.length : null,
        descripcion: task.description.slice(0, 240) || null,
      };
    }),
  };
}
