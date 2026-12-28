import { strict as assert } from "node:assert";
import { test } from "node:test";
import { bottleneckAdvice, bottlenecksPayload, bottleneckStats } from "../app/bottlenecks";
import { dayPayload } from "../app/day";
import { advise, dynamics } from "../app/dynamics";
import { systemFindings } from "../app/patterns";
import {
  bottleneckCauses, bottleneckOf, type BottleneckReport, elapsed, emptyReport, fromLocalTime, markBottleneck, newTask, recordStatusChanges, setTaskStatus, shownStatus,
  statusLabel, statusOf, type Task, trackTask,
} from "../app/tasks";
import { workspaceApi } from "../worker/workspace-api.mjs";

const minute = 60_000;
const now = fromLocalTime("2026-12-14", "15:00");
const period = { start: now - 7 * 86_400_000, end: now + 1 };
const uuid = (n: number) => "0000000" + n + "-0000-4000-8000-000000000000";
const open = (n: number, extra: Partial<Task> = {}): Task => ({
  ...newTask({ title: "Tarea " + n, category: "focus", description: "", goal: null, effort: 30, recurring: false }, now - 60 * minute, uuid(n)), ...extra,
});
const report = (cause: BottleneckReport["cause"], lost: number | null = null, note = ""): BottleneckReport => ({ cause, lost, note });
const blocked = (n: number, value: BottleneckReport, extra: Partial<Task> = {}) => markBottleneck([open(n, extra)], uuid(n), value, now - n * minute)[0];

test("a bottleneck is a finished task with a report", () => {
  const running = trackTask([open(1)], uuid(1), "start", now - 20 * minute);
  const marked = recordStatusChanges(running, markBottleneck(running, uuid(1), emptyReport, now), now);
  const [task] = marked;
  assert.equal(statusOf(task), "done");
  assert.equal(shownStatus(task), "bottleneck");
  assert.equal(statusLabel(task), "Cuello de botella");
  assert.equal(task.finishedAt, now);
  assert.equal(elapsed(task, now + 9 * minute), 20 * minute);
  assert.equal(task.statusLog!.at(-1)!.status, "done");
  // The report comes later and leaves the finish time alone.
  const [reported] = markBottleneck(marked, uuid(1), report("waiting", 30, "  Accesos  "), now + 5 * minute);
  assert.equal(reported.finishedAt, now);
  assert.deepEqual(bottleneckOf(reported), { cause: "waiting", lost: 30, note: "Accesos" });
});

test("finished and reopened tasks lose the report", () => {
  const list = [blocked(1, report("tool"))];
  const [finished] = setTaskStatus(list, uuid(1), "done", now);
  assert.equal(shownStatus(finished), "done");
  assert.equal(finished.finishedAt, list[0].finishedAt);
  const reopened = setTaskStatus(list, uuid(1), "running", now);
  assert.equal(shownStatus(reopened[0]), "running");
  assert.equal(shownStatus(trackTask(reopened, uuid(1), "finish", now)[0]), "done");
});

test("the analysis counts causes, lost time and goals within the period", () => {
  const tasks = [
    blocked(1, report("waiting", 30), { client: "Vozy", goal: now - 60 * minute }), blocked(2, report("waiting", 60), { client: "vozy" }),
    blocked(3, report("rework", 20)), blocked(4, emptyReport),
    ...trackTask([open(5, { goal: now + minute })], uuid(5), "finish", now), open(6),
    { ...blocked(7, report("energy")), finishedAt: period.start - 1 },
  ];
  const stats = bottleneckStats(tasks, period);
  assert.equal(stats.tasks.length, 4);
  assert.equal(stats.finished, 5);
  assert.equal(stats.lost, 110);
  assert.deepEqual(stats.causes.map(({ cause, tasks: items, lost }) => [cause, items.length, lost]), [["waiting", 2, 90], ["rework", 1, 20]]);
  assert.deepEqual(stats.unreported.map(({ id }) => id), [uuid(4)]);
  assert.deepEqual(stats.goals, { bottlenecks: { met: 0, total: 1 }, others: { met: 1, total: 1 } });
  assert.deepEqual(stats.client, { name: "Vozy", count: 2 });
  assert.equal(bottleneckAdvice(stats)!.cause, "waiting");
  const payload = bottlenecksPayload(stats);
  assert.equal(payload.motivos[0].motivo, bottleneckCauses.waiting);
  assert.equal(payload.casos.length, 4);
  assert.equal(bottleneckAdvice(bottleneckStats([blocked(1, report("other"))], period)), null);

  const model = dynamics(tasks, [], now);
  assert.ok(advise(model, tasks, systemFindings(tasks, now), now).some(({ id }) => id === "bottleneck:waiting"));
  const day = dayPayload(tasks, [tasks[0]], "2026-12-14", now).tareas[0];
  assert.equal(day.estado, "Cuello de botella");
  assert.equal(day.cuelloDeBotella!.motivo, bottleneckCauses.waiting);
});

test("the server keeps valid reports, on finished tasks only", async (t) => {
  let row: { revision: number; tasks: Record<string, { task: Task }> } | null = null;
  t.mock.method(globalThis, "fetch", async (_url: URL, init: RequestInit) => {
    if (init.method === "GET") return Response.json(row ? [row] : []);
    const body = JSON.parse(String(init.body));
    row = { revision: 1, ...body };
    return Response.json([{ revision: row!.revision }]);
  });
  const send = async (task: object, changedAt: number) => {
    const response = await workspaceApi(new Request("http://localhost/api/workspace", {
      method: "PATCH", headers: { "oai-authenticated-user-id": "local", "content-type": "application/json" },
      body: JSON.stringify({ changes: [{ id: uuid(1), task, changedAt }] }),
    }), { SUPABASE_URL: "https://x.supabase.co", SUPABASE_SECRET_KEY: "x" });
    return { status: response.status, task: (await response.json()).tasks?.[0] as Task };
  };
  const task = blocked(1, report("info", 15, "Sin brief"));
  assert.deepEqual((await send(task, 1)).task.bottleneck, { cause: "info", lost: 15, note: "Sin brief" });
  // A version of the app that does not know the field keeps it.
  assert.equal((await send({ ...task, bottleneck: undefined }, 2)).task.bottleneck!.cause, "info");
  assert.equal((await send({ ...task, bottleneck: null }, 3)).task.bottleneck, null);
  assert.equal((await send({ ...task, finishedAt: null }, 4)).task.bottleneck, null);
  assert.equal((await send({ ...task, bottleneck: report("inventado" as never) }, 5)).status, 400);
  for (const cause of Object.keys(bottleneckCauses)) assert.equal((await send({ ...task, bottleneck: { ...task.bottleneck, cause } }, 6)).status, 200, cause);
});
