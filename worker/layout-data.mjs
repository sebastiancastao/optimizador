// How the user arranges the list in "Mis tareas": a sequence of task ids and blocks, each block with its own tasks.
// It is only visual: it never changes a task's times. The app and the sync API share this file.

export const layoutLimits = { items: 1000, blocks: 300, blockTasks: 200, name: 60 };

const layoutId = /^[A-Za-z0-9-]{1,64}$/;
const layoutTime = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 8_640_000_000_000_000;

/** A valid arrangement, or null. Broken or repeated entries are dropped rather than failing the whole sync. */
export function layoutFrom(input) {
  if (!input || typeof input !== "object" || !Array.isArray(input.items) || !layoutTime(input.changedAt)) return null;
  const seen = new Set();
  const isNew = (id) => typeof id === "string" && layoutId.test(id) && !seen.has(id) && Boolean(seen.add(id));
  let blocks = 0;
  const items = [];
  for (const item of input.items) {
    if (items.length >= layoutLimits.items) break;
    if (typeof item === "string") {
      if (isNew(item)) items.push(item);
      continue;
    }
    const name = typeof item?.name === "string" ? item.name.trim().slice(0, layoutLimits.name) : "";
    if (!name || !Array.isArray(item.taskIds) || blocks >= layoutLimits.blocks || !isNew(item.id)) continue;
    blocks++;
    const taskIds = [];
    for (const id of item.taskIds) if (taskIds.length < layoutLimits.blockTasks && isNew(id)) taskIds.push(id);
    items.push({ id: item.id, name, taskIds, ...(item.collapsed === true ? { collapsed: true } : {}) });
  }
  return { items, changedAt: input.changedAt };
}

/** One arrangement as a whole: the newest wins. A copy without one (an older version of the app) does not erase it. */
export function mergeLayout(current, incoming) {
  if (!current || !incoming) return incoming ?? current ?? null;
  return incoming.changedAt >= current.changedAt ? incoming : current;
}
