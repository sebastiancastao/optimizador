import { dayKey, fromLocalTime, type Task } from "./tasks";
import type { DayOutcome, Offer } from "./plans";

// Reinforcement learning for the day's suggestions: a bandit with one arm per kind of suggestion.
// The action is suggesting it, and the reward is what you did with it. Each arm keeps the chance that you follow it,
// plus a bonus for the ones tried little, so a rejected kind comes back from time to time in case you changed.
// It runs in the app with your own data and uses no AI tokens. It learns what you follow, not what does you good:
// that comes from the measured effects, which already set the score this multiplies.

const HALF_LIFE = 30;
/** Before any answer, every kind has the same chance, worth this many tries. */
const PRIOR = { chance: 0.5, tries: 4 };
const CURIOSITY = 0.12;
/** reward: 1 is done. weight: how much each answer teaches. Something ignored may just not have been read. */
const answers = { done: { reward: 1, weight: 1 }, added: { reward: 0.3, weight: 1 }, shown: { reward: 0, weight: 0.35 }, dismissed: { reward: 0, weight: 1.5 } };
/** Kinds below this are left out of the day. */
export const MIN_FACTOR = 0.6;
const MAX_FACTOR = 1.7;

const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** factor: what the score of this kind is multiplied by. 1 when nothing is known. */
export type Arm = { arm: string; title: string; shown: number; done: number; added: number; dismissed: number; factor: number };
export type Learned = { arms: Arm[]; factorOf: (arm: string) => number };

/** What the answers of the days before `date` teach. The same day is left out, so its suggestions do not move while you use them. */
export function learnFrom(outcomes: DayOutcome[], tasks: Task[], date: string): Learned {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const finished = new Set(tasks.filter((task) => task.finishedAt !== null).map((task) => dayKey(task.finishedAt!) + plain(task.title)));
  const arms = new Map<string, Arm & { weight: number; reward: number }>();
  for (const { id, offers } of [...outcomes].sort((a, b) => a.id < b.id ? -1 : 1)) {
    if (id >= date) continue;
    const memory = 0.5 ** ((fromLocalTime(date) - fromLocalTime(id)) / 86_400_000 / HALF_LIFE);
    for (const { arm, title, state, taskId } of offers) {
      // Doing it on your own also counts: what matters is that it was worth suggesting.
      const done = state !== "dismissed" && (finished.has(id + plain(title)) || (taskId !== null && (byId.get(taskId)?.finishedAt ?? null) !== null));
      const { reward, weight } = answers[done ? "done" : state];
      const item = arms.get(arm) ?? { arm, title, shown: 0, done: 0, added: 0, dismissed: 0, factor: 1, weight: 0, reward: 0 };
      item.title = title;
      item.shown++;
      if (done) item.done++;
      if (state !== "shown") item[state]++;
      item.weight += weight * memory;
      item.reward += reward * weight * memory;
      arms.set(arm, item);
    }
  }
  const total = [...arms.values()].reduce((sum, { weight }) => sum + weight, 0);
  const factor = (weight: number, reward: number) => {
    const chance = (PRIOR.chance * PRIOR.tries + reward) / (PRIOR.tries + weight);
    const curiosity = CURIOSITY * Math.sqrt(Math.log(1 + total) / (1 + weight));
    return Math.min(MAX_FACTOR, (chance + curiosity) / PRIOR.chance);
  };
  return {
    arms: [...arms.values()].map(({ weight, reward, ...arm }) => ({ ...arm, factor: factor(weight, reward) })).sort((a, b) => b.factor - a.factor),
    factorOf: (arm) => factor(arms.get(arm)?.weight ?? 0, arms.get(arm)?.reward ?? 0),
  };
}

type Offered = { id: string; title: string };
const byDate = (outcomes: DayOutcome[], date: string) => outcomes.find(({ id }) => id === date);
const saved = (date: string, offers: Offer[], previous: DayOutcome | undefined, now: number): DayOutcome =>
  ({ id: date, at: fromLocalTime(date, "12:00"), offers, updatedAt: Math.max(now, (previous?.updatedAt ?? 0) + 1) });

/** Notes the suggestions you were shown. null when they were already noted, so nothing is saved twice. */
export function recordShown(outcomes: DayOutcome[], date: string, items: Offered[], now: number): DayOutcome | null {
  const previous = byDate(outcomes, date);
  const known = new Set(previous?.offers.map(({ arm }) => arm));
  const fresh = items.filter(({ id }) => !known.has(id)).map(({ id, title }): Offer => ({ arm: id, title, state: "shown", taskId: null }));
  return fresh.length ? saved(date, [...(previous?.offers ?? []), ...fresh], previous, now) : null;
}

/** Notes what you did with a suggestion. */
export function recordAnswer(outcomes: DayOutcome[], date: string, item: Offered, state: Offer["state"], taskId: string | null, now: number): DayOutcome {
  const previous = byDate(outcomes, date);
  const offer: Offer = { arm: item.id, title: item.title, state, taskId };
  return saved(date, [...(previous?.offers ?? []).filter(({ arm }) => arm !== item.id), offer], previous, now);
}

/** The kinds you turned down for a day. */
export const dismissedOn = (outcomes: DayOutcome[], date: string) =>
  new Set(byDate(outcomes, date)?.offers.filter(({ state }) => state === "dismissed").map(({ arm }) => arm));

/** In words, once there is something to say. */
export function armText({ shown, done, dismissed }: Arm): string {
  return "hecha " + done + " de " + shown + (shown === 1 ? " vez" : " veces") + (dismissed ? ", rechazada " + dismissed : "");
}

/** For the analyses: what you follow and what you do not. Kinds seen once say little. */
export function learnedPayload({ arms }: Learned) {
  return arms.filter(({ shown }) => shown >= 2).slice(0, 12).map((arm) => ({ sugerencia: arm.title.slice(0, 90), respuesta: armText(arm) }));
}
