import { CLIENT_NAME_LIMIT, clientOf, type Task } from "./tasks";

/** Colors a client can have. Each one keeps readable text on its soft background. */
export const clientPalette = {
  indigo: { label: "Índigo", color: "#4f4ce0", soft: "#eeedff" },
  teal: { label: "Turquesa", color: "#0f766e", soft: "#e0f4f1" },
  amber: { label: "Ámbar", color: "#94600e", soft: "#fff1d6" },
  rose: { label: "Rojo", color: "#b8364a", soft: "#fdecee" },
  sky: { label: "Azul", color: "#1f6fae", soft: "#e4f1fb" },
  violet: { label: "Violeta", color: "#7a4fd6", soft: "#f1eaff" },
  green: { label: "Verde", color: "#2b7a3b", soft: "#e5f5e8" },
  orange: { label: "Naranja", color: "#b0521b", soft: "#fde9dc" },
  pink: { label: "Fucsia", color: "#ad3483", soft: "#fbe8f4" },
  slate: { label: "Gris", color: "#4f5b70", soft: "#edf0f5" },
} as const;

export type ClientColor = keyof typeof clientPalette;
export const CLIENT_COLORS = Object.keys(clientPalette) as ClientColor[];
/** How many client entries (tombstones included) are kept. */
export const CLIENT_REGISTRY_LIMIT = 300;

/**
 * A client saved in the workspace settings, keyed by its lower-case name.
 * deleted marks a removed client, so the removal also reaches other devices.
 */
export type ClientRecord = { name: string; color: ClientColor; updatedAt: number; deleted?: true };
export type ClientRegistry = Record<string, ClientRecord>;

export type ClientInfo = { key: string; name: string; color: ClientColor; saved: boolean };

export const clientKey = (name: string) => name.toLocaleLowerCase("es");
export const cleanClientName = (name: string) => name.trim().replace(/\s+/g, " ").slice(0, CLIENT_NAME_LIMIT);

export function isClientColor(value: unknown): value is ClientColor {
  return typeof value === "string" && Object.hasOwn(clientPalette, value);
}

export function registryFrom(value: unknown): ClientRegistry {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const entries = Object.entries(value as Record<string, Partial<ClientRecord>>).flatMap(([key, record]) => {
    if (!record || typeof record.name !== "string" || !isClientColor(record.color) || typeof record.updatedAt !== "number") return [];
    const name = cleanClientName(record.name);
    if (!name || clientKey(name) !== key) return [];
    return [[key, { name, color: record.color, updatedAt: record.updatedAt, ...(record.deleted ? { deleted: true as const } : {}) }] as const];
  });
  return Object.fromEntries(entries);
}

/** A stable color for a client that is not saved yet, so it looks the same everywhere. */
export function fallbackColor(key: string): ClientColor {
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return CLIENT_COLORS[hash % CLIENT_COLORS.length];
}

export function clientInfo(name: string, registry: ClientRegistry = {}): ClientInfo {
  const key = clientKey(name);
  const record = registry[key];
  return record && !record.deleted
    ? { key, name: record.name, color: record.color, saved: true }
    : { key, name, color: fallbackColor(key), saved: false };
}

/** Saved clients plus clients that only appear in tasks, most used first. */
export function allClients(tasks: Task[], registry: ClientRegistry = {}): (ClientInfo & { count: number })[] {
  const clients = new Map<string, ClientInfo & { count: number }>();
  for (const [key, record] of Object.entries(registry)) {
    if (!record.deleted) clients.set(key, { key, name: record.name, color: record.color, saved: true, count: 0 });
  }
  for (const task of tasks) {
    const name = clientOf(task);
    if (!name) continue;
    const key = clientKey(name);
    const entry = clients.get(key) ?? { ...clientInfo(name, registry), count: 0 };
    clients.set(key, { ...entry, count: entry.count + 1 });
  }
  return [...clients.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "es"));
}

/** The color used least among saved clients, so new clients look different from the others. */
export function nextColor(registry: ClientRegistry): ClientColor {
  const used = new Map(CLIENT_COLORS.map((color) => [color, 0]));
  for (const record of Object.values(registry)) if (!record.deleted) used.set(record.color, used.get(record.color)! + 1);
  return CLIENT_COLORS.reduce((best, color) => used.get(color)! < used.get(best)! ? color : best);
}

/** Drops the oldest tombstones when the registry is over its limit. */
function trimmed(registry: ClientRegistry): ClientRegistry {
  const entries = Object.entries(registry);
  if (entries.length <= CLIENT_REGISTRY_LIMIT) return registry;
  const sorted = entries.sort(([, a], [, b]) => Number(!a.deleted) - Number(!b.deleted) || a.updatedAt - b.updatedAt);
  return Object.fromEntries(sorted.slice(entries.length - CLIENT_REGISTRY_LIMIT));
}

/** Saves the clients named in tasks that are not saved yet. Returns the same object when nothing changes. */
export function registerClients(registry: ClientRegistry, names: (string | null | undefined)[], now: number): ClientRegistry {
  let next = registry;
  for (const raw of names) {
    const name = raw ? cleanClientName(raw) : "";
    if (!name) continue;
    const key = clientKey(name);
    if (next[key] && !next[key].deleted) continue;
    next = { ...next, [key]: { name, color: next[key]?.color ?? nextColor(next), updatedAt: now } };
  }
  return next === registry ? registry : trimmed(next);
}

/** Creates or edits a client. Renaming to another client's name merges the two. */
export function saveClient(registry: ClientRegistry, previousKey: string | undefined, name: string, color: ClientColor, now: number) {
  const clean = cleanClientName(name);
  const key = clientKey(clean);
  const next: ClientRegistry = { ...registry, [key]: { name: clean, color, updatedAt: now } };
  if (previousKey !== undefined && previousKey !== key) {
    next[previousKey] = { ...(registry[previousKey] ?? { name: previousKey, color }), updatedAt: now, deleted: true };
  }
  return trimmed(next);
}

export function removeClient(registry: ClientRegistry, key: string, now: number): ClientRegistry {
  const record = registry[key];
  if (!record) return registry;
  return { ...registry, [key]: { ...record, updatedAt: now, deleted: true } };
}

/** Puts the tasks of one client under a new name (used when renaming or merging clients). */
export function renameClientInTasks(tasks: Task[], previousKey: string, name: string): Task[] {
  return tasks.map((task) => {
    const current = clientOf(task);
    return current && clientKey(current) === previousKey && current !== name ? { ...task, client: name } : task;
  });
}

/** Newest entry wins per client, so edits made on two devices are both kept. */
export function mergeRegistries(base: ClientRegistry, incoming: ClientRegistry): ClientRegistry {
  const next = { ...base };
  for (const [key, record] of Object.entries(incoming)) {
    if (!next[key] || record.updatedAt >= next[key].updatedAt) next[key] = record;
  }
  return trimmed(next);
}

export const NO_CLIENT = "__sin-cliente__";
/** "" shows every task, NO_CLIENT the tasks without a client, and any other value a client key. */
export type ClientFilter = string;

export function matchesClient(task: Task, filter: ClientFilter) {
  if (!filter) return true;
  const name = clientOf(task);
  return filter === NO_CLIENT ? name === null : name !== null && clientKey(name) === filter;
}
