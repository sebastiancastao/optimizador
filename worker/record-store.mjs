// Lists of records that sync between devices. Every record has an id and its own date:
// the newest version wins, and a deleted one stays as a tombstone.
// The app and the sync API share this file, so both validate and merge the data the same way.

const recordId = /^[A-Za-z0-9-]{1,64}$/;
export const recordTime = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 8_640_000_000_000_000;
export const recordText = (value, limit) => typeof value === "string" ? value.trim().slice(0, limit) : "";

const recordDate = (item) => item.at ?? item.updatedAt;

/** What to keep first when a list is full: your own answers, then camera readings, then tombstones; the newest of each. */
function limitRecords(items, limit) {
  const rank = (item) => item.deleted ? 2 : item.confirmed === false ? 1 : 0;
  const kept = items.length <= limit ? items
    : [...items].sort((a, b) => rank(a) - rank(b) || recordDate(b) - recordDate(a)).slice(0, limit);
  return [...kept].sort((a, b) => recordDate(a) - recordDate(b) || (a.id < b.id ? -1 : 1));
}

/** parsers: by kind, returns the clean fields of a record, or null when it is not valid. */
export function recordStore(parsers, limits) {
  const kinds = Object.keys(parsers);

  function itemsOf(kind, input) {
    if (!Array.isArray(input)) return [];
    const items = new Map();
    for (const item of input) {
      if (!item || typeof item.id !== "string" || !recordId.test(item.id) || !recordTime(item.updatedAt)) continue;
      const parsed = item.deleted === true ? { ...(recordTime(item.at) ? { at: item.at } : {}), deleted: true } : parsers[kind](item);
      const previous = items.get(item.id);
      if (parsed && (!previous || item.updatedAt >= previous.updatedAt)) items.set(item.id, { id: item.id, ...parsed, updatedAt: item.updatedAt });
    }
    return limitRecords([...items.values()], limits[kind]);
  }

  /** Valid records only; null when there is nothing. Broken entries are dropped rather than failing the whole sync. */
  function from(input) {
    if (!input || typeof input !== "object" || Array.isArray(input)) return null;
    const result = Object.fromEntries(kinds.map((kind) => [kind, itemsOf(kind, input[kind])]));
    return kinds.some((kind) => result[kind].length) ? result : null;
  }

  /** Joins two copies record by record, so nothing saved on one device is lost to an edit on another. */
  function merge(current, incoming) {
    if (!current || !incoming) return incoming ?? current ?? null;
    return from(Object.fromEntries(kinds.map((kind) => [kind, [...(current[kind] ?? []), ...(incoming[kind] ?? [])]])));
  }

  return { from, merge };
}
