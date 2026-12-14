import { strict as assert } from "node:assert";
import { test } from "node:test";
import { habitOf, isClear, MIN_DAYS, patternsPayload, systemFindings } from "../app/patterns";
import { systemPayload } from "../app/system";
import { dayKey, fromLocalTime, newTask, type Task } from "../app/tasks";

const minute = 60_000;
const day = 86_400_000;
const now = fromLocalTime("2026-12-14", "08:00");
const midnight = fromLocalTime("2026-12-14");

function timed(id: string, title: string, category: Task["category"], start: number, minutes: number, extra: Partial<Task> = {}): Task {
  return {
    ...newTask({ title, description: "", category, recurring: false, goal: null, effort: null }, start, id),
    startedAt: start, finishedAt: start + minutes * minute, sessions: [{ start, end: start + minutes * minute }], ...extra,
  };
}

/** 40 days: exercise at 6:30 on even days. Work is 5 h on those days, 3 h on the others. */
function history() {
  const tasks: Task[] = [];
  for (let index = 1; index <= 40; index++) {
    const date = midnight - index * day;
    const key = dayKey(date + 3_600_000);
    const exercised = index % 2 === 0;
    if (exercised) tasks.push(timed("gym-" + index, "Gimnasio", "personal", fromLocalTime(key, "06:30"), 60));
    tasks.push(timed("work-" + index, "Propuesta " + index, "focus", fromLocalTime(key, "09:00"), exercised ? 300 : 180));
  }
  return tasks;
}

test("recognizes life habits but not work that shares their words", () => {
  const base = { description: "", recurring: false, goal: null, effort: null };
  assert.equal(habitOf(newTask({ ...base, title: "Gimnasio", category: "personal" }, now, "a")), "exercise");
  assert.equal(habitOf(newTask({ ...base, title: "Correr 5 km", category: "focus" }, now, "b")), "exercise");
  assert.equal(habitOf(newTask({ ...base, title: "Informe del ejercicio fiscal", category: "admin" }, now, "c")), null);
  assert.equal(habitOf({ ...newTask({ ...base, title: "Yoga", category: "personal" }, now, "d"), execution: "agent" }), null);
});

test("measures how often, when and with what effect a habit is done, and proposes a systemic action", () => {
  const findings = systemFindings(history(), now);
  const exercise = findings.factors.find(({ id }) => id === "habit:exercise")!;
  assert.ok(exercise);
  assert.equal(exercise.frequency!.days, 20);
  assert.equal(exercise.frequency!.usualStart, 6 * 60 + 30);
  assert.ok(Math.abs(exercise.frequency!.perWeek - 20 / (findings.windowDays / 7)) < 1e-9);

  const sameDay = exercise.effects.sameDay!;
  assert.equal(sameDay.daysWith, 20);
  assert.equal(sameDay.daysWithout, 20);
  assert.equal(Math.round(sameDay.with), 300);
  assert.equal(Math.round(sameDay.without), 180);
  assert.ok(isClear(sameDay));
  // The day after exercise is a day without it here, so the next day has less work.
  assert.ok(exercise.effects.nextDay!.change! < 0);
  assert.equal(exercise.main, "sameDay");
  assert.equal(exercise.confidence, "alta");

  const action = findings.actions.find(({ factorId }) => factorId === "habit:exercise")!;
  assert.equal(action.tone, "positive");
  assert.match(action.detail, /\+67 %/);
  assert.match(action.detail, /06:30/);
  assert.equal(findings.actions[0].factorId, "habit:exercise");
  assert.ok(findings.habitsFound);
});

test("does not claim an effect without enough days on both sides", () => {
  const tasks = history().filter((task) => !task.id.startsWith("gym-") || ["gym-2", "gym-4"].includes(task.id));
  const exercise = systemFindings(tasks, now).factors.find(({ id }) => id === "habit:exercise")!;
  assert.ok(exercise.effects.sameDay!.daysWith < MIN_DAYS);
  assert.equal(exercise.main, null);
  assert.equal(exercise.confidence, "insuficiente");
  const actions = systemFindings(tasks, now).actions.filter(({ factorId }) => factorId === "habit:exercise");
  assert.ok(actions.every(({ tone }) => tone !== "positive"));
});

test("suggests tracking habits when none are recorded, and today does not count", () => {
  const work = history().filter((task) => task.id.startsWith("work-"));
  const findings = systemFindings([...work, timed("today", "Propuesta hoy", "focus", now - 60 * minute, 30)], now);
  assert.equal(findings.habitsFound, false);
  assert.ok(findings.actions.some(({ id }) => id === "habits:start"));
  assert.equal(findings.workDays, 40);
});

test("sends the patterns to the AI in a compact form", () => {
  const findings = systemFindings(history(), now);
  const data = systemPayload([], 0, "últimos 30 días", now, patternsPayload(findings));
  const exercise = data.patrones!.factores.find(({ nombre }) => nombre === "Ejercicio")!;
  assert.equal(exercise.frecuencia!.horaHabitual, "06:30");
  assert.equal(exercise.efectos["Trabajo ese día"].claro, true);
  assert.ok(JSON.stringify(data).length < 20_000);
});
