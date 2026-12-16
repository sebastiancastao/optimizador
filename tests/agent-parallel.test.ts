import { strict as assert } from "node:assert";
import { test } from "node:test";
import { parallelPlan } from "../app/agent-parallel";
import { fromLocalTime, newTask, type Task, type TaskFields } from "../app/tasks";

const now = fromLocalTime("2026-12-16", "10:00");
const minute = 60_000;

function task(title: string, fields: Partial<TaskFields> = {}, changes: Partial<Task> = {}): Task {
  return {
    ...newTask({ title, client: null, category: "focus", description: "", goal: null, effort: null, recurring: false, execution: "personal", ...fields }, now - 60 * minute),
    ...changes,
  };
}
const agentTask = (fields: Partial<TaskFields> = {}) =>
  task("Informe de métricas", { execution: "agent", category: "admin", effort: 40, ...fields }, { startedAt: now - 10 * minute, runningSince: now - 10 * minute });

test("there is no plan unless an agent task is running", () => {
  assert.equal(parallelPlan([task("Algo")], now), null);
  assert.equal(parallelPlan([agentTask(), task("Algo")], now)?.remaining, 30);
});

test("recommends the open task that best fits the agent's window", () => {
  const agent = agentTask({ client: "Vozy" });
  const overdue = task("Propuesta vencida", { goal: now - 30 * minute });
  const short = task("Responder correo", { category: "admin", effort: 15, client: "Vozy" });
  const later = task("Planear trimestre", { category: "planning", plannedStart: now + 3 * 86_400_000 });
  const plan = parallelPlan([agent, overdue, short, later], now)!;
  assert.equal(plan.best?.task, overdue);
  assert.ok(plan.best!.reasons.includes("Su hora meta ya pasó"));
  assert.deepEqual(plan.alternatives.map((item) => item.task), [short, later]);
  assert.ok(plan.alternatives[0].reasons.includes("Mismo cliente que el agente: mantienes el contexto"));
});

test("leaves out running, agent, finished, review-before-result and far-off meeting tasks", () => {
  const agent = agentTask();
  const review = task("Revisar informe", {}, { quality: { of: agent.id, kind: "review" } });
  const running = task("Ya en curso", {}, { startedAt: now - minute, runningSince: now - minute });
  const done = task("Hecha", {}, { finishedAt: now - minute });
  const meeting = task("Reunión de mañana", { category: "meetings", plannedStart: now + 20 * 3_600_000 });
  const soon = task("Reunión ya", { category: "meetings", plannedStart: now + 20 * minute });
  const plan = parallelPlan([agent, review, running, done, meeting, soon, agentTask()], now)!;
  assert.deepEqual([plan.best, ...plan.alternatives].map((item) => item?.task.title), ["Reunión ya"]);
  assert.deepEqual(plan.ownRunning, [running]);
});

test("names the task that applies systemic thinking, and why", () => {
  const agent = agentTask();
  const finishedAgent = task("Borrador de artículo", { execution: "agent" }, { finishedAt: now - 3_600_000 });
  const review = task("Revisar borrador", {}, { quality: { of: finishedAgent.id, kind: "review" } });
  const process = task("Documentar el proceso de onboarding", { category: "planning" });
  const urgent = task("Entregar propuesta", { goal: now + 30 * minute });
  const plan = parallelPlan([agent, finishedAgent, review, process, urgent], now)!;
  assert.equal(plan.best?.task, urgent);
  assert.equal(plan.systemic?.task, review);
  assert.match(plan.systemic!.systemic.join(" "), /Cierra el ciclo del agente/);
  assert.equal(plan.improveAgent, null);
  assert.ok(plan.alternatives.some((item) => item.task === process && item.leverage >= 3));
});

test("without a systemic task, proposes improving the agent's instruction", () => {
  const agent = agentTask();
  const plan = parallelPlan([agent, task("Llamar al banco", { category: "admin" })], now)!;
  assert.equal(plan.systemic, null);
  assert.equal(plan.improveAgent, agent);
});

test("clients named in the user's context go first", () => {
  const agent = agentTask();
  const a = task("Optimizar landing", { client: "Holisteek" });
  const b = task("Optimizar home", { client: "Vozy.ai" });
  assert.equal(parallelPlan([agent, a, b], now, { context: "Este mes la prioridad es Vozy.ai, luego lo demás." })!.best?.task, b);
  assert.equal(parallelPlan([agent, a, b], now, { context: "Prioridad: holisteek" })!.best?.task, a);
});
