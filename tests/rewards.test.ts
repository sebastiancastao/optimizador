import { strict as assert } from "node:assert";
import { test } from "node:test";
import { DAY } from "../app/day";
import { qualityOptions, qualityTaskFields } from "../app/quality";
import { repeatDraft } from "../app/recommendations";
import { REWARD_POINTS, rewardReason, rewardsIn } from "../app/rewards";
import { fromLocalTime, newTask, setFinishTime, setTaskStatus, type Task, trackTask } from "../app/tasks";
import { workspaceApi } from "../worker/workspace-api.mjs";

const start = fromLocalTime("2026-12-13");
const today = { start, end: start + DAY };
const task = newTask({ title: "Preparar informe", description: "Revisar más tarde", category: "focus", recurring: true, goal: null, effort: null }, start);

test("automatic rewards cover quality links, standalone reviews and personal tasks only once", () => {
  assert.equal(rewardReason(task), null);
  for (const title of ["Revisar el informe", "REVISIÓN de ventas", "Mejora del sitio", "Mejorar agenda", "Verificar datos"]) {
    assert.equal(rewardReason({ ...task, title }), "Revisión o mejora");
  }
  assert.equal(rewardReason({ ...task, title: "Comprar revista" }), null);
  assert.equal(rewardReason({ ...task, category: "personal" }), "Personal");
  const source = { ...task, execution: "agent" as const };
  for (const option of qualityOptions(source, start)) {
    const review = newTask(qualityTaskFields(source, option), start);
    assert.equal(rewardReason({ ...review, title: "Otro nombre" }), "Revisión o mejora");
    assert.equal(rewardReason({ ...review, reward: "never" }), null);
    assert.equal(rewardsIn([{ ...review, category: "personal", finishedAt: start }], today).points, REWARD_POINTS);
  }
});

test("explicit rewards survive a repeated draft, and exclusions override both title and category", () => {
  const source: Task = { ...task, reward: "always", finishedAt: start };
  assert.equal(rewardReason(source), "Elegida por ti");
  assert.equal(rewardReason({ ...source, reward: "auto" }), null);
  assert.equal(rewardReason({ ...source, title: "Revisar", category: "personal", reward: "never" }), null);
  const draft = repeatDraft({ source, minutes: 15, sameWeekday: false, count: 1, doneToday: true });
  assert.equal(draft.reward, "always");
  assert.equal(rewardsIn([source, newTask(draft, start)], today).points, REWARD_POINTS);
});

test("completion, reopening and backdating move points across Bogotá midnights without duplication", () => {
  const selected: Task = { ...task, reward: "always" };
  const score = (tasks: Task[]) => rewardsIn(tasks, today).points;
  assert.equal(score([selected]), 0);
  const done = trackTask([selected], task.id, "finish", start);
  assert.equal(score(done), REWARD_POINTS);
  const reopened = setTaskStatus(done, task.id, "pending", start + 1);
  assert.equal(score(reopened), 0);
  const again = setTaskStatus(reopened, task.id, "done", start + 2);
  assert.equal(score(again), REWARD_POINTS);
  assert.equal(score(setFinishTime(again, task.id, start - 1)), 0);
  assert.equal(score(setFinishTime(again, task.id, today.end)), 0);
  assert.equal(score([{ ...again[0], reward: "never" }]), 0);
});

test("workspace sync preserves a manual choice from older clients, accepts a reset and rejects invalid modes", async (t) => {
  let rows: object[] = [];
  t.mock.method(globalThis, "fetch", (_url: URL, options: RequestInit) => {
    if (options.method === "GET") return Response.json(rows);
    rows = [{ ...JSON.parse(String(options.body)), revision: 1 }];
    return Response.json(rows);
  });
  const save = (reward?: string) => workspaceApi(new Request("https://pulso.example/api/workspace", {
    method: "PATCH",
    headers: { "oai-authenticated-user-id": "test", "Content-Type": "application/json" },
    body: JSON.stringify({ changes: [{ id: task.id, task: { ...task, reward }, changedAt: start }] }),
  }), { SUPABASE_URL: "https://test.supabase.co", SUPABASE_SECRET_KEY: "mock" });
  for (const [mode, expected] of [["never", "never"], [undefined, "never"], ["auto", "auto"], ["always", "always"]]) {
    const response = await save(mode);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).tasks[0].reward, expected);
  }
  assert.equal((await save("unexpected")).status, 400);
});
