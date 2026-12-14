import { REWARD_POINTS, rewardReason } from "./rewards";
import {
  categories, clientOf, clockTime, dayKey, elapsed, isAgentTask, qualityKinds, statusLabels, statusOf, subtaskProgress, type Task,
} from "./tasks";

/** Where the automatic systemic analysis is cached, and how old it must be before new data triggers another one. */
export const SYSTEM_CACHE_KEY = "system:auto";
export const SYSTEM_REFRESH = 4 * 3_600_000;

// Keep descriptions and steps within the AI route's request budget. Prefer current work and keep linked pairs together.
const limit = 40;
export function systemSample(periodTasks: Task[]) {
  if (periodTasks.length <= limit) return periodTasks;
  const ordered = [...periodTasks].sort((a, b) => {
    if (a.finishedAt !== null || b.finishedAt !== null) return (b.finishedAt ?? Infinity) - (a.finishedAt ?? Infinity);
    return (a.goal ?? Infinity) - (b.goal ?? Infinity) || b.createdAt - a.createdAt;
  });
  const byId = new Map(periodTasks.map((task) => [task.id, task]));
  const selected = new Set<Task>();
  for (const task of ordered) {
    selected.add(task);
    const source = task.quality && byId.get(task.quality.of);
    if (source && selected.size < limit) selected.add(source);
    if (selected.size === limit) break;
  }
  return [...selected];
}

const localTime = (at?: number | null) => at == null ? null : dayKey(at) + " " + clockTime(at);

/** Only send the selected tasks. Leave out raw timers, status history and references outside this period. */
export function systemPayload<P extends object>(sample: Task[], total: number, periodLabel: string, now: number, patterns?: P) {
  const ids = new Set(sample.map((task) => task.id));
  return {
    periodo: periodLabel,
    hoy: dayKey(now),
    totalEnPeriodo: total,
    ...(patterns && { patrones: patterns }),
    tareas: sample.map((task) => {
      const reason = rewardReason(task);
      const { done, total } = subtaskProgress(task);
      return {
        id: task.id,
        titulo: task.title,
        descripcion: task.description.slice(0, 360),
        cliente: clientOf(task),
        categoria: categories[task.category],
        responsable: isAgentTask(task) ? "agente de IA" : "yo",
        estado: statusLabels[statusOf(task)],
        recurrente: task.recurring,
        pasosCompletados: done,
        totalPasos: total,
        pasosPendientes: (task.subtasks ?? []).filter((step) => !step.done).slice(0, 4).map((step) => step.title.slice(0, 70)),
        creada: localTime(task.createdAt),
        inicioPrevisto: localTime(task.plannedStart),
        meta: localTime(task.goal),
        vencida: task.goal !== null && task.finishedAt === null && task.goal < now,
        terminada: localTime(task.finishedAt),
        minutosPrevistos: task.effort,
        minutosRegistrados: Math.round(elapsed(task, now) / 60_000),
        mejora: task.quality ? { tipo: qualityKinds[task.quality.kind], de: ids.has(task.quality.of) ? task.quality.of : null } : null,
        premio: reason ? { motivo: reason, puntosAlTerminar: REWARD_POINTS, ganado: task.finishedAt !== null } : null,
      };
    }),
  };
}
