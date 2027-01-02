import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { aiApi } from "../worker/ai-api.mjs";
import { workspaceApi } from "../worker/workspace-api.mjs";
import { describeAI, describeSync, loadEnv, serve } from "./local-server.mjs";

loadEnv();
const apiPort = Number(process.env.PULSO_API_PORT || 8787);

serve((request) => {
  const path = new URL(request.url).pathname;
  if (path === "/api/workspace") return workspaceApi(request, process.env);
  if (path === "/api/ai") {
    if (!process.env.OPENAI_API_KEY || !process.env.AI_BACKUP_URL) loadEnv();
    return aiApi(request, process.env);
  }
  return new Response(null, { status: 404 });
}, { port: apiPort });
console.log(describeSync());
console.log(describeAI());

// next.config.ts proxies /api/workspace and /api/ai to the API server above while in development.
const nextBin = createRequire(import.meta.url).resolve("next/dist/bin/next");
const next = spawn(process.execPath, [nextBin, "dev", ...process.argv.slice(2)], {
  stdio: "inherit",
  env: { ...process.env, PULSO_API_PORT: String(apiPort) },
});
next.on("exit", (code) => process.exit(code ?? 0));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => next.kill(signal));
