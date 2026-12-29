import type { VariableId } from "./dynamics";
import type { Period } from "./productivity";
import {
  bottleneckCauses, type Category, clientOf, dayKey, elapsed, isAgentTask, isExampleTask, type Rework, reworkCauses, type ReworkCause, type Task,
} from "./tasks";

const minute = 60_000;

/** One time a finished task had to be done again. */
export type ReworkCase = {
  task: Task; rework: Rework;
  /** Your own time before and during this round. Work by an agent does not take yours. */
  before: number; minutes: number;
  /** null: still open. */
  finishedAt: number | null;
};

export function reworkCases(task: Task, now: number): ReworkCase[] {
  const list = task.reworks ?? [];
  return list.map((rework, index) => {
    const end = list[index + 1]?.at ?? now;
    const total = isAgentTask(task) ? 0 : elapsed(task, now) / minute;
    const since = isAgentTask(task) ? 0 : elapsed(task, now, rework.at) / minute;
    const after = isAgentTask(task) || end >= now ? 0 : elapsed(task, now, end) / minute;
    return { task, rework, before: total - since, minutes: since - after, finishedAt: list[index + 1]?.finishedAt ?? task.finishedAt };
  });
}

export type ReworkStats = {
  /** Newest first. */
  cases: ReworkCase[]; open: number; minutes: number;
  /** Times a task was finished in the period, and how many of those had to be done again, even later. */
  deliveries: number; reworked: number;
  causes: { cause: ReworkCause; label: string; cases: ReworkCase[]; minutes: number }[];
  /** Tasks done again more than once. */
  repeated: Task[];
  agents: { deliveries: number; reworked: number }; own: { deliveries: number; reworked: number };
  client: { name: string; count: number } | null;
};

export function reworkStats(allTasks: Task[], { start, end }: Period, now: number): ReworkStats {
  const tasks = allTasks.filter((task) => !isExampleTask(task));
  const inside = (at: number | null) => at !== null && at >= start && at < end;
  const cases = tasks.flatMap((task) => reworkCases(task, now)).filter(({ rework }) => inside(rework.at)).sort((a, b) => b.rework.at - a.rework.at);
  const share = (list: Task[]) => {
    const reworked = list.reduce((sum, task) => sum + (task.reworks ?? []).filter(({ finishedAt }) => inside(finishedAt)).length, 0);
    return { reworked, deliveries: reworked + list.filter((task) => inside(task.finishedAt)).length };
  };
  const clients = new Map<string, { name: string; count: number }>();
  for (const { task } of cases) {
    const name = clientOf(task);
    if (!name) continue;
    const key = name.toLocaleLowerCase("es");
    clients.set(key, { name: clients.get(key)?.name ?? name, count: (clients.get(key)?.count ?? 0) + 1 });
  }
  const client = [...clients.values()].sort((a, b) => b.count - a.count)[0];
  const sum = (list: ReworkCase[]) => list.reduce((total, { minutes }) => total + minutes, 0);
  return {
    cases, open: cases.filter(({ finishedAt }) => finishedAt === null).length, minutes: sum(cases), ...share(tasks),
    causes: (Object.keys(reworkCauses) as ReworkCause[]).flatMap((cause) => {
      const items = cases.filter(({ rework }) => rework.cause === cause);
      return items.length ? [{ cause, label: reworkCauses[cause], cases: items, minutes: sum(items) }] : [];
    }).sort((a, b) => b.cases.length - a.cases.length || b.minutes - a.minutes),
    repeated: [...new Set(cases.map(({ task }) => task))].filter((task) => task.reworks!.length > 1),
    agents: share(tasks.filter(isAgentTask)), own: share(tasks.filter((task) => !isAgentTask(task))),
    client: client && client.count > 1 ? client : null,
  };
}

export type ReworkAdvice = {
  title: string; detail: string; chain: VariableId[]; check: string;
  task: { title: string; category: Category; effort: number; description: string };
};
const chain: VariableId[] = ["improve", "quality", "backlog"];
const remedies: Record<Exclude<ReworkCause, "other">, ReworkAdvice> = {
  error: {
    title: "Revisa antes de dar por terminado", detail: "Una lista con los errores que se repiten los detecta en minutos, no después de entregar.", chain, check: "Cuántas entregas vuelven por errores.",
    task: { title: "Crear una lista de revisión con mis errores frecuentes", category: "planning", effort: 30, description: "Mirar los últimos reprocesos, encontrar la causa y dejar una lista para revisar antes de entregar." },
  },
  changes: {
    title: "Muestra un avance antes de terminar", detail: "Un borrador a mitad de camino saca los cambios cuando todavía cuestan poco.", chain, check: "Cuántos cambios piden después de la entrega.",
    task: { title: "Definir un punto de revisión con quien recibe mi trabajo", category: "planning", effort: 15, description: "Elegir en qué momento de cada entrega se muestra un avance y a quién." },
  },
  incomplete: {
    title: "Define qué falta para llamarlo terminado", detail: "Convierte el final de la tarea en pasos: solo se cierra cuando están todos.", chain, check: "Cuántas tareas se reabren porque faltaba algo.",
    task: { title: "Escribir los pasos de cierre de mis tareas habituales", category: "planning", effort: 20, description: "Por tipo de tarea, qué debe estar listo antes de marcarla como terminada." },
  },
  unclear: {
    title: "Confirma lo que se espera antes de empezar", detail: "Escribe el resultado en una frase y pide un sí. Es más barato que rehacerlo.", chain, check: "Cuántos reprocesos nacen de no entender el pedido.",
    task: { title: "Preparar preguntas para confirmar un encargo", category: "planning", effort: 20, description: "Las cuatro o cinco preguntas que habrían evitado los últimos reprocesos." },
  },
  agent: {
    title: "Mejora la instrucción del agente", detail: "Añade a la instrucción lo que tuviste que corregir y un ejemplo del resultado que quieres.", chain, check: "Cuántas entregas del agente pasan la revisión a la primera.",
    task: { title: "Mejorar la instrucción del agente que más corrijo", category: "planning", effort: 25, description: "Añadir las correcciones repetidas, los límites y un ejemplo de buen resultado." },
  },
  tool: {
    title: "Resuelve el fallo antes de repetir", detail: "Si la causa sigue ahí, la segunda vez puede acabar igual.", chain, check: "Que la herramienta no provoque otro reproceso en dos semanas.",
    task: { title: "Arreglar la herramienta que causó el reproceso", category: "admin", effort: 30, description: "Resolver la causa y anotar qué hacer si vuelve a fallar." },
  },
};

export function reworkAdvice(stats: ReworkStats) {
  const stat = stats.causes.find(({ cause }) => cause !== "other");
  if (!stat || stat.cause === "other") return null;
  return { ...remedies[stat.cause], cause: stat.cause, stat };
}

/** For ChatGPT and Claude. */
export function reworksPayload(stats: ReworkStats) {
  const percent = ({ deliveries, reworked }: { deliveries: number; reworked: number }) => deliveries ? Math.round(reworked / deliveries * 100) : null;
  return {
    reprocesos: stats.cases.length, abiertos: stats.open, minutosDeReproceso: Math.round(stats.minutes),
    entregas: stats.deliveries, entregasQueSeRehicieron: stats.reworked, porcentajeDeEntregas: percent(stats),
    porcentajePropio: percent(stats.own), porcentajeDeAgentes: percent(stats.agents),
    motivos: stats.causes.map(({ label, cases, minutes }) => ({ motivo: label, veces: cases.length, minutos: Math.round(minutes) })),
    casos: stats.cases.slice(0, 15).map(({ task, rework, before, minutes, finishedAt }) => ({
      tarea: task.title, cliente: clientOf(task), dia: dayKey(rework.at), motivo: reworkCauses[rework.cause], quePaso: rework.note || null,
      minutosAntes: Math.round(before), minutosDeReproceso: Math.round(minutes), terminado: finishedAt !== null,
      ...(rework.bottleneck ? { antesFueCuelloDeBotella: rework.bottleneck.cause ? bottleneckCauses[rework.bottleneck.cause] : "sin motivo" } : {}),
    })),
  };
}
