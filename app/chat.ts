import type { ChatActivity } from "./ai";
import { live, type Wellbeing } from "./checkins";
import { dayPayload, tasksForDay } from "./day";
import { type Findings, patternsBrief } from "./patterns";
import {
  clientOf, dayKey, elapsed, fromLocalTime, newTask, setFinishTime, setTaskStatus, statusOf, type Task, type TaskFields, trackTask,
} from "./tasks";
import { pointsBalance, wellbeingPayload, wellbeingPoints } from "./wellbeing";
import { historyPayload } from "./wellbeing-history";

const minute = 60_000;

export type ChatMessage = { from: "user" | "pulso"; text: string; at: number };
const CHAT_KEY = "pulso.chat.v1";
const STORED_MESSAGES = 60;
/** Messages sent with each question. The server accepts up to 24. */
const SENT_MESSAGES = 10;
/** The last messages go whole; older ones, only their start. */
const WHOLE_MESSAGES = 4;
export const MESSAGE_LIMIT = 1500;

export function readChat(): ChatMessage[] {
  try {
    const value = JSON.parse(window.localStorage.getItem(CHAT_KEY) ?? "[]") as unknown;
    return Array.isArray(value)
      ? value.filter((item) => item && ["user", "pulso"].includes(item.from) && typeof item.text === "string" && item.text && typeof item.at === "number") : [];
  } catch {
    return [];
  }
}

export function storeChat(messages: ChatMessage[]) {
  try {
    window.localStorage.setItem(CHAT_KEY, JSON.stringify(messages.slice(-STORED_MESSAGES)));
  } catch {
    // The conversation continues; it is just not kept for the next visit.
  }
}

/** What ChatGPT needs to know to answer: your day, your state, your habits and the conversation. */
export function chatPayload(messages: ChatMessage[], tasks: Task[], wellbeing: Wellbeing | undefined, context: string, findings: Findings, now: number, knowledge: object | null = null) {
  const today = dayKey(now);
  const checkins = live(wellbeing, "checkins");
  const { fecha, momento, resumen, tareas } = dayPayload(tasks, tasksForDay(tasks, today, now), today, now);
  return {
    fecha, momento, resumen, tareas,
    contextoDelUsuario: context || null,
    bienestar: { ...wellbeingPayload(tasks, wellbeing, now), ...historyPayload(tasks, checkins, live(wellbeing, "memories"), now) },
    patrones: patternsBrief(findings, 6),
    ...(knowledge ? { conocimiento: knowledge } : {}),
    puntosDisponibles: pointsBalance(tasks, wellbeing, wellbeingPoints(tasks, checkins, now)).available,
    mensajes: messages.slice(-SENT_MESSAGES).map(({ from, text }, index, sent) => ({ de: from === "user" ? "usuario" : "pulso", texto: text.slice(0, index < sent.length - WHOLE_MESSAGES ? 300 : 2000) })),
  };
}

export type AppliedActivity = { taskId: string; label: string };

function fieldsOf(activity: ChatActivity): TaskFields {
  return {
    title: activity.title, client: activity.client, category: activity.category, description: "", goal: null,
    effort: activity.state === "planned" ? activity.minutes : null, recurring: false, execution: "personal",
  };
}

/** A task to propose, not one you already did. */
export const plannedFields = fieldsOf;

/** Records what you said you did or are doing. Planned activities are left out: you decide whether to add them. */
export function applyActivities(tasks: Task[], activities: ChatActivity[], now: number): { tasks: Task[]; applied: AppliedActivity[] } {
  let next = tasks;
  const applied: AppliedActivity[] = [];
  for (const activity of activities) {
    if (activity.state === "planned") continue;
    const known = activity.taskId ? next.find((task) => task.id === activity.taskId) : undefined;
    if (known && (known.finishedAt !== null || (activity.state === "doing" && known.runningSince !== null))) continue;

    const said = activity.ended ? fromLocalTime(dayKey(now), activity.ended) : now;
    const end = said <= now ? said : now;
    const start = end - (activity.minutes ?? 0) * minute;
    const base = known ?? { ...newTask(fieldsOf(activity), now), createdAt: Math.min(now, start) };
    if (!known) next = [base, ...next];

    if (activity.state === "doing") {
      next = trackTask(next, base.id, "start", now);
      // «Llevo 40 minutos con esto»: a new task starts when you did.
      if (!known && activity.minutes) next = next.map((task) => task.id === base.id ? { ...task, startedAt: start, runningSince: start } : task);
    } else {
      // Time you already logged with the timer is not added twice.
      const logged = elapsed(base, now, start) > 0;
      if (activity.minutes && !logged) {
        next = next.map((task) => task.id === base.id
          ? { ...task, startedAt: Math.min(task.startedAt ?? start, start), sessions: [...task.sessions, { start, end }].sort((a, b) => a.start - b.start) } : task);
      }
      next = setTaskStatus(next, base.id, "done", now);
      if (activity.ended && end > (base.sessions.at(-1)?.end ?? 0) && base.runningSince === null) next = setFinishTime(next, base.id, end);
    }
    applied.push({ taskId: base.id, label: (activity.state === "done" ? "Terminada: " : "En curso: ") + base.title });
  }
  return { tasks: next, applied };
}

/** Puts back the tasks the chat changed, unless you changed them since. */
export function undoActivities(tasks: Task[], before: Task[], after: Task[], ids: string[]): Task[] {
  const mark = (task: Task | undefined) => task && statusOf(task) + task.sessions.length + ":" + task.finishedAt + task.title + clientOf(task);
  return tasks.flatMap((task) => {
    if (!ids.includes(task.id) || mark(task) !== mark(after.find(({ id }) => id === task.id))) return [task];
    const previous = before.find(({ id }) => id === task.id);
    return previous ? [previous] : [];
  });
}
