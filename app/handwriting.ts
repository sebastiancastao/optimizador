const maxImageSide = 1800;
const modelBase = "https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/";
const modelAsset = (name: string) => ({ url: modelBase + name + "_onnx_infer.tar" });
const detection = "PP-OCRv6_small_det";
const recognition = "PP-OCRv6_small_rec";

export type HandwritingStage = "loading" | "reading";
export type TaskDraft = { title: string; description: string };

type OcrResult = { items: { text: string; score: number }[] };
type WorkerResponse<T> = {
  kind: "worker-transport-response";
  requestId: number;
} & ({ status: "success"; payload: T } | { status: "error"; error: { message: string } });

let reader: Worker | undefined;
let requestId = 0;

// PaddleOCR.js 0.4.2 ships this standalone worker with its runtime already bundled.
function request<T>(worker: Worker, type: "init" | "predict", payload: unknown, signal: AbortSignal, transferables: Transferable[] = []) {
  const id = ++requestId;
  const timeout = type === "init" ? 120_000 : 60_000;
  return new Promise<T>((resolve, reject) => {
    signal.throwIfAborted();
    const timer = window.setTimeout(() => fail(new Error("OCR worker timed out")), timeout);
    const receive = (event: MessageEvent<WorkerResponse<T>>) => {
      const response = event.data;
      if (response?.kind !== "worker-transport-response" || response.requestId !== id) return;
      cleanUp();
      if (response.status === "success") resolve(response.payload);
      else reject(new Error(response.error.message));
    };
    const fail = (reason: Error) => {
      cleanUp();
      reject(reason);
    };
    const interrupt = () => fail(new DOMException("Lectura cancelada", "AbortError"));
    const workerError = () => fail(new Error("OCR worker unavailable"));
    const cleanUp = () => {
      window.clearTimeout(timer);
      signal.removeEventListener("abort", interrupt);
      worker.removeEventListener("message", receive);
      worker.removeEventListener("error", workerError);
      worker.removeEventListener("messageerror", workerError);
    };

    signal.addEventListener("abort", interrupt, { once: true });
    worker.addEventListener("message", receive);
    worker.addEventListener("error", workerError);
    worker.addEventListener("messageerror", workerError);
    try {
      worker.postMessage({ kind: "worker-transport-request", requestId: id, type, payload }, transferables);
    } catch (error) {
      cleanUp();
      reject(error);
    }
  });
}

async function createReader(signal: AbortSignal) {
  const worker = new Worker("/vendor/paddleocr-0.4.2.js", { type: "module" });
  try {
    await request(worker, "init", { options: {
      pipelineConfig: {
        modelSelection: { textDetectionModelName: detection, textRecognitionModelName: recognition },
        assets: { det: modelAsset(detection), rec: modelAsset(recognition) },
        runtimeDefaults: {},
        textDetectionBatchSize: 1,
        textRecognitionBatchSize: 4,
      },
      ortOptions: {
        backend: "wasm", numThreads: 1, disableWasmProxy: true,
        wasmPaths: "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.24.3/dist/",
      },
    } }, signal);
    return worker;
  } catch (error) {
    worker.terminate();
    throw error;
  }
}

async function prepareImage(file: File) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, maxImageSide / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("Canvas unavailable");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await createImageBitmap(canvas);
  } catch {
    throw new Error("No pudimos abrir esa foto. Prueba con un archivo JPG, PNG o WebP.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function readHandwriting(file: File, signal: AbortSignal, setStage: (stage: HandwritingStage) => void) {
  const image = await prepareImage(file);
  let worker: Worker | undefined;
  let isReading = false;
  try {
    signal.throwIfAborted();
    worker = reader ?? await createReader(signal);
    reader = worker;
    isReading = true;
    setStage("reading");
    const [result] = await request<OcrResult[]>(worker, "predict", {
      sources: [{ kind: "imageBitmap", imageBitmap: image }],
      params: { textDetLimitSideLen: 1280, textDetLimitType: "max", textRecScoreThresh: 0.35 },
    }, signal, [image]);
    const lines = result?.items.filter((item) => item.text.trim()) ?? [];
    return { text: lines.map((item) => item.text.trim()).join("\n"), needsReview: lines.some((item) => item.score < 0.75) };
  } catch {
    worker?.terminate();
    if (reader === worker) reader = undefined;
    signal.throwIfAborted();
    throw new Error(isReading
      ? "No pudimos leer esa nota. Intenta con una foto más nítida y bien iluminada."
      : "No pudimos cargar el lector. Revisa tu conexión y vuelve a intentarlo.");
  } finally {
    image.close();
  }
}

export function draftFromHandwriting(text: string): TaskDraft {
  const [firstLine = "", ...lines] = text.trim().split(/\r?\n/);
  const first = firstLine.trim();
  return {
    title: first.slice(0, 100).trimEnd(),
    description: [first.slice(100).trim(), ...lines].join("\n").trim().slice(0, 1200),
  };
}
