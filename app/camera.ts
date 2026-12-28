import type { FaceLandmarker } from "@mediapipe/tasks-vision";
import type { FaceSignals } from "./wellbeing";

// Reads your expression with a model that runs in this browser. Frames are never stored or sent anywhere.
// Keep this version: from 1.0 on, the package sends usage metrics to Google.
const wasmPath = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm";
const modelPath = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";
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

/** Turns the camera on for about three seconds, measures the expression and turns it off. */
export async function readFace(): Promise<FaceSignals> {
  if (!navigator.mediaDevices?.getUserMedia) throw new CameraError("unsupported");
  // The model loads first, so the camera is on only while it is needed.
  const landmarker = await loadModel().catch(() => { throw new CameraError("model"); });
  const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: "user" }, audio: false })
    .catch((error) => { throw new CameraError(openProblem(error)); });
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
      const shapes = landmarker.detect(image).faceBlendshapes[0]?.categories;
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
    return {
      smile: middle("smile"), frown: middle("frown"), brow: middle("brow"), press: middle("press"),
      eyesClosed: middle("eyesClosed"), jawOpen: middle("jawOpen"),
    };
  } catch (error) {
    throw error instanceof CameraError ? error : new CameraError("busy");
  } finally {
    video.srcObject = null;
    for (const track of stream.getTracks()) track.stop();
  }
}
