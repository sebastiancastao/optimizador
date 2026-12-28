import { createHash, timingSafeEqual } from "node:crypto";
import { aiApi } from "../../../worker/ai-api.mjs";

export const maxDuration = 75;

function denied(error: string, status: number) {
  return Response.json({ error }, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request) {
  const expected = process.env.PULSO_AI_CODE_SHA256;
  if (!expected || !/^[0-9a-f]{64}$/i.test(expected)) return denied("ai_access_unconfigured", 503);
  const code = request.headers.get("authorization")?.match(/^Bearer ([A-Za-z0-9_@.!#$%&*+-]{1,128})$/i)?.[1];
  if (!code || !timingSafeEqual(createHash("sha256").update(code).digest(), Buffer.from(expected, "hex"))) {
    return denied("ai_code_required", 401);
  }

  // Next may construct request.url with its internal hostname. Check the public host instead.
  const host = request.headers.get("host") ?? new URL(request.url).host;
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
  const publicOrigin = (local ? "http://" : "https://") + host;
  // This installation has one shared quota. Never use a visitor-supplied identity.
  return aiApi(request, process.env, { owner: "pulso", publicOrigin });
}
