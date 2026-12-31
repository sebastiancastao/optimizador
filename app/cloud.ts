import { mergeWellbeing } from "./checkins";
import { mergePlans } from "./plans";
import { mergeLayout } from "./task-layout";
import {
  type CloudChange, type CloudState, isAgentTask, isExampleTask, settingsFrom, type Task, type WorkspaceData, type WorkspaceSettings, trackTask,
} from "./tasks";

/** locked: the server syncs, but this device has not been connected with the private code yet. */
export type CloudStatus = "local" | "saved" | "pending" | "locked";

/** Settings as JSON with a fixed key order, to tell whether they changed. */
const settingsJson = (settings: WorkspaceSettings | undefined) => JSON.stringify(settingsFrom(settings));

const newChange = (id: string, task: Task | null, changedAt: number): CloudChange => ({
  id, task, changedAt, token: globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36),
});

export function queueChanges(current: WorkspaceData, tasks: Task[]): CloudState | undefined {
  const pending = new Map(current.cloud?.pending.map((change) => [change.id, change]));
  const previous = new Map(current.tasks.map((task) => [task.id, task]));
  const timestamp = Date.now();
  for (const task of tasks) {
    if (!isExampleTask(task) && previous.get(task.id) !== task) {
      pending.set(task.id, newChange(task.id, task, timestamp));
    }
    previous.delete(task.id);
  }
  for (const task of previous.values()) {
    if (!isExampleTask(task)) pending.set(task.id, newChange(task.id, null, timestamp));
  }
  if (!current.cloud && !pending.size) return undefined;
  return { ...current.cloud, initialized: current.cloud?.initialized ?? false, pending: [...pending.values()], revision: current.cloud?.revision };
}

/**
 * Saves new settings locally and marks them for upload. changedAt dates the client proportions only:
 * bump it when they change, and keep it when only the saved clients change (each client has its own date).
 */
export function changeSettings(current: WorkspaceData, settings: WorkspaceSettings): WorkspaceData {
  return {
    ...current, settings,
    cloud: { initialized: current.cloud?.initialized ?? false, pending: current.cloud?.pending ?? [], revision: current.cloud?.revision, settingsPending: true },
  };
}

export function nextUpload(data: WorkspaceData): CloudChange[] {
  const pending = new Map(data.cloud?.pending.map((change) => [change.id, change]));
  if (!data.cloud?.initialized) {
    for (const task of data.tasks) {
      if (!isExampleTask(task) && !pending.has(task.id)) {
        pending.set(task.id, newChange(task.id, task, task.createdAt));
      }
    }
  }
  return [...pending.values()];
}

/**
 * remoteSettings is undefined when the server cannot store settings yet; then local settings stay pending.
 * sentSettings is the settings this sync uploaded, as JSON, if any: a newer local edit made meanwhile stays pending.
 */
export function acceptUpload(
  latest: WorkspaceData, cloudTasks: Task[], uploaded: CloudChange[], revision?: number,
  remoteSettings?: WorkspaceSettings | null, sentSettings?: string,
): WorkspaceData {
  const confirmed = new Set(uploaded.map((change) => change.token));
  const pending = latest.cloud?.pending.filter((change) => !confirmed.has(change.token)) ?? [];
  const settingsPending = Boolean(latest.cloud?.settingsPending) &&
    (remoteSettings === undefined || sentSettings === undefined || settingsJson(latest.settings) !== sentSettings);
  // Check-ins, memories and prizes are joined, never replaced: a server that does not know them yet must not erase them here.
  const wellbeing = mergeWellbeing(remoteSettings?.wellbeing, latest.settings?.wellbeing);
  const taskLayout = mergeLayout(latest.settings?.taskLayout, remoteSettings?.taskLayout);
  const plans = mergePlans(remoteSettings?.plans, latest.settings?.plans);
  const settings = settingsPending || !remoteSettings ? latest.settings
    : { ...remoteSettings, ...(wellbeing ? { wellbeing } : {}), ...(taskLayout ? { taskLayout } : {}), ...(plans ? { plans } : {}) };
  if (revision !== undefined && revision < (latest.cloud?.revision ?? 0)) {
    return { ...latest, cloud: { initialized: true, pending, revision: latest.cloud?.revision, settingsPending } };
  }
  const tasks = new Map(cloudTasks.filter((task) => !isExampleTask(task)).map((task) => [task.id, task]));
  for (const change of pending) {
    if (change.task) tasks.set(change.id, change.task);
    else tasks.delete(change.id);
  }
  const remote = [...tasks.values()].sort((a, b) => b.createdAt - a.createdAt);
  const active = remote.filter((task) => task.runningSince !== null && !isAgentTask(task))
    .sort((a, b) => b.runningSince! - a.runningSince!)[0];
  return {
    version: 1,
    tasks: active ? trackTask(remote, active.id, "start", active.runningSince!) : remote,
    cloud: { initialized: true, pending, revision: revision ?? latest.cloud?.revision, settingsPending },
    ...(settings ? { settings } : {}),
  };
}

/** Sends the private code once so the server remembers this device. */
export async function connectDevice(code: string): Promise<"connected" | "invalid" | "error"> {
  try {
    const response = await fetch("/api/workspace", {
      method: "POST", credentials: "same-origin", cache: "no-store",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }),
    });
    return response.ok ? "connected" : response.status === 401 ? "invalid" : "error";
  } catch {
    return "error";
  }
}

export async function syncWorkspace(data: WorkspaceData, signal: AbortSignal) {
  const changes = nextUpload(data);
  const settings = data.cloud?.settingsPending ? data.settings : undefined;
  const upload = changes.length > 0 || settings !== undefined;
  const response = await fetch("/api/workspace", {
    method: upload ? "PATCH" : "GET",
    credentials: "same-origin",
    cache: "no-store",
    ...(upload ? {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ changes: changes.map(({ id, task, changedAt }) => ({ id, task, changedAt })), settings }),
    } : {}),
    signal,
  });
  if (response.status === 401 && (await response.json().catch(() => null))?.error === "sync_code_required") return { status: "locked" } as const;
  if (response.status === 404 || response.status === 401) return { status: "local" } as const;
  if (!response.ok) return { status: "pending" } as const;
  const result = await response.json() as { tasks?: Task[]; revision?: number; settings?: unknown };
  if (!Array.isArray(result.tasks)) return { status: "pending" } as const;
  // undefined: the server cannot store settings. null: nothing stored yet.
  const remoteSettings = "settings" in result ? settingsFrom(result.settings) ?? null : undefined;
  return { status: "saved", tasks: result.tasks, changes, revision: result.revision, settings: remoteSettings, sentSettings: settings && settingsJson(settings) } as const;
}
