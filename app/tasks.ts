import { type Plans, plansFrom } from "./plans";
import { type Wellbeing, wellbeingFrom } from "./checkins";
import { type ClientRegistry, registryFrom } from "./clients";
import { layoutFrom, type TaskLayout } from "./task-layout";

export const TIME_ZONE = "America/Bogota";
export const STORAGE_KEY = "pulso.workspace.v1";
const minute = 60_000;

export const categories = {
  focus: "Trabajo profundo",
  admin: "Administración",
  meetings: "Reuniones",
  planning: "Planificación",
  personal: "Personal",
} as const;

export type Category = keyof typeof categories;
export type Execution = "personal" | "agent";
export type RewardMode = "auto" | "always" | "never";
export type Session = { start: number; end: number };
export type Subtask = { id: string; title: string; done: boolean };
export const SUBTASK_LIMIT = 50;
export const SUBTASK_TITLE_LIMIT = 200;
export type StatusChange = { status: TaskStatus; at: number };
export const STATUS_LOG_LIMIT = 100;
export const CLIENT_NAME_LIMIT = 60;
/** Must match worker/workspace-api.mjs. */
export const PROJECT_NAME_LIMIT = 80;
export type Task = {
  id: string;
  title: string;
  /** Who the task is for. null or missing means it has no client. */
  client?: string | null;
  /** The client's project it is part of. Read it with projectOf: without a client there is no project. */
  project?: string | null;
  /** The id of the task it continues, from the same client. Read it with previousOf. */
  follows?: string | null;
  category: Category;
  description: string;
  goal: number | null;
  effort: number | null;
  recurring: boolean;
  execution?: Execution;
  plannedStart?: number | null;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  runningSince: number | null;
  sessions: Session[];
  subtasks?: Subtask[];
  statusLog?: StatusChange[];
  /** Set on a task created to improve another one (a review, a check…). null or missing: a regular task. */
  quality?: QualityLink | null;
  /** Older tasks use the automatic rule. An explicit "auto" clears a previous override on sync. */
  reward?: RewardMode;
  /** Set on a finished task that held up the work. null or missing: finished as usual. */
  bottleneck?: BottleneckReport | null;
  /** Each time the finished task was opened again to redo it, oldest first. */
  reworks?: Rework[];
  example?: true;
};

export const bottleneckCauses = {
  waiting: "Esperaba a otra persona",
  info: "Faltaba información",
  scope: "El alcance no estaba claro o cambió",
  rework: "Hubo que corregir o rehacer",
  tool: "Falló una herramienta o un acceso",
  estimate: "Era más grande de lo previsto",
  interruptions: "Interrupciones o cambios de tarea",
  energy: "Cansancio o poca energía",
  skill: "No sabía cómo hacerlo",
  other: "Otro motivo",
} as const;
export type BottleneckCause = keyof typeof bottleneckCauses;
/** cause: null until the user reports it. lost: minutes the user says it cost. */
export type BottleneckReport = { cause: BottleneckCause | null; note: string; lost: number | null };
export const emptyReport: BottleneckReport = { cause: null, note: "", lost: null };
/** Must match worker/workspace-api.mjs. */
export const BOTTLENECK_NOTE_LIMIT = 500;
export const BOTTLENECK_LOST_LIMIT = 10080;

export const reworkCauses = {
  error: "Tenía errores",
  changes: "Pidieron cambios",
  incomplete: "Quedó incompleta",
  unclear: "No estaba claro lo que se pedía",
  agent: "El agente de IA lo hizo mal",
  tool: "Falló una herramienta",
  other: "Otro motivo",
} as const;
export type ReworkCause = keyof typeof reworkCauses;
/** at: when it was opened again. finishedAt, goal and bottleneck: how the previous round ended. */
export type Rework = { at: number; finishedAt: number; goal: number | null; cause: ReworkCause; note: string; bottleneck: BottleneckReport | null };
/** Must match worker/workspace-api.mjs. */
export const REWORK_LIMIT = 30;
export const REWORK_NOTE_LIMIT = 500;

export const qualityKinds = {
  review: "Revisión",
  verify: "Verificación",
  client: "Validación con el cliente",
  retro: "Retrospectiva",
  template: "Plantilla",
  prompt: "Mejora de instrucción",
} as const;
export type QualityKind = keyof typeof qualityKinds;
/** of: the id of the task this one improves. */
export type QualityLink = { of: string; kind: QualityKind };

export type TaskFields = Pick<Task, "title" | "client" | "project" | "follows" | "category" | "description" | "goal" | "effort" | "recurring" | "execution" | "plannedStart" | "subtasks" | "quality" | "reward">;
export type CloudChange = { id: string; task: Task | null; changedAt: number; token: string };
/** Weights per client (keyed by the lower-case name). A client without a weight shares equally; 0 leaves it out of the balance. */
export type ClientTargets = Record<string, number>;
/** What the user tells the analysis engine about their goals and priorities. It has its own date, like each client. */
export type AnalysisContext = { text: string; changedAt: number };
export const CONTEXT_LIMIT = 2000;
/** The order the user chose for a day's tasks, by id. An empty list means back to the suggested order. Each day has its own date. */
export type DayOrderChoice = { ids: string[]; changedAt: number };
/** Days kept (the newest by date) and tasks per day. Must match worker/workspace-api.mjs. */
export const DAY_ORDER_DAYS = 31;
export const DAY_ORDER_TASKS = 100;
const dayKeyPattern = /^\d{4}-\d{2}-\d{2}$/;
const orderIdPattern = /^[A-Za-z0-9-]{1,64}$/;
/** clients: the saved clients and their colors; see clients.ts. dayOrders: by day (YYYY-MM-DD). wellbeing: see checkins.ts. taskLayout: see task-layout.ts. plans: see plans.ts. */
export type WorkspaceSettings = {
  clientTargets: ClientTargets; clients?: ClientRegistry; context?: AnalysisContext; dayOrders?: Record<string, DayOrderChoice>;
  wellbeing?: Wellbeing; taskLayout?: TaskLayout; plans?: Plans; changedAt: number;
};

export function contextFrom(value: unknown): AnalysisContext | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { text, changedAt } = value as Partial<AnalysisContext>;
  if (typeof text !== "string" || typeof changedAt !== "number" || !Number.isFinite(changedAt)) return undefined;
  return { text: text.slice(0, CONTEXT_LIMIT), changedAt };
}

export function dayOrdersFrom(value: unknown): Record<string, DayOrderChoice> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const entries = Object.entries(value).flatMap(([date, choice]): [string, DayOrderChoice][] => {
    if (!dayKeyPattern.test(date) || !choice || typeof choice !== "object") return [];
    const { ids, changedAt } = choice as Partial<DayOrderChoice>;
    if (!Array.isArray(ids) || typeof changedAt !== "number" || !Number.isFinite(changedAt)) return [];
    const valid = [...new Set(ids.filter((id): id is string => typeof id === "string" && orderIdPattern.test(id)))].slice(0, DAY_ORDER_TASKS);
    return [[date, { ids: valid, changedAt }]];
  }).sort(([a], [b]) => b.localeCompare(a)).slice(0, DAY_ORDER_DAYS);
  return entries.length ? Object.fromEntries(entries.reverse()) : undefined;
}
/** settingsPending: the settings changed here and the cloud has not confirmed them yet. */
export type CloudState = { initialized: boolean; pending: CloudChange[]; revision?: number; settingsPending?: boolean };
export type WorkspaceData = { version: 1; tasks: Task[]; cloud?: CloudState; settings?: WorkspaceSettings };

export function settingsFrom(value: unknown): WorkspaceSettings | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { clientTargets, changedAt, clients, context, dayOrders, wellbeing, taskLayout, plans } = value as Partial<WorkspaceSettings>;
  if (typeof changedAt !== "number" || !clientTargets || typeof clientTargets !== "object" || Array.isArray(clientTargets)) return undefined;
  const analysisContext = contextFrom(context);
  const orders = dayOrdersFrom(dayOrders);
  const states = wellbeingFrom(wellbeing);
  const layout = layoutFrom(taskLayout);
  const saved = plansFrom(plans);
  return {
    changedAt,
    clients: registryFrom(clients),
    ...(analysisContext ? { context: analysisContext } : {}),
    ...(orders ? { dayOrders: orders } : {}),
    ...(states ? { wellbeing: states } : {}),
    ...(layout ? { taskLayout: layout } : {}),
    ...(saved ? { plans: saved } : {}),
    clientTargets: Object.fromEntries(Object.entries(clientTargets)
      .filter(([, weight]) => typeof weight === "number" && Number.isFinite(weight) && weight >= 0 && weight <= 100)),
  };
}
export type TaskStatus = "running" | "paused" | "pending" | "done";

const dateParts = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const clockParts = new Intl.DateTimeFormat("es-CO", {
  timeZone: TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const displayDay = new Intl.DateTimeFormat("es-CO", {
  timeZone: TIME_ZONE,
  weekday: "long",
  day: "numeric",
  month: "long",
});
const shortDay = new Intl.DateTimeFormat("es-CO", {
  timeZone: TIME_ZONE,
  day: "numeric",
  month: "short",
});

export function dayKey(timestamp: number) {
  return dateParts.format(timestamp);
}

export function clockTime(timestamp: number) {
  return clockParts.format(timestamp);
}

export function fullDate(timestamp: number) {
  return displayDay.format(timestamp);
}

export function fromLocalTime(date: string, time = "00:00") {
  // Bogotá uses UTC−05:00 year-round.
  return Date.parse(date + "T" + time + ":00-05:00");
}

export function goalLabel(goal: number | null, now: number) {
  if (goal === null) return "Sin meta";
  return dayKey(goal) === dayKey(now)
    ? clockTime(goal)
    : shortDay.format(goal) + " · " + clockTime(goal);
}

export function elapsed(task: Task, now: number, since = 0) {
  const overlap = ({ start, end }: Session) => Math.max(0, end - Math.max(start, since));
  const logged = task.sessions.reduce((total, session) => total + overlap(session), 0);
  return logged + (task.runningSince === null ? 0 : overlap({ start: task.runningSince, end: now }));
}

/** The intervals in which you were timing at least one of your own tasks, merged, from `since` on. */
export function personalIntervals(tasks: Task[], now: number, since = -Infinity): Session[] {
  const intervals = tasks.filter((task) => !isAgentTask(task))
    .flatMap((task) => task.runningSince === null ? task.sessions : [...task.sessions, { start: task.runningSince, end: now }])
    .map(({ start, end }) => ({ start: Math.max(start, since), end }))
    .filter(({ start, end }) => end > start)
    .sort((a, b) => a.start - b.start);
  const merged: Session[] = [];
  for (const interval of intervals) {
    const last = merged.at(-1);
    if (last && interval.start <= last.end) last.end = Math.max(last.end, interval.end);
    else merged.push({ ...interval });
  }
  return merged;
}

/** Time spent on your own tasks since `since`. Time on two tasks at once counts once. */
export function focusTime(tasks: Task[], now: number, since = -Infinity) {
  return personalIntervals(tasks, now, since).reduce((total, { start, end }) => total + end - start, 0);
}

export function durationLabel(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return hours ? hours + " h" + (remainder ? " " + remainder + " min" : "") : remainder + " min";
}

export function timerLabel(milliseconds: number) {
  const seconds = Math.floor(milliseconds / 1000);
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
}

export function statusOf(task: Task): TaskStatus {
  if (task.finishedAt !== null) return "done";
  if (task.runningSince !== null) return "running";
  return task.startedAt === null ? "pending" : "paused";
}

export function isAgentTask(task: Task) {
  return task.execution === "agent";
}

export function clientOf(task: Pick<Task, "client">) {
  return task.client?.trim() || null;
}

/** Distinct client names, most used first. Names that differ only in case count as one. */
export function clientNames(tasks: Task[]) {
  const counts = new Map<string, { name: string; count: number }>();
  for (const task of tasks) {
    const name = clientOf(task);
    if (!name) continue;
    const key = name.toLocaleLowerCase("es");
    const entry = counts.get(key);
    if (entry) entry.count++;
    else counts.set(key, { name, count: 1 });
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "es")).map(({ name }) => name);
}

/** "Agente de IA · Categoría": the subtitle without the client, which is shown on its color. */
export function taskMeta(task: Task) {
  return [isAgentTask(task) && "Agente de IA", categories[task.category]].filter(Boolean).join(" · ");
}

/** "Cliente · Agente de IA · Categoría", leaving out what does not apply. */
export function taskSubtitle(task: Task) {
  return [clientOf(task), isAgentTask(task) && "Agente de IA", categories[task.category]].filter(Boolean).join(" · ");
}

export function isExampleTask(task: Pick<Task, "id" | "example">) {
  return task.example === true || task.id.startsWith("ejemplo-");
}

export const statusLabels: Record<TaskStatus, string> = {
  running: "En curso",
  paused: "En pausa",
  pending: "Pendiente",
  done: "Terminada",
};

/** What the user sees and picks. A bottleneck is a finished task everywhere else, so statusOf says "done". */
export type ShownStatus = TaskStatus | "bottleneck" | "rework";
export const shownStatusLabels: Record<ShownStatus, string> = { ...statusLabels, bottleneck: "Cuello de botella", rework: "En reproceso" };

/** Open again after having been finished. */
export const isRework = (task: Task) => task.finishedAt === null && Boolean(task.reworks?.length);

/** What the user can choose: only finished work can be redone, and a rework that waits is not just "pending". */
export function statusOptions(task: Task): ShownStatus[] {
  return (Object.keys(shownStatusLabels) as ShownStatus[]).filter((status) =>
    status === "rework" ? task.finishedAt !== null || isRework(task) : status !== "pending" || !isRework(task));
}

export function bottleneckOf(task: Task): BottleneckReport | null {
  return task.finishedAt === null ? null : task.bottleneck ?? null;
}

export function shownStatus(task: Task): ShownStatus {
  const status = statusOf(task);
  return bottleneckOf(task) ? "bottleneck" : status === "pending" && isRework(task) ? "rework" : status;
}

/** The report in words, for the analyses with AI and for Claude. */
export function bottleneckText(task: Task) {
  const report = bottleneckOf(task);
  return report && { motivo: report.cause && bottleneckCauses[report.cause], quePaso: report.note || null, minutosPerdidos: report.lost };
}

export function reworkText(task: Task) {
  const last = task.reworks?.at(-1);
  return last ? { veces: task.reworks!.length, abierto: isRework(task), motivo: reworkCauses[last.cause], quePaso: last.note || null } : null;
}

export const statusLabel = (task: Task) => shownStatusLabels[shownStatus(task)];

/** Changes when the status or the reported cause does, to know when an analysis is out of date. */
export function statusKey(task: Task) {
  const report = bottleneckOf(task);
  return shownStatus(task) + (report?.cause ? ":" + report.cause : "") + (task.reworks?.length ? ":r" + task.reworks.length : "");
}

const newId = () => globalThis.crypto?.randomUUID?.() ?? Date.now() + "-" + Math.random().toString(36).slice(2);

export function newSubtask(title: string): Subtask {
  return { id: newId(), title: title.trim().slice(0, SUBTASK_TITLE_LIMIT), done: false };
}

export function subtaskProgress(task: Pick<Task, "subtasks">) {
  const list = task.subtasks ?? [];
  return { done: list.filter((subtask) => subtask.done).length, total: list.length };
}

export function newTask(fields: TaskFields, now: number, id: string = newId()): Task {
  return {
    ...fields,
    id,
    createdAt: now,
    startedAt: null,
    finishedAt: null,
    runningSince: null,
    sessions: [],
  };
}

function closeSession(task: Task, now: number): Task {
  if (task.runningSince === null) return task;
  return {
    ...task,
    runningSince: null,
    sessions: [...task.sessions, { start: task.runningSince, end: Math.max(task.runningSince, now) }],
  };
}

/** How many of your own tasks can be timed at once. Tasks handled by an agent do not count. */
export const RUNNING_LIMIT = 2;

/** Your other running tasks that starting `id` would pause to stay within the limit, longest running first. */
export function tasksToPause(tasks: Task[], id: string): Task[] {
  const selected = tasks.find((task) => task.id === id);
  if (!selected || isAgentTask(selected)) return [];
  const others = tasks.filter((task) => task.id !== id && task.runningSince !== null && !isAgentTask(task))
    .sort((a, b) => a.runningSince! - b.runningSince! || a.id.localeCompare(b.id));
  return others.slice(0, Math.max(0, others.length - (RUNNING_LIMIT - 1)));
}

export function trackTask(tasks: Task[], id: string, action: "start" | "pause" | "finish", now: number) {
  const selected = tasks.find((task) => task.id === id);
  if (!selected || selected.finishedAt !== null) return tasks;
  const paused = new Set(action === "start" ? tasksToPause(tasks, id).map((task) => task.id) : []);
  return tasks.map((task) => {
    if (task.id !== id) return paused.has(task.id) ? closeSession(task, now) : task;
    if (action === "start") {
      if (task.runningSince !== null) return task;
      return { ...task, startedAt: task.startedAt ?? now, runningSince: now };
    }
    const stopped = closeSession(task, now);
    return action === "finish" ? { ...stopped, finishedAt: now } : stopped;
  });
}

// Rebuilds a status history from the timer data, for tasks created before status changes were logged.
export function derivedStatusLog(task: Task): StatusChange[] {
  const log: StatusChange[] = [{ status: "pending", at: task.createdAt }];
  for (const { start, end } of task.sessions) log.push({ status: "running", at: start }, { status: "paused", at: end });
  if (task.runningSince !== null) log.push({ status: "running", at: task.runningSince });
  if (!task.sessions.length && task.runningSince === null && task.startedAt !== null && task.finishedAt === null) {
    log.push({ status: "paused", at: task.startedAt });
  }
  if (task.finishedAt !== null) {
    const last = log.at(-1)!;
    if (last.status === "paused" && last.at === task.finishedAt) log.pop();
    log.push({ status: "done", at: task.finishedAt });
  }
  return log;
}

export function statusHistory(task: Task): StatusChange[] {
  return task.statusLog?.length ? task.statusLog : derivedStatusLog(task);
}

// Appends a log entry to every task whose status differs between two snapshots, and moves the
// "done" entry when only the finish time of a finished task was edited.
// Tasks whose status did not change keep their object identity, so they are not re-synced.
export function recordStatusChanges(previous: Task[], next: Task[], now: number): Task[] {
  const before = new Map(previous.map((task) => [task.id, task]));
  return next.map((task) => {
    const old = before.get(task.id);
    const status = statusOf(task);
    const refinished = old !== undefined && statusOf(old) === "done" && status === "done" && old.finishedAt !== task.finishedAt;
    if (old && statusOf(old) === status && !refinished) return task;
    const at = status === "running" ? task.runningSince ?? now : status === "done" ? task.finishedAt ?? now : now;
    let base = old ? statusHistory(old) : [{ status: "pending" as const, at: task.createdAt }];
    if (refinished && base.at(-1)?.status === "done") base = base.slice(0, -1);
    // A finish time set in the past drops the history entries that came after it.
    if (status === "done") base = base.filter((entry) => entry.at <= at);
    const log = status === base.at(-1)?.status ? base : [...base, { status, at }];
    return { ...task, statusLog: log.slice(-STATUS_LOG_LIMIT) };
  });
}

// Changes when a finished task was completed. Time logged after the new finish time is discarded,
// and the start and creation times are moved back if they were later than it.
export function setFinishTime(tasks: Task[], id: string, finishedAt: number) {
  return tasks.map((task) => {
    if (task.id !== id || task.finishedAt === null || task.finishedAt === finishedAt) return task;
    const sessions = task.sessions
      .filter(({ start }) => start < finishedAt)
      .map(({ start, end }) => ({ start, end: Math.min(end, finishedAt) }));
    return {
      ...task, sessions, finishedAt, runningSince: null,
      // A round that began after the new finish time never happened.
      ...(task.reworks ? { reworks: task.reworks.filter(({ at }) => at <= finishedAt) } : {}),
      startedAt: task.startedAt === null ? null : Math.min(task.startedAt, finishedAt),
      createdAt: Math.min(task.createdAt, finishedAt),
    };
  });
}

// Minutes of logged time that setFinishTime would discard.
export function timeAfter(task: Task, finishedAt: number) {
  return Math.round(task.sessions.reduce((total, { start, end }) => total + Math.max(0, end - Math.max(start, finishedAt)), 0) / 60_000);
}

// Moves a task to any status, including reopening a finished one. Logged time is always kept.
export function setTaskStatus(tasks: Task[], id: string, status: TaskStatus, now: number) {
  const selected = tasks.find((task) => task.id === id);
  if (!selected) return tasks;
  // From bottleneck to finished: only the report goes away.
  if (status === "done" && bottleneckOf(selected)) return tasks.map((task) => task.id === id ? { ...task, bottleneck: null } : task);
  if (statusOf(selected) === status) return tasks;
  const reopened = tasks.map((task) => task.id === id ? { ...closeSession(task, now), finishedAt: null, ...(task.bottleneck ? { bottleneck: null } : {}) } : task);
  if (status === "running") return trackTask(reopened, id, "start", now);
  if (status === "done") return trackTask(reopened, id, "finish", now);
  return reopened.map((task) => task.id !== id ? task
    : { ...task, startedAt: status === "paused" ? task.startedAt ?? now : null });
}

/** Finishes the task, if it was not, and records it as a bottleneck. Its finish time and logged time do not change. */
export function markBottleneck(tasks: Task[], id: string, report: BottleneckReport, now: number) {
  const bottleneck = { cause: report.cause, note: report.note.trim().slice(0, BOTTLENECK_NOTE_LIMIT), lost: report.lost };
  return trackTask(tasks, id, "finish", now).map((task) => task.id === id ? { ...task, bottleneck } : task);
}

/** Opens a finished task again to redo it. Its logged time stays; what comes next counts as rework. */
export function sendToRework(tasks: Task[], id: string, { cause, note, goal }: { cause: ReworkCause; note: string; goal: number | null }, now: number) {
  const selected = tasks.find((task) => task.id === id);
  if (!selected || selected.finishedAt === null || (selected.reworks?.length ?? 0) >= REWORK_LIMIT) return tasks;
  const rework: Rework = { at: Math.max(now, selected.finishedAt), finishedAt: selected.finishedAt, goal: selected.goal, cause, note: note.trim().slice(0, REWORK_NOTE_LIMIT), bottleneck: bottleneckOf(selected) };
  // The old goal and planned start belong to the previous round: kept, they would make this one late from the beginning.
  return setTaskStatus(tasks, id, "pending", now).map((task) => task.id === id ? { ...task, goal, plannedStart: null, reworks: [...task.reworks ?? [], rework] } : task);
}

/** The task as it was before a rework. The list is explicit: the server reads a missing one as "keep what you have". */
export const undoRework = (tasks: Task[], before: Task) =>
  tasks.map((task) => task.id === before.id ? { ...before, reworks: before.reworks ?? [] } : task);

export type AgentTemplate = {
  keywords: RegExp;
  agent: string;
  recommendation: string;
  instructions: string;
  ratio: number;
  /** What a person should check in this agent's work. */
  check: string;
};

const templates: AgentTemplate[] = [
  {
    keywords: /\b(reunion\w*|meeting\w*|acta\w*|transcrip\w*|minuta\w*)\b/,
    agent: "Agente de reuniones",
    recommendation: "Extrae decisiones y próximos pasos de tus notas.",
    instructions: "Lee las notas o la transcripción adjunta. Resume decisiones, tareas, responsables y fechas en una tabla. Marca los datos ausentes como pendientes de confirmar.",
    ratio: 0.6,
    check: "Confirmar que cada decisión, responsable y fecha coincide con lo que se dijo",
  },
  {
    keywords: /\b(informe\w*|reporte\w*|metric\w*|report\w*|resumen\w*)\b/,
    agent: "Agente de informes",
    recommendation: "Consolida los datos y prepara el primer borrador.",
    instructions: "Usa las fuentes compartidas para preparar un informe con resumen ejecutivo, resultados, cambios relevantes y siguientes pasos. Cita los datos de origen y señala las cifras que requieren validación.",
    ratio: 0.5,
    check: "Validar cada cifra del informe contra su fuente",
  },
  {
    keywords: /\b(correo\w*|email\w*|mensaje\w*|seguimiento\w*|inbox)\b/,
    agent: "Agente de correo",
    recommendation: "Clasifica los mensajes y redacta respuestas.",
    instructions: "Clasifica los mensajes compartidos por urgencia y tema. Propón un borrador breve para cada respuesta pendiente. Entrega los borradores para revisión antes de cualquier envío.",
    ratio: 0.5,
    check: "Confirmar que ningún borrador se envió sin tu aprobación",
  },
  {
    keywords: /\b(datos|hojas|tablas|csv|excel|clasifica\w*|consolida\w*|inventario\w*)\b/,
    agent: "Agente de datos",
    recommendation: "Ordena los datos y señala inconsistencias.",
    instructions: "Revisa los datos compartidos, unifica formatos y separa las filas ambiguas o duplicadas. Devuelve una tabla, un resumen de cambios y las preguntas abiertas.",
    ratio: 0.5,
    check: "Revisar una muestra de filas contra los datos originales",
  },
  {
    keywords: /\b(investig\w*|compar\w*|busqueda\w*|research|documenta\w*)\b/,
    agent: "Agente de investigación",
    recommendation: "Reúne fuentes y sintetiza los hallazgos.",
    instructions: "Prepara una síntesis con fuentes verificables, hallazgos, limitaciones y preguntas abiertas. Distingue hechos comprobados de inferencias.",
    ratio: 0.4,
    check: "Abrir las fuentes citadas y confirmar que dicen lo que afirma la síntesis",
  },
  {
    keywords: /\b(redact\w*|tradu\w*|articul\w*|publicacion\w*|contenido\w*|borrador\w*)\b/,
    agent: "Agente de redacción",
    recommendation: "Genera un borrador a partir de tus indicaciones.",
    instructions: "Prepara un primer borrador a partir del material compartido. Respeta el tono y el público objetivo, y marca los pasajes que necesitan revisión.",
    ratio: 0.4,
    check: "Leer el texto completo y ajustar el tono al público",
  },
];

export const recurringTemplate: AgentTemplate = {
  keywords: /$^/,
  agent: "Agente de procesos",
  recommendation: "Convierte los pasos repetidos en una plantilla reutilizable.",
  instructions: "Identifica las entradas, los pasos repetidos y el resultado esperado. Propón un flujo de trabajo, indica qué pasos se pueden delegar y señala las decisiones que requieren revisión humana.",
  ratio: 0.3,
  check: "Probar el flujo propuesto con un caso real antes de adoptarlo",
};

export type Opportunity = {
  task: Task;
  agent: string;
  recommendation: string;
  instructions: string;
  savedMinutes: number | null;
};

/** Lower case and without accents, for keyword matching. */
export function plainText(task: Pick<Task, "title" | "description">) {
  return (task.title + " " + task.description).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

export function agentTemplateFor(task: Task): AgentTemplate | null {
  const description = plainText(task);
  return templates.find((option) => option.keywords.test(description)) ?? (task.recurring ? recurringTemplate : null);
}

export function opportunitiesFor(tasks: Task[], now: number): Opportunity[] {
  return tasks.flatMap((task) => {
    // Tasks that check other tasks are left out: they are the human review step.
    if (task.quality) return [];
    const template = agentTemplateFor(task);
    if (!template) return [];
    const minutes = Math.round(elapsed(task, now) / minute);
    const baseline = task.finishedAt === null ? task.effort ?? minutes : minutes || task.effort || 0;
    const savedMinutes = baseline ? Math.round(baseline * template.ratio / 5) * 5 || 1 : null;
    return [{ task, agent: template.agent, recommendation: template.recommendation, instructions: template.instructions, savedMinutes }];
  }).sort((a, b) => (b.savedMinutes ?? 0) - (a.savedMinutes ?? 0));
}

export function agentPrompt({ task, instructions }: Opportunity) {
  const steps = (task.subtasks ?? []).filter((subtask) => !subtask.done).map((subtask) => "- " + subtask.title);
  return [
    "Tarea: " + task.title,
    clientOf(task) !== null && "Cliente: " + clientOf(task),
    clientOf(task) !== null && Boolean(task.project) && "Proyecto: " + task.project,
    task.description && "Contexto: " + task.description,
    steps.length > 0 && "Pasos pendientes:\n" + steps.join("\n"),
    task.goal !== null && "Hora meta: " + dayKey(task.goal) + " a las " + clockTime(task.goal) + " (Bogotá).",
    "",
    instructions,
    "Pide los insumos que falten y presenta el resultado para revisión humana.",
  ].filter((line) => line !== false).join("\n").replace(/\n{3,}/g, "\n\n");
}
