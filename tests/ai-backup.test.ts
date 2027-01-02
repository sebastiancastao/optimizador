import { strict as assert } from "node:assert";
import { test } from "node:test";
import { patternsBrief, patternsPayload, systemFindings } from "../app/patterns";
import { aiApi, aiBackupFrom, aiShrink, aiTrim } from "../worker/ai-api.mjs";

const answer = JSON.stringify({ headline: "Listo", summary: "", insights: [], actions: [] });
const openai = () => Response.json({ output: [{ type: "message", content: [{ type: "output_text", text: answer }] }], usage: { input_tokens: 100, input_tokens_details: { cached_tokens: 60 }, output_tokens: 20 } });
const small = (text = answer) => Response.json({ choices: [{ message: { content: text } }], usage: { prompt_tokens: 50, completion_tokens: 9 } });
const local = { AI_BACKUP_URL: "http://127.0.0.1:11434/v1/", AI_BACKUP_MODEL: "qwen3:1.7b" };
let people = 0;

async function ask(env: object, data: object = { tareas: [] }, kind = "day") {
  const response = await aiApi(new Request("https://pulso.example/api/ai", {
    method: "POST", headers: { "content-type": "application/json", "oai-authenticated-user-id": "u" + people++ }, body: JSON.stringify({ kind, data }),
  }), env);
  return { status: response.status, body: await response.json() };
}

test("ChatGPT answers first and reports its tokens", async (t) => {
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", (url: string) => { calls.push(url); return openai(); });
  const { body } = await ask({ OPENAI_API_KEY: "k1", ...local });
  assert.deepEqual(body.usage, { input: 100, cached: 60, output: 20 });
  assert.equal(body.backup, undefined);
  assert.equal(calls.length, 1);
});

test("without credits the backup answers, and OpenAI is not asked again for a while", async (t) => {
  const calls: { url: string; options: RequestInit }[] = [];
  t.mock.method(globalThis, "fetch", (url: string, options: RequestInit) => {
    calls.push({ url, options });
    return url.includes("openai.com") ? Response.json({ error: { code: "insufficient_quota" } }, { status: 429 }) : small("<think>\n\n</think>\n" + answer);
  });
  const env = { OPENAI_API_KEY: "secret-openai", ...local };
  const first = await ask(env);
  assert.equal(first.status, 200);
  assert.equal(first.body.backup, "ai_quota");
  assert.equal(first.body.model, "qwen3:1.7b");
  assert.equal(calls[1].url, "http://127.0.0.1:11434/v1/chat/completions");
  assert.ok(!JSON.stringify(calls[1].options).includes("secret-openai"));
  assert.match(String(calls[1].options.body), /\/no_think/);
  await ask(env);
  assert.deepEqual(calls.map(({ url }) => url.includes("openai.com")), [true, false, false]);
  // A new key is tried at once.
  await ask({ ...env, OPENAI_API_KEY: "another" });
  assert.ok(calls[3].url.includes("openai.com"));
});

test("a passing limit does not pause OpenAI, a refusal is not taken elsewhere, and a bad backup keeps the first error", async (t) => {
  let reply = () => Response.json({ error: { code: "rate_limit_exceeded" } }, { status: 429 });
  let backup = () => small();
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", (url: string) => { calls.push(url); return url.includes("openai.com") ? reply() : backup(); });
  const env = { OPENAI_API_KEY: "k3", ...local };
  await ask(env);
  await ask(env);
  assert.equal(calls.filter((url) => url.includes("openai.com")).length, 2);
  backup = () => small("no es JSON");
  assert.deepEqual(await ask(env), { status: 429, body: { error: "ai_rate_limited" } });
  reply = () => Response.json({ output: [{ type: "message", content: [{ type: "refusal", refusal: "no" }] }] });
  calls.length = 0;
  assert.equal((await ask(env)).body.error, "ai_refused");
  assert.equal(calls.length, 1);
});

test("the backup works without an OpenAI key and with servers that only know plain JSON", async (t) => {
  const formats: string[] = [];
  t.mock.method(globalThis, "fetch", (_url: string, options: RequestInit) => {
    const { response_format: format } = JSON.parse(String(options.body));
    formats.push(format.type);
    return format.type === "json_schema" ? Response.json({}, { status: 400 }) : small("```json\n" + answer + "\n```");
  });
  const { body } = await ask(local);
  assert.equal(body.backup, "ai_unconfigured");
  assert.deepEqual(formats, ["json_schema", "json_object"]);
  assert.equal((await ask({})).body.error, "ai_unconfigured");
});

test("the backup never records how you are, which small models make up", async (t) => {
  const reply = { reply: "Descansa", checkin: { mood: 3, energy: 3, stress: 2, body: null, sleep: null, note: "Cansado" }, memories: [{ area: "cuerpo", text: "Está cansado" }], suggestions: [],
    activities: [{ title: "Corregir nómina", client: null, category: "admin", taskId: "a2", state: "done", minutes: 50, ended: null }] };
  t.mock.method(globalThis, "fetch", () => small(JSON.stringify(reply)));
  const { body } = await ask(local, { tareas: [{ id: "a2" }], mensajes: [{ de: "usuario", texto: "Terminé la nómina" }] }, "chat");
  assert.equal(body.result.checkin, null);
  assert.deepEqual(body.result.memories, []);
  assert.equal(body.result.activities[0].taskId, "a2");
});

test("data only leaves the computer encrypted", () => {
  assert.equal(aiBackupFrom({ ...local, AI_BACKUP_URL: "http://example.com/v1" }), null);
  assert.equal(aiBackupFrom({ AI_BACKUP_URL: local.AI_BACKUP_URL }), null);
  assert.equal(aiBackupFrom({ ...local, AI_BACKUP_URL: "https://example.com/v1" })!.local, false);
});

test("trimming drops what says nothing and keeps zeros, the conversation and the order that caches best", () => {
  const messages = [{ de: "usuario", texto: "Hola" }];
  const trimmed = aiTrim("chat", { momento: "hoy", tareas: [{ id: "a", meta: null, vencida: false, pasos: [], minutos: 0 }], contextoDelUsuario: "SEO", mensajes: messages });
  assert.deepEqual(trimmed, { contextoDelUsuario: "SEO", momento: "hoy", tareas: [{ id: "a", minutos: 0 }], mensajes: messages });
  assert.equal(Object.keys(trimmed)[0], "contextoDelUsuario");
  assert.equal("conocimiento" in aiTrim("day", { conocimiento: { a: 1 } }), false);
  assert.equal("conocimiento" in aiTrim("plan", { conocimiento: { a: 1 } }), true);
  const data = { nota: "x", tareas: Array.from({ length: 200 }, (_, index) => ({ id: "t" + index, titulo: "Tarea número " + index })) };
  const shrunk = aiShrink(data, 2000);
  assert.ok(JSON.stringify(shrunk).length <= 2000);
  assert.equal(shrunk.tareas[0].id, "t0");
  assert.equal(data.tareas.length, 200);
});

test("the brief patterns say the same in less text", () => {
  const findings = systemFindings([], Date.now());
  assert.equal(patternsBrief(findings).diasDeTrabajo, patternsPayload(findings).diasDeTrabajo);
});
