const bodyLimit = 2_000_000;
const taskIdPattern = /^(?:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|\d+-[a-z0-9]+)$/;
const allowedCategories = new Set(["focus", "admin", "meetings", "planning", "personal"]);

function json(value, status = 200) {
  return Response.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
}

function timestamp(value) {
  return Number.isSafeInteger(value) && value >= 0 && value <= 8_640_000_000_000_000;
}

function optionalTimestamp(value) {
  return value === null || timestamp(value);
}

const subtaskIdPattern = /^[A-Za-z0-9-]{1,64}$/;

function subtasksFrom(value) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 50) return null;
  const ids = new Set();
  const subtasks = [];
  for (const item of value) {
    if (!item || typeof item.id !== "string" || !subtaskIdPattern.test(item.id) || ids.has(item.id) ||
        typeof item.title !== "string" || !item.title.trim() || item.title.length > 200 || typeof item.done !== "boolean") return null;
    ids.add(item.id);
    subtasks.push({ id: item.id, title: item.title, done: item.done });
  }
  return subtasks;
}

const statuses = new Set(["running", "paused", "pending", "done"]);

function statusLogFrom(value) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 100) return null;
  const log = [];
  for (const item of value) {
    if (!item || !statuses.has(item.status) || !timestamp(item.at)) return null;
    log.push({ status: item.status, at: item.at });
  }
  return log;
}

function taskFrom(input, id) {
  if (!input || input.id !== id || typeof input.title !== "string" ||
      !input.title.trim() || input.title.length > 100 || !allowedCategories.has(input.category) ||
      typeof input.description !== "string" || input.description.length > 1200 ||
      (input.effort !== null && (!Number.isInteger(input.effort) || input.effort < 1 || input.effort > 10080)) ||
      !timestamp(input.createdAt) || !optionalTimestamp(input.goal) ||
      !optionalTimestamp(input.startedAt) || !optionalTimestamp(input.finishedAt) || !optionalTimestamp(input.runningSince) ||
      typeof input.recurring !== "boolean" || !Array.isArray(input.sessions) ||
      !input.sessions.every((s) => s && timestamp(s.start) && timestamp(s.end) && s.end >= s.start) ||
      input.example || (input.finishedAt !== null && input.runningSince !== null)) return null;

  const { execution, plannedStart } = input;
  if ((execution !== undefined && execution !== "personal" && execution !== "agent") ||
      (plannedStart !== undefined && !optionalTimestamp(plannedStart)) ||
      (plannedStart != null && input.goal !== null && plannedStart >= input.goal)) return null;
  const subtasks = subtasksFrom(input.subtasks);
  if (subtasks === null) return null;
  const statusLog = statusLogFrom(input.statusLog);
  if (statusLog === null) return null;

  return {
    id, title: input.title, description: input.description, category: input.category,
    goal: input.goal, effort: input.effort, recurring: input.recurring,
    execution, plannedStart, subtasks, statusLog,
    createdAt: input.createdAt, startedAt: input.startedAt, finishedAt: input.finishedAt,
    runningSince: input.runningSince, sessions: input.sessions.map(({ start, end }) => ({ start, end })),
  };
}

function parseChanges(body) {
  if (!Array.isArray(body?.changes) || !body.changes.length) return null;
  const parsed = [];
  for (const item of body.changes) {
    if (!item || typeof item.id !== "string" || !taskIdPattern.test(item.id) || !timestamp(item.changedAt)) return null;
    const task = item.task === null ? null : taskFrom(item.task, item.id);
    if (item.task !== null && !task) return null;
    parsed.push({ id: item.id, changedAt: item.changedAt, task });
  }
  return parsed;
}

function activeTasksOnly(records) {
  return Object.values(records).flatMap(({ task }) => !task || task.example || task.id.startsWith("ejemplo-") ? [] : [task]);
}

function merge(records, changes) {
  const next = { ...records };
  for (const { id, changedAt, task } of changes) {
    const previous = Object.hasOwn(next, id) ? next[id] : undefined;
    if (task === null) {
      next[id] = { changedAt: Math.max(changedAt, previous?.changedAt ?? 0), task: null };
    } else {
      if (previous && (previous.task === null || changedAt < previous.changedAt)) continue;
      const execution = task.execution ?? previous?.task?.execution ?? "personal";
      const start = task.plannedStart === undefined ? previous?.task?.plannedStart ?? null : task.plannedStart;
      const plannedStart = start !== null && task.goal !== null && start >= task.goal ? null : start;
      const subtasks = task.subtasks ?? previous?.task?.subtasks ?? [];
      const statusLog = task.statusLog ?? previous?.task?.statusLog;
      next[id] = { changedAt, task: { ...task, execution, plannedStart, subtasks, ...(statusLog ? { statusLog } : {}) } };
    }
  }

  const running = activeTasksOnly(next).filter((task) => task.runningSince !== null && task.execution !== "agent")
    .sort((a, b) => b.runningSince - a.runningSince || a.id.localeCompare(b.id));
  if (running.length > 1) {
    const [active, ...paused] = running;
    for (const task of paused) {
      const entry = next[task.id];
      next[task.id] = {
        changedAt: Math.max(entry.changedAt, next[active.id].changedAt),
        task: {
          ...task, runningSince: null, sessions: [...task.sessions, { start: task.runningSince, end: active.runningSince }],
          ...(task.statusLog ? { statusLog: [...task.statusLog, { status: "paused", at: active.runningSince }].slice(-100) } : {}),
        },
      };
    }
  }
  return next;
}

function createDatabase(env) {
  const url = new URL(env.SUPABASE_URL);
  if (url.protocol !== "https:" || !url.hostname.endsWith(".supabase.co")) throw new Error("Invalid Supabase origin");
  const table = new URL("/rest/v1/pulso_workspaces", url);
  const baseHeaders = { apikey: env.SUPABASE_SECRET_KEY, accept: "application/json" };

  async function request(method, filters, body, prefer) {
    const endpoint = new URL(table);
    for (const [key, value] of Object.entries(filters)) endpoint.searchParams.set(key, value);
    const response = await fetch(endpoint, {
      method,
      headers: { ...baseHeaders, ...(body ? { "Content-Type": "application/json", Prefer: prefer } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
    });
    if (!response.ok) {
      const code = (await response.json().catch(() => null))?.code;
      if (method === "POST" && code === "23505") return [];
      if (code === "PGRST205" || code === "42P01") return null;
      throw new Error("Supabase request returned " + response.status);
    }
    return response.json();
  }

  return {
    load: (owner) => request("GET", { owner_id: "eq." + owner, select: "revision,tasks", limit: "1" }),
    save: (owner, previous, tasks) => previous
      ? request("PATCH", { owner_id: "eq." + owner, revision: "eq." + previous.revision, select: "revision" },
        { revision: previous.revision + 1, tasks, updated_at: new Date().toISOString() }, "return=representation")
      : request("POST", { select: "revision" }, { owner_id: owner, tasks }, "return=representation"),
  };
}

async function readChanges(request) {
  if (!request.headers.get("content-type")?.startsWith("application/json")) return null;
  if (Number(request.headers.get("content-length")) > bodyLimit) return null;
  const body = await request.text();
  if (body.length > bodyLimit) return null;
  try {
    return parseChanges(JSON.parse(body));
  } catch {
    return null;
  }
}

export async function workspaceApi(request, env) {
  const owner = request.headers.get("oai-authenticated-user-id");
  if (!owner || !/^[A-Za-z0-9_:@.-]{1,200}$/.test(owner)) return json({ error: "sign_in_required" }, 401);
  const origin = request.headers.get("origin");
  if (origin && new URL(request.url).origin !== origin) return json({ error: "invalid_origin" }, 403);
  if (request.method !== "GET" && request.method !== "PATCH") return json({ error: "method_not_allowed" }, 405);
  if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) return json({ error: "sync_unconfigured" }, 503);

  try {
    const db = createDatabase(env);
    if (request.method === "GET") {
      const rows = await db.load(owner);
      return rows === null ? json({ error: "migration_required" }, 503) : json({
        tasks: activeTasksOnly(rows[0]?.tasks ?? {}),
        revision: rows[0]?.revision ?? 0,
      });
    }

    const changes = await readChanges(request);
    if (!changes) return json({ error: "invalid_changes" }, 400);
    for (let retry = 0; retry < 4; retry++) {
      const rows = await db.load(owner);
      if (rows === null) return json({ error: "migration_required" }, 503);
      const previous = rows[0];
      const records = merge(previous?.tasks ?? {}, changes);
      const saved = await db.save(owner, previous, records);
      if (saved === null) return json({ error: "migration_required" }, 503);
      if (saved.length > 0) return json({ tasks: activeTasksOnly(records), revision: saved[0].revision });
    }
    return json({ error: "workspace_conflict" }, 409);
  } catch {
    return json({ error: "sync_unavailable" }, 503);
  }
}
