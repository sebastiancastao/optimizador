import type { FaceLandmarker } from "@mediapipe/tasks-vision";
import type { InferenceSession } from "onnxruntime-web/wasm";
import { type Emotion, emotionFrom } from "./emotions";
import type { FaceSignals } from "./wellbeing";

// Reads your expression with two free models that run in this browser: one finds the face and its gestures, the other recognizes
// the emotion. Frames are never stored or sent anywhere, and no AI service takes part.
// Keep this version: from 1.0 on, the package sends usage metrics to Google.
const wasmPath = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm";
const modelPath = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";
// EmotiEffLib (Apache 2.0), fixed to one commit. 16 MB, downloaded once and kept by the browser.
const emotionPath = "https://cdn.jsdelivr.net/gh/sb-ai-lab/EmotiEffLib@8de2d590c5d6174cd6c381848db64da54daff46f/models/affectnet_emotions/onnx/enet_b0_8_va_mtl.onnx";
// Must match the version in package.json.
const runtimePath = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.wasm";
const EMOTION_SIZE = 224;
/** What the model was trained with, by color channel. */
const channelMean = [0.485, 0.456, 0.406];
const channelSpread = [0.229, 0.224, 0.225];
/** Frames used for the emotion: enough to ignore a passing gesture. */
const EMOTION_FRAMES = 4;
const FRAMES = 8;
const FRAME_GAP = 350;
const FRAME_TIMEOUT = 8_000;
const MIN_FRAMES = 3;

export type CameraProblem = "unsupported" | "denied" | "missing" | "busy" | "model" | "noFace";
export const cameraProblems: Record<CameraProblem, string> = {
  unsupported: "Este navegador no permite usar la cámara aquí. Abre Pulso con https o en localhost.",
  denied: "El navegador tiene bloqueada la cámara para Pulso. Permítela en el candado de la barra de direcciones.",
  missing: "No se encontró ninguna cámara.",
  busy: "Otra aplicación está usando la cámara. Se intentará de nuevo en la próxima lectura.",
  model: "No se pudo cargar el modelo de expresión. Revisa tu conexión.",
  noFace: "No se vio tu cara con claridad, así que no se guardó nada.",
};
export class CameraError extends Error {
  constructor(readonly problem: CameraProblem) {
    super(cameraProblems[problem]);
  }
}

let model: Promise<FaceLandmarker> | undefined;

function loadModel() {
  model ??= import("@mediapipe/tasks-vision").then(async ({ FaceLandmarker: Landmarker, FilesetResolver }) =>
    Landmarker.createFromOptions(await FilesetResolver.forVisionTasks(wasmPath), {
      baseOptions: { modelAssetPath: modelPath, delegate: "CPU" }, runningMode: "IMAGE", numFaces: 1, outputFaceBlendshapes: true,
    }));
  model.catch(() => { model = undefined; });
  return model;
}

let emotionModel: Promise<InferenceSession> | undefined;

function loadEmotionModel() {
  emotionModel ??= import("onnxruntime-web/wasm").then(async ({ env, InferenceSession: Session }) => {
    env.wasm.wasmPaths = { wasm: runtimePath };
    env.wasm.numThreads = 1;
    return Session.create(emotionPath, { executionProviders: ["wasm"] });
  });
  emotionModel.catch(() => { emotionModel = undefined; });
  return emotionModel;
}

/** The face alone, as the emotion model expects it: 224 × 224, by channel. */
function faceInput(image: ImageBitmap, points: { x: number; y: number }[]): Float32Array | null {
  const [xs, ys] = [points.map(({ x }) => x * image.width), points.map(({ y }) => y * image.height)];
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  // The points stop at the edge of the face; the model learned from slightly wider crops.
  const [airX, airY] = [(right - left) * 0.08, (bottom - top) * 0.08];
  const context = new OffscreenCanvas(EMOTION_SIZE, EMOTION_SIZE).getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(image, left - airX, top - airY, right - left + 2 * airX, bottom - top + 2 * airY, 0, 0, EMOTION_SIZE, EMOTION_SIZE);
  const { data } = context.getImageData(0, 0, EMOTION_SIZE, EMOTION_SIZE);
  const size = EMOTION_SIZE * EMOTION_SIZE;
  const input = new Float32Array(3 * size);
  for (let pixel = 0; pixel < size; pixel++) {
    for (let channel = 0; channel < 3; channel++) input[channel * size + pixel] = (data[pixel * 4 + channel] / 255 - channelMean[channel]) / channelSpread[channel];
  }
  return input;
}

async function emotionOf(session: InferenceSession, faces: Float32Array[]) {
  const { Tensor } = await import("onnxruntime-web/wasm");
  const outputs: Float32Array[] = [];
  for (const face of faces) {
    const result = await session.run({ [session.inputNames[0]]: new Tensor("float32", face, [1, 3, EMOTION_SIZE, EMOTION_SIZE]) });
    outputs.push(result[session.outputNames[0]].data as Float32Array);
  }
  return emotionFrom(outputs);
}

/** TypeScript's ImageCapture lacks grabFrame. It also works while the tab is in the background, unlike a video element. */
type Grabber = { grabFrame(): Promise<ImageBitmap> };
type GrabberClass = new (track: MediaStreamTrack) => Grabber;

function within<T>(promise: Promise<T>, milliseconds: number) {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), milliseconds);
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

function openProblem(error: unknown): CameraProblem {
  const name = (error as Error)?.name;
  return name === "NotAllowedError" || name === "SecurityError" ? "denied" : name === "NotFoundError" || name === "OverconstrainedError" ? "missing" : "busy";
}

/** Turns the camera on for about three seconds, turns it off and recognizes the expression. emotion: null when its model could not load. */
export async function readFace(): Promise<{ face: FaceSignals; emotion: Emotion | null }> {
  if (!navigator.mediaDevices?.getUserMedia) throw new CameraError("unsupported");
  // The model loads first, so the camera is on only while it is needed.
  const landmarker = await loadModel().catch(() => { throw new CameraError("model"); });
  const emotions = await loadEmotionModel().catch((error) => { console.warn("Pulso: el modelo de emociones no cargó.", error); return null; });
  const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: "user" }, audio: false })
    .catch((error) => { throw new CameraError(openProblem(error)); });
  const faces: Float32Array[] = [];
  let face: FaceSignals;
  const video = document.createElement("video");
  try {
    const track = stream.getVideoTracks()[0];
    const ImageCapture = (window as unknown as { ImageCapture?: GrabberClass }).ImageCapture;
    let source: () => Promise<ImageBitmap>;
    if (ImageCapture) {
      const grabber = new ImageCapture(track);
      source = () => grabber.grabFrame();
    } else {
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      await within(video.play(), FRAME_TIMEOUT);
      source = () => createImageBitmap(video);
    }

    const frames: FaceSignals[] = [];
    for (let index = 0; index < FRAMES; index++) {
      // The first wait also lets the camera adjust to the light.
      await new Promise((resolve) => setTimeout(resolve, FRAME_GAP));
      const image = await within(source(), FRAME_TIMEOUT).catch(() => null);
      if (!image) continue;
      const { faceBlendshapes, faceLandmarks } = landmarker.detect(image);
      const shapes = faceBlendshapes[0]?.categories;
      // The last frames, once the camera has adjusted to the light.
      const input = emotions && shapes && index >= FRAMES - EMOTION_FRAMES ? faceInput(image, faceLandmarks[0]) : null;
      if (input) faces.push(input);
      image.close();
      if (!shapes) continue;
      const score = new Map(shapes.map(({ categoryName, score: value }) => [categoryName, value]));
      const both = (name: string) => ((score.get(name + "Left") ?? 0) + (score.get(name + "Right") ?? 0)) / 2;
      frames.push({
        smile: both("mouthSmile"), frown: both("mouthFrown"), brow: both("browDown"), press: both("mouthPress"),
        eyesClosed: both("eyeBlink"), jawOpen: score.get("jawOpen") ?? 0,
      });
    }
    if (frames.length < MIN_FRAMES) throw new CameraError("noFace");
    // Medians ignore a blink or a passing gesture.
    const middle = (key: keyof FaceSignals) => median(frames.map((frame) => frame[key]));
    face = {
      smile: middle("smile"), frown: middle("frown"), brow: middle("brow"), press: middle("press"),
      eyesClosed: middle("eyesClosed"), jawOpen: middle("jawOpen"),
    };
  } catch (error) {
    throw error instanceof CameraError ? error : new CameraError("busy");
  } finally {
    video.srcObject = null;
    for (const track of stream.getTracks()) track.stop();
  }
  // With the camera already off. If this fails, the gestures are still useful.
  const emotion = emotions && faces.length ? await emotionOf(emotions, faces).catch(() => null) : null;
  return { face, emotion };
}
