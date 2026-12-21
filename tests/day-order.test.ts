import { strict as assert } from "node:assert";
import { test } from "node:test";
import { dayOrder } from "../app/day-order";
import { systemFindings } from "../app/patterns";
import { fromLocalTime, newTask, type Task, type TaskFields } from "../app/tasks";

const now = fromLocalTime("2026-12-20", "19:00");
const date = "2026-12-21";
const at = (time: string) => fromLocalTime(date, time);

function task(id: string, fields: Partial<TaskFields> & { title: string }, extra: Partial<Task> = {}): Task {
  return { ...newTask({ description: "", category: "focus", recurring: false, goal: null, effort: 30, ...fields }, now - 60_000, id), ...extra };
}

const order = (tasks: Task[], context = "", when = now) => dayOrder(tasks, date, when, { findings: systemFindings(tasks, when), context });
const titles = (tasks: Task[], context = "", when = now) => order(tasks, context, when).steps.map((step) => step.title);

test("launches agents first, plans the day, then urgent deep work, and groups short tasks after", () => {
  const tasks = [
    task("mail", { title: "Responder correos", category: "admin", effort: 15, plannedStart: at("08:00") }),
    task("deep", { title: "Auditoría técnica", effort: 90, goal: at("13:00") }),
    task("other", { title: "Propuesta de contenidos", effort: 60, goal: at("18:00") }),
    task("plan", { title: "Planeación del día", category: "planning", effort: 15, plannedStart: at("07:00") }),
    task("agent", { title: "Informe de pagos", execution: "agent", effort: 40, plannedStart: at("07:00") }),
  ];
  assert.deepEqual(titles(tasks), ["Informe de pagos", "Planeación del día", "Auditoría técnica", "Propuesta de contenidos", "Responder correos"]);
  const steps = order(tasks).steps;
  assert.equal(steps[0].start, at("07:00"));
  assert.equal(steps[0].minutes, 5);
  assert.match(steps[0].reasons[0], /^Lánzala primero/);
  assert.equal(steps[1].start, at("07:05"));
  assert.ok(steps[4].reasons.includes("La tenías a las 08:00"));
});

test("keeps fixed commitments in place and fills the time before them instead of losing it", () => {
  const tasks = [
    task("gym", { title: "Gimnasio", category: "personal", effort: 60, plannedStart: at("08:00") }),
    task("long", { title: "Informe trimestral", effort: 90, goal: at("18:00") }),
    task("short", { title: "Revisar métricas", effort: 30, goal: at("18:00") }),
    task("call", { title: "Reunión con el cliente", category: "meetings", effort: 30, plannedStart: at("10:00") }),
  ];
  const steps = order(tasks).steps;
  const gym = steps.find((step) => step.title === "Gimnasio")!;
  assert.equal(gym.start, at("08:00"));
  assert.equal(gym.kind, "fixed");
  assert.equal(steps.find((step) => step.title === "Reunión con el cliente")!.start, at("10:00"));
  // The 90-minute report does not fit before the gym, so the short task takes that time.
  assert.equal(steps.find((step) => step.title === "Revisar métricas")!.start, at("07:00"));
  assert.equal(steps.find((step) => step.title === "Informe trimestral")!.start, at("10:30"));
});

test("moves work that would miss its goal ahead of work with later goals, and says when it still cannot make it", () => {
  const tasks = [
    task("a", { title: "Rediseño de la landing", effort: 120, goal: at("18:00") }, { client: "Vozy" }),
    task("b", { title: "Corregir el sitemap", effort: 60, goal: at("08:30") }),
  ];
  // The client named in the context ranks first, but the sitemap's goal is earlier and would be missed.
  assert.deepEqual(titles(tasks, "La prioridad es Vozy"), ["Corregir el sitemap", "Rediseño de la landing"]);

  const impossible = [task("c", { title: "Migración completa", effort: 180, goal: at("08:00") })];
  assert.match(order(impossible).steps[0].warning!, /^No alcanza su meta de las 08:00/);
});

test("a review waits for the agent it checks, and what does not fit is left for another day", () => {
  const agent = task("agent", { title: "Reporte de ventas", execution: "agent", effort: 60, plannedStart: at("07:00") });
  const review = task("review", { title: "Revisar reporte de ventas", effort: 20, goal: at("19:00"), quality: { kind: "review", of: "agent" } });
  const filler = task("filler", { title: "Escribir artículo", effort: 60, goal: at("19:00") });
  const steps = order([agent, review, filler]).steps;
  const launch = steps.find((step) => step.title === "Reporte de ventas")!;
  const check = steps.find((step) => step.title === "Revisar reporte de ventas")!;
  assert.ok(check.start >= launch.start + 65 * 60_000, "after the agent's estimate");
  assert.equal(steps.find((step) => step.title === "Escribir artículo")!.start, launch.start + 5 * 60_000);

  const huge = Array.from({ length: 4 }, (_, index) => task("h" + index, { title: "Bloque " + index, effort: 240, plannedStart: at("07:00") }));
  const result = order(huge);
  assert.equal(result.steps.length, 3);
  assert.equal(result.later.length, 1);
  assert.match(result.notes.at(-1)!, /^No caben 1 tarea/);
});

test("follows the order the user chose: fixed commitments stay, unlisted tasks keep their place and goals only warn", () => {
  const tasks = [
    task("plan", { title: "Planeación del día", category: "planning", effort: 15, plannedStart: at("07:00") }),
    task("deep", { title: "Auditoría técnica", effort: 60, goal: at("09:00") }),
    task("mail", { title: "Responder correos", category: "admin", effort: 15, goal: at("18:00") }),
    task("call", { title: "Reunión con el cliente", category: "meetings", effort: 30, plannedStart: at("08:00") }),
    task("agent", { title: "Informe de pagos", execution: "agent", effort: 40, goal: at("18:00") }),
  ];
  const suggested = order(tasks);
  assert.equal(suggested.custom, false);
  assert.deepEqual(suggested.steps.map((step) => step.title),
    ["Informe de pagos", "Planeación del día", "Responder correos", "Reunión con el cliente", "Auditoría técnica"]);

  // The user wants the emails first and the audit last; the agent is not in the list, so it keeps its place.
  const mine = dayOrder(tasks, date, now, { findings: systemFindings(tasks, now), manual: ["mail", "plan", "call", "deep"] });
  assert.equal(mine.custom, true);
  assert.deepEqual(mine.steps.map((step) => step.title),
    ["Informe de pagos", "Responder correos", "Planeación del día", "Reunión con el cliente", "Auditoría técnica"]);
  const call = mine.steps.find((step) => step.title === "Reunión con el cliente")!;
  assert.equal(call.start, at("08:00"));
  assert.equal(call.fixed, true);
  // The audit is not moved back up to make its goal: the user only gets the warning.
  const audit = mine.steps.find((step) => step.title === "Auditoría técnica")!;
  assert.equal(audit.start, at("08:30"));
  assert.match(audit.warning!, /^No alcanza su meta de las 09:00/);
  // Times read in the user's order.
  const starts = mine.steps.map((step) => step.start);
  assert.deepEqual(starts, [...starts].sort((a, b) => a - b));
  // An empty list is the suggested order again.
  assert.equal(dayOrder(tasks, date, now, { findings: systemFindings(tasks, now), manual: [] }).custom, false);
});

test("today starts now, past fixed times stop holding a task, and past days have no order", () => {
  const morning = fromLocalTime(date, "11:02");
  const tasks = [
    task("late", { title: "Gimnasio", category: "personal", effort: 60, plannedStart: at("07:00") }),
    task("work", { title: "Auditoría", effort: 60 }),
  ];
  const steps = order(tasks, "", morning).steps;
  assert.ok(steps.every((step) => step.start >= fromLocalTime(date, "11:05")));
  assert.equal(steps.find((step) => step.title === "Gimnasio")!.kind, "habit");
  assert.deepEqual(dayOrder(tasks, "2026-12-19", now, { findings: systemFindings(tasks, now) }).steps, []);
});
