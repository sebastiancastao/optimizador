import { type Checkin, type Levels, live, type Wellbeing } from "./checkins";
import { DAY, shiftDay, tasksForDay } from "./day";
import { type Findings, habitOf } from "./patterns";
import { rewardReason, rewardsIn } from "./rewards";
import {
  clockTime, dayKey, durationLabel, elapsed, fromLocalTime, isAgentTask, personalIntervals, type Session, type Task,
} from "./tasks";

// Productivity as a system: how your body and mind are, how you focus, whether you keep your commitments,
// whether there is balance, and whether you improve the way you work. Counting tasks is not enough.

const minute = 60_000;
const hour = 60 * minute;
/** A camera estimate you did not confirm counts less than what you say. */
const CAMERA_WEIGHT = 0.4;
/** Shorter gaps than this do not count as a break. */
const BREAK_GAP = 5 * minute;
export const BLOCK_MINUTES = 25;
export const LONG_STRETCH = 90;
const OVERLOAD_MINUTES = 8 * 60;

export const moodWords = ["Muy mal", "Bajo", "Normal", "Bien", "Muy bien"];
export const energyWords = ["Sin energía", "Baja", "Media", "Alta", "Muy alta"];
export const stressWords = ["Nada", "Poco", "Medio", "Alto", "Muy alto"];
export const bodyWords = ["Muy mal", "Molestias", "Normal", "Bien", "Muy bien"];

const clamp = (value: number, min = 0, max = 100) => Math.min(max, Math.max(min, value));
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const oneDecimal = (value: number) => Math.round(value * 10) / 10;

// ---------- State of a day ----------

export type DayState = {
  mood: number | null; energy: number | null; stress: number | null; body: number | null; sleep: number | null;
  count: number; confirmed: number;
};

export function dayState(checkins: Checkin[], date: string): DayState {
  const start = fromLocalTime(date);
  return averageState(checkins.filter(({ at }) => at >= start && at < start + DAY).sort((a, b) => a.at - b.at));
}

/** One state from several records, oldest first: what you said weighs more than the camera, and the last sleep wins. */
export function averageState(mine: Checkin[]): DayState {
  const average = (key: "mood" | "energy" | "stress" | "body") => {
    let sum = 0;
    let weights = 0;
    for (const checkin of mine) {
      const value = checkin[key];
      if (value === null) continue;
      const weight = checkin.confirmed ? 1 : CAMERA_WEIGHT;
      sum += value * weight;
      weights += weight;
    }
    return weights ? sum / weights : null;
  };
  return {
    mood: average("mood"), energy: average("energy"), stress: average("stress"), body: average("body"),
    sleep: mine.filter((checkin) => checkin.confirmed && checkin.sleep !== null).at(-1)?.sleep ?? null,
    count: mine.length, confirmed: mine.filter((checkin) => checkin.confirmed).length,
  };
}

// ---------- Camera ----------

/** Medians of the face movements the model measured, from 0 to 1. */
export type FaceSignals = { smile: number; frown: number; brow: number; press: number; eyesClosed: number; jawOpen: number };

/** A rough reading of an expression. It says how your face looks, not how you feel: that is why you can correct it. */
export function levelsFromFace(face: FaceSignals): Levels {
  const level = (value: number) => oneDecimal(clamp(value, 1, 5));
  return {
    mood: level(3 + 2.5 * face.smile - 2 * face.frown - face.brow),
    energy: level(3.4 + 0.8 * face.smile - 2.5 * Math.max(0, face.eyesClosed - 0.15) - Math.max(0, face.jawOpen - 0.3)),
    stress: level(2.4 + 2 * face.brow + face.press - 1.2 * face.smile),
  };
}

const CALIBRATION_READINGS = 20;
const MIN_CORRECTIONS = 3;

/** Shifts a reading by how much you usually correct the camera, once there are enough corrections. */
export function calibrate(raw: Levels, checkins: Checkin[]): Levels {
  const corrected = checkins.filter((checkin) => checkin.confirmed && checkin.raw).sort((a, b) => b.at - a.at).slice(0, CALIBRATION_READINGS);
  const adjust = (key: keyof Levels) => {
    const errors = corrected.flatMap((checkin) => checkin[key] === null ? [] : [checkin[key]! - checkin.raw![key]]);
    return oneDecimal(clamp(raw[key] + (errors.length >= MIN_CORRECTIONS ? mean(errors) : 0), 1, 5));
  };
  return { mood: adjust("mood"), energy: adjust("energy"), stress: adjust("stress") };
}

// ---------- System index ----------

export const dimensionLabels = {
  body: "Cuerpo", mind: "Mente", focus: "Enfoque", commitments: "Compromisos", balance: "Equilibrio", system: "Mejora del sistema",
} as const;
export type DimensionId = keyof typeof dimensionLabels;
/** score: 0–100, or null when there is nothing to measure yet. */
export type Dimension = { id: DimensionId; score: number | null; reason: string };
export type SystemIndex = { total: number | null; dimensions: Dimension[]; weakest: Dimension | null };

const MIN_DIMENSIONS = 3;
/** Below this, a dimension is worth a suggestion. */
const NEEDS_CARE = 65;
export const fromLevel = (level: number) => (level - 1) / 4 * 100;

export function sleepScore(hours: number) {
  return clamp(hours < 7 ? 100 - (7 - hours) * 25 : hours > 9 ? 100 - (hours - 9) * 15 : 100);
}

/** Your intervals within a day, joined when the gap between them is too short to be a break. */
function stretches(tasks: Task[], date: string, now: number): Session[] {
  const start = fromLocalTime(date);
  const joined: Session[] = [];
  for (const interval of personalIntervals(tasks, now, start)) {
    const end = Math.min(interval.end, start + DAY, now);
    if (end <= interval.start) continue;
    const last = joined.at(-1);
    if (last && interval.start - last.end < BREAK_GAP) last.end = end;
    else joined.push({ start: interval.start, end });
  }
  return joined;
}

export const isHabit = (task: Task) => habitOf(task) !== null || task.category === "personal";
/** Minutes of work in a day, without habits; time on two tasks at once counts once. */
export const workMinutes = (tasks: Task[], date: string, now: number) =>
  stretches(tasks.filter((task) => !isHabit(task)), date, now).reduce((sum, { start, end }) => sum + (end - start) / minute, 0);
const activeOn = (task: Task, date: string, now: number) => {
  const start = fromLocalTime(date);
  return (task.finishedAt !== null && task.finishedAt >= start && task.finishedAt < start + DAY) ||
    elapsed(task, now, start) - elapsed(task, now, start + DAY) >= 5 * minute;
};

export function systemIndex(tasks: Task[], checkins: Checkin[], date: string, now: number): SystemIndex {
  const state = dayState(checkins, date);
  const start = fromLocalTime(date);
  const dayTasks = tasksForDay(tasks, date, now);
  const active = dayTasks.filter((task) => activeOn(task, date, now));
  const habits = active.filter((task) => !isAgentTask(task) && isHabit(task));
  const blocks = stretches(tasks.filter((task) => !isHabit(task)), date, now).map(({ start: from, end }) => (end - from) / minute);
  const work = blocks.reduce((sum, value) => sum + value, 0);
  const dimensions: Dimension[] = [];
  const add = (id: DimensionId, score: number | null, reason: string) =>
    dimensions.push({ id, score: score === null ? null : Math.round(clamp(score)), reason: reason.charAt(0).toLocaleUpperCase("es") + reason.slice(1) });

  const exercised = habits.some((task) => habitOf(task) === "exercise");
  const bodyParts = [
    ...(state.energy === null ? [] : [fromLevel(state.energy)]), ...(state.body === null ? [] : [fromLevel(state.body)]),
    ...(state.sleep === null ? [] : [sleepScore(state.sleep)]), ...(exercised ? [100] : []),
  ];
  add("body", bodyParts.length ? mean(bodyParts) : null, [
    state.sleep !== null && "Dormiste " + state.sleep.toLocaleString("es-CO") + " h",
    state.energy !== null && "energía " + oneDecimal(state.energy).toLocaleString("es-CO") + " de 5",
    state.body !== null && "cuerpo " + oneDecimal(state.body).toLocaleString("es-CO") + " de 5",
    exercised && "hiciste ejercicio",
  ].filter(Boolean).join(", ") || "Dile a Pulso cómo dormiste y cómo está tu energía.");

  const mindParts = [...(state.mood === null ? [] : [fromLevel(state.mood)]), ...(state.stress === null ? [] : [100 - fromLevel(state.stress)])];
  add("mind", mindParts.length ? mean(mindParts) : null, [
    state.mood !== null && "Ánimo " + oneDecimal(state.mood).toLocaleString("es-CO") + " de 5",
    state.stress !== null && "estrés " + oneDecimal(state.stress).toLocaleString("es-CO") + " de 5",
  ].filter(Boolean).join(", ") || "Falta registrar tu ánimo y tu estrés.");

  const deep = blocks.filter((value) => value >= BLOCK_MINUTES).reduce((sum, value) => sum + value, 0);
  add("focus", work >= 30 ? deep / work * 100 : null, work >= 30
    ? durationLabel(Math.round(deep)) + " de " + durationLabel(Math.round(work)) + " en bloques de " + BLOCK_MINUTES + " min o más"
    : "Hace falta media hora de trabajo con cronómetro.");

  const due = dayTasks.filter((task) => task.goal !== null && task.goal >= start && task.goal < start + DAY && (task.goal <= now || task.finishedAt !== null));
  const kept = due.filter((task) => task.finishedAt !== null && task.finishedAt <= task.goal!).length;
  const late = due.filter((task) => task.finishedAt !== null && task.finishedAt > task.goal!).length;
  add("commitments", due.length ? (kept + late / 2) / due.length * 100 : null,
    due.length ? kept + " de " + due.length + (due.length === 1 ? " meta cumplida" : " metas cumplidas") + " a tiempo" : "Sin horas meta vencidas todavía.");

  const longest = Math.max(0, ...blocks);
  const measured = work >= 30 || habits.length > 0;
  const over = Math.max(0, work - OVERLOAD_MINUTES);
  add("balance", measured ? 100 - over / 3 - (longest > LONG_STRETCH ? 25 : 0) - (habits.length ? 0 : 25) : null, measured ? [
    habits.length ? "Hiciste algo para ti" : "Aún nada para ti",
    longest > LONG_STRETCH && durationLabel(Math.round(longest)) + " seguidas sin pausa",
    over > 0 && durationLabel(Math.round(over)) + " por encima de 8 h",
  ].filter(Boolean).join(", ") : "Se mide cuando hay trabajo o hábitos registrados.");

  const improving = active.filter((task) => task.quality || task.category === "planning" ||
    rewardReason({ ...task, reward: "auto", category: "focus" }) !== null || isAgentTask(task));
  add("system", active.length ? [30, 75, 100][Math.min(2, improving.length)] : null, active.length
    ? improving.length ? improving.length + (improving.length === 1 ? " acción" : " acciones") + " de revisar, mejorar, planear o delegar" : "Nada que mejore tu forma de trabajar todavía"
    : "Se mide cuando hay actividad en el día.");

  const scored = dimensions.filter((item): item is Dimension & { score: number } => item.score !== null);
  const weakest = scored.length ? scored.reduce((low, item) => item.score < low.score ? item : low) : null;
  return {
    total: scored.length >= MIN_DIMENSIONS ? Math.round(mean(scored.map(({ score }) => score))) : null,
    dimensions, weakest: weakest && weakest.score < NEEDS_CARE ? weakest : null,
  };
}

/** One small change on the weakest part of the system, using today's own tasks when it can. */
export function leverage(index: SystemIndex, tasks: Task[], date: string, now: number): { title: string; detail: string; taskId: string | null } | null {
  if (!index.weakest) return null;
  const open = tasksForDay(tasks, date, now).filter((task) => task.finishedAt === null && !isAgentTask(task));
  const byEffort = [...open].sort((a, b) => (a.effort ?? 60) - (b.effort ?? 60));
  const light = byEffort.find((task) => task.category === "admin" || (task.effort ?? 60) <= 30);
  const habit = open.find(isHabit);
  const task = (found: Task | undefined) => found ? " Tienes «" + found.title + "»." : "";
  switch (index.weakest.id) {
    case "body": return { title: "Cuida primero tu energía", detail: "Haz una pausa de 10 minutos, toma agua y camina. Después sigue con algo ligero." + task(light), taskId: light?.id ?? null };
    case "mind": return { title: "Baja la presión antes de exigirte más", detail: "Elige una sola cosa que haga valer el día y mueve el resto." + task(light), taskId: light?.id ?? null };
    case "focus": return { title: "Protege un bloque de " + BLOCK_MINUTES + " minutos", detail: "Una sola tarea, sin notificaciones. Estás repartiendo tu atención en trozos cortos.", taskId: null };
    case "commitments": return { title: "Renegocia lo que no va a caber", detail: "Mueve o delega una meta ahora: una promesa ajustada vale más que una incumplida.", taskId: null };
    case "balance": return { title: "Haz algo para ti hoy", detail: "El descanso sostiene lo que produces mañana." + task(habit), taskId: habit?.id ?? null };
    case "system": return { title: "Mejora una causa, no solo un resultado", detail: "Dedica 15 minutos a revisar, crear una plantilla o delegar algo que repites.", taskId: null };
  }
}

// ---------- Points ----------

export type BonusPoints = { id: string; at: number; label: string; points: number };
export const bonusRules = { checkin: 5, sleep: 10, balanced: 15 };
export const BALANCED_SCORE = 70;

/** Points for looking after yourself, only from what you confirmed. Derived from the records, like the task points. */
export function wellbeingPoints(tasks: Task[], checkins: Checkin[], now: number): BonusPoints[] {
  const confirmed = checkins.filter((checkin) => checkin.confirmed);
  const today = dayKey(now);
  return [...new Set(confirmed.map(({ at }) => dayKey(at)))].sort().reverse().flatMap((date) => {
    const at = fromLocalTime(date) + 12 * hour;
    const earned: BonusPoints[] = [{ id: "checkin:" + date, at, label: "Registraste cómo estabas", points: bonusRules.checkin }];
    if ((dayState(confirmed, date).sleep ?? 0) >= 7) earned.push({ id: "sleep:" + date, at, label: "Dormiste 7 h o más", points: bonusRules.sleep });
    // A day is only balanced once it is over.
    if (date < today && (systemIndex(tasks, confirmed, date, now).total ?? 0) >= BALANCED_SCORE) {
      earned.push({ id: "balanced:" + date, at, label: "Día en equilibrio", points: bonusRules.balanced });
    }
    return earned;
  });
}

export function pointsBalance(tasks: Task[], wellbeing: Wellbeing | undefined, bonus: BonusPoints[]) {
  const fromTasks = rewardsIn(tasks, { start: -Infinity, end: Infinity }).points;
  const fromWellbeing = bonus.reduce((sum, { points }) => sum + points, 0);
  const spent = live(wellbeing, "redemptions").reduce((sum, { cost }) => sum + cost, 0);
  return { fromTasks, fromWellbeing, spent, available: fromTasks + fromWellbeing - spent };
}

// ---------- Notifications ----------

export type Nudge = { id: string; title: string; body: string };

/** How long you have been working without a break, in minutes; 0 when you are not timing anything. */
export function currentStretch(tasks: Task[], now: number) {
  const last = stretches(tasks.filter((task) => !isHabit(task)), dayKey(now), now).at(-1);
  return last && last.end >= now - minute ? (now - last.start) / minute : 0;
}

/** What is worth interrupting you for right now. Each id is sent once. hours: [from, to). */
export function nudgesFor(tasks: Task[], checkins: Checkin[], now: number, { from, to, camera }: { from: number; to: number; camera: boolean }): Nudge[] {
  const today = dayKey(now);
  const currentHour = Math.floor((now - fromLocalTime(today)) / hour);
  if (currentHour < from || currentHour >= to) return [];
  const nudges: Nudge[] = [];
  const state = dayState(checkins, today);
  const latest = checkins.reduce<Checkin | null>((last, item) => !last || item.at > last.at ? item : last, null);
  const recent = latest !== null && now - latest.at < hour ? latest : null;

  if (state.sleep === null && currentHour < 12) {
    nudges.push({ id: "sleep:" + today, title: "¿Cuántas horas dormiste?", body: "Tu sueño explica buena parte del día. Regístralo en un toque." });
  } else if (!recent && !camera) {
    nudges.push({ id: "checkin:" + today + ":" + currentHour, title: "¿Cómo vas?", body: "Registra tu ánimo, tu energía y tu estrés." });
  }
  if (recent?.energy != null && recent.energy <= 2) {
    nudges.push({ id: "energy:" + recent.id, title: "Tu energía está baja", body: "Haz una pausa de 10 minutos o pasa a algo ligero antes de seguir." });
  } else if (recent?.stress != null && recent.stress >= 4) {
    nudges.push({ id: "stress:" + recent.id, title: "Hay bastante tensión", body: "Respira dos minutos y elige una sola cosa para la próxima hora." });
  }
  const stretch = currentStretch(tasks, now);
  if (stretch >= LONG_STRETCH) {
    const started = Math.round(now / minute - stretch);
    nudges.push({
      id: "break:" + started + ":" + Math.floor(stretch / LONG_STRETCH), title: "Llevas " + durationLabel(Math.floor(stretch)) + " sin parar",
      body: "Levántate cinco minutos. Descansar también cuenta como avanzar.",
    });
  }
  for (const task of tasks) {
    if (task.goal === null || task.finishedAt !== null || task.goal < now || task.goal - now > 15 * minute) continue;
    nudges.push({ id: "goal:" + task.id + ":" + task.goal, title: "Meta a las " + clockTime(task.goal), body: task.title });
  }
  if (currentHour === to - 1) {
    const index = systemIndex(tasks, checkins, today, now);
    if (index.total !== null) {
      nudges.push({
        id: "close:" + today, title: "Tu día como sistema: " + index.total + " de 100",
        body: index.weakest ? "Lo que más puede mejorar: " + dimensionLabels[index.weakest.id].toLocaleLowerCase("es") + "." : "Cierras el día en equilibrio.",
      });
    }
  }
  return nudges;
}

// ---------- For ChatGPT and Claude ----------

const levelText = (value: number | null) => value === null ? null : oneDecimal(value);

export function wellbeingPayload(tasks: Task[], wellbeing: Wellbeing | undefined, now: number, findings?: Findings) {
  const checkins = live(wellbeing, "checkins");
  const today = dayKey(now);
  const index = systemIndex(tasks, checkins, today, now);
  const days = Array.from({ length: 14 }, (_, offset) => shiftDay(today, -offset)).flatMap((date) => {
    const state = dayState(checkins, date);
    return state.count ? [{
      fecha: date, animo: levelText(state.mood), energia: levelText(state.energy), estres: levelText(state.stress), cuerpo: levelText(state.body),
      horasDeSueno: state.sleep, registrosConfirmados: state.confirmed, lecturasDeCamaraSinConfirmar: state.count - state.confirmed,
    }] : [];
  });
  return {
    nota: "Escalas de 1 a 5 (estrés: 5 es mucho). Las lecturas de cámara sin confirmar son estimaciones débiles de la expresión, no un diagnóstico.",
    indiceSistemicoHoy: {
      total: index.total,
      dimensiones: index.dimensions.map(({ id, score, reason }) => ({ nombre: dimensionLabels[id], puntaje: score, porQue: reason })),
    },
    ultimosDias: days,
    notasRecientes: checkins.filter(({ note }) => note).slice(-8).map(({ at, note }) => ({ cuando: dayKey(at) + " " + clockTime(at), nota: note })),
    loQueSabesDelUsuario: live(wellbeing, "memories").map(({ area, text }) => ({ area, dato: text })),
    ...(findings ? { habitos: findings.factors.filter(({ kind }) => kind === "habit").map(({ label, frequency }) => ({ nombre: label, vecesPorSemana: oneDecimal(frequency?.recentPerWeek ?? 0) })) } : {}),
  };
}
