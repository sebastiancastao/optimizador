// How you feel, what Pulso knows about you and the prizes you exchange for points.
// The app and the sync API share this file, so both validate and merge the data the same way.
// Every record has an id and its own date: the newest version wins, and a deleted one stays as a tombstone.

export const wellbeingLimits = { checkins: 1000, memories: 80, prizes: 40, redemptions: 2000, note: 300, memory: 240, prize: 60, cost: 100_000 };
export const checkinSources = ["manual", "camera", "chat"];
export const memoryAreas = ["cuerpo", "mente", "trabajo", "relaciones", "metas", "gustos"];

const wellbeingId = /^[A-Za-z0-9-]{1,64}$/;
const wellbeingTime = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 8_640_000_000_000_000;

/** A number within a range, with one decimal, or null. */
function wellbeingNumber(value, min, max) {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max ? Math.round(value * 10) / 10 : null;
}
const wellbeingText = (value, limit) => typeof value === "string" ? value.trim().slice(0, limit) : "";

const wellbeingParsers = {
  checkins(item) {
    if (!wellbeingTime(item.at) || !checkinSources.includes(item.source)) return null;
    const level = (value) => wellbeingNumber(value, 1, 5);
    const raw = item.raw && typeof item.raw === "object"
      ? { mood: level(item.raw.mood), energy: level(item.raw.energy), stress: level(item.raw.stress) } : null;
    return {
      at: item.at, source: item.source, confirmed: item.confirmed === true,
      mood: level(item.mood), energy: level(item.energy), stress: level(item.stress), body: level(item.body),
      sleep: wellbeingNumber(item.sleep, 0, 24), note: wellbeingText(item.note, wellbeingLimits.note),
      ...(raw && raw.mood !== null && raw.energy !== null && raw.stress !== null ? { raw } : {}),
    };
  },
  memories(item) {
    const text = wellbeingText(item.text, wellbeingLimits.memory);
    return text && memoryAreas.includes(item.area) ? { area: item.area, text } : null;
  },
  prizes(item) {
    const name = wellbeingText(item.name, wellbeingLimits.prize);
    return name && Number.isInteger(item.cost) && item.cost > 0 && item.cost <= wellbeingLimits.cost ? { name, cost: item.cost } : null;
  },
  redemptions(item) {
    const name = wellbeingText(item.name, wellbeingLimits.prize);
    return name && wellbeingTime(item.at) && Number.isInteger(item.cost) && item.cost > 0 && item.cost <= wellbeingLimits.cost
      ? { name, cost: item.cost, at: item.at } : null;
  },
};
const wellbeingKinds = Object.keys(wellbeingParsers);
const wellbeingDate = (item) => item.at ?? item.updatedAt;

/** What to keep first when a list is full: your own answers, then camera readings, then tombstones; the newest of each. */
function limitWellbeing(items, limit) {
  const rank = (item) => item.deleted ? 2 : item.confirmed === false ? 1 : 0;
  const kept = items.length <= limit ? items
    : [...items].sort((a, b) => rank(a) - rank(b) || wellbeingDate(b) - wellbeingDate(a)).slice(0, limit);
  return [...kept].sort((a, b) => wellbeingDate(a) - wellbeingDate(b) || (a.id < b.id ? -1 : 1));
}

function wellbeingItems(kind, input) {
  if (!Array.isArray(input)) return [];
  const items = new Map();
  for (const item of input) {
    if (!item || typeof item.id !== "string" || !wellbeingId.test(item.id) || !wellbeingTime(item.updatedAt)) continue;
    const parsed = item.deleted === true ? { ...(wellbeingTime(item.at) ? { at: item.at } : {}), deleted: true } : wellbeingParsers[kind](item);
    const previous = items.get(item.id);
    if (parsed && (!previous || item.updatedAt >= previous.updatedAt)) items.set(item.id, { id: item.id, ...parsed, updatedAt: item.updatedAt });
  }
  return limitWellbeing([...items.values()], wellbeingLimits[kind]);
}

/** Valid records only; null when there is nothing. Broken entries are dropped rather than failing the whole sync. */
export function wellbeingFrom(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const result = Object.fromEntries(wellbeingKinds.map((kind) => [kind, wellbeingItems(kind, input[kind])]));
  return wellbeingKinds.some((kind) => result[kind].length) ? result : null;
}

/** Joins two copies record by record, so nothing saved on one device is lost to an edit on another. */
export function mergeWellbeing(current, incoming) {
  if (!current || !incoming) return incoming ?? current ?? null;
  return wellbeingFrom(Object.fromEntries(wellbeingKinds.map((kind) => [kind, [...(current[kind] ?? []), ...(incoming[kind] ?? [])]])));
}
