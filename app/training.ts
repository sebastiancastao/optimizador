import { DAY } from "./day";
import { type Exercise, livePlans, type Meal, type Plans, type Walk, type Workout } from "./plans";
import { dayKey, fromLocalTime } from "./tasks";

// What you burned training and walking, and what you ate, day by day. Only what was written down:
// what the body burns at rest is not included, so burned minus eaten is not a balance.

export type EnergyDay = {
  date: string; workouts: Workout[]; walk: Walk | null; meals: Meal[];
  /** Kilocalories. null: nothing written down, which is not the same as zero. */
  exercise: number | null; walking: number | null; burned: number | null; eaten: number | null; protein: number | null;
  /** Meals without calories: the total eaten is at least this much. */
  unknownMeals: number;
  empty: boolean;
};

const sum = (values: (number | null)[]) => {
  const known = values.filter((value) => value !== null);
  return known.length ? known.reduce((total, value) => total + value, 0) : null;
};

/** The total of the workout when it is known; otherwise, what its exercises add up to. */
export const workoutKcal = (workout: Pick<Workout, "kcal" | "exercises">) => workout.kcal ?? sum(workout.exercises.map(({ kcal }) => kcal));

export function energyDay(plans: Plans | null | undefined, date: string): EnergyDay {
  const ofDay = <T extends { at: number }>(items: T[]) => items.filter(({ at }) => dayKey(at) === date);
  const workouts = ofDay(livePlans(plans, "workouts"));
  const meals = ofDay(livePlans(plans, "meals"));
  const walk = livePlans(plans, "walks").find(({ id }) => id === date) ?? null;
  const exercise = sum(workouts.map(workoutKcal));
  const walking = walk?.kcal ?? null;
  return {
    date, workouts, walk, meals, exercise, walking, burned: sum([exercise, walking]),
    eaten: sum(meals.map(({ kcal }) => kcal)), protein: sum(meals.map(({ protein }) => protein)),
    unknownMeals: meals.filter(({ kcal }) => kcal === null).length,
    empty: !workouts.length && !walk && !meals.length,
  };
}

/** The last days up to today, newest first. */
export function recentDays(plans: Plans | null | undefined, now: number, days: number) {
  const noon = fromLocalTime(dayKey(now), "12:00");
  return Array.from({ length: days }, (_, index) => energyDay(plans, dayKey(noon - index * DAY)));
}

const decimal = (value: number) => value.toLocaleString("es-CO", { maximumFractionDigits: 2 });
/** «Sentadilla · 4 × 10 · 60 kg · 120 kcal», with only what is known. */
export function exerciseText({ name, sets, reps, load, minutes, kcal }: Exercise) {
  const volume = sets && reps ? sets + " × " + reps : sets ? sets + (sets === 1 ? " serie" : " series") : reps ? reps + " rep." : null;
  return [name, volume, load ? decimal(load) + " kg" : null, minutes ? minutes + " min" : null, kcal !== null ? decimal(kcal) + " kcal" : null].filter(Boolean).join(" · ");
}

/** For Claude through the MCP server. */
export function energyDayPayload(day: EnergyDay) {
  return {
    fecha: day.date, kcalEjercicio: day.exercise, kcalCaminando: day.walking, kcalQuemadas: day.burned, kcalConsumidas: day.eaten, proteinaG: day.protein,
    ...(day.unknownMeals ? { comidasSinCalorias: day.unknownMeals } : {}),
    nota: "null es sin registrar. Lo quemado no incluye el gasto en reposo.",
    entrenamientos: day.workouts.map((workout) => ({
      id: workout.id, nombre: workout.name || null, kcal: workoutKcal(workout), nota: workout.note || undefined,
      ejercicios: workout.exercises.map(({ name, sets, reps, load, minutes, kcal }) => ({ nombre: name, series: sets, repeticiones: reps, pesoKg: load, minutos: minutes, kcal })),
    })),
    caminata: day.walk && { kcal: day.walk.kcal, minutos: day.walk.minutes, pasos: day.walk.steps },
    consumo: day.meals.map(({ id, name, kcal, protein }) => ({ id, nombre: name || null, kcal, proteinaG: protein })),
  };
}
