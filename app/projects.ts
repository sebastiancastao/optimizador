import { clientKey } from "./clients";
import { clientOf, elapsed, isAgentTask, isExampleTask, newSubtask, PROJECT_NAME_LIMIT, SUBTASK_LIMIT, type Subtask, type Task } from "./tasks";

/** A project belongs to one client: two clients can each have a "Web" without mixing them. */
export const projectOf = (task: Pick<Task, "client" | "project">) => clientOf(task) ? task.project?.trim() || null : null;
export const cleanProjectName = (name: string) => name.trim().replace(/\s+/g, " ").slice(0, PROJECT_NAME_LIMIT);
export const projectKey = (name: string) => name.toLocaleLowerCase("es");

const keyOf = (task: Pick<Task, "client">) => { const name = clientOf(task); return name && clientKey(name); };
export const sameClient = (a: Pick<Task, "client">, b: Pick<Task, "client">) => keyOf(a) !== null && keyOf(a) === keyOf(b);

/** The task this one continues. A link to a deleted task or to one that moved to another client is ignored. */
export function previousOf(task: Task, tasks: Task[]) {
  return task.follows ? tasks.find((item) => item.id === task.follows && item.id !== task.id && sameClient(item, task)) : undefined;
}

export const nextOf = (task: Task, tasks: Task[]) => tasks.filter((item) => item.follows === task.id && item.id !== task.id && sameClient(item, task));

/**
 * The subtasks of a task that continues another: those of the previous one with the same progress, then its own.
 * A step both have, by its title, is kept once and counts as done if either has it done. Returns own when it adds nothing.
 */
export function inheritSubtasks(previous: Pick<Task, "subtasks">, own: Subtask[] = []): Subtask[] {
  const rest = [...own];
  let room = SUBTASK_LIMIT - own.length;
  let changed = false;
  const inherited = (previous.subtasks ?? []).flatMap((step): Subtask[] => {
    const index = rest.findIndex(({ title }) => title.trim().toLocaleLowerCase("es") === step.title.trim().toLocaleLowerCase("es"));
    if (index >= 0) {
      const [mine] = rest.splice(index, 1);
      if (mine.done || !step.done) return [mine];
      changed = true;
      return [{ ...mine, done: true }];
    }
    if (room <= 0) return [];
    room--;
    changed = true;
    return [{ ...newSubtask(step.title), done: step.done }];
  });
  return changed ? [...inherited, ...rest] : own;
}

const lastMoment = (task: Task) => Math.max(task.createdAt, task.finishedAt ?? 0, task.sessions.at(-1)?.end ?? 0, task.runningSince ?? 0);

/** Tasks that can come before this one: same client, and never one that already comes after it. Newest first. */
export function previousOptions(tasks: Task[], client: string | null, id?: string) {
  const later = new Set(id ? [id] : []);
  for (const item of later) for (const task of tasks) if (task.follows === item) later.add(task.id);
  return tasks.filter((task) => sameClient(task, { client }) && !later.has(task.id) && !isExampleTask(task)).sort((a, b) => lastMoment(b) - lastMoment(a));
}

/** The client's projects, most recent first. */
export function projectNames(tasks: Task[], client: string | null) {
  const names = new Map<string, string>();
  for (const task of tasks.filter((item) => sameClient(item, { client })).sort((a, b) => lastMoment(b) - lastMoment(a))) {
    const name = projectOf(task);
    if (name && !names.has(projectKey(name))) names.set(projectKey(name), name);
  }
  return [...names.values()];
}

/** Reuses the spelling of a project the client already has. */
export function matchProject(value: string | null | undefined, client: string | null, tasks: Task[]) {
  const name = cleanProjectName(value ?? "");
  if (!name || !client) return null;
  return projectNames(tasks, client).find((item) => projectKey(item) === projectKey(name)) ?? name;
}

/** Every chain from its first task on; tasks without links go by creation date. */
function inOrder(tasks: Task[]) {
  const sorted = [...tasks].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  const seen = new Set<string>();
  const list: Task[] = [];
  const visit = (task: Task) => {
    if (seen.has(task.id)) return;
    seen.add(task.id);
    list.push(task);
    nextOf(task, sorted).forEach(visit);
  };
  sorted.filter((task) => !previousOf(task, sorted)).forEach(visit);
  // Two devices could have linked tasks in a circle: show them anyway.
  sorted.forEach(visit);
  return list;
}

export type ProjectGroup = { key: string; /** null: tasks linked as continuations without a project. */ name: string | null; tasks: Task[]; done: number; minutes: number };

export function projectGroups(tasks: Task[], client: string, now: number): ProjectGroup[] {
  const own = tasks.filter((task) => sameClient(task, { client }) && !isExampleTask(task));
  const group = (key: string, name: string | null, members: Task[]): ProjectGroup => ({
    key, name, tasks: inOrder(members), done: members.filter((task) => task.finishedAt !== null).length,
    minutes: members.filter((task) => !isAgentTask(task)).reduce((sum, task) => sum + elapsed(task, now), 0) / 60_000,
  });
  const projects = projectNames(own, client).map((name) =>
    group("project:" + projectKey(name), name, own.filter((task) => projectOf(task) && projectKey(projectOf(task)!) === projectKey(name))));
  const loose = own.filter((task) => !projectOf(task));
  const seen = new Set<string>();
  const chains = loose.flatMap((first) => {
    if (seen.has(first.id)) return [];
    const members = new Set([first]);
    for (const task of members) for (const linked of [previousOf(task, loose), ...nextOf(task, loose)]) if (linked) members.add(linked);
    for (const { id } of members) seen.add(id);
    return members.size > 1 ? [group("chain:" + [...members].map(({ id }) => id).sort()[0], null, [...members])] : [];
  });
  // What still has open work goes first.
  return [...projects, ...chains].sort((a, b) => Number(a.done === a.tasks.length) - Number(b.done === b.tasks.length));
}

/** Leaves exactly the chosen tasks in the project. previous: the tasks it had before editing it. */
export function saveProject(tasks: Task[], previous: string[], chosen: string[], name: string) {
  const before = new Set(previous), now = new Set(chosen);
  return tasks.map((task) => now.has(task.id) ? { ...task, project: name } : before.has(task.id) ? { ...task, project: null } : task);
}

/** For AI: what the task belongs to and what it continues. */
export function linkText(task: Task, tasks: Task[]) {
  return { proyecto: projectOf(task), continuaDe: previousOf(task, tasks)?.title ?? null };
}
