import { subtaskProgress, type Task } from "./tasks";
import * as shared from "../worker/layout-data.mjs";

/** A named group of tasks in "Mis tareas". */
export type TaskBlock = { id: string; name: string; taskIds: string[]; collapsed?: boolean };
/** A task id, or a block. */
export type LayoutItem = string | TaskBlock;
/** How the user arranges "Mis tareas". Only visual: the day's times come from dayOrders. */
export type TaskLayout = { items: LayoutItem[]; changedAt: number };
export type DropPlace = "before" | "after" | "into";

export const layoutLimits = shared.layoutLimits;
export const mergeLayout = shared.mergeLayout as (current: TaskLayout | null | undefined, incoming: TaskLayout | null | undefined) => TaskLayout | null;
export const layoutFrom = shared.layoutFrom as (value: unknown) => TaskLayout | null;

const idOf = (item: LayoutItem) => typeof item === "string" ? item : item.id;
export const blocksOf = (items: LayoutItem[]) => items.filter((item): item is TaskBlock => typeof item !== "string");
export const blockWith = (items: LayoutItem[], taskId: string) => blocksOf(items).find((block) => block.taskIds.includes(taskId));

/** How much of a block is done, from 0 to 1. An open task counts for the part of its subtasks already done. */
export function blockProgress(tasks: Task[]) {
  const parts = tasks.map((task) => {
    const { done, total } = subtaskProgress(task);
    return task.finishedAt !== null ? 1 : total ? done / total : 0;
  });
  return parts.length ? parts.reduce((sum, part) => sum + part, 0) / parts.length : 0;
}

/** The blocks whose tasks are all finished, the last one finished first. An empty block is still waiting for tasks. */
export function finishedBlocks(items: LayoutItem[], tasks: Task[]): TaskBlock[] {
  const finishedAt = new Map(tasks.map((task) => [task.id, task.finishedAt]));
  const lastOf = (block: TaskBlock) => Math.max(...block.taskIds.map((id) => finishedAt.get(id) ?? 0));
  return blocksOf(items).filter((block) => block.taskIds.length > 0 && block.taskIds.every((id) => (finishedAt.get(id) ?? null) !== null))
    .sort((a, b) => lastOf(b) - lastOf(a));
}

/**
 * The saved arrangement brought up to date with the tasks. New open tasks go first, in the order given, so they are seen.
 * Finished tasks keep their place inside a block; loose ones leave the arrangement, since the list shows them at the end.
 */
export function arrange(saved: LayoutItem[], tasks: Task[]): LayoutItem[] {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const placed = new Set<string>();
  const items = saved.flatMap((item): LayoutItem[] => {
    if (typeof item === "string") {
      if (byId.get(item)?.finishedAt !== null) return [];
      placed.add(item);
      return [item];
    }
    let taskIds = item.taskIds.filter((id) => byId.has(id));
    // A block reused every day would fill up: its oldest finished tasks leave it.
    const extra = taskIds.length - layoutLimits.blockTasks + 20;
    if (extra > 0) {
      const finished = taskIds.filter((id) => byId.get(id)!.finishedAt !== null).sort((a, b) => byId.get(a)!.finishedAt! - byId.get(b)!.finishedAt!);
      const old = new Set(finished.slice(0, extra));
      taskIds = taskIds.filter((id) => !old.has(id));
    }
    taskIds.forEach((id) => placed.add(id));
    return [{ ...item, taskIds }];
  });
  return [...tasks.filter((task) => task.finishedAt === null && !placed.has(task.id)).map((task) => task.id), ...items];
}

const without = (items: LayoutItem[], ids: string[]): LayoutItem[] => items.flatMap((item): LayoutItem[] => {
  if (ids.includes(idOf(item))) return [];
  return typeof item === "string" ? [item] : [{ ...item, taskIds: item.taskIds.filter((id) => !ids.includes(id)) }];
});

const insertAt = <T,>(list: T[], index: number, value: T) => [...list.slice(0, index), value, ...list.slice(index)];

/**
 * Moves a task or a block next to another one, or a task into a block (at its end).
 * A task dropped next to one inside a block joins that block; a block never goes inside another.
 * Null when nothing changes.
 */
export function placeItem(items: LayoutItem[], id: string, target: string, place: DropPlace): LayoutItem[] | null {
  if (id === target) return null;
  const block = blocksOf(items).find((item) => item.id === id);
  const home = blockWith(items, target);
  if (block && home?.id === id) return null;
  const moved: LayoutItem = block ?? id;
  const rest = without(items, [id]);
  const goal = block && home ? home.id : target;
  const into = block ? undefined : place === "into" ? blocksOf(rest).find((item) => item.id === target) : home;
  let next: LayoutItem[];
  if (into) {
    next = rest.map((item) => {
      if (typeof item === "string" || item.id !== into.id) return item;
      const at = into.id === target ? item.taskIds.length : item.taskIds.indexOf(target) + Number(place === "after");
      return item.taskIds.length >= layoutLimits.blockTasks ? item : { ...item, taskIds: insertAt(item.taskIds, at, id) };
    });
    if (!blockWith(next, id)) return null;
  } else {
    const index = rest.findIndex((item) => idOf(item) === goal);
    if (index < 0) return null;
    next = insertAt(rest, index + Number(place !== "before"), moved);
  }
  return JSON.stringify(next) === JSON.stringify(items) ? null : next;
}

/** Puts the chosen tasks in a new block, where the first of them was. Without tasks it goes first, ready to be filled. */
export function addBlock(items: LayoutItem[], block: { id: string; name: string }, taskIds: string[]): LayoutItem[] {
  const chosen = items.flatMap((item) => typeof item === "string" ? [item] : item.taskIds).filter((id) => taskIds.includes(id)).slice(0, layoutLimits.blockTasks);
  const first = items.findIndex((item) => typeof item === "string" ? chosen.includes(item) : item.taskIds.some((id) => chosen.includes(id)));
  // The tasks before the first chosen one stay, so its place does not shift when the others leave.
  return insertAt(without(items, chosen), Math.max(0, first), { id: block.id, name: block.name.trim().slice(0, layoutLimits.name), taskIds: chosen });
}

export const changeBlock = (items: LayoutItem[], id: string, change: Partial<Pick<TaskBlock, "name" | "collapsed">>): LayoutItem[] =>
  items.map((item) => typeof item !== "string" && item.id === id ? { ...item, ...change } : item);

/** Removes a block; its tasks stay in its place. */
export const ungroup = (items: LayoutItem[], id: string): LayoutItem[] =>
  items.flatMap((item): LayoutItem[] => typeof item !== "string" && item.id === id ? item.taskIds : [item]);
