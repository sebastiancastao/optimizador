import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { extname, relative, resolve, sep } from "node:path";
import { gzipSync } from "node:zlib";

// Vercel packages Next.js functions directly and does not produce an out/ directory.
if (process.env.VERCEL === "1") process.exit(0);

const types = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".txt": "text/plain; charset=utf-8",
  ".woff2": "font/woff2",
};

const output = resolve("out");
const files = await readdir(output, { recursive: true, withFileTypes: true });
const assets = await Promise.all(files.filter((entry) => entry.isFile()).map(async (file) => {
  const absolute = resolve(file.parentPath, file.name);
  const path = "/" + relative(output, absolute).split(sep).join("/");
  const bytes = await readFile(absolute);
  const type = types[extname(path)] ?? "application/octet-stream";
  if (path === "/vendor/paddleocr-0.4.2.js") {
    return [path, [type, gzipSync(bytes, { level: 9 }).toString("base64"), "gzip"]];
  }
  return [path, [type, bytes.toString("base64")]];
}));
if (!assets.some(([path]) => path === "/index.html")) throw new Error("Missing Next.js export");

// The APIs and the data rules they share are inlined into one module; their top-level names must not clash.
const sources = await Promise.all(["record-store", "wellbeing-data", "plans-data", "layout-data", "workspace-api", "ai-api"].map((name) => readFile("worker/" + name + ".mjs", "utf8")));
const api = sources.join("\n").replace(/^import .* from "\.\/[\w-]+\.mjs";\r?$/gm, "");
const server = api + "\nconst assets = new Map(" + JSON.stringify(assets) + ");\n" + String.raw`
export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path === "/api/workspace") return workspaceApi(request, env);
    if (path === "/api/ai") return aiApi(request, env);
    if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405 });
    const match = assets.get(path === "/" ? "/index.html" : path);
    const asset = match ?? assets.get("/404.html");
    if (!asset) return new Response(null, { status: 404 });
    const [type, content, encoding] = asset;
    const acceptsGzip = encoding && /(?:^|,\s*)gzip(?:\s*,|\s*$)/i.test(request.headers.get("accept-encoding") ?? "");
    let body = null;
    if (request.method !== "HEAD") {
      const decoded = atob(content);
      const bytes = new Uint8Array(decoded.length);
      for (let index = 0; index < decoded.length; index++) bytes[index] = decoded.charCodeAt(index);
      body = encoding && !acceptsGzip ? new Blob([bytes]).stream().pipeThrough(new DecompressionStream(encoding)) : bytes;
    }
    return new Response(body, {
      status: match ? 200 : 404,
      ...(acceptsGzip ? { encodeBody: "manual" } : {}),
      headers: {
        "Content-Type": type,
        "Cache-Control": (path.startsWith("/_next/static/") || path === "/vendor/paddleocr-0.4.2.js") && match ? "private, max-age=31536000, immutable" : "private, no-cache",
        "X-Content-Type-Options": "nosniff",
        ...(encoding ? { Vary: "Accept-Encoding" } : {}),
        ...(acceptsGzip ? { "Content-Encoding": encoding } : {}),
      },
    });
  },
};
`;
await mkdir("dist/server", { recursive: true });
await writeFile("dist/server/index.js", server);
