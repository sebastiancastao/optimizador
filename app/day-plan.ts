import { actionTypeOf, minutesIn, repeatedActions } from "./actions";
import { bottlenecksPayload, bottleneckStats } from "./bottlenecks";
import { clientKey } from "./clients";
import { DAY, tasksForDay } from "./day";
import { isLearning, studySuggestions, studyTask } from "./knowledge";
import { dismissedOn, type Learned, learnedPayload, learnFrom, MIN_FACTOR } from "./learning";
import type { DayOutcome, StudyTopic } from "./plans";
import { reworksPayload, reworkStats } from "./reworks";
import { type Findings, habitOf, patternsBrief } from "./patterns";
import { clientBalance, weekdayOf, weekdays } from "./productivity";
import { qualityLinks, qualityState } from "./quality";
import {
  categories, type Category, clientNames, clientOf, type ClientTargets, clockTime, dayKey, elapsed, fromLocalTime, isAgentTask, newSubtask,
  type QualityLink, recurringTemplate, statusLabel, statusOf, type Task, type TaskFields,
} from "./tasks";

// Systemic tasks for one day, computed on their own from the user's history.
// «works»: what the history says already raises productivity, placed on this day at the time it works best.
// «beyond»: changes to the system itself (reviews, delegation, templates, balance between clients, a weekly review)
// that the user is not doing yet. The AI layer (kind "plan") goes further with ideas the history cannot show.

const minute = 60_000;
const hour = 60 * minute;
/** Suggestions are placed between the start of the work day and this hour. */
const DAY_END = 19 * 60;
const DEFAULT_START = 7 * 60;
const MAX_WORKS = 5;
const MAX_BEYOND = 5;

export type SuggestionGroup = "works" | "beyond";
export type SuggestionDraft = {
  title: string;
  client: string | null;
  category: Category;
  description: string;
  steps: string[];
  quality: QualityLink | null;
};
export type DaySuggestion = {
  id: string;
  group: SuggestionGroup;
  title: string;
  /** The evidence from the user's history. */
  why: string;
  /** What to watch in Pulso to know whether it worked. */
  check: string;
  start: number | null;
  minutes: number;
  /** An existing task to do at that time, instead of a new one. */
  taskId: string | null;
  draft: SuggestionDraft | null;
  score: number;
};

type Candidate = Omit<DaySuggestion, "start"> & { preferred: number | null };

const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const roundTo5 = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(value / 5) * 5));
const percent = (change: number) => (change > 0 ? "+" : "−") + Math.round(Math.abs(change) * 100) + " %";
const quoted = (text: string) => "«" + text + "»";
const shortTitle = (text: string, limit = 100) => text.length <= limit ? text : text.slice(0, limit - 1).trimEnd() + "…";
const shortDate = new Intl.DateTimeFormat("es-CO", { timeZone: "America/Bogota", day: "numeric", month: "short" });
const minutesOfDay = (at: number) => Math.round((at - fromLocalTime(dayKey(at))) / minute);

/** The open work to do first on a day (overdue, then by goal), leaving out what is already planned for later. */
function priorityTasks(dayTasks: Task[], latestStart: number) {
  return dayTasks.filter((task) => task.finishedAt === null && !isAgentTask(task) && task.category !== "personal" && task.category !== "planning" &&
    (task.plannedStart == null || task.plannedStart <= latestStart))
    .sort((a, b) => (a.goal ?? Infinity) - (b.goal ?? Infinity) || (a.plannedStart ?? Infinity) - (b.plannedStart ?? Infinity) || a.createdAt - b.createdAt);
}

/** For an activity done on some weekdays, the work day furthest from all of them: the one to add when doing it more often. */
function extraDay(usualDays: string[]) {
  const usual = usualDays.map((name) => weekdays.indexOf(name)).filter((index) => index >= 0);
  if (!usual.length) return null;
  const distance = (index: number) => Math.min(...usual.map((other) => Math.min(Math.abs(index - other), 7 - Math.abs(index - other))));
  return weekdays.slice(0, 5).filter((_, index) => !usual.includes(index)).sort((a, b) => distance(weekdays.indexOf(b)) - distance(weekdays.indexOf(a)))[0] ?? null;
}

function activityCandidates(findings: Findings, dayTasks: Task[], tasks: Task[], weekday: string): Candidate[] {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const dayTitles = new Set(dayTasks.map((task) => plain(task.title)));
  const result: Candidate[] = [];
  for (const factor of findings.factors) {
    if (factor.kind === "pattern" || !factor.frequency) continue;
    const effect = factor.main ? factor.effects[factor.main] : undefined;
    const action = findings.actions.find((item) => item.factorId === factor.id);
    if (!action || action.tone === "neutral") continue;
    const members = factor.taskIds.map((id) => byId.get(id)).filter((task): task is Task => Boolean(task));
    const latest = [...members].sort((a, b) => (b.finishedAt ?? b.createdAt) - (a.finishedAt ?? a.createdAt))[0];
    if (!latest) continue;
    const habit = factor.kind === "habit" ? factor.id.slice("habit:".length) : null;
    const memberIds = new Set(factor.taskIds);
    const covered = dayTasks.some((task) => memberIds.has(task.id) || (habit ? habitOf(task) === habit : false)) ||
      members.some((task) => dayTitles.has(plain(task.title)));
    if (covered) continue;

    const frequency = factor.frequency;
    const usualToday = frequency.usualDays.includes(weekday);
    const positive = (effect?.change ?? 0) > 0 || /:(timing|resume)$/.test(action.id);
    // Preparing a meeting depends on when the meeting is, not on the history.
    if (factor.kind === "routine" && actionTypeOf(latest) === "meetings" && !usualToday) continue;
    // A helpful activity goes on its usual days; while it is done less than it could be, also on the day furthest from them.
    const rare = frequency.recentPerWeek < 3;
    const extra = rare && (frequency.usualDays.length ? extraDay(frequency.usualDays) === weekday : true);
    if (positive ? !(usualToday || extra) : !(usualToday && factor.timing)) continue;

    const better = factor.timing && Math.min(factor.timing.morning, factor.timing.later) > 0
      ? factor.timing.morning >= factor.timing.later * 1.15 ? "morning" : factor.timing.later >= factor.timing.morning * 1.15 ? "later" : null
      : null;
    let preferred = frequency.usualStart;
    if (better === "morning" && (preferred === null || preferred >= 12 * 60)) preferred = 9 * 60;
    if (better === "later" && (preferred === null || preferred < 12 * 60)) preferred = 14 * 60;
    if (!positive && !better) continue;

    const minutes = roundTo5(frequency.minutes ?? latest.effort ?? 30, 10, 90);
    result.push({
      id: "works:" + factor.id,
      group: "works",
      title: latest.title,
      why: action.detail,
      check: "Pulso comparará este día con los días sin " + (factor.kind === "habit" ? factor.label.toLocaleLowerCase("es") : quoted(factor.label)) + ".",
      minutes,
      taskId: null,
      draft: {
        title: latest.title, client: clientOf(latest), category: latest.category, description: latest.description,
        steps: (latest.subtasks ?? []).map((step) => step.title), quality: null,
      },
      score: action.score,
      preferred,
    });
  }
  return result;
}

function patternCandidates(findings: Findings, dayTasks: Task[], date: string, now: number): Candidate[] {
  const result: Candidate[] = [];
  const early = findings.factors.find((factor) => factor.id === "pattern:early");
  const earlyAction = findings.actions.find((action) => action.id === "pattern:early");
  if (early?.startBy !== undefined && earlyAction) {
    const start = Math.max(5 * 60, early.startBy - 15);
    const late = dayKey(now) === date && fromLocalTime(date) + start * minute < now;
    const first = priorityTasks(dayTasks, fromLocalTime(date) + early.startBy * minute)[0];
    if (!late) {
      result.push(first ? {
        id: "works:pattern:early", group: "works",
        title: "Primer bloque antes de las " + clockTime(fromLocalTime(date) + early.startBy * minute) + ": " + first.title,
        why: earlyAction.detail, check: "Minutos de trabajo de este día frente a los días que empiezas más tarde.",
        minutes: roundTo5(first.effort ?? 60, 25, 90), taskId: first.id, draft: null, score: earlyAction.score, preferred: start,
      } : {
        id: "works:pattern:early", group: "works", title: "Planear el día",
        why: earlyAction.detail, check: "Minutos de trabajo de este día frente a los días que empiezas más tarde.",
        minutes: 15, taskId: null, score: earlyAction.score, preferred: start,
        draft: { title: "Planear el día", client: null, category: "planning", description: earlyAction.detail, quality: null,
          steps: ["Elegir la tarea más importante para el primer bloque", "Poner hora a las demás tareas del día"] },
      });
    }
  }
  const switching = findings.actions.find((action) => action.id === "pattern:switching");
  if (switching && switching.tone === "warning") {
    result.push({
      id: "works:pattern:switching", group: "works", title: "Bloque único de tareas pequeñas",
      why: switching.detail, check: "Número de tareas tocadas en el día y minutos de trabajo.", minutes: 45, taskId: null, score: switching.score,
      preferred: 16 * 60,
      draft: { title: "Bloque único de tareas pequeñas", client: null, category: "admin", description: switching.detail, quality: null,
        steps: ["Reunir correos, mensajes y trámites cortos", "Hacerlos todos seguidos sin cambiar de contexto"] },
    });
  }
  return result;
}

/** Agent work from the last week that nobody checked. */
function reviewCandidate(tasks: Task[], dayTasks: Task[], dayStart: number, now: number): Candidate | null {
  const links = qualityLinks(tasks);
  const unreviewed = tasks.filter((task) => isAgentTask(task) && task.finishedAt !== null && task.finishedAt >= dayStart - 7 * DAY &&
    task.finishedAt < dayStart + DAY && qualityState(task, links).kind === "unreviewed")
    .sort((a, b) => b.finishedAt! - a.finishedAt!);
  if (!unreviewed.length) return null;
  if (dayTasks.some((task) => task.finishedAt === null && task.quality?.kind === "review")) return null;
  const reviews = tasks.filter((task) => task.quality?.kind === "review" && task.finishedAt !== null && !isAgentTask(task));
  const durations = reviews.map((task) => elapsed(task, now) / minute).filter((value) => value >= 1);
  const perReview = durations.length ? durations.reduce((sum, value) => sum + value, 0) / durations.length : 15;
  const planned = reviews.filter((task) => task.effort && elapsed(task, now) >= minute);
  const overrun = planned.length >= 2
    ? planned.reduce((sum, task) => sum + elapsed(task, now) / minute, 0) / planned.reduce((sum, task) => sum + task.effort!, 0) : null;
  const latest = unreviewed[0];
  const count = unreviewed.length;
  const title = count === 1 ? shortTitle("Revisar resultado de IA: " + latest.title) : "Revisar " + count + " entregas de agentes de IA";
  const names = unreviewed.slice(0, 5).map((task) => quoted(task.title) + (clientOf(task) ? " (" + clientOf(task) + ")" : "")).join(", ");
  const why = (count === 1 ? "La entrega " + names + " no tiene revisión." : count + " entregas de agentes de los últimos 7 días no tienen revisión: " + names +
    (count > 5 ? " y " + (count - 5) + " más." : ".")) + " La calidad del trabajo de un agente depende de probarlo y revisarlo." +
    (overrun !== null && overrun >= 1.5 ? " Tus revisiones duran " + (Math.round(overrun * 10) / 10).toLocaleString("es-CO") + " veces lo previsto: el tiempo ya lo tiene en cuenta." : "");
  return {
    id: "beyond:review", group: "beyond", title, why,
    check: "Errores encontrados por entrega y minutos reales de revisión frente a lo previsto.",
    minutes: roundTo5(perReview * count, 15, 120), taskId: null, score: 1.2 + 0.1 * count, preferred: null,
    draft: {
      title, client: count === 1 ? clientOf(latest) : new Set(unreviewed.map(clientOf)).size === 1 ? clientOf(latest) : null,
      category: "focus", description: why, quality: { kind: "review", of: latest.id },
      steps: unreviewed.slice(0, 10).map((task) => shortTitle("Probar y revisar: " + task.title +
        " (" + [clientOf(task), shortDate.format(task.finishedAt!)].filter(Boolean).join(", ") + ")", 200)),
    },
  };
}

function leverageCandidates(tasks: Task[], dayTasks: Task[], dayStart: number, now: number): Candidate[] {
  const links = qualityLinks(tasks);
  const own = tasks.filter((task) => !task.quality && task.category !== "personal" && habitOf(task) === null);
  const actions = repeatedActions(own, { start: dayStart - 60 * DAY, end: dayStart + DAY }, now);
  const dayTitles = dayTasks.map((task) => plain(task.title));
  const mentioned = (label: string) => dayTitles.some((title) => title.includes(plain(label)));
  const result: Candidate[] = [];

  // Work that keeps taking much longer than planned: a checklist or template fixes the cause, not the symptom.
  const drifting = actions.flatMap((action) => {
    const finished = action.tasks.filter((task) => task.finishedAt !== null && !isAgentTask(task)).length;
    if (finished < 3 || !action.average || !action.planned || action.average < action.planned * 1.5) return [];
    if (action.tasks.some((task) => (links.get(task.id) ?? []).some((item) => item.quality?.kind === "template"))) return [];
    return [{ action, extra: (action.average - action.planned) * finished }];
  }).sort((a, b) => b.extra - a.extra)[0];
  if (drifting && !mentioned("Plantilla para " + drifting.action.label)) {
    const { action } = drifting;
    const source = action.tasks.find((task) => task.finishedAt !== null && !isAgentTask(task)) ?? action.tasks[0];
    const title = shortTitle("Plantilla para " + quoted(action.label));
    const why = quoted(action.label) + " tarda en promedio " + Math.round(action.average!) + " min frente a " + Math.round(action.planned!) +
      " previstos (" + action.tasks.length + " veces). Una plantilla o lista de pasos ataca la causa del desvío en vez de alargar cada bloque.";
    result.push({
      id: "beyond:template", group: "beyond", title, why, check: "Que las próximas " + quoted(action.label) + " tarden cerca de lo previsto.",
      minutes: 30, taskId: null, score: 0.9 + Math.min(1, drifting.extra / 300), preferred: null,
      draft: {
        title, client: action.clients.length === 1 ? action.clients[0] : null, category: "planning", description: why,
        quality: { kind: "template", of: source.id },
        steps: ["Anotar los pasos que se repiten y dónde se pierde el tiempo", "Escribir la plantilla o lista de verificación", "Usarla en la próxima " + quoted(action.label)],
      },
    });
  }

  // Manual work done again and again that an agent could take.
  const recent = dayStart - 30 * DAY;
  const delegable = actions.flatMap((action) => {
    if (action.agent === recurringTemplate || action.tasks.some(isAgentTask) || ["review", "personal", "meetings"].includes(action.type)) return [];
    const times = action.tasks.filter((task) => (task.finishedAt ?? task.createdAt) >= recent).length;
    if (times < 3 || !action.savedPerRun || action.savedPerRun < 5) return [];
    return [{ action, value: action.savedPerRun * times }];
  }).sort((a, b) => b.value - a.value)[0];
  if (delegable && !mentioned(delegable.action.label)) {
    const { action } = delegable;
    const title = shortTitle("Delegar " + quoted(action.label) + " a un agente de IA");
    const why = "Hiciste " + quoted(action.label) + " " + action.tasks.length + " veces" +
      (action.average ? ", unos " + Math.round(action.average) + " min cada una" : "") + ". " + action.agent.recommendation +
      " Ahorro estimado: " + action.savedPerRun + " min por vez.";
    result.push({
      id: "beyond:delegate", group: "beyond", title, why, check: "Tus minutos por cada " + quoted(action.label) + " en las próximas 2 semanas.",
      minutes: 30, taskId: null, score: 0.8 + Math.min(1, delegable.value / 120), preferred: null,
      draft: {
        title, client: action.clients.length === 1 ? action.clients[0] : null, category: "planning", description: why + "\n\n" + action.agent.instructions,
        quality: null,
        steps: ["Escribir la instrucción: entradas, pasos y resultado esperado", "Probarla con la próxima " + quoted(action.label), "Revisar el resultado y ajustar la instrucción"],
      },
    });
  }
  return result;
}

/** A client that has gone quiet, or is below its share of time, preferring the ones the user named in the context. */
function balanceCandidate(tasks: Task[], dayTasks: Task[], dayStart: number, now: number, context: string, targets: ClientTargets): Candidate | null {
  const named = plain(context);
  const names = clientNames(tasks);
  const dayClients = new Set(dayTasks.filter((task) => task.finishedAt === null).flatMap((task) => clientOf(task) ? [clientKey(clientOf(task)!)] : []));
  type Gap = { name: string; reason: string; score: number };
  const gaps: Gap[] = [];
  for (const name of names) {
    const key = clientKey(name);
    if (dayClients.has(key) || targets[key] === 0) continue;
    const own = tasks.filter((task) => clientOf(task) && clientKey(clientOf(task)!) === key);
    const activity = own.flatMap((task) => [task.finishedAt ?? 0, ...task.sessions.map(({ end }) => end)]).filter((at) => at < dayStart);
    const last = activity.length ? Math.max(...activity) : 0;
    const before = own.filter((task) => (task.finishedAt ?? task.createdAt) >= dayStart - 60 * DAY).length;
    const quietDays = last ? Math.floor((dayStart - last) / DAY) : Infinity;
    const inContext = named.includes(plain(name));
    if (before >= 3 && quietDays >= 4 && Number.isFinite(quietDays)) {
      gaps.push({ name, score: quietDays / 7 + (inContext ? 0.5 : 0),
        reason: name + " lleva " + quietDays + " días sin actividad registrada, y en los últimos 60 días tuvo " + before + " tareas." +
          (inContext ? " Lo nombras en tu contexto." : "") });
    }
  }
  if (Object.keys(targets).length) {
    const period = { start: dayStart - 14 * DAY, end: dayStart };
    const minutesByClient = new Map<string, number>();
    for (const task of tasks) {
      const client = clientOf(task);
      if (client) minutesByClient.set(clientKey(client), (minutesByClient.get(clientKey(client)) ?? 0) + minutesIn(task, period, now));
    }
    for (const balance of clientBalance(tasks, minutesByClient, targets)) {
      if (balance.missing < 60 || dayClients.has(balance.key) || gaps.some((gap) => clientKey(gap.name) === balance.key)) continue;
      gaps.push({ name: balance.name, score: balance.missing / 240,
        reason: "En las últimas 2 semanas " + balance.name + " tuvo el " + Math.round(balance.actual * 100) + " % de tu tiempo, y tu meta es el " +
          Math.round(balance.target * 100) + " %." });
    }
  }
  const gap = gaps.sort((a, b) => b.score - a.score)[0];
  if (!gap) return null;
  const key = clientKey(gap.name);
  const next = tasks.filter((task) => task.finishedAt === null && !isAgentTask(task) && clientOf(task) && clientKey(clientOf(task)!) === key)
    .sort((a, b) => (a.goal ?? Infinity) - (b.goal ?? Infinity))[0];
  const title = next ? shortTitle("Bloque para " + gap.name + ": " + next.title) : "Bloque para " + gap.name + ": revisar pendientes y siguiente paso";
  return {
    id: "beyond:balance", group: "beyond", title, why: gap.reason + " Un cliente sin atención acumula riesgo aunque hoy no haya urgencias.",
    check: "Minutos para " + gap.name + " esta semana.", minutes: 60, taskId: next?.id ?? null, score: 0.7 + Math.min(1, gap.score), preferred: null,
    draft: next ? null : {
      title, client: gap.name, category: "focus", description: gap.reason, quality: null,
      steps: ["Revisar qué quedó pendiente", "Hacer el siguiente paso más importante", "Avisar al cliente del avance"],
    },
  };
}

/** Closes the loop once a week: look at what Pulso measured and choose what to change. */
function weeklyReviewCandidate(tasks: Task[], dayStart: number, weekdayIndex: number): Candidate | null {
  if (weekdayIndex !== 0 && weekdayIndex !== 4) return null;
  const recent = tasks.some((task) => (task.plannedStart ?? task.finishedAt ?? task.createdAt) >= dayStart - 6 * DAY &&
    /\b(retro\w*|revision semanal|revision del sistema|planeacion semanal|planificacion semanal|plan semanal)\b/.test(plain(task.title)));
  if (recent) return null;
  const title = "Revisión semanal del sistema";
  const why = "Pulso mide tus hábitos y rutinas, pero el sistema solo cambia si cada semana revisas qué funcionó y eliges un experimento. Sin ese ciclo, las mediciones no se convierten en decisiones.";
  return {
    id: "beyond:weekly", group: "beyond", title, why, check: "Un experimento elegido y en la agenda cada semana.", minutes: 30, taskId: null,
    score: 0.75, preferred: weekdayIndex === 0 ? 8 * 60 : 16 * 60,
    draft: {
      title, client: null, category: "planning", description: why, quality: null,
      steps: ["Leer «Hábitos, rutinas y sus consecuencias» en Análisis", "Elegir un experimento para esta semana y ponerlo en la agenda",
        "Decidir qué tarea repetida delegar o convertir en plantilla", "Actualizar el contexto para el análisis"],
    },
  };
}

/** The most useful thing to learn, when nothing was studied around that day. */
function studyCandidate(tasks: Task[], dayTasks: Task[], dayStart: number, now: number, context: string, topics: StudyTopic[]): Candidate | null {
  const pending = [...dayTasks, ...tasks].some((task) => isLearning(task) && /^estudiar:/i.test(task.title) &&
    (task.finishedAt === null || Math.abs(dayStart - task.finishedAt) < 3 * DAY));
  const best = pending ? undefined : studySuggestions(tasks, now, { context, topics, limit: 1 })[0];
  if (!best) return null;
  const { topic } = best;
  const fields = studyTask(topic);
  return {
    id: "beyond:study", group: "beyond", title: fields.title, why: best.reasons.join(" ") + " " + topic.what, check: topic.check, minutes: topic.minutes, taskId: null,
    score: 0.6 + Math.min(1, best.score / 2), preferred: null,
    draft: { title: fields.title, client: topic.client, category: fields.category, description: fields.description, quality: null, steps: (fields.subtasks ?? []).map((step) => step.title) },
  };
}

/** Free time on the day, as [start, end] in minutes after midnight, between `from` and DAY_END. */
function freeSlots(busy: [number, number][], from: number): [number, number][] {
  const sorted = [...busy].sort((a, b) => a[0] - b[0]);
  const slots: [number, number][] = [];
  let at = from;
  for (const [start, end] of sorted) {
    if (end <= at) continue;
    if (start > at) slots.push([at, Math.min(start, DAY_END)]);
    at = Math.max(at, end);
    if (at >= DAY_END) break;
  }
  if (at < DAY_END) slots.push([at, DAY_END]);
  return slots.filter(([start, end]) => end > start);
}

/** A time the user chose before (a habit's usual start) may come before the work day, but never before `floor`. */
function place(busy: [number, number][], from: number, floor: number, minutes: number, preferred: number | null): number | null {
  const slots = freeSlots(busy, preferred !== null && preferred >= floor ? Math.min(from, preferred) : from);
  const fits = (start: number) => slots.some(([a, b]) => start >= a && start + minutes <= b);
  if (preferred !== null && preferred >= floor && fits(preferred)) return preferred;
  const after = Math.max(preferred ?? from, from);
  const slot = slots.find(([a, b]) => Math.max(a, after) + minutes <= b) ?? slots.find(([a, b]) => a + minutes <= b);
  if (!slot) return null;
  return slot[0] >= after ? slot[0] : Math.max(slot[0], after);
}

/**
 * Systemic tasks for a day (today or later): what already works, placed at its best time, and changes to the system
 * the user is not making yet. Each one says why and what to watch; none is created until the user adds it.
 */
export function dayPlan(tasks: Task[], date: string, now: number, { findings, context = "", targets = {}, topics = [], outcomes = [] }: {
  findings: Findings; context?: string; targets?: ClientTargets; topics?: StudyTopic[];
  /** How the user answered the suggestions of other days. */
  outcomes?: DayOutcome[];
}): DaySuggestion[] {
  const today = dayKey(now);
  if (date < today) return [];
  const dayStart = fromLocalTime(date);
  const weekdayIndex = weekdayOf(dayStart + 12 * hour);
  const dayTasks = tasksForDay(tasks, date, now);
  const found = [
    ...activityCandidates(findings, dayTasks, tasks, weekdays[weekdayIndex]),
    ...patternCandidates(findings, dayTasks, date, now),
    reviewCandidate(tasks, dayTasks, dayStart, now),
    ...leverageCandidates(tasks, dayTasks, dayStart, now),
    balanceCandidate(tasks, dayTasks, dayStart, now, context, targets),
    weeklyReviewCandidate(tasks, dayStart, weekdayIndex),
    studyCandidate(tasks, dayTasks, dayStart, now, context, topics),
  ].filter((item): item is Candidate => item !== null);
  // What the user follows weighs more; what they turned down today, or keep ignoring, is left out.
  const learned = learnFrom(outcomes, tasks, date);
  const dismissed = dismissedOn(outcomes, date);
  const candidates = found.flatMap((item) => {
    const factor = item.draft ? learned.factorOf(item.id) : 1;
    return factor < MIN_FACTOR || dismissed.has(item.id) ? [] : [{ ...item, score: item.score * factor }];
  });

  const works = candidates.filter((item) => item.group === "works").sort((a, b) => b.score - a.score).slice(0, MAX_WORKS);
  const beyond = candidates.filter((item) => item.group === "beyond").sort((a, b) => b.score - a.score).slice(0, MAX_BEYOND);

  // Planned tasks keep their time; suggestions with a preferred time go first, then the rest fill the gaps.
  const busy: [number, number][] = dayTasks.filter((task) => task.plannedStart != null && dayKey(task.plannedStart) === date && statusOf(task) !== "done")
    .map((task) => {
      const start = minutesOfDay(task.plannedStart!);
      return [start, start + (task.effort ?? 30)];
    });
  const early = findings.factors.find((factor) => factor.id === "pattern:early")?.startBy;
  let from = early !== undefined ? Math.max(5 * 60, early - 15) : DEFAULT_START;
  let floor = 5 * 60;
  if (date === today) {
    floor = Math.max(floor, Math.ceil(minutesOfDay(now) / 5) * 5);
    from = Math.max(from, floor);
  }
  const ordered = [...works, ...beyond].sort((a, b) => Number(a.preferred === null) - Number(b.preferred === null) || b.score - a.score);
  const placed = new Map<string, number | null>();
  for (const item of ordered) {
    const start = from < DAY_END ? place(busy, from, floor, item.minutes, item.preferred) : null;
    placed.set(item.id, start);
    if (start !== null) busy.push([start, start + item.minutes]);
  }
  const toSuggestion = ({ preferred: _preferred, ...item }: Candidate): DaySuggestion => {
    const start = placed.get(item.id) ?? null;
    return { ...item, start: start === null ? null : dayStart + start * minute };
  };
  const byTime = (a: DaySuggestion, b: DaySuggestion) => (a.start ?? Infinity) - (b.start ?? Infinity);
  return [...works.map(toSuggestion).sort(byTime), ...beyond.map(toSuggestion).sort(byTime)];
}

/** The task a suggestion creates, planned at its time on the day. */
export function suggestionTask(suggestion: DaySuggestion): TaskFields | null {
  const { draft, start, minutes } = suggestion;
  if (!draft) return null;
  const note = "Sugerida por Pulso. " + suggestion.why + " Para comprobarlo: " + suggestion.check;
  return {
    title: draft.title,
    client: draft.client,
    category: draft.category,
    description: (draft.description && draft.description !== suggestion.why ? draft.description + "\n\n" : "") + note,
    goal: start === null ? null : start + minutes * minute,
    effort: minutes,
    recurring: false,
    execution: "personal",
    plannedStart: start,
    subtasks: draft.steps.slice(0, 50).map((step) => newSubtask(shortTitle(step, 200))),
    quality: draft.quality,
    reward: "auto",
  };
}

/** What ChatGPT receives to go beyond the engine: the day, the measured patterns, the routines and the clients. */
export function dayPlanPayload(tasks: Task[], date: string, now: number, findings: Findings, suggestions: DaySuggestion[], learned?: Learned) {
  const dayStart = fromLocalTime(date);
  const time = (at: number | null | undefined) => at == null ? null : (dayKey(at) === date ? "" : dayKey(at) + " ") + clockTime(at);
  const dayTasks = tasksForDay(tasks, date, now);
  const actions = repeatedActions(tasks.filter((task) => !task.quality), { start: dayStart - 30 * DAY, end: dayStart + DAY }, now)
    .sort((a, b) => b.tasks.length - a.tasks.length).slice(0, 15);
  const clients = clientNames(tasks).map((name) => {
    const key = clientKey(name);
    const own = tasks.filter((task) => clientOf(task) && clientKey(clientOf(task)!) === key);
    const recent = own.filter((task) => (task.finishedAt ?? task.createdAt) >= dayStart - 30 * DAY);
    const last = Math.max(0, ...own.flatMap((task) => [task.finishedAt ?? 0, ...task.sessions.map(({ end }) => end)]).filter((at) => at < now));
    return {
      cliente: name,
      tareasUltimos30Dias: recent.length,
      deAgentes: recent.filter(isAgentTask).length,
      abiertas: own.filter((task) => task.finishedAt === null).length,
      ultimaActividad: last ? dayKey(last) : null,
      ejemplos: recent.slice(0, 6).map((task) => task.title.slice(0, 80)),
    };
  });
  return {
    fecha: date,
    diaDeLaSemana: weekdays[weekdayOf(dayStart + 12 * hour)],
    momento: date === dayKey(now) ? "hoy, son las " + clockTime(now) : "día futuro",
    tareasDelDia: dayTasks.slice(0, 40).map((task) => ({
      titulo: task.title.slice(0, 100), cliente: clientOf(task), categoria: categories[task.category],
      quien: isAgentTask(task) ? "agente de IA" : "yo", estado: statusLabel(task),
      inicioPrevisto: time(task.plannedStart), horaMeta: time(task.goal), minutosPrevistos: task.effort,
    })),
    sugerenciasDelMotor: suggestions.map((item) => ({ titulo: item.title, hora: time(item.start), porQue: item.why.slice(0, 300) })),
    patrones: patternsBrief(findings),
    respuestaASugerencias: learned ? learnedPayload(learned) : [],
    accionesRepetidas: actions.map((action) => ({
      accion: action.label.slice(0, 80), tipo: actionTypeOf(action.tasks[0]), veces: action.tasks.length, clientes: action.clients,
      minutosPorVez: action.average === null ? null : Math.round(action.average),
      minutosPrevistos: action.planned === null ? null : Math.round(action.planned),
      conAgente: action.tasks.filter(isAgentTask).length,
    })),
    clientes: clients,
    reprocesos: reworksPayload(reworkStats(tasks, { start: dayStart - 30 * DAY, end: dayStart + DAY }, now)),
    cuellosDeBotella: bottlenecksPayload(bottleneckStats(tasks, { start: dayStart - 30 * DAY, end: dayStart + DAY })),
  };
}

