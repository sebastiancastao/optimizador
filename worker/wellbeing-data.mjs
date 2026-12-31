import { recordStore, recordText, recordTime } from "./record-store.mjs";

// How you feel, what Pulso knows about you and the prizes you exchange for points.
// The app and the sync API share this file.

export const wellbeingLimits = { checkins: 1000, memories: 80, prizes: 40, redemptions: 2000, note: 300, memory: 240, prize: 60, cost: 100_000 };
export const checkinSources = ["manual", "camera", "chat"];
export const memoryAreas = ["cuerpo", "mente", "trabajo", "relaciones", "metas", "gustos"];

/** A number within a range, with one decimal, or null. */
function wellbeingNumber(value, min, max) {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max ? Math.round(value * 10) / 10 : null;
}

/** Must match emotionNames in app/emotions.ts. */
const emotionCount = 8;
/** What the emotion model saw: a probability for each emotion, and valence and arousal from -1 to 1. */
function emotionFrom(value) {
  const inside = (number, min) => typeof number === "number" && number >= min && number <= 1;
  if (!value || !Array.isArray(value.scores) || value.scores.length !== emotionCount || !value.scores.every((score) => inside(score, 0)) ||
      !inside(value.valence, -1) || !inside(value.arousal, -1)) return null;
  const two = (number) => Math.round(number * 100) / 100;
  return { scores: value.scores.map(two), valence: two(value.valence), arousal: two(value.arousal) };
}

const wellbeingParsers = {
  checkins(item) {
    if (!recordTime(item.at) || !checkinSources.includes(item.source)) return null;
    const level = (value) => wellbeingNumber(value, 1, 5);
    const raw = item.raw && typeof item.raw === "object"
      ? { mood: level(item.raw.mood), energy: level(item.raw.energy), stress: level(item.raw.stress) } : null;
    const emotion = emotionFrom(item.emotion);
    return {
      at: item.at, source: item.source, confirmed: item.confirmed === true,
      mood: level(item.mood), energy: level(item.energy), stress: level(item.stress), body: level(item.body),
      sleep: wellbeingNumber(item.sleep, 0, 24), note: recordText(item.note, wellbeingLimits.note),
      ...(raw && raw.mood !== null && raw.energy !== null && raw.stress !== null ? { raw } : {}),
      ...(emotion ? { emotion } : {}),
    };
  },
  memories(item) {
    const text = recordText(item.text, wellbeingLimits.memory);
    return text && memoryAreas.includes(item.area) ? { area: item.area, text } : null;
  },
  prizes(item) {
    const name = recordText(item.name, wellbeingLimits.prize);
    return name && Number.isInteger(item.cost) && item.cost > 0 && item.cost <= wellbeingLimits.cost ? { name, cost: item.cost } : null;
  },
  redemptions(item) {
    const name = recordText(item.name, wellbeingLimits.prize);
    return name && recordTime(item.at) && Number.isInteger(item.cost) && item.cost > 0 && item.cost <= wellbeingLimits.cost
      ? { name, cost: item.cost, at: item.at } : null;
  },
};
const wellbeingStore = recordStore(wellbeingParsers, wellbeingLimits);
export const wellbeingFrom = wellbeingStore.from;
export const mergeWellbeing = wellbeingStore.merge;
