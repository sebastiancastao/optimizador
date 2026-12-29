import { strict as assert } from "node:assert";
import { test } from "node:test";
import { newCheckin } from "../app/checkins";
import { shiftDay } from "../app/day";
import { fromLocalTime, newTask, type Task } from "../app/tasks";
import {
  dayDetail, dayRelations, doubtfulDays, historyPayload, inputEvents, inputSummary, momentRelations, momentsOf, relationText, wellbeingDays,
} from "../app/wellbeing-history";

const minute = 60_000;
const today = "2026-12-14";
const now = fromLocalTime(today, "15:00");
const done = (id: string, start: number, minutes: number, extra: Partial<Task> = {}): Task => ({
  ...newTask({ title: "Trabajo " + id, category: "focus", description: "", goal: null, effort: null, recurring: false }, start, id),
  startedAt: start, finishedAt: start + minutes * minute, sessions: [{ start, end: start + minutes * minute }], ...extra,
});
/** 12 days: with high energy you work four hours, with low energy one. */
const history = Array.from({ length: 12 }, (_, index) => {
  const date = shiftDay(today, -index - 1);
  const high = index % 2 === 0;
  return { checkin: newCheckin("manual", { energy: high ? 5 : 2, mood: 3 }, fromLocalTime(date, "09:00")), task: done("d" + index, fromLocalTime(date, "09:00"), high ? 240 : 20) };
});
const tasks = history.map(({ task }) => task);
const checkins = history.map(({ checkin }) => checkin);

test("days compare your state with your work, and say how many are missing", () => {
  const relations = dayRelations(tasks, checkins, now);
  const find = (indicator: string, outcome: string) => relations.find((item) => item.indicator === indicator && item.outcome === outcome)!;
  const energy = find("energy", "work");
  assert.deepEqual([energy.verdict, energy.count, energy.high, energy.low], ["up", 12, 240, 20]);
  assert.equal(relationText(energy), "Tiempo de trabajo: 4 h cuando tu energía es más alta y 20 min cuando es más baja.");
  assert.equal(find("mood", "work").verdict, "none", "a mood that never changes says nothing");
  assert.deepEqual([find("sleep", "work").verdict, find("sleep", "work").count], ["missing", 0]);
  // Today is unfinished.
  assert.equal(dayRelations([done("hoy", now - 60 * minute, 30)], [newCheckin("manual", { energy: 5 }, now - 60 * minute)], now)[0].count, 0);
});

test("moments join answers given together and look one hour to each side", () => {
  const at = fromLocalTime(today, "11:00");
  const together = [0, 1, 2].map((offset) => newCheckin("chat", { mood: 2 + offset }, at + offset * minute));
  assert.deepEqual(momentsOf([...together, newCheckin("chat", { note: "Solo una nota" }, at + 60 * minute)]).map(({ state }) => state.mood), [3]);
  const { relations, moments, days } = momentRelations(tasks, checkins, now);
  assert.equal(moments, 12);
  assert.equal(days, 12);
  const next = relations.find(({ indicator, outcome }) => indicator === "energy" && outcome === "next")!;
  assert.deepEqual([next.verdict, next.high, next.low], ["up", 60, 20]);
  // Twelve moments of a single day are not a pattern.
  const sameDay = Array.from({ length: 12 }, (_, index) => newCheckin("manual", { energy: 1 + index % 5 }, fromLocalTime(today, "06:00") + index * 40 * minute));
  assert.ok(momentRelations([done("y", fromLocalTime(today, "08:00"), 120)], sameDay, now).relations.every(({ verdict }) => verdict === "missing"));
  // The hour after a very recent record has not passed yet.
  const recent = momentRelations([done("x", now - 90 * minute, 60)], [newCheckin("manual", { energy: 4 }, now - 10 * minute)], now).relations;
  assert.deepEqual(recent.filter(({ indicator }) => indicator === "energy").map(({ outcome, count }) => [outcome, count]), [["previous", 1], ["next", 0]]);
});

test("days with a timer left running are not compared", () => {
  const night = done("noche", fromLocalTime(shiftDay(today, -3), "20:00"), 11 * 60);
  assert.deepEqual([...doubtfulDays([night, ...tasks], now)], [shiftDay(today, -3), shiftDay(today, -2)]);
  assert.equal(dayDetail([night], [], shiftDay(today, -2), now).forgotten!.start, night.startedAt);
  assert.equal(dayRelations([night, ...tasks], checkins, now).find(({ indicator }) => indicator === "energy")!.count, 10);
  assert.equal(momentRelations([night, ...tasks], checkins, now).moments, 10);
});

test("the history covers every day, and a day shows its records and work by the clock", () => {
  const days = wellbeingDays(tasks, checkins, now, 30);
  assert.equal(days.length, 30);
  assert.equal(days.at(-1)!.date, today);
  assert.deepEqual([days.at(-2)!.work, days.at(-2)!.finished, days.at(-2)!.state.energy], [240, 1, 5]);
  assert.equal(wellbeingDays(tasks, checkins, now, null).length, 13);
  const detail = dayDetail(tasks, checkins, shiftDay(today, -1), now);
  assert.equal(detail.records.length, 1);
  assert.equal(detail.start, fromLocalTime(shiftDay(today, -1), "07:00"));
  assert.equal(detail.end, fromLocalTime(shiftDay(today, -1), "13:00"));
});

test("what you tell Pulso is listed by time and kind; the camera is apart", () => {
  const camera = { ...newCheckin("camera", { mood: 3, energy: 3, stress: 3 }, now - 5 * minute) };
  const memory = { id: "m1", area: "trabajo" as const, text: "Prefiere las mañanas", updatedAt: now - 2 * minute };
  const events = inputEvents(tasks, [...checkins, camera], [memory], now);
  assert.deepEqual(events.slice(0, 2).map(({ kind }) => kind), ["memory", "camera"]);
  const summary = inputSummary(events, [...checkins, camera], now);
  assert.deepEqual([summary.totals.state, summary.totals.camera, summary.totals.memory, summary.totals.task], [12, 1, 1, 12]);
  assert.equal(summary.peak, 9);
  assert.deepEqual(summary.coverage.find(({ indicator }) => indicator === "stress"), { indicator: "stress", days: 1, confirmed: 0 });
  const payload = historyPayload(tasks, checkins, [memory], now);
  assert.ok(payload.relacionBienestarProductividad.porDias.length > 0);
  assert.equal(payload.cuandoDaInformacion.diasConCadaIndicador["Sueño"], 0);
  assert.deepEqual(historyPayload([], [], [], now).relacionBienestarProductividad.porDias, []);
});
