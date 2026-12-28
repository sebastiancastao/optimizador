import { createHash, timingSafeEqual } from "node:crypto";
import { workspaceApi } from "../../../worker/workspace-api.mjs";

// Cloud sync for the hosted app. This installation has a single workspace (PULSO_LOCAL_USER_ID), shared with the
// MCP connector, so every request must prove it knows the private Pulso code (PULSO_AI_CODE_SHA256).
// A device sends the code once (POST); it is kept in an HttpOnly cookie that page scripts cannot read.
const COOKIE = "pulso_sync";
const YEAR = 365 * 24 * 3600;

function json(value: object, status: number, headers: Record<string, string> = {}) {
  return Response.json(value, { status, headers: { "Cache-Control": "private, no-store", ...headers } });
}

function validCode(code: string | undefined) {
  const expected = process.env.PULSO_AI_CODE_SHA256;
  if (!code || !expected || !/^[0-9a-f]{64}$/i.test(expected) || !/^[A-Za-z0-9_@.!#$%&*+-]{1,128}$/.test(code)) return false;
  return timingSafeEqual(createHash("sha256").update(code).digest(), Buffer.from(expected, "hex"));
}

function cookieCode(request: Request) {
  return request.headers.get("cookie")?.split(/;\s*/).find((part) => part.startsWith(COOKIE + "="))?.slice(COOKIE.length + 1);
}

// Next may construct request.url with its internal hostname. Use the public host for the origin check.
function publicOrigin(request: Request) {
  const host = request.headers.get("host") ?? new URL(request.url).host;
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
  return (local ? "http://" : "https://") + host;
}

function configured() {
  return Boolean(process.env.PULSO_AI_CODE_SHA256 && process.env.PULSO_LOCAL_USER_ID);
}

/** Connects this device: checks the code and remembers it in a cookie. */
export async function POST(request: Request) {
  if (!configured()) return json({ error: "sync_access_unconfigured" }, 503);
  const origin = request.headers.get("origin");
  if (origin && origin !== publicOrigin(request)) return json({ error: "invalid_origin" }, 403);
  const body = await request.json().catch(() => null) as { code?: unknown } | null;
  const code = typeof body?.code === "string" ? body.code.trim() : undefined;
  if (!validCode(code)) return json({ error: "sync_code_invalid" }, 401);
  return json({ connected: true }, 200, {
    "Set-Cookie": `${COOKIE}=${code}; Path=/api/workspace; Max-Age=${YEAR}; HttpOnly; Secure; SameSite=Strict`,
  });
}

async function sync(request: Request) {
  if (!configured()) return json({ error: "sync_access_unconfigured" }, 503);
  if (!validCode(cookieCode(request))) return json({ error: "sync_code_required" }, 401);
  const headers = new Headers(request.headers);
  headers.delete("cookie");
  // The single owner of this installation. Never take an identity from the visitor.
  headers.set("oai-authenticated-user-id", process.env.PULSO_LOCAL_USER_ID!);
  const forwarded = new Request(publicOrigin(request) + "/api/workspace", {
    method: request.method, headers, body: request.method === "PATCH" ? await request.text() : undefined,
  });
  return workspaceApi(forwarded, process.env);
}

export { sync as GET, sync as PATCH };
