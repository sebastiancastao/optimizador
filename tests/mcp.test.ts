import { strict as assert } from "node:assert";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { POST } from "../app/api/mcp/[token]/route";
import * as workspaceRoute from "../app/api/workspace/route";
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
  assert.deepEqual(readOnly.sort(), ["pulso_analisis_guardados", "pulso_analisis_sistemico", "pulso_buscar_tareas", "pulso_conocimiento", "pulso_estrategias", "pulso_productividad", "pulso_resumen_dia", "pulso_sugerir_dia", "pulso_ver_tarea"]);
  assert.equal(tools.length, 22);
  assert.equal(tools.find((tool) => tool.name === "pulso_eliminar_tarea")?.annotations?.destructiveHint, true);
});

test("saves the analysis context from Claude, keeps it across devices and suggests parallel work while an agent runs", async (t) => {
  fakeSupabase(t);
  const { call } = await connect();
  assert.equal((await call("pulso_contexto")).data.contexto, null);
  const saved = await call("pulso_contexto", { texto: "  La prioridad este mes es Vozy.  " });
  assert.equal(saved.error, false, saved.text);
  assert.equal(saved.data.contexto, "La prioridad este mes es Vozy.");
  assert.equal((await call("pulso_analisis_sistemico")).data.contextoDelUsuario, "La prioridad este mes es Vozy.");

  await call("pulso_crear_tarea", { titulo: "Informe semanal", categoria: "admin", porAgenteDeIA: true, iniciar: true });
  await call("pulso_crear_tarea", { titulo: "Optimizar landing", categoria: "focus", cliente: "Vozy" });
  await call("pulso_crear_tarea", { titulo: "Documentar el proceso de reportes", categoria: "planning" });
  const day = (await call("pulso_resumen_dia")).data;
  assert.equal(day.mientrasElAgente.agente.titulo, "Informe semanal");
  assert.equal(day.mientrasElAgente.hazlaEnParalelo.titulo, "Optimizar landing");
  assert.ok(day.mientrasElAgente.hazlaEnParalelo.motivos.includes("Prioridad en tu contexto"));
  assert.equal(day.mientrasElAgente.aplicaPensamientoSistemico.titulo, "Documentar el proceso de reportes");
  const plan = (await call("pulso_sugerir_dia")).data;
  assert.equal(plan.contextoDelUsuario, "La prioridad este mes es Vozy.");
  assert.ok(Array.isArray(plan.loQueYaFunciona) && Array.isArray(plan.masAllaDeTuRutina));
  assert.ok(plan.tareasYaPlaneadas.some((task: { titulo: string }) => task.titulo === "Optimizar landing"));
  assert.match(plan.paraElAgente, /tareas sistémicas nuevas/);
  assert.match(plan.paraElAgente, /no crees ninguna sin que el usuario la elija/);
  assert.equal(plan.ordenPropio, false);
  // Late in the day the open tasks no longer fit and are listed apart; either way the running agent is not a step.
  const ordered = [...plan.ordenSugerido, ...plan.noCabenHoy] as { titulo: string }[];
  assert.ok(ordered.some((step) => step.titulo === "Optimizar landing"));
  assert.ok(!ordered.some((step) => step.titulo === "Informe semanal"));
  const past = await call("pulso_sugerir_dia", { fecha: "2020-01-01" });
  assert.equal(past.error, true);
  assert.equal((await call("pulso_contexto")).data.contexto, "La prioridad este mes es Vozy.");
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

  const stuck = await call("pulso_actualizar_tarea", { id, estado: "cuello_de_botella", motivoCuello: "waiting", minutosPerdidos: 40 });
  assert.equal(stuck.data.tarea.estado, "Cuello de botella", stuck.text);
  assert.equal(stuck.data.tarea.cuelloDeBotella.motivo, "Esperaba a otra persona");
  assert.equal((await call("pulso_buscar_tareas", { estado: "cuello_de_botella" })).data.total, 1);
  assert.equal((await call("pulso_buscar_tareas", { estado: "terminada" })).data.total, 1);
  assert.equal((await call("pulso_productividad", { periodo: "hoy" })).data.cuellosDeBotella.minutosPerdidosReportados, 40);
  assert.equal((await call("pulso_actualizar_tarea", { id, estado: "terminada" })).data.tarea.estado, "Terminada");

  assert.equal((await call("pulso_actualizar_tarea", { id, estado: "en_reproceso" })).error, true);
  const redo = await call("pulso_actualizar_tarea", { id, estado: "en_reproceso", motivoReproceso: "changes" });
  assert.equal(redo.data.tarea.estado, "En reproceso", redo.text);
  assert.equal(redo.data.tarea.reproceso.motivo, "Pidieron cambios");
  assert.equal((await call("pulso_buscar_tareas", { estado: "en_reproceso" })).data.total, 1);
  assert.equal((await call("pulso_productividad", { periodo: "hoy" })).data.reprocesos.reprocesos, 1);
  await call("pulso_cronometro", { id, accion: "terminar" });

  const next = await call("pulso_crear_tarea", { titulo: "Propuesta Acme 2", categoria: "focus", continuaDe: id, proyecto: "Venta" });
  assert.equal(next.data.creada.cliente, "Acme", next.text);
  assert.equal(next.data.creada.proyecto, "Venta");
  assert.equal((await call("pulso_ver_tarea", { id })).data.sigueEn[0].id, next.data.creada.id);
  assert.equal((await call("pulso_actualizar_tarea", { id, continuaDe: next.data.creada.id })).error, true, "no circles");
  assert.equal((await call("pulso_crear_tarea", { titulo: "Otra marca", categoria: "focus", cliente: "Vozy", continuaDe: id })).error, true);
  assert.equal((await call("pulso_buscar_tareas", { proyecto: "venta" })).data.total, 1);
  // A continuation has the same steps with the same progress, also when it is linked later.
  const stepsOf = async (of: string) => (await call("pulso_ver_tarea", { id: of })).data.pasos.map(({ titulo, hecho }: { titulo: string; hecho: boolean }) => titulo + (hecho ? " ✓" : ""));
  const first = await call("pulso_crear_tarea", { titulo: "Video", categoria: "focus", cliente: "Acme", pasos: ["Guion", "Grabar"] });
  await call("pulso_actualizar_tarea", { id: first.data.creada.id, pasosHechos: ["Guion"] });
  const second = await call("pulso_crear_tarea", { titulo: "Video 2", categoria: "focus", continuaDe: first.data.creada.id, pasos: ["grabar", "Publicar"] });
  assert.deepEqual(await stepsOf(second.data.creada.id), ["Guion ✓", "grabar", "Publicar"], second.text);
  const late = await call("pulso_crear_tarea", { titulo: "Video 3", categoria: "focus", cliente: "Acme" });
  await call("pulso_actualizar_tarea", { id: late.data.creada.id, continuaDe: second.data.creada.id, pasosHechos: ["Grabar"] });
  assert.deepEqual(await stepsOf(late.data.creada.id), ["Guion ✓", "grabar ✓", "Publicar"]);
  assert.deepEqual(await stepsOf(first.data.creada.id), ["Guion ✓", "Grabar"], "the previous one does not change");
  for (const { data } of [late, second, first]) await call("pulso_eliminar_tarea", { id: data.creada.id });
  const changed = await call("pulso_actualizar_tarea", { id: next.data.creada.id, cliente: "Vozy" });
  assert.deepEqual([changed.data.tarea.proyecto, changed.data.tarea.continuaDe], [undefined, null]);
  await call("pulso_eliminar_tarea", { id: next.data.creada.id });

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
  assert.match((await call("pulso_eliminar_tarea", { id: "nope" })).text, /No existe una tarea/);
});

test("deletes a task for every device and keeps the others", async (t) => {
  const db = fakeSupabase(t);
  const { call } = await connect();
  const keep = (await call("pulso_crear_tarea", { titulo: "Se queda", categoria: "admin" })).data.creada.id;
  const drop = (await call("pulso_crear_tarea", { titulo: "Sobra", categoria: "focus", iniciar: true })).data.creada.id;

  const deleted = await call("pulso_eliminar_tarea", { id: drop });
  assert.equal(deleted.error, false, deleted.text);
  assert.equal(deleted.data.eliminada.titulo, "Sobra");
  assert.deepEqual(db.tasks().map((task) => task?.id).filter(Boolean), [keep]);
  assert.deepEqual((await call("pulso_buscar_tareas", { estado: "todas" })).data.tareas.map((task: { id: string }) => task.id), [keep]);
  assert.match((await call("pulso_ver_tarea", { id: drop })).text, /No existe una tarea/);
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
  assert.equal((await client.listTools()).tools.length, 22);
  const result = await client.callTool({ name: "pulso_crear_tarea", arguments: { titulo: "Desde Claude", categoria: "planning" } }) as { isError?: boolean };
  assert.equal(result.isError, undefined);
  assert.equal(db.tasks()[0].title, "Desde Claude");
  assert.equal(globalThis.fetch, supabaseFetch);
  await client.close();
});

test("the hosted sync needs the private code once per device and shares the workspace with the MCP connector", async (t) => {
  const code = "codigo-privado";
  Object.assign(process.env, {
    PULSO_AI_CODE_SHA256: createHash("sha256").update(code).digest("hex"),
    SUPABASE_URL: "https://test.supabase.co", SUPABASE_SECRET_KEY: "sb_secret_test", PULSO_LOCAL_USER_ID: "test",
  });
  const db = fakeSupabase(t);
  const url = "https://pulso.example/api/workspace";
  const host = { host: "pulso.example" };

  const locked = await workspaceRoute.GET(new Request(url, { headers: { ...host, "oai-authenticated-user-id": "intruso" } }));
  assert.equal(locked.status, 401);
  assert.equal((await locked.json()).error, "sync_code_required");

  const post = (body: object, headers: Record<string, string> = {}) => workspaceRoute.POST(new Request(url, {
    method: "POST", headers: { ...host, "content-type": "application/json", ...headers }, body: JSON.stringify(body),
  }));
  assert.equal((await post({ code: "otro" })).status, 401);
  assert.equal((await post({ code }, { origin: "https://evil.example" })).status, 403);
  const connected = await post({ code });
  assert.equal(connected.status, 200);
  const cookie = connected.headers.get("set-cookie")!;
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /Secure/);
  assert.match(cookie, /SameSite=Strict/);

  const session = { ...host, cookie: cookie.split(";")[0] };
  const task = {
    id: "1b4e28ba-2fa1-11d2-883f-0016d3cca427", title: "Desde el navegador", description: "", category: "focus", client: null,
    goal: null, effort: null, recurring: false, createdAt: 1, startedAt: null, finishedAt: null, runningSince: null, sessions: [],
  };
  const upload = await workspaceRoute.PATCH(new Request(url, {
    method: "PATCH", headers: { ...session, "content-type": "application/json" },
    body: JSON.stringify({ changes: [{ id: task.id, task, changedAt: 1 }] }),
  }));
  assert.equal(upload.status, 200);
  assert.equal((await upload.json()).tasks[0].title, "Desde el navegador");
  assert.equal((await workspaceRoute.GET(new Request(url, { headers: session }))).status, 200);

  const { call } = await connect();
  assert.equal((await call("pulso_buscar_tareas", { estado: "todas" })).data.tareas[0].titulo, "Desde el navegador");
  assert.equal(db.tasks().length, 1);
});

test("the newest analysis context wins across devices, and settings without one keep it", async (t) => {
  fakeSupabase(t);
  const { call } = await connect();
  await call("pulso_contexto", { texto: "Nuevo" });
  const { workspaceApi } = await import("../worker/workspace-api.mjs");
  const env = { SUPABASE_URL: "https://test.supabase.co", SUPABASE_SECRET_KEY: "sb_secret_test" };
  const patch = (settings: object) => workspaceApi(new Request("http://localhost/api/workspace", {
    method: "PATCH", headers: { "oai-authenticated-user-id": "test", "content-type": "application/json" },
    body: JSON.stringify({ changes: [], settings }),
  }), env);
  // An older device sends an older context and then settings with none: the newer context stays.
  await patch({ clientTargets: {}, changedAt: Date.now(), context: { text: "Viejo", changedAt: 1 } });
  await patch({ clientTargets: { vozy: 50 }, changedAt: Date.now() + 1 });
  assert.equal((await call("pulso_contexto")).data.contexto, "Nuevo");
});

test("saves the user's order for a day, keeps it across devices and goes back to the suggested one", async (t) => {
  fakeSupabase(t);
  const { call } = await connect();
  const tomorrow = dayKey(Date.now() + 24 * 3600_000);
  const create = async (titulo: string, extra: Record<string, unknown> = {}) =>
    (await call("pulso_crear_tarea", { titulo, categoria: "focus", minutosPrevistos: 30, inicioPrevisto: tomorrow + " 09:00", ...extra })).data.creada.id as string;
  const audit = await create("Auditoría técnica", { horaMeta: tomorrow + " 18:00" });
  const mail = await create("Responder correos", { categoria: "admin", minutosPrevistos: 15 });
  const call1 = await create("Reunión semanal", { categoria: "meetings", inicioPrevisto: tomorrow + " 10:00" });

  const unknown = await call("pulso_ordenar_dia", { fecha: tomorrow, tareaIds: [mail, "1-nope"] });
  assert.equal(unknown.error, true);
  assert.match(unknown.text, /1-nope/);

  const saved = await call("pulso_ordenar_dia", { fecha: tomorrow, tareaIds: [mail, audit] });
  assert.equal(saved.error, false, saved.text);
  assert.equal(saved.data.ordenPropio, true);
  const flexible = (steps: { tareaId: string; horaFija: boolean }[]) => steps.filter((step) => !step.horaFija).map((step) => step.tareaId);
  assert.deepEqual(flexible(saved.data.ordenSugerido), [mail, audit]);
  assert.equal(saved.data.ordenSugerido.find((step: { tareaId: string }) => step.tareaId === call1).hora, "10:00");

  // Another device sends older settings: the newer order for the day stays.
  const { workspaceApi } = await import("../worker/workspace-api.mjs");
  const env = { SUPABASE_URL: "https://test.supabase.co", SUPABASE_SECRET_KEY: "sb_secret_test" };
  await workspaceApi(new Request("http://localhost/api/workspace", {
    method: "PATCH", headers: { "oai-authenticated-user-id": "test", "content-type": "application/json" },
    body: JSON.stringify({ changes: [], settings: { clientTargets: {}, changedAt: Date.now() + 5, dayOrders: { [tomorrow]: { ids: [audit, mail], changedAt: 1 } } } }),
  }), env);
  const plan = (await call("pulso_sugerir_dia", { fecha: tomorrow })).data;
  assert.equal(plan.ordenPropio, true);
  assert.deepEqual(flexible(plan.ordenSugerido), [mail, audit]);

  const reset = await call("pulso_ordenar_dia", { fecha: tomorrow });
  assert.equal(reset.data.ordenPropio, false);
  assert.deepEqual(flexible(reset.data.ordenSugerido), [audit, mail]);
});

test("creates systemic analyses with their loops, and replaces them by id", async (t) => {
  fakeSupabase(t);
  const { call } = await connect();
  const base = {
    titulo: "Por qué se retrasan mis entregas", resumen: "La carga genera errores que vuelven como más carga.", variables: [{ nombre: "Carga", estado: "9 h al día" }, { nombre: "Errores" }],
    relaciones: [{ de: "carga", a: "Errores", efecto: "aumenta" }, { de: "Errores", a: "Carga", efecto: "aumenta", conDemora: true }], palancas: [{ titulo: "Revisar antes de entregar" }],
  };
  assert.match((await call("pulso_crear_analisis_sistemico", { ...base, relaciones: [{ de: "Carga", a: "Sueño", efecto: "reduce" }] })).text, /Sueño/);
  const created = await call("pulso_crear_analisis_sistemico", base);
  assert.equal(created.error, false, created.text);
  assert.deepEqual(created.data.ciclos, [{ camino: "Carga → Errores → Carga", tipo: "refuerzo", conDemora: true }]);
  const replaced = await call("pulso_crear_analisis_sistemico", { ...base, id: created.data.id, titulo: "Entregas" });
  assert.equal(replaced.data.id, created.data.id, replaced.text);
  const list = (await call("pulso_analisis_guardados")).data;
  assert.deepEqual([list.total, list.analisis[0].titulo], [1, "Entregas"]);
  assert.equal((await call("pulso_analisis_guardados", { id: created.data.id })).data.palancas[0].titulo, "Revisar antes de entregar");
  assert.equal((await call("pulso_analisis_guardados", { id: "nope" })).error, true);
});

test("saves strategies, progress and body measurements side by side", async (t) => {
  fakeSupabase(t);
  const { call } = await connect();
  assert.match((await call("pulso_guardar_estrategia", { nombre: "Ingresos" })).text, /faltan: inicio, meta/);
  const fields = {
    nombre: "Ingresos", metrica: "millones", inicio: 10, meta: 20, fechaLimite: dayKey(Date.now() + 300 * 86_400_000), escenarios: [{ nombre: "Normal", peso: 70 }, { nombre: "Crisis", peso: 30 }],
    opciones: [{ nombre: "Clientes nuevos", efectos: [1.5, 0.5] }, { nombre: "Esperar", efectos: [0, -0.5] }],
  };
  assert.match((await call("pulso_guardar_estrategia", { ...fields, opciones: [{ nombre: "Mala", efectos: [1] }] })).text, /un efecto por escenario/);
  const saved = await call("pulso_guardar_estrategia", fields);
  assert.equal(saved.error, false, saved.text);
  assert.equal(saved.data.recomendacion.opcion, "Clientes nuevos");
  assert.equal(saved.data.plazo, "Mediano plazo");
  const moved = await call("pulso_guardar_estrategia", { id: saved.data.id, avance: 12 });
  assert.deepEqual([moved.data.avance.actual, moved.data.avance.registros, moved.data.nombre], [12, 1, "Ingresos"], moved.text);

  const body = await call("pulso_fitness", { pesoKg: 80, cinturaCm: 88, cuelloCm: 38, estaturaCm: 178, sexo: "hombre" });
  assert.equal(body.error, false, body.text);
  assert.equal(body.data.origenDeLaGrasa, "estimada con cinta métrica");
  assert.equal(body.data.medidas["Peso (kg)"].ultima, 80);
  assert.equal((await call("pulso_fitness", { nota: "x" })).error, true);
  assert.equal((await call("pulso_estrategias")).data.estrategias.length, 1);
  assert.equal((await call("pulso_fitness")).data.perfil.estaturaCm, 178);
});

test("logs the exercises, the walk and the food of a day, and corrects them", async (t) => {
  fakeSupabase(t);
  const { call } = await connect();
  const name = "pulso_registrar_entrenamiento_y_calorias";
  const fecha = dayKey(Date.now() - 86_400_000);
  const first = await call(name, {
    fecha, entrenamiento: { nombre: "Pierna", ejercicios: [{ nombre: "Sentadilla", series: 4, repeticiones: 10, pesoKg: 62.5, kcal: 120 }, { nombre: "Prensa", kcal: 90 }] },
    caminata: { kcal: 250, pasos: 7000 }, consumo: [{ nombre: "Desayuno", kcal: 500, proteinaG: 30 }, { nombre: "Almuerzo", kcal: 800 }],
  });
  assert.equal(first.error, false, first.text);
  const [day] = first.data.dias;
  assert.deepEqual([day.fecha, day.kcalEjercicio, day.kcalCaminando, day.kcalQuemadas, day.kcalConsumidas], [fecha, 210, 250, 460, 1300]);
  assert.equal(day.entrenamientos[0].ejercicios[0].pesoKg, 62.5);

  // The walk is replaced, food is added, and a correction by id keeps the day and the exercises.
  const second = await call(name, { fecha, caminata: { kcal: 300 }, consumo: [{ nombre: "Cena", kcal: 600 }] });
  assert.deepEqual([second.data.dias[0].kcalCaminando, second.data.dias[0].kcalConsumidas], [300, 1900]);
  const fixed = await call(name, { entrenamiento: { id: day.entrenamientos[0].id, kcalTotal: 260 } });
  assert.deepEqual([fixed.data.dias[0].fecha, fixed.data.dias[0].kcalEjercicio, fixed.data.dias[0].entrenamientos[0].ejercicios.length], [fecha, 260, 2]);

  const shown = (await call("pulso_fitness")).data.entrenamientosYCalorias;
  assert.deepEqual(shown.map((item: { fecha: string; kcalQuemadas: number }) => [item.fecha, item.kcalQuemadas]), [[fecha, 560]]);
  assert.equal((await call(name)).error, true);
  assert.equal((await call(name, { entrenamiento: { nombre: "Vacío" } })).error, true);
  assert.equal((await call(name, { consumo: [{ id: "nope", kcal: 1 }] })).error, true);
  assert.equal((await call(name, { fecha: dayKey(Date.now() + 2 * 86_400_000), caminata: { kcal: 1 } })).error, true);
});

test("food and exercises are saved without calories and with the loose formats models send", async (t) => {
  fakeSupabase(t);
  const { call } = await connect();
  const name = "pulso_registrar_entrenamiento_y_calorias";
  const day = dayKey(Date.now() - 86_400_000);
  const first = await call(name, { fecha: day + "T13:20:00", consumo: [{ nombre: "Almuerzo", proteinaG: null }], entrenamiento: { ejercicios: [{ nombre: "Plancha", minutos: 0.5, kcal: null }, "Sentadilla"] }, caminata: null });
  assert.equal(first.error, false, first.text);
  const [saved] = first.data.dias;
  assert.deepEqual([saved.consumo[0].kcal, saved.kcalConsumidas, saved.comidasSinCalorias], [null, null, 1]);
  assert.deepEqual(saved.entrenamientos[0].ejercicios.map(({ nombre, minutos }: { nombre: string; minutos: number | null }) => [nombre, minutos]), [["Plancha", 1], ["Sentadilla", null]]);
  // The calories arrive later, as text and without a list.
  const later = await call(name, { consumo: JSON.stringify({ id: saved.consumo[0].id, kcal: "650" }) });
  assert.deepEqual([later.data.dias[0].fecha, later.data.dias[0].kcalConsumidas, later.data.dias[0].consumo[0].nombre], [day, 650, "Almuerzo"], later.text);
  assert.equal((await call(name, { consumo: [{}] })).error, true);
});

test("pulso_fitness also saves food and exercise, without any body measurement", async (t) => {
  fakeSupabase(t);
  const { call } = await connect();
  const day = dayKey(Date.now() - 86_400_000);
  const food = await call("pulso_fitness", { fecha: day, consumo: [{ nombre: "Almuerzo" }] });
  assert.equal(food.error, false, food.text);
  assert.deepEqual([food.data.guardado, food.data.dias[0].fecha, food.data.dias[0].consumo[0].nombre], [true, day, "Almuerzo"]);
  const gym = await call("pulso_fitness", { fecha: day, nota: "Sin dolor", entrenamiento: { ejercicios: [{ nombre: "Sentadilla", series: 4 }] } });
  assert.equal(gym.data.dias[0].entrenamientos[0].nota, "Sin dolor", gym.text);
  const both = await call("pulso_fitness", { pesoKg: 80, consumo: [{ nombre: "Cena", kcal: 500 }] });
  assert.equal(both.error, false, both.text);
  assert.equal(both.data.entrenamientosYCalorias.length, 2);
  const rest = await call("pulso_fitness", { fechaDeNacimiento: "1996-02-10", estaturaCm: 180, sexo: "hombre" });
  assert.ok(rest.data.gastoEnReposo.kcalAlDia > 1700 && rest.data.gastoEnReposo.kcalAlDia < 1900, rest.text);
  assert.ok(rest.data.entrenamientosYCalorias.every((item: { gastoTotalEstimado: number; balanceEstimado: number | null }) => item.gastoTotalEstimado > 2000 && item.balanceEstimado === null));
  assert.equal((await call("pulso_fitness", { fechaDeNacimiento: "1996-02-31" })).error, true);
  const nothing = await call("pulso_fitness", { nota: "Almorcé pollo" });
  assert.equal(nothing.error, true);
  assert.match(nothing.text, /"consumo":\[/);
});

test("suggests what to study from the work, and saves topics, research and progress", async (t) => {
  fakeSupabase(t);
  const { call } = await connect();
  await call("pulso_contexto", { texto: "PDS: hago vibe coding y desarrollo una app grande." });
  await call("pulso_crear_tarea", { titulo: "Payroll Fixes", cliente: "PDS", categoria: "focus" });
  const read = await call("pulso_conocimiento", { cliente: "pds" });
  assert.equal(read.error, false, read.text);
  const money = read.data.sugerencias.find(({ id }: { id: string }) => id === "topic-money");
  assert.match(money.porQue, /Payroll Fixes/);
  const accepted = await call("pulso_guardar_conocimiento", { id: "topic-money", estado: "estudiando" });
  assert.deepEqual([accepted.data.estado, accepted.data.cliente, accepted.data.conceptos.length > 2], ["Estudiando", "PDS", true], accepted.text);
  const researched = await call("pulso_guardar_conocimiento", { titulo: "Colas de trabajo", area: "dev", hallazgos: "Resumen", fuentes: [{ titulo: "Doc", url: "https://example.com/doc" }] });
  const noted = await call("pulso_guardar_conocimiento", { id: researched.data.id, aprendido: "Reintentar sin duplicar", estado: "aplicado" });
  assert.deepEqual([noted.data.hallazgos, noted.data.aprendido, noted.data.estado, noted.data.fuentes.length], ["Resumen", "Reintentar sin duplicar", "Aplicado", 1]);
  const again = await call("pulso_conocimiento");
  assert.equal(again.data.temasGuardados.length, 2);
  assert.ok(!again.data.sugerencias.some(({ id }: { id: string }) => id === "topic-money"));
  assert.match((await call("pulso_guardar_conocimiento", { titulo: "colas de trabajo" })).text, /Ya existe/);
  assert.equal((await call("pulso_guardar_conocimiento", { titulo: "X", fuentes: [{ titulo: "x", url: "javascript:alert(1)" }] })).error, true);
  assert.equal((await call("pulso_guardar_conocimiento", { id: "nope" })).error, true);
  assert.deepEqual((await call("pulso_analisis_sistemico")).data.conocimiento.estudiando.map(({ tema }: { tema: string }) => tema), [accepted.data.tema]);
});
