import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { workspaceApi } from "../worker/workspace-api.mjs";
import { describeSync, loadEnv, serve } from "./local-server.mjs";

loadEnv();
const apiPort = Number(process.env.PULSO_API_PORT || 8787);

serve((request) => new URL(request.url).pathname === "/api/workspace"
  ? workspaceApi(request, process.env)
  : new Response(null, { status: 404 }), { port: apiPort });
console.log(describeSync());

// next.config.ts proxies /api/workspace to the API server above while in development.
const nextBin = createRequire(import.meta.url).resolve("next/dist/bin/next");
const next = spawn(process.execPath, [nextBin, "dev", ...process.argv.slice(2)], {
  stdio: "inherit",
  env: { ...process.env, PULSO_API_PORT: String(apiPort) },
});
next.on("exit", (code) => process.exit(code ?? 0));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => next.kill(signal));
