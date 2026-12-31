// Starts the Pulso MCP server over stdio. Claude Code reads .mcp.json; Claude Desktop needs the absolute path to this file.
// Compiles mcp/server.ts (and the app modules it uses) into dist/mcp when the sources are newer than the build.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(root);
for (const file of [".env.local", ".env"]) if (existsSync(file)) process.loadEnvFile(file);

const output = join(root, "dist", "mcp", "mcp", "server.js");
const sources = [
  join(root, "mcp", "server.ts"), join(root, "worker", "workspace-api.mjs"), join(root, "worker", "record-store.mjs"), join(root, "worker", "plans-data.mjs"),
  join(root, "worker", "wellbeing-data.mjs"), join(root, "worker", "layout-data.mjs"),
  ...readdirSync(join(root, "app")).filter((name) => name.endsWith(".ts")).map((name) => join(root, "app", name)),
];
const built = existsSync(output) ? statSync(output).mtimeMs : 0;
if (sources.some((file) => statSync(file).mtimeMs > built)) {
  const require = createRequire(import.meta.url);
  // stdout belongs to the MCP protocol, so the compiler writes to stderr.
  const result = spawnSync(process.execPath, [require.resolve("typescript/bin/tsc"), "-p", "mcp"], { stdio: ["ignore", 2, 2] });
  if (result.status !== 0) {
    console.error("No se pudo compilar el servidor MCP de Pulso.");
    process.exit(1);
  }
}

const { main } = createRequire(import.meta.url)(output);
await main(process.env);
