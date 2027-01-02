import { strict as assert } from "node:assert";
import { test } from "node:test";
import { dayPlan } from "../app/day-plan";
import { armText, dismissedOn, learnFrom, MIN_FACTOR, recordAnswer, recordShown } from "../app/learning";
import { systemFindings } from "../app/patterns";
import { type DayOutcome, livePlans, type Plans, plansFrom, putPlan } from "../app/plans";
import { dayKey, fromLocalTime, newTask, type Task } from "../app/tasks";

const day = 86_400_000;
const today = "2026-12-21";
const at = (index: number) => dayKey(fromLocalTime(today, "12:00") - index * day);
const review = { id: "beyond:review", title: "Revisar lo que hizo el agente" };
const weekly = { id: "beyond:weekly", title: "Revisión semanal" };

function task(id: string, title: string, finished: string | null): Task {
  const start = fromLocalTime(finished ?? today, "09:00");
  return { ...newTask({ title, description: "", category: "focus", recurring: false, goal: null, effort: null }, start, id), startedAt: start, finishedAt: finished ? start + 1_800_000 : null };
}

test("with no answers nothing changes, and the day being planned does not count", () => {
  assert.equal(learnFrom([], [], today).factorOf("beyond:review"), 1);
  const same = [recordAnswer([], today, review, "dismissed", null, 1)];
  assert.equal(learnFrom(same, [], today).factorOf(review.id), 1);
  assert.deepEqual([...dismissedOn(same, today)], [review.id]);
});

test("what you do goes up, what you reject is paused, and it comes back with time", () => {
  const tasks: Task[] = [];
  const outcomes: DayOutcome[] = [];
  for (let index = 6; index >= 1; index--) {
    const date = at(index);
    let outcome = recordShown([], date, [review, weekly], 1)!;
    tasks.push(task("t" + index, review.title, date));
    outcome = recordAnswer([outcome], date, review, "added", "t" + index, 2);
    outcomes.push(recordAnswer([outcome], date, weekly, "dismissed", null, 3));
  }
  const learned = learnFrom(outcomes, tasks, today);
  assert.ok(learned.factorOf(review.id) > 1.3);
  assert.ok(learned.factorOf(weekly.id) < MIN_FACTOR);
  assert.ok(learned.factorOf("beyond:study") > 1, "a kind never tried gets a chance");
  assert.equal(armText(learned.arms[0]), "hecha 6 de 6 veces");
  const later = dayKey(fromLocalTime(today) + 120 * day);
  assert.ok(learnFrom(outcomes, tasks, later).factorOf(weekly.id) >= MIN_FACTOR);
});

test("ignoring teaches less than rejecting, and doing it on your own counts as done", () => {
  const shown = [1, 2, 3].map((index) => recordShown([], at(index), [review], 1)!);
  const rejected = [1, 2, 3].map((index) => recordAnswer([], at(index), review, "dismissed", null, 1));
  assert.ok(learnFrom(shown, [], today).factorOf(review.id) > learnFrom(rejected, [], today).factorOf(review.id));
  const own = [1, 2, 3].map((index) => task("own" + index, "revisar lo que  hizo el agente", at(index)));
  assert.equal(learnFrom(shown, own, today).arms[0].done, 3);
  // An added task that was never finished is worth less than a finished one.
  const added = [recordAnswer([], at(1), review, "added", "open", 1)];
  assert.ok(learnFrom(added, [task("open", "Otra", null)], today).factorOf(review.id) < learnFrom(added, [task("open", "Otra", at(0))], today).factorOf(review.id));
});

test("a suggestion is noted once, and the record survives the sync rules", () => {
  const first = recordShown([], today, [review], 10)!;
  assert.equal(recordShown([first], today, [review], 20), null);
  const second = recordShown([first], today, [review, weekly], 20)!;
  assert.equal(second.offers.length, 2);
  const plans = putPlan(putPlan(undefined, "outcomes", first), "outcomes", second);
  assert.deepEqual(livePlans(plans, "outcomes"), [second]);
  assert.equal(plansFrom({ outcomes: [{ ...second, id: "otro" }] } as unknown as Plans), null);
});

test("the day leaves out a rejected suggestion and the kinds you always reject", () => {
  const now = fromLocalTime(today, "07:00");
  const tasks = Array.from({ length: 10 }, (_, index) => ({ ...task("a" + index, "Informe " + index, at(1 + index % 5)), execution: "agent" as const }));
  const options = { findings: systemFindings(tasks, now) };
  const ids = (outcomes: DayOutcome[]) => dayPlan(tasks, today, now, { ...options, outcomes }).map(({ id }) => id);
  const before = ids([]);
  assert.ok(before.includes(review.id));
  assert.deepEqual(ids([recordAnswer([], today, review, "dismissed", null, 1)]), before.filter((id) => id !== review.id));
  assert.ok(!ids([1, 2, 3, 4].map((index) => recordAnswer([], at(index), review, "dismissed", null, 1))).includes(review.id));
});
