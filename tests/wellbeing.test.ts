import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { ChatActivity } from "../app/ai";
import { applyActivities, chatPayload, undoActivities } from "../app/chat";
import { type Checkin, live, mergeWellbeing, newCheckin, putRecord, removeRecord, type Wellbeing, wellbeingFrom, wellbeingLimits } from "../app/checkins";
import { acceptUpload } from "../app/cloud";
import { systemFindings } from "../app/patterns";
import { dayKey, elapsed, fromLocalTime, newTask, type Task, type WorkspaceData } from "../app/tasks";
import { calibrate, dayState, levelsFromFace, nudgesFor, pointsBalance, systemIndex, wellbeingPoints } from "../app/wellbeing";
import { aiApi } from "../worker/ai-api.mjs";
import { workspaceApi } from "../worker/workspace-api.mjs";

const minute = 60_000;
const day = 86_400_000;
const date = "2026-12-14";
const now = fromLocalTime(date, "15:00");
const at = (time: string) => fromLocalTime(date, time);

function timed(id: string, title: string, category: Task["category"], start: number, minutes: number, extra: Partial<Task> = {}): Task {
  return {
    ...newTask({ title, description: "", category, recurring: false, goal: null, effort: null }, start, id),
    startedAt: start, finishedAt: start + minutes * minute, sessions: [{ start, end: start + minutes * minute }], ...extra,
  };
}
const said = (time: number, fields: Partial<Checkin>) => newCheckin("manual", fields, time);
const activity = (fields: Partial<ChatActivity>): ChatActivity =>
  ({ title: "Escribir propuesta", client: null, category: "focus", taskId: null, state: "done", minutes: 40, ended: null, ...fields });

test("records merge one by one, drop broken entries and never lose an answer to a full list of camera readings", () => {
  const mine = said(now, { mood: 4 });
  let data = putRecord(undefined, "checkins", mine);
  data = putRecord(data, "memories", { id: "m1", area: "cuerpo", text: "Corre los lunes", updatedAt: now });
  const other = putRecord(undefined, "checkins", said(now + 1, { mood: 2 }));
  assert.equal(live(mergeWellbeing(data, other), "checkins").length, 2);
  // A deletion wins over an older copy of the record.
  const removed = removeRecord(data, "checkins", mine.id, now);
  assert.equal(live(mergeWellbeing(removed, data), "checkins").length, 0);
  assert.equal(live(mergeWellbeing(data, removed), "checkins").length, 0);

  const readings = Array.from({ length: wellbeingLimits.checkins + 50 }, (_, index) => newCheckin("camera", { mood: 3 }, now + index + 1));
  const full = wellbeingFrom({ checkins: [mine, ...readings] })!;
  assert.equal(full.checkins.length, wellbeingLimits.checkins);
  assert.ok(full.checkins.some(({ id }) => id === mine.id));

  const cleaned = wellbeingFrom({ checkins: [{ ...mine, mood: 9, energy: 2 }, { id: "x" }, null], prizes: [{ id: "p", name: " ", cost: 5, updatedAt: 1 }] })!;
  assert.deepEqual([live(cleaned, "checkins")[0].mood, live(cleaned, "checkins")[0].energy], [null, 2]);
  assert.equal(cleaned.prizes.length, 0);
  assert.equal(wellbeingFrom({ checkins: "no" }), null);
});

test("the server stores wellbeing from two devices, and one that does not know it cannot erase it here", async (t) => {
  let rows: { revision: number; settings?: object }[] = [];
  t.mock.method(globalThis, "fetch", (_url: URL, options: RequestInit) => {
    if (options.method === "GET") return Response.json(rows);
    rows = [{ ...rows[0], ...JSON.parse(String(options.body)), revision: (rows[0]?.revision ?? 0) + 1 }];
    return Response.json(rows);
  });
  const save = async (wellbeing: Wellbeing | undefined) => {
    const response = await workspaceApi(new Request("https://pulso.example/api/workspace", {
      method: "PATCH", headers: { "oai-authenticated-user-id": "test", "Content-Type": "application/json" },
      body: JSON.stringify({ changes: [], settings: { clientTargets: {}, changedAt: now, ...(wellbeing ? { wellbeing } : {}) } }),
    }), { SUPABASE_URL: "https://test.supabase.co", SUPABASE_SECRET_KEY: "mock" });
    assert.equal(response.status, 200);
    return (await response.json()).settings;
  };
  const first = putRecord(undefined, "checkins", said(now, { mood: 4 }));
  await save(first);
  await save(putRecord(undefined, "prizes", { id: "p", name: "Café", cost: 50, updatedAt: now }));
  const stored = await save(undefined);
  assert.equal(stored.wellbeing.checkins.length, 1);
  assert.equal(stored.wellbeing.prizes.length, 1);

  const local: WorkspaceData = { version: 1, tasks: [], settings: { clientTargets: {}, changedAt: now, wellbeing: first } };
  const after = acceptUpload(local, [], [], 1, { clientTargets: {}, changedAt: now + 1 });
  assert.equal(live(after.settings?.wellbeing, "checkins").length, 1);
});

test("a camera estimate weighs less than your answer, learns from corrections and earns no points", () => {
  const neutral = { smile: 0, frown: 0, brow: 0, press: 0, eyesClosed: 0.1, jawOpen: 0 };
  assert.ok(levelsFromFace({ ...neutral, smile: 0.8 }).mood > levelsFromFace(neutral).mood);
  assert.ok(levelsFromFace({ ...neutral, brow: 0.8 }).stress > levelsFromFace(neutral).stress);
  assert.ok(levelsFromFace({ ...neutral, eyesClosed: 0.8 }).energy < levelsFromFace(neutral).energy);

  const camera = newCheckin("camera", { mood: 1 }, at("10:00"));
  const answer = said(at("11:00"), { mood: 5 });
  assert.ok(dayState([camera, answer], date).mood! > 3.5);
  assert.deepEqual(wellbeingPoints([], [camera], now), []);

  const raw = { mood: 3, energy: 3, stress: 3 };
  const corrected = (index: number) => ({ ...newCheckin("camera", { mood: 4, energy: 3, stress: 2, raw }, now - index * 3_600_000), confirmed: true });
  assert.deepEqual(calibrate(raw, [corrected(1), corrected(2)]), raw);
  assert.deepEqual(calibrate(raw, [corrected(1), corrected(2), corrected(3)]), { mood: 4, energy: 3, stress: 2 });
});

test("the index measures the system: more tasks in pieces and no rest score lower than one good block", () => {
  const state = [said(at("08:00"), { mood: 4, energy: 4, stress: 2, sleep: 8 })];
  const healthy = [timed("gym", "Gimnasio", "personal", at("06:30"), 45), timed("deep", "Propuesta", "focus", at("09:00"), 80)];
  const scattered = Array.from({ length: 10 }, (_, index) => timed("t" + index, "Pendiente " + index, "admin", at("09:00") + index * 20 * minute, 10));
  const good = systemIndex(healthy, state, date, now);
  const busy = systemIndex(scattered, [said(at("08:00"), { mood: 2, energy: 2, stress: 5, sleep: 4 })], date, now);
  assert.ok(good.total! > busy.total!, good.total + " > " + busy.total);
  assert.equal(good.dimensions.find(({ id }) => id === "focus")!.score, 100);
  assert.equal(busy.dimensions.find(({ id }) => id === "focus")!.score, 0);
  assert.equal(systemIndex([], [], date, now).total, null);
});

test("points add up from tasks and care, and redeeming spends them until it is undone", () => {
  const yesterday = now - day;
  const checkins = [said(yesterday, { mood: 4, sleep: 8 }), said(yesterday + 1, { mood: 4 }), said(now, { sleep: 5 })];
  const bonus = wellbeingPoints([], checkins, now);
  assert.equal(bonus.filter(({ id }) => id.startsWith("checkin:")).length, 2);
  assert.equal(bonus.filter(({ id }) => id.startsWith("sleep:")).length, 1);
  const tasks = [timed("gym", "Gimnasio", "personal", at("06:30"), 45)];
  let wellbeing = putRecord(undefined, "redemptions", { id: "r", name: "Café", cost: 12, at: now, updatedAt: now });
  assert.equal(pointsBalance(tasks, wellbeing, bonus).available, 10 + 20 - 12);
  wellbeing = removeRecord(wellbeing, "redemptions", "r", now);
  assert.equal(pointsBalance(tasks, wellbeing, bonus).available, 30);
});

test("notifies about breaks, close goals and low energy, only within the chosen hours", () => {
  const start = now - 100 * minute;
  const running: Task = { ...timed("run", "Informe", "focus", start, 1), finishedAt: null, sessions: [], runningSince: start, goal: now + 10 * minute };
  const checkins = [said(now - 5 * minute, { energy: 1, sleep: 6 })];
  const ids = (from: number, to: number) => nudgesFor([running], checkins, now, { from, to, camera: true }).map(({ id }) => id.split(":")[0]);
  assert.deepEqual(ids(8, 20), ["energy", "break", "goal"]);
  assert.deepEqual(ids(16, 20), []);
  assert.deepEqual(nudgesFor([], [said(at("08:00"), { sleep: 7 })], now, { from: 8, to: 20, camera: false }).map(({ title }) => title), ["¿Cómo vas?"]);
});

test("sleep and habits are compared with how you work and feel", () => {
  const tasks: Task[] = [];
  const checkins: Checkin[] = [];
  for (let index = 1; index <= 20; index++) {
    const key = dayKey(fromLocalTime(date, "12:00") - index * day);
    const rested = index % 2 === 0;
    if (rested) tasks.push(timed("gym" + index, "Gimnasio", "personal", fromLocalTime(key, "06:30"), 45));
    tasks.push(timed("work" + index, "Propuesta " + index, "focus", fromLocalTime(key, "09:00"), rested ? 300 : 150));
    checkins.push(said(fromLocalTime(key, "08:30"), { sleep: rested ? 8 : 5, energy: rested ? 5 : 2, mood: 3 }));
  }
  const { factors, actions } = systemFindings(tasks, now, checkins);
  assert.ok(factors.find(({ id }) => id === "pattern:sleep")!.effects.sameDay!.change! > 0.9);
  assert.equal(factors.find(({ id }) => id === "habit:exercise")!.effects.energy!.with, 5);
  assert.ok(actions.some(({ id }) => id === "pattern:sleep") && actions.some(({ id }) => id === "habit:exercise:feel"));
  assert.ok(!systemFindings(tasks, now).factors.some(({ id }) => id === "pattern:sleep"));
});

test("the chat records what you did, starts what you are doing, leaves plans to you and can be undone", () => {
  const open = newTask({ title: "Informe", description: "", category: "focus", recurring: false, goal: null, effort: null }, at("08:00"), "open");
  const before = [open];
  const { tasks, applied } = applyActivities(before, [
    activity({ ended: "14:00" }), activity({ title: "Informe", taskId: "open", state: "doing", minutes: null }), activity({ title: "Llamar", state: "planned" }),
  ], now);
  assert.equal(applied.length, 2);
  assert.equal(tasks.length, 2);
  const done = tasks.find(({ title }) => title === "Escribir propuesta")!;
  assert.equal(done.finishedAt, at("14:00"));
  assert.equal(elapsed(done, now), 40 * minute);
  assert.equal(tasks.find(({ id }) => id === "open")!.runningSince, now);
  assert.deepEqual(undoActivities(tasks, before, tasks, applied.map(({ taskId }) => taskId)), before);
  // A task changed after the chat is not touched by undoing.
  const later = tasks.map((task) => task.id === "open" ? { ...task, runningSince: null, sessions: [{ start: now, end: now + minute }] } : task);
  assert.equal(undoActivities(later, before, tasks, ["open"]).find(({ id }) => id === "open")!.sessions.length, 1);

  // The timer already covers the time you mention: it is not counted twice.
  const running: Task = { ...open, startedAt: at("14:20"), runningSince: at("14:20") };
  const finished = applyActivities([running], [activity({ title: "Informe", taskId: "open" })], now).tasks[0];
  assert.equal(elapsed(finished, now), 40 * minute);
  assert.equal(finished.finishedAt, now);
});

test("the chat API sends the conversation as turns and only accepts valid data back", async (t) => {
  let sent: { input: { role: string; content: string }[] } | undefined;
  t.mock.method(globalThis, "fetch", (_url: string, options: RequestInit) => {
    sent = JSON.parse(String(options.body));
    const text = JSON.stringify({
      reply: "Descansa un momento.", checkin: { mood: null, energy: 2, stress: 9, body: null, sleep: 5, note: null },
      activities: [{ ...activity({ taskId: "invented" }) }, { ...activity({ taskId: "open", ended: "25:00" }) }, { title: "", category: "focus", state: "done" }],
      memories: [{ area: "cuerpo", text: "Le cuesta madrugar" }, { area: "otra", text: "x" }], suggestions: ["Vale"],
    });
    return Response.json({ output: [{ type: "message", content: [{ type: "output_text", text }] }] });
  });
  const ask = (data: object) => aiApi(new Request("https://pulso.example/api/ai", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "chat", data }),
  }), { OPENAI_API_KEY: "mock" }, { owner: "chat-test" });
  const open = newTask({ title: "Informe", description: "", category: "focus", recurring: false, goal: null, effort: null }, at("08:00"), "open");
  const data = chatPayload([{ from: "user", text: "Hola", at: 1 }, { from: "pulso", text: "¿Cómo vas?", at: 2 }, { from: "user", text: "Cansado", at: 3 }],
    [open], undefined, "", systemFindings([open], now), now);
  const response = await ask(data);
  assert.equal(response.status, 200);
  const { result } = await response.json();
  assert.deepEqual(result.checkin, { mood: null, energy: 2, stress: null, body: null, sleep: 5, note: "" });
  assert.deepEqual(result.activities.map((item: ChatActivity) => [item.taskId, item.ended]), [[null, null], ["open", null]]);
  assert.equal(result.memories.length, 1);
  assert.deepEqual(sent!.input.map(({ role }) => role), ["user", "user", "assistant", "user"]);
  assert.ok(!sent!.input[0].content.includes("mensajes"));
  assert.equal((await ask({ ...data, mensajes: [] })).status, 400);
  assert.equal((await ask({ ...data, mensajes: [{ de: "pulso", texto: "Hola" }] })).status, 400);
});
