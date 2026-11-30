import { dayKey, fromLocalTime, isAgentTask, type Session, type Task } from "./tasks";

const minute = 60_000;
const hour = 60 * minute;
export const timelineDay = 24 * hour;

export type TimelineEntry = {
  task: Task;
  recorded: Session[];
  planned: Session | null;
  startMarker: number | null;
  goalMarker: number | null;
};

function clip(interval: Session, day: number): Session | null {
  const start = Math.max(day, interval.start);
  const end = Math.min(day + timelineDay, interval.end);
  return end > start ? { start, end } : null;
}

function entryFor(task: Task, day: number, now: number): TimelineEntry | null {
  const recorded = task.sessions.flatMap((session) => clip(session, day) ?? []);
  if (task.runningSince !== null) {
    const live = clip({ start: task.runningSince, end: Math.max(task.runningSince + 1, now) }, day);
    if (live) recorded.push(live);
  }

  const effort = task.effort === null ? null : task.effort * minute;
  const proposedStart = task.plannedStart ?? (
    task.runningSince !== null && task.goal !== null && task.goal > now
      ? now
      : task.goal !== null && effort !== null ? task.goal - effort : null
  );
  const proposedEnd = task.goal ?? (proposedStart !== null && effort !== null ? proposedStart + effort : null);
  const planned = task.finishedAt === null && proposedStart !== null && proposedEnd !== null
    ? clip({ start: proposedStart, end: proposedEnd }, day) : null;
  const onDay = (time: number | null | undefined): time is number => time != null && time >= day && time < day + timelineDay;
  const startMarker = !planned && task.finishedAt === null && onDay(task.plannedStart) ? task.plannedStart : null;
  const goalMarker = onDay(task.goal) ? task.goal : null;

  if (!recorded.length && !planned && startMarker === null && goalMarker === null) return null;
  return { task, recorded, planned, startMarker, goalMarker };
}

function sharedTime(entries: TimelineEntry[]) {
  const events = entries.flatMap(({ task, recorded, planned }) =>
    (planned ? [...recorded, planned] : recorded).flatMap(({ start, end }) => [
      { time: start, task, delta: 1 }, { time: end, task, delta: -1 },
    ]),
  ).sort((a, b) => a.time - b.time);

  const overlap: Session[] = [];
  const active = new Map<string, number>();
  let agents = 0;
  let previous = events[0]?.time ?? 0;

  for (const { time, task, delta } of events) {
    if (previous < time && active.size > 1 && agents > 0) {
      const last = overlap.at(-1);
      if (last?.end === previous) last.end = time;
      else overlap.push({ start: previous, end: time });
    }

    const before = active.get(task.id) ?? 0;
    const count = before + delta;
    if (count === 0) active.delete(task.id);
    else active.set(task.id, count);
    if (isAgentTask(task)) {
      if (before === 0 && count > 0) agents++;
      if (before > 0 && count === 0) agents--;
    }
    previous = time;
  }
  return overlap;
}

export function buildTimeline(tasks: Task[], date: string, now: number, compact: boolean) {
  const day = fromLocalTime(date);
  const today = date === dayKey(now);
  const allEntries = tasks.flatMap((task) => entryFor(task, day, now) ?? []);
  const unscheduled = today ? tasks.filter((task) => task.finishedAt === null &&
    task.startedAt === null && task.goal === null && task.plannedStart == null) : [];

  const relevance = ({ task }: TimelineEntry) => task.runningSince !== null ? 0 : task.finishedAt !== null ? 3 : isAgentTask(task) ? 1 : 2;
  const entries = compact
    ? [...allEntries].sort((a, b) => relevance(a) - relevance(b)).slice(0, 3)
    : allEntries;
  const overlaps = sharedTime(entries);
  let first = day + timelineDay;
  let last = day;
  function include(time: number) {
    first = Math.min(first, time);
    last = Math.max(last, time);
  }

  for (const { recorded, planned, goalMarker, startMarker } of entries) {
    for (const { start, end } of planned ? [...recorded, planned] : recorded) {
      include(start);
      include(end);
    }
    if (goalMarker !== null) include(goalMarker);
    if (startMarker !== null) include(startMarker);
  }

  const start = Math.max(day, Math.min(day + 20 * hour, Math.floor((first - 15 * minute - day) / hour) * hour + day));
  const end = Math.min(day + timelineDay, Math.max(start + 4 * hour, Math.ceil((last + 15 * minute - day) / hour) * hour + day));
  const span = end - start;
  const step = (span > 15 * hour ? 4 : span > 8 * hour ? 3 : span > 5 * hour ? 2 : 1) * hour;
  const ticks = [start];
  for (let time = start + step; time <= end - step / 2; time += step) ticks.push(time);
  ticks.push(end);

  return {
    day, entries, unscheduled, overlaps, ticks, today,
    nowInRange: today && now >= start && now <= end,
    position: (time: number) => (time - start) / span * 100,
  };
}
