import { strict as assert } from "node:assert";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { POST } from "../app/api/mcp/[token]/route";
import { createServer } from "../mcp/server";
import { dayKey, type Task } from "../app/tasks";

type Row = { owner_id: string; revision: number; tasks: Record<string, unknown>; settings: object };

/** A minimal stand-in for the Supabase REST table that worker/workspace-api.mjs uses. */
function fakeSupabase(t: import("node:test").TestContext) {
  let row: Row | null = null;
  t.mock.method(globalThis, "fetch", async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    assert.equal(url.pathname, "/rest/v1/pulso_workspaces");
    const method = init?.method ?? "GET";
    if (method === "GET") return Response.json(row ? [row] : []);
    const body = JSON.parse(String(init!.body));
    if (method === "POST") row = { owner_id: body.owner_id, revision: 1, tasks: body.tasks, settings: body.settings ?? {} };
    else if (method === "PATCH") row = { ...row!, revision: body.revision, tasks: body.tasks, ...(body.settings ? { settings: body.settings } : {}) };
    return Response.json([{ revision: row!.revision }]);
  });
  return { tasks: () => Object.values(row?.tasks ?? {}).map((record) => (record as { task: Task }).task) };
}

async function connect() {
  const server = createServer({ SUPABASE_URL: "https://test.supabase.co", SUPABASE_SECRET_KEY: "sb_secret_test", PULSO_LOCAL_USER_ID: "test" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(clientSide);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args }) as { isError?: boolean; content: { text: string }[] };
    return { error: Boolean(result.isError), text: result.content[0].text, data: result.isError ? null : JSON.parse(result.content[0].text) };
  };
  return { client, call };
}

test("lists read-only and write tools", async (t) => {
  fakeSupabase(t);
  const { client } = await connect();
  const { tools } = await client.listTools();
  const readOnly = tools.filter((tool) => tool.annotations?.readOnlyHint).map((tool) => tool.name);
  assert.deepEqual(readOnly.sort(), ["pulso_analisis_sistemico", "pulso_buscar_tareas", "pulso_productividad", "pulso_resumen_dia", "pulso_ver_tarea"]);
  assert.equal(tools.length, 9);
});

test("creates, times and finishes a task, and records a past habit, through the sync API", async (t) => {
  const db = fakeSupabase(t);
  const { call } = await connect();

  const created = await call("pulso_crear_tarea", { titulo: "Propuesta Acme", categoria: "focus", cliente: "Acme", pasos: ["Borrador", "Precio"], iniciar: true });
  assert.equal(created.error, false, created.text);
  const id = created.data.creada.id;
  assert.equal(created.data.creada.estado, "En curso");
  assert.equal(db.tasks()[0].runningSince !== null, true);

  const updated = await call("pulso_actualizar_tarea", { id, pasosHechos: ["borrador"], descripcion: "Para el viernes" });
  assert.deepEqual(updated.data.tarea.pasos.map((step: { hecho: boolean }) => step.hecho), [true, false]);

  const finished = await call("pulso_cronometro", { id, accion: "terminar" });
  assert.equal(finished.data.tarea.estado, "Terminada");
  const stored = db.tasks().find((task) => task.id === id)!;
  assert.equal(stored.sessions.length, 1);
  assert.deepEqual(stored.statusLog!.map(({ status }) => status), ["pending", "running", "done"]);

  const yesterday = dayKey(Date.now() - 86_400_000);
  const habit = await call("pulso_registrar_actividad", { titulo: "Gimnasio", categoria: "personal", inicio: yesterday + " 06:30", minutos: 60 });
  assert.equal(habit.error, false, habit.text);
  assert.equal(habit.data.registrada.minutosRegistrados, 60);
  assert.equal(habit.data.registrada.estado, "Terminada");

  const search = await call("pulso_buscar_tareas", { estado: "todas", texto: "gimnasio" });
  assert.equal(search.data.total, 1);
  const analysis = await call("pulso_analisis_sistemico");
  assert.equal(analysis.data.habitosRegistrados, true);
  assert.ok(analysis.data.factores.some((factor: { nombre: string }) => factor.nombre === "Ejercicio"));
});

test("explains bad input and unknown ids instead of failing", async (t) => {
  fakeSupabase(t);
  const { call } = await connect();
  assert.match((await call("pulso_ver_tarea", { id: "nope" })).text, /No existe una tarea/);
  assert.match((await call("pulso_crear_tarea", { titulo: "X", categoria: "focus", horaMeta: "mañana" })).text, /Fecha no válida/);
  assert.match((await call("pulso_registrar_actividad", { titulo: "X", categoria: "personal", inicio: "2026-01-01 10:00" })).text, /fin o los minutos/);
});

test("the remote endpoint hides itself without the right token and speaks MCP over HTTP with it", async (t) => {
  const token = "x".repeat(43);
  Object.assign(process.env, {
    PULSO_MCP_TOKEN_SHA256: createHash("sha256").update(token).digest("hex"),
    SUPABASE_URL: "https://test.supabase.co", SUPABASE_SECRET_KEY: "sb_secret_test", PULSO_LOCAL_USER_ID: "test",
  });
  const route = (value: string) => ({ params: Promise.resolve({ token: value }) });
  const probe = new Request("https://pulso.example/api/mcp/" + "y".repeat(43), { method: "POST", body: "{}" });
  assert.equal((await POST(probe, route("y".repeat(43)))).status, 404);

  const db = fakeSupabase(t);
  const supabaseFetch = globalThis.fetch;
  // The MCP client's requests go to the route handler; the server's own requests reach the fake Supabase.
  const client = new Client({ name: "remote", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL("https://pulso.example/api/mcp/" + token), {
    fetch: (input, init) => POST(new Request(input, init), route(token)),
  }));
  assert.equal((await client.listTools()).tools.length, 9);
  const result = await client.callTool({ name: "pulso_crear_tarea", arguments: { titulo: "Desde Claude", categoria: "planning" } }) as { isError?: boolean };
  assert.equal(result.isError, undefined);
  assert.equal(db.tasks()[0].title, "Desde Claude");
  assert.equal(globalThis.fetch, supabaseFetch);
  await client.close();
});
