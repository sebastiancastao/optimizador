import type { Checkin, Memory } from "./checkins";
import { DAY, shiftDay } from "./day";
import { correlation } from "./dynamics";
import {
  clientOf, dayKey, durationLabel, fromLocalTime, isAgentTask, isExampleTask, personalIntervals, type Session, statusHistory, type Task,
} from "./tasks";
import { averageState, type DayState, dayState, isHabit, systemIndex, workMinutes } from "./wellbeing";

// Your wellbeing over time, how it moves with your work, and when and what you tell Pulso.

const minute = 60_000;
const hour = 60 * minute;

export const indicatorLabels = { mood: "Ánimo", energy: "Energía", stress: "Estrés", body: "Cuerpo", sleep: "Sueño" } as const;
export type Indicator = keyof typeof indicatorLabels;
export const indicators = Object.keys(indicatorLabels) as Indicator[];

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const one = (value: number) => (Math.round(value * 10) / 10).toLocaleString("es-CO");
const ownWork = (tasks: Task[]) => tasks.filter((task) => !isHabit(task) && !isExampleTask(task));
const overlap = (intervals: Session[], from: number, to: number) =>
  intervals.reduce((sum, { start, end }) => sum + Math.max(0, Math.min(end, to) - Math.max(start, from)), 0) / minute;

// ---------- History ----------

export type HistoryDay = { date: string; state: DayState; work: number; finished: number; notes: string[] };
/** Enough for the chart to stay readable. */
const MAX_DAYS = 180;

/** Every day of the range up to today, oldest first. days: null for everything since the first record. */
export function wellbeingDays(tasks: Task[], checkins: Checkin[], now: number, days: number | null): HistoryDay[] {
  const today = dayKey(now);
  const first = checkins.length ? Math.min(...checkins.map(({ at }) => at)) : now;
  const length = days ?? Math.min(MAX_DAYS, Math.max(7, Math.round((fromLocalTime(today) - fromLocalTime(dayKey(first))) / DAY) + 1));
  const work = ownWork(tasks);
  return Array.from({ length }, (_, index) => shiftDay(today, index - length + 1)).map((date) => ({
    date, state: dayState(checkins, date), work: workMinutes(work, date, now),
    finished: work.filter((task) => task.finishedAt !== null && dayKey(task.finishedAt) === date).length,
    notes: checkins.filter(({ at, note }) => note && dayKey(at) === date).map(({ note }) => note),
  }));
}

export type DayDetail = { start: number; end: number; records: Checkin[]; work: Session[]; finished: Task[];
  /** The whole stretch of a timer that looks forgotten, even if it began the day before. */
  forgotten: Session | null;
};
/** One day by the clock: each record, when you were working and what you finished. */
export function dayDetail(tasks: Task[], checkins: Checkin[], date: string, now: number): DayDetail {
  const midnight = fromLocalTime(date);
  const inside = (at: number) => at >= midnight && at < midnight + DAY;
  const work = personalIntervals(ownWork(tasks), now, midnight).flatMap(({ start, end }) => start < midnight + DAY ? [{ start, end: Math.min(end, midnight + DAY) }] : []);
  const forgotten = personalIntervals(ownWork(tasks), now).find(({ start, end }) => end - start >= FORGOTTEN_HOURS * hour && start < midnight + DAY && end > midnight) ?? null;
  const records = checkins.filter(({ at }) => inside(at)).sort((a, b) => a.at - b.at);
  const finished = ownWork(tasks).filter((task) => task.finishedAt !== null && inside(task.finishedAt)).sort((a, b) => a.finishedAt! - b.finishedAt!);
  const times = [...records.map(({ at }) => at), ...work.flatMap(({ start, end }) => [start, end]), ...finished.map((task) => task.finishedAt!)];
  const from = times.length ? Math.floor((Math.min(...times) - midnight) / hour) : 6;
  const to = times.length ? Math.ceil((Math.max(...times) - midnight) / hour) : 18;
  // At least six hours, so a couple of records do not look far apart.
  const start = Math.max(0, Math.min(from, to - 6));
  return { start: midnight + start * hour, end: midnight + Math.min(24, Math.max(to, start + 6)) * hour, records, work, finished, forgotten };
}

// ---------- Relation with your work ----------

export const outcomeLabels = {
  work: "Tiempo de trabajo", focus: "Enfoque", finished: "Tareas terminadas", onTime: "Metas a tiempo", next: "Trabajo en la hora siguiente", previous: "Trabajo en la hora anterior",
} as const;
export type Outcome = keyof typeof outcomeLabels;
export type Relation = {
  indicator: Indicator; outcome: Outcome;
  /** Days or moments with both sides known. */
  count: number;
  /** Different days among them: many moments of one day say little. */
  days: number;
  /** up: the outcome is higher when the indicator is higher. */
  verdict: "up" | "down" | "none" | "missing";
  strength: number;
  /** Average outcome with the indicator above and below its middle. */
  high: number | null; low: number | null;
};
export const MIN_SAMPLES = 10;
export const MIN_DAYS = 5;
const RELATION_DAYS = 90;
/** Answers given together are one moment: a chat can save several in a minute. */
const MOMENT_GAP = 30 * minute;

type Sample = { x: number; y: number; date: string };
function relate(indicator: Indicator, outcome: Outcome, samples: Sample[]): Relation {
  const days = new Set(samples.map(({ date }) => date)).size;
  const enough = samples.length >= MIN_SAMPLES && days >= MIN_DAYS;
  const base = { indicator, outcome, count: samples.length, days, strength: 0, high: null, low: null };
  const r = enough ? correlation(samples.map(({ x }) => x), samples.map(({ y }) => y)) : null;
  if (r === null) return { ...base, verdict: enough ? "none" : "missing" };
  const sorted = samples.map(({ x }) => x).sort((a, b) => a - b);
  const middle = sorted[Math.floor(sorted.length / 2)];
  // Many equal answers can leave one side empty.
  const strict = samples.some(({ x }) => x > middle);
  const above = samples.filter(({ x }) => strict ? x > middle : x >= middle);
  const below = samples.filter(({ x }) => strict ? x <= middle : x < middle);
  // About one in twenty unrelated pairs would pass this threshold by chance.
  const clear = Math.abs(r) >= 2 / Math.sqrt(samples.length);
  return {
    ...base, strength: Math.abs(r), verdict: !clear ? "none" : r > 0 ? "up" : "down",
    high: above.length ? mean(above.map(({ y }) => y)) : null, low: below.length ? mean(below.map(({ y }) => y)) : null,
  };
}

/** A timer running this long without a pause was probably forgotten. */
export const FORGOTTEN_HOURS = 6;
/** The days with a timer that looks forgotten: their work time cannot be trusted. */
export function doubtfulDays(tasks: Task[], now: number, since = -Infinity): Set<string> {
  const days = new Set<string>();
  for (const { start, end } of personalIntervals(ownWork(tasks), now, since)) {
    if (end - start < FORGOTTEN_HOURS * hour) continue;
    for (let date = dayKey(start); fromLocalTime(date) < end; date = shiftDay(date, 1)) days.add(date);
  }
  return days;
}

/** Compares finished days. Today does not count, and neither do days without work or with a doubtful timer. */
export function dayRelations(tasks: Task[], checkins: Checkin[], now: number): Relation[] {
  const work = ownWork(tasks);
  const today = dayKey(now);
  const since = fromLocalTime(shiftDay(today, -RELATION_DAYS));
  const doubtful = doubtfulDays(tasks, now, since);
  const dates = [...new Set(checkins.filter(({ at }) => at >= since).map(({ at }) => dayKey(at)))].filter((date) => date < today && !doubtful.has(date));
  const days = dates.flatMap((date) => {
    const minutes = workMinutes(work, date, now);
    const finished = work.filter((task) => task.finishedAt !== null && dayKey(task.finishedAt) === date).length;
    if (minutes < 15 && !finished) return [];
    const due = work.filter((task) => task.goal !== null && dayKey(task.goal) === date);
    const outcomes: Partial<Record<Outcome, number | null>> = {
      work: minutes, finished, focus: systemIndex(tasks, checkins, date, now).dimensions.find(({ id }) => id === "focus")!.score,
      onTime: due.length ? due.filter((task) => task.finishedAt !== null && task.finishedAt <= task.goal!).length / due.length * 100 : null,
    };
    return [{ date, state: dayState(checkins, date), outcomes }];
  });
  return indicators.flatMap((indicator) => (["work", "focus", "finished", "onTime"] as const).map((outcome) =>
    relate(indicator, outcome, days.flatMap(({ date, state, outcomes }) => {
      const [x, y] = [state[indicator], outcomes[outcome] ?? null];
      return x === null || y === null ? [] : [{ x, y, date }];
    }))));
}

export type Moment = { at: number; state: DayState };
export function momentsOf(checkins: Checkin[]): Moment[] {
  const groups: Checkin[][] = [];
  for (const checkin of [...checkins].sort((a, b) => a.at - b.at)) {
    if (indicators.every((key) => checkin[key] === null)) continue;
    const group = groups.at(-1);
    if (group && checkin.at - group[0].at < MOMENT_GAP) group.push(checkin);
    else groups.push([checkin]);
  }
  return groups.map((group) => ({ at: group[0].at, state: averageState(group) }));
}

/** Compares how you were with the work you timed in the hour before and after, on days with work and without a doubtful timer. */
export function momentRelations(tasks: Task[], checkins: Checkin[], now: number) {
  const intervals = personalIntervals(ownWork(tasks), now, now - RELATION_DAYS * DAY);
  const doubtful = doubtfulDays(tasks, now, now - RELATION_DAYS * DAY);
  const moments = momentsOf(checkins.filter(({ at }) => at >= now - RELATION_DAYS * DAY))
    .filter(({ at }) => !doubtful.has(dayKey(at)) && overlap(intervals, fromLocalTime(dayKey(at)), fromLocalTime(dayKey(at)) + DAY) >= 15);
  const relations = indicators.filter((key) => key !== "sleep").flatMap((indicator) => (["previous", "next"] as const).map((outcome) =>
    relate(indicator, outcome, moments.flatMap(({ at, state }) => {
      const x = state[indicator];
      if (x === null || (outcome === "next" && at + hour > now)) return [];
      return [{ x, date: dayKey(at), y: outcome === "next" ? overlap(intervals, at, at + hour) : overlap(intervals, at - hour, at) }];
    }))));
  return { relations, moments: moments.length, days: new Set(moments.map(({ at }) => dayKey(at))).size };
}

export const outcomeValue = (outcome: Outcome, value: number) =>
  outcome === "focus" || outcome === "onTime" ? Math.round(value) + " %" : outcome === "finished" ? one(value) : durationLabel(Math.round(value));

const contrasts: Record<Indicator, [string, string]> = {
  mood: ["cuando tu ánimo es más alto", "es más bajo"], energy: ["cuando tu energía es más alta", "es más baja"], stress: ["cuando tu estrés es más alto", "es más bajo"],
  body: ["cuando tu cuerpo está mejor", "está peor"], sleep: ["cuando duermes más", "duermes menos"],
};
/** "Tiempo de trabajo: 5 h cuando tu energía es más alta y 3 h cuando es más baja." What your records show, never a cause. */
export function relationText({ indicator, outcome, verdict, high, low }: Relation) {
  if ((verdict !== "up" && verdict !== "down") || high === null || low === null) return null;
  const [more, less] = contrasts[indicator];
  return outcomeLabels[outcome] + ": " + outcomeValue(outcome, high) + " " + more + " y " + outcomeValue(outcome, low) + " cuando " + less + ".";
}

// ---------- When and what you tell Pulso ----------

export const inputLabels = {
  state: "Cómo estás", camera: "Lecturas de cámara", memory: "Datos sobre ti", task: "Tareas nuevas", timer: "Cronómetro y estados",
} as const;
export type InputKind = keyof typeof inputLabels;
export type InputEvent = { at: number; kind: InputKind; title: string; detail: string };
export const INPUT_DAYS = 30;

export function checkinText(checkin: Checkin) {
  return indicators.flatMap((key) => checkin[key] === null ? [] : [indicatorLabels[key] + " " + one(checkin[key]!) + (key === "sleep" ? " h" : "")]).join(" · ");
}
const statusVerbs = { running: "Iniciaste", paused: "Pausaste", pending: "Volviste a pendiente", done: "Terminaste" };

/** Everything you told Pulso in the period, newest first. The unconfirmed camera is apart: you did not say it. */
export function inputEvents(tasks: Task[], checkins: Checkin[], memories: Memory[], now: number, days = INPUT_DAYS): InputEvent[] {
  const since = fromLocalTime(shiftDay(dayKey(now), 1 - days));
  const events: InputEvent[] = checkins.map((checkin) => ({
    at: checkin.at, kind: checkin.confirmed ? "state" : "camera",
    title: !checkin.confirmed ? "Lectura de cámara sin confirmar" : checkin.source === "camera" ? "Confirmaste la cámara" : checkin.source === "chat" ? "Lo contaste en el chat" : "Lo registraste en el formulario",
    detail: [checkinText(checkin), checkin.note].filter(Boolean).join(". "),
  }));
  for (const { updatedAt, text } of memories) events.push({ at: updatedAt, kind: "memory", title: "Pulso aprendió algo de ti", detail: text });
  for (const task of tasks) {
    if (isExampleTask(task)) continue;
    events.push({ at: task.createdAt, kind: "task", title: "Creaste una tarea", detail: [task.title, clientOf(task), isAgentTask(task) && "Agente de IA"].filter(Boolean).join(" · ") });
    // The first entry only repeats that the task was created.
    for (const { status, at } of statusHistory(task).slice(1)) events.push({ at, kind: "timer", title: statusVerbs[status] + " una tarea", detail: task.title });
  }
  return events.filter(({ at }) => at >= since && at <= now).sort((a, b) => b.at - a.at);
}

export type InputSummary = {
  /** How many of each kind by hour of the day. */
  hours: Record<InputKind, number[]>;
  totals: Record<InputKind, number>;
  /** The hour in which you tell Pulso most, camera aside. */
  peak: number | null;
  /** Days with each indicator in the period, and how many of them you confirmed yourself. */
  coverage: { indicator: Indicator; days: number; confirmed: number }[];
};
export function inputSummary(events: InputEvent[], checkins: Checkin[], now: number, days = INPUT_DAYS): InputSummary {
  const kinds = Object.keys(inputLabels) as InputKind[];
  const hours = Object.fromEntries(kinds.map((kind) => [kind, Array<number>(24).fill(0)])) as Record<InputKind, number[]>;
  for (const { at, kind } of events) hours[kind][Math.floor((at - fromLocalTime(dayKey(at))) / hour)]++;
  const said = hours.state.map((_, index) => kinds.reduce((sum, kind) => sum + (kind === "camera" ? 0 : hours[kind][index]), 0));
  const since = fromLocalTime(shiftDay(dayKey(now), 1 - days));
  const recent = checkins.filter(({ at }) => at >= since);
  const daysWith = (list: Checkin[], key: Indicator) => new Set(list.filter((checkin) => checkin[key] !== null).map(({ at }) => dayKey(at))).size;
  return {
    hours, totals: Object.fromEntries(kinds.map((kind) => [kind, hours[kind].reduce((sum, value) => sum + value, 0)])) as Record<InputKind, number>,
    peak: Math.max(...said) > 0 ? said.indexOf(Math.max(...said)) : null,
    coverage: indicators.map((indicator) => ({ indicator, days: daysWith(recent, indicator), confirmed: daysWith(recent.filter(({ confirmed }) => confirmed), indicator) })),
  };
}

/** For ChatGPT and Claude, next to wellbeingPayload. */
export function historyPayload(tasks: Task[], checkins: Checkin[], memories: Memory[], now: number) {
  const events = inputEvents(tasks, checkins, memories, now);
  const summary = inputSummary(events, checkins, now);
  const moments = momentRelations(tasks, checkins, now);
  const describe = (list: Relation[]) => list.flatMap((relation) => {
    const text = relationText(relation);
    return text ? [{ relacion: text, muestras: relation.count }] : [];
  });
  return {
    relacionBienestarProductividad: {
      nota: "Correlaciones del propio usuario, no causas. Hacen falta " + MIN_SAMPLES + " días o momentos con ambos datos, de " + MIN_DAYS + " días distintos o más; si las listas están vacías, todavía no hay una relación clara.",
      porDias: describe(dayRelations(tasks, checkins, now)), porMomentos: describe(moments.relations), diasConMomentos: moments.days,
    },
    cuandoDaInformacion: {
      ultimosDias: INPUT_DAYS, horaConMasRegistros: summary.peak === null ? null : summary.peak + ":00",
      cantidades: Object.fromEntries((Object.keys(inputLabels) as InputKind[]).map((kind) => [inputLabels[kind], summary.totals[kind]])),
      diasConCadaIndicador: Object.fromEntries(summary.coverage.map(({ indicator, days }) => [indicatorLabels[indicator], days])),
    },
  };
}

