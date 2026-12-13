import { strict as assert } from "node:assert";
import { test } from "node:test";
import { systemPayload, systemSample } from "../app/system";
import { fromLocalTime, newSubtask, newTask, type Task } from "../app/tasks";
import { aiApi } from "../worker/ai-api.mjs";

const now = fromLocalTime("2026-12-13", "15:00");
const source = newTask({ title: "Borrador", description: "Propuesta de diseño", category: "focus", recurring: false, goal: null, effort: 30 }, now, "a");
const review: Task = {
  ...source, id: "b", title: "Segunda lectura", quality: { kind: "review", of: source.id }, reward: "never",
  subtasks: [newSubtask("Validar alcance"), { ...newSubtask("Definir precio"), done: true }],
};
const personal: Task = { ...source, id: "c", category: "personal", title: "Cita", finishedAt: now };

test("system input includes meaning, steps, existing quality links and reward choices only for sampled tasks", () => {
  const { tareas } = systemPayload([source, review, personal], 3, "hoy", now);
  assert.equal(tareas[0].descripcion, source.description);
  assert.deepEqual(tareas[1].pasosPendientes, ["Validar alcance"]);
  assert.equal(tareas[1].pasosCompletados, 1);
  assert.equal(tareas[1].mejora?.de, "a");
  assert.equal(tareas[1].premio, null);
  assert.ok(tareas[2].premio?.ganado);
  assert.equal("sessions" in tareas[0], false);
  assert.equal(systemPayload([review], 1, "hoy", now).tareas[0].mejora?.de, null);
});

test("prioritizes open reviews and includes their sources while bounding the request size", () => {
  const many = Array.from({ length: 80 }, (_, i) => ({
    ...personal, id: String(i).padStart(64, "0"), title: "雪".repeat(100), description: "雪".repeat(1200), client: "雪".repeat(60),
    subtasks: Array.from({ length: 50 }, () => newSubtask("雪".repeat(200))),
  }));
  const all = [...many, { ...source, finishedAt: now - 1 }, review];
  const sample = systemSample(all);
  assert.equal(sample.length, 40);
  assert.equal(sample[0].id, review.id);
  assert.equal(sample[1].id, source.id);
  const data = systemPayload(sample, all.length, "todo", now);
  assert.equal(data.totalEnPeriodo, all.length);
  assert.ok(Buffer.byteLength(JSON.stringify({ kind: "system", data })) < 150_000);
});

function request(tasks = [source, review, personal]) {
  return aiApi(new Request("https://pulso.example/api/ai", {
    method: "POST",
    headers: { "content-type": "application/json", "oai-authenticated-user-id": "test" },
    body: JSON.stringify({ kind: "system", data: systemPayload(tasks, tasks.length, "hoy", now) }),
  }), { OPENAI_API_KEY: "mock" });
}

test("system analysis requests a strict model and keeps only grounded, distinct connections and cycles", async (t) => {
  const link = { fromId: "a", toId: "b", kind: "unblocks", reason: "Se necesita una versión que leer." };
  const loop = {
    kind: "balancing", steps: ["Más errores detectados", "Más revisiones", "Menos errores pendientes"],
    taskIds: ["a", "b"], evidence: "Se coteja el borrador.", indicator: "Contar las correcciones en cada entrega.",
  };
  const system = {
    relations: [link, link, { ...link, fromId: "b", toId: "a" }, { ...link, toId: "a" }, { ...link, toId: "missing" }],
    loops: [loop, { ...loop, taskIds: ["missing"] }, { ...loop, steps: ["Sin cierre"] }],
  };
  const api = t.mock.method(globalThis, "fetch", (_url: string, init: RequestInit) => {
    const text = JSON.stringify({ headline: "Revisa antes de enviar", summary: "", insights: [], system,
      actions: [{ title: "Leer", taskId: "b" }, { title: "Comprobar", taskId: "unknown" }] });
    return Response.json({ output: [{ type: "message", content: [{ type: "output_text", text }] }] });
  });
  const response = await request();
  assert.equal(response.status, 200);
  const { result } = await response.json();
  assert.deepEqual(result.system, { relations: [link], loops: [loop] });
  assert.equal(result.actions[0].taskId, "b");
  assert.equal(result.actions[1].taskId, null);
  const options = api.mock.calls[0].arguments[1] as RequestInit;
  const body = JSON.parse(String(options.body));
  assert.equal(body.text.format.strict, true);
  assert.ok(body.text.format.schema.required.includes("system"));
  assert.equal(body.store, false);
  assert.match(body.instructions, /pensamiento sistémico/);
});

test("rejects empty or ambiguous task sets before contacting the model", async (t) => {
  const api = t.mock.method(globalThis, "fetch", () => Response.json({}));
  assert.equal((await request([])).status, 400);
  assert.equal((await request([source, source])).status, 400);
  assert.equal(api.mock.callCount(), 0);
});
