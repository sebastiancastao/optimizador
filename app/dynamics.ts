import { bottleneckAdvice, bottleneckStats } from "./bottlenecks";
import { reworkAdvice, reworkStats } from "./reworks";
import type { Checkin } from "./checkins";
import { DAY, shiftDay } from "./day";
import { type Findings, habitOf } from "./patterns";
import { isLearning, STUDY_TARGET, studyMinutes, studyTask, type StudySuggestion } from "./knowledge";
import { productivity } from "./productivity";
import { qualityLinks, qualityOptions, type QualityOption, qualityState } from "./quality";
import { systemWords } from "./agent-parallel";
import {
  clientOf, clockTime, dayKey, durationLabel, fromLocalTime, isAgentTask, isExampleTask, opportunitiesFor, plainText, type Task, type TaskFields,
} from "./tasks";
import { dayState, fromLevel, sleepScore, systemIndex, workMinutes } from "./wellbeing";

// Your life and work as a system: variables, how each one moves the others, and the loops they close.
// The structure is a hypothesis drawn from common sense; Pulso compares every relation with your own days and says what it finds.

const minute = 60_000;
/** Days compared to test a relation, and the recent ones that describe how you are now. */
export const MODEL_DAYS = 60;
export const RECENT_DAYS = 14;
const MIN_PAIRS = 10;
/** From this score on, a variable works in your favor. */
export const GOOD_SCORE = 65;

export type VariableId = "sleep" | "care" | "energy" | "mood" | "stress" | "focus" | "workload" | "output" | "onTime" | "backlog" | "delegate" | "quality" | "improve" | "learn";
export type Variable = {
  id: VariableId; label: string;
  /** How it is now, in words. */
  value: string;
  /** 0–100, how much it helps you. null: not measured, or neither good nor bad on its own. */
  score: number | null;
  measured: boolean;
  /** Change of the last two weeks against the two before; null without enough days or change. */
  trend: "up" | "down" | null;
  /** One value per day for the last 28 days before today, oldest first. */
  series: { date: string; value: number | null }[];
  /** How Pulso measures it. */
  source: string;
};
/** match: your days agree. opposite: they say the contrary. unclear: no clear relation. missing: too few days. definition: true by construction. */
export type Evidence = "match" | "opposite" | "unclear" | "missing" | "definition";
export type Link = {
  from: VariableId; to: VariableId; sign: 1 | -1;
  /** Days until the effect is seen. */
  lag: 0 | 1;
  why: string; evidence: Evidence; days: number; correlation: number | null;
};
export type Loop = {
  id: string; name: string; path: VariableId[]; kind: "reinforcing" | "balancing"; story: string;
  /** Average score of its variables; null when fewer than two are measured. */
  score: number | null;
};
export type Dynamics = { variables: Variable[]; links: Link[]; loops: Loop[]; lever: Variable | null; days: number };

export const variableLabels: Record<VariableId, string> = {
  sleep: "Sueño", care: "Autocuidado", energy: "Energía", mood: "Ánimo", stress: "Estrés", focus: "Enfoque", workload: "Horas de trabajo",
  output: "Tareas terminadas", onTime: "Metas a tiempo", backlog: "Pendientes", delegate: "Delegar a la IA", quality: "Calidad revisada", improve: "Mejorar el sistema", learn: "Aprendizaje",
};

const structure: [VariableId, VariableId, 1 | -1, 0 | 1, string][] = [
  ["sleep", "energy", 1, 0, "Dormir bien recarga la energía del día."],
  ["care", "energy", 1, 1, "Moverte y descansar te da energía al día siguiente."],
  ["care", "mood", 1, 0, "Hacer algo para ti mejora cómo te sientes."],
  ["mood", "energy", 1, 0, "Con buen ánimo cuesta menos arrancar."],
  ["energy", "focus", 1, 0, "Con energía sostienes bloques largos sin interrumpirte."],
  ["stress", "focus", -1, 0, "La tensión parte la atención en trozos cortos."],
  ["stress", "sleep", -1, 1, "Un día tenso suele quitarte sueño esa noche."],
  ["focus", "output", 1, 0, "Los bloques sin interrupciones terminan tareas."],
  ["workload", "output", 1, 0, "Más horas terminan más tareas, hasta que te cansas."],
  ["workload", "stress", 1, 0, "Las jornadas largas suben la tensión."],
  ["workload", "care", -1, 0, "Las horas de más salen del tiempo para ti."],
  ["output", "backlog", -1, 0, "Cada tarea terminada es un pendiente menos."],
  ["output", "onTime", 1, 0, "Terminar con ritmo deja margen antes de la hora meta."],
  ["onTime", "mood", 1, 0, "Cumplir lo que te propones anima."],
  ["backlog", "stress", 1, 0, "Lo que queda abierto sigue ocupando tu cabeza."],
  ["backlog", "workload", 1, 0, "Con más pendientes alargas la jornada."],
  ["backlog", "delegate", 1, 0, "Con mucho por hacer pasas más trabajo a los agentes."],
  ["backlog", "improve", -1, 0, "La urgencia desplaza la mejora de tu forma de trabajar."],
  ["delegate", "output", 1, 0, "Los agentes avanzan mientras haces otra cosa."],
  ["delegate", "quality", -1, 0, "Lo que entrega un agente sin revisión baja la calidad comprobada."],
  ["improve", "quality", 1, 0, "Las plantillas e instrucciones claras evitan errores desde el origen."],
  ["learn", "improve", 1, 0, "Lo que aprendes te da ideas para cambiar cómo trabajas."],
  ["learn", "quality", 1, 1, "Saber qué revisar te deja encontrar los errores antes que el cliente."],
  ["backlog", "learn", -1, 0, "Estudiar no es urgente: es lo primero que se aplaza con mucho por hacer."],
  ["quality", "backlog", -1, 1, "Lo que sale bien a la primera no vuelve como corrección."],
];

const loopShapes: Omit<Loop, "kind" | "score">[] = [
  { id: "energy", name: "Motor de energía", path: ["sleep", "energy", "focus", "output", "backlog", "stress"], story: "Dormir bien te permite cerrar pendientes, y con menos pendientes duermes mejor. Al revés también gira: dormir mal deja más pendientes y más tensión." },
  { id: "momentum", name: "Impulso", path: ["mood", "energy", "focus", "output", "onTime"], story: "Cumplir una meta te anima, y con ánimo cumples la siguiente. Si fallas varias seguidas, el ciclo te desgasta." },
  { id: "burnout", name: "Desgaste", path: ["workload", "stress", "focus", "output", "backlog"], story: "Alargar la jornada sube la tensión, rompe tu enfoque y deja más pendientes, que piden aún más horas." },
  { id: "effort", name: "Apretar el paso", path: ["backlog", "workload", "output"], story: "Trabajar más reduce los pendientes a corto plazo. Funciona unos días; si se vuelve costumbre, alimenta el desgaste." },
  { id: "delegation", name: "Alivio de los agentes", path: ["backlog", "delegate", "output"], story: "Pasar trabajo a los agentes baja los pendientes sin sumar horas tuyas." },
  { id: "rework", name: "Trampa del retrabajo", path: ["backlog", "delegate", "quality"], story: "Delegar sin revisar parece rápido, pero lo que falla vuelve como pendiente. Revisar corta este ciclo." },
  { id: "learning", name: "Mejora continua", path: ["improve", "quality", "backlog"], story: "Mejorar un proceso evita correcciones, y con menos pendientes queda tiempo para mejorar otro. La urgencia lo frena." },
  { id: "knowledge", name: "Conocimiento que se acumula", path: ["learn", "quality", "backlog"], story: "Lo que aprendes evita errores, y con menos correcciones queda tiempo para aprender más. Con muchos pendientes dejas de estudiar y los mismos errores vuelven." },
];

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const known = (values: (number | null)[]) => values.filter((value): value is number => value !== null);
const clamp = (value: number) => Math.round(Math.min(100, Math.max(0, value)));
const one = (value: number) => (Math.round(value * 10) / 10).toLocaleString("es-CO");

/** Ranks with ties sharing their average, for a correlation that a single odd day cannot dominate. */
function ranks(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return values.map((value) => (sorted.indexOf(value) + sorted.lastIndexOf(value)) / 2);
}

/** Spearman's correlation, or null when one side never changes. */
export function correlation(a: number[], b: number[]) {
  const x = ranks(a);
  const y = ranks(b);
  const [mx, my] = [mean(x), mean(y)];
  const covariance = x.reduce((sum, value, index) => sum + (value - mx) * (y[index] - my), 0);
  const spread = Math.sqrt(x.reduce((sum, value) => sum + (value - mx) ** 2, 0) * y.reduce((sum, value) => sum + (value - my) ** 2, 0));
  return spread ? covariance / spread : null;
}

const isImprovement = (task: Task) => ["template", "prompt", "retro"].includes(task.quality?.kind ?? "") || (!task.quality && !isAgentTask(task) && (systemWords.test(plainText({ title: task.title, description: "" })) || /^aplicar:/i.test(task.title)));
/** Time for yourself. Studying is measured on its own. */
const isCare = (task: Task) => isPersonal(task) && !isLearning(task);
const isPersonal = (task: Task) => habitOf(task) !== null || task.category === "personal";
/** Work worth a second look: done by an agent, or delivered to a client. */
const needsReview = (task: Task) => !task.quality && !isPersonal(task) && (isAgentTask(task) || clientOf(task) !== null);

export function dynamics(allTasks: Task[], checkins: Checkin[], now: number): Dynamics {
  const tasks = allTasks.filter((task) => !isExampleTask(task));
  const today = dayKey(now);
  const dates = Array.from({ length: MODEL_DAYS }, (_, index) => shiftDay(today, index - MODEL_DAYS));
  const work = tasks.filter((task) => !isPersonal(task));
  const finishedOn = new Map<string, Task[]>();
  for (const task of tasks) {
    if (task.finishedAt === null) continue;
    const key = dayKey(task.finishedAt);
    finishedOn.set(key, [...(finishedOn.get(key) ?? []), task]);
  }
  const firstDay = tasks.length ? dayKey(Math.min(...tasks.map((task) => task.createdAt))) : today;

  const lessons = tasks.filter(isLearning);
  // Without a single study session there is nothing to measure, which is not the same as a zero.
  const studied = lessons.some((task) => task.finishedAt !== null || task.sessions.length > 0 || task.runningSince !== null);
  const studyOn = (date: string) => studyMinutes(lessons, fromLocalTime(date) + DAY - 1, 1);

  // Today is still in progress, so it does not count as a day.
  const daily = dates.map((date): Record<VariableId, number | null> => {
    const end = fromLocalTime(date) + DAY;
    const state = dayState(checkins, date);
    const done = finishedOn.get(date) ?? [];
    const minutes = workMinutes(tasks, date, now);
    const active = minutes >= 15 || done.length > 0;
    const due = work.filter((task) => task.goal !== null && dayKey(task.goal) === date);
    const index = active ? systemIndex(tasks, checkins, date, now) : null;
    const count = (list: Task[]) => active ? list.length : null;
    return {
      sleep: state.sleep, energy: state.energy, mood: state.mood, stress: state.stress,
      care: active || state.count ? Number(done.some(isCare) || tasks.some((task) => isCare(task) && task.sessions.some(({ start }) => dayKey(start) === date))) : null,
      focus: index?.dimensions.find(({ id }) => id === "focus")?.score ?? null,
      workload: active ? minutes : null,
      output: count(done.filter((task) => !isPersonal(task))),
      onTime: due.length ? due.filter((task) => task.finishedAt !== null && task.finishedAt <= task.goal!).length / due.length * 100 : null,
      backlog: date >= firstDay ? work.filter((task) => task.createdAt < end && (task.finishedAt === null || task.finishedAt >= end)).length : null,
      delegate: count(done.filter(isAgentTask)), quality: count(done.filter((task) => task.quality)), improve: count(done.filter(isImprovement)),
      learn: studied && active && date >= firstDay ? studyOn(date) : null,
    };
  });
  const recent = (id: VariableId) => known(daily.slice(-RECENT_DAYS).map((day) => day[id]));
  const average = (id: VariableId) => recent(id).length ? mean(recent(id)) : null;

  const since = fromLocalTime(shiftDay(today, -RECENT_DAYS));
  const created = work.filter((task) => task.createdAt >= since).length;
  const closed = work.filter((task) => task.finishedAt !== null && task.finishedAt >= since);
  const open = work.filter((task) => task.finishedAt === null);
  const overdue = open.filter((task) => task.goal !== null && task.goal < now).length;
  const due = work.filter((task) => task.goal !== null && task.goal >= since && task.goal <= now);
  const kept = due.filter((task) => task.finishedAt !== null && task.finishedAt <= task.goal!).length;
  const links = qualityLinks(tasks);
  const delivered = closed.filter(needsReview);
  const reviewed = delivered.filter((task) => qualityState(task, links).kind === "done").length;
  const byAgent = closed.filter(isAgentTask).length;
  const studying = studyMinutes(lessons, now);
  const improvements = closed.filter(isImprovement).length;
  const level = (value: number | null, words: string) => value === null ? words : one(value) + " de 5";
  const unfelt = "Sin registros";

  const sleep = average("sleep"), energy = average("energy"), mood = average("mood"), stress = average("stress");
  const care = average("care"), focus = average("focus"), hours = average("workload");
  const now14: Record<VariableId, [string, number | null, boolean, string]> = {
    sleep: [sleep === null ? unfelt : one(sleep) + " h por noche", sleep === null ? null : sleepScore(sleep), sleep !== null, "Las horas que dices que dormiste."],
    energy: [level(energy, unfelt), energy === null ? null : fromLevel(energy), energy !== null, "Tus registros de energía; los de cámara sin confirmar pesan menos."],
    mood: [level(mood, unfelt), mood === null ? null : fromLevel(mood), mood !== null, "Tus registros de ánimo; los de cámara sin confirmar pesan menos."],
    stress: [level(stress, unfelt), stress === null ? null : 100 - fromLevel(stress), stress !== null, "Tus registros de estrés; los de cámara sin confirmar pesan menos."],
    care: [care === null ? "Sin días registrados" : Math.round(care * 100) + " % de tus días", care === null ? null : care / (5 / 7) * 100, care !== null, "Días con ejercicio, descanso, lectura u otra tarea personal. Cinco días por semana son 100."],
    focus: [focus === null ? "Sin cronómetro" : Math.round(focus) + " % en bloques", focus, focus !== null, "Parte de tu trabajo hecha en bloques de 25 minutos o más."],
    workload: [hours === null ? "Sin cronómetro" : durationLabel(Math.round(hours)) + " al día", hours === null || hours <= 0 ? null : 100 - Math.max(0, hours - 480) / 3, hours !== null && hours > 0, "Tiempo cronometrado por día activo. Baja de 100 al pasar de 8 horas."],
    output: [created || closed.length ? closed.length + " hechas, " + created + " nuevas" : "Sin actividad", created || closed.length ? (created ? closed.length / created * 100 : 100) : null, created + closed.length > 0, "Tareas de trabajo terminadas en 14 días frente a las que creaste."],
    onTime: [due.length ? kept + " de " + due.length : "Sin horas meta", due.length ? kept / due.length * 100 : null, due.length > 0, "Metas de los últimos 14 días que cumpliste a tiempo."],
    backlog: [tasks.length ? open.length + (open.length === 1 ? " abierta" : " abiertas") + (overdue ? ", " + overdue + (overdue === 1 ? " vencida" : " vencidas") : "") : "Sin tareas", tasks.length ? (open.length ? 100 - overdue / open.length * 100 : 100) : null, tasks.length > 0, "Tareas de trabajo sin terminar. El puntaje es la parte que no está vencida."],
    delegate: [closed.length ? byAgent + " de " + closed.length + " terminadas" : "Sin tareas terminadas", null, closed.length > 0, "Tareas terminadas por un agente en 14 días. No es bueno ni malo por sí solo, así que no lleva puntaje."],
    quality: [delivered.length ? reviewed + " de " + delivered.length + " entregas" : "Sin entregas recientes", delivered.length ? reviewed / delivered.length * 100 : null, delivered.length > 0, "Trabajo de agentes o para clientes, terminado en 14 días, que tiene una revisión o mejora hecha."],
    improve: [closed.length ? improvements + " en 14 días" : "Sin tareas terminadas", closed.length ? improvements / 4 * 100 : null, closed.length > 0, "Plantillas, instrucciones, retrospectivas y procesos que mejoraste. Dos por semana son 100."],
    learn: [studied ? durationLabel(studying) + " en 14 días" : "Sin sesiones de estudio", studied ? studying / STUDY_TARGET * 100 : null, studied, "Tiempo en tareas de estudio, cursos y clases. Una hora por semana es 100."],
  };

  const variables = (Object.keys(variableLabels) as VariableId[]).map((id): Variable => {
    const [value, score, measured, source] = now14[id];
    const month = daily.slice(-2 * RECENT_DAYS).map((day) => day[id]);
    const [before, after] = [known(month.slice(0, RECENT_DAYS)), known(month.slice(RECENT_DAYS))];
    const change = before.length >= 3 && after.length >= 3 ? mean(after) - mean(before) : 0;
    const clear = Math.abs(change) > 0.1 * Math.max(Math.abs(mean(before.length ? before : [0])), 0.5);
    return {
      id, label: variableLabels[id], value, score: score === null ? null : clamp(score), measured, trend: clear ? change > 0 ? "up" : "down" : null, source,
      series: month.map((item, index) => ({ date: dates[dates.length - month.length + index], value: item })),
    };
  });

  const relations = structure.map(([from, to, sign, lag, why]): Link => {
    const pairs = daily.flatMap((day, index) => {
      const [x, y] = [day[from], daily[index + lag]?.[to] ?? null];
      return x === null || y === null ? [] : [[x, y]];
    });
    const base = { from, to, sign, lag, why, days: pairs.length };
    if (from === "output" && to === "backlog") return { ...base, evidence: "definition", correlation: null };
    const r = pairs.length >= MIN_PAIRS ? correlation(pairs.map(([x]) => x), pairs.map(([, y]) => y)) : null;
    if (r === null) return { ...base, evidence: "missing", correlation: null };
    // About one in twenty unrelated pairs would pass this threshold by chance.
    const clear = Math.abs(r) >= 2 / Math.sqrt(pairs.length);
    return { ...base, correlation: r, evidence: !clear ? "unclear" : Math.sign(r) === sign ? "match" : "opposite" };
  });

  const byId = new Map(variables.map((variable) => [variable.id, variable]));
  const loops = loopShapes.map((shape): Loop => {
    const signs = shape.path.map((id, index) => structure.find(([from, to]) => from === id && to === shape.path[(index + 1) % shape.path.length])![2]);
    const scores = known(shape.path.map((id) => byId.get(id)!.score));
    // Without agents there is no delegation loop to talk about.
    const idle = shape.path.includes("delegate") && !byAgent;
    return { ...shape, kind: signs.reduce<number>((product, sign) => product * sign, 1) > 0 ? "reinforcing" : "balancing", score: scores.length >= 2 && !idle ? clamp(mean(scores)) : null };
  });
  const pull = (variable: Variable) => (100 - variable.score!) * (1 + loops.filter(({ path }) => path.includes(variable.id)).length / 4);
  const lever = variables.filter(({ score }) => score !== null && score < GOOD_SCORE).sort((a, b) => pull(b) - pull(a))[0] ?? null;
  return { variables, links: relations, loops, lever, days: daily.filter((day) => day.workload !== null).length };
}

// ---------- Recommendations ----------

export type AdviceAction = { kind: "open"; taskId: string } | { kind: "add"; fields: TaskFields } | { kind: "quality"; task: Task; option: QualityOption };
export type Advice = {
  id: string; goal: "productivity" | "quality"; title: string; detail: string;
  /** The chain it sets in motion. */
  chain: VariableId[];
  check: string; action: AdviceAction | null; weight: number;
};

const fields = (title: string, category: Task["category"], effort: number, description: string, plannedStart: number | null = null): TaskFields =>
  ({ title, client: null, category, description, goal: null, effort, recurring: false, execution: "personal", plannedStart, subtasks: [], quality: null });

/** What to change first, from your own numbers: each piece says which chain it moves and how to tell whether it worked. */
export function advise(model: Dynamics, allTasks: Task[], findings: Findings, now: number, limit = 4, study?: StudySuggestion): Advice[] {
  const tasks = allTasks.filter((task) => !isExampleTask(task));
  const byId = new Map(model.variables.map((variable) => [variable.id, variable]));
  const score = (id: VariableId) => byId.get(id)!.score;
  const low = (id: VariableId) => score(id) !== null && score(id)! < GOOD_SCORE;
  const weight = (id: VariableId) => (100 - (score(id) ?? 60)) * (1 + model.loops.filter(({ path }) => path.includes(id)).length / 4);
  const list: Advice[] = [];
  const stats = productivity(tasks, now, { start: now - 30 * DAY, end: now });

  // Productivity
  if (low("sleep")) list.push({
    id: "sleep", goal: "productivity", title: "Protege tu sueño antes que tu agenda", chain: ["sleep", "energy", "focus", "output"], weight: weight("sleep"),
    detail: "Promedias " + byId.get("sleep")!.value + ". Es el comienzo de la cadena: sin eso, exigirte más enfoque rinde poco.",
    check: "Tu energía de la mañana durante una semana.",
    action: { kind: "add", fields: fields("Cerrar el día y preparar el descanso", "personal", 20, "Anotar lo pendiente, dejar lista la primera tarea de mañana y apagar pantallas.") },
  });
  if (low("care")) list.push({
    id: "care", goal: "productivity", title: "Pon algo para ti en el día", chain: ["care", "energy", "focus"], weight: weight("care"),
    detail: "Solo aparece en el " + byId.get("care")!.value + ". Es lo primero que se cae cuando crece la carga, y lo que sostiene tu energía.",
    check: "Si tu energía sube al día siguiente.",
    action: { kind: "add", fields: fields("Caminar 20 minutos", "personal", 20, "Sin teléfono. Cronométralo para que Pulso mida su efecto.") },
  });
  if (low("stress")) list.push({
    id: "stress", goal: "productivity", title: "Baja la presión antes de exigirte más", chain: ["stress", "focus", "output"], weight: weight("stress"),
    detail: "Tu estrés promedia " + byId.get("stress")!.value + ". Con esa tensión, sumar horas parte tu atención y deja más pendientes.",
    check: "Tu estrés al final del día durante una semana.",
    action: { kind: "add", fields: fields("Elegir la única prioridad de mañana", "planning", 10, "Una tarea que haga valer el día. Mover o delegar lo que compita con ella.") },
  });
  const blocked = bottleneckAdvice(bottleneckStats(tasks, { start: now - 30 * DAY, end: now + 1 }));
  if (blocked) {
    const { stat, task } = blocked;
    list.push({
      id: "bottleneck:" + blocked.cause, goal: blocked.goal, title: blocked.title, chain: blocked.chain, check: blocked.check,
      detail: "Motivo que más reportas en tus cuellos de botella: «" + stat.label.toLocaleLowerCase("es") + "» (" + (stat.tasks.length === 1 ? "1 caso" : stat.tasks.length + " casos") + " en 30 días" +
        (stat.lost ? ", " + durationLabel(stat.lost) + " perdidos" : "") + "). " + blocked.detail,
      // The user named this one, so it goes ahead of most of what is inferred.
      weight: 150 + Math.min(100, stat.tasks.length * 15 + stat.lost / 10),
      action: { kind: "add", fields: fields(task.title, task.category, task.effort, task.description) },
    });
  }
  const redone = reworkAdvice(reworkStats(tasks, { start: now - 30 * DAY, end: now + 1 }, now));
  if (redone) {
    const { stat, task } = redone;
    list.push({
      id: "rework:" + redone.cause, goal: "quality", title: redone.title, chain: redone.chain, check: redone.check,
      detail: "Motivo más frecuente de tus reprocesos: «" + stat.label.toLocaleLowerCase("es") + "» (" + (stat.cases.length === 1 ? "1 caso" : stat.cases.length + " casos") + " en 30 días" +
        (stat.minutes >= 1 ? ", " + durationLabel(Math.round(stat.minutes)) + " de trabajo repetido" : "") + "). " + redone.detail,
      weight: 150 + Math.min(100, stat.cases.length * 15 + stat.minutes / 10),
      action: { kind: "add", fields: fields(task.title, task.category, task.effort, task.description) },
    });
  }
  const late = tasks.filter((task) => task.finishedAt === null && !isPersonal(task) && task.goal !== null && task.goal < now).sort((a, b) => a.goal! - b.goal!);
  if (late.length) list.push({
    id: "overdue", goal: "productivity", title: late.length === 1 ? "Decide qué hacer con tu tarea vencida" : "Decide qué hacer con tus " + late.length + " tareas vencidas",
    chain: ["backlog", "stress", "sleep"], weight: weight("backlog") + Math.min(40, late.length * 8),
    detail: "Termina, mueve o elimina cada una. Empieza por «" + late[0].title + "»: una meta ajustada pesa menos que una incumplida.",
    check: "Que mañana no quede ninguna vencida.", action: { kind: "open", taskId: late[0].id },
  });
  if (low("focus")) {
    const best = stats.bestHour;
    const start = best === null ? null : fromLocalTime(dayKey(now)) + best * 60 * minute;
    const planned = start === null ? null : start > now ? start : start + DAY;
    list.push({
      id: "focus", goal: "productivity", title: "Reserva un bloque de 50 minutos sin interrupciones", chain: ["focus", "output", "backlog"], weight: weight("focus"),
      detail: "Solo el " + byId.get("focus")!.value + " de 25 minutos o más en tus últimos 14 días." + (best !== null ? " Tu hora con más trabajo es hacia las " + clockTime(fromLocalTime(dayKey(now)) + best * 60 * minute) + "." : ""),
      check: "El porcentaje de Enfoque en este diagrama.", action: { kind: "add", fields: fields("Bloque de enfoque: una sola tarea", "focus", 50, "Notificaciones apagadas. Elige la tarea antes de empezar.", planned) },
    });
  }
  if (low("output")) list.push({
    id: "intake", goal: "productivity", title: "Abre menos de lo que cierras", chain: ["output", "backlog", "stress"], weight: weight("output"),
    detail: "En 14 días: " + byId.get("output")!.value + ". A ese ritmo los pendientes crecen aunque trabajes más.",
    check: "Que en dos semanas termines al menos tantas como creas.",
    action: { kind: "add", fields: fields("Elegir qué no hacer esta semana", "planning", 20, "Revisar los pendientes y eliminar, delegar o mover los que no cambian nada.") },
  });
  if (stats.estimate && stats.estimate.tasks >= 5 && stats.estimate.ratio >= 1.2) list.push({
    id: "estimate", goal: "productivity", title: "Planea con tus tiempos reales", chain: ["output", "onTime", "mood"], weight: 45 * Math.min(2, stats.estimate.ratio),
    detail: "Tus tareas duran " + one(stats.estimate.ratio) + " veces lo previsto (" + stats.estimate.tasks + " tareas en 30 días). Multiplica tus estimaciones por ese número.",
    check: "Tus metas cumplidas a tiempo.", action: null,
  });
  const idea = opportunitiesFor(tasks.filter((task) => task.finishedAt === null && !isAgentTask(task) && !isPersonal(task)), now)[0];
  if (idea?.savedMinutes) list.push({
    id: "delegate", goal: "productivity", title: "Pasa «" + idea.task.title + "» a un agente", chain: ["delegate", "output", "backlog"], weight: 30 + Math.min(40, idea.savedMinutes / 2),
    detail: idea.recommendation + " Ahorro estimado: " + durationLabel(idea.savedMinutes) + ". Reserva unos minutos para revisar el resultado.",
    check: "El tiempo que dedicas a revisar frente al que ahorras.", action: { kind: "open", taskId: idea.task.id },
  });
  for (const action of findings.actions.filter(({ tone }) => tone !== "neutral").slice(0, 2)) list.push({
    id: "pattern:" + action.id, goal: "productivity", title: action.title, detail: action.detail, weight: 55,
    chain: action.factorId?.startsWith("habit:") ? ["care", "energy", "focus", "output"] : ["focus", "output"],
    check: "La comparación de tus días con y sin este cambio, en Análisis.", action: action.taskId ? { kind: "open", taskId: action.taskId } : null,
  });

  // Quality
  const links = qualityLinks(tasks);
  const unchecked = tasks.filter((task) => task.finishedAt !== null && now - task.finishedAt < 30 * DAY && !task.quality && !isPersonal(task) && !links.has(task.id))
    .sort((a, b) => b.finishedAt! - a.finishedAt!);
  const kinds = new Set<string>();
  for (const task of unchecked) {
    const option = qualityOptions(task, now).find((item) => item.recommended);
    // One example of each kind of improvement says more than several alike.
    if (!option || kinds.has(option.kind)) continue;
    kinds.add(option.kind);
    const same = unchecked.filter((item) => qualityOptions(item, now).some(({ kind, recommended }) => recommended && kind === option.kind)).length;
    list.push({
      id: "quality:" + option.kind, goal: "quality", title: option.title, action: { kind: "quality", task, option },
      detail: option.reason + (same > 1 ? " Hay " + same + " tareas recientes en el mismo caso." : ""),
      chain: option.kind === "retro" ? ["improve", "quality", "backlog"] : ["quality", "backlog", "stress"],
      weight: weight("quality") + (option.kind === "review" ? 40 : 0) + Math.min(20, same * 2),
      check: option.kind === "retro" ? "Que la próxima tarea parecida termine a tiempo." : "Cuántas correcciones encuentras: si se repiten, crea una plantilla.",
    });
  }
  const repeated = tasks.filter((task) => task.recurring && !task.quality && !isPersonal(task) && !links.get(task.id)?.some(({ quality }) => quality?.kind === "template"))
    .sort((a, b) => b.createdAt - a.createdAt)[0];
  const template = repeated && qualityOptions(repeated, now).find(({ kind }) => kind === "template");
  if (template) list.push({
    id: "template", goal: "quality", title: template.title, detail: template.reason, chain: ["improve", "quality", "backlog"], weight: weight("improve"),
    check: "Que la próxima repetición tome menos tiempo y salga sin correcciones.", action: { kind: "quality", task: repeated, option: template },
  });
  if (low("improve")) list.push({
    id: "improve", goal: "quality", title: "Dedica 30 minutos a mejorar cómo trabajas", chain: ["improve", "quality", "backlog", "stress"], weight: weight("improve") * 0.9,
    detail: "Plantillas y procesos mejorados: " + byId.get("improve")!.value + ". Elige el error o la corrección que más se repite y ataca su causa.",
    check: "Que ese error no vuelva en dos semanas.",
    action: { kind: "add", fields: fields("Mejorar un proceso que se repite", "planning", 30, "Elegir la corrección más frecuente, encontrar su causa y dejar una plantilla, checklist o instrucción que la evite.") },
  });
  if (study) list.push({
    id: "study:" + study.topic.id, goal: "quality", title: "Aprende: " + study.topic.title.charAt(0).toLocaleLowerCase("es") + study.topic.title.slice(1), chain: ["learn", "quality", "backlog"],
    detail: study.reasons.join(" ") + " " + study.topic.what, check: study.topic.check, weight: 70 + study.score * 30, action: { kind: "add", fields: studyTask(study.topic) },
  });
  const sorted = list.sort((a, b) => b.weight - a.weight);
  return (["productivity", "quality"] as const).flatMap((goal) => sorted.filter((item) => item.goal === goal).slice(0, limit));
}

export const evidenceLabels: Record<Evidence, string> = {
  match: "Tus datos coinciden", opposite: "Tus datos dicen lo contrario", unclear: "Sin relación clara", missing: "Faltan días", definition: "Por definición",
};

/** The model for ChatGPT, next to the tasks it already receives. */
export function dynamicsPayload(model: Dynamics) {
  return {
    nota: "Modelo causal de Pulso. Las relaciones son hipótesis; evidencia dice si los días del usuario las respaldan (correlación, no causa). Puntaje de 0 a 100: cuánto ayuda.",
    variables: model.variables.map(({ label, value, score, trend }) => ({ nombre: label, ahora: value, puntaje: score, tendencia: trend === "up" ? "sube" : trend === "down" ? "baja" : null })),
    relaciones: model.links.map(({ from, to, sign, lag, evidence, days }) => ({
      de: variableLabels[from], a: variableLabels[to], efecto: sign > 0 ? "aumenta" : "reduce", alDiaSiguiente: lag === 1, evidencia: evidenceLabels[evidence], dias: days,
    })),
    ciclos: model.loops.map(({ name, path, kind, score }) => ({ nombre: name, recorrido: path.map((id) => variableLabels[id]), tipo: kind === "reinforcing" ? "refuerzo" : "equilibrio", puntaje: score })),
    puntoDePalanca: model.lever?.label ?? null,
  };
}
