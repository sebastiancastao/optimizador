import { strict as assert } from "node:assert";
import { test } from "node:test";
import { renameClientInTasks } from "../app/clients";
import { matchProject, nextOf, previousOf, previousOptions, projectGroups, projectNames, projectOf, saveProject } from "../app/projects";
import { newTask, type Task } from "../app/tasks";
import { workspaceApi } from "../worker/workspace-api.mjs";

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
