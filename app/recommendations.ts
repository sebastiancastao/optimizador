import { repeatedActions } from "./actions";
import { clientKey } from "./clients";
import { DAY } from "./day";
import { weekdayOf } from "./productivity";
import { clientOf, dayKey, fromLocalTime, isExampleTask, newSubtask, type Task, type TaskFields } from "./tasks";

export type ActionRecommendation = {
  source: Task;
  count: number;
  minutes: number | null;
  sameWeekday: boolean;
  doneToday: boolean;
};

/** Keep the history and the draft for each client separate, even when their titles match. */
export function recommendedActions(tasks: Task[], today: string): ActionRecommendation[] {
  const midnight = fromLocalTime(today);
  const weekday = weekdayOf(midnight);
  const byClient = new Map<string, Task[]>();
  for (const task of tasks) {
    if (task.quality || isExampleTask(task)) continue;
    const key = clientKey(clientOf(task) ?? "");
    const group = byClient.get(key);
    if (group) group.push(task);
    else byClient.set(key, [task]);
  }

  const results: (ActionRecommendation & { score: number })[] = [];
  for (const group of byClient.values()) {
    for (const action of repeatedActions(group, { start: -Infinity, end: Infinity }, midnight)) {
      // A pending, paused, running or future copy already covers the next occurrence.
      if (action.finished !== action.tasks.length) continue;
      const source = action.tasks.find((task) => task.finishedAt === action.lastAt)!;
      const days = new Set(action.tasks.map((task) => dayKey(task.finishedAt!)));
      const matches = [...days].filter((date) => weekdayOf(fromLocalTime(date)) === weekday).length;
      const sameWeekday = matches >= 2 && matches >= days.size / 2;
      const estimate = action.average ?? action.planned;
      const age = Math.max(0, (midnight - action.lastAt) / DAY);
      results.push({
        source,
        count: action.finished,
        minutes: estimate === null ? null : Math.min(10080, Math.round(estimate)),
        sameWeekday,
        doneToday: action.lastAt >= midnight,
        // Give more weight to recent routines and those usually done on this weekday.
        score: action.finished * (sameWeekday ? 2 : 1) / (1 + age / 30),
      });
    }
  }
  return results.sort((a, b) => Number(a.doneToday) - Number(b.doneToday) || b.score - a.score ||
    b.source.finishedAt! - a.source.finishedAt!);
}

/** Only copy editable content. The new occurrence starts with its own unchecked steps. */
export function repeatDraft({ source, minutes }: ActionRecommendation): TaskFields {
  return {
    title: source.title,
    client: clientOf(source),
    category: source.category,
    description: source.description,
    execution: source.execution ?? "personal",
    effort: minutes,
    recurring: source.recurring,
    reward: source.reward,
    subtasks: source.subtasks?.map((step) => newSubtask(step.title)),
    goal: null,
    plannedStart: null,
  };
}
