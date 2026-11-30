import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const distribution = import.meta.resolve("@paddleocr/paddleocr-js");
const source = fileURLToPath(new URL("./assets/", distribution));
const files = await readdir(source);
const worker = files.find((file) => /^worker-entry-[\w-]+\.js$/.test(file));
if (!worker) throw new Error("The installed PaddleOCR package does not contain its browser worker.");

const code = await readFile(join(source, worker), "utf8");
await mkdir("public/vendor", { recursive: true });
await writeFile("public/vendor/paddleocr-0.4.2.js", code.replace(/\n\/\/# sourceMappingURL=.*\s*$/, "\n"));
