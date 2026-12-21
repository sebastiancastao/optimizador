import type { Findings } from "./patterns";
import {
  clientOf, clockTime, dayKey, durationLabel, elapsed, isAgentTask, isExampleTask, plainText, qualityKinds, statusOf, type Task,
} from "./tasks";

// While an agent works on a task, you are free: Pulso proposes what to do at the same time.
// fit says how well a task suits that window (deadlines, time, context); leverage says how much
// it changes the system around it, so that future work goes better (systemic thinking).

const minute = 60_000;
const hour = 3_600_000;

export type ParallelCandidate = {
  task: Task;
  fit: number;
  /** Why it suits this window, most important first. */
  reasons: string[];
  leverage: number;
  /** Why it changes the system around it. Empty when it does not. */
  systemic: string[];
};

export type ParallelPlan = {
  /** The agent task started last, and every agent task running. */
  agent: Task;
  agents: Task[];
  /** Minutes the agent has left by its estimate; null without an estimate. */
  remaining: number | null;
  /** Your own tasks already running. */
  ownRunning: Task[];
  best: ParallelCandidate | null;
  /** The open task with the most leverage on the system, if any has enough. It may be `best`. */
  systemic: ParallelCandidate | null;
  alternatives: ParallelCandidate[];
  /** No open task has leverage: improving this agent's instruction is the systemic move. */
  improveAgent: Task | null;
};

/** At least this much leverage to call a task systemic. */
export const SYSTEMIC_LEVERAGE = 3;

/** Work on the system rather than in it: processes, templates, instructions, automation. */
export const systemWords = /\b(proceso\w*|plantilla\w*|automatiz\w*|sistema\w*|flujo\w*|checklist\w*|estandar\w*|document(?:ar|acion)\w*|instruccion\w*|prompts?|guias?|sop|templates?|workflows?|playbooks?|framework\w*|metodolog\w*|protocolo\w*)\b/;

const plain = (value: string) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Clients named in the user's context: the context says they matter now. */
export function priorityClients(context: string, tasks: Task[]) {
  const text = plain(context);
  const names = new Set<string>();
  if (!text.trim()) return names;
  for (const task of tasks) {
    const name = clientOf(task);
    if (!name || name.length < 3) continue;
    const key = plain(name);
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp("(^|[^a-z0-9])" + escaped + "($|[^a-z0-9])").test(text)) names.add(key);
  }
  return names;
}

function excluded(task: Task, byId: Map<string, Task>, now: number) {
  if (task.finishedAt !== null || task.runningSince !== null || isAgentTask(task) || isExampleTask(task)) return true;
  // A review or check needs the finished result first. Templates and instructions can be improved any time.
  if (task.quality && !["prompt", "template"].includes(task.quality.kind)) {
    const source = byId.get(task.quality.of);
    if (source && source.finishedAt === null) return true;
  }
  // A meeting only fits if it is about to start.
  if (task.category === "meetings") return task.plannedStart == null || task.plannedStart > now + hour || task.plannedStart < now - hour;
  return false;
}

function leverageOf(task: Task, byId: Map<string, Task>, dependents: Map<string, number>, findings: Findings | undefined) {
  let leverage = 0;
  const systemic: string[] = [];
  const kind = task.quality?.kind;
  const source = task.quality ? byId.get(task.quality.of) : undefined;
  if (kind === "prompt" || kind === "template") {
    leverage += 4;
    systemic.push(kind === "prompt"
      ? "Mejora la instrucción del agente: cada vez que lo uses acertará más y tendrás que corregir menos."
      : "Una plantilla hace que cada repetición salga igual de bien y más rápido.");
  } else if (source && isAgentTask(source) && source.finishedAt !== null && (kind === "review" || kind === "verify")) {
    leverage += 3;
    systemic.push("Cierra el ciclo del agente: su trabajo terminado espera " + qualityKinds[kind].toLocaleLowerCase("es") +
      ", y lo que corrijas mejora la próxima instrucción.");
  }
  if (systemWords.test(plainText(task)) && kind !== "prompt" && kind !== "template") {
    leverage += 3;
    systemic.push("Trabaja sobre el sistema, no dentro de él: cambia cómo se hacen otras tareas.");
  }
  const waiting = dependents.get(task.id) ?? 0;
  if (waiting > 0) {
    leverage += Math.min(4, 2 * waiting);
    systemic.push(waiting === 1 ? "Otra tarea depende de su resultado." : waiting + " tareas dependen de su resultado.");
  }
  const action = findings?.actions.find((item) => item.taskId === task.id);
  if (action) {
    leverage += 2;
    systemic.push("Pulso la señala en el análisis sistémico: «" + action.title + "».");
  }
  return { leverage, systemic };
}

function fitOf(task: Task, agent: Task, remaining: number | null, priorities: Set<string>, now: number) {
  const reasons: string[] = [];
  let fit = { focus: 3, planning: 2, admin: 2, meetings: 2, personal: 1 }[task.category];
  const today = dayKey(now);
  if (task.goal !== null) {
    if (task.goal < now) {
      fit += 4;
      reasons.push("Su hora meta ya pasó");
    } else if (dayKey(task.goal) === today) {
      fit += 3;
      reasons.push("Meta hoy a las " + clockTime(task.goal));
    } else if (task.goal - now < 48 * hour) fit += 1;
  }
  if (task.plannedStart != null) {
    if (task.plannedStart <= now + 2 * hour && dayKey(task.plannedStart) === today) {
      fit += 2;
      reasons.push("Programada a las " + clockTime(task.plannedStart));
    } else if (dayKey(task.plannedStart) > today) fit -= 3;
  }
  const client = clientOf(task);
  if (client && priorities.has(plain(client))) {
    fit += 2;
    reasons.push("Prioridad en tu contexto");
  }
  if (task.effort !== null) {
    if (remaining !== null && task.effort <= remaining) {
      fit += 2;
      reasons.push("Cabe en el tiempo del agente (" + durationLabel(task.effort) + ")");
    } else if (remaining !== null && task.effort > 2 * remaining) fit -= 1;
    else if (remaining === null && task.effort <= 45) {
      fit += 1;
      reasons.push("Es corta (" + durationLabel(task.effort) + ")");
    }
  }
  if (client && clientOf(agent) && plain(client) === plain(clientOf(agent)!)) {
    fit += 1;
    reasons.push("Mismo cliente que el agente: mantienes el contexto");
  }
  if (statusOf(task) === "paused") {
    fit += 1;
    reasons.push("Ya la empezaste");
  }
  if (task.category === "focus" && reasons.length < 2) reasons.push("Trabajo profundo mientras el agente avanza");
  return { fit, reasons };
}

export function parallelPlan(tasks: Task[], now: number, { findings, context = "" }: { findings?: Findings; context?: string } = {}): ParallelPlan | null {
  const agents = tasks.filter((task) => isAgentTask(task) && task.runningSince !== null && task.finishedAt === null)
    .sort((a, b) => b.runningSince! - a.runningSince!);
  if (!agents.length) return null;
  const agent = agents[0];
  const spent = Math.round(elapsed(agent, now) / minute);
  const remaining = agent.effort !== null ? Math.max(5, agent.effort - spent) : null;
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const dependents = new Map<string, number>();
  for (const task of tasks) {
    if (task.quality && task.finishedAt === null) dependents.set(task.quality.of, (dependents.get(task.quality.of) ?? 0) + 1);
  }
  const priorities = priorityClients(context, tasks);

  const candidates: ParallelCandidate[] = tasks.filter((task) => !excluded(task, byId, now)).map((task) => ({
    task, ...fitOf(task, agent, remaining, priorities, now), ...leverageOf(task, byId, dependents, findings),
  }));
  const score = (item: ParallelCandidate) => item.fit + item.leverage / 2;
  const ranked = [...candidates].sort((a, b) => score(b) - score(a) || (a.task.goal ?? Infinity) - (b.task.goal ?? Infinity) || b.task.createdAt - a.task.createdAt);
  const best = ranked[0] ?? null;
  const systemic = [...candidates].filter((item) => item.leverage >= SYSTEMIC_LEVERAGE)
    .sort((a, b) => b.leverage - a.leverage || b.fit - a.fit)[0] ?? null;
  const alternatives = ranked.filter((item) => item !== best && item !== systemic).slice(0, 2);
  return {
    agent, agents, remaining,
    ownRunning: tasks.filter((task) => task.runningSince !== null && !isAgentTask(task)),
    best, systemic, alternatives,
    improveAgent: systemic ? null : agent,
  };
}
