import { strict as assert } from "node:assert";
import { test } from "node:test";
import { acceptUpload } from "../app/cloud";
import { addBlock, arrange, blockProgress, finishedBlocks, type LayoutItem, layoutFrom, layoutLimits, mergeLayout, placeItem, ungroup } from "../app/task-layout";
import { newSubtask, newTask, settingsFrom, type Task, type WorkspaceData } from "../app/tasks";
import { workspaceApi } from "../worker/workspace-api.mjs";

const now = Date.UTC(2026, 11, 28, 15);
const task = (id: string, extra: Partial<Task> = {}): Task => ({
  ...newTask({ title: id, category: "focus", description: "", goal: null, effort: 30, recurring: false }, now, id), ...extra,
});
const block = (...taskIds: string[]) => ({ id: "block", name: "Mañana", taskIds });

test("a block's progress counts finished tasks and the subtasks already done", () => {
  const steps = (...done: boolean[]) => done.map((value, index) => ({ ...newSubtask("Paso " + index), done: value }));
  assert.equal(blockProgress([]), 0);
  assert.equal(blockProgress([task("a", { finishedAt: now }), task("b")]), .5);
  assert.equal(blockProgress([task("a", { finishedAt: now, subtasks: steps(false) }), task("b", { subtasks: steps(true, false) })]), .75);
  assert.equal(blockProgress([task("a", { finishedAt: now })]), 1);
});

test("tasks and blocks move by their place, and nothing is lost", () => {
  const items: LayoutItem[] = ["a", block("b", "c"), "d"];
  assert.deepEqual(placeItem(items, "d", "a", "before"), ["d", "a", block("b", "c")]);
  assert.deepEqual(placeItem(items, "a", "b", "after"), [block("b", "a", "c"), "d"]);
  assert.deepEqual(placeItem(items, "a", "block", "into"), [block("b", "c", "a"), "d"]);
  assert.deepEqual(placeItem(items, "c", "b", "before"), ["a", block("c", "b"), "d"]);
  assert.deepEqual(placeItem(items, "c", "block", "after"), ["a", block("b"), "c", "d"]);
  assert.deepEqual(placeItem(items, "block", "a", "before"), [block("b", "c"), "a", "d"]);
  // A block never goes inside another one: it lands next to it.
  const other = { id: "other", name: "Correos", taskIds: ["e"] };
  assert.deepEqual(placeItem([...items, other], "other", "c", "before"), ["a", other, block("b", "c"), "d"]);
  for (const [id, target, place] of [["a", "a", "after"], ["a", "block", "before"], ["block", "b", "after"], ["a", "missing", "after"]] as const) {
    assert.equal(placeItem(items, id, target, place), null);
  }
});

test("a block is made from the chosen tasks where the first one was, and undone without losing them", () => {
  const items: LayoutItem[] = ["a", "b", "c", "d"];
  const made = addBlock(items, { id: "block", name: " Mañana " }, ["d", "b"]);
  assert.deepEqual(made, ["a", block("b", "d"), "c"]);
  assert.deepEqual(ungroup(made, "block"), ["a", "b", "d", "c"]);
  assert.deepEqual(addBlock(items, { id: "block", name: "Mañana" }, [])[0], block());
  assert.deepEqual(addBlock(made, { id: "new", name: "Otro" }, ["d"]), ["a", { id: "new", name: "Otro", taskIds: ["d"] }, block("b"), "c"]);
});

test("the arrangement follows the tasks: new ones first, finished ones stay only in their block", () => {
  const done = { finishedAt: now };
  const tasks = [task("new"), task("a"), task("b", done), task("c", done)];
  assert.deepEqual(arrange(["a", "c", "deleted", block("b", "deleted")], tasks), ["new", "a", block("b")]);
  // A block reused every day keeps room for new tasks.
  const old = Array.from({ length: layoutLimits.blockTasks }, (_, index) => task("old-" + index, { finishedAt: now + index }));
  const [full] = arrange([block(...old.map(({ id }) => id))], old) as [ReturnType<typeof block>];
  assert.equal(full.taskIds.length, layoutLimits.blockTasks - 20);
  assert.equal(full.taskIds.at(-1), "old-" + (layoutLimits.blockTasks - 1));
});

test("a block is finished when all its tasks are, and active again with a new or reopened one", () => {
  const items: LayoutItem[] = ["a", block("b", "c"), { id: "empty", name: "Vacío", taskIds: [] }, { id: "later", name: "Tarde", taskIds: ["d"] }];
  const ids = (...tasks: Task[]) => finishedBlocks(items, tasks).map(({ id }) => id);
  const done = (id: string, at: number) => task(id, { finishedAt: at });
  assert.deepEqual(ids(task("a"), done("b", now), task("c"), task("d")), []);
  assert.deepEqual(ids(task("a"), done("b", now), done("c", now + 1), done("d", now + 2)), ["later", "block"]);
  assert.deepEqual(finishedBlocks(placeItem(items, "a", "block", "into")!, [task("a"), done("b", now), done("c", now), task("d")]), []);
});

test("broken entries are dropped and the newest arrangement wins", () => {
  assert.deepEqual(layoutFrom({ items: ["a", "a", 3, null, { id: "x", name: " ", taskIds: [] }, block("a", "b")], changedAt: 5 }),
    { items: ["a", block("b")], changedAt: 5 });
  assert.equal(layoutFrom({ items: "a", changedAt: 5 }), null);
  const older = { items: ["a"], changedAt: 1 };
  const newer = { items: ["b"], changedAt: 2 };
  assert.equal(mergeLayout(older, newer), newer);
  assert.equal(mergeLayout(newer, older), newer);
  assert.equal(mergeLayout(newer, undefined), newer);
});

test("the arrangement syncs, survives devices without it and never changes a task", async (t) => {
  let row: { revision: number; tasks: object; settings?: { taskLayout?: unknown } } | undefined;
  t.mock.method(globalThis, "fetch", async (_url: URL, init: RequestInit) => {
    if (init.method === "GET") return Response.json(row ? [row] : []);
    row = { revision: (row?.revision ?? 0) + 1, ...row, ...JSON.parse(String(init.body)) };
    return Response.json([{ revision: row!.revision }]);
  });
  const patch = async (settings: object) => {
    const response = await workspaceApi(new Request("https://pulso.example/api/workspace", {
      method: "PATCH", headers: { "Content-Type": "application/json", "oai-authenticated-user-id": "me" }, body: JSON.stringify({ changes: [], settings }),
    }), { SUPABASE_URL: "https://demo.supabase.co", SUPABASE_SECRET_KEY: "secret" });
    assert.equal(response.status, 200);
    return response.json() as Promise<{ settings: unknown }>;
  };
  const taskLayout = { items: ["a", block("b")], changedAt: 10 };
  const saved = settingsFrom((await patch({ clientTargets: {}, changedAt: 1, taskLayout })).settings);
  assert.deepEqual(saved?.taskLayout, taskLayout);
  const kept = settingsFrom((await patch({ clientTargets: {}, changedAt: 20 })).settings);
  assert.deepEqual(kept?.taskLayout, taskLayout);

  // A server that does not know arrangements yet must not erase the one saved here.
  const local: WorkspaceData = { version: 1, tasks: [task("a")], settings: { clientTargets: {}, changedAt: 1, taskLayout }, cloud: { initialized: true, pending: [], revision: 1 } };
  const after = acceptUpload(local, local.tasks, [], 2, { clientTargets: {}, changedAt: 2 });
  assert.deepEqual(after.settings?.taskLayout, taskLayout);
  assert.deepEqual(after.tasks, local.tasks);
});
