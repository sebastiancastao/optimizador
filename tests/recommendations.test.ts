import { strict as assert } from "node:assert";
import { test } from "node:test";
import { repeatedActions } from "../app/actions";
import { DAY } from "../app/day";
import { recommendedActions, repeatDraft } from "../app/recommendations";
import { fromLocalTime, newTask, type Task } from "../app/tasks";

const today = "2026-12-13";
const midnight = fromLocalTime(today);

function completed(title: string, daysAgo: number, changes: Partial<Task> = {}): Task {
  const finishedAt = midnight - daysAgo * DAY;
  const task = newTask({ title, client: "Nube", category: "admin", description: "", recurring: false, goal: null, effort: null }, finishedAt - 60_000);
  return { ...task, finishedAt, ...changes };
}

test("recognizes similar completed actions per client and uses the last completion", () => {
  const first = completed("Preparar el informe 15", 3, { client: "NUBE" });
  const last = completed("Preparar informes 16", 1, { createdAt: first.createdAt - DAY });
  const other = completed("Preparar informes 17", 1, { client: "Centro" });
  const actions = recommendedActions([last, other, first], today);
  assert.equal(actions.length, 1);
  assert.equal(actions[0].source, last);
  assert.equal(actions[0].count, 2);
  assert.equal(actions[0].minutes, null);
});

test("ignores examples, quality checks, one-offs and actions with any open copy", () => {
  const task = completed("Revisar agenda", 1, { recurring: true });
  assert.deepEqual(recommendedActions([
    { ...task, example: true }, { ...task, quality: { of: "a", kind: "review" } },
    completed("Pedir cita", 2),
  ], today), []);
  const open = completed(task.title, 0, { finishedAt: null });
  for (const copy of [open, { ...open, startedAt: midnight }, { ...open, runningSince: midnight },
    { ...open, plannedStart: midnight + DAY }, { ...open, execution: "agent" as const }]) {
    assert.deepEqual(recommendedActions([task, copy], today), []);
  }
  assert.equal(recommendedActions([task], today)[0].count, 1);
});

test("recurring titles with no keywords match only an identical title", () => {
  const meeting = completed("1:1", 3, { recurring: true });
  const open = completed("2:1", 1, { finishedAt: null });
  assert.equal(recommendedActions([meeting, open], today)[0].source, meeting);
  assert.deepEqual(recommendedActions([meeting, { ...open, title: "1:1" }], today), []);
});

test("prioritizes distinct matching weekdays and separates today's completions at Bogotá midnight", () => {
  const weekly = [completed("Planificar semana", 14), completed("Planificar semana", 7)];
  const sameDay = [completed("Contestar correos", 7), completed("Contestar correos", 7)];
  const yesterday = completed("Actualizar inventario", 1, { finishedAt: midnight - 1, recurring: true });
  const done = completed("Aprobar pagos", 0, { recurring: true });
  const actions = recommendedActions([done, yesterday, ...sameDay, ...weekly], today);
  assert.deepEqual(actions.map(({ sameWeekday }) => sameWeekday), [true, false, false, false]);
  assert.deepEqual(actions.map(({ doneToday }) => doneToday), [false, false, false, true]);
  assert.equal(actions.at(-1)?.source, done);
});

test("draft uses measured minutes before planned time and gets independent pending steps", () => {
  const tasks = [20, 40].map((minutes, i) => completed("Preparar reporte", 2 - i, {
    effort: 60, plannedStart: midnight - 3 * DAY, goal: midnight - DAY,
    sessions: [{ start: midnight - 3 * DAY, end: midnight - 3 * DAY + minutes * 60_000 }],
    subtasks: [{ id: "original", title: "Validar cifras", done: true }],
  }));
  const draft = repeatDraft(recommendedActions(tasks, today)[0]);
  assert.equal(draft.effort, 30);
  assert.equal(draft.goal, null);
  assert.equal(draft.plannedStart, null);
  assert.equal(draft.subtasks?.[0].done, false);
  assert.notEqual(draft.subtasks?.[0].id, "original");
  assert.equal(tasks[1].subtasks?.[0].done, true);
  assert.equal(recommendedActions(tasks.map((task) => ({ ...task, sessions: [] })), today)[0].minutes, 60);
});

test("a title matching two groups at the similarity threshold joins the oldest group", () => {
  const oldest = completed("Revisar informe ventas clientes", 3);
  const second = completed("Preparar informe ventas equipo", 2, { recurring: true });
  const both = completed("Preparar informe ventas clientes", 1);
  const groups = repeatedActions([second, both, oldest], { start: 0, end: Infinity }, midnight);
  assert.deepEqual(groups.map((group) => group.tasks), [[both, oldest], [second]]);
});
