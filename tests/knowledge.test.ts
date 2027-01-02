import { strict as assert } from "node:assert";
import { test } from "node:test";
import { dayPlan } from "../app/day-plan";
import { advise, dynamics } from "../app/dynamics";
import { knowledgePayload, learnPayload, studyMinutes, studySuggestions, studyTask, topicProgress, topicsForStrategy } from "../app/knowledge";
import { habitOf, systemFindings } from "../app/patterns";
import { mergePlans, plansFrom, putPlan, type StudyTopic } from "../app/plans";
import { aiApi } from "../worker/ai-api.mjs";
import { fromLocalTime, newTask, type Task, type TaskFields } from "../app/tasks";

const minute = 60_000;
const day = 86_400_000;
const now = fromLocalTime("2026-12-14", "15:00");
const context = "Tengo 2 clientes, PDS y Vozy. En Vozy hago SEO para marcas.\nPDS: desarrollo una app grande con agentes, vibe coding.";
const make = (title: string, client: string | null, daysAgo: number, extra: Partial<Task> = {}): Task => {
  const end = now - daysAgo * day;
  return { ...newTask({ title, client, category: "focus", description: "", goal: null, effort: 30, recurring: false }, end - 30 * minute, title + daysAgo), startedAt: end - 30 * minute, finishedAt: end, sessions: [{ start: end - 30 * minute, end }], ...extra };
};
const work = [
  make("Payroll Fixes", "PDS", 2, { execution: "agent" }), make("Accounting report", "PDS", 3, { execution: "agent" }), make("Las Vegas Paystub Layout", "PDS", 4, { execution: "agent" }),
  make("PR Digital", "Vozy", 2), make("Artículo de blog", "Vozy", 3),
];
const finish = (fields: TaskFields, daysAgo: number): Task => make(fields.title, fields.client ?? null, daysAgo, { category: fields.category });

test("the suggestions follow the work done for each client and show their evidence", () => {
  const found = studySuggestions(work, now, { context, limit: 30 });
  const byId = new Map(found.map((item) => [item.topic.id, item]));
  assert.equal(found[0].topic.id, "topic-review");
  assert.match(byId.get("topic-review")!.reasons.join(" "), /agentes terminaron 3 tareas, y 3 no tienen revisión/);
  assert.match(byId.get("topic-money")!.reasons[0], /Payroll Fixes/);
  assert.ok(found.filter(({ topic }) => topic.area === "dev").every(({ topic }) => topic.client === "PDS"));
  assert.ok(found.filter(({ topic }) => topic.area === "seo").every(({ topic }) => topic.client === "Vozy"));
  assert.ok(!byId.has("topic-release") && !byId.has("topic-estimates"));
  assert.equal(byId.get("topic-ci")!.after, byId.get("topic-tests")!.topic.title);
  assert.deepEqual(studySuggestions([], now, { context }), []);
  // Another client may ask more for a topic, and it still shows for this one.
  const busy = [...work, ...Array.from({ length: 9 }, (_, index) => make("Web bot " + index, "Skyline", index + 1, { execution: "agent" }))];
  const both = { context: context + "\nSkyline: desarrollo herramientas.", limit: 30 };
  assert.equal(studySuggestions(busy, now, both).find(({ topic }) => topic.id === "topic-review")!.topic.client, "Skyline");
  assert.equal(studySuggestions(busy, now, { ...both, client: "pds" }).find(({ topic }) => topic.id === "topic-review")!.topic.client, "PDS");
});

test("what you report and the goals you miss raise the topic that helps", () => {
  const blocked = studySuggestions([make("App", "PDS", 1, { bottleneck: { cause: "info", note: "", lost: null } })], now).find(({ topic }) => topic.id === "topic-intake")!;
  assert.match(blocked.reasons[0], /faltaba información/);
  const late = Array.from({ length: 8 }, (_, index) => make("Tarea " + index, null, index + 1, { goal: now - (index + 1) * day - 20 * minute }));
  assert.match(studySuggestions(late, now).find(({ topic }) => topic.id === "topic-estimates")!.reasons[0], /8 de 8/);
});

test("saved topics stop being suggested, and their progress comes from their tasks", () => {
  const { topic } = studySuggestions(work, now, { context })[0];
  const saved: StudyTopic = { ...topic, status: "known" };
  assert.ok(!studySuggestions(work, now, { context, topics: [saved] }).some((item) => item.topic.id === topic.id));
  const study = studyTask(topic);
  const practice = studyTask(topic, "practice");
  for (const fields of studySuggestions(work, now, { context, limit: 30 }).flatMap((item) => [studyTask(item.topic), studyTask(item.topic, "practice")])) assert.ok(fields.title.length <= 100 && fields.description.length <= 1200, fields.title);
  const tasks = [...work, finish(study, 1), finish(practice, 0)];
  assert.equal(habitOf(tasks[5]), "learning");
  const progress = topicProgress(topic, tasks, now);
  assert.deepEqual([progress.minutes, progress.study, progress.practiced], [60, null, true]);
  assert.equal(studyMinutes(tasks, now), 30);
});

test("topics sync, and unsafe links are dropped", () => {
  const { topic } = studySuggestions(work, now, { context })[0];
  const plans = putPlan(undefined, "topics", { ...topic, sources: [{ title: "Bien", url: "https://example.com" }, { title: "Mal", url: "javascript:alert(1)" }] });
  const stored = mergePlans(plans, null)!.topics[0] as StudyTopic;
  assert.deepEqual(stored.sources, [{ title: "Bien", url: "https://example.com" }]);
  assert.deepEqual({ ...stored, sources: [] }, { ...topic, sources: [] });
  assert.equal(plansFrom({ topics: [{ ...topic, title: " " }] }), null);
});

test("learning joins the system, the advice, the day and the strategies", () => {
  const study = studySuggestions(work, now, { context, limit: 24 });
  const without = dynamics(work, [], now).variables.find(({ id }) => id === "learn")!;
  assert.deepEqual([without.score, without.measured], [null, false]);
  const tasks = [...work, finish(studyTask(study[0].topic), 1)];
  const model = dynamics(tasks, [], now);
  const learn = model.variables.find(({ id }) => id === "learn")!;
  assert.deepEqual([learn.score, learn.series.at(-1)!.value], [25, 30]);
  // Each day counts only its own minutes.
  assert.equal(learn.series.reduce((sum, { value }) => sum + (value ?? 0), 0), 30);
  const findings = systemFindings(work, now);
  assert.ok(advise(model, work, findings, now, 9, study[0]).some(({ id, action }) => id === "study:topic-review" && action?.kind === "add"));
  const plan = dayPlan(work, "2026-12-15", now, { findings, context });
  assert.equal(plan.find(({ id }) => id === "beyond:study")?.draft?.title, studyTask(study[0].topic).title);
  // Nothing more to propose the day after studying.
  assert.ok(!dayPlan(tasks, "2026-12-15", now, { findings, context }).some(({ id }) => id === "beyond:study"));
  const seo = topicsForStrategy("Crecer en SEO", study);
  assert.ok(seo.related && seo.items.every(({ topic }) => topic.area === "seo"));
  assert.equal(topicsForStrategy("Ahorrar", study).related, false);
  JSON.stringify([knowledgePayload(tasks, [], study, now), learnPayload(tasks, [], study, "¿Qué aprendo?", now)]);
});

test("the topics of the AI are cleaned before they reach the page", async (t) => {
  const topic = { title: "Idempotencia", client: "PDS", area: "raro", what: "Qué", why: "Por qué", concepts: ["Clave", "Clave"], practice: { title: "Probar un pago repetido", minutes: 9999, steps: ["Uno"] }, minutes: 30, check: "Nada se paga dos veces" };
  const answer = { headline: "Aprende", summary: "", insights: [], actions: [], topics: [topic, { ...topic, title: "idempotencia" }, { ...topic, title: "" }] };
  t.mock.method(globalThis, "fetch", async () => Response.json({ output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(answer) }] }] }));
  const response = await aiApi(new Request("http://localhost/api/ai", { method: "POST", headers: { "content-type": "application/json", "oai-authenticated-user-id": "learn-test" }, body: JSON.stringify({ kind: "learn", data: {} }) }), { OPENAI_API_KEY: "test" });
  const { result } = await response.json();
  assert.equal(result.topics.length, 1);
  assert.deepEqual([result.topics[0].area, result.topics[0].concepts, result.topics[0].practice.minutes], ["other", ["Clave"], 30]);
});
