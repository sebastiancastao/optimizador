import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { aiBackupFrom, aiDefaultModel } from "../worker/ai-api.mjs";

const maxBody = 4_000_000;
const skippedHeaders = new Set(["host", "connection", "keep-alive", "transfer-encoding", "upgrade", "oai-authenticated-user-id"]);

// Values already in the environment win, so .env.local overrides .env.
export function loadEnv() {
  for (const file of [".env.local", ".env"]) {
    if (existsSync(file)) process.loadEnvFile(file);
  }
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBody) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// Serves a fetch-style handler on loopback only. The hosted platform normally supplies the signed-in
// user header; locally it is set from PULSO_LOCAL_USER_ID and any client-sent value is discarded.
export function serve(handler, { port, publicOrigin }) {
  const server = createServer(async (req, res) => {
    try {
      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers)) {
        if (value !== undefined && !skippedHeaders.has(name)) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
      }
      headers.set("oai-authenticated-user-id", process.env.PULSO_LOCAL_USER_ID || "local");

      const body = req.method === "GET" || req.method === "HEAD" ? undefined : await readBody(req);
      if (body === null) return res.writeHead(413).end();

      const forwardedHost = req.headers["x-forwarded-host"];
      const origin = publicOrigin ?? (forwardedHost ? `http://${forwardedHost}` : `http://${req.headers.host}`);
      const response = await handler(new Request(new URL(req.url, origin), { method: req.method, headers, body }));

      res.writeHead(response.status, Object.fromEntries(response.headers));
      if (response.body && req.method !== "HEAD") {
        for await (const chunk of response.body) res.write(chunk);
      }
      res.end();
    } catch (error) {
      console.error(error);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  server.listen(port, "127.0.0.1");
  return server;
}

export function describeAI() {
  const backup = aiBackupFrom(process.env);
  return (process.env.OPENAI_API_KEY
    ? `ChatGPT (OpenAI API): on, model ${process.env.OPENAI_MODEL || aiDefaultModel}`
    : "ChatGPT (OpenAI API): off (set OPENAI_API_KEY in .env)") +
    (backup ? `\nBackup AI: on, model ${backup.model} at ${new URL(backup.url).host}` : "\nBackup AI: off (see AI_BACKUP_URL in .env.example)");
}

export function describeSync() {
  const configured = process.env.SUPABASE_URL && process.env.SUPABASE_SECRET_KEY;
  return configured
    ? `Supabase sync: ${new URL(process.env.SUPABASE_URL).host} as "${process.env.PULSO_LOCAL_USER_ID || "local"}"`
    : "Supabase sync: off (set SUPABASE_URL and SUPABASE_SECRET_KEY in .env)";
}
