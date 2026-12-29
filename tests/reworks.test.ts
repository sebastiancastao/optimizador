import { strict as assert } from "node:assert";
import { test } from "node:test";
import { bottleneckStats } from "../app/bottlenecks";
import { advise, dynamics } from "../app/dynamics";
import { systemFindings } from "../app/patterns";
import { reworkCases, reworksPayload, reworkStats } from "../app/reworks";
import {
  elapsed, fromLocalTime, isRework, markBottleneck, newTask, recordStatusChanges, REWORK_LIMIT, reworkCauses, sendToRework, setFinishTime, setTaskStatus, shownStatus, statusOf,
  statusOptions, type Task, trackTask, undoRework,
} from "../app/tasks";
import { workspaceApi } from "../worker/workspace-api.mjs";

const minute = 60_000;
const now = fromLocalTime("2026-12-14", "15:00");
const period = { start: now - 7 * 86_400_000, end: now + 1 };
const id = "00000001-0000-4000-8000-000000000000";
const base = (extra: Partial<Task> = {}): Task => ({
  ...newTask({ title: "Informe", client: "Vozy", category: "focus", description: "", goal: now - 200 * minute, effort: 60, recurring: false, plannedStart: now - 300 * minute }, now - 400 * minute, id), ...extra,
});
/** Worked 60 minutes and finished as a bottleneck 180 minutes ago. */
const finished = () => markBottleneck(trackTask([base()], id, "start", now - 240 * minute), id, { cause: "info", note: "", lost: 10 }, now - 180 * minute);
const request = { cause: "error" as const, note: " Faltaban cifras ", goal: null };

test("a finished task opens again and remembers how it ended", () => {
  const [task] = sendToRework(finished(), id, request, now - 100 * minute);
  assert.equal(statusOf(task), "pending");
  assert.equal(shownStatus(task), "rework");
  assert.equal(isRework(task), true);
  assert.equal(elapsed(task, now), 60 * minute);
  assert.equal(task.goal, null);
  assert.equal(task.plannedStart, null);
  assert.deepEqual(task.reworks, [{ at: now - 100 * minute, finishedAt: now - 180 * minute, goal: now - 200 * minute, cause: "error", note: "Faltaban cifras", bottleneck: { cause: "info", note: "", lost: 10 } }]);
  assert.deepEqual(sendToRework([task], id, request, now), [task], "an open task cannot be redone");
  assert.ok(!statusOptions(base()).includes("rework"));
  assert.ok(statusOptions(finished()[0]).includes("rework"));
  assert.ok(!statusOptions(task).includes("pending"));
  const full = { ...finished()[0], reworks: Array.from({ length: REWORK_LIMIT }, () => task.reworks![0]) };
  assert.equal(sendToRework([full], id, request, now)[0], full);
});

test("each round has its own time, and ends when the task does", () => {
  let tasks = trackTask(sendToRework(finished(), id, request, now - 100 * minute), id, "start", now - 90 * minute);
  assert.equal(shownStatus(tasks[0]), "running");
  tasks = trackTask(tasks, id, "finish", now - 60 * minute);
  assert.equal(shownStatus(tasks[0]), "done");
  tasks = trackTask(sendToRework(tasks, id, { cause: "changes", note: "", goal: now + minute }, now - 50 * minute), id, "start", now - 20 * minute);
  const cases = reworkCases(tasks[0], now);
  assert.deepEqual(cases.map(({ before, minutes, finishedAt }) => [before, minutes, finishedAt]), [[60, 30, now - 60 * minute], [90, 20, null]]);
  // Moving the finish time back before a round removes that round.
  const back = setFinishTime(trackTask(tasks, id, "finish", now), id, now - 55 * minute)[0];
  assert.deepEqual(back.reworks!.map(({ cause }) => cause), ["error"]);
});

test("undoing a rework restores the task", () => {
  const before = finished();
  const after = recordStatusChanges(before, sendToRework(before, id, request, now), now);
  const undone = recordStatusChanges(after, undoRework(after, before[0]), now + 5000);
  assert.equal(undone[0].finishedAt, before[0].finishedAt);
  assert.deepEqual(undone[0].reworks, []);
  assert.equal(shownStatus(undone[0]), "bottleneck");
});

test("the analysis counts deliveries, causes and time, and keeps the earlier bottleneck", () => {
  const redone = trackTask(trackTask(sendToRework(finished(), id, request, now - 100 * minute), id, "start", now - 90 * minute), id, "finish", now - 60 * minute)[0];
  const other = { ...base({ finishedAt: now - 10 * minute, execution: "agent" }), id: id.replace("1", "2") };
  const tasks = [redone, other];
  const stats = reworkStats(tasks, period, now);
  assert.deepEqual([stats.cases.length, stats.open, stats.minutes, stats.deliveries, stats.reworked], [1, 0, 30, 3, 1]);
  assert.deepEqual([stats.own, stats.agents], [{ reworked: 1, deliveries: 2 }, { reworked: 0, deliveries: 1 }]);
  assert.equal(stats.causes[0].cause, "error");
  assert.equal(reworksPayload(stats).porcentajeDeEntregas, 33);
  assert.equal(bottleneckStats(tasks, period).causes[0].cause, "info");
  assert.ok(advise(dynamics(tasks, [], now), tasks, systemFindings(tasks, now), now).some(({ id: key, goal }) => key === "rework:error" && goal === "quality"));
  // A plain reopening is a correction of the status, not a rework.
  assert.equal(reworkStats(setTaskStatus(finished(), id, "pending", now), period, now).cases.length, 0);
});

test("the server keeps valid reworks and older apps do not erase them", async (t) => {
  let row: object | null = null;
  t.mock.method(globalThis, "fetch", async (_url: URL, init: RequestInit) => {
    if (init.method === "GET") return Response.json(row ? [row] : []);
    row = { revision: 1, ...JSON.parse(String(init.body)) };
    return Response.json([{ revision: 1 }]);
  });
  const send = async (task: object, changedAt: number) => {
    const response = await workspaceApi(new Request("http://localhost/api/workspace", {
      method: "PATCH", headers: { "oai-authenticated-user-id": "local", "content-type": "application/json" }, body: JSON.stringify({ changes: [{ id, task, changedAt }] }),
    }), { SUPABASE_URL: "https://x.supabase.co", SUPABASE_SECRET_KEY: "x" });
    return { status: response.status, task: (await response.json()).tasks?.[0] as Task };
  };
  const [task] = sendToRework(finished(), id, request, now);
  assert.deepEqual((await send(task, 1)).task.reworks, task.reworks);
  assert.deepEqual((await send({ ...task, reworks: undefined }, 2)).task.reworks, task.reworks);
  assert.deepEqual((await send(undoRework([task], finished()[0])[0], 3)).task.reworks, []);
  assert.equal((await send({ ...task, reworks: [{ ...task.reworks![0], cause: "inventado" }] }, 4)).status, 400);
  for (const cause of Object.keys(reworkCauses)) assert.equal((await send({ ...task, reworks: [{ ...task.reworks![0], cause }] }, 5)).status, 200, cause);
});
