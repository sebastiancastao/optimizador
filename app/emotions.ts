import type { Checkin, Levels } from "./checkins";
import { type FaceSignals, levelsFromFace } from "./wellbeing";

// The emotion model is EmotiEffLib's enet_b0_8_va_mtl (Apache 2.0), trained on AffectNet. It is free and runs in this browser.

/** In the order the model returns them. */
export const emotionNames = ["Enfado", "Desprecio", "Asco", "Miedo", "Alegría", "Neutral", "Tristeza", "Sorpresa"] as const;
/** scores: probability of each emotion. valence: unpleasant (-1) to pleasant (1). arousal: calm (-1) to activated (1). */
export type Emotion = { scores: number[]; valence: number; arousal: number };

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/** Joins the raw outputs of several frames: eight emotion scores, then valence and arousal. */
export function emotionFrom(outputs: ArrayLike<number>[]): Emotion | null {
  const valid = outputs.map((output) => Array.from(output)).filter((output) => output.length === 10 && output.every(Number.isFinite));
  if (!valid.length) return null;
  const probabilities = valid.map((output) => {
    const logits = output.slice(0, 8);
    const top = Math.max(...logits);
    const powers = logits.map((value) => Math.exp(value - top));
    const total = powers.reduce((sum, value) => sum + value, 0);
    return powers.map((value) => value / total);
  });
  return {
    scores: emotionNames.map((_, index) => mean(probabilities.map((item) => item[index]))),
    valence: clamp(mean(valid.map((output) => output[8])), -1, 1), arousal: clamp(mean(valid.map((output) => output[9])), -1, 1),
  };
}

/** The emotions from most to least likely. */
export const rankEmotions = ({ scores }: Emotion) =>
  scores.map((score, index) => ({ name: emotionNames[index], score })).sort((a, b) => b.score - a.score);
export const emotionText = (emotion: Emotion) => { const [first] = rankEmotions(emotion); return first.name + " (" + Math.round(first.score * 100) + " %)"; };

/** Mood, energy and stress from the emotions, plus the gestures they do not cover: closed eyes, yawns and a tense brow. */
export function levelsFromReading(face: FaceSignals, emotion: Emotion | null): Levels {
  if (!emotion) return levelsFromFace(face);
  const level = (value: number) => Math.round(clamp(value, 1, 5) * 10) / 10;
  const [anger, , disgust, fear] = emotion.scores;
  return {
    mood: level(3 + 2.2 * emotion.valence),
    energy: level(3.2 + 1.8 * emotion.arousal - 2.5 * Math.max(0, face.eyesClosed - 0.15) - Math.max(0, face.jawOpen - 0.3)),
    stress: level(2.2 + 2.6 * (anger + fear + disgust / 2) + 0.6 * face.brow + 0.4 * face.press - 0.9 * emotion.valence),
  };
}

/** Corrections only teach about the model that made the estimate. */
export const sameReader = (checkins: Checkin[], emotion: Emotion | null) => checkins.filter((checkin) => Boolean(checkin.emotion) === Boolean(emotion));

/** How often each emotion was the clearest one. */
export function emotionCounts(checkins: Checkin[], since: number) {
  const counts = new Map<string, number>();
  for (const { at, emotion } of checkins) if (emotion && at >= since) { const { name } = rankEmotions(emotion)[0]; counts.set(name, (counts.get(name) ?? 0) + 1); }
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
}
