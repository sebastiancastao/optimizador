import { actionTypeOf } from "./actions";
import { priorityClients, systemWords } from "./agent-parallel";
import { DAY, tasksForDay } from "./day";
import { type Findings, habitOf } from "./patterns";
import { productivity } from "./productivity";
import { clientOf, clockTime, dayKey, durationLabel, fromLocalTime, isAgentTask, isExampleTask, plainText, statusOf, type Task } from "./tasks";

// In what order to do the open tasks of a day. Fixed commitments (meetings, habits with a time) stay where they are;
// the rest is ordered so that agents start first and work in parallel, urgent and deep work takes the best hours,
// reviews wait for what they review, and short tasks are grouped instead of breaking the day apart.

const minute = 60_000;
const hour = 60 * minute;
const DAY_END = 19 * 60 + 30;
const LAUNCH_MINUTES = 5;

export type OrderKind = "continue" | "launch" | "planning" | "deep" | "review" | "light" | "fixed" | "habit";
export type OrderStep = {
  taskId: string;
  title: string;
  client: string | null;
  kind: OrderKind;
  /** Held at its own time (a meeting, a habit at its hour): it cannot be moved in the order. */
  fixed: boolean;
  start: number;
  minutes: number;
  /** Why it goes here, most important first. */
  reasons: string[];
  /** Set when the order still cannot meet the task's goal. */
  warning: string | null;
};
export type DayOrder = {
  steps: OrderStep[];
  /** Tasks that do not fit before the end of the day. */
  later: { taskId: string; title: string; minutes: number }[];
  notes: string[];
  /** The order follows the one the user chose instead of the suggested one. */
  custom: boolean;
};

type Item = {
  task: Task;
  kind: OrderKind;
  minutes: number;
  score: number;
  reasons: string[];
  /** Fixed start, in minutes after midnight. */
  at: number | null;
  /** A review waits for the agent task it checks to end. */
  waitsFor: string | null;
};

const rank: Record<OrderKind, number> = { continue: 0, launch: 1, planning: 2, deep: 3, review: 4, light: 5, habit: 6, fixed: 7 };
const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const isDayPlanning = (task: Task) => task.category === "planning" && /\b(plane\w*|planific\w*|organiz\w*|agenda\w*)\b.*\b(dia|jornada|hoy)\b|\bplan del dia\b/.test(plainText(task));

/** Moves `id` to the place of `target`: above it when moving up, below it when moving down. Null when nothing changes. */
export function moveInOrder(ids: string[], id: string, target: string): string[] | null {
  const from = ids.indexOf(id);
  const to = ids.indexOf(target);
  if (from < 0 || to < 0 || from === to) return null;
  const next = ids.filter((item) => item !== id);
  next.splice(to, 0, id);
  return next;
}

/**
 * The suggested order of a day's open tasks, with a start time and the reasons for each place.
 * Only today and later days get an order; a past day has nothing left to do.
 * manual: the task ids in the order the user chose. Those tasks keep that order, one after another;
 * tasks not in it (added later) keep their suggested place. Fixed commitments stay at their time either way.
 */
export function dayOrder(tasks: Task[], date: string, now: number,
  { findings, context = "", manual = [] }: { findings: Findings; context?: string; manual?: string[] }): DayOrder {
  const today = dayKey(now);
  if (date < today) return { steps: [], later: [], notes: [], custom: false };
  const dayStart = fromLocalTime(date);
  const isToday = date === today;
  const minuteOf = (at: number) => Math.round((at - dayStart) / minute);
  const at = (value: number) => dayStart + value * minute;
  const open = tasksForDay(tasks, date, now).filter((task) => task.finishedAt === null && !isExampleTask(task));
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const priorities = priorityClients(context, tasks);

  // Durations as they really go: tasks tend to take longer than planned.
  const stats = productivity(tasks, now, { start: dayStart - 30 * DAY, end: Math.min(now, dayStart) });
  const ratio = stats.estimate && stats.estimate.tasks >= 5 ? Math.min(2, Math.max(1, stats.estimate.ratio)) : 1;
  const realistic = (task: Task) => Math.max(5, Math.round((task.effort ?? 30) * (task.effort ? ratio : 1) / 5) * 5);
  const ranked = stats.hours.map((value, index) => ({ value, index })).filter(({ value }) => value > 0).sort((a, b) => b.value - a.value);
  const peak = new Set(ranked.slice(0, 3).map(({ index }) => index));

  const early = findings.factors.find((factor) => factor.id === "pattern:early")?.startBy;
  let begin = early !== undefined ? Math.max(5 * 60, early - 15) : 7 * 60;
  // If you planned something earlier than usual, the day starts there.
  const plannedStarts = open.filter((task) => task.plannedStart != null && dayKey(task.plannedStart) === date && task.category !== "personal")
    .map((task) => minuteOf(task.plannedStart!)).filter((value) => value >= 5 * 60);
  if (plannedStarts.length) begin = Math.min(begin, ...plannedStarts);
  if (isToday) begin = Math.max(begin, Math.ceil(minuteOf(now) / 5) * 5);

  // When each agent should be done, so its review waits for it.
  const agentEnds = new Map<string, number>();
  for (const task of open) {
    if (!isAgentTask(task) || task.runningSince === null) continue;
    agentEnds.set(task.id, minuteOf(task.runningSince) + (task.effort ?? 30));
  }

  const items: Item[] = [];
  for (const task of open) {
    if (isAgentTask(task) && task.runningSince !== null) continue;
    const reasons: string[] = [];
    let score = 0;
    const planned = task.plannedStart != null && dayKey(task.plannedStart) === date ? minuteOf(task.plannedStart) : null;
    const habit = task.category === "personal" ? habitOf(task) : null;

    if (task.goal !== null) {
      const limit = isToday ? now : dayStart;
      if (task.goal < limit) {
        score += 100;
        reasons.push("Vencida");
      } else if (dayKey(task.goal) === date) {
        score += 40 + Math.max(0, 24 - (task.goal - dayStart) / hour);
        reasons.push("Meta a las " + clockTime(task.goal));
      } else if (task.goal - dayStart < 3 * DAY) {
        score += 12;
        reasons.push("Meta el " + dayKey(task.goal).slice(8) + "/" + dayKey(task.goal).slice(5, 7));
      }
    }
    const client = clientOf(task);
    if (client && priorities.has(plain(client))) {
      score += 15;
      reasons.push("Cliente prioritario en tu contexto");
    }
    const source = task.quality ? byId.get(task.quality.of) : undefined;
    if (task.quality?.kind === "template" || task.quality?.kind === "prompt" || systemWords.test(plainText(task))) {
      score += 10;
      reasons.push("Mejora el sistema: hazla con energía");
    }
    if (statusOf(task) === "paused") {
      score += 8;
      reasons.push("Ya la empezaste");
    }

    let kind: OrderKind;
    let fixedAt: number | null = null;
    let waitsFor: string | null = null;
    if (task.runningSince !== null) {
      kind = "continue";
      reasons.unshift("En curso: termínala antes de cambiar de tarea");
    } else if (isAgentTask(task)) {
      kind = "launch";
      reasons.unshift("Lánzala primero: el agente trabaja mientras tú sigues");
    } else if (task.category === "meetings" || actionTypeOf(task) === "meetings") {
      kind = planned !== null ? "fixed" : "light";
      if (planned !== null) fixedAt = planned;
      reasons.unshift(planned !== null ? "Hora fija" : "Sin hora: agrúpala con las tareas cortas");
    } else if (task.category === "personal") {
      kind = planned !== null ? "fixed" : "habit";
      const factor = habit ? findings.factors.find((item) => item.id === "habit:" + habit) : undefined;
      fixedAt = planned ?? factor?.frequency?.usualStart ?? null;
      reasons.unshift(planned !== null ? "Hora fija" : fixedAt !== null ? "A tu hora habitual" : "Personal: al cerrar el día");
      if (factor?.main && factor.effects[factor.main]?.change && factor.effects[factor.main]!.change! > 0 && factor.main === "after") {
        reasons.push("Después de hacerlo trabajas más: deja trabajo importante para justo después");
      }
    } else if (isDayPlanning(task)) {
      kind = "planning";
      reasons.unshift("Primero decide el día");
    } else if (task.quality && ["review", "verify"].includes(task.quality.kind)) {
      kind = "review";
      if (source && isAgentTask(source) && source.finishedAt === null) {
        waitsFor = source.id;
        reasons.unshift("Cuando el agente termine");
      } else if (source && isAgentTask(source)) {
        score += 20;
        reasons.unshift("Desbloquea lo que ya entregó el agente");
      }
    } else if (task.category === "admin" || actionTypeOf(task) === "email" || (task.effort !== null && task.effort <= 15)) {
      kind = "light";
      reasons.unshift("Corta: agrúpala con las demás tareas pequeñas");
    } else {
      kind = "deep";
    }
    // A time that already passed today no longer holds the task in place.
    if (fixedAt !== null && isToday && fixedAt < minuteOf(now)) {
      if (planned !== null) reasons.splice(0, 1, "Se pasó su hora: hazla en cuanto puedas");
      fixedAt = null;
      if (kind === "fixed") kind = task.category === "personal" ? "habit" : "light";
    }
    if (planned !== null && fixedAt === null && kind !== "continue") score += Math.max(0, 3 - planned / 300);
    const spent = Math.round(task.sessions.reduce((sum, session) => sum + session.end - session.start, 0) / minute +
      (task.runningSince !== null ? (now - task.runningSince) / minute : 0));
    // Fixed commitments and habits keep their own length; work gets the realistic one.
    const own = task.category === "personal" || fixedAt !== null ? Math.max(5, task.effort ?? 30) : realistic(task);
    const minutes = kind === "launch" ? LAUNCH_MINUTES : kind === "continue" || kind === "deep" && spent > 0 ? Math.max(10, own - spent) : own;
    if (fixedAt !== null) reasons.splice(1, reasons.length - 1, ...reasons.slice(1).filter((reason) => !reason.startsWith("Meta ")));
    items.push({ task, kind, minutes, score, reasons, at: fixedAt, waitsFor });
  }

  const fixed = items.filter((item) => item.at !== null).map((item) => ({ item, start: item.at!, end: item.at! + item.minutes }));
  const suggested = items.filter((item) => item.at === null)
    .sort((a, b) => rank[a.kind] - rank[b.kind] || b.score - a.score || (a.task.goal ?? Infinity) - (b.task.goal ?? Infinity));
  // The places of the tasks the user ordered are filled with them, in their order; the rest stay where Pulso put them.
  const chosen = new Map(manual.map((id, index) => [id, index]));
  const mine = suggested.filter((item) => chosen.has(item.task.id)).sort((a, b) => chosen.get(a.task.id)! - chosen.get(b.task.id)!);
  const custom = mine.length > 0;
  let next = 0;
  const flexible = custom ? suggested.map((item) => chosen.has(item.task.id) ? mine[next++] : item) : suggested;

  /**
   * Places each item, in order, in the earliest free time where it fits, so a gap before a fixed commitment is not lost.
   * In the user's own order no item starts before the one above it, so the times read in the order they chose.
   * Reviews wait for their agent: launched in this order, it is done after its own estimate; never launched, at the end of the day.
   */
  function schedule(order: Item[]) {
    const placed: { item: Item; start: number; end: number }[] = [];
    const later: Item[] = [];
    const ends = new Map(agentEnds);
    let previous = begin;
    for (const item of order) {
      const after = item.waitsFor === null ? 0 : ends.get(item.waitsFor) ?? DAY_END;
      let start = Math.max(begin, after, custom ? previous : 0);
      for (let moved = true; moved;) {
        moved = false;
        for (const block of [...fixed, ...placed]) {
          if (start < block.end && start + item.minutes > block.start) {
            start = block.end;
            moved = true;
          }
        }
      }
      if (start + item.minutes > DAY_END) {
        later.push(item);
        continue;
      }
      placed.push({ item, start, end: start + item.minutes });
      previous = start;
      if (item.kind === "launch") ends.set(item.task.id, start + LAUNCH_MINUTES + (item.task.effort ?? 30));
    }
    return { placed, later };
  }

  // Work that would miss its goal moves up: before the first task (after running work, agents and planning) whose goal is later.
  // The user's own order is not changed: it only gets the warning.
  const slack = 10;
  const isLate = (entry: { item: Item; end: number }) => {
    const goal = entry.item.task.goal;
    return goal !== null && goal >= (isToday ? now : dayStart) && at(entry.end) > goal + slack * minute;
  };
  let order = flexible;
  let result = schedule(order);
  const settled = new Set<Item>();
  for (let round = 0; !custom && round < 2 * order.length; round++) {
    const late = result.placed.filter((entry) => isLate(entry) && !settled.has(entry.item))
      .sort((a, b) => a.item.task.goal! - b.item.task.goal!)[0]?.item;
    if (!late) break;
    const index = order.indexOf(late);
    const target = order.findIndex((item, position) => position < index && rank[item.kind] > rank.planning &&
      (item.task.goal === null || item.task.goal > late.task.goal!));
    settled.add(late);
    if (target < 0) continue;
    order = [...order.slice(0, target), late, ...order.slice(target).filter((item) => item !== late)];
    result = schedule(order);
  }

  // In the user's own order, a reason must not claim a place the user changed.
  const ownWords: Partial<Record<OrderKind, string>> = {
    launch: "Agente: mientras trabaja tú sigues con lo demás",
    planning: "Planeación del día",
  };
  const steps: OrderStep[] = [...fixed, ...result.placed].sort((a, b) => a.start - b.start).map(({ item, start, end }) => {
    const reasons = [...item.reasons];
    if (chosen.has(item.task.id) && ownWords[item.kind]) reasons[0] = ownWords[item.kind]!;
    if (item.kind === "deep" && peak.has(Math.floor(start / 60))) reasons.push("Es de tus horas más productivas");
    const planned = item.task.plannedStart != null && dayKey(item.task.plannedStart) === date ? minuteOf(item.task.plannedStart) : null;
    if (planned !== null && item.at === null && Math.abs(planned - start) >= 15) reasons.push("La tenías a las " + clockTime(at(planned)));
    if (!reasons.length) reasons.push(item.kind === "deep" ? "Trabajo profundo" : "Siguiente en prioridad");
    const goal = item.task.goal;
    const warning = item.at === null && goal !== null && goal >= (isToday ? now : dayStart) && at(end) > goal + slack * minute
      ? "No alcanza su meta de las " + clockTime(goal) + ": empieza antes, acórtala o delégala." : null;
    return {
      taskId: item.task.id, title: item.task.title, client: clientOf(item.task), kind: item.kind, fixed: item.at !== null, start: at(start), minutes: item.minutes,
      reasons, warning,
    };
  });

  const notes: string[] = [];
  if (ratio >= 1.15) {
    notes.push("En los últimos 30 días tus tareas duraron " + (Math.round(ratio * 10) / 10).toLocaleString("es-CO") +
      " veces lo previsto: las duraciones ya lo tienen en cuenta.");
  }
  const running = open.filter((task) => isAgentTask(task) && task.runningSince !== null);
  if (running.length) notes.push(running.length === 1 ? "Un agente ya está trabajando: el orden aprovecha ese tiempo." : running.length + " agentes ya están trabajando: el orden aprovecha ese tiempo.");
  if (result.later.length) {
    const total = result.later.reduce((sum, item) => sum + item.minutes, 0);
    notes.push("No caben " + result.later.length + (result.later.length === 1 ? " tarea" : " tareas") + " (" + durationLabel(total) +
      ") antes de las " + clockTime(at(DAY_END)) + ": pásalas a otro día o delégalas.");
  }
  return {
    steps,
    later: result.later.map(({ task, minutes }) => ({ taskId: task.id, title: task.title, minutes })),
    notes,
    custom,
  };
}
