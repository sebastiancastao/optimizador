import assert from "node:assert/strict";
import test from "node:test";
import { hasAccessCode, requestChat } from "../app/ai.js";

test("an accepted code is kept when OpenAI fails, and a rejected one is not", async (t) => {
  const sent: (string | undefined)[] = [];
  let reply = { error: "ai_code_required", status: 401 };
  t.mock.method(globalThis, "fetch", (_url: string, init: RequestInit) => {
    sent.push((init.headers as Record<string, string>).Authorization);
    return Promise.resolve(Response.json({ error: reply.error }, { status: reply.status }));
  });

  assert.deepEqual(await requestChat({}, undefined, "wrong@1"), { error: "Código incorrecto. Inténtalo de nuevo.", needsCode: true });
  assert.equal(hasAccessCode(), false);

  reply = { error: "ai_access_unconfigured", status: 503 };
  await requestChat({}, undefined, "unchecked@1");
  assert.equal(hasAccessCode(), false);

  reply = { error: "ai_credits", status: 429 };
  const failure = await requestChat({}, undefined, "right@1");
  assert.ok("error" in failure && !failure.needsCode && /saldo/.test(failure.error));
  assert.equal(hasAccessCode(), true);

  // "Reintentar" sends no code of its own.
  await requestChat({});
  assert.equal(sent.at(-1), "Bearer right@1");
});
