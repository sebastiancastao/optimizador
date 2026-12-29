import {
  agentTemplateFor, type Category, clientOf, elapsed, isAgentTask, plainText, type QualityKind, qualityKinds, statusOf, SUBTASK_LIMIT,
  type Task, type TaskFields, newSubtask,
} from "./tasks";

const minute = 60_000;
const titleLimit = 100;
const descriptionLimit = 1200;

/** A task that would make another task's result better. */
export type QualityOption = {
  kind: QualityKind;
  /** Title of the task to create. */
  title: string;
  /** Why it helps this particular task. */
  reason: string;
  description: string;
  steps: string[];
  effort: number;
  category: Category;
  recommended: boolean;
};

export type QualityLinks = Map<string, Task[]>;

/** The quality tasks created for each task, by the id of the task they improve. */
export function qualityLinks(tasks: Task[]): QualityLinks {
  const links: QualityLinks = new Map();
  for (const task of tasks) {
    if (!task.quality) continue;
    links.set(task.quality.of, [...links.get(task.quality.of) ?? [], task]);
  }
  return links;
}

export type QualityState =
  | { kind: "none" }
  /** An agent finished it and nobody has checked the result. */
  | { kind: "unreviewed" }
  | { kind: "open"; task: Task }
  | { kind: "done"; task: Task };

export function qualityState(task: Task, links: QualityLinks): QualityState {
  const linked = links.get(task.id) ?? [];
  const open = linked.find((item) => item.finishedAt === null);
  if (open) return { kind: "open", task: open };
  const review = linked.find((item) => item.quality?.kind === "review") ?? linked[0];
  if (review) return { kind: "done", task: review };
  return isAgentTask(task) && statusOf(task) === "done" && !task.quality ? { kind: "unreviewed" } : { kind: "none" };
}

/** The review of an agent task, if one was created. */
export const reviewOf = (task: Task, links: QualityLinks) => links.get(task.id)?.find((item) => item.quality?.kind === "review");

const roundTo5 = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(value / 5) * 5));
const titled = (prefix: string, title: string) => {
  const full = prefix + ": " + title;
  return full.length <= titleLimit ? full : full.slice(0, titleLimit - 1).trimEnd() + "…";
};
/** Finished at least a minute after its goal, or took over 30 % more than planned. */
function isLate(task: Task, now: number) {
  if (task.finishedAt === null) return false;
  const afterGoal = task.goal !== null && task.finishedAt - task.goal >= minute;
  return afterGoal || (task.effort !== null && elapsed(task, now) / minute > task.effort * 1.3);
}
const checksFacts = (task: Task) => /\b(informe\w*|reporte\w*|report\w*|metric\w*|cifra\w*|datos|investig\w*|fuente\w*|presupuest\w*|factura\w*|cotizacion\w*|propuesta\w*)\b/.test(plainText(task));

/**
 * Quality tasks that fit `task`, most useful first. Tasks that are themselves quality tasks get none:
 * reviewing a review adds work without adding much.
 */
export function qualityOptions(task: Task, now: number): QualityOption[] {
  if (task.quality) return [];
  const client = clientOf(task);
  const agent = isAgentTask(task);
  const done = statusOf(task) === "done";
  const template = agentTemplateFor(task);
  const spent = Math.round(elapsed(task, now) / minute) || task.effort || 60;
  const pendingSteps = (task.subtasks ?? []).filter((subtask) => !subtask.done).slice(0, 5).map((subtask) => "Completar: " + subtask.title);
  const options: QualityOption[] = [];

  options.push({
    kind: "review",
    title: titled(agent ? "Revisar resultado de IA" : "Revisar", task.title),
    reason: agent
      ? "Un agente hizo esta tarea: revisa su resultado antes de entregarlo o darlo por bueno."
      : "Una segunda mirada con una lista de comprobación detecta errores antes de entregar.",
    description: (agent ? "Revisión humana del resultado que entregó el agente" : "Revisión del resultado") + " para «" + task.title + "»" +
      (client ? ", de " + client : "") + ". Corrige lo necesario y anota qué falló para que la próxima vez salga mejor.",
    steps: [
      "Comparar el resultado con lo que pedía la tarea",
      ...(template ? [template.check] : []),
      client ? "Ajustar tono y formato a lo que espera " + client : "Corregir errores, tono y formato",
      ...pendingSteps,
      ...(agent ? ["Anotar qué corregiste para mejorar la instrucción del agente"] : []),
    ],
    effort: roundTo5(spent * 0.25, 10, 60),
    category: task.category,
    recommended: agent,
  });

  if (checksFacts(task)) options.push({
    kind: "verify",
    title: titled("Verificar datos", task.title),
    reason: "Tiene cifras, datos o fuentes: comprobarlos uno a uno evita el error más costoso de corregir después.",
    description: "Verificación de las cifras, nombres, fechas y fuentes de «" + task.title + "».",
    steps: ["Revisar cada cifra contra su fuente original", "Confirmar nombres, fechas y montos", "Marcar lo que no se pudo verificar"],
    effort: roundTo5(spent * 0.2, 10, 45),
    category: "focus",
    recommended: agent,
  });

  if (client) options.push({
    kind: "client",
    title: titled("Validar con " + client, task.title),
    reason: "Confirmar con " + client + " que el resultado es lo que esperaba evita rehacer el trabajo más tarde.",
    description: "Validación con " + client + " del resultado de «" + task.title + "».",
    steps: ["Enviar el entregable a " + client + " con las preguntas abiertas", "Registrar sus comentarios", "Aplicar o programar los cambios pedidos"],
    effort: 15,
    category: "meetings",
    recommended: done && !agent,
  });

  if (isLate(task, now)) options.push({
    kind: "retro",
    title: titled("Analizar el retraso", task.title),
    reason: task.goal !== null && task.finishedAt! - task.goal >= minute
      ? "Terminó después de la hora meta: entender por qué mejora tus próximas estimaciones."
      : "Tomó bastante más de lo previsto: ajusta la estimación y el método para la próxima vez.",
    description: "Retrospectiva breve de «" + task.title + "»: qué tomó más tiempo y qué cambiar.",
    steps: ["Identificar qué tomó más tiempo de lo previsto", "Ajustar el tiempo previsto de tareas parecidas", "Definir un cambio concreto para la próxima vez"],
    effort: 10,
    category: "planning",
    recommended: done,
  });

  if (task.recurring) options.push({
    kind: "template",
    title: titled("Crear plantilla", task.title),
    reason: "Es recurrente: una plantilla o checklist hace que cada repetición salga igual de bien y más rápido.",
    description: "Plantilla reutilizable para «" + task.title + "» con los pasos, entradas y criterios de terminado.",
    steps: ["Listar los pasos que se repiten", "Definir cómo se ve el resultado terminado", "Guardar la plantilla y usarla en la próxima ejecución"],
    effort: 20,
    category: "planning",
    recommended: false,
  });

  if (agent) options.push({
    kind: "prompt",
    title: titled("Mejorar instrucción del agente", task.title),
    reason: "Convierte las correcciones de la revisión en una instrucción mejor, para que el agente acierte a la primera.",
    description: "Mejora de la instrucción que usa el agente para «" + task.title + "», a partir de lo que hubo que corregir.",
    steps: ["Reunir las correcciones de la revisión", "Añadir ejemplos y criterios de aceptación a la instrucción", "Guardar la instrucción mejorada para la próxima vez"],
    effort: 15,
    category: "planning",
    recommended: false,
  });

  return options.sort((a, b) => Number(b.recommended) - Number(a.recommended));
}

/** The fields of the new quality task. It is yours, for the same client, and starts pending. */
export function qualityTaskFields(task: Task, option: QualityOption): TaskFields {
  return {
    title: option.title,
    client: clientOf(task),
    project: task.project ?? null,
    category: option.category,
    description: option.description.slice(0, descriptionLimit),
    goal: null,
    effort: option.effort,
    recurring: false,
    execution: "personal",
    plannedStart: null,
    subtasks: option.steps.slice(0, SUBTASK_LIMIT).map(newSubtask),
    quality: { of: task.id, kind: option.kind },
  };
}

export function qualityLabel(kind: QualityKind) {
  return qualityKinds[kind];
}
