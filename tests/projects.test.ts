import { strict as assert } from "node:assert";
import { test } from "node:test";
import { renameClientInTasks } from "../app/clients";
import { inheritSubtasks, matchProject, nextOf, previousOf, previousOptions, projectGroups, projectNames, projectOf, saveProject } from "../app/projects";
import { newSubtask, newTask, SUBTASK_LIMIT, type Task } from "../app/tasks";
import { inheritSteps, workspaceApi } from "../worker/workspace-api.mjs";

const now = Date.UTC(2026, 11, 14, 20);
const uid = (n: number) => "0000000" + n + "-0000-4000-8000-000000000000";
const make = (n: number, client: string | null, extra: Partial<Task> = {}): Task => ({
  ...newTask({ title: "Tarea " + n, client, category: "focus", description: "", goal: null, effort: null, recurring: false }, now - 1e6 + n * 1000, uid(n)), ...extra,
});

test("links stay inside one client and never make a circle", () => {
  const tasks = [make(1, "Vozy"), make(2, "vozy", { follows: uid(1) }), make(3, "Vozy", { follows: uid(2) }), make(4, "Acme", { follows: uid(1) }), make(5, null), make(6, null, { follows: uid(5), project: "X" })];
  assert.equal(previousOf(tasks[1], tasks)?.id, uid(1));
  assert.equal(previousOf(tasks[3], tasks), undefined, "another client");
  assert.equal(previousOf(tasks[5], tasks), undefined, "no client");
  assert.equal(projectOf(tasks[5]), null);
  assert.deepEqual(nextOf(tasks[0], tasks).map(({ id }) => id), [uid(2)]);
  assert.deepEqual(previousOptions(tasks, "Vozy", uid(1)), []);
  assert.deepEqual(previousOptions(tasks, "Vozy", uid(3)).map(({ id }) => id), [uid(2), uid(1)]);
  assert.equal(previousOf(tasks[1], tasks.slice(1)), undefined, "a deleted task");
});

test("each client has its own projects, and chains go in order", () => {
  const tasks = [
    make(3, "Vozy", { project: "Web" }), make(1, "Vozy", { project: "web", follows: uid(3), finishedAt: now }), make(2, "Vozy", { project: "Web" }),
    make(4, "Acme", { project: "Web" }), make(5, "Vozy"), make(6, "Vozy", { follows: uid(5) }), make(7, "Vozy"),
  ];
  assert.equal(projectNames(tasks, "vozy").length, 1);
  assert.equal(matchProject(" WEB ", "Acme", tasks), "Web");
  assert.equal(matchProject("Web", null, tasks), null);
  const groups = projectGroups(tasks, "Vozy", now);
  assert.deepEqual(groups.map(({ name, tasks: list, done }) => [name && name.toLowerCase(), list.map(({ id }) => Number(id[7])), done]), [["web", [2, 3, 1], 1], [null, [5, 6], 0]]);
  // Renaming or merging the client keeps its projects and links.
  const renamed = renameClientInTasks(tasks, "vozy", "Vozy AI");
  assert.equal(projectGroups(renamed, "Vozy AI", now).length, 2);
  const saved = saveProject(tasks, [uid(3), uid(1), uid(2)], [uid(3), uid(5)], "Sitio");
  assert.deepEqual(saved.map(({ project }) => project ?? null), ["Sitio", null, null, "Web", "Sitio", null, null]);
});

test("a continuation has the subtasks of the previous task with the same progress", () => {
  const step = (title: string, done = false) => ({ ...newSubtask(title), done });
  const brief = (list: { title: string; done: boolean }[]) => list.map(({ title, done }) => title + (done ? " ✓" : ""));
  const previous = { subtasks: [step("Guion", true), step("Grabar"), step("Editar", true)] };
  const copy = inheritSubtasks(previous);
  assert.deepEqual(brief(copy), ["Guion ✓", "Grabar", "Editar ✓"]);
  assert.ok(copy.every(({ id }) => !previous.subtasks.some((item) => item.id === id)), "its own ids, so each task moves on by itself");
  // What the task already had stays: same titles are not repeated and its progress is never undone.
  const own = [step("grabar ", true), step("Publicar"), step("Guion")];
  assert.deepEqual(brief(inheritSubtasks(previous, own)), ["Guion ✓", "grabar ✓", "Editar ✓", "Publicar"]);
  const same = inheritSubtasks(previous, copy);
  assert.equal(same, copy, "nothing to add");
  assert.equal(inheritSubtasks({}, own), own);
  const full = Array.from({ length: SUBTASK_LIMIT }, (_, index) => step("Paso " + index));
  assert.equal(inheritSubtasks(previous, full).length, SUBTASK_LIMIT);
});

test("the server fills open continuations without subtasks, whenever they were linked", () => {
  const steps = [{ id: "a", title: "GSC", done: true }, { id: "b", title: "Web", done: false }];
  const own = [{ id: "c", title: "Propio", done: false }];
  const records = (...tasks: Task[]) => Object.fromEntries(tasks.map((task) => [task.id, { changedAt: 1, task }]));
  const read = (all: Record<string, { task: Task }>, n: number) => inheritSteps(all)[uid(n)].task.subtasks;
  const all = records(
    make(1, "SeoLab", { subtasks: steps, finishedAt: now }), make(2, "seolab", { follows: uid(1) }), make(3, "SeoLab", { follows: uid(2) }),
    make(4, "SeoLab", { follows: uid(1), subtasks: own }), make(5, "Acme", { follows: uid(1) }), make(6, "SeoLab", { follows: uid(1), finishedAt: now }),
    make(7, "SeoLab", { follows: uid(8) }), make(8, "SeoLab", { follows: uid(7) }),
  );
  assert.deepEqual(read(all, 2), steps);
  assert.deepEqual(read(all, 3), steps, "through a chain");
  assert.deepEqual(read(all, 4), own, "its own subtasks stay");
  for (const n of [5, 6, 7, 8]) assert.deepEqual(read(all, n) ?? [], [], "another client, finished, or a circle: " + n);
  const filled = inheritSteps(all);
  assert.equal(inheritSteps(filled), filled, "nothing left to fill");
  assert.deepEqual(all[uid(2)].task.subtasks ?? [], [], "the stored records are not changed in place");
});

test("a circle made by two devices is still shown once", () => {
  const tasks = [make(1, "Vozy", { follows: uid(2) }), make(2, "Vozy", { follows: uid(1) })];
  assert.deepEqual(projectGroups(tasks, "Vozy", now).map(({ tasks: list }) => list.length), [2]);
  assert.deepEqual(previousOptions(tasks, "Vozy", uid(1)), []);
});

test("the server keeps links that older apps do not send", async (t) => {
  let row: object | null = null;
  t.mock.method(globalThis, "fetch", async (_url: URL, init: RequestInit) => {
    if (init.method === "GET") return Response.json(row ? [row] : []);
    row = { revision: 1, ...JSON.parse(String(init.body)) };
    return Response.json([{ revision: 1 }]);
  });
  const send = async (task: Task, changedAt: number) => {
    const response = await workspaceApi(new Request("http://localhost/api/workspace", {
      method: "PATCH", headers: { "oai-authenticated-user-id": "local", "content-type": "application/json" }, body: JSON.stringify({ changes: [{ id: task.id, task, changedAt }] }),
    }), { SUPABASE_URL: "https://x.supabase.co", SUPABASE_SECRET_KEY: "x" });
    const saved = (await response.json()).tasks?.[0] as Task | undefined;
    return [response.status, saved?.project, saved?.follows];
  };
  const task = make(1, "Vozy", { project: "Web", follows: uid(2) });
  assert.deepEqual(await send(task, 1), [200, "Web", uid(2)]);
  assert.deepEqual(await send({ ...task, project: undefined, follows: undefined }, 2), [200, "Web", uid(2)]);
  assert.deepEqual(await send({ ...task, project: null, follows: null }, 3), [200, null, null]);
  assert.equal((await send({ ...task, follows: task.id }, 4))[0], 400);
  assert.equal((await send({ ...task, project: "x".repeat(81) }, 5))[0], 400);
});
