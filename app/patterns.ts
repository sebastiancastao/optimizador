import { actionTypeOf, repeatedActions } from "./actions";
import type { Checkin } from "./checkins";
import { weekdayOf, weekdays } from "./productivity";
import { clockTime, dayKey, fromLocalTime, isAgentTask, personalIntervals, plainText, type Session, statusOf, type Task } from "./tasks";

// Pulso looks at what you do (habits, routines, how your days are shaped) and compares the days
// with each one against the days without it. These are correlations from your own history, not proof.

const minute = 60_000;
const hour = 3_600_000;
const day = 86_400_000;

export const PATTERN_DAYS = 90;
/** Fewer days than this on either side of a comparison, and no effect is claimed. */
export const MIN_DAYS = 3;
/** Smaller relative changes (or rate changes, in points) count as no clear effect. */
export const CLEAR_CHANGE = 0.1;
/** How long after a habit its immediate effect is measured. */
const AFTER = 3 * hour;
/** A day counts as a work day from this many minutes of work, or one finished work task. */
const WORK_DAY_MINUTES = 15;

/** Life habits, recognized by words in the title or description. */
export const habitFamilies = [
  { id: "exercise", label: "Ejercicio", keywords: /\b(ejercicio\w*|gym|gimnasio|entren\w*|correr|trot\w*|running|yoga|pilates|crossfit|bici\w*|ciclismo|nadar|natacion|pesas|cardio|deporte\w*|futbol|tenis|padel|workout|spinning|caminata\w*|caminar|boxeo|funcional)\b/ },
  { id: "rest", label: "Descanso", keywords: /\b(siesta\w*|descans\w*|pausa\w*|dormir|sueno)\b/ },
  { id: "mind", label: "Meditación", keywords: /\b(medit\w*|mindfulness|respiraci\w*|journal\w*|diario|terapia)\b/ },
  { id: "reading", label: "Lectura", keywords: /\b(leer|lectura\w*|libros?)\b/ },
  { id: "learning", label: "Estudio", keywords: /\b(curso\w*|clases?|aprend\w*|idioma\w*|ingles|estudiar)\b/ },
  { id: "meals", label: "Comidas", keywords: /\b(almuerz\w*|almorzar|desayun\w*|cena|cenar|comida\w*|comer)\b/ },
] as const;
export type HabitId = (typeof habitFamilies)[number]["id"];

/** A habit only when nothing marks it as work: «Informe del ejercicio fiscal» is a report. */
export function habitOf(task: Task): HabitId | null {
  if (isAgentTask(task) || task.quality) return null;
  if (task.category !== "personal" && !["personal", "other"].includes(actionTypeOf(task))) return null;
  const text = plainText(task);
  // A study session keeps its family whatever it is about: «Estudiar: pausas activas» is not a rest.
  if (/^estudiar:/.test(text)) return "learning";
  return habitFamilies.find(({ keywords }) => keywords.test(text))?.id ?? null;
}

export type Comparison = {
  /** score: a level from 1 to 5, such as your mood. */
  unit: "minutes" | "tasks" | "rate" | "score";
  with: number;
  without: number;
  daysWith: number;
  daysWithout: number;
  /** Relative change for minutes, tasks and scores (0.2 = 20 % more); difference for rates (0.2 = 20 points). */
  change: number | null;
};
export type EffectId = "sameDay" | "nextDay" | "after" | "completed" | "onTime" | "mood" | "energy";
export const effectLabels: Record<EffectId, string> = {
  sameDay: "Trabajo ese día",
  nextDay: "Trabajo al día siguiente",
  after: "Trabajo en las 3 h siguientes",
  completed: "Tareas terminadas ese día",
  onTime: "Metas cumplidas a tiempo",
  mood: "Ánimo ese día",
  energy: "Energía ese día",
};

export type Frequency = {
  days: number;
  perWeek: number;
  /** Times per week over the last 4 weeks (or the whole window, if shorter). */
  recentPerWeek: number;
  /** Change in weekly frequency, last 4 weeks against the 4 before. null without enough history. */
  trend: number | null;
  lastDaysAgo: number;
  /** Usual start, in minutes after midnight (Bogotá); null when it varies too much to have one. */
  usualStart: number | null;
  usualDays: string[];
  /** Minutes per day it is done, when timed. */
  minutes: number | null;
};

export type Timing = { morning: number; later: number; daysMorning: number; daysLater: number; change: number | null };
export type Confidence = "insuficiente" | "baja" | "media" | "alta";
export type FactorKind = "habit" | "routine" | "pattern";
export const factorKindLabels: Record<FactorKind, string> = { habit: "Hábito", routine: "Rutina", pattern: "Patrón del día" };

export type Factor = {
  id: string;
  label: string;
  kind: FactorKind;
  /** What «with» means, e.g. «Días con ejercicio». */
  withLabel: string;
  withoutLabel: string;
  frequency: Frequency | null;
  effects: Partial<Record<EffectId, Comparison>>;
  timing: Timing | null;
  /** The clearest effect on how much you work, if any. */
  main: EffectId | null;
  confidence: Confidence;
  taskIds: string[];
  /** The open task to work on next, or the latest one. */
  taskId: string | null;
  /** For the «start early» pattern: the start time it measures, in minutes after midnight. */
  startBy?: number;
};

export type SystemAction = {
  id: string;
  title: string;
  detail: string;
  tone: "positive" | "warning" | "neutral";
  factorId: string | null;
  taskId: string | null;
  score: number;
};

export type Findings = {
  windowDays: number;
  workDays: number;
  factors: Factor[];
  actions: SystemAction[];
  /** Whether any life habit was found; without one there is nothing to say about their effect. */
  habitsFound: boolean;
};

const ownSessions = (task: Task, now: number): Session[] =>
  task.runningSince === null ? task.sessions : [...task.sessions, { start: task.runningSince, end: now }];

const mean = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const midnightOf = (timestamp: number) => fromLocalTime(dayKey(timestamp));
const offsetOf = (timestamp: number) => (timestamp - midnightOf(timestamp)) / minute;
const nextKey = (key: string) => dayKey(fromLocalTime(key) + day + hour);

type Occurrence = { day: string; start: number; end: number; minutes: number };

/** One entry per day the tasks were worked on, or finished without a timer. */
function occurrences(tasks: Task[], now: number, from: number): Occurrence[] {
  const byDay = new Map<string, Occurrence>();
  const add = (start: number, end: number, minutes: number) => {
    if (end < from || start > now) return;
    const key = dayKey(start);
    const entry = byDay.get(key);
    if (!entry) byDay.set(key, { day: key, start, end, minutes });
    else {
      entry.start = Math.min(entry.start, start);
      entry.end = Math.max(entry.end, end);
      entry.minutes += minutes;
    }
  };
  for (const task of tasks) {
    const sessions = ownSessions(task, now);
    for (const { start, end } of sessions) add(start, end, (end - start) / minute);
    if (!sessions.length && task.finishedAt !== null) {
      const length = (task.effort ?? 0) * minute;
      const start = task.plannedStart != null && task.plannedStart <= task.finishedAt ? task.plannedStart : task.finishedAt - length;
      add(start, Math.max(start, task.finishedAt), 0);
    }
  }
  return [...byDay.values()].sort((a, b) => a.start - b.start);
}

type Outcomes = {
  work: Map<string, number>;
  completed: Map<string, number>;
  due: Map<string, number>;
  onTime: Map<string, number>;
  intervals: Session[];
  /** The same intervals, cut at midnight and filed by day. */
  byDay: Map<string, Session[]>;
};

/** Minutes of work per day (time on two tasks at once counts once), and finished and due tasks. */
function outcomes(tasks: Task[], now: number, from: number): Outcomes {
  const intervals = personalIntervals(tasks, now, from);
  const work = new Map<string, number>();
  const byDay = new Map<string, Session[]>();
  for (const { start, end } of intervals) {
    for (let at = start; at < end;) {
      const key = dayKey(at);
      const next = Math.min(end, fromLocalTime(key) + day);
      work.set(key, (work.get(key) ?? 0) + (next - at) / minute);
      byDay.set(key, [...(byDay.get(key) ?? []), { start: at, end: next }]);
      at = next;
    }
  }
  const completed = new Map<string, number>();
  const due = new Map<string, number>();
  const onTime = new Map<string, number>();
  const bump = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1);
  for (const task of tasks) {
    if (task.finishedAt !== null && task.finishedAt >= from) bump(completed, dayKey(task.finishedAt));
    if (task.goal === null || task.goal < from || task.goal > now) continue;
    const key = dayKey(task.goal);
    bump(due, key);
    if (task.finishedAt !== null && task.finishedAt <= task.goal) bump(onTime, key);
  }
  return { work, completed, due, onTime, intervals, byDay };
}

/** Minutes of work between two times less than a day apart. */
function workBetween(data: Outcomes, from: number, to: number) {
  const days = new Set([dayKey(from), dayKey(to)]);
  let total = 0;
  for (const key of days) {
    for (const { start, end } of data.byDay.get(key) ?? []) total += Math.max(0, Math.min(end, to) - Math.max(start, from));
  }
  return total / minute;
}

function compare(unit: Comparison["unit"], withValues: number[], withoutValues: number[]): Comparison | null {
  if (!withValues.length || !withoutValues.length) return null;
  const withMean = mean(withValues);
  const withoutMean = mean(withoutValues);
  const change = unit === "rate" ? withMean - withoutMean : withoutMean > 0 ? withMean / withoutMean - 1 : null;
  return { unit, with: withMean, without: withoutMean, daysWith: withValues.length, daysWithout: withoutValues.length, change };
}

/** On-time rates are pooled over all the goals of each group of days. */
function compareRate(data: Outcomes, withDays: string[], withoutDays: string[]): Comparison | null {
  const pool = (days: string[]) => {
    const counted = days.filter((key) => data.due.get(key));
    const due = counted.reduce((sum, key) => sum + data.due.get(key)!, 0);
    return { days: counted.length, rate: due ? counted.reduce((sum, key) => sum + (data.onTime.get(key) ?? 0), 0) / due : 0 };
  };
  const a = pool(withDays);
  const b = pool(withoutDays);
  if (!a.days || !b.days) return null;
  return { unit: "rate", with: a.rate, without: b.rate, daysWith: a.days, daysWithout: b.days, change: a.rate - b.rate };
}

export const isClear = (comparison: Comparison | null | undefined): comparison is Comparison & { change: number } =>
  Boolean(comparison && comparison.change !== null && comparison.daysWith >= MIN_DAYS && comparison.daysWithout >= MIN_DAYS &&
    Math.abs(comparison.change) >= CLEAR_CHANGE);

function confidenceOf(comparison: Comparison | null | undefined): Confidence {
  const days = comparison ? Math.min(comparison.daysWith, comparison.daysWithout) : 0;
  return days < MIN_DAYS ? "insuficiente" : days < 6 ? "baja" : days < 12 ? "media" : "alta";
}

function mainEffect(effects: Factor["effects"], ids: EffectId[]): EffectId | null {
  const clear = ids.filter((id) => isClear(effects[id]));
  return clear.sort((a, b) => Math.abs(effects[b]!.change!) - Math.abs(effects[a]!.change!))[0] ?? null;
}

type Context = {
  now: number;
  from: number;
  windowDays: number;
  /** Past work days (today is still in progress), oldest first. */
  workDays: string[];
  isWorkDay: Set<string>;
  work: Task[];
  /** How you felt each day with check-ins, by day. */
  feelings: Map<string, Feelings>;
};

type Feelings = Record<"mood" | "energy" | "stress" | "sleep", number | null>;

/** The average of each day. What you said counts; camera estimates only fill the days without it. */
function feelingsByDay(checkins: Checkin[]) {
  const byDay = new Map<string, Checkin[]>();
  for (const checkin of checkins) byDay.set(dayKey(checkin.at), [...(byDay.get(dayKey(checkin.at)) ?? []), checkin]);
  return new Map([...byDay].map(([key, list]): [string, Feelings] => {
    const average = (field: keyof Feelings) => {
      const known = list.filter((checkin) => checkin[field] !== null);
      const said = known.filter((checkin) => checkin.confirmed);
      const values = (said.length ? said : known).map((checkin) => checkin[field]!);
      return values.length ? mean(values) : null;
    };
    return [key, { mood: average("mood"), energy: average("energy"), stress: average("stress"), sleep: average("sleep") }];
  }));
}

/** Compares the work days with an activity against those without it. */
function activityFactor(ctx: Context, id: string, label: string, kind: "habit" | "routine", members: Task[]): Factor | null {
  const found = occurrences(members, ctx.now, ctx.from);
  if (!found.length) return null;
  const memberIds = new Set(members.map((task) => task.id));
  // Routines are work themselves, so their own time does not count as the effect.
  const data = outcomes(ctx.work.filter((task) => !memberIds.has(task.id)), ctx.now, ctx.from);
  const byDay = new Map(found.map((occurrence) => [occurrence.day, occurrence]));
  const withDays = ctx.workDays.filter((key) => byDay.has(key));
  const withoutDays = ctx.workDays.filter((key) => !byDay.has(key));
  const minutesOf = (key: string) => data.work.get(key) ?? 0;

  const effects: Factor["effects"] = {};
  const sameDay = compare("minutes", withDays.map(minutesOf), withoutDays.map(minutesOf));
  if (sameDay) effects.sameDay = sameDay;
  const following = (days: string[]) => days.map(nextKey).filter((key) => ctx.isWorkDay.has(key)).map(minutesOf);
  const nextDay = compare("minutes", following(withDays), following(withoutDays));
  if (nextDay) effects.nextDay = nextDay;
  const completed = compare("tasks", withDays.map((key) => data.completed.get(key) ?? 0), withoutDays.map((key) => data.completed.get(key) ?? 0));
  if (completed) effects.completed = completed;
  const onTime = compareRate(data, withDays, withoutDays);
  if (onTime) effects.onTime = onTime;

  // How you felt, on any day with a check-in: habits matter on days off too.
  for (const id of kind === "habit" ? ["mood", "energy"] as const : []) {
    const known = [...ctx.feelings].filter(([key, feelings]) => feelings[id] !== null && fromLocalTime(key) >= ctx.from);
    const values = (has: boolean) => known.filter(([key]) => byDay.has(key) === has).map(([, feelings]) => feelings[id]!);
    const comparison = compare("score", values(true), values(false));
    if (comparison) effects[id] = comparison;
  }

  // Right after the activity, against the same hours of the days without it.
  const timed = withDays.map((key) => byDay.get(key)!).filter((occurrence) => occurrence.end + AFTER <= ctx.now);
  if (timed.length && withoutDays.length) {
    const afterValues = timed.map(({ end }) => workBetween(data, end, end + AFTER));
    const baseline = timed.map(({ end }) => {
      const offset = end - midnightOf(end);
      return mean(withoutDays.map((key) => workBetween(data, fromLocalTime(key) + offset, fromLocalTime(key) + offset + AFTER)));
    });
    const after = compare("minutes", afterValues, baseline);
    if (after) effects.after = { ...after, daysWithout: withoutDays.length };
  }

  // Morning against later, over the work days with the activity.
  const morning = withDays.filter((key) => offsetOf(byDay.get(key)!.start) < 12 * 60);
  const later = withDays.filter((key) => offsetOf(byDay.get(key)!.start) >= 12 * 60);
  const timing = morning.length >= 2 && later.length >= 2 ? (() => {
    const a = mean(morning.map(minutesOf));
    const b = mean(later.map(minutesOf));
    return { morning: a, later: b, daysMorning: morning.length, daysLater: later.length, change: b > 0 ? a / b - 1 : null };
  })() : null;

  const midnight = midnightOf(ctx.now);
  const recent = found.filter(({ start }) => start >= midnight - 27 * day).length;
  const previous = found.filter(({ start }) => start >= midnight - 55 * day && start < midnight - 27 * day).length;
  const counts = weekdays.map(() => 0);
  for (const { start } of found) counts[weekdayOf(start)]++;
  const usualDays = weekdays.filter((_, index) => counts[index] >= 2 && counts[index] >= found.length * 0.25)
    .sort((a, b) => counts[weekdays.indexOf(b)] - counts[weekdays.indexOf(a)]).slice(0, 3);
  const timedMinutes = found.filter(({ minutes }) => minutes >= 1).map(({ minutes }) => minutes);
  const startTimes = found.map(({ start }) => offsetOf(start));
  const usualStart = Math.round(median(startTimes));
  const frequency: Frequency = {
    days: found.length,
    perWeek: found.length / (ctx.windowDays / 7),
    recentPerWeek: ctx.windowDays >= 28 ? recent / 4 : found.length / (ctx.windowDays / 7),
    trend: ctx.windowDays >= 56 && previous > 0 ? recent / previous - 1 : null,
    lastDaysAgo: Math.round((midnight - midnightOf(found.at(-1)!.start)) / day),
    // Only a usual time if most days start within 90 minutes of it.
    usualStart: startTimes.filter((offset) => Math.abs(offset - usualStart) <= 90).length >= startTimes.length * 0.6 ? usualStart : null,
    usualDays,
    minutes: timedMinutes.length ? mean(timedMinutes) : null,
  };

  const main = mainEffect(effects, ["sameDay", "nextDay", "after"]);
  const order = { running: 0, paused: 1, pending: 2, done: 3 };
  const next = [...members].sort((a, b) => order[statusOf(a)] - order[statusOf(b)] || (b.finishedAt ?? b.createdAt) - (a.finishedAt ?? a.createdAt))[0];
  const lower = label.toLocaleLowerCase("es");
  return {
    id, label, kind,
    withLabel: "Días con " + lower, withoutLabel: "Días sin " + lower,
    frequency, effects, timing, main,
    confidence: confidenceOf(main ? effects[main] : effects.sameDay),
    taskIds: members.map((task) => task.id),
    taskId: next?.id ?? null,
  };
}

/** Compares work days that have a trait with those that do not. */
function patternFactor(ctx: Context, id: string, label: string, withLabel: string, withoutLabel: string,
  has: (key: string) => boolean | null, excluded: Task[] = []): Factor | null {
  const known = ctx.workDays.filter((key) => has(key) !== null);
  const withDays = known.filter((key) => has(key));
  const withoutDays = known.filter((key) => !has(key));
  if (withDays.length < MIN_DAYS || withoutDays.length < MIN_DAYS) return null;
  const skip = new Set(excluded.map((task) => task.id));
  const data = outcomes(ctx.work.filter((task) => !skip.has(task.id)), ctx.now, ctx.from);
  const minutesOf = (key: string) => data.work.get(key) ?? 0;
  const effects: Factor["effects"] = {};
  const sameDay = compare("minutes", withDays.map(minutesOf), withoutDays.map(minutesOf));
  if (sameDay) effects.sameDay = sameDay;
  const completed = compare("tasks", withDays.map((key) => data.completed.get(key) ?? 0), withoutDays.map((key) => data.completed.get(key) ?? 0));
  if (completed) effects.completed = completed;
  const onTime = compareRate(data, withDays, withoutDays);
  if (onTime) effects.onTime = onTime;
  const main = mainEffect(effects, ["sameDay", "onTime"]);
  return {
    id, label, kind: "pattern", withLabel, withoutLabel, frequency: null, effects, timing: null, main,
    confidence: confidenceOf(main ? effects[main] : effects.sameDay), taskIds: excluded.map((task) => task.id), taskId: null,
  };
}

const percent = (change: number) => (change > 0 ? "+" : "−") + Math.round(Math.abs(change) * 100) + " %";
const points = (change: number) => (change > 0 ? "+" : "−") + Math.round(Math.abs(change) * 100) + " puntos";
export const changeLabel = (comparison: Comparison) => comparison.change === null ? "—"
  : comparison.unit === "rate" ? points(comparison.change) : percent(comparison.change);
const whenLabels: Partial<Record<EffectId, string>> = { sameDay: "ese mismo día", nextDay: "al día siguiente", after: "en las 3 horas siguientes" };
const timesPerWeek = (value: number) => {
  const rounded = Math.round(value * 10) / 10;
  return rounded < 1 ? "menos de una vez por semana" : String(rounded).replace(".", ",") + (rounded === 1 ? " vez" : " veces") + " por semana";
};
const confidenceWeight: Record<Confidence, number> = { insuficiente: 0, baja: 1, media: 1.5, alta: 2 };

function timingHint(factor: Factor) {
  const { timing } = factor;
  if (!timing || Math.min(timing.morning, timing.later) <= 0) return null;
  const gain = Math.max(timing.morning, timing.later) / Math.min(timing.morning, timing.later) - 1;
  if (gain < 0.15) return null;
  const better = timing.morning > timing.later ? "por la mañana" : "a partir del mediodía";
  return { better, gain, text: "Cuando lo haces " + better + " trabajas " + Math.round(gain * 100) + " % más ese día." };
}

/** «Lo sueles hacer hacia las 06:30, los lunes y miércoles.» */
function usualText(frequency: Frequency) {
  const parts = [
    frequency.usualStart !== null && "hacia las " + clockTime(fromLocalTime("2026-01-01") + frequency.usualStart * minute),
    frequency.usualDays.length > 0 && "los " + frequency.usualDays.map((name) => {
      const lower = name.toLocaleLowerCase("es");
      return lower.endsWith("s") ? lower : lower + "s";
    }).join(", ").replace(/, ([^,]*)$/, " y $1"),
  ].filter(Boolean);
  return parts.length ? " Lo sueles hacer " + parts.join(", ") + "." : "";
}

function activityActions(factor: Factor): SystemAction[] {
  const frequency = factor.frequency!;
  const lower = factor.label.toLocaleLowerCase("es");
  const hint = timingHint(factor);
  const base = { factorId: factor.id, taskId: factor.taskId };
  const result: SystemAction[] = [];
  const effect = factor.main && factor.effects[factor.main];
  if (factor.main && effect?.change != null) {
    const strength = Math.abs(effect.change) * confidenceWeight[factor.confidence];
    const evidence = factor.withLabel + ": trabajas " + percent(effect.change) + " " + whenLabels[factor.main] +
      " (" + effect.daysWith + " días con, " + effect.daysWithout + " sin).";
    const usual = usualText(frequency);
    if (effect.change > 0) {
      const name = factor.kind === "habit" ? lower : "«" + factor.label + "»";
      const stopped = frequency.lastDaysAgo >= 10;
      const dropping = frequency.trend !== null && frequency.trend <= -0.25;
      const rare = frequency.recentPerWeek < 3;
      const goal = Math.min(7, Math.max(2, Math.ceil(Math.max(frequency.perWeek, frequency.recentPerWeek)) + 1));
      const lately = stopped ? " Hace " + frequency.lastDaysAgo + " días que no lo registras; antes lo hacías " + timesPerWeek(frequency.perWeek) + "."
        : " En las últimas 4 semanas lo hiciste " + timesPerWeek(frequency.recentPerWeek) +
          (dropping ? ", " + percent(frequency.trend!).slice(1) + " menos que en las 4 anteriores" : "") + ".";
      result.push({
        ...base, id: factor.id + ":more", tone: stopped ? "warning" : "positive", score: strength * (stopped ? 1.5 : dropping || rare ? 1.3 : 1),
        title: stopped ? "Retoma " + name : dropping || rare ? "Haz " + name + " más a menudo" : "Protege tu rutina de " + name,
        detail: evidence + lately + usual +
          (stopped || dropping || rare ? " Prueba " + goal + " veces por semana durante 3 semanas" : " Mantenlo en tu agenda") +
          (hint ? ", mejor " + hint.better : "") + ", y Pulso medirá si el efecto se mantiene.",
      });
    } else {
      result.push({
        ...base, id: factor.id + ":rethink", tone: "warning", score: strength,
        title: "Replantea cuándo haces " + (factor.kind === "habit" ? lower : "«" + factor.label + "»"),
        detail: evidence + usual + (hint
          ? " " + hint.text + " Prueba moverlo " + hint.better + " durante 2 semanas."
          : " Prueba acortarlo o moverlo a días de menos carga durante 2 semanas y compara."),
      });
    }
  } else if (hint) {
    result.push({
      ...base, id: factor.id + ":timing", tone: "positive", score: hint.gain * 0.8,
      title: "Haz " + (factor.kind === "habit" ? lower : "«" + factor.label + "»") + " " + hint.better,
      detail: hint.text + " (" + factor.timing!.daysMorning + " días por la mañana, " + factor.timing!.daysLater + " más tarde).",
    });
  } else if (factor.kind === "habit" && factor.confidence === "insuficiente") {
    result.push({
      ...base, id: factor.id + ":track", tone: "neutral", score: 0.01 * frequency.days,
      title: "Sigue registrando " + lower,
      detail: "Lo registraste " + frequency.days + (frequency.days === 1 ? " día" : " días") + " en los últimos " + PATTERN_DAYS +
        " días. Pulso necesita al menos " + MIN_DAYS + " días de trabajo con " + lower + " y " + MIN_DAYS + " sin él para medir cómo te afecta.",
    });
  }
  // A habit can be worth keeping for how it makes you feel, whatever it does to your hours.
  const feeling = (["energy", "mood"] as const).find((id) => isClear(factor.effects[id]) && factor.effects[id]!.change! > 0);
  if (feeling) {
    const comparison = factor.effects[feeling]!;
    const level = (value: number) => (Math.round(value * 10) / 10).toLocaleString("es-CO");
    result.push({
      ...base, id: factor.id + ":feel", tone: "positive", score: comparison.change! * confidenceWeight[confidenceOf(comparison)],
      title: "Con " + lower + " te sientes mejor",
      detail: "Tu " + (feeling === "mood" ? "ánimo" : "energía") + " es de " + level(comparison.with) + " sobre 5 los días que lo haces y de " + level(comparison.without) +
        " los que no (" + comparison.daysWith + " días con, " + comparison.daysWithout + " sin). Cuídalo aunque no sume horas de trabajo.",
    });
  }
  // A habit that stopped deserves a nudge even before its effect is known.
  if (frequency.lastDaysAgo >= 10 && frequency.days >= MIN_DAYS && factor.kind === "habit" && !factor.main) {
    result.push({
      ...base, id: factor.id + ":resume", tone: "warning", score: 0.15 + (effect?.change ?? 0),
      title: "Retoma " + lower,
      detail: "Hace " + frequency.lastDaysAgo + " días que no registras " + lower + ", y antes lo hacías " + timesPerWeek(frequency.perWeek) + ".",
    });
  }
  return result;
}

function patternActions(factor: Factor): SystemAction[] {
  const effect = factor.main && factor.effects[factor.main];
  if (!factor.main || !effect || effect.change === null) return [];
  const score = Math.abs(effect.change) * confidenceWeight[factor.confidence];
  const metric = factor.main === "onTime" ? "cumples a tiempo " + points(effect.change).slice(1) + (effect.change > 0 ? " más" : " menos") + " de tus metas"
    : "trabajas " + percent(effect.change);
  const evidence = factor.withLabel + ": " + metric + " (" + effect.daysWith + " días con, " + effect.daysWithout + " sin).";
  const base = { factorId: factor.id, taskId: null };
  if (factor.id === "pattern:early" && effect.change > 0) {
    return [{ ...base, id: "pattern:early", tone: "positive", score, title: factor.label, detail: evidence + " Reserva el primer bloque del día para tu tarea más importante." }];
  }
  if (factor.id === "pattern:switching" && effect.change < 0) {
    return [{ ...base, id: "pattern:switching", tone: "warning", score, title: "Trabaja en menos tareas al día",
      detail: evidence + " Agrupa las tareas pequeñas en un solo bloque y deja el resto del día para pocas tareas." }];
  }
  if (factor.id === "pattern:meetings" && effect.change < 0) {
    return [{ ...base, id: "pattern:meetings", tone: "warning", score, title: "Agrupa tus reuniones en menos días",
      detail: evidence + " Concéntralas en dos o tres días y protege los demás para el trabajo profundo." }];
  }
  if (factor.id === "pattern:sleep" && effect.change > 0) {
    return [{ ...base, id: "pattern:sleep", tone: "positive", score, title: "Protege tus 7 horas de sueño", detail: evidence + " Fija una hora para cerrar el día y trátala como una meta." }];
  }
  if (factor.id === "pattern:energy" && effect.change > 0) {
    return [{ ...base, id: "pattern:energy", tone: "positive", score, title: "Pon lo importante donde tienes energía", detail: evidence + " Cuando tu energía sea baja, elige tareas ligeras y recupérate antes de lo profundo." }];
  }
  if (factor.id === "pattern:stress" && effect.change < 0) {
    return [{ ...base, id: "pattern:stress", tone: "warning", score, title: "Baja tu estrés para rendir mejor", detail: evidence + " Reduce los compromisos de esos días y deja una pausa entre bloques." }];
  }
  return [];
}

/** Your habits, routines and day patterns over the last 90 days, what each one does to your work, and what to try. */
export function systemFindings(tasks: Task[], now: number, checkins: Checkin[] = []): Findings {
  const today = midnightOf(now);
  const own = tasks.filter((task) => !isAgentTask(task));
  const earliest = Math.min(today, ...own.flatMap((task) => [task.createdAt, ...task.sessions.map(({ start }) => start)]));
  const from = Math.max(today - (PATTERN_DAYS - 1) * day, midnightOf(earliest));
  const windowDays = Math.max(1, Math.round((today - from) / day) + 1);
  const habitTasks = new Map<HabitId, Task[]>();
  for (const task of own) {
    const habit = habitOf(task);
    if (habit) habitTasks.set(habit, [...(habitTasks.get(habit) ?? []), task]);
  }
  const habitIds = new Set([...habitTasks.values()].flat().map((task) => task.id));
  const work = own.filter((task) => task.category !== "personal" && !habitIds.has(task.id));
  const all = outcomes(work, now, from);
  const workDays: string[] = [];
  for (let midnight = from; midnight < today; midnight += day) {
    const key = dayKey(midnight + hour);
    if ((all.work.get(key) ?? 0) >= WORK_DAY_MINUTES || all.completed.get(key)) workDays.push(key);
  }
  const ctx: Context = { now, from, windowDays, workDays, isWorkDay: new Set(workDays), work, feelings: feelingsByDay(checkins) };

  const factors: Factor[] = [];
  for (const family of habitFamilies) {
    const members = habitTasks.get(family.id);
    const factor = members && activityFactor(ctx, "habit:" + family.id, family.label, "habit", members);
    if (factor) factors.push(factor);
  }
  const window = { start: from, end: today + day };
  const routines = repeatedActions(work, window, now)
    .map((action) => ({ action, days: new Set(occurrences(action.tasks, now, from).map(({ day: key }) => key)).size }))
    .filter(({ days }) => days >= MIN_DAYS)
    .sort((a, b) => b.days - a.days)
    .slice(0, 6);
  for (const { action } of routines) {
    const factor = activityFactor(ctx, "routine:" + action.id, action.label, "routine", action.tasks);
    // A routine done almost every work day has nothing to be compared with.
    if (factor && (factor.effects.sameDay?.daysWithout ?? 0) >= MIN_DAYS) factors.push(factor);
  }

  // How each work day was shaped.
  const firstStart = new Map<string, number>();
  for (const { start } of all.intervals) {
    const key = dayKey(start);
    if (!firstStart.has(key)) firstStart.set(key, offsetOf(start));
  }
  const starts = workDays.flatMap((key) => firstStart.has(key) ? [firstStart.get(key)!] : []);
  if (starts.length >= 2 * MIN_DAYS) {
    const threshold = Math.ceil(median(starts) / 15) * 15;
    const time = clockTime(fromLocalTime("2026-01-01") + threshold * minute);
    const factor = patternFactor(ctx, "pattern:early", "Empieza a trabajar antes de las " + time,
      "Días que empiezas a las " + time + " o antes", "Días que empiezas más tarde",
      (key) => firstStart.has(key) ? firstStart.get(key)! <= threshold : null);
    if (factor) factors.push({ ...factor, startBy: threshold });
  }
  const touched = new Map<string, Set<string>>();
  for (const task of work) {
    const minutesByDay = new Map<string, number>();
    for (const { start, end } of ownSessions(task, now)) {
      if (end < from) continue;
      minutesByDay.set(dayKey(start), (minutesByDay.get(dayKey(start)) ?? 0) + (end - start) / minute);
    }
    for (const [key, spent] of minutesByDay) if (spent >= 5) touched.set(key, new Set([...(touched.get(key) ?? []), task.id]));
  }
  const counts = workDays.map((key) => touched.get(key)?.size ?? 0);
  const usual = counts.length >= 2 * MIN_DAYS ? Math.max(2, Math.round(median(counts))) : 0;
  if (usual) {
    const factor = patternFactor(ctx, "pattern:switching", "Más de " + usual + " tareas en un día",
      "Días con más de " + usual + " tareas", "Días con " + usual + " tareas o menos", (key) => (touched.get(key)?.size ?? 0) > usual);
    if (factor) factors.push(factor);
  }
  const meetingTasks = work.filter((task) => actionTypeOf(task) === "meetings");
  if (meetingTasks.length) {
    const meetings = outcomes(meetingTasks, now, from).work;
    const factor = patternFactor(ctx, "pattern:meetings", "1 h o más de reuniones", "Días con 1 h o más de reuniones", "Días con menos reuniones",
      (key) => (meetings.get(key) ?? 0) >= 60, meetingTasks);
    if (factor) factors.push(factor);
  }

  // Your physical and emotional state, from the check-ins.
  const states: [string, string, string, string, keyof Feelings, number][] = [
    ["sleep", "Dormir 7 h o más", "Días que dormiste 7 h o más", "Días que dormiste menos", "sleep", 7],
    ["energy", "Energía alta", "Días con energía alta", "Días con menos energía", "energy", 3.5],
    ["stress", "Estrés alto", "Días con estrés alto", "Días con menos estrés", "stress", 3.5],
  ];
  for (const [id, label, withLabel, withoutLabel, field, threshold] of states) {
    const factor = patternFactor(ctx, "pattern:" + id, label, withLabel, withoutLabel, (key) => {
      const value = ctx.feelings.get(key)?.[field] ?? null;
      return value === null ? null : value >= threshold;
    });
    if (factor) factors.push(factor);
  }

  const habitsFound = factors.some(({ kind }) => kind === "habit");
  const actions = factors.flatMap((factor) => factor.kind === "pattern" ? patternActions(factor) : activityActions(factor));
  if (!habitsFound && workDays.length >= MIN_DAYS) {
    actions.push({
      id: "habits:start", factorId: null, taskId: null, tone: "neutral", score: 0.02,
      title: "Registra tus hábitos para medir cómo te afectan",
      detail: "Crea tareas personales como «Ejercicio», «Siesta» o «Leer» y usa el cronómetro. Pulso comparará solo los días que los haces con los que no y te dirá cuáles te hacen más productivo.",
    });
  }
  actions.sort((a, b) => b.score - a.score);
  factors.sort((a, b) => (b.main ? Math.abs(b.effects[b.main]!.change!) : 0) - (a.main ? Math.abs(a.effects[a.main]!.change!) : 0) ||
    (b.frequency?.days ?? 0) - (a.frequency?.days ?? 0));
  return { windowDays, workDays: workDays.length, factors, actions, habitsFound };
}

/** A compact summary of the findings for ChatGPT. */
export function patternsPayload(findings: Findings) {
  const round = (value: number) => Math.round(value * 10) / 10;
  const value = (comparison: Comparison, side: "with" | "without") => comparison.unit === "rate"
    ? Math.round(comparison[side] * 100) + " %" : comparison.unit === "minutes" ? Math.round(comparison[side]) + " min"
    : round(comparison[side]) + (comparison.unit === "score" ? " de 5" : " tareas");
  return {
    ventanaDias: findings.windowDays,
    diasDeTrabajo: findings.workDays,
    nota: "Comparaciones entre tus días de trabajo con y sin cada factor. Son correlaciones, no causas.",
    factores: findings.factors.slice(0, 14).map((factor) => ({
      nombre: factor.label,
      tipo: factorKindLabels[factor.kind],
      frecuencia: factor.frequency && {
        diasRegistrados: factor.frequency.days,
        vecesPorSemana: round(factor.frequency.perWeek),
        vecesPorSemanaUltimas4: round(factor.frequency.recentPerWeek),
        tendenciaUltimoMes: factor.frequency.trend === null ? null : percent(factor.frequency.trend),
        haceDias: factor.frequency.lastDaysAgo,
        horaHabitual: factor.frequency.usualStart === null ? null : clockTime(fromLocalTime("2026-01-01") + factor.frequency.usualStart * minute),
        diasHabituales: factor.frequency.usualDays,
        minutosPorVez: factor.frequency.minutes === null ? null : Math.round(factor.frequency.minutes),
      },
      efectos: Object.fromEntries((Object.keys(factor.effects) as EffectId[]).map((id) => {
        const comparison = factor.effects[id]!;
        return [effectLabels[id], {
          con: value(comparison, "with"), sin: value(comparison, "without"), cambio: changeLabel(comparison),
          diasCon: comparison.daysWith, diasSin: comparison.daysWithout, claro: isClear(comparison),
        }];
      })),
      porHorario: factor.timing && {
        trabajoSiEsPorLaManana: Math.round(factor.timing.morning) + " min", trabajoSiEsMasTarde: Math.round(factor.timing.later) + " min",
        dias: factor.timing.daysMorning + " / " + factor.timing.daysLater,
      },
      confianza: factor.confidence,
    })),
  };
}

/** The same findings in about a third of the text, for the requests that are paid by length. */
export function patternsBrief(findings: Findings, limit = 12) {
  const { ventanaDias, diasDeTrabajo, factores } = patternsPayload(findings);
  return {
    nota: "Tus días de trabajo con y sin cada factor: cambio (con / sin; días con / días sin). Son correlaciones, no causas; «dudoso» puede ser azar.",
    ventanaDias, diasDeTrabajo,
    factores: factores.slice(0, limit).map(({ nombre, tipo, frecuencia, efectos, porHorario, confianza }) => ({
      nombre, tipo, confianza,
      ...(frecuencia ? { ritmo: [
        frecuencia.vecesPorSemanaUltimas4 + " por semana", "hace " + frecuencia.haceDias + " días", frecuencia.horaHabitual && "hacia las " + frecuencia.horaHabitual,
        frecuencia.diasHabituales.length > 0 && frecuencia.diasHabituales.join(" y "), frecuencia.minutosPorVez !== null && frecuencia.minutosPorVez + " min",
      ].filter(Boolean).join(", ") } : {}),
      efectos: Object.entries(efectos).map(([name, { con, sin, cambio, diasCon, diasSin, claro }]) =>
        name + " " + cambio + " (" + con + " / " + sin + "; " + diasCon + " / " + diasSin + ")" + (claro ? "" : " dudoso")),
      ...(porHorario ? { porHorario: "trabajo si es por la mañana " + porHorario.trabajoSiEsPorLaManana + ", más tarde " + porHorario.trabajoSiEsMasTarde } : {}),
    })),
  };
}
