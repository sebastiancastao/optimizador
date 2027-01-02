// Pulso MCP server: lets Claude read and update your Pulso workspace over stdio.
// It goes through the same sync API as the app (worker/workspace-api.mjs), so tasks are validated and merged
// exactly as when the app saves them, and changes show up in the app at its next sync.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { workspaceApi } from "../worker/workspace-api.mjs";
import { parallelPlan } from "../app/agent-parallel";
import { actionTypeLabels, breakdown, minutesIn, repeatedActions, tasksInPeriod } from "../app/actions";
import { bottlenecksPayload, bottleneckStats } from "../app/bottlenecks";
import { inheritSubtasks, matchProject, nextOf, previousOf, previousOptions, projectOf, sameClient } from "../app/projects";
import { reworksPayload, reworkStats } from "../app/reworks";
import { type CheckinFields, live, newCheckin, putRecord, wellbeingLimits } from "../app/checkins";
import { DAY, focusOnDay, tasksForDay, timeOnDay } from "../app/day";
import { type DayOrder, dayOrder } from "../app/day-order";
import { dayPlan } from "../app/day-plan";
import { changeLabel, effectLabels, type EffectId, factorKindLabels, isClear, systemFindings } from "../app/patterns";
import { type Period, productivity } from "../app/productivity";
import {
  categories, type Category, clientOf, clockTime, CONTEXT_LIMIT, DAY_ORDER_TASKS, dayKey, elapsed, fromLocalTime, isAgentTask, newSubtask, newTask, qualityKinds,
  recordStatusChanges, settingsFrom, type WorkspaceSettings, setTaskStatus, isRework, reworkCauses, type ReworkCause, reworkText, sendToRework, type BottleneckCause, bottleneckCauses, bottleneckOf, bottleneckText, emptyReport, markBottleneck, type ShownStatus, shownStatus, statusHistory, statusLabel, statusLabels, statusOf, subtaskProgress, type Task, trackTask,
} from "../app/tasks";

import { loadDynamics } from "../app/chaos";
import { emotionText } from "../app/emotions";
import { fitness, fitnessPayload } from "../app/fitness";
import {
  type BodyProfile, energyRanges, type Exercise, type KnowledgeArea, livePlans, type Meal, type MeasureKey, measureRanges, newMeasure, type PlanKind, type Plans, plansFrom, plansLimits, putPlan, type SavedAnalysis, type Strategy, type StudyTopic, type TopicStatus, type Walk, type Workout,
} from "../app/plans";
import { analysisPayload } from "../app/saved-analyses";
import { learnedPayload, learnFrom } from "../app/learning";
import { areaLabels, catalogTopic, knowledgePayload, studySuggestions, suggestionPayload, topicPayload, topicsForStrategy } from "../app/knowledge";
import { strategyPayload } from "../app/strategy";
import { dayBalance, energyDay, energyDayPayload, recentDays } from "../app/training";
import { newRecordId } from "../app/checkins";
import { pointsBalance, wellbeingPayload, wellbeingPoints } from "../app/wellbeing";
import { historyPayload } from "../app/wellbeing-history";

type Env = Record<string, string | undefined>;
const minute = 60_000;

class PulsoError extends Error {}

const syncErrors: Record<string, string> = {
  sync_unconfigured: "Faltan SUPABASE_URL y SUPABASE_SECRET_KEY en el .env de Pulso.",
  migration_required: "Falta aplicar las migraciones de Supabase de Pulso.",
  sync_unavailable: "No se pudo contactar con Supabase. Inténtalo de nuevo en un momento.",
  workspace_conflict: "Otro dispositivo guardó cambios a la vez. Vuelve a intentarlo.",
  invalid_changes: "Pulso rechazó los datos de la tarea (revisa longitudes y fechas).",
};

// ---------- Workspace access ----------

async function request(env: Env, method: "GET" | "PATCH", body?: object) {
  const owner = env.PULSO_LOCAL_USER_ID || "local";
  const response = await workspaceApi(new Request("http://localhost/api/workspace", {
    method,
    headers: { "oai-authenticated-user-id": owner, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }), env);
  const result = await response.json().catch(() => null) as { tasks?: Task[]; settings?: unknown; error?: string } | null;
  if (!response.ok || !Array.isArray(result?.tasks)) {
    throw new PulsoError(syncErrors[result?.error ?? ""] ?? "Error al acceder a Pulso (" + (result?.error ?? response.status) + ").");
  }
  return { tasks: result.tasks.sort((a, b) => b.createdAt - a.createdAt), settings: settingsFrom(result.settings) };
}

const sync = async (env: Env, method: "GET" | "PATCH", body?: object) => (await request(env, method, body)).tasks;
const load = (env: Env) => sync(env, "GET");
/** The context the user wrote for the analyses, or "" without one. */
const contextOf = (settings: WorkspaceSettings | undefined) => settings?.context?.text ?? "";

function orderSummary(order: DayOrder) {
  return {
    ordenPropio: order.custom,
    ordenSugerido: order.steps.map((step, index) => ({
      paso: index + 1, hora: clockTime(step.start), minutos: step.minutes, titulo: step.title, cliente: step.client, tareaId: step.taskId,
      horaFija: step.fixed, motivos: step.reasons, ...(step.warning ? { aviso: step.warning } : {}),
    })),
    noCabenHoy: order.later.map(({ taskId, title, minutes }) => ({ tareaId: taskId, titulo: title, minutos: minutes })),
    notasDelOrden: order.notes,
  };
}

/** Saves one strategy, measurement or analysis. The sync joins it with what other devices saved. */
async function savePlans(env: Env, settings: WorkspaceSettings | undefined, plans: Plans | undefined) {
  return request(env, "PATCH", { changes: [], settings: { clientTargets: {}, changedAt: 0, ...settings, plans } });
}

/** A record as Pulso would store it, or a readable error: putPlan drops the ones that break the rules. */
function checked<K extends PlanKind>(kind: K, record: { id: string }, hint: string) {
  if (!plansFrom({ [kind]: [record] })) throw new PulsoError(hint);
}

const suggestionsOf = (tasks: Task[], settings: WorkspaceSettings | undefined, now: number, client?: string) =>
  studySuggestions(tasks, now, { context: contextOf(settings), topics: livePlans(settings?.plans, "topics"), limit: 24, client });
const knowledgeOf = (tasks: Task[], settings: WorkspaceSettings | undefined, now: number) =>
  knowledgePayload(tasks, livePlans(settings?.plans, "topics"), suggestionsOf(tasks, settings, now), now);

/** Uploads the tasks that changed between two snapshots, with their status history updated. */
async function save(env: Env, previous: Task[], next: Task[], now: number) {
  const before = new Map(previous.map((task) => [task.id, task]));
  const logged = recordStatusChanges(previous, next, now);
  const changes = logged.filter((task) => before.get(task.id) !== task).map((task) => ({ id: task.id, task, changedAt: Date.now() }));
  if (!changes.length) return previous;
  return sync(env, "PATCH", { changes });
}

// ---------- Formatting ----------

const localTime = (at?: number | null) => at == null ? null : dayKey(at) + " " + clockTime(at);
const round = (value: number | null | undefined) => value == null ? null : Math.round(value);

function parseLocal(value: string, defaultTime: string) {
  const match = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{1,2}:\d{2})(?::\d{2})?)?$/.exec(value.trim());
  if (!match) throw new PulsoError("Fecha no válida: «" + value + "». Usa AAAA-MM-DD o AAAA-MM-DD HH:MM (hora de Bogotá).");
  const time = (match[2] ?? defaultTime).padStart(5, "0");
  const at = fromLocalTime(match[1], time);
  if (!Number.isFinite(at)) throw new PulsoError("Fecha no válida: «" + value + "».");
  return at;
}

function taskSummary(task: Task, now: number) {
  const { done, total } = subtaskProgress(task);
  return {
    id: task.id,
    titulo: task.title,
    cliente: clientOf(task),
    ...(projectOf(task) ? { proyecto: projectOf(task) } : {}),
    categoria: categories[task.category],
    estado: statusLabel(task),
    responsable: isAgentTask(task) ? "agente de IA" : "yo",
    horaMeta: localTime(task.goal),
    vencida: task.goal !== null && task.finishedAt === null && task.goal < now,
    inicioPrevisto: localTime(task.plannedStart),
    terminada: localTime(task.finishedAt),
    minutosPrevistos: task.effort,
    minutosRegistrados: Math.round(elapsed(task, now) / minute),
    recurrente: task.recurring,
    ...(bottleneckOf(task) ? { cuelloDeBotella: bottleneckText(task) } : {}),
    ...(task.reworks?.length ? { reproceso: reworkText(task) } : {}),
    ...(total ? { pasos: done + "/" + total } : {}),
  };
}

const linked = (task?: Task) => task ? { id: task.id, titulo: task.title, estado: statusLabel(task) } : null;

/** Checks the project and the previous task against the client. undefined leaves a link as it was. */
function linkFields(args: { proyecto?: string | null; continuaDe?: string | null }, task: Pick<Task, "client" | "project" | "follows"> & { id?: string }, tasks: Task[]) {
  const previous = args.continuaDe ? findTask(tasks, args.continuaDe) : undefined;
  const client = clientOf(task);
  if ((previous || args.proyecto) && !client) throw new PulsoError("Los proyectos y las continuaciones son de un cliente: indica cliente.");
  if (previous && !sameClient(previous, task)) throw new PulsoError("Solo se enlazan tareas de la misma marca: «" + previous.title + "» es de " + (clientOf(previous) ?? "ningún cliente") + ".");
  if (previous && !previousOptions(tasks, client, task.id).includes(previous)) throw new PulsoError("Una tarea no puede continuar a sí misma ni a una que viene después de ella.");
  return {
    project: args.proyecto !== undefined ? matchProject(args.proyecto, client, tasks) : previous && !projectOf(task) ? projectOf(previous) : task.project ?? null,
    follows: args.continuaDe !== undefined ? previous?.id ?? null : task.follows ?? null,
  };
}

function taskDetail(task: Task, tasks: Task[], now: number) {
  const source = task.quality && tasks.find(({ id }) => id === task.quality!.of);
  return {
    ...taskSummary(task, now),
    continuaDe: linked(previousOf(task, tasks)),
    sigueEn: nextOf(task, tasks).map(linked),
    descripcion: task.description,
    creada: localTime(task.createdAt),
    pasos: (task.subtasks ?? []).map(({ id, title, done }) => ({ id, titulo: title, hecho: done })),
    sesiones: [...task.sessions, ...(task.runningSince === null ? [] : [{ start: task.runningSince, end: now }])].slice(-30)
      .map(({ start, end }) => ({ inicio: localTime(start), fin: localTime(end), minutos: Math.round((end - start) / minute) })),
    historial: statusHistory(task).slice(-20).map(({ status, at }) => ({ estado: statusLabels[status], a: localTime(at) })),
    mejoraDe: task.quality ? { tipo: qualityKinds[task.quality.kind], tarea: source ? source.title : task.quality.of } : null,
  };
}

const json = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value, null, 1) }] });

/** Every tool reports a readable error instead of failing the call. */
function tool<A>(run: (args: A) => Promise<unknown>) {
  return async (args: A) => {
    try {
      return json(await run(args));
    } catch (error) {
      const message = error instanceof PulsoError ? error.message : "Error inesperado: " + (error as Error)?.message;
      return { content: [{ type: "text" as const, text: message }], isError: true };
    }
  };
}

// ---------- Schemas ----------

const categoryIds = Object.keys(categories) as [Category, ...Category[]];
const category = z.enum(categoryIds).describe(
  "focus = trabajo profundo, admin = administración, meetings = reuniones, planning = planificación, personal = personal y hábitos (ejercicio, descanso, lectura…)");
/**
 * What a model sends is not always as the schema asks: null for what was not said, lists and numbers as text, one thing instead of a list.
 * None of that is ambiguous, so it is understood instead of rejected. kcalTotal keeps its null, which clears it.
 */
function tidy(value: unknown, key = ""): unknown {
  if (typeof value === "string") {
    const text = value.trim();
    if (/^[[{]/.test(text)) { try { return tidy(JSON.parse(text), key); } catch { return value; } }
    return ["nombre", "nota", "id"].includes(key) || !/^\d+([.,]\d+)?$/.test(text) ? value : tidy(Number(text.replace(",", ".")), key);
  }
  if (typeof value === "number") return ["series", "repeticiones", "pasos"].includes(key) ? Math.round(value) : key === "minutos" && value > 0 && value < 1 ? 1 : value;
  if (Array.isArray(value)) return value.map((item) => key === "ejercicios" && typeof item === "string" && !/^\s*\{/.test(item) ? { nombre: item } : tidy(item));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).filter(([name, item]) => item !== null || name === "kcalTotal").map(([name, item]) => [name, tidy(item, name)]));
  }
  return value ?? (key === "kcalTotal" ? null : undefined);
}
const listOf = (value: unknown) => { const tidied = tidy(value); return tidied && typeof tidied === "object" && !Array.isArray(tidied) ? [tidied] : tidied; };

const localDate = z.string().describe("Fecha y hora de Bogotá: AAAA-MM-DD HH:MM (o solo AAAA-MM-DD)");

/** What can be written down about food and exercise. Two tools take it: pulso_fitness too, because that is where Claude looks for it. */
const amountOf = (key: keyof typeof energyRanges) => z.number().min(energyRanges[key][0]).max(energyRanges[key][1]);
const kcal = amountOf("kcal");
const energyShape = {
  entrenamiento: z.preprocess((value) => tidy(value), z.object({
    id: z.string().optional().describe("Para corregir uno existente"),
    nombre: z.string().trim().max(plansLimits.name).optional().describe("P. ej. «Pierna» o «Pecho y tríceps»"),
    ejercicios: z.array(z.object({
      nombre: z.string().trim().min(1).max(plansLimits.exercise), series: amountOf("sets").int().optional(), repeticiones: amountOf("reps").int().optional().describe("Por serie"),
      pesoKg: amountOf("load").optional(), minutos: amountOf("minutes").optional(), kcal: kcal.optional().describe("Calorías quemadas en este ejercicio"),
    })).min(1).max(plansLimits.exercises).optional().describe("Obligatorio al crear; al corregir reemplaza la lista completa"),
    kcalTotal: kcal.nullable().optional().describe("Total del entrenamiento si se conoce, p. ej. el del reloj; tiene prioridad sobre la suma de los ejercicios. null para quitarlo"),
    nota: z.string().trim().max(plansLimits.note).optional(),
  }).optional()).optional(),
  caminata: z.preprocess((value) => tidy(value), z.object({ kcal: kcal.describe("Total quemado caminando ese día"), minutos: amountOf("minutes").optional(), pasos: amountOf("steps").int().optional() }).optional()).optional(),
  consumo: z.preprocess(listOf, z.array(z.object({
    id: z.string().optional().describe("Para corregir uno existente"), nombre: z.string().trim().max(plansLimits.meal).optional().describe("P. ej. «Almuerzo» o «Total del día»"),
    kcal: kcal.optional().describe("Omítelas si no se saben"), proteinaG: amountOf("protein").optional(),
  })).min(1).max(20).optional()).optional().describe("Las comidas y bebidas. No mezcles el total del día con sus comidas: se sumarían dos veces"),
};
type EnergyArgs = {
  entrenamiento?: { id?: string; nombre?: string; ejercicios?: { nombre: string; series?: number; repeticiones?: number; pesoKg?: number; minutos?: number; kcal?: number }[]; kcalTotal?: number | null; nota?: string };
  caminata?: { kcal: number; minutos?: number; pasos?: number };
  consumo?: { id?: string; nombre?: string; kcal?: number; proteinaG?: number }[];
};

/** The plans with the food and exercise added, still to be saved. days: how those days look once they are, or an error if something was lost. */
function addEnergy(before: Plans | undefined, { fecha, entrenamiento, caminata, consumo }: { fecha?: string } & EnergyArgs, now: number) {
  let plans = before;
  const given = fecha ? parseLocal(fecha, "12:00") : now;
  if (dayKey(given) > dayKey(now)) throw new PulsoError("La fecha no puede estar en el futuro.");
  const at = Math.min(given, now);
  const touched = new Set<string>();
  const written: { kind: "workouts" | "walks" | "meals"; id: string }[] = [];
  const existing = <K extends "workouts" | "meals">(kind: K, id: string | undefined) => {
    const record = id ? livePlans(plans, kind).find((item) => item.id === id) : undefined;
    if (id && !record) throw new PulsoError("No existe un registro con id «" + id + "». Míralo con pulso_fitness.");
    return record;
  };
  const stamp = (previous?: { updatedAt: number }) => Math.max(now, (previous?.updatedAt ?? 0) + 1);
  const put = <K extends "workouts" | "walks" | "meals">(kind: K, record: { workouts: Workout; walks: Walk; meals: Meal }[K]) => {
    checked(kind, record, "Pulso rechazó el registro: revisa los nombres y las cantidades.");
    plans = putPlan(plans, kind, record as never);
    written.push({ kind, id: record.id });
    touched.add(dayKey(record.at));
  };
  if (entrenamiento) {
    const previous = existing("workouts", entrenamiento.id);
    const exercises: Exercise[] | undefined = entrenamiento.ejercicios?.map((item) => ({
      name: item.nombre, sets: item.series ?? null, reps: item.repeticiones ?? null, load: item.pesoKg ?? null, minutes: item.minutos ?? null, kcal: item.kcal ?? null,
    })) ?? previous?.exercises;
    if (!exercises) throw new PulsoError("Faltan los ejercicios del entrenamiento.");
    put("workouts", {
      id: previous?.id ?? newRecordId(), at: previous && !fecha ? previous.at : at, name: entrenamiento.nombre ?? previous?.name ?? "", exercises,
      kcal: entrenamiento.kcalTotal === undefined ? previous?.kcal ?? null : entrenamiento.kcalTotal, note: entrenamiento.nota ?? previous?.note ?? "", updatedAt: stamp(previous),
    });
  }
  if (caminata) {
    const id = dayKey(at);
    // Also looks at a deleted one: the new walk must be newer than its tombstone.
    const previous = plans?.walks?.find((item) => item.id === id);
    put("walks", { id, at, kcal: caminata.kcal, minutes: caminata.minutos ?? null, steps: caminata.pasos ?? null, updatedAt: stamp(previous) });
  }
  for (const item of consumo ?? []) {
    const previous = existing("meals", item.id);
    if (!previous && !item.nombre && item.kcal === undefined) throw new PulsoError("Di qué se consumió o sus calorías.");
    put("meals", {
      id: previous?.id ?? newRecordId(), at: previous && !fecha ? previous.at : at, name: item.nombre ?? previous?.name ?? "", kcal: item.kcal ?? previous?.kcal ?? null,
      protein: item.proteinaG ?? previous?.protein ?? null, updatedAt: stamp(previous),
    });
  }
  return {
    plans,
    days(saved: Plans | undefined) {
      if (written.some(({ kind, id }) => !livePlans(saved, kind).some((item) => item.id === id))) throw new PulsoError("Pulso no pudo guardar todo: puede que el historial de Fitness esté lleno o que la app publicada sea una versión anterior.");
      return [...touched].sort().map((date) => energyDayPayload(energyDay(saved, date)));
    },
  };
}

const periodIds = ["hoy", "7d", "30d", "90d", "todo"] as const;

function periodOf(id: (typeof periodIds)[number], now: number): Period {
  const midnight = fromLocalTime(dayKey(now));
  const days = { hoy: 1, "7d": 7, "30d": 30, "90d": 90, todo: 0 }[id];
  return { start: days ? midnight - (days - 1) * DAY : -Infinity, end: id === "todo" ? Infinity : midnight + DAY };
}

function findTask(tasks: Task[], id: string) {
  const task = tasks.find((item) => item.id === id);
  if (!task) throw new PulsoError("No existe una tarea con id «" + id + "». Búscala con pulso_buscar_tareas.");
  return task;
}

// ---------- Server ----------

export function createServer(env: Env) {
  const server = new McpServer({ name: "pulso", version: "1.0.0" }, {
    instructions: [
      "Pulso es la app de productividad personal del usuario: registra tareas, su tiempo con cronómetro, horas meta y clientes.",
      "Todas las horas son de Bogotá (UTC−5). Los hábitos (ejercicio, descanso, lectura…) se registran como tareas de categoría «personal».",
      "pulso_analisis_sistemico compara los días con y sin cada hábito, rutina o patrón: son correlaciones del historial del usuario, no causas.",
      "Para sugerir tareas sistémicas para un día usa pulso_sugerir_dia y piensa más allá de lo que el usuario ya hace. Son propuestas: " +
        "preséntalas para que el usuario elija y crea solo las que pida. Para cambiar el orden de las tareas del día usa pulso_ordenar_dia.",
      "La productividad es un sistema: antes de proponer más carga, mira con pulso_bienestar la energía, el sueño y el estrés del usuario.",
      "Si el usuario pide un análisis sistémico de un tema, reúne antes sus datos (pulso_analisis_sistemico, pulso_bienestar, pulso_productividad…), " +
        "piensa en variables, relaciones y ciclos, y guárdalo con pulso_crear_analisis_sistemico para que lo vea en «Mi sistema».",
      "Las estrategias a mediano y largo plazo (pulso_estrategias, pulso_guardar_estrategia) se simulan con los números del usuario: pregúntalos, no los inventes.",
      "Para saber qué le conviene aprender al usuario usa pulso_conocimiento. Si pide investigar un tema, busca fuentes fiables, ábrelas y guarda el resultado con pulso_guardar_conocimiento; no cites fuentes que no hayas leído.",
      "Las comidas, los ejercicios de un entrenamiento y las calorías (quemadas en ejercicio o caminando, y consumidas) se anotan con pulso_registrar_entrenamiento_y_calorias o con pulso_fitness, que también los muestra. No necesitan ninguna medida corporal.",
      "Usa los ids que devuelven las herramientas; no los inventes. Antes de cambiar o terminar una tarea, confirma con el usuario si hay ambigüedad.",
      "Eliminar una tarea no se puede deshacer: confirma siempre con el usuario cuál es antes de usar pulso_eliminar_tarea.",
    ].join("\n"),
  });
  const read = { readOnlyHint: true, openWorldHint: false };
  const write = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

  server.registerTool("pulso_resumen_dia", {
    title: "Resumen del día",
    description: "Las tareas de un día (hoy por defecto): estado, horas meta, tiempo registrado, lo que está en curso y lo vencido.",
    inputSchema: { fecha: z.string().optional().describe("AAAA-MM-DD; hoy si se omite") },
    annotations: read,
  }, tool(async ({ fecha }: { fecha?: string }) => {
    const now = Date.now();
    const { tasks, settings } = await request(env, "GET");
    const date = fecha ? dayKey(parseLocal(fecha, "12:00")) : dayKey(now);
    const plan = parallelPlan(tasks, now, { findings: systemFindings(tasks, now, live(settings?.wellbeing, "checkins")), context: contextOf(settings) });
    const day = tasksForDay(tasks, date, now);
    const open = day.filter((task) => task.finishedAt === null);
    return {
      fecha: date,
      ahora: localTime(now),
      minutosDeFoco: Math.round(focusOnDay(tasks, date, now) / minute),
      terminadas: day.length - open.length,
      abiertas: open.length,
      enCurso: tasks.filter((task) => task.runningSince !== null).map((task) => taskSummary(task, now)),
      vencidas: tasks.filter((task) => task.goal !== null && task.goal < now && task.finishedAt === null).slice(0, 20).map((task) => taskSummary(task, now)),
      tareas: day.map((task) => ({ ...taskSummary(task, now), minutosEseDia: Math.round(timeOnDay(task, date, now) / minute) })),
      mientrasElAgente: plan && {
        agente: taskSummary(plan.agent, now),
        minutosRestantesEstimados: plan.remaining,
        hazlaEnParalelo: plan.best && { ...taskSummary(plan.best.task, now), motivos: plan.best.reasons },
        aplicaPensamientoSistemico: plan.systemic && { ...taskSummary(plan.systemic.task, now), porQue: plan.systemic.systemic },
        otrasOpciones: plan.alternatives.map((item) => ({ ...taskSummary(item.task, now), motivos: item.reasons })),
        sugerenciaSistemica: plan.improveAgent && "Ninguna tarea abierta mejora el sistema: propón crear una tarea para mejorar la instrucción del agente.",
      },
    };
  }));

  server.registerTool("pulso_buscar_tareas", {
    title: "Buscar tareas",
    description: "Lista tareas con filtros (estado, cliente, texto, fechas). Devuelve ids para usar en las demás herramientas.",
    inputSchema: {
      estado: z.enum(["abiertas", "pendiente", "en_curso", "en_pausa", "terminada", "cuello_de_botella", "en_reproceso", "todas"]).optional().describe("abiertas por defecto"),
      cliente: z.string().optional(),
      proyecto: z.string().optional(),
      texto: z.string().optional().describe("Busca en título y descripción"),
      desde: z.string().optional().describe("AAAA-MM-DD: con actividad, meta o cierre desde ese día"),
      hasta: z.string().optional().describe("AAAA-MM-DD, incluido"),
      limite: z.number().int().min(1).max(200).optional().describe("50 por defecto"),
    },
    annotations: read,
  }, tool(async (args: { estado?: string; cliente?: string; proyecto?: string; texto?: string; desde?: string; hasta?: string; limite?: number }) => {
    const now = Date.now();
    let tasks = await load(env);
    const statusIds: Record<string, ShownStatus> = { pendiente: "pending", en_curso: "running", en_pausa: "paused", terminada: "done", cuello_de_botella: "bottleneck" };
    const estado = args.estado ?? "abiertas";
    if (estado === "abiertas") tasks = tasks.filter((task) => task.finishedAt === null);
    else if (estado === "en_reproceso") tasks = tasks.filter(isRework);
    else if (estado !== "todas") tasks = tasks.filter((task) => (estado === "cuello_de_botella" ? shownStatus(task) : statusOf(task)) === statusIds[estado]);
    if (args.cliente) {
      const wanted = args.cliente.trim().toLocaleLowerCase("es");
      tasks = tasks.filter((task) => clientOf(task)?.toLocaleLowerCase("es").includes(wanted));
    }
    if (args.proyecto) {
      const wanted = args.proyecto.trim().toLocaleLowerCase("es");
      tasks = tasks.filter((task) => projectOf(task)?.toLocaleLowerCase("es").includes(wanted));
    }
    if (args.texto) {
      const words = args.texto.toLocaleLowerCase("es").split(/\s+/).filter(Boolean);
      tasks = tasks.filter((task) => words.every((word) => (task.title + " " + task.description).toLocaleLowerCase("es").includes(word)));
    }
    if (args.desde || args.hasta) {
      const period = {
        start: args.desde ? parseLocal(args.desde, "00:00") : -Infinity,
        end: args.hasta ? parseLocal(args.hasta, "00:00") + DAY : Infinity,
      };
      tasks = tasksInPeriod(tasks, period, now);
    }
    const limit = args.limite ?? 50;
    return { total: tasks.length, mostradas: Math.min(limit, tasks.length), tareas: tasks.slice(0, limit).map((task) => taskSummary(task, now)) };
  }));

  server.registerTool("pulso_ver_tarea", {
    title: "Ver tarea",
    description: "El detalle de una tarea: descripción, pasos, sesiones de tiempo e historial de estados.",
    inputSchema: { id: z.string() },
    annotations: read,
  }, tool(async ({ id }: { id: string }) => {
    const tasks = await load(env);
    return taskDetail(findTask(tasks, id), tasks, Date.now());
  }));

  server.registerTool("pulso_analisis_sistemico", {
    title: "Análisis sistémico de hábitos",
    description: "Los hábitos (ejercicio, descanso…), rutinas y patrones del día de los últimos 90 días: con qué frecuencia y a qué hora ocurren, " +
      "cómo cambia la productividad los días con y sin cada uno (ese día, al día siguiente, en las 3 h siguientes, tareas terminadas, metas a tiempo) " +
      "y las acciones sistémicas que propone Pulso. Son correlaciones, no causas.",
    inputSchema: {},
    annotations: read,
  }, tool(async () => {
    const now = Date.now();
    const { tasks, settings } = await request(env, "GET");
    const findings = systemFindings(tasks, now, live(settings?.wellbeing, "checkins"));
    return {
      contextoDelUsuario: contextOf(settings) || null,
      ventanaDias: findings.windowDays,
      diasDeTrabajo: findings.workDays,
      habitosRegistrados: findings.habitsFound,
      conocimiento: knowledgeOf(tasks, settings, now),
      acciones: findings.actions.map(({ title, detail, tone, taskId }) => ({
        titulo: title, detalle: detail, tono: { positive: "positivo", warning: "alerta", neutral: "neutral" }[tone], tareaId: taskId,
      })),
      factores: findings.factors.map((factor) => ({
        nombre: factor.label,
        tipo: factorKindLabels[factor.kind],
        confianza: factor.confidence,
        frecuencia: factor.frequency && {
          diasRegistrados: factor.frequency.days,
          vecesPorSemanaUltimas4: Math.round(factor.frequency.recentPerWeek * 10) / 10,
          vecesPorSemanaEnLaVentana: Math.round(factor.frequency.perWeek * 10) / 10,
          tendencia: factor.frequency.trend === null ? null : Math.round(factor.frequency.trend * 100) + " %",
          ultimaVezHaceDias: factor.frequency.lastDaysAgo,
          horaHabitual: factor.frequency.usualStart === null ? null : clockTime(fromLocalTime("2026-01-01") + factor.frequency.usualStart * minute),
          diasHabituales: factor.frequency.usualDays,
          minutosPorVez: round(factor.frequency.minutes),
        },
        efectos: Object.fromEntries((Object.keys(factor.effects) as EffectId[]).map((id) => {
          const comparison = factor.effects[id]!;
          const show = (value: number) => comparison.unit === "rate" ? Math.round(value * 100) + " %"
            : comparison.unit === "minutes" ? Math.round(value) + " min" : Math.round(value * 10) / 10 + (comparison.unit === "score" ? " de 5" : " tareas");
          return [effectLabels[id], {
            [factor.withLabel]: show(comparison.with), [factor.withoutLabel]: show(comparison.without),
            cambio: changeLabel(comparison), dias: comparison.daysWith + " con / " + comparison.daysWithout + " sin", claro: isClear(comparison),
          }];
        })),
        porHorario: factor.timing && {
          trabajoSiEsPorLaManana: Math.round(factor.timing.morning) + " min (" + factor.timing.daysMorning + " días)",
          trabajoSiEsMasTarde: Math.round(factor.timing.later) + " min (" + factor.timing.daysLater + " días)",
        },
      })),
    };
  }));

  server.registerTool("pulso_sugerir_dia", {
    title: "Tareas sistémicas para un día",
    description: "Tareas sistémicas sugeridas para un día (hoy por defecto, o uno futuro), con hora, duración, por qué y cómo comprobarlo. " +
      "«loQueYaFunciona»: hábitos, rutinas y patrones que el historial asocia con más productividad, puestos a su mejor hora. " +
      "«masAllaDeTuRutina»: cambios al sistema que el usuario aún no hace (revisar entregas de agentes, plantillas para lo que se desvía, " +
      "delegar a agentes, clientes desatendidos, revisión semanal, qué estudiar). «ordenSugerido»: en qué orden hacer las tareas abiertas del día y por qué " +
      "(agentes primero, lo urgente y profundo en las mejores horas, revisiones cuando termina el agente, tareas cortas agrupadas). " +
      "Si el usuario eligió su propio orden para el día, «ordenSugerido» lo sigue y «ordenPropio» es true. " +
      "Incluye el contexto del usuario para proponer además ideas nuevas. Todo son propuestas: no crea ninguna tarea.",
    inputSchema: { fecha: z.string().optional().describe("AAAA-MM-DD; hoy si se omite") },
    annotations: read,
  }, tool(async ({ fecha }: { fecha?: string }) => {
    const now = Date.now();
    const { tasks, settings } = await request(env, "GET");
    const date = fecha ? dayKey(parseLocal(fecha, "12:00")) : dayKey(now);
    if (date < dayKey(now)) throw new PulsoError("Las sugerencias son para hoy o un día futuro.");
    const context = contextOf(settings);
    const findings = systemFindings(tasks, now, live(settings?.wellbeing, "checkins"));
    const outcomes = livePlans(settings?.plans, "outcomes");
    const suggestions = dayPlan(tasks, date, now, { findings, context, targets: settings?.clientTargets ?? {}, topics: livePlans(settings?.plans, "topics"), outcomes });
    const order = dayOrder(tasks, date, now, { findings, context, manual: settings?.dayOrders?.[date]?.ids });
    const show = (item: (typeof suggestions)[number]) => ({
      titulo: item.title,
      hora: item.start === null ? null : clockTime(item.start),
      minutos: item.minutes,
      cliente: item.draft?.client ?? null,
      categoria: item.draft ? item.draft.category : null,
      porQue: item.why,
      comoComprobarlo: item.check,
      tareaExistenteId: item.taskId,
      pasos: item.draft?.steps ?? [],
    });
    return {
      fecha: date,
      contextoDelUsuario: context || null,
      tareasYaPlaneadas: tasksForDay(tasks, date, now).filter((task) => task.finishedAt === null).map((task) => taskSummary(task, now)),
      ...orderSummary(order),
      loQueYaFunciona: suggestions.filter((item) => item.group === "works").map(show),
      masAllaDeTuRutina: suggestions.filter((item) => item.group === "beyond").map(show),
      respuestaASugerencias: learnedPayload(learnFrom(outcomes, tasks, date)),
      paraElAgente: "respuestaASugerencias dice qué propuestas suele hacer el usuario y cuáles rechaza: tenlo en cuenta. Además de estas, propone 2 a 4 tareas sistémicas nuevas que no estén en el historial ni en esta lista: que eliminen la causa de un trabajo " +
        "repetido, conviertan trabajo manual en sistema o agente, cierren un ciclo de retroalimentación o inviertan en los objetivos del contexto. " +
        "Preséntalas todas como propuestas y no crees ninguna sin que el usuario la elija. Si elige una, usa pulso_crear_tarea con su hora como " +
        "inicioPrevisto; si tiene tareaExistenteId, no la dupliques.",
    };
  }));

  server.registerTool("pulso_ordenar_dia", {
    title: "Ordenar las tareas de un día",
    description: "Guarda el orden en que el usuario quiere hacer las tareas abiertas de un día (hoy por defecto, o uno futuro), como al arrastrarlas en la app. " +
      "Las tareas con hora fija se quedan en su hora; las que no nombres conservan su lugar sugerido. Sin «tareaIds» vuelve al orden sugerido. " +
      "Devuelve el orden con las horas recalculadas.",
    inputSchema: {
      fecha: z.string().optional().describe("AAAA-MM-DD; hoy si se omite"),
      tareaIds: z.array(z.string()).min(1).max(DAY_ORDER_TASKS).optional().describe("Ids de las tareas del día, en el orden elegido"),
    },
    annotations: write,
  }, tool(async ({ fecha, tareaIds }: { fecha?: string; tareaIds?: string[] }) => {
    const now = Date.now();
    const current = await request(env, "GET");
    const date = fecha ? dayKey(parseLocal(fecha, "12:00")) : dayKey(now);
    if (date < dayKey(now)) throw new PulsoError("Solo se puede ordenar hoy o un día futuro.");
    const open = new Set(tasksForDay(current.tasks, date, now).filter((task) => task.finishedAt === null).map((task) => task.id));
    const unknown = (tareaIds ?? []).filter((id) => !open.has(id));
    if (unknown.length) throw new PulsoError("Estas tareas no están abiertas en " + date + ": " + unknown.join(", ") + ". Usa los ids de pulso_sugerir_dia.");
    const settings: WorkspaceSettings = {
      clientTargets: {}, changedAt: 0, ...current.settings,
      dayOrders: { ...current.settings?.dayOrders, [date]: { ids: [...new Set(tareaIds ?? [])], changedAt: now } },
    };
    const saved = await request(env, "PATCH", { changes: [], settings });
    const findings = systemFindings(saved.tasks, now, live(saved.settings?.wellbeing, "checkins"));
    const order = dayOrder(saved.tasks, date, now, { findings, context: contextOf(saved.settings), manual: saved.settings?.dayOrders?.[date]?.ids });
    return { guardado: true, fecha: date, ...orderSummary(order) };
  }));

  server.registerTool("pulso_contexto", {
    title: "Contexto para el análisis",
    description: "Lee o reemplaza el contexto que el usuario da al motor de análisis de Pulso: objetivos, clientes prioritarios, restricciones. " +
      "Lo usan los análisis con IA y las recomendaciones mientras trabaja un agente. Sin «texto» solo lo lee; con «texto» lo reemplaza entero.",
    inputSchema: { texto: z.string().max(CONTEXT_LIMIT).optional().describe("El contexto completo nuevo; \"\" lo borra") },
    annotations: write,
  }, tool(async ({ texto }: { texto?: string }) => {
    const current = await request(env, "GET");
    if (texto === undefined) return { contexto: contextOf(current.settings) || null };
    const settings: WorkspaceSettings = {
      clientTargets: {}, changedAt: 0, ...current.settings,
      context: { text: texto.trim(), changedAt: Date.now() },
    };
    const saved = await request(env, "PATCH", { changes: [], settings });
    return { guardado: true, contexto: contextOf(saved.settings) || null };
  }));

  const level = z.number().min(1).max(5).optional();
  server.registerTool("pulso_bienestar", {
    title: "Bienestar y sistema personal",
    description: "Cómo está el usuario (ánimo, energía, estrés, cuerpo, sueño), su índice sistémico de hoy por dimensiones, lo que Pulso sabe de él y sus puntos. " +
      "Sin datos solo lo lee; con alguno registra cómo está ahora. Registra únicamente lo que el usuario haya dicho. No es un diagnóstico.",
    inputSchema: {
      animo: level.describe("1 muy mal, 5 muy bien"), energia: level.describe("1 sin energía, 5 muy alta"), estres: level.describe("1 nada, 5 muy alto"),
      cuerpo: level.describe("1 muy mal, 5 muy bien"), horasDeSueno: z.number().min(0).max(24).optional().describe("Horas dormidas anoche"),
      nota: z.string().max(wellbeingLimits.note).optional(),
    },
    annotations: write,
  }, tool(async (args: { animo?: number; energia?: number; estres?: number; cuerpo?: number; horasDeSueno?: number; nota?: string }) => {
    const now = Date.now();
    let current = await request(env, "GET");
    const registered = Object.values(args).some((value) => value !== undefined && value !== "");
    if (registered) {
      const fields: CheckinFields = {
        mood: args.animo ?? null, energy: args.energia ?? null, stress: args.estres ?? null, body: args.cuerpo ?? null,
        sleep: args.horasDeSueno ?? null, note: args.nota ?? "",
      };
      const settings: WorkspaceSettings = {
        clientTargets: {}, changedAt: 0, ...current.settings,
        wellbeing: putRecord(current.settings?.wellbeing, "checkins", newCheckin("chat", fields, now)),
      };
      current = await request(env, "PATCH", { changes: [], settings });
    }
    const wellbeing = current.settings?.wellbeing;
    const checkins = live(wellbeing, "checkins");
    const balance = pointsBalance(current.tasks, wellbeing, wellbeingPoints(current.tasks, checkins, now));
    return {
      ...(registered ? { guardado: true } : {}),
      ...wellbeingPayload(current.tasks, wellbeing, now, systemFindings(current.tasks, now, checkins)),
      ...historyPayload(current.tasks, checkins, live(wellbeing, "memories"), now),
      expresionesRecientes: checkins.filter(({ emotion }) => emotion).slice(-10).map(({ at, emotion, confirmed }) => ({ cuando: localTime(at), expresion: emotionText(emotion!), confirmada: confirmed })),
      puntos: { disponibles: balance.available, porTareas: balance.fromTasks, porBienestar: balance.fromWellbeing, canjeados: balance.spent },
    };
  }));

  // ---------- Systemic analyses ----------

  const { title: titleLimit, question: questionLimit, summary: summaryLimit, detail: detailLimit, variables: variableLimit, relations: relationLimit, levers: leverLimit, points: pointLimit } = plansLimits;
  server.registerTool("pulso_crear_analisis_sistemico", {
    title: "Crear análisis sistémico",
    description: "Guarda en Pulso un análisis sistémico escrito por ti sobre cualquier tema del usuario; lo verá en «Mi sistema» con su diagrama. " +
      "Antes reúne datos reales con las demás herramientas y basa en ellos cada estado y relación; lo que no esté en los datos va en «supuestos». " +
      "Pulso calcula los ciclos de refuerzo y equilibrio y los puntos de palanca a partir de «relaciones»: incluye las que cierran ciclos. Con «id» reemplaza un análisis existente.",
    inputSchema: {
      id: z.string().optional().describe("Solo para reemplazar uno guardado"),
      titulo: z.string().trim().min(1).max(titleLimit),
      pregunta: z.string().trim().max(questionLimit).optional().describe("Qué quiere entender el usuario"),
      resumen: z.string().trim().min(1).max(summaryLimit).describe("Qué está pasando y por qué, en lenguaje claro"),
      variables: z.array(z.object({ nombre: z.string().trim().min(1).max(60), estado: z.string().trim().max(120).optional().describe("Cómo está ahora, con el dato") })).min(2).max(variableLimit),
      relaciones: z.array(z.object({
        de: z.string().trim(), a: z.string().trim(), efecto: z.enum(["aumenta", "reduce"]).describe("Qué le pasa a «a» cuando «de» sube"),
        conDemora: z.boolean().optional(), porQue: z.string().trim().max(240).optional(),
      })).min(1).max(relationLimit).describe("«de» y «a» son nombres de variables, escritos igual"),
      palancas: z.array(z.object({ titulo: z.string().trim().min(1).max(100).describe("Una acción concreta"), porQue: z.string().trim().max(detailLimit).optional(), comoComprobarlo: z.string().trim().max(300).optional() })).max(leverLimit).optional(),
      riesgos: z.array(z.string().trim().min(1).max(detailLimit)).max(pointLimit).optional().describe("Efectos secundarios y qué puede salir mal"),
      supuestos: z.array(z.string().trim().min(1).max(detailLimit)).max(pointLimit).optional(),
    },
    annotations: write,
  }, tool(async (args: {
    id?: string; titulo: string; pregunta?: string; resumen: string; variables: { nombre: string; estado?: string }[];
    relaciones: { de: string; a: string; efecto: "aumenta" | "reduce"; conDemora?: boolean; porQue?: string }[];
    palancas?: { titulo: string; porQue?: string; comoComprobarlo?: string }[]; riesgos?: string[]; supuestos?: string[];
  }) => {
    const key = (value: string) => value.trim().toLocaleLowerCase("es");
    const names = new Map(args.variables.map(({ nombre }) => [key(nombre), nombre.trim()]));
    if (names.size < args.variables.length) throw new PulsoError("Hay variables repetidas.");
    const unknown = [...new Set(args.relaciones.flatMap(({ de, a }) => [de, a]).filter((name) => !names.has(key(name))))];
    if (unknown.length) throw new PulsoError("Estas relaciones nombran variables que no están en la lista: " + unknown.join(", ") + ".");
    if (args.relaciones.some(({ de, a }) => key(de) === key(a))) throw new PulsoError("Una variable no puede relacionarse consigo misma: añade la variable intermedia.");
    const now = Date.now();
    const { settings } = await request(env, "GET");
    const previous = args.id ? livePlans(settings?.plans, "analyses").find(({ id }) => id === args.id) : undefined;
    if (args.id && !previous) throw new PulsoError("No existe un análisis con id «" + args.id + "».");
    const analysis: SavedAnalysis = {
      id: previous?.id ?? newRecordId(), at: now, title: args.titulo, question: args.pregunta ?? "", summary: args.resumen,
      variables: args.variables.map(({ nombre, estado }) => ({ name: nombre, state: estado ?? "" })),
      relations: args.relaciones.map(({ de, a, efecto, conDemora, porQue }) => ({ from: names.get(key(de))!, to: names.get(key(a))!, sign: efecto === "aumenta" ? 1 : -1, delayed: conDemora ?? false, why: porQue ?? "" })),
      levers: (args.palancas ?? []).map(({ titulo, porQue, comoComprobarlo }) => ({ title: titulo, why: porQue ?? "", check: comoComprobarlo ?? "" })),
      risks: args.riesgos ?? [], assumptions: args.supuestos ?? [], updatedAt: Math.max(now, (previous?.updatedAt ?? 0) + 1),
    };
    checked("analyses", analysis, "Pulso rechazó el análisis: revisa las longitudes.");
    const saved = await savePlans(env, settings, putPlan(settings?.plans, "analyses", analysis));
    const stored = livePlans(saved.settings?.plans, "analyses").find(({ id }) => id === analysis.id);
    if (!stored) throw new PulsoError("Pulso no pudo guardar el análisis. Inténtalo de nuevo.");
    return { guardado: true, ...analysisPayload(stored) };
  }));

  server.registerTool("pulso_analisis_guardados", {
    title: "Análisis sistémicos guardados",
    description: "Lista los análisis sistémicos guardados en Pulso; con «id» devuelve uno completo, con sus ciclos y puntos de palanca.",
    inputSchema: { id: z.string().optional() },
    annotations: read,
  }, tool(async ({ id }: { id?: string }) => {
    const analyses = livePlans((await request(env, "GET")).settings?.plans, "analyses").reverse();
    if (!id) return { total: analyses.length, analisis: analyses.map(({ id: key, at, title, question }) => ({ id: key, fecha: dayKey(at), titulo: title, pregunta: question })) };
    const found = analyses.find((item) => item.id === id);
    if (!found) throw new PulsoError("No existe un análisis con id «" + id + "».");
    return analysisPayload(found);
  }));

  // ---------- Strategy ----------

  server.registerTool("pulso_estrategias", {
    title: "Estrategias a mediano y largo plazo",
    description: "Las estrategias del usuario analizadas con teoría de juegos (peor caso, arrepentimiento, equilibrios), procesos estocásticos, simulación de Montecarlo " +
      "(probabilidad de llegar a la meta por opción) y teoría del caos (cómo reacciona su carga de trabajo). Los resultados dependen de los números que dio el usuario: no son predicciones.",
    inputSchema: { id: z.string().optional().describe("Solo esta estrategia") },
    annotations: read,
  }, tool(async ({ id }: { id?: string }) => {
    const now = Date.now();
    const { tasks, settings } = await request(env, "GET");
    const all = livePlans(settings?.plans, "strategies");
    const strategies = id ? all.filter((item) => item.id === id) : all;
    if (id && !strategies.length) throw new PulsoError("No existe una estrategia con id «" + id + "».");
    const load = loadDynamics(tasks, now);
    const study = suggestionsOf(tasks, settings, now);
    return {
      cargaSemanal: { semanasMedidas: load.weeks.length, reaccion: load.reaction === null ? null : Math.round(load.reaction * 100) / 100, horasHabituales: load.usual === null ? null : Math.round(load.usual) },
      estrategias: strategies.map((item) => {
        const { related, items } = topicsForStrategy([item.name, item.metric, item.note, ...item.options.map(({ name }) => name)].join(" "), study);
        return { ...strategyPayload(item, livePlans(settings?.plans, "progress"), load, now), queAprender: { relacionadoConLaEstrategia: related, temas: items.map(suggestionPayload) } };
      }),
    };
  }));

  const amount = z.number().finite();
  server.registerTool("pulso_guardar_estrategia", {
    title: "Guardar estrategia o avance",
    description: "Crea una estrategia, cambia una existente (con «id») o registra su avance (con «id» y «avance»). Devuelve su análisis. " +
      "Los números son del usuario: pregúntalos si faltan y dile cuáles supusiste. Para crear hacen falta nombre, inicio, meta, fechaLimite, opciones y escenarios.",
    inputSchema: {
      id: z.string().optional(),
      nombre: z.string().trim().min(1).max(plansLimits.name).optional(),
      metrica: z.string().trim().max(plansLimits.metric).optional().describe("Qué se mide y su unidad, p. ej. «millones al mes»"),
      inicio: amount.optional().describe("Valor actual"), meta: amount.optional().describe("Valor al que quiere llegar; puede ser menor"),
      fechaLimite: z.string().optional().describe("AAAA-MM-DD. Hasta 12 meses es mediano plazo; más, largo plazo (se simulan 60 meses como máximo)"),
      escenarios: z.array(z.object({ nombre: z.string().trim().min(1).max(plansLimits.choice), peso: z.number().min(0).max(100).describe("Qué tan probable es frente a los demás") })).min(1).max(plansLimits.choices).optional(),
      opciones: z.array(z.object({
        nombre: z.string().trim().min(1).max(plansLimits.choice), efectos: z.array(amount).describe("Cambio de la métrica por mes en cada escenario, en su orden"),
        gananciaDelRival: z.array(amount).optional().describe("Lo que gana el otro jugador en cada escenario, si los escenarios son decisiones suyas"),
      })).min(1).max(plansLimits.choices).optional(),
      persistencia: z.number().min(0).max(0.99).optional().describe("Probabilidad de que un escenario siga el mes siguiente; 0.6 por defecto"),
      variacionMensual: z.number().min(0).nullable().optional().describe("Cuánto cambia la métrica por azar en un mes; null para medirla del avance"),
      golpesPorAno: z.number().min(0).max(24).optional(), costoDeCadaGolpe: z.number().min(0).optional(),
      reaccion: z.number().min(0).max(3.5).nullable().optional().describe("Cuánto cambia el plan ante una desviación (1 poco, 2 mucho, 3 demasiado); null para medirla de su trabajo"),
      nota: z.string().trim().max(plansLimits.note).optional(),
      avance: amount.optional().describe("Valor de la métrica hoy"),
    },
    annotations: write,
  }, tool(async (args: {
    id?: string; nombre?: string; metrica?: string; inicio?: number; meta?: number; fechaLimite?: string; escenarios?: { nombre: string; peso: number }[];
    opciones?: { nombre: string; efectos: number[]; gananciaDelRival?: number[] }[]; persistencia?: number; variacionMensual?: number | null;
    golpesPorAno?: number; costoDeCadaGolpe?: number; reaccion?: number | null; nota?: string; avance?: number;
  }) => {
    const now = Date.now();
    const { settings } = await request(env, "GET");
    const previous = args.id ? livePlans(settings?.plans, "strategies").find(({ id }) => id === args.id) : undefined;
    if (args.id && !previous) throw new PulsoError("No existe una estrategia con id «" + args.id + "».");
    const missing = previous ? [] : (["nombre", "inicio", "meta", "fechaLimite", "opciones", "escenarios"] as const).filter((key) => args[key] === undefined);
    if (missing.length) throw new PulsoError("Para crear la estrategia faltan: " + missing.join(", ") + ".");
    const scenarios = args.escenarios?.map(({ nombre, peso }) => ({ name: nombre, weight: peso })) ?? previous!.scenarios;
    if ((args.opciones ?? []).some(({ efectos, gananciaDelRival }) => efectos.length !== scenarios.length || (gananciaDelRival && gananciaDelRival.length !== scenarios.length)) ||
        (!args.opciones && scenarios.length !== previous!.scenarios.length)) {
      throw new PulsoError("Cada opción necesita un efecto por escenario (" + scenarios.length + "), en el mismo orden.");
    }
    const strategy: Strategy = {
      id: previous?.id ?? newRecordId(), name: args.nombre ?? previous!.name, metric: args.metrica ?? previous?.metric ?? "", start: args.inicio ?? previous!.start, target: args.meta ?? previous!.target,
      startedAt: previous?.startedAt ?? now, deadline: args.fechaLimite ? parseLocal(args.fechaLimite, "23:59") : previous!.deadline,
      options: args.opciones?.map(({ nombre }) => ({ name: nombre })) ?? previous!.options, scenarios, effects: args.opciones?.map(({ efectos }) => efectos) ?? previous!.effects,
      rival: args.opciones ? args.opciones.every(({ gananciaDelRival }) => gananciaDelRival) ? args.opciones.map(({ gananciaDelRival }) => gananciaDelRival!) : null : previous!.rival,
      persistence: args.persistencia ?? previous?.persistence ?? 0.6, volatility: args.variacionMensual === undefined ? previous?.volatility ?? null : args.variacionMensual,
      shockRate: args.golpesPorAno ?? previous?.shockRate ?? 0, shockSize: args.costoDeCadaGolpe ?? previous?.shockSize ?? 0,
      reaction: args.reaccion === undefined ? previous?.reaction ?? null : args.reaccion, note: args.nota ?? previous?.note ?? "", updatedAt: Math.max(now, (previous?.updatedAt ?? 0) + 1),
    };
    checked("strategies", strategy, "Pulso rechazó la estrategia: la meta debe ser distinta del inicio y la fecha límite, futura.");
    const { avance, id: _id, ...changes } = args;
    let plans = settings?.plans;
    if (!previous || Object.values(changes).some((value) => value !== undefined)) plans = putPlan(plans, "strategies", strategy);
    if (avance !== undefined) plans = putPlan(plans, "progress", { id: newRecordId(), strategyId: strategy.id, at: now, value: avance, updatedAt: now });
    const saved = await savePlans(env, settings, plans);
    const stored = livePlans(saved.settings?.plans, "strategies").find(({ id }) => id === strategy.id);
    if (!stored) throw new PulsoError("Pulso no pudo guardar la estrategia: puede que hayas llegado al límite de " + plansLimits.strategies + ".");
    return { guardado: true, ...strategyPayload(stored, livePlans(saved.settings?.plans, "progress"), loadDynamics(saved.tasks, now), now) };
  }));

  // ---------- Knowledge ----------

  server.registerTool("pulso_conocimiento", {
    title: "Qué estudiar y qué sabe el usuario",
    description: "Qué le conviene aprender al usuario según su contexto y sus tareas de 60 días (conceptos, por qué, práctica y fuentes), los temas que guardó con su avance y lo que aprendió. " +
      "Las sugerencias vienen de un catálogo general: no miden lo que sabe. Solo lee.",
    inputSchema: { cliente: z.string().trim().min(1).optional().describe("Solo sugerencias y temas de este cliente") },
    annotations: read,
  }, tool(async ({ cliente }: { cliente?: string }) => {
    const now = Date.now();
    const { tasks, settings } = await request(env, "GET");
    const mine = (topic: StudyTopic) => !cliente || topic.client?.toLocaleLowerCase("es") === cliente.toLocaleLowerCase("es");
    return {
      contextoDelUsuario: contextOf(settings) || null, resumen: knowledgeOf(tasks, settings, now),
      sugerencias: suggestionsOf(tasks, settings, now, cliente).slice(0, 12).map(suggestionPayload),
      temasGuardados: livePlans(settings?.plans, "topics").filter(mine).map((topic) => topicPayload(topic, tasks, now)),
      paraElAgente: "Puedes proponer temas más específicos a partir de las tareas del usuario. Preséntalos para que elija y guarda los elegidos con pulso_guardar_conocimiento. Si quiere la tarea, créala con pulso_crear_tarea " +
        "usando los títulos exactos «Estudiar: <tema>» (categoría personal) o «Aplicar: <título de la práctica>»: así Pulso mide el tiempo y el avance.",
    };
  }));

  server.registerTool("pulso_guardar_conocimiento", {
    title: "Guardar tema de estudio o investigación",
    description: "Guarda en «Conocimiento» un tema para aprender, el resultado de una investigación con sus fuentes, o su avance (estado, lo aprendido). Con «id» cambia uno guardado o acepta una sugerencia de pulso_conocimiento; " +
      "lo que no envíes se conserva. En «fuentes» pon solo páginas que hayas abierto. En «aprendido» pon solo lo que haya dicho el usuario. No crea tareas.",
    inputSchema: {
      id: z.string().optional(), titulo: z.string().trim().min(1).max(plansLimits.topic).optional().describe("Obligatorio si el tema es nuevo"),
      area: z.enum(Object.keys(areaLabels) as [KnowledgeArea, ...KnowledgeArea[]]).optional().describe("dev = programación y vibe coding, mobile = apps móviles, seo = SEO, IA y PR digital, system = forma de trabajar, other = otros"),
      cliente: z.string().trim().max(60).nullable().optional(), estado: z.enum(["por_estudiar", "estudiando", "aplicado", "dominado"]).optional(),
      queEs: z.string().trim().max(plansLimits.detail).optional(), porQue: z.string().trim().max(1000).optional().describe("Qué tareas o bloqueos del usuario lo piden"),
      conceptos: z.array(z.string().trim().min(1).max(plansLimits.concept)).max(plansLimits.concepts).optional(),
      practica: z.object({ titulo: z.string().trim().min(1).max(plansLimits.practice), minutos: z.number().int().min(5).max(240), pasos: z.array(z.string().trim().min(1).max(plansLimits.step)).max(plansLimits.steps) }).optional().describe("Ejercicio sobre su propio trabajo"),
      minutosDeEstudio: z.number().int().min(5).max(240).optional(), comoComprobarlo: z.string().trim().max(300).optional(),
      hallazgos: z.string().trim().max(plansLimits.findings).optional().describe("Resumen de la investigación, con lo que es incierto"),
      fuentes: z.array(z.object({ titulo: z.string().trim().min(1).max(plansLimits.sourceTitle), url: z.string().trim().max(plansLimits.url).regex(/^https:\/\/[^\s<>"]+$/) })).max(plansLimits.sources).optional(),
      aprendido: z.string().trim().max(plansLimits.learned).optional(),
    },
    annotations: write,
  }, tool(async (args: {
    id?: string; titulo?: string; area?: KnowledgeArea; cliente?: string | null; estado?: "por_estudiar" | "estudiando" | "aplicado" | "dominado"; queEs?: string; porQue?: string; conceptos?: string[];
    practica?: { titulo: string; minutos: number; pasos: string[] }; minutosDeEstudio?: number; comoComprobarlo?: string; hallazgos?: string; fuentes?: { titulo: string; url: string }[]; aprendido?: string;
  }) => {
    const now = Date.now();
    const { tasks, settings } = await request(env, "GET");
    const saved = livePlans(settings?.plans, "topics");
    const previous = args.id ? saved.find(({ id }) => id === args.id) ?? suggestionsOf(tasks, settings, now, args.cliente || undefined).find(({ topic }) => topic.id === args.id)?.topic ?? catalogTopic(args.id, now) : undefined;
    if (args.id && !previous) throw new PulsoError("No existe un tema con id «" + args.id + "». Míralo con pulso_conocimiento.");
    if (!previous && !args.titulo) throw new PulsoError("Falta el título del tema.");
    const twin = !previous && saved.find(({ title }) => title.toLocaleLowerCase("es") === args.titulo!.toLocaleLowerCase("es"));
    if (twin) throw new PulsoError("Ya existe ese tema. Para cambiarlo usa su id: «" + twin.id + "».");
    const statusOfTopic: Record<NonNullable<typeof args.estado>, TopicStatus> = { por_estudiar: "queue", estudiando: "learning", aplicado: "applied", dominado: "known" };
    // A deleted topic that comes back must be newer than its tombstone.
    const last = settings?.plans?.topics?.find(({ id }) => id === previous?.id)?.updatedAt ?? 0;
    const topic: StudyTopic = {
      id: previous?.id ?? newRecordId(), at: previous?.at ?? now, title: args.titulo ?? previous!.title, area: args.area ?? previous?.area ?? "other", client: args.cliente === undefined ? previous?.client ?? null : args.cliente || null,
      status: args.estado ? statusOfTopic[args.estado] : previous?.status ?? "queue", what: args.queEs ?? previous?.what ?? "", why: args.porQue ?? previous?.why ?? "", concepts: args.conceptos ?? previous?.concepts ?? [],
      practice: args.practica ? { title: args.practica.titulo, minutes: args.practica.minutos, steps: args.practica.pasos } : previous?.practice ?? null, minutes: args.minutosDeEstudio ?? previous?.minutes ?? 30,
      check: args.comoComprobarlo ?? previous?.check ?? "", sources: args.fuentes?.map(({ titulo, url }) => ({ title: titulo, url })) ?? previous?.sources ?? [], findings: args.hallazgos ?? previous?.findings ?? "",
      learned: args.aprendido ?? previous?.learned ?? "", source: previous?.source ?? "claude", updatedAt: Math.max(now, last + 1),
    };
    checked("topics", topic, "Pulso rechazó el tema: revisa el título.");
    const result = await savePlans(env, settings, putPlan(settings?.plans, "topics", topic));
    const stored = livePlans(result.settings?.plans, "topics").find(({ id }) => id === topic.id);
    if (!stored) throw new PulsoError("Pulso no pudo guardar el tema: puede que hayas llegado al límite de " + plansLimits.topics + ".");
    return { guardado: true, ...topicPayload(stored, result.tasks, now) };
  }));

  // ---------- Fitness ----------

  const range = (key: MeasureKey) => z.number().min(measureRanges[key][0]).max(measureRanges[key][1]).optional();
  server.registerTool("pulso_fitness", {
    title: "Fitness: medidas, comidas y ejercicios",
    description: "Las medidas del usuario, su tendencia, composición corporal, cuántas calorías gasta en reposo, el balance aproximado de cada día, ejercicio semanal y su relación con su energía y trabajo, y sus entrenamientos y calorías de los últimos 14 días. " +
      "Sin datos solo lo lee. También registra: medidas corporales, su perfil, comidas («consumo»), ejercicios («entrenamiento») y caminatas («caminata»). Nada es obligatorio: las comidas y los ejercicios no necesitan ninguna medida ni calorías. Registra únicamente lo que el usuario haya dicho. No es un diagnóstico.",
    inputSchema: {
      pesoKg: range("weight"), grasaPorcentaje: range("fat"), cinturaCm: range("waist"), caderaCm: range("hip"), cuelloCm: range("neck"), pechoCm: range("chest"), brazoCm: range("arm"), musloCm: range("thigh"), pulsoEnReposo: range("pulse"),
      fecha: localDate.optional().describe("Cuándo se midió, comió o entrenó; ahora si se omite"), nota: z.string().trim().max(plansLimits.note).optional(),
      estaturaCm: z.number().min(90).max(250).optional(), sexo: z.enum(["mujer", "hombre"]).optional().describe("Solo para las fórmulas de grasa corporal y gasto en reposo"),
      fechaDeNacimiento: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("AAAA-MM-DD; para estimar el gasto en reposo"), pesoObjetivoKg: z.number().min(20).max(400).nullable().optional(),
      ...energyShape,
    },
    annotations: write,
  }, tool(async (args: {
    pesoKg?: number; grasaPorcentaje?: number; cinturaCm?: number; caderaCm?: number; cuelloCm?: number; pechoCm?: number; brazoCm?: number; musloCm?: number; pulsoEnReposo?: number;
    fecha?: string; nota?: string; estaturaCm?: number; sexo?: "mujer" | "hombre"; fechaDeNacimiento?: string; pesoObjetivoKg?: number | null;
  } & EnergyArgs) => {
    const now = Date.now();
    let current = await request(env, "GET");
    let plans = current.settings?.plans;
    const values: Partial<Record<MeasureKey, number>> = Object.fromEntries(Object.entries({
      weight: args.pesoKg, fat: args.grasaPorcentaje, waist: args.cinturaCm, hip: args.caderaCm, neck: args.cuelloCm, chest: args.pechoCm, arm: args.brazoCm, thigh: args.musloCm, pulse: args.pulsoEnReposo,
    }).filter(([, value]) => value !== undefined));
    const measured = Object.keys(values).length > 0;
    const energy = Boolean(args.entrenamiento || args.caminata || args.consumo);
    // Claude may hold an older list of parameters, so the error says how to send food and exercise.
    if ((args.fecha || args.nota) && !measured && !energy) throw new PulsoError("No llegó nada que guardar. Para comidas y ejercicios no hace falta ninguna medida corporal: " +
      "vuelve a llamar a pulso_fitness con «consumo», p. ej. {\"consumo\":[{\"nombre\":\"Almuerzo\",\"kcal\":600}]}, o con «entrenamiento», p. ej. " +
      "{\"entrenamiento\":{\"nombre\":\"Pierna\",\"ejercicios\":[{\"nombre\":\"Sentadilla\",\"series\":4,\"repeticiones\":10,\"pesoKg\":60}]}}; las calorías son opcionales. Funciona aunque no veas esos parámetros en tu lista. Para medidas, envía al menos una.");
    if (measured) {
      const at = args.fecha ? parseLocal(args.fecha, "08:00") : now;
      if (at > now) throw new PulsoError("La medición no puede estar en el futuro.");
      plans = putPlan(plans, "measures", newMeasure(values, at, args.nota));
    }
    const before = livePlans(plans, "profile")[0];
    const profiled = args.estaturaCm !== undefined || args.sexo !== undefined || args.pesoObjetivoKg !== undefined || args.fechaDeNacimiento !== undefined;
    if (profiled) {
      const profile: BodyProfile = {
        id: "me", height: args.estaturaCm ?? before?.height ?? null, sex: args.sexo ? ({ mujer: "female", hombre: "male" } as const)[args.sexo] : before?.sex ?? null,
        goalWeight: args.pesoObjetivoKg === undefined ? before?.goalWeight ?? null : args.pesoObjetivoKg, birth: args.fechaDeNacimiento ?? before?.birth ?? null, updatedAt: Math.max(now, (before?.updatedAt ?? 0) + 1),
      };
      plans = putPlan(plans, "profile", profile);
      if (profile.birth && !livePlans(plans, "profile")[0]?.birth) throw new PulsoError("La fecha de nacimiento no es válida. Usa AAAA-MM-DD.");
    }
    // One note for everything: it goes with the measurement, or else with the workout.
    const workout = args.entrenamiento && !measured && args.nota ? { ...args.entrenamiento, nota: args.entrenamiento.nota ?? args.nota } : args.entrenamiento;
    const change = energy ? addEnergy(plans, { ...args, entrenamiento: workout }, now) : null;
    if (change) plans = change.plans;
    if (measured || profiled || change) current = await savePlans(env, current.settings, plans);
    const days = change?.days(current.settings?.plans);
    const profile = livePlans(current.settings?.plans, "profile")[0] ?? null;
    const findings = systemFindings(current.tasks, now, live(current.settings?.wellbeing, "checkins"));
    const data = fitness(livePlans(current.settings?.plans, "measures"), profile, current.tasks, findings, now);
    return { ...(measured || profiled || days ? { guardado: true } : {}), ...(days ? { dias: days } : {}), ...(args.nota && !measured && !workout ? { aviso: "La nota no se guardó: las comidas y caminatas no llevan nota." } : {}), ...fitnessPayload(data, profile),
      entrenamientosYCalorias: recentDays(current.settings?.plans, now, 14).filter(({ empty }) => !empty).map((day) => energyDayPayload(day, dayBalance(day, data.resting?.kcal ?? null, dayKey(now)))) };
  }));

  server.registerTool("pulso_registrar_entrenamiento_y_calorias", {
    title: "Registrar comidas, ejercicios y calorías",
    description: "Añade comidas y ejercicios en Fitness: lo que se comió o bebió en un día («consumo»), los ejercicios de un entrenamiento (gimnasio, correr, pesas…) y las calorías quemadas caminando. " +
      "Envía solo las partes que el usuario haya dicho. Las calorías son opcionales en comidas y ejercicios: guarda ya lo que dijo, sin pedírselas. " +
      "Si quiere, propón después una estimación y, cuando la confirme, añádela con el id del registro. " +
      "El entrenamiento y lo consumido se suman a lo que ya había; para corregirlos usa su id. La caminata es una por día y se reemplaza. " +
      "No cuenta como tiempo de ejercicio: para eso registra además la actividad con pulso_registrar_actividad. Borrar se hace desde la app.",
    inputSchema: {
      fecha: localDate.optional().describe("El día (y la hora, si se sabe); ahora si se omite"),
      ...energyShape,
    },
    annotations: write,
  }, tool(async (args: { fecha?: string } & EnergyArgs) => {
    if (!args.entrenamiento && !args.caminata && !args.consumo) throw new PulsoError("Indica un entrenamiento, una caminata o lo que se consumió.");
    const now = Date.now();
    const { settings } = await request(env, "GET");
    const change = addEnergy(settings?.plans, args, now);
    return { guardado: true, dias: change.days((await savePlans(env, settings, change.plans)).settings?.plans) };
  }));

  server.registerTool("pulso_productividad", {
    title: "Productividad de un periodo",
    description: "Tiempo registrado, mejor día y hora, tiempo real frente al previsto, reparto por cliente y por tipo de acción, acciones repetidas y cumplimiento de metas.",
    inputSchema: { periodo: z.enum(periodIds).optional().describe("7d por defecto") },
    annotations: read,
  }, tool(async ({ periodo }: { periodo?: (typeof periodIds)[number] }) => {
    const now = Date.now();
    const tasks = await load(env);
    const period = periodOf(periodo ?? "7d", now);
    const data = productivity(tasks, now, period);
    const periodTasks = tasksInPeriod(tasks, period, now);
    const withGoal = periodTasks.filter((task) => task.goal !== null && task.goal >= period.start && task.goal < period.end);
    const finished = withGoal.filter((task) => task.finishedAt !== null);
    return {
      periodo: periodo ?? "7d",
      minutosRegistrados: round(data.totalMinutes),
      diasActivos: data.activeDays,
      mejorDia: data.bestWeekday?.label ?? null,
      mejorHora: data.bestHour === null ? null : data.bestHour + ":00–" + (data.bestHour + 1) + ":00",
      minutosPorHora: Object.fromEntries(data.hours.flatMap((value, hour) => value >= 1 ? [[hour + "h", Math.round(value)]] : [])),
      promedioPorDiaDeLaSemana: Object.fromEntries(data.weekdays.map((stat) => [stat.label, Math.round(stat.average)])),
      realFrentePrevisto: data.estimate ? Math.round(data.estimate.ratio * 100) + " % en " + data.estimate.tasks + " tareas" : null,
      minutosPorCliente: Object.fromEntries([...data.minutesByClient].map(([client, value]) => [client, Math.round(value)])),
      minutosSinCliente: Math.round(data.unassignedMinutes),
      reprocesos: reworksPayload(reworkStats(tasks, period, now)),
      cuellosDeBotella: bottlenecksPayload(bottleneckStats(tasks, period)),
      metas: {
        conMetaEnElPeriodo: withGoal.length,
        terminadasATiempo: finished.filter((task) => task.finishedAt! <= task.goal!).length,
        terminadasTarde: finished.filter((task) => task.finishedAt! > task.goal!).length,
        vencidasSinTerminar: withGoal.filter((task) => task.finishedAt === null && task.goal! < now).length,
      },
      porTipoDeAccion: breakdown(periodTasks, period, now, "type").map((stat) => ({
        tipo: stat.label, tareas: stat.tasks, terminadas: stat.finished, minutos: Math.round(stat.minutes),
        porcentajeDelTiempo: Math.round(stat.share * 100), aTiempo: stat.onTime === null ? null : Math.round(stat.onTime * 100) + " %",
      })),
      accionesRepetidas: repeatedActions(periodTasks, period, now).slice(0, 12).map((action) => ({
        accion: action.label, tipo: actionTypeLabels[action.type], veces: action.tasks.length, minutosPorVez: round(action.average),
        minutosEnElPeriodo: Math.round(action.tasks.reduce((sum, task) => sum + minutesIn(task, period, now), 0)),
        agenteSugerido: action.agent.agent, ahorroPorVezMinutos: action.savedPerRun,
      })),
    };
  }));

  server.registerTool("pulso_crear_tarea", {
    title: "Crear tarea",
    description: "Crea una tarea en Pulso. Puede arrancar su cronómetro al crearla.",
    inputSchema: {
      titulo: z.string().trim().min(1).max(100),
      categoria: category,
      cliente: z.string().trim().max(60).optional().describe("Si continúa otra tarea, por defecto el de esa tarea"),
      proyecto: z.string().trim().max(80).optional().describe("Proyecto del cliente del que forma parte"),
      continuaDe: z.string().optional().describe("id de la tarea del mismo cliente a la que da continuidad: hereda sus pasos con el mismo avance"),
      descripcion: z.string().max(1200).optional(),
      horaMeta: localDate.optional().describe("Cuándo debe estar terminada (AAAA-MM-DD HH:MM, Bogotá)"),
      inicioPrevisto: localDate.optional(),
      minutosPrevistos: z.number().int().min(1).max(10080).optional(),
      recurrente: z.boolean().optional(),
      pasos: z.array(z.string().trim().min(1).max(200)).max(50).optional().describe("Si continúa otra tarea, solo los pasos que no estén en ella"),
      porAgenteDeIA: z.boolean().optional().describe("true si la hará un agente de IA en lugar del usuario"),
      iniciar: z.boolean().optional().describe("Arrancar el cronómetro ya"),
    },
    annotations: write,
  }, tool(async (args: {
    titulo: string; categoria: Category; cliente?: string; proyecto?: string; continuaDe?: string; descripcion?: string; horaMeta?: string; inicioPrevisto?: string;
    minutosPrevistos?: number; recurrente?: boolean; pasos?: string[]; porAgenteDeIA?: boolean; iniciar?: boolean;
  }) => {
    const now = Date.now();
    const goal = args.horaMeta ? parseLocal(args.horaMeta, "23:59") : null;
    const plannedStart = args.inicioPrevisto ? parseLocal(args.inicioPrevisto, "00:00") : null;
    if (goal !== null && plannedStart !== null && plannedStart >= goal) throw new PulsoError("El inicio previsto debe ser anterior a la hora meta.");
    const tasks = await load(env);
    const previous = args.continuaDe ? findTask(tasks, args.continuaDe) : undefined;
    const client = args.cliente || (previous ? clientOf(previous) : null);
    const steps = (args.pasos ?? []).map(newSubtask);
    const task = newTask({
      title: args.titulo, category: args.categoria, client, ...linkFields(args, { client }, tasks), description: args.descripcion ?? "",
      goal, effort: args.minutosPrevistos ?? null, recurring: args.recurrente ?? false, plannedStart,
      execution: args.porAgenteDeIA ? "agent" : "personal", subtasks: previous ? inheritSubtasks(previous, steps) : steps, quality: null, reward: "auto",
    }, now);
    let next = [task, ...tasks];
    if (args.iniciar) next = trackTask(next, task.id, "start", now);
    const saved = await save(env, tasks, next, now);
    return { creada: taskSummary(findTask(saved, task.id), now) };
  }));

  server.registerTool("pulso_registrar_actividad", {
    title: "Registrar actividad pasada",
    description: "Registra algo que ya hiciste como tarea terminada con su tiempo (p. ej., «hice ejercicio de 6:30 a 7:30»). " +
      "Útil para los hábitos: así entran en el análisis sistémico.",
    inputSchema: {
      titulo: z.string().trim().min(1).max(100),
      categoria: category,
      inicio: localDate,
      fin: localDate.optional().describe("Fin; o usa minutos"),
      minutos: z.number().int().min(1).max(1440).optional(),
      cliente: z.string().trim().max(60).optional(),
      descripcion: z.string().max(1200).optional(),
    },
    annotations: write,
  }, tool(async (args: { titulo: string; categoria: Category; inicio: string; fin?: string; minutos?: number; cliente?: string; descripcion?: string }) => {
    const now = Date.now();
    const start = parseLocal(args.inicio, "00:00");
    const end = args.fin ? parseLocal(args.fin, "00:00") : args.minutos ? start + args.minutos * minute : NaN;
    if (!Number.isFinite(end)) throw new PulsoError("Indica el fin o los minutos de la actividad.");
    if (end <= start) throw new PulsoError("El fin debe ser posterior al inicio.");
    if (end > now) throw new PulsoError("La actividad termina en el futuro; usa pulso_crear_tarea o el cronómetro.");
    const tasks = await load(env);
    const task: Task = {
      ...newTask({
        title: args.titulo, category: args.categoria, client: args.cliente || null, description: args.descripcion ?? "",
        goal: null, effort: null, recurring: false, plannedStart: null, execution: "personal", subtasks: [], quality: null, reward: "auto",
      }, start),
      startedAt: start, finishedAt: end, sessions: [{ start, end }],
    };
    const saved = await save(env, tasks, [task, ...tasks], now);
    return { registrada: taskSummary(findTask(saved, task.id), now) };
  }));

  server.registerTool("pulso_cronometro", {
    title: "Cronómetro",
    description: "Inicia, pausa o termina el cronómetro de una tarea. Iniciar puede pausar otra tarea si ya hay dos en curso.",
    inputSchema: { id: z.string(), accion: z.enum(["iniciar", "pausar", "terminar"]) },
    annotations: write,
  }, tool(async ({ id, accion }: { id: string; accion: "iniciar" | "pausar" | "terminar" }) => {
    const now = Date.now();
    const tasks = await load(env);
    const task = findTask(tasks, id);
    if (task.finishedAt !== null) throw new PulsoError("«" + task.title + "» ya está terminada. Reábrela con pulso_actualizar_tarea.");
    const next = trackTask(tasks, id, ({ iniciar: "start", pausar: "pause", terminar: "finish" } as const)[accion], now);
    const paused = next.filter((item) => item.id !== id && item.runningSince === null &&
      tasks.find(({ id: other }) => other === item.id)?.runningSince != null).map((item) => item.title);
    const saved = await save(env, tasks, next, now);
    return { tarea: taskSummary(findTask(saved, id), now), ...(paused.length ? { pausadas: paused } : {}) };
  }));

  server.registerTool("pulso_actualizar_tarea", {
    title: "Actualizar tarea",
    description: "Cambia campos de una tarea, su estado (incluido reabrirla) o marca pasos como hechos. Solo cambia lo que indiques.",
    inputSchema: {
      id: z.string(),
      titulo: z.string().trim().min(1).max(100).optional(),
      descripcion: z.string().max(1200).optional(),
      cliente: z.string().trim().max(60).nullable().optional().describe("null o vacío para quitarlo"),
      proyecto: z.string().trim().max(80).nullable().optional().describe("Proyecto del cliente; null para quitarla del proyecto"),
      continuaDe: z.string().nullable().optional().describe("id de la tarea del mismo cliente que continúa: hereda sus pasos con el mismo avance; null para quitar el enlace"),
      categoria: category.optional(),
      horaMeta: localDate.nullable().optional().describe("null para quitarla"),
      minutosPrevistos: z.number().int().min(1).max(10080).nullable().optional(),
      recurrente: z.boolean().optional(),
      estado: z.enum(["pendiente", "en_curso", "en_pausa", "terminada", "cuello_de_botella", "en_reproceso"]).optional()
        .describe("en_reproceso: abre de nuevo una tarea terminada para rehacerla; exige motivoReproceso. cuello_de_botella: queda terminada y además registra que frenó el trabajo; di el motivo si el usuario lo cuenta"),
      motivoCuello: z.enum(Object.keys(bottleneckCauses) as [BottleneckCause, ...BottleneckCause[]]).optional()
        .describe("Por qué fue un cuello de botella. " + Object.entries(bottleneckCauses).map(([key, label]) => key + " = " + label).join(", ")),
      quePasoCuello: z.string().trim().max(500).optional().describe("Qué pasó, en palabras del usuario"),
      motivoReproceso: z.enum(Object.keys(reworkCauses) as [ReworkCause, ...ReworkCause[]]).optional()
        .describe("Por qué hay que rehacerla. " + Object.entries(reworkCauses).map(([key, label]) => key + " = " + label).join(", ")),
      quePasoReproceso: z.string().trim().max(500).optional().describe("Qué hay que corregir, en palabras del usuario"),
      minutosPerdidos: z.number().int().min(1).max(10080).optional().describe("Tiempo que costó el cuello de botella"),
      pasosHechos: z.array(z.string()).optional().describe("ids o títulos de pasos a marcar como hechos"),
      pasosNuevos: z.array(z.string().trim().min(1).max(200)).optional(),
    },
    annotations: write,
  }, tool(async (args: {
    id: string; titulo?: string; descripcion?: string; cliente?: string | null; proyecto?: string | null; continuaDe?: string | null; categoria?: Category; horaMeta?: string | null;
    minutosPrevistos?: number | null; recurrente?: boolean; estado?: "pendiente" | "en_curso" | "en_pausa" | "terminada" | "cuello_de_botella" | "en_reproceso";
    motivoReproceso?: ReworkCause; quePasoReproceso?: string;
    motivoCuello?: BottleneckCause; quePasoCuello?: string; minutosPerdidos?: number;
    pasosHechos?: string[]; pasosNuevos?: string[];
  }) => {
    const now = Date.now();
    const tasks = await load(env);
    const task = findTask(tasks, args.id);
    const goal = args.horaMeta === undefined ? task.goal : args.horaMeta === null ? null : parseLocal(args.horaMeta, "23:59");
    if (goal !== null && task.plannedStart != null && task.plannedStart >= goal) throw new PulsoError("La hora meta debe ser posterior al inicio previsto.");
    const marks = new Set((args.pasosHechos ?? []).map((value) => value.trim().toLocaleLowerCase("es")));
    const subtasks = [
      ...(args.continuaDe ? inheritSubtasks(findTask(tasks, args.continuaDe), task.subtasks) : task.subtasks ?? []).map((step) => marks.has(step.id.toLocaleLowerCase("es")) || marks.has(step.title.trim().toLocaleLowerCase("es")) ? { ...step, done: true } : step),
      ...(args.pasosNuevos ?? []).map(newSubtask),
    ];
    if (subtasks.length > 50) throw new PulsoError("Una tarea admite como máximo 50 pasos.");
    const edited: Task = {
      ...task,
      ...(args.titulo !== undefined && { title: args.titulo }),
      ...(args.descripcion !== undefined && { description: args.descripcion }),
      ...(args.cliente !== undefined && { client: args.cliente || null }),
      ...(args.categoria !== undefined && { category: args.categoria }),
      ...(args.minutosPrevistos !== undefined && { effort: args.minutosPrevistos }),
      ...(args.recurrente !== undefined && { recurring: args.recurrente }),
      goal, subtasks,
    };
    // Projects and continuations stay with the client they were made for.
    if (args.cliente !== undefined && clientOf(task) && !sameClient(task, edited)) Object.assign(edited, { project: null, follows: null });
    if (args.proyecto !== undefined || args.continuaDe !== undefined) Object.assign(edited, linkFields(args, edited, tasks));
    let next = tasks.map((item) => item.id === task.id ? edited : item);
    const reported = args.motivoCuello !== undefined || args.quePasoCuello !== undefined || args.minutosPerdidos !== undefined;
    if (reported && args.estado !== "cuello_de_botella" && (args.estado || !bottleneckOf(task))) {
      throw new PulsoError("El motivo solo se guarda en un cuello de botella: usa también estado «cuello_de_botella».");
    }
    if (args.estado === "en_reproceso") {
      if (task.finishedAt === null) throw new PulsoError(isRework(task) ? "«" + task.title + "» ya está en reproceso." : "Solo se puede rehacer una tarea terminada.");
      if (!args.motivoReproceso) throw new PulsoError("Pregunta al usuario por qué hay que rehacerla e indica motivoReproceso.");
      next = sendToRework(next, task.id, { cause: args.motivoReproceso, note: args.quePasoReproceso ?? "", goal: args.horaMeta ? goal : null }, now);
      if (next.find(({ id }) => id === task.id)!.finishedAt !== null) throw new PulsoError("La tarea llegó al límite de reprocesos: crea una nueva.");
      // The round that ends keeps the goal it had.
      next = next.map((item) => item.id === task.id ? { ...item, reworks: item.reworks!.map((entry, index, all) => index === all.length - 1 ? { ...entry, goal: task.goal } : entry) } : item);
    } else if (args.motivoReproceso || args.quePasoReproceso) {
      throw new PulsoError("El motivo de reproceso va con estado «en_reproceso».");
    } else if (args.estado === "cuello_de_botella" || reported) {
      const current = bottleneckOf(task) ?? emptyReport;
      next = markBottleneck(next, task.id, {
        cause: args.motivoCuello ?? current.cause, note: args.quePasoCuello ?? current.note, lost: args.minutosPerdidos ?? current.lost,
      }, now);
    } else if (args.estado) {
      const status = ({ pendiente: "pending", en_curso: "running", en_pausa: "paused", terminada: "done" } as const)[args.estado];
      next = setTaskStatus(next, task.id, status, now);
    }
    const saved = await save(env, tasks, next, now);
    return { tarea: taskDetail(findTask(saved, task.id), saved, now) };
  }));

  server.registerTool("pulso_eliminar_tarea", {
    title: "Eliminar tarea",
    description: "Elimina una tarea de Pulso en todos los dispositivos, con su tiempo registrado. No se puede deshacer: " +
      "confirma con el usuario qué tarea es antes de llamarla.",
    inputSchema: { id: z.string() },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  }, tool(async ({ id }: { id: string }) => {
    const now = Date.now();
    const tasks = await load(env);
    const task = findTask(tasks, id);
    // task: null is the same tombstone the app uploads when you delete a task, so the removal reaches every device.
    const saved = await sync(env, "PATCH", { changes: [{ id: task.id, task: null, changedAt: Date.now() }] });
    if (saved.some((item) => item.id === task.id)) throw new PulsoError("Pulso no pudo eliminar «" + task.title + "». Inténtalo de nuevo.");
    return { eliminada: taskSummary(task, now) };
  }));

  return server;
}

export async function main(env: Env = process.env) {
  const server = createServer(env);
  await server.connect(new StdioServerTransport());
  // stdout carries the protocol; anything else goes to stderr.
  console.error("Pulso MCP listo (usuario " + (env.PULSO_LOCAL_USER_ID || "local") + ").");
}
