import type { Period, Productivity } from "./productivity";
import { weekdays } from "./productivity";
import {
  type AgentTemplate, agentTemplateFor, categories, type Category, clientOf, elapsed, isAgentTask, plainText, recurringTemplate, statusOf, type Task,
} from "./tasks";

const minute = 60_000;

export type ActionTypeId =
  | "meetings" | "email" | "reports" | "writing" | "research" | "data" | "design" | "dev" | "review" | "planning" | "admin" | "personal" | "other";

/** Kinds of action, recognized by words in the title or description. The first match wins, so «Revisar métricas» is a report. */
const actionRules: { id: ActionTypeId; keywords: RegExp }[] = [
  { id: "meetings", keywords: /\b(reunion\w*|meetings?|llamad\w*|calls?|junta\w*|entrevista\w*|demos?|sync|videollamad\w*|acta\w*|minuta\w*)\b/ },
  { id: "email", keywords: /\b(correo\w*|e-?mails?|mails?|mensaje\w*|whatsapp|slack|respond\w*|contest\w*|inbox|seguimiento\w*)\b/ },
  { id: "reports", keywords: /\b(informe\w*|reporte\w*|reports?|metric\w*|kpis?|dashboards?|tablero\w*|resumen\w*|analitica\w*)\b/ },
  { id: "writing", keywords: /\b(redact\w*|escrib\w*|articul\w*|blogs?|posts?|copys?|copywriting|contenido\w*|publicacion\w*|borrador\w*|tradu\w*|guion\w*|newsletter\w*)\b/ },
  { id: "research", keywords: /\b(investig\w*|research|analiz\w*|analisis|compar\w*|busqueda\w*|benchmark\w*|estudi\w*|keywords?)\b/ },
  { id: "data", keywords: /\b(datos|hojas?|tablas?|csv|excel|sheets?|inventario\w*|factur\w*|cotiza\w*|presupuest\w*|contab\w*|nomina\w*)\b/ },
  { id: "design", keywords: /\b(disen\w*|design\w*|figma|mockups?|logos?|banners?|creativ\w*|imagen\w*|videos?|edicion)\b/ },
  { id: "dev", keywords: /\b(codigo|code|program\w*|desarroll\w*|deploy\w*|bugs?|api|web|seo|landing|migracion\w*|configur\w*|servidor\w*|integracion\w*)\b/ },
  { id: "review", keywords: /\b(revis\w*|verific\w*|valid\w*|aprob\w*|qa|control de calidad|auditor\w*|correcc\w*)\b/ },
  { id: "planning", keywords: /\b(planific\w*|plan|planes|organiz\w*|agenda\w*|priori\w*|estrategi\w*|roadmap|cronograma\w*)\b/ },
];

const fallbackType: Record<Category, ActionTypeId> = { focus: "other", admin: "admin", meetings: "meetings", planning: "planning", personal: "personal" };

export const actionTypeLabels: Record<ActionTypeId, string> = {
  meetings: "Reuniones y llamadas",
  email: "Correo y mensajes",
  reports: "Informes y métricas",
  writing: "Redacción y contenido",
  research: "Investigación y análisis",
  data: "Datos y hojas de cálculo",
  design: "Diseño y multimedia",
  dev: "Desarrollo y técnico",
  review: "Revisión y control",
  planning: "Planificación",
  admin: "Administración",
  personal: "Personal",
  other: "Otras acciones",
};

export function actionTypeOf(task: Task): ActionTypeId {
  if (task.quality) return "review";
  const text = plainText(task);
  return actionRules.find(({ keywords }) => keywords.test(text))?.id ?? fallbackType[task.category];
}

/** Your own time on the task within the period. */
export function minutesIn(task: Task, { start, end }: Period, now: number) {
  if (isAgentTask(task)) return 0;
  return (elapsed(task, now, start) - (Number.isFinite(end) ? elapsed(task, now, end) : 0)) / minute;
}

/** Tasks that were created, due, finished or worked on within the period. */
export function tasksInPeriod(tasks: Task[], period: Period, now: number) {
  const within = (time: number | null | undefined) => time != null && time >= period.start && time < period.end;
  return tasks.filter((task) => within(task.createdAt) || within(task.goal) || within(task.finishedAt) ||
    elapsed(task, now, period.start) - (Number.isFinite(period.end) ? elapsed(task, now, period.end) : 0) > 0);
}

type Totals = { tasks: number; finished: number; minutes: number; timed: number; withGoal: number; onTime: number; agent: number; planned: number; plannedLogged: number };
const emptyTotals = (): Totals => ({ tasks: 0, finished: 0, minutes: 0, timed: 0, withGoal: 0, onTime: 0, agent: 0, planned: 0, plannedLogged: 0 });

function add(totals: Totals, task: Task, period: Period, now: number) {
  const spent = minutesIn(task, period, now);
  totals.tasks++;
  totals.minutes += spent;
  if (spent >= 1) totals.timed++;
  if (isAgentTask(task)) totals.agent++;
  if (task.finishedAt !== null) {
    totals.finished++;
    if (task.goal !== null) {
      totals.withGoal++;
      if (task.finishedAt <= task.goal) totals.onTime++;
    }
    const logged = elapsed(task, now) / minute;
    if (!isAgentTask(task) && task.effort && logged >= 1) {
      totals.planned += task.effort;
      totals.plannedLogged += logged;
    }
  }
}

export type ActionGroupStat = {
  id: string;
  label: string;
  tasks: number;
  finished: number;
  minutes: number;
  /** Share of the time of the period, 0–1. */
  share: number;
  /** Minutes per task with time logged. */
  average: number | null;
  /** On-time share of the finished tasks with a goal, 0–1. */
  onTime: number | null;
  /** Logged time over planned time, for finished tasks with both. */
  estimate: number | null;
  agent: number;
};

function statFrom(id: string, label: string, totals: Totals, totalMinutes: number): ActionGroupStat {
  return {
    id, label, tasks: totals.tasks, finished: totals.finished, minutes: totals.minutes,
    share: totalMinutes ? totals.minutes / totalMinutes : 0,
    average: totals.timed ? totals.minutes / totals.timed : null,
    onTime: totals.withGoal ? totals.onTime / totals.withGoal : null,
    estimate: totals.planned ? totals.plannedLogged / totals.planned : null,
    agent: totals.agent,
  };
}

/** Time and results per kind of action, or per category. */
export function breakdown(tasks: Task[], period: Period, now: number, by: "type" | "category"): ActionGroupStat[] {
  const groups = new Map<string, Totals>();
  for (const task of tasks) {
    const key = by === "type" ? actionTypeOf(task) : task.category;
    if (!groups.has(key)) groups.set(key, emptyTotals());
    add(groups.get(key)!, task, period, now);
  }
  const total = [...groups.values()].reduce((sum, totals) => sum + totals.minutes, 0);
  return [...groups].map(([key, totals]) =>
    statFrom(key, by === "type" ? actionTypeLabels[key as ActionTypeId] : categories[key as Category], totals, total))
    .sort((a, b) => b.minutes - a.minutes || b.tasks - a.tasks);
}

const stopWords = new Set([
  "de", "del", "la", "las", "el", "los", "un", "una", "unos", "unas", "y", "e", "o", "u", "a", "al", "en", "para", "por", "con", "sin",
  "sobre", "que", "mi", "mis", "su", "sus", "tu", "tus", "lo", "le", "les", "se", "es", "este", "esta", "estos", "estas", "ese", "esa",
  "hoy", "manana", "ayer", "lunes", "martes", "miercoles", "jueves", "viernes", "sabado", "domingo",
  "enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "setiembre", "octubre", "noviembre", "diciembre",
  "ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic", "the", "of", "and", "for", "to",
]);

/** Folds plurals and a final -e, so "informes" and "informe" match. */
const stem = (word: string) => {
  const single = word.length > 3 && word.endsWith("s") ? word.slice(0, -1) : word;
  return single.length > 3 && single.endsWith("e") ? single.slice(0, -1) : single;
};

/** The words that say what the action is: no client name, dates, numbers or filler words. */
export function actionWords(task: Task): string[] {
  const plain = (text: string) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const clientWords = new Set(plain(clientOf(task) ?? "").split(/[^a-z0-9ñ]+/).filter(Boolean));
  const words = plain(task.title).split(/[^a-z0-9ñ]+/)
    .filter((word) => word.length > 1 && !/\d/.test(word) && !stopWords.has(word) && !clientWords.has(word))
    .map(stem);
  return [...new Set(words)];
}

const similarity = (a: Set<string>, b: string[]) => {
  let shared = 0;
  for (const word of b) if (a.has(word)) shared++;
  return shared / (a.size + b.length - shared);
};

export type RepeatedAction = {
  id: string;
  label: string;
  tasks: Task[];
  finished: number;
  minutes: number;
  /** Minutes per occurrence with time logged. */
  average: number | null;
  /** Planned minutes per occurrence that had a plan. */
  planned: number | null;
  onTime: number | null;
  clients: string[];
  recurring: boolean;
  type: ActionTypeId;
  /** Change of the time per occurrence, latest ones against the first ones (e.g. −0.2 = 20 % faster). */
  trend: number | null;
  agent: AgentTemplate;
  /** Minutes an agent could save per occurrence. */
  savedPerRun: number | null;
  lastAt: number;
  /** The open task to work on next, if any. */
  next: Task | null;
};

const SIMILARITY = 0.6;
type ActionGroup = { index: number; words: Set<string>; tasks: Task[] };

/** A match needs at least ceil(SIMILARITY × title length) shared words. Look up the
 * rarest words until the remaining words alone couldn't match. Keep the first group
 * in creation order, just as a scan of the full history would. */
function matchingGroup(words: string[], byWord: Map<string, ActionGroup[]>) {
  const lists = words.map((word) => byWord.get(word) ?? []).sort((a, b) => a.length - b.length);
  const required = Math.ceil(SIMILARITY * words.length);
  let match: ActionGroup | undefined;
  for (let i = 0; i <= lists.length - required; i++) {
    for (const candidate of lists[i]) {
      if (match && candidate.index >= match.index) break;
      if (similarity(candidate.words, words) >= SIMILARITY) {
        match = candidate;
        break;
      }
    }
  }
  return match;
}

/** The title of the latest occurrence; without its client when the action is done for several clients. */
function actionLabel(task: Task, severalClients: boolean) {
  const client = clientOf(task);
  if (!severalClients || !client) return task.title;
  const escaped = client.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const label = task.title.replace(new RegExp("\\s*[-–—·:|]?\\s*(?:(?:de|para|con)\\s+)?" + escaped + "\\s*[-–—·:|]?\\s*", "i"), " ").replace(/\s+/g, " ").trim();
  return label || task.title;
}

/** Groups tasks that are the same action done again (similar titles), plus tasks marked as recurring. */
export function repeatedActions(tasks: Task[], period: Period, now: number): RepeatedAction[] {
  const groups: ActionGroup[] = [];
  const byWord = new Map<string, ActionGroup[]>();
  for (const task of [...tasks].sort((a, b) => a.createdAt - b.createdAt)) {
    const words = actionWords(task);
    // Titles such as "1:1" leave no keywords. Only match the exact title in that case.
    if (!words.length) {
      const title = task.title.trim().toLocaleLowerCase("es");
      if (!title) continue;
      words.push("=" + title);
    }
    const match = matchingGroup(words, byWord);
    if (match) {
      match.tasks.push(task);
      continue;
    }
    const group = { index: groups.length, words: new Set(words), tasks: [task] };
    groups.push(group);
    for (const word of words) {
      const list = byWord.get(word);
      if (list) list.push(group);
      else byWord.set(word, [group]);
    }
  }

  const order = { running: 0, paused: 1, pending: 2, done: 3 };
  return groups.filter((group) => group.tasks.length >= 2 || group.tasks.some((task) => task.recurring)).map((group, index) => {
    const members = group.tasks;
    const latest = members.at(-1)!;
    const totals = emptyTotals();
    for (const task of members) add(totals, task, period, now);
    const durations = members.filter((task) => task.finishedAt !== null && !isAgentTask(task)).map((task) => elapsed(task, now) / minute).filter((value) => value >= 1);
    const average = durations.length ? durations.reduce((sum, value) => sum + value, 0) / durations.length : totals.timed ? totals.minutes / totals.timed : null;
    const plans = members.flatMap((task) => task.effort ? [task.effort] : []);
    const pair = Math.min(2, Math.floor(durations.length / 2));
    const trend = durations.length >= 3 && pair > 0
      ? (durations.slice(-pair).reduce((s, v) => s + v, 0) / pair) / (durations.slice(0, pair).reduce((s, v) => s + v, 0) / pair) - 1
      : null;
    const agent = members.map(agentTemplateFor).find(Boolean) ?? recurringTemplate;
    const baseline = average ?? (plans.length ? plans.reduce((s, v) => s + v, 0) / plans.length : null);
    const next = members.filter((task) => task.finishedAt === null && !isAgentTask(task))
      .sort((a, b) => order[statusOf(a)] - order[statusOf(b)] || (a.goal ?? Infinity) - (b.goal ?? Infinity))[0] ?? null;
    const clients = [...new Map(members.flatMap((task) => clientOf(task) ? [[clientOf(task)!.toLocaleLowerCase("es"), clientOf(task)!]] : [])).values()];
    return {
      id: "action-" + index + "-" + latest.id,
      label: actionLabel(latest, clients.length > 1),
      tasks: [...members].reverse(),
      finished: totals.finished,
      minutes: totals.minutes,
      average,
      planned: plans.length ? plans.reduce((s, v) => s + v, 0) / plans.length : null,
      onTime: totals.withGoal ? totals.onTime / totals.withGoal : null,
      clients,
      recurring: members.some((task) => task.recurring),
      type: actionTypeOf(latest),
      trend,
      agent,
      savedPerRun: baseline ? Math.max(1, Math.round(baseline * agent.ratio)) : null,
      lastAt: Math.max(...members.map((task) => task.finishedAt ?? task.createdAt)),
      next,
    };
  }).sort((a, b) => b.tasks.length * (b.average ?? 1) - a.tasks.length * (a.average ?? 1) || b.tasks.length - a.tasks.length);
}

/** The data ChatGPT receives to analyze the actions of a period. */
export function actionsPayload(periodLabel: string, insight: Productivity, types: ActionGroupStat[], categoriesStats: ActionGroupStat[],
  repeated: RepeatedAction[], goals: { finished: number; onTime: number; overdue: number }) {
  const round = (value: number | null) => value === null ? null : Math.round(value);
  const percent = (value: number | null) => value === null ? null : Math.round(value * 100);
  const group = (stat: ActionGroupStat) => ({
    nombre: stat.label, tareas: stat.tasks, terminadas: stat.finished, minutos: round(stat.minutes), porcentajeDelTiempo: percent(stat.share),
    minutosPorTarea: round(stat.average), porcentajeATiempo: percent(stat.onTime),
    realFrentePrevisto: stat.estimate === null ? null : Math.round(stat.estimate * 100) + " %", porAgenteDeIA: stat.agent,
  });
  return {
    periodo: periodLabel,
    productividad: {
      minutosRegistrados: round(insight.totalMinutes),
      diasActivos: insight.activeDays,
      mejorDia: insight.bestWeekday?.label ?? null,
      mejorHora: insight.bestHour === null ? null : insight.bestHour + ":00–" + (insight.bestHour + 1) + ":00",
      minutosPorDiaDeLaSemana: Object.fromEntries(insight.weekdays.map((stat, index) => [weekdays[index], round(stat.average)])),
      realFrentePrevisto: insight.estimate ? Math.round(insight.estimate.ratio * 100) + " %" : null,
    },
    metas: { terminadasConMeta: goals.finished, aTiempo: goals.onTime, vencidasSinTerminar: goals.overdue },
    tiposDeAccion: types.map(group),
    categorias: categoriesStats.map(group),
    accionesRepetidas: repeated.slice(0, 25).map((action) => ({
      accion: action.label,
      tipo: actionTypeLabels[action.type],
      veces: action.tasks.length,
      terminadas: action.finished,
      minutosEnElPeriodo: round(action.minutes),
      minutosPorVez: round(action.average),
      minutosPrevistosPorVez: round(action.planned),
      porcentajeATiempo: percent(action.onTime),
      tendencia: action.trend === null ? null : (action.trend > 0 ? "+" : "") + Math.round(action.trend * 100) + " % de tiempo por vez",
      clientes: action.clients,
      marcadaComoRecurrente: action.recurring,
      ejemplos: action.tasks.slice(0, 3).map((task) => task.title),
      agenteSugerido: action.agent.agent,
      ahorroEstimadoPorVezMinutos: action.savedPerRun,
      taskIdSiguiente: action.next?.id ?? null,
    })),
  };
}
