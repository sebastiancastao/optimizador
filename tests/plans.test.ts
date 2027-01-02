import { strict as assert } from "node:assert";
import { test } from "node:test";
import { newCheckin } from "../app/checkins";
import { acceptUpload } from "../app/cloud";
import { emotionFrom, levelsFromReading, rankEmotions, sameReader } from "../app/emotions";
import { fitness, navyFat, trendOf, restingEnergy } from "../app/fitness";
import { type BodyProfile, livePlans, mergePlans, newMeasure, plansFrom, putPlan, removePlan, type SavedAnalysis } from "../app/plans";
import { feedbackLoops, leveragePoints } from "../app/saved-analyses";
import { dayBalance, type EnergyDay, energyDay, recentDays } from "../app/training";
import { fromLocalTime, settingsFrom, type WorkspaceData } from "../app/tasks";
import { wellbeingFrom } from "../worker/wellbeing-data.mjs";

const day = 86_400_000;
const now = fromLocalTime("2026-12-14", "15:00");
const profile = (fields: Partial<BodyProfile> = {}): BodyProfile => ({ id: "me", height: 175, sex: "male", goalWeight: null, birth: null, updatedAt: now, ...fields });
const weekly = (weights: number[], waists: number[] = []) => weights.map((weight, index) => newMeasure({ weight, waist: waists[index] ?? null }, now - (weights.length - 1 - index) * 7 * day));

test("records from two devices join, deletions reach both, and broken ones are dropped", () => {
  const [a, b] = weekly([80, 79]);
  const joined = mergePlans(putPlan(undefined, "measures", a), putPlan(undefined, "measures", b));
  assert.equal(livePlans(joined, "measures").length, 2);
  const removed = removePlan(joined, "measures", a.id, Date.now() + 1);
  assert.deepEqual(livePlans(mergePlans(removed, joined), "measures").map(({ id }) => id), [b.id]);
  assert.equal(plansFrom({ measures: [{ ...a, weight: 5000 }] }), null);
  assert.equal(plansFrom({ strategies: [{ id: "x", updatedAt: 1, name: "X", start: 1, target: 2, startedAt: 1, deadline: 2, options: [{ name: "A" }], scenarios: [{ name: "S", weight: 1 }], effects: [[1, 2]] }] }), null);
});

test("a server that does not know the plans yet does not erase them", () => {
  const plans = putPlan(undefined, "measures", weekly([80])[0]);
  const settings = settingsFrom({ clientTargets: {}, changedAt: 1, plans })!;
  const local: WorkspaceData = { version: 1, tasks: [], settings, cloud: { initialized: true, pending: [], revision: 1 } };
  const synced = acceptUpload(local, [], [], 2, settingsFrom({ clientTargets: {}, changedAt: 2 }));
  assert.equal(livePlans(synced.settings?.plans, "measures").length, 1);
});

test("the trend needs records and only calls a change clear beyond its margin", () => {
  const steady = trendOf(weekly([82, 81.5, 81.1, 80.5, 80]), "weight")!;
  assert.ok(Math.abs(steady.perWeek! + 0.5) < 0.05 && steady.clear);
  assert.equal(trendOf(weekly([80, 82, 79, 81]), "weight")!.clear, false);
  assert.equal(trendOf(weekly([80, 79]), "weight")!.perWeek, null);
  assert.equal(trendOf([], "weight"), null);
});

test("body fat with the tape follows the US Navy formula", () => {
  const male = navyFat({ waist: 85, neck: 38, hip: null }, { height: 178, sex: "male" })!;
  assert.ok(Math.abs(male - 16.6) < 1, String(male));
  assert.equal(navyFat({ waist: 85, neck: 38, hip: null }, { height: 165, sex: "female" }), null);
  assert.equal(navyFat({ waist: 85, neck: 38, hip: null }, { height: 178, sex: null }), null);
});

test("fitness projects a safe goal, and warns instead of projecting an unsafe one", () => {
  const measures = weekly([82, 81.5, 81.1, 80.5, 80], [92, 91.6, 91, 90.4, 90]);
  const good = fitness(measures, profile({ goalWeight: 76 }), [], null, now);
  assert.ok(good.goal!.from! < good.goal!.expected! && good.goal!.expected! < good.goal!.to!);
  assert.ok(Math.abs((good.goal!.expected! - now) / day / 7 - 8) < 1);
  assert.ok(good.insights.some(({ id, tone }) => id === "waist" && tone === "warning"));
  const unsafe = fitness(measures, profile({ goalWeight: 50 }), [], null, now);
  assert.equal(unsafe.goal!.expected, null);
  assert.equal(unsafe.insights[0].id, "goal-low");
  assert.ok(fitness(weekly([82, 80, 78, 76, 74]), profile(), [], null, now).insights.some(({ id }) => id === "fast-loss"));
  const empty = fitness([], null, [], null, now);
  assert.deepEqual([empty.bmi, empty.goal, empty.insights], [null, null, []]);
});

test("the loops of an analysis and their polarity come from its relations", () => {
  const relation = (from: string, to: string, sign: 1 | -1, delayed = false) => ({ from, to, sign, delayed, why: "" });
  const analysis: Pick<SavedAnalysis, "variables" | "relations"> = {
    variables: ["Carga", "Estrés", "Errores", "Descanso"].map((name) => ({ name, state: "" })),
    relations: [relation("Carga", "Estrés", 1), relation("Estrés", "Errores", 1), relation("Errores", "Carga", 1, true), relation("Estrés", "Descanso", 1), relation("Descanso", "Estrés", -1)],
  };
  const loops = feedbackLoops(analysis);
  assert.deepEqual(loops, [{ path: ["Estrés", "Descanso"], kind: "balancing", delayed: false }, { path: ["Carga", "Estrés", "Errores"], kind: "reinforcing", delayed: true }]);
  assert.equal(leveragePoints(analysis)[0].name, "Estrés");
});

test("emotions: raw outputs become probabilities, levels, and survive the sync", () => {
  const happy = emotionFrom([[0, 0, 0, 0, 6, 1, 0, 0, 0.8, 0.3], [0, 0, 0, 0, 5, 1, 0, 0, 0.7, 0.3]])!;
  const angry = emotionFrom([[6, 0, 1, 1, 0, 0, 0, 0, -0.6, 0.6]])!;
  assert.equal(rankEmotions(happy)[0].name, "Alegría");
  assert.ok(Math.abs(happy.scores.reduce((sum, value) => sum + value, 0) - 1) < 1e-9);
  assert.equal(emotionFrom([]), null);
  const face = { smile: 0, frown: 0, brow: 0, press: 0, eyesClosed: 0.1, jawOpen: 0 };
  assert.ok(levelsFromReading(face, happy).mood > 4 && levelsFromReading(face, angry).mood < 2.2 && levelsFromReading(face, angry).stress > levelsFromReading(face, happy).stress + 2);
  assert.ok(levelsFromReading({ ...face, eyesClosed: 0.8 }, happy).energy < levelsFromReading(face, happy).energy);
  const checkin = newCheckin("camera", { mood: 4, energy: 3, stress: 2, raw: { mood: 4, energy: 3, stress: 2 }, emotion: happy }, now);
  const stored = (wellbeingFrom({ checkins: [checkin] }) as { checkins: typeof checkin[] }).checkins[0];
  assert.equal(rankEmotions(stored.emotion!)[0].name, "Alegría");
  assert.equal((wellbeingFrom({ checkins: [{ ...checkin, emotion: { scores: [1], valence: 0, arousal: 0 } }] }) as { checkins: typeof checkin[] }).checkins[0].emotion, undefined);
  assert.equal(sameReader([checkin, { ...checkin, emotion: undefined }], null).length, 1);
});

test("the energy of a day adds up what is known and tells nothing apart from zero", () => {
  const exercise = { name: "Remo", sets: 3, reps: 12, load: 40, minutes: null, kcal: 80 };
  const at = fromLocalTime("2026-12-14", "23:30");
  let plans = putPlan(undefined, "workouts", { id: "w1", at, name: "Espalda", exercises: [exercise, { ...exercise, name: "Dominadas", kcal: null }], kcal: null, note: "", updatedAt: 1 });
  plans = putPlan(plans, "walks", { id: "2026-12-14", at, kcal: 200, minutes: null, steps: null, updatedAt: 1 });
  const today = energyDay(plans, "2026-12-14");
  assert.deepEqual([today.exercise, today.walking, today.burned, today.eaten, today.empty], [80, 200, 280, null, false]);
  assert.equal(energyDay(putPlan(plans, "workouts", { ...today.workouts[0], kcal: 310, updatedAt: 2 }), "2026-12-14").exercise, 310);
  assert.deepEqual(recentDays(plans, at, 3).map(({ date, empty }) => [date, empty]), [["2026-12-14", false], ["2026-12-13", true], ["2026-12-12", true]]);
  const removed = removePlan(plans, "walks", "2026-12-14", 5);
  assert.equal(energyDay(mergePlans(plans, removed), "2026-12-14").walking, null);
  assert.equal(plansFrom({ workouts: [{ id: "w2", at, name: "Sin ejercicios", exercises: [], updatedAt: 1 }], walks: [{ id: "other", at, kcal: 1, updatedAt: 1 }], meals: [{ id: "m", at, kcal: -5, updatedAt: 1 }] }), null);
});

test("resting energy: the formula fits what is known, and says what is missing", () => {
  const rest = (weight: number | null, fat: number | null, source: "measured" | "tape" | null, fields: Partial<BodyProfile> = {}) =>
    restingEnergy({ weight, fat, fatSource: source }, profile({ height: 180, ...fields }), "2026-12-14");
  const known = { birth: "1996-12-14" };
  assert.deepEqual(rest(80, null, null, known).resting, { kcal: 1780, low: 1600, high: 1960, formula: "mifflin" });
  assert.equal(rest(80, null, null, { birth: "1996-12-15" }).resting!.kcal, 1790, "one day before the birthday is a year less");
  assert.equal(rest(60, null, null, { ...known, height: 165, sex: "female" }).resting!.kcal, 1320);
  assert.equal(rest(80, 20, "tape", known).resting!.formula, "mifflin");
  assert.deepEqual([rest(80, 20, "measured", known).resting!.formula, rest(80, 20, "tape").resting!.kcal], ["katch", 1750]);
  assert.equal(rest(null, 20, "tape").missing, "tu peso");
  assert.equal(rest(80, null, null).missing, "tu fecha de nacimiento");
  assert.equal(rest(60, 20, "measured", { birth: "2010-01-01" }).resting, null);
  const stored = (birth: string) => livePlans(putPlan(undefined, "profile", profile({ birth })), "profile")[0].birth;
  assert.deepEqual([stored("1996-02-29"), stored("1997-02-29"), stored("2999-01-01")], ["1996-02-29", null, null]);
});

test("the balance of a day is only shown when it does not mislead", () => {
  const day = (fields: Partial<EnergyDay>): EnergyDay => ({ ...energyDay(undefined, "2026-12-13"), eaten: 2000, burned: 300, ...fields });
  const of = (fields: Partial<EnergyDay>, resting: number | null = 1800) => dayBalance(day(fields), resting, "2026-12-14");
  assert.deepEqual(of({}), { spent: 2460, balance: -460, why: null });
  assert.equal(of({}, null).spent, null);
  for (const fields of [{ eaten: null }, { unknownMeals: 1 }, { date: "2026-12-14" }, { eaten: 260 }]) assert.equal(of(fields).balance, null);
});
