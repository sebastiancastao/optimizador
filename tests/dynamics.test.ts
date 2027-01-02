import { strict as assert } from "node:assert";
import { test } from "node:test";
import { type Checkin, newCheckin } from "../app/checkins";
import { shiftDay } from "../app/day";
import { advise, correlation, dynamics, dynamicsPayload } from "../app/dynamics";
import { systemFindings } from "../app/patterns";
import { fromLocalTime, newTask, type Task } from "../app/tasks";

const minute = 60_000;
const today = "2026-12-14";
const now = fromLocalTime(today, "15:00");
const done = (id: string, start: number, minutes: number, extra: Partial<Task> = {}): Task => ({
  ...newTask({ title: "Trabajo " + id, category: "focus", description: "", goal: null, effort: null, recurring: false }, start, id),
  startedAt: start, finishedAt: start + minutes * minute, sessions: [{ start, end: start + minutes * minute }], ...extra,
});
const past = (days: number) => shiftDay(today, -days);
/** 20 days where energy follows sleep and long blocks follow energy. */
const history = Array.from({ length: 20 }, (_, index) => {
  const date = past(index + 1);
  const rested = index % 2 === 0;
  const checkin: Checkin = newCheckin("manual", { sleep: (rested ? 8 : 5) + index % 3 / 10, energy: rested ? 5 : 2, mood: 3, stress: 3 }, fromLocalTime(date, "08:00"));
  const tasks = rested ? [done("d" + index, fromLocalTime(date, "09:00"), 60)]
    : [0, 1, 2].map((part) => done("d" + index + "-" + part, fromLocalTime(date, "09:00") + part * 40 * minute, 15));
  return { checkin, tasks };
});
const checkins = history.map(({ checkin }) => checkin);
const tasks = history.flatMap((item) => item.tasks);

test("correlation follows the order, shares ties and needs both sides to change", () => {
  assert.equal(correlation([1, 2, 3], [2, 4, 100]), 1);
  assert.equal(correlation([1, 2, 3], [3, 2, 1]), -1);
  assert.equal(correlation([1, 1, 1], [1, 2, 3]), null);
});

test("each relation is checked against the user's own days", () => {
  const model = dynamics(tasks, checkins, now);
  const link = (from: string, to: string) => model.links.find((item) => item.from === from && item.to === to)!;
  assert.equal(link("sleep", "energy").evidence, "match");
  assert.equal(link("sleep", "energy").days, 20);
  assert.equal(link("energy", "focus").evidence, "match");
  // In these days the short blocks finish more tasks, so the usual idea does not hold.
  assert.equal(link("focus", "output").evidence, "opposite");
  assert.equal(link("onTime", "mood").evidence, "missing");
  assert.equal(link("output", "backlog").evidence, "definition");
  assert.equal(model.variables.find(({ id }) => id === "sleep")!.series.length, 28);
});

test("loops close, and their kind comes from their signs", () => {
  const { loops } = dynamics(tasks, checkins, now);
  const kinds = Object.fromEntries(loops.map(({ id, kind }) => [id, kind]));
  assert.deepEqual(kinds, { energy: "reinforcing", momentum: "reinforcing", burnout: "reinforcing", effort: "balancing", delegation: "balancing", rework: "reinforcing", learning: "reinforcing", knowledge: "reinforcing" });
  // Nothing was delegated, so there is nothing to say about those loops.
  assert.equal(loops.find(({ id }) => id === "rework")!.score, null);
});

test("without data nothing is claimed", () => {
  const model = dynamics([], [], now);
  assert.ok(model.variables.every(({ score, measured }) => score === null && !measured));
  assert.ok(model.links.every(({ evidence }) => evidence === "missing" || evidence === "definition"));
  assert.equal(model.lever, null);
  assert.deepEqual(advise(model, [], systemFindings([], now), now), []);
  JSON.stringify(dynamicsPayload(model));
});

test("advice covers productivity and quality with the user's own tasks", () => {
  const agent = done("agent", fromLocalTime(past(1), "14:00"), 30, { title: "Informe de métricas", execution: "agent", client: "Vozy" });
  const late: Task = { ...newTask({ title: "Enviar propuesta", category: "admin", description: "", goal: now - 60 * minute, effort: 20, recurring: false }, now - 9e7, "late") };
  const all = [...tasks, agent, late];
  const model = dynamics(all, checkins, now);
  const advice = advise(model, all, systemFindings(all, now, checkins), now);
  const review = advice.find(({ id }) => id === "quality:review")!;
  assert.ok(review.goal === "quality" && review.action?.kind === "quality" && review.action.task.id === "agent");
  const overdue = advice.find(({ id }) => id === "overdue")!;
  assert.deepEqual(overdue.action, { kind: "open", taskId: "late" });
  assert.ok(advice.filter(({ goal }) => goal === "productivity").length <= 4);
  assert.equal(new Set(advice.map(({ id }) => id)).size, advice.length);
});
