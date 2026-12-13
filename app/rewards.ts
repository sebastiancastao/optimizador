import type { Period } from "./productivity";
import { plainText, type Task } from "./tasks";

export const REWARD_POINTS = 10;
type RewardTask = Pick<Task, "reward" | "quality" | "title" | "category">;

// Use the title only. A step or description mentioning a later review does not make this task a review.
const qualityTitle = /\b(revisar|revisa|revisando|revision(?:es)?|mejorar|mejoras?|mejorando|verificar|verificacion(?:es)?|validar|validacion(?:es)?|corregir|correccion(?:es)?|optimizar|optimizacion(?:es)?|retrospectivas?|control de calidad)\b/;

export function rewardReason(task: RewardTask) {
  if (task.reward === "never") return null;
  if (task.reward === "always") return "Elegida por ti";
  if (task.quality || qualityTitle.test(plainText({ title: task.title, description: "" }))) return "Revisión o mejora";
  if (task.category === "personal") return "Personal";
  return null;
}

/** Derive points from completions, so reopening, deleting or backdating a task also updates its reward. */
export function rewardsIn(tasks: Task[], { start, end }: Period) {
  const earned = tasks.flatMap((task) => {
    if (task.finishedAt === null || task.finishedAt < start || task.finishedAt >= end) return [];
    const reason = rewardReason(task);
    return reason ? [{ task, reason, at: task.finishedAt }] : [];
  }).sort((a, b) => b.at - a.at);
  return { earned, points: earned.length * REWARD_POINTS };
}
