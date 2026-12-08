import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describeAI, describeSync, loadEnv, serve } from "./local-server.mjs";

loadEnv();
const entry = resolve("dist/server/index.js");
if (!existsSync(entry)) throw new Error("Missing dist/server/index.js. Run npm run build first.");

const { default: worker } = await import(pathToFileURL(entry).href);
const port = Number(process.env.PORT || 3000);
serve((request) => worker.fetch(request, process.env), { port });
console.log(`Pulso running at http://localhost:${port}`);
console.log(describeSync());
console.log(describeAI());
