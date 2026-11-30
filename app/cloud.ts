import { type CloudChange, type CloudState, isAgentTask, isExampleTask, type Task, type WorkspaceData, trackTask } from "./tasks";

export type CloudStatus = "local" | "saved" | "pending";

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
  return { initialized: current.cloud?.initialized ?? false, pending: [...pending.values()], revision: current.cloud?.revision };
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

export function acceptUpload(latest: WorkspaceData, cloudTasks: Task[], uploaded: CloudChange[], revision?: number): WorkspaceData {
  const confirmed = new Set(uploaded.map((change) => change.token));
  const pending = latest.cloud?.pending.filter((change) => !confirmed.has(change.token)) ?? [];
  if (revision !== undefined && revision < (latest.cloud?.revision ?? 0)) {
    return { ...latest, cloud: { initialized: true, pending, revision: latest.cloud?.revision } };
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
    cloud: { initialized: true, pending, revision: revision ?? latest.cloud?.revision },
  };
}

export async function syncWorkspace(data: WorkspaceData, signal: AbortSignal) {
  const changes = nextUpload(data);
  const response = await fetch("/api/workspace", {
    method: changes.length ? "PATCH" : "GET",
    credentials: "same-origin",
    cache: "no-store",
    ...(changes.length ? {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ changes: changes.map(({ id, task, changedAt }) => ({ id, task, changedAt })) }),
    } : {}),
    signal,
  });
  if (response.status === 404 || response.status === 401) return { status: "local" } as const;
  if (!response.ok) return { status: "pending" } as const;
  const result = await response.json() as { tasks?: Task[]; revision?: number };
  if (!Array.isArray(result.tasks)) return { status: "pending" } as const;
  return { status: "saved", tasks: result.tasks, changes, revision: result.revision } as const;
}
