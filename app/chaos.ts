import { DAY } from "./day";
import { habitOf } from "./patterns";
import { dayKey, fromLocalTime, personalIntervals, type Task } from "./tasks";

// Your weekly load as a dynamical system. Each week answers to the one before: after an overload you slow down, after a light
// week you push. The Ricker map describes that with one number, the reaction r: x' = x · e^(r(1 − x)), where 1 is your usual load.
// Up to 2 the load settles; above, it swings; above about 2.69 it is chaotic, and small differences grow until nothing can be foreseen.

const minute = 60_000;
export const CHAOS_REACTION = 2.6924;
export const MAX_REACTION = 3.5;
const WEEKS = 26;
export const MIN_WEEKS = 8;
/** More than this in a week is a timer left running, not work. */
const FORGOTTEN_MINUTES = 100 * 60;

export const nextLoad = (load: number, reaction: number) => load * Math.exp(reaction * (1 - load));
/** Output of a load: 1 at your usual load, less both when idle and when overloaded. */
export const loadEfficiency = (load: number) => load * Math.exp(1 - load);

/** How fast two almost equal starts separate (positive: chaos). */
export function lyapunov(reaction: number) {
  let load = 0.8;
  for (let step = 0; step < 500; step++) load = nextLoad(load, reaction);
  let sum = 0;
  const steps = 4000;
  for (let step = 0; step < steps; step++) {
    sum += Math.log(Math.max(1e-12, Math.abs(1 - reaction * load))) + reaction * (1 - load);
    load = nextLoad(load, reaction);
  }
  return sum / steps;
}

export type Regime = "smooth" | "damped" | "cycles" | "chaos";
export const regimeLabels: Record<Regime, string> = { smooth: "Estable", damped: "Oscila y se calma", cycles: "Sube y baja sin parar", chaos: "Caótica" };
export function regimeOf(reaction: number): Regime {
  return reaction <= 1 ? "smooth" : reaction <= 2 ? "damped" : lyapunov(reaction) > 0.01 ? "chaos" : "cycles";
}

/** The butterfly effect: the same system from two starts that differ by 1 %. */
export function butterfly(reaction: number, steps = 26) {
  const first = [0.8];
  const second = [0.808];
  for (let step = 1; step < steps; step++) {
    first.push(nextLoad(first[step - 1], reaction));
    second.push(nextLoad(second[step - 1], reaction));
  }
  const apart = first.findIndex((value, index) => Math.abs(value - second[index]) > 0.25);
  return { first, second, apart: apart < 0 ? null : apart };
}

export type LoadDynamics = {
  /** Hours of work of each full week, oldest first. */
  weeks: { start: string; hours: number }[];
  /** null until there are enough weeks in a row. */
  reaction: number | null; low: number; high: number;
  usual: number | null; regime: Regime | null; exponent: number | null; pairs: number;
};

/** Measures your reaction from the last weeks: ln(x'/x) falls with x, and where the line crosses zero load is r. */
export function loadDynamics(tasks: Task[], now: number): LoadDynamics {
  const today = fromLocalTime(dayKey(now));
  // Weeks of seven days that end yesterday, so the current day never looks like a light week.
  const from = today - WEEKS * 7 * DAY;
  const totals = Array<number>(WEEKS).fill(0);
  for (const { start, end } of personalIntervals(tasks.filter((task) => task.category !== "personal" && habitOf(task) === null), now, from)) {
    for (let at = start; at < Math.min(end, today);) {
      const week = Math.floor((at - from) / (7 * DAY));
      const until = Math.min(end, today, from + (week + 1) * 7 * DAY);
      totals[week] += (until - at) / minute;
      at = until;
    }
  }
  const first = totals.findIndex((value) => value > 0);
  const weeks = first < 0 ? [] : totals.slice(first).map((value, index) => ({ start: dayKey(from + (first + index) * 7 * DAY + DAY / 2), hours: value / 60 }));
  const valid = (hours: number) => hours > 0.5 && hours * 60 <= FORGOTTEN_MINUTES;
  const pairs = weeks.slice(1).flatMap(({ hours }, index) => valid(hours) && valid(weeks[index].hours) ? [{ x: weeks[index].hours, y: Math.log(hours / weeks[index].hours) }] : []);
  const empty: LoadDynamics = { weeks, reaction: null, low: 0, high: 0, usual: null, regime: null, exponent: null, pairs: pairs.length };
  if (pairs.length < MIN_WEEKS - 1) return empty;
  const count = pairs.length;
  const meanX = pairs.reduce((sum, { x }) => sum + x, 0) / count;
  const meanY = pairs.reduce((sum, { y }) => sum + y, 0) / count;
  const spread = pairs.reduce((sum, { x }) => sum + (x - meanX) ** 2, 0);
  if (spread < 1e-6) return empty;
  const slope = pairs.reduce((sum, { x, y }) => sum + (x - meanX) * (y - meanY), 0) / spread;
  const intercept = meanY - slope * meanX;
  // A load that never corrects itself has no usual level to compare with.
  if (slope >= 0 || intercept <= 0) return empty;
  const residual = pairs.reduce((sum, { x, y }) => sum + (y - intercept - slope * x) ** 2, 0) / Math.max(1, count - 2);
  const error = 2 * Math.sqrt(residual * (1 / count + meanX ** 2 / spread));
  const reaction = Math.min(MAX_REACTION, intercept);
  return { ...empty, reaction, low: Math.min(MAX_REACTION, Math.max(0, intercept - error)), high: Math.min(MAX_REACTION, intercept + error), usual: -intercept / slope, regime: regimeOf(reaction), exponent: lyapunov(reaction) };
}
