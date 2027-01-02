import { DAY } from "./day";
import { changeLabel, effectLabels, type EffectId, type Findings, habitOf, isClear } from "./patterns";
import { type BodyProfile, type Measure, type MeasureKey } from "./plans";
import { dayKey, elapsed, fromLocalTime, type Task } from "./tasks";

// Your measurements over time and how they fit with your exercise, energy and work. Estimates for adults, not a diagnosis.

export const measureInfo: Record<MeasureKey, { label: string; unit: string }> = {
  weight: { label: "Peso", unit: "kg" }, waist: { label: "Cintura", unit: "cm" }, fat: { label: "Grasa corporal", unit: "%" }, hip: { label: "Cadera", unit: "cm" }, neck: { label: "Cuello", unit: "cm" },
  chest: { label: "Pecho", unit: "cm" }, arm: { label: "Brazo", unit: "cm" }, thigh: { label: "Muslo", unit: "cm" }, pulse: { label: "Pulso en reposo", unit: "lpm" },
};
export const measureKeys = Object.keys(measureInfo) as MeasureKey[];
/** What the World Health Organization recommends for adults: at least 150 minutes of moderate activity a week. */
export const WEEKLY_EXERCISE = 150;
const TREND_DAYS = 42;
const MIN_POINTS = 3;
const MIN_SPAN = 7 * DAY;
const minute = 60_000;

export type Trend = {
  points: { at: number; value: number }[]; latest: number; change: number;
  /** Change per week over the last six weeks, and its margin (95 %). null without enough records. */
  perWeek: number | null; margin: number;
  /** The change is larger than its margin. */
  clear: boolean;
};

export function trendOf(measures: Measure[], key: MeasureKey): Trend | null {
  const points = measures.flatMap((item) => item[key] === null ? [] : [{ at: item.at, value: item[key]! }]).sort((a, b) => a.at - b.at);
  const last = points.at(-1);
  if (!last) return null;
  const base: Trend = { points, latest: last.value, change: last.value - points[0].value, perWeek: null, margin: 0, clear: false };
  const recent = points.filter(({ at }) => at > last.at - TREND_DAYS * DAY).map(({ at, value }) => ({ x: (at - last.at) / (7 * DAY), y: value }));
  if (recent.length < MIN_POINTS || last.at - points[points.length - recent.length].at < MIN_SPAN) return base;
  const meanX = recent.reduce((sum, { x }) => sum + x, 0) / recent.length;
  const meanY = recent.reduce((sum, { y }) => sum + y, 0) / recent.length;
  const spread = recent.reduce((sum, { x }) => sum + (x - meanX) ** 2, 0);
  const slope = recent.reduce((sum, { x, y }) => sum + (x - meanX) * (y - meanY), 0) / spread;
  const residual = recent.reduce((sum, { x, y }) => sum + (y - meanY - slope * (x - meanX)) ** 2, 0) / (recent.length - 2);
  // Student's t for 95 %: with few records the margin is much wider.
  const t = [12.7, 4.3, 3.18, 2.78, 2.57, 2.45, 2.36, 2.31, 2.26, 2.23][recent.length - 3] ?? 2.1;
  const margin = t * Math.sqrt(residual / spread);
  return { ...base, perWeek: slope, margin, clear: Math.abs(slope) > margin && Math.abs(slope) > 0.02 };
}

/** The US Navy formula: fat from the tape measure. Off by 3 to 4 points for many people. */
export function navyFat({ waist, neck, hip }: Pick<Measure, "waist" | "neck" | "hip">, { height, sex }: Pick<BodyProfile, "height" | "sex">) {
  if (!height || !sex || waist === null || neck === null || (sex === "female" && hip === null)) return null;
  const girth = sex === "male" ? waist - neck : waist + hip! - neck;
  if (girth <= 0) return null;
  const density = sex === "male" ? 1.0324 - 0.19077 * Math.log10(girth) + 0.15456 * Math.log10(height) : 1.29579 - 0.35004 * Math.log10(girth) + 0.221 * Math.log10(height);
  const fat = 495 / density - 450;
  return fat >= 2 && fat <= 75 ? Math.round(fat * 10) / 10 : null;
}

/** What the body burns in 24 hours of complete rest. low and high: the usual error of the formulas, 10 %. */
export type Resting = { kcal: number; low: number; high: number; formula: "katch" | "mifflin" };
export const ageOn = (birth: string, date: string) => Number(date.slice(0, 4)) - Number(birth.slice(0, 4)) - (date.slice(5) < birth.slice(5) ? 1 : 0);

/**
 * Katch-McArdle with a measured body fat; otherwise Mifflin-St Jeor, which needs the age. Fat from the tape is the last choice: it can be 4 points off.
 * missing: what to add to get it, in words.
 */
export function restingEnergy({ weight, fat, fatSource }: { weight: number | null; fat: number | null; fatSource: Fitness["fatSource"] }, profile: BodyProfile | null, date: string): { resting: Resting | null; missing: string | null } {
  const age = profile?.birth ? ageOn(profile.birth, date) : null;
  if (age !== null && age < 18) return { resting: null, missing: "una fórmula para tu edad: estas son para adultos" };
  if (weight === null) return { resting: null, missing: "tu peso" };
  const katch = fat === null ? null : 370 + 21.6 * weight * (1 - fat / 100);
  const mifflin = age !== null && profile?.height && profile.sex ? 10 * weight + 6.25 * profile.height - 5 * age + (profile.sex === "male" ? 5 : -161) : null;
  const formula = katch !== null && (fatSource === "measured" || mifflin === null) ? "katch" : "mifflin";
  const value = formula === "katch" ? katch : mifflin;
  if (value === null) return { resting: null, missing: [!profile?.height && "tu estatura", !profile?.sex && "tu sexo", age === null && "tu fecha de nacimiento"].filter(Boolean).join(", ") };
  const ten = (number: number) => Math.round(number / 10) * 10;
  return { resting: { kcal: ten(value), low: ten(value * 0.9), high: ten(value * 1.1), formula }, missing: null };
}

export type Insight = { id: string; tone: "positive" | "warning" | "neutral"; title: string; detail: string };
export type Fitness = {
  trends: Partial<Record<MeasureKey, Trend>>;
  bmi: number | null; waistToHeight: number | null; fat: number | null; fatSource: "measured" | "tape" | null; lean: number | null;
  resting: Resting | null; restingMissing: string | null;
  /** Minutes of exercise by week, oldest first; the last one is the seven days up to today. */
  exercise: { start: string; minutes: number }[];
  goal: { remaining: number; from: number | null; to: number | null; expected: number | null } | null;
  insights: Insight[];
};

const one = (value: number) => (Math.round(value * 10) / 10).toLocaleString("es-CO");
const EXERCISE_WEEKS = 8;
const LOW_BMI = 18.5;

export function fitness(measures: Measure[], profile: BodyProfile | null, tasks: Task[], findings: Findings | null, now: number): Fitness {
  const trends = Object.fromEntries(measureKeys.flatMap((key) => { const trend = trendOf(measures, key); return trend ? [[key, trend]] : []; })) as Fitness["trends"];
  const latest = (key: MeasureKey) => trends[key]?.latest ?? null;
  const [weight, waist, height] = [latest("weight"), latest("waist"), profile?.height ?? null];
  const bmi = weight !== null && height ? weight / (height / 100) ** 2 : null;
  const waistToHeight = waist !== null && height ? waist / height : null;
  const tape = profile ? navyFat({ waist, neck: latest("neck"), hip: latest("hip") }, profile) : null;
  const fat = latest("fat") ?? tape;
  const end = fromLocalTime(dayKey(now)) + DAY;
  const training = tasks.filter((task) => habitOf(task) === "exercise");
  const exercise = Array.from({ length: EXERCISE_WEEKS }, (_, index) => {
    const start = end - (EXERCISE_WEEKS - index) * 7 * DAY;
    return { start: dayKey(start + DAY / 2), minutes: Math.round(training.reduce((sum, task) => sum + elapsed(task, now, start) - elapsed(task, now, start + 7 * DAY), 0) / minute) };
  });

  const insights: Insight[] = [];
  const say = (id: string, tone: Insight["tone"], title: string, detail: string) => insights.push({ id, tone, title, detail });
  const { weight: weightTrend, waist: waistTrend, pulse: pulseTrend } = trends;
  const goalBmi = profile?.goalWeight && height ? profile.goalWeight / (height / 100) ** 2 : null;
  let goal: Fitness["goal"] = null;
  if (profile?.goalWeight && weight !== null && weightTrend) {
    const remaining = profile.goalWeight - weight;
    goal = { remaining, from: null, to: null, expected: null };
    const { perWeek, margin, clear, points } = weightTrend;
    const unsafe = goalBmi !== null && goalBmi < LOW_BMI;
    if (unsafe) say("goal-low", "warning", "Revisa tu peso objetivo", "Queda por debajo de lo que se considera saludable para tu estatura. Pulso no lo proyecta: háblalo con un profesional de la salud.");
    else if (perWeek !== null && clear && Math.abs(remaining) >= 0.5 && Math.sign(perWeek) === Math.sign(remaining)) {
      const at = (rate: number) => points.at(-1)!.at + Math.abs(remaining / rate) * 7 * DAY;
      const slow = Math.abs(perWeek) - margin;
      goal = { remaining, from: at(Math.abs(perWeek) + margin), expected: at(perWeek), to: slow > 0.02 ? at(slow) : null };
    }
  }
  if (bmi !== null && bmi < LOW_BMI) say("bmi-low", "warning", "Tu peso está bajo para tu estatura", "Tu índice de masa corporal es " + one(bmi) + ". Conviene consultarlo con un profesional de la salud.");
  if (weightTrend?.perWeek != null && weightTrend.clear && weight !== null) {
    const rate = weightTrend.perWeek;
    if (rate < -weight * 0.01) say("fast-loss", "warning", "Estás bajando muy rápido", "Pierdes " + one(-rate) + " kg por semana, más del 1 % de tu peso. A ese ritmo se pierde también músculo y energía: afloja o consúltalo.");
    if (waistTrend?.perWeek != null && waistTrend.clear && waistTrend.perWeek < 0 && rate > 0) say("recomposition", "positive", "Subes de peso y baja tu cintura", "Suele indicar que ganas músculo y pierdes grasa. La báscula sola no lo muestra.");
  } else if (weightTrend?.perWeek != null && waistTrend?.perWeek != null && waistTrend.clear && waistTrend.perWeek < 0) {
    say("recomposition", "positive", "Tu cintura baja aunque tu peso no cambie", one(-waistTrend.perWeek) + " cm menos por semana. Vas bien: la báscula no lo muestra.");
  }
  if (waistToHeight !== null) say("waist", waistToHeight >= 0.5 ? "warning" : "positive", waistToHeight >= 0.5 ? "Tu cintura mide la mitad de tu estatura o más" : "Tu cintura está en un buen rango",
    "Relación de " + (Math.round(waistToHeight * 100) / 100).toLocaleString("es-CO") + ". Por debajo de 0,5 se asocia con menor riesgo para el corazón, y dice más que el peso.");
  if (pulseTrend?.perWeek != null && pulseTrend.clear) say("pulse", pulseTrend.perWeek < 0 ? "positive" : "neutral", pulseTrend.perWeek < 0 ? "Tu pulso en reposo baja" : "Tu pulso en reposo sube",
    pulseTrend.perWeek < 0 ? "Suele ser señal de mejor condición física." : "Puede venir de cansancio, estrés, poco sueño o café. Compáralo con tus registros de bienestar.");
  const lastMonth = exercise.slice(-4);
  const average = Math.round(lastMonth.reduce((sum, { minutes }) => sum + minutes, 0) / lastMonth.length);
  if (training.length) say("exercise", average >= WEEKLY_EXERCISE ? "positive" : "neutral", average >= WEEKLY_EXERCISE ? "Cumples el ejercicio recomendado" : "Te faltan unos " + (WEEKLY_EXERCISE - average) + " minutos de ejercicio por semana",
    "Promedias " + average + " min por semana en el último mes. La OMS recomienda al menos " + WEEKLY_EXERCISE + ".");
  const factor = findings?.factors.find(({ kind, taskIds }) => kind === "habit" && taskIds.some((id) => training.some((task) => task.id === id)));
  if (factor) for (const id of ["energy", "mood", "sameDay", "nextDay", "completed"] as EffectId[]) {
    const effect = factor.effects[id];
    if (isClear(effect)) say("effect-" + id, effect.change > 0 ? "positive" : "neutral", effectLabels[id] + ": " + changeLabel(effect) + " con ejercicio", "Compara " + effect.daysWith + " días con ejercicio y " + effect.daysWithout + " sin él. Es una relación en tu historial, no una prueba de causa.");
  }
  const lastAt = Math.max(0, ...measures.map(({ at }) => at));
  if (lastAt && now - lastAt > 10 * DAY) say("stale", "neutral", "Hace " + Math.floor((now - lastAt) / DAY) + " días que no te mides", "Una vez por semana, a la misma hora y en ayunas, basta para ver la tendencia.");
  const order = { warning: 0, positive: 1, neutral: 2 };
  const fatSource = latest("fat") !== null ? "measured" : tape !== null ? "tape" : null;
  const { resting, missing } = restingEnergy({ weight, fat, fatSource }, profile, dayKey(now));
  return {
    trends, bmi, waistToHeight, fat, fatSource, resting, restingMissing: missing, lean: weight !== null && fat !== null ? weight * (1 - fat / 100) : null,
    exercise, goal, insights: insights.sort((a, b) => order[a.tone] - order[b.tone]),
  };
}

/** For Claude through the MCP server. */
export function fitnessPayload(data: Fitness, profile: BodyProfile | null) {
  const round = (value: number | null) => value === null ? null : Math.round(value * 100) / 100;
  return {
    nota: "Estimaciones para adultos, no un diagnóstico. No propongas dietas extremas ni bajar de un peso saludable.",
    perfil: profile && { estaturaCm: profile.height, sexo: profile.sex && { female: "mujer", male: "hombre" }[profile.sex], pesoObjetivoKg: profile.goalWeight, fechaDeNacimiento: profile.birth },
    medidas: Object.fromEntries(measureKeys.flatMap((key) => { const trend = data.trends[key]; return trend ? [[measureInfo[key].label + " (" + measureInfo[key].unit + ")", {
      ultima: trend.latest, fecha: dayKey(trend.points.at(-1)!.at), registros: trend.points.length, cambioTotal: round(trend.change), cambioPorSemana: round(trend.perWeek), tendenciaClara: trend.clear,
    }]] : []; })),
    indiceDeMasaCorporal: round(data.bmi), cinturaEntreEstatura: round(data.waistToHeight), grasaCorporal: data.fat, origenDeLaGrasa: data.fatSource && { measured: "medida", tape: "estimada con cinta métrica" }[data.fatSource], masaMagraKg: round(data.lean),
    gastoEnReposo: data.resting ? {
      kcalAlDia: data.resting.kcal, entre: [data.resting.low, data.resting.high], formula: data.resting.formula === "katch" ? "Katch-McArdle, con la grasa corporal" : "Mifflin-St Jeor, con peso, estatura, edad y sexo",
      nota: "Estimación de 24 h de reposo total, con el último peso registrado. El error habitual es de un 10 %.",
    } : { kcalAlDia: null, falta: data.restingMissing },
    minutosDeEjercicioPorSemana: data.exercise, llegadaAlObjetivo: data.goal?.expected ? { antes: dayKey(data.goal.from!), probable: dayKey(data.goal.expected), despues: data.goal.to && data.goal.to < 8.64e15 ? dayKey(data.goal.to) : null } : null,
    lecturas: data.insights.map(({ title, detail }) => title + ". " + detail),
  };
}
