import { layoutFrom, mergeLayout } from "./layout-data.mjs";
import { mergePlans, plansFrom } from "./plans-data.mjs";
import { mergeWellbeing, wellbeingFrom } from "./wellbeing-data.mjs";

const bodyLimit = 2_000_000;
const taskIdPattern = /^(?:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|\d+-[a-z0-9]+)$/;
// Must match RUNNING_LIMIT in app/tasks.ts.
const runningLimit = 2;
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

const qualityKinds = new Set(["review", "verify", "client", "retro", "template", "prompt"]);

// undefined: the client sent no link (older versions). null: a regular task.
function qualityFrom(value) {
  if (value === undefined || value === null) return value;
  if (!value || typeof value.of !== "string" || !taskIdPattern.test(value.of) || !qualityKinds.has(value.kind)) return false;
  return { of: value.of, kind: value.kind };
}

// Must match bottleneckCauses and the limits in app/tasks.ts.
const bottleneckCauses = new Set(["waiting", "info", "scope", "rework", "tool", "estimate", "interruptions", "energy", "skill", "other"]);

// Same rule as quality: undefined keeps what was stored, null clears it.
function bottleneckFrom(value) {
  if (value === undefined || value === null) return value;
  if ((value.cause !== null && !bottleneckCauses.has(value.cause)) || typeof value.note !== "string" || value.note.length > 500 ||
      (value.lost !== null && (!Number.isInteger(value.lost) || value.lost < 1 || value.lost > 10080))) return false;
  return { cause: value.cause, note: value.note, lost: value.lost };
}

// Must match reworkCauses, REWORK_LIMIT and REWORK_NOTE_LIMIT in app/tasks.ts.
const reworkCauses = new Set(["error", "changes", "incomplete", "unclear", "agent", "tool", "other"]);

function reworksFrom(value) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 30) return null;
  const reworks = [];
  for (const item of value) {
    if (!item || !timestamp(item.at) || !timestamp(item.finishedAt) || !optionalTimestamp(item.goal) || !reworkCauses.has(item.cause) ||
        typeof item.note !== "string" || item.note.length > 500) return null;
    const bottleneck = bottleneckFrom(item.bottleneck ?? null);
    if (bottleneck === false) return null;
    reworks.push({ at: item.at, finishedAt: item.finishedAt, goal: item.goal, cause: item.cause, note: item.note, bottleneck });
  }
  return reworks;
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

  const { execution, plannedStart, reward } = input;
  const client = typeof input.client === "string" ? input.client.trim() || null : input.client;
  if ((client !== undefined && client !== null && (typeof client !== "string" || client.length > 60)) ||
      (execution !== undefined && execution !== "personal" && execution !== "agent") ||
      (reward !== undefined && !["auto", "always", "never"].includes(reward)) ||
      (plannedStart !== undefined && !optionalTimestamp(plannedStart)) ||
      (plannedStart != null && input.goal !== null && plannedStart >= input.goal)) return null;
  // Must match PROJECT_NAME_LIMIT in app/tasks.ts.
  const project = typeof input.project === "string" ? input.project.trim() || null : input.project;
  if (project != null && (typeof project !== "string" || project.length > 80)) return null;
  const { follows } = input;
  if (follows != null && (typeof follows !== "string" || !taskIdPattern.test(follows) || follows === id)) return null;
  const subtasks = subtasksFrom(input.subtasks);
  if (subtasks === null) return null;
  const statusLog = statusLogFrom(input.statusLog);
  if (statusLog === null) return null;
  const quality = qualityFrom(input.quality);
  if (quality === false || quality?.of === id) return null;
  const bottleneck = bottleneckFrom(input.bottleneck);
  if (bottleneck === false) return null;
  const reworks = reworksFrom(input.reworks);
  if (reworks === null) return null;

  return {
    id, title: input.title, client, project, follows, description: input.description, category: input.category,
    goal: input.goal, effort: input.effort, recurring: input.recurring,
    execution, plannedStart, subtasks, statusLog, quality, reward, bottleneck, reworks,
    createdAt: input.createdAt, startedAt: input.startedAt, finishedAt: input.finishedAt,
    runningSince: input.runningSince, sessions: input.sessions.map(({ start, end }) => ({ start, end })),
  };
}

const clientKeyPattern = /^\S(?:.{0,58}\S)?$/u;
// Must match clientPalette and CLIENT_REGISTRY_LIMIT in app/clients.ts.
const clientColors = new Set(["indigo", "teal", "amber", "rose", "sky", "violet", "green", "orange", "pink", "slate"]);
const clientLimit = 300;

function clientsFrom(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  const entries = Object.entries(input).flatMap(([key, record]) => {
    if (!clientKeyPattern.test(key) || !record || typeof record.name !== "string" || record.name.trim() !== record.name ||
        record.name.toLocaleLowerCase("es") !== key || !clientColors.has(record.color) || !timestamp(record.updatedAt)) return [];
    return [[key, { name: record.name, color: record.color, updatedAt: record.updatedAt, ...(record.deleted === true ? { deleted: true } : {}) }]];
  });
  return Object.fromEntries(limitClients(entries));
}

// Keeps every live client first, then the newest tombstones.
function limitClients(entries) {
  if (entries.length <= clientLimit) return entries;
  return entries.sort(([, a], [, b]) => Number(!b.deleted) - Number(!a.deleted) || b.updatedAt - a.updatedAt).slice(0, clientLimit);
}

function settingsFrom(input) {
  if (!input || typeof input !== "object" || !timestamp(input.changedAt)) return null;
  const targets = input.clientTargets;
  if (!targets || typeof targets !== "object" || Array.isArray(targets)) return null;
  // Entries that break the rules are dropped rather than failing the whole sync, which also carries tasks.
  const entries = Object.entries(targets).filter(([key, weight]) =>
    clientKeyPattern.test(key) && key === key.toLocaleLowerCase("es") &&
    typeof weight === "number" && Number.isFinite(weight) && weight >= 0 && weight <= 100);
  const context = contextFrom(input.context);
  const dayOrders = dayOrdersFrom(input.dayOrders);
  const wellbeing = wellbeingFrom(input.wellbeing);
  const taskLayout = layoutFrom(input.taskLayout);
  const plans = plansFrom(input.plans);
  return {
    clientTargets: Object.fromEntries(entries.slice(0, 200)), clients: clientsFrom(input.clients), ...(context ? { context } : {}),
    ...(dayOrders ? { dayOrders } : {}), ...(wellbeing ? { wellbeing } : {}),
    ...(taskLayout ? { taskLayout } : {}), ...(plans ? { plans } : {}), changedAt: input.changedAt,
  };
}

// The order the user chose for each day's tasks. Must match DAY_ORDER_DAYS and DAY_ORDER_TASKS in app/tasks.ts.
const dayOrderDays = 31;
const dayOrderTasks = 100;
const dayKeyPattern = /^\d{4}-\d{2}-\d{2}$/;
const orderIdPattern = /^[A-Za-z0-9-]{1,64}$/;
function limitDayOrders(entries) {
  const kept = entries.sort(([a], [b]) => b.localeCompare(a)).slice(0, dayOrderDays).reverse();
  return kept.length ? Object.fromEntries(kept) : null;
}
function dayOrdersFrom(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  return limitDayOrders(Object.entries(input).flatMap(([date, choice]) => {
    if (!dayKeyPattern.test(date) || !choice || !Array.isArray(choice.ids) || !timestamp(choice.changedAt)) return [];
    const ids = [...new Set(choice.ids.filter((id) => typeof id === "string" && orderIdPattern.test(id)))].slice(0, dayOrderTasks);
    return [[date, { ids, changedAt: choice.changedAt }]];
  }));
}

// The user's context for the analyses: free text, kept whole with its own date.
const contextLimit = 2000;
function contextFrom(input) {
  if (!input || typeof input !== "object" || typeof input.text !== "string" || !timestamp(input.changedAt)) return null;
  return { text: input.text.slice(0, contextLimit), changedAt: input.changedAt };
}

// The newest proportions win as a whole; clients merge one by one, newest entry first,
// so a client added on one device is not lost to an edit made on another.
function mergeSettings(current, incoming) {
  if (!current) return incoming;
  const newer = incoming.changedAt >= current.changedAt;
  const clients = { ...current.clients };
  for (const [key, record] of Object.entries(incoming.clients)) {
    if (!clients[key] || record.updatedAt >= clients[key].updatedAt) clients[key] = record;
  }
  const context = !current.context || (incoming.context && incoming.context.changedAt >= current.context.changedAt) ? incoming.context : current.context;
  // Each day's order merges on its own, newest first, like the context.
  const orders = { ...current.dayOrders };
  for (const [date, choice] of Object.entries(incoming.dayOrders ?? {})) {
    if (!orders[date] || choice.changedAt >= orders[date].changedAt) orders[date] = choice;
  }
  const dayOrders = limitDayOrders(Object.entries(orders));
  const wellbeing = mergeWellbeing(current.wellbeing, incoming.wellbeing);
  const taskLayout = mergeLayout(current.taskLayout, incoming.taskLayout);
  const plans = mergePlans(current.plans, incoming.plans);
  return {
    clientTargets: newer ? incoming.clientTargets : current.clientTargets,
    clients: Object.fromEntries(limitClients(Object.entries(clients))),
    ...(context ? { context } : {}),
    ...(dayOrders ? { dayOrders } : {}),
    ...(wellbeing ? { wellbeing } : {}),
    ...(taskLayout ? { taskLayout } : {}),
    ...(plans ? { plans } : {}),
    changedAt: Math.max(current.changedAt, incoming.changedAt),
  };
}

function parseBody(body) {
  const settings = body?.settings === undefined ? undefined : settingsFrom(body.settings);
  if (settings === null) return null;
  const changes = body?.changes === undefined ? [] : parseChanges(body.changes);
  if (!changes || (!changes.length && !settings)) return null;
  return { changes, settings };
}

function parseChanges(list) {
  if (!Array.isArray(list)) return null;
  const parsed = [];
  for (const item of list) {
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

/**
 * An open task that continues another and has no subtasks gets those of the nearest earlier task that has them, with the same progress.
 * It is done here so every app, old or new, and links made before this rule get them. Steps keep their ids, so reading twice gives the same.
 */
export function inheritSteps(records) {
  const clientOf = (task) => task.client?.trim().toLocaleLowerCase("es") || null;
  const taskOf = (id) => id && Object.hasOwn(records, id) ? records[id].task : null;
  let next = records;
  for (const [id, entry] of Object.entries(records)) {
    const { task } = entry;
    if (!task?.follows || task.finishedAt !== null || task.subtasks?.length || !clientOf(task)) continue;
    const seen = new Set([id]);
    let source = taskOf(task.follows);
    while (source && !seen.has(source.id) && clientOf(source) === clientOf(task) && !source.subtasks?.length) {
      seen.add(source.id);
      source = taskOf(source.follows);
    }
    if (!source?.subtasks?.length || clientOf(source) !== clientOf(task)) continue;
    if (next === records) next = { ...records };
    next[id] = { ...entry, task: { ...task, subtasks: source.subtasks.map((step) => ({ ...step })) } };
  }
  return next;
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
      // Clients that predate the client field send none; keep what was stored. null clears it.
      const client = task.client === undefined ? previous?.task?.client ?? null : task.client;
      const project = task.project === undefined ? previous?.task?.project ?? null : task.project;
      const follows = task.follows === undefined ? previous?.task?.follows ?? null : task.follows;
      const quality = task.quality === undefined ? previous?.task?.quality ?? null : task.quality;
      const reward = task.reward ?? previous?.task?.reward ?? "auto";
      // Only a finished task can be a bottleneck.
      const bottleneck = task.finishedAt === null ? null : task.bottleneck === undefined ? previous?.task?.bottleneck ?? null : task.bottleneck;
      const reworks = task.reworks ?? previous?.task?.reworks ?? [];
      next[id] = { changedAt, task: { ...task, reworks, client, project, follows, execution, plannedStart, subtasks, quality, reward, bottleneck, ...(statusLog ? { statusLog } : {}) } };
    }
  }

  // Up to runningLimit of your own tasks may run at once; older ones are paused when a newer one started.
  const running = activeTasksOnly(next).filter((task) => task.runningSince !== null && task.execution !== "agent")
    .sort((a, b) => b.runningSince - a.runningSince || b.id.localeCompare(a.id));
  if (running.length > runningLimit) {
    const active = running[0];
    for (const task of running.slice(runningLimit)) {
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

function storedSettings(value) {
  return value && typeof value === "object" && value.clientTargets ? settingsFrom(value) : null;
}

function createDatabase(env) {
  const url = new URL(env.SUPABASE_URL);
  if (url.protocol !== "https:" || !url.hostname.endsWith(".supabase.co")) throw new Error("Invalid Supabase origin");
  const table = new URL("/rest/v1/pulso_workspaces", url);
  const baseHeaders = { apikey: env.SUPABASE_SECRET_KEY, accept: "application/json" };
  let settingsColumn = true;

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
      throw Object.assign(new Error("Supabase request returned " + response.status), { code });
    }
    return response.json();
  }

  return {
    // Without the settings migration the column is missing (42703); tasks still sync and settings are left out.
    async load(owner) {
      if (settingsColumn) {
        try {
          return await request("GET", { owner_id: "eq." + owner, select: "revision,tasks,settings", limit: "1" });
        } catch (error) {
          if (error.code !== "42703") throw error;
          settingsColumn = false;
        }
      }
      return request("GET", { owner_id: "eq." + owner, select: "revision,tasks", limit: "1" });
    },
    get supportsSettings() { return settingsColumn; },
    save: (owner, previous, tasks, settings) => {
      const extra = settings && settingsColumn ? { settings } : {};
      return previous
        ? request("PATCH", { owner_id: "eq." + owner, revision: "eq." + previous.revision, select: "revision" },
          { revision: previous.revision + 1, tasks, ...extra, updated_at: new Date().toISOString() }, "return=representation")
        : request("POST", { select: "revision" }, { owner_id: owner, tasks, ...extra }, "return=representation");
    },
  };
}

async function readChanges(request) {
  if (!request.headers.get("content-type")?.startsWith("application/json")) return null;
  if (Number(request.headers.get("content-length")) > bodyLimit) return null;
  const body = await request.text();
  if (body.length > bodyLimit) return null;
  try {
    return parseBody(JSON.parse(body));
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
    // "settings" is only in the response when the database can store it, so clients know whether to retry.
    const reply = (tasks, revision, settings) => json({
      tasks: activeTasksOnly(inheritSteps(tasks)), revision,
      ...(db.supportsSettings ? { settings: storedSettings(settings) } : {}),
    });
    if (request.method === "GET") {
      const rows = await db.load(owner);
      return rows === null ? json({ error: "migration_required" }, 503) : reply(rows[0]?.tasks ?? {}, rows[0]?.revision ?? 0, rows[0]?.settings);
    }

    const body = await readChanges(request);
    if (!body) return json({ error: "invalid_changes" }, 400);
    for (let retry = 0; retry < 4; retry++) {
      const rows = await db.load(owner);
      if (rows === null) return json({ error: "migration_required" }, 503);
      const previous = rows[0];
      const current = storedSettings(previous?.settings);
      const settings = body.settings && db.supportsSettings ? mergeSettings(current, body.settings) : undefined;
      if (!body.changes.length && !settings) return reply(previous?.tasks ?? {}, previous?.revision ?? 0, current);
      const records = inheritSteps(merge(previous?.tasks ?? {}, body.changes));
      const saved = await db.save(owner, previous, records, settings);
      if (saved === null) return json({ error: "migration_required" }, 503);
      if (saved.length > 0) return reply(records, saved[0].revision, settings ?? current);
    }
    return json({ error: "workspace_conflict" }, 409);
  } catch {
    return json({ error: "sync_unavailable" }, 503);
  }
}
