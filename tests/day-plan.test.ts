import { strict as assert } from "node:assert";
import { test } from "node:test";
import { dayPlan, dayPlanPayload, suggestionTask } from "../app/day-plan";
import { systemFindings } from "../app/patterns";
import { dayKey, fromLocalTime, newTask, type Task } from "../app/tasks";
import { aiApi } from "../worker/ai-api.mjs";

const minute = 60_000;
const day = 86_400_000;
// A Sunday evening; the plan is for Monday 2026-12-21.
const now = fromLocalTime("2026-12-20", "19:00");
const monday = "2026-12-21";
const midnight = fromLocalTime("2026-12-20");

function timed(id: string, title: string, category: Task["category"], start: number, minutes: number, extra: Partial<Task> = {}): Task {
  return {
    ...newTask({ title, description: "", category, recurring: false, goal: null, effort: null }, start, id),
    startedAt: start, finishedAt: start + minutes * minute, sessions: [{ start, end: start + minutes * minute }], ...extra,
  };
}

/** 42 days: exercise at 06:30 on Mondays, Wednesdays and Fridays, with longer work days after it. */
function history() {
  const tasks: Task[] = [];
  for (let index = 1; index <= 42; index++) {
    const key = dayKey(midnight - index * day + 3_600_000);
    const weekday = (new Date(fromLocalTime(key, "12:00") + 5 * 3_600_000).getUTCDay() + 6) % 7;
    const exercised = weekday === 0 || weekday === 2 || weekday === 4;
    if (exercised) tasks.push(timed("gym-" + index, "Gimnasio", "personal", fromLocalTime(key, "06:30"), 60));
    // Distinct titles, so the work is not one repeated action.
    const name = "abcdefghijklmnopqrstuvwxyz"[index % 26] + "abcdefghijklmnopqrstuvwxyz"[Math.floor(index / 26)];
    tasks.push(timed("work-" + index, "Proyecto " + name, "focus", fromLocalTime(key, "09:00"), exercised ? 300 : 150, { client: "Acme" }));
  }
  return tasks;
}

const plan = (tasks: Task[], date = monday, at = now) => dayPlan(tasks, date, at, { findings: systemFindings(tasks, at), context: "" });

test("puts a helpful habit on its usual day at its usual time, and leaves it out once it is planned", () => {
  const tasks = history();
  const gym = plan(tasks).find((item) => item.id === "works:habit:exercise");
  assert.ok(gym, "exercise is suggested");
  assert.equal(gym.group, "works");
  assert.equal(gym.start, fromLocalTime(monday, "06:30"));
  assert.equal(gym.minutes, 60);
  assert.match(gym.why, /Días con ejercicio/);

  const fields = suggestionTask(gym)!;
  assert.equal(fields.plannedStart, gym.start);
  assert.equal(fields.goal, gym.start! + 60 * minute);
  assert.equal(fields.category, "personal");

  const planned = timed("gym-monday", "Gimnasio", "personal", fromLocalTime(monday, "06:30"), 60, { finishedAt: null, sessions: [], startedAt: null, plannedStart: fromLocalTime(monday, "06:30") });
  assert.equal(plan([...tasks, planned]).find((item) => item.id === "works:habit:exercise"), undefined);
});

test("an activity done less than it could be is added on the work day furthest from its usual one", () => {
  const tasks: Task[] = [];
  for (let index = 1; index <= 42; index++) {
    const key = dayKey(midnight - index * day + 3_600_000);
    const tuesday = (new Date(fromLocalTime(key, "12:00") + 5 * 3_600_000).getUTCDay() + 6) % 7 === 1;
    if (tuesday) tasks.push(timed("run-" + index, "Correr", "personal", fromLocalTime(key, "06:00"), 40));
    tasks.push(timed("work-" + index, "Proyecto " + "abcdefghijklmnopqrstuvwxyz"[index % 26] + "abcdefghijklmnopqrstuvwxyz"[Math.floor(index / 26)],
      "focus", fromLocalTime(key, "08:00"), tuesday ? 300 : 150));
  }
  assert.equal(plan(tasks).find((item) => item.id === "works:habit:exercise"), undefined);
  assert.ok(plan(tasks, "2026-12-22").find((item) => item.id === "works:habit:exercise"), "usual Tuesday");
  assert.ok(plan(tasks, "2026-12-25").find((item) => item.id === "works:habit:exercise"), "furthest work day: Friday");
});

test("asks to review agent work nobody checked, sized by past reviews, and stops once a review is open", () => {
  const tasks = history();
  const agent = (id: string, title: string, at: number) => ({ ...timed(id, title, "focus", at, 20), execution: "agent" as const, client: "Acme" });
  const reports = [agent("a1", "Informe de pagos", now - 2 * day), agent("a2", "Informe de rechazos", now - day)];
  const pastReview = { ...timed("r0", "Revisar resultado de IA: Viejo", "focus", now - 20 * day, 30), quality: { kind: "review" as const, of: "old" }, effort: 10 };
  const review = plan([...tasks, ...reports, pastReview]).find((item) => item.id === "beyond:review");
  assert.ok(review);
  assert.equal(review.title, "Revisar 2 entregas de agentes de IA");
  assert.equal(review.minutes, 60);
  assert.equal(review.draft!.steps.length, 2);
  assert.match(review.draft!.steps[0], /^Probar y revisar: Informe de rechazos \(Acme, 19 de dic/);
  assert.deepEqual(review.draft!.quality, { kind: "review", of: "a2" });
  assert.equal(review.draft!.client, "Acme");

  const open = { ...newTask({ title: "Revisar", description: "", category: "focus", recurring: false, goal: null, effort: 30, plannedStart: fromLocalTime(monday, "10:00") }, now, "r1"), quality: { kind: "review" as const, of: "a1" } };
  assert.equal(plan([...tasks, ...reports, open]).find((item) => item.id === "beyond:review"), undefined);
});

test("goes beyond the routine: a template for work that drifts, delegation for manual repeats and a quiet client", () => {
  const tasks = history();
  const report = (index: number) => timed("rep-" + index, "Reporte semanal de ventas", "admin", now - index * 3 * day, 50, { effort: 20, client: "Beta" });
  const extra = [1, 2, 3, 4].map(report);
  const items = plan([...tasks, ...extra]);
  const template = items.find((item) => item.id === "beyond:template");
  assert.ok(template);
  assert.match(template.title, /^Plantilla para «Reporte semanal de ventas»/);
  assert.equal(template.draft!.quality!.kind, "template");
  const delegate = items.find((item) => item.id === "beyond:delegate");
  assert.ok(delegate);
  assert.match(delegate.title, /^Delegar «Reporte semanal de ventas» a un agente de IA/);

  const quiet = [1, 2, 3].map((index) => timed("old-" + index, "Auditoría " + index, "focus", now - (10 + index) * day, 60, { client: "Gamma" }));
  const balance = plan([...tasks, ...quiet]).find((item) => item.id === "beyond:balance");
  assert.ok(balance);
  assert.match(balance.why, /^Gamma lleva 11 días sin actividad/);
});

test("closes the loop with a weekly review on Mondays and Fridays only, and never plans a past day", () => {
  const tasks = history();
  assert.ok(plan(tasks).some((item) => item.id === "beyond:weekly"));
  assert.equal(plan(tasks, "2026-12-22").some((item) => item.id === "beyond:weekly"), false);
  assert.deepEqual(plan(tasks, "2026-12-19"), []);
});

test("places suggestions in free time, after now on the current day, without overlapping planned tasks", () => {
  const tasks = history();
  const at = fromLocalTime(monday, "10:02");
  const meeting = newTask({ title: "Comité", description: "", category: "meetings", recurring: false, goal: null, effort: 60, plannedStart: fromLocalTime(monday, "10:05") }, at, "m");
  const items = dayPlan([...tasks, meeting], monday, at, { findings: systemFindings(tasks, at), context: "" });
  const busy: [number, number][] = [[fromLocalTime(monday, "10:05"), fromLocalTime(monday, "11:05")]];
  for (const item of items.filter((entry) => entry.start !== null)) {
    assert.ok(item.start! >= fromLocalTime(monday, "10:05"), item.title + " starts after now");
    const end = item.start! + item.minutes * minute;
    for (const [start, stop] of busy) assert.ok(end <= start || item.start! >= stop, item.title + " overlaps");
    busy.push([item.start!, end]);
  }
});

test("the AI plan keeps only valid, distinct proposed tasks and the payload stays small", async (t) => {
  const tasks = history();
  const findings = systemFindings(tasks, now);
  const data = dayPlanPayload(tasks, monday, now, findings, plan(tasks));
  assert.equal(data.fecha, monday);
  assert.equal(data.diaDeLaSemana, "Lunes");
  assert.ok(Buffer.byteLength(JSON.stringify({ kind: "plan", data })) < 150_000);

  const good = { title: "Escribir guía de enlazado", client: "Acme", category: "focus", start: "08:30", minutes: 45, why: "Reduce retrabajo.", check: "Menos correcciones." };
  let sent: { text?: { format?: { schema?: { properties?: object } } } } = {};
  t.mock.method(globalThis, "fetch", (_url: string, init: RequestInit) => {
    sent = JSON.parse(String(init.body));
    const text = JSON.stringify({
      headline: "Palanca", summary: "", insights: [], actions: [{ title: "x", detail: "", taskId: null, minutes: null }],
      tasks: [good, good, { ...good, title: "Otra", category: "nope" }, { ...good, title: "Hora rara", start: "8h", minutes: 999, client: "" }],
    });
    return Response.json({ output: [{ type: "message", content: [{ type: "output_text", text }] }] });
  });
  const response = await aiApi(new Request("https://pulso.example/api/ai", {
    method: "POST", headers: { "content-type": "application/json", "oai-authenticated-user-id": "test" },
    body: JSON.stringify({ kind: "plan", data }),
  }), { OPENAI_API_KEY: "mock" });
  assert.equal(response.status, 200);
  const { result } = await response.json();
  assert.ok("tasks" in (sent.text!.format!.schema!.properties ?? {}));
  assert.deepEqual(result.actions, []);
  assert.deepEqual(result.tasks, [good, { ...good, title: "Hora rara", start: null, minutes: null, client: null }]);
});
