import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { POST } from "../app/api/ai/route";

const code = "demo-access@1";
const origin = "https://pulso.example";
process.env.OPENAI_API_KEY = "mock-key";
process.env.PULSO_AI_CODE_SHA256 = createHash("sha256").update(code).digest("hex");

function analyze(token: string, kind = "day", from = origin) {
  return POST(new Request("http://localhost:3000/api/ai", {
    method: "POST",
    headers: {
      "content-type": "application/json", host: "pulso.example", origin: from,
      "oai-authenticated-user-id": "untrusted", ...(token && { authorization: "Bearer " + token }),
    },
    body: JSON.stringify({ kind, data: {} }),
  }));
}

test("the private route rejects missing or invalid access and cross-origin requests before calling OpenAI", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", () => Response.json({}));
  assert.equal((await analyze("")).status, 401);
  assert.equal((await analyze("wrong")).status, 401);
  assert.equal((await analyze(code, "day", "https://other.example")).status, 403);
  assert.equal((await analyze(code, "other")).status, 400);
  assert.equal(fetch.mock.callCount(), 0);
});

test("both panels can use the public host and neither passes the access code to OpenAI", async (t) => {
  const calls: RequestInit[] = [];
  t.mock.method(globalThis, "fetch", (_url: string, options: RequestInit) => {
    calls.push(options);
    const text = JSON.stringify({ headline: "Listo", summary: "", actions: [], insights: [] });
    return Response.json({ output: [{ type: "message", content: [{ type: "output_text", text }] }] });
  });
  for (const kind of ["day", "actions"]) {
    const response = await analyze(code, kind);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).result.headline, "Listo");
  }
  assert.equal(calls.length, 2);
  assert.ok(!JSON.stringify(calls).includes(code));
});

test("the route distinguishes billing errors from temporary limits without exposing upstream messages", async (t) => {
  let errorCode = "";
  t.mock.method(globalThis, "fetch", () => Response.json({ error: { code: errorCode, message: "private" } }, { status: 429 }));
  for (const [upstream, expected] of [
    ["rate_limit_exceeded", "ai_rate_limited"], ["insufficient_quota", "ai_quota"],
    ["credit_balance_exhausted", "ai_credits"], ["project_spend_limit_exceeded", "ai_project_limit"],
    ["api_key_spend_limit_exceeded", "ai_key_limit"], ["organization_spend_limit_exceeded", "ai_org_limit"],
  ]) {
    errorCode = upstream;
    const response = await analyze(code);
    assert.equal(response.status, 429);
    assert.deepEqual(await response.json(), { error: expected });
  }
});
