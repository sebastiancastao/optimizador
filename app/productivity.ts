import {
  clientNames, clientOf, type ClientTargets, dayKey, fromLocalTime, isAgentTask, personalIntervals, type Session, statusOf, type Task,
} from "./tasks";

const minute = 60_000;
const hour = 3_600_000;
const day = 86_400_000;
// Bogotá uses UTC−05:00 year-round, so UTC hour boundaries are also local hour boundaries.
const bogotaOffset = 5 * hour;

export const weekdays = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];

export type Period = { start: number; end: number };
type Slice = { at: number; ms: number };

/** Monday = 0 … Sunday = 6, in Bogotá time. */
export const weekdayOf = (timestamp: number) => (new Date(timestamp - bogotaOffset).getUTCDay() + 6) % 7;
export const hourOf = (timestamp: number) => new Date(timestamp - bogotaOffset).getUTCHours();
export const clientKey = (name: string) => name.toLocaleLowerCase("es");

/** Cuts intervals, within the period, into pieces that never cross an hour boundary. */
function hourSlices(intervals: Session[], now: number, { start, end }: Period): Slice[] {
  const slices: Slice[] = [];
  for (const interval of intervals) {
    let from = Math.max(interval.start, start);
    const to = Math.min(interval.end, end, now);
    while (from < to) {
      const next = Math.min(to, (Math.floor(from / hour) + 1) * hour);
      slices.push({ at: from, ms: next - from });
      from = next;
    }
  }
  return slices;
}

const ownSessions = (task: Task, now: number) => task.runningSince === null ? task.sessions : [...task.sessions, { start: task.runningSince, end: now }];

export type WeekdayStat = { label: string; days: number; minutes: number; average: number; completed: number };
export type Productivity = {
  totalMinutes: number;
  activeDays: number;
  weekdays: WeekdayStat[];
  bestWeekday: WeekdayStat | null;
  hours: number[];
  bestHour: number | null;
  /** Logged time divided by planned time, over the finished tasks of the period that had both. */
  estimate: { ratio: number; tasks: number } | null;
  minutesByClient: Map<string, number>;
  unassignedMinutes: number;
};

export function productivity(tasks: Task[], now: number, period: Period): Productivity {
  // Totals and charts use wall-clock time, so an hour spent on two tasks at once counts once.
  const slices = hourSlices(personalIntervals(tasks, now), now, period);
  const start = Number.isFinite(period.start) ? period.start : Math.min(now, ...slices.map(({ at }) => at));
  const end = Math.min(period.end, now);

  const stats = weekdays.map((label) => ({ label, days: 0, minutes: 0, average: 0, completed: 0 }));
  // Counts how many of each weekday the period covers, so a 30-day range compares averages, not totals.
  for (let midnight = fromLocalTime(dayKey(start)); midnight < end; midnight += day) stats[weekdayOf(midnight)].days++;

  const hours = Array<number>(24).fill(0);
  const activeDays = new Set<string>();
  let total = 0;
  for (const { at, ms } of slices) {
    stats[weekdayOf(at)].minutes += ms / minute;
    hours[hourOf(at)] += ms / minute;
    activeDays.add(dayKey(at));
    total += ms;
  }

  // Each client gets the full time of its tasks, even when two tasks ran in parallel.
  const minutesByClient = new Map<string, number>();
  let unassigned = 0;
  for (const task of tasks) {
    if (isAgentTask(task)) continue;
    const spent = hourSlices(ownSessions(task, now), now, period).reduce((sum, { ms }) => sum + ms, 0) / minute;
    if (!spent) continue;
    const client = clientOf(task);
    if (client) minutesByClient.set(clientKey(client), (minutesByClient.get(clientKey(client)) ?? 0) + spent);
    else unassigned += spent;
  }

  let planned = 0;
  let logged = 0;
  let estimated = 0;
  for (const task of tasks) {
    if (task.finishedAt === null || task.finishedAt < start || task.finishedAt >= period.end) continue;
    stats[weekdayOf(task.finishedAt)].completed++;
    const spent = task.sessions.reduce((sum, { start: from, end: to }) => sum + to - from, 0) / minute;
    if (!isAgentTask(task) && task.effort && spent >= 1) {
      planned += task.effort;
      logged += spent;
      estimated++;
    }
  }

  for (const stat of stats) stat.average = stat.days ? stat.minutes / stat.days : 0;
  const best = stats.reduce<WeekdayStat | null>((top, stat) => stat.average >= 1 && (!top || stat.average > top.average) ? stat : top, null);
  const peak = Math.max(...hours);
  return {
    totalMinutes: total / minute,
    activeDays: activeDays.size,
    weekdays: stats,
    bestWeekday: best,
    hours,
    bestHour: peak >= 1 ? hours.indexOf(peak) : null,
    estimate: estimated ? { ratio: logged / planned, tasks: estimated } : null,
    minutesByClient,
    unassignedMinutes: unassigned,
  };
}

export type ClientBalance = {
  name: string;
  key: string;
  minutes: number;
  /** Share of the time logged for the clients in the balance, 0–1. Always 0 for a client left out. */
  actual: number;
  /** Target share, 0–1. 0 means the client is left out of the balance. */
  target: number;
  /** Minutes of extra work for this client alone that would bring it up to its target share. */
  missing: number;
  open: number;
  nextTask: Task | null;
};

export const BALANCE_TOLERANCE = 0.05;

export function clientBalance(tasks: Task[], minutesByClient: Map<string, number>, targets: ClientTargets): ClientBalance[] {
  const names = clientNames(tasks);
  const saved = names.map((name) => targets[clientKey(name)]).filter((weight) => weight !== undefined);
  const fallback = saved.length ? saved.reduce((sum, weight) => sum + weight, 0) / saved.length || 1 : 1;
  const weights = names.map((name) => targets[clientKey(name)] ?? fallback);
  const weightTotal = weights.reduce((sum, weight) => sum + weight, 0);
  // Clients left out of the balance (weight 0) do not count towards anyone's share.
  const timeTotal = names.reduce((sum, name, index) => sum + (weights[index] > 0 ? minutesByClient.get(clientKey(name)) ?? 0 : 0), 0);
  const order = { running: 0, paused: 1, pending: 2, done: 3 };

  return names.map((name, index) => {
    const key = clientKey(name);
    const minutes = minutesByClient.get(key) ?? 0;
    const target = weightTotal ? weights[index] / weightTotal : 0;
    const open = tasks.filter((task) => task.finishedAt === null && clientOf(task) && clientKey(clientOf(task)!) === key);
    const nextTask = open.filter((task) => !isAgentTask(task))
      .sort((a, b) => order[statusOf(a)] - order[statusOf(b)] || (a.goal ?? Infinity) - (b.goal ?? Infinity))[0] ?? null;
    // Solves (minutes + x) / (total + x) = target for x.
    const missing = target > 0 && target < 1 ? Math.max(0, (target * timeTotal - minutes) / (1 - target)) : 0;
    return { name, key, minutes, actual: timeTotal && target > 0 ? minutes / timeTotal : 0, target, missing, open: open.length, nextTask };
  });
}
