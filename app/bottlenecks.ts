import type { VariableId } from "./dynamics";
import type { Period } from "./productivity";
import { bottleneckCauses, type BottleneckCause, bottleneckOf, type Category, clientOf, dayKey, isExampleTask, type Task } from "./tasks";

export type CauseStat = { cause: BottleneckCause; label: string; tasks: Task[]; lost: number };
export type BottleneckStats = {
  /** Newest first. */
  tasks: Task[];
  /** Every finished task of the period, bottlenecks included. */
  finished: number;
  /** Minutes the user said were lost, and how many reports said so. */
  lost: number; lostReports: number;
  /** The most frequent first; at the same count, the one that cost more time. */
  causes: CauseStat[];
  unreported: Task[];
  /** Goals met by the bottlenecks and by the other finished tasks. */
  goals: Record<"bottlenecks" | "others", { met: number; total: number }>;
  /** The client with most bottlenecks, when it has at least two. */
  client: { name: string; count: number } | null;
};

/** The task as it was each time it ended as a bottleneck before being redone, so its report still counts. */
const pastBottlenecks = (task: Task): Task[] => (task.reworks ?? []).flatMap(({ finishedAt, goal, bottleneck }) =>
  bottleneck ? [{ ...task, finishedAt, goal, bottleneck, runningSince: null }] : []);

/** Bottlenecks among the tasks finished in the period. */
export function bottleneckStats(allTasks: Task[], { start, end }: Period): BottleneckStats {
  const finished = allTasks.flatMap((task) => [task, ...pastBottlenecks(task)]).filter((task) => !isExampleTask(task) && task.finishedAt !== null && task.finishedAt >= start && task.finishedAt < end);
  const tasks = finished.filter(bottleneckOf).sort((a, b) => b.finishedAt! - a.finishedAt!);
  const lostIn = (items: Task[]) => items.reduce((sum, task) => sum + (bottleneckOf(task)!.lost ?? 0), 0);
  const goals = (items: Task[]) => {
    const withGoal = items.filter((task) => task.goal !== null);
    return { met: withGoal.filter((task) => task.finishedAt! <= task.goal!).length, total: withGoal.length };
  };
  const clients = new Map<string, { name: string; count: number }>();
  for (const task of tasks) {
    const name = clientOf(task);
    if (!name) continue;
    const key = name.toLocaleLowerCase("es");
    clients.set(key, { name: clients.get(key)?.name ?? name, count: (clients.get(key)?.count ?? 0) + 1 });
  }
  const client = [...clients.values()].sort((a, b) => b.count - a.count)[0];
  return {
    tasks, finished: finished.length, lost: lostIn(tasks), lostReports: tasks.filter((task) => bottleneckOf(task)!.lost).length,
    causes: (Object.keys(bottleneckCauses) as BottleneckCause[]).flatMap((cause) => {
      const items = tasks.filter((task) => bottleneckOf(task)!.cause === cause);
      return items.length ? [{ cause, label: bottleneckCauses[cause], tasks: items, lost: lostIn(items) }] : [];
    }).sort((a, b) => b.tasks.length - a.tasks.length || b.lost - a.lost),
    unreported: tasks.filter((task) => bottleneckOf(task)!.cause === null),
    goals: { bottlenecks: goals(tasks), others: goals(finished.filter((task) => !bottleneckOf(task))) },
    client: client && client.count > 1 ? client : null,
  };
}

export type BottleneckAdvice = {
  cause: BottleneckCause; goal: "productivity" | "quality"; title: string; detail: string; chain: VariableId[]; check: string;
  task: { title: string; category: Category; effort: number; description: string };
};

/** What to change so each cause stops coming back. "other" has none: only its note says what happened. */
const remedies: Record<Exclude<BottleneckCause, "other">, Omit<BottleneckAdvice, "cause">> = {
  waiting: {
    goal: "productivity", title: "Pide antes lo que depende de otros", chain: ["output", "backlog", "stress"],
    detail: "Pide lo que necesitas al empezar, con una fecha, y ten otra tarea lista para mientras esperas.", check: "Cuántas tareas vuelven a frenarse por esperar a alguien.",
    task: { title: "Pedir hoy lo que depende de otras personas", category: "admin", effort: 20, description: "Revisar las tareas abiertas, anotar qué falta de cada persona y pedirlo con una fecha." },
  },
  info: {
    goal: "productivity", title: "Reúne la información antes de empezar", chain: ["improve", "quality", "backlog"],
    detail: "Una lista corta de lo que debes tener evita descubrirlo a mitad de camino.", check: "Que la próxima tarea parecida empiece con todo lo necesario.",
    task: { title: "Crear la lista de datos para empezar una tarea", category: "planning", effort: 20, description: "Anotar qué información faltó las últimas veces y convertirla en una lista para pedir al inicio." },
  },
  scope: {
    goal: "quality", title: "Acuerda qué es «terminado» antes de empezar", chain: ["improve", "quality", "backlog"],
    detail: "Escribe el resultado esperado en una frase y confírmalo con quien lo recibe.", check: "Cuántos cambios de alcance aparecen con el trabajo empezado.",
    task: { title: "Definir el resultado esperado de mis próximas tareas", category: "planning", effort: 20, description: "Una frase por tarea: qué se entrega, a quién y qué queda fuera." },
  },
  rework: {
    goal: "quality", title: "Ataca la corrección que más se repite", chain: ["improve", "quality", "backlog"],
    detail: "Rehacer casi siempre viene del mismo punto. Una revisión corta a mitad del trabajo lo detecta antes.", check: "Cuántas correcciones tiene la próxima entrega.",
    task: { title: "Crear una lista de revisión con mis errores frecuentes", category: "planning", effort: 30, description: "Mirar las últimas correcciones, encontrar la causa y dejar una lista para revisar antes de entregar." },
  },
  tool: {
    goal: "productivity", title: "Arregla la herramienta que te frenó", chain: ["improve", "quality", "backlog"],
    detail: "Resuelve el acceso o el fallo de raíz, o deja preparada una alternativa.", check: "Que la herramienta no vuelva a detenerte en dos semanas.",
    task: { title: "Arreglar la herramienta o el acceso que me frenó", category: "admin", effort: 30, description: "Resolver la causa y anotar qué hacer si vuelve a fallar." },
  },
  estimate: {
    goal: "productivity", title: "Parte las tareas grandes", chain: ["output", "onTime", "mood"],
    detail: "Si no cabe en 90 minutos, divídela en pasos con su propio tiempo previsto.", check: "La diferencia entre el tiempo previsto y el real.",
    task: { title: "Dividir mis tareas grandes en pasos", category: "planning", effort: 20, description: "Elegir las tareas abiertas de más de 90 minutos y separarlas en pasos con su tiempo previsto." },
  },
  interruptions: {
    goal: "productivity", title: "Protege un bloque sin interrupciones", chain: ["focus", "output", "backlog"],
    detail: "Agrupa los mensajes en dos momentos del día y reserva el resto para una sola tarea.", check: "El porcentaje de Enfoque en «Mi sistema».",
    task: { title: "Bloque de enfoque: una sola tarea", category: "focus", effort: 50, description: "Notificaciones apagadas. Elegir la tarea antes de empezar." },
  },
  energy: {
    goal: "productivity", title: "Pon lo difícil cuando tienes energía", chain: ["care", "energy", "focus"],
    detail: "Mueve el trabajo exigente a tu mejor hora y descansa antes de seguir forzando.", check: "Tu energía registrada al empezar las tareas difíciles.",
    task: { title: "Caminar 20 minutos", category: "personal", effort: 20, description: "Sin teléfono. Cronometrarlo para que Pulso mida su efecto." },
  },
  skill: {
    goal: "quality", title: "Aprende lo que te faltó, una vez", chain: ["improve", "quality", "backlog"],
    detail: "Dedica un rato a entenderlo bien y deja una nota: la próxima vez no empezarás de cero.", check: "El tiempo que toma la próxima tarea parecida.",
    task: { title: "Aprender y anotar lo que me frenó", category: "focus", effort: 45, description: "Buscar cómo se hace, probarlo y dejar los pasos escritos." },
  },
};

/** What to change first, from the most frequent cause that has a remedy. */
export function bottleneckAdvice(stats: BottleneckStats): (BottleneckAdvice & { stat: CauseStat }) | null {
  const stat = stats.causes.find(({ cause }) => cause !== "other");
  if (!stat || stat.cause === "other") return null;
  return { cause: stat.cause, stat, ...remedies[stat.cause] };
}

/** What ChatGPT receives, with the user's own words for each case. */
export function bottlenecksPayload(stats: BottleneckStats) {
  const percent = ({ met, total }: { met: number; total: number }) => total ? Math.round(met / total * 100) : null;
  return {
    total: stats.tasks.length, tareasTerminadas: stats.finished, minutosPerdidosReportados: stats.lost, sinMotivo: stats.unreported.length,
    porcentajeATiempo: { cuellosDeBotella: percent(stats.goals.bottlenecks), otrasTareas: percent(stats.goals.others) },
    motivos: stats.causes.map(({ label, tasks, lost }) => ({ motivo: label, veces: tasks.length, minutosPerdidos: lost })),
    casos: stats.tasks.slice(0, 15).map((task) => {
      const { cause, note, lost } = bottleneckOf(task)!;
      return { tarea: task.title, cliente: clientOf(task), dia: dayKey(task.finishedAt!), motivo: cause && bottleneckCauses[cause], quePaso: note || null, minutosPerdidos: lost };
    }),
  };
}
