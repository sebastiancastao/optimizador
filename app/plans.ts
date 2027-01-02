import * as shared from "../worker/plans-data.mjs";
import { newRecordId, type Tombstone } from "./checkins";

export type Choice = { name: string };
/** weight: how likely it is next to the other scenarios. */
export type Scenario = Choice & { weight: number };
/** A goal with a number, the ways to reach it and what can happen around you. */
export type Strategy = {
  id: string; name: string; metric: string; start: number; target: number; startedAt: number; deadline: number;
  options: Choice[]; scenarios: Scenario[];
  /** Change of the metric per month: effects[option][scenario]. */
  effects: number[][];
  /** What another player gains in each cell, when a scenario is someone's decision. */
  rival: number[][] | null;
  /** Probability that a scenario goes on for another month. */
  persistence: number;
  /** Typical random change per month. null: measured from the progress, or assumed. */
  volatility: number | null;
  /** Setbacks per year and how much each one costs. */
  shockRate: number; shockSize: number;
  /** How strongly you correct the plan when it deviates. null: measured from your weeks. */
  reaction: number | null;
  note: string; updatedAt: number;
};
export type Progress = { id: string; strategyId: string; at: number; value: number; updatedAt: number };
export type MeasureKey = "weight" | "fat" | "waist" | "hip" | "neck" | "chest" | "arm" | "thigh" | "pulse";
export type Measure = { id: string; at: number; note: string; updatedAt: number } & Record<MeasureKey, number | null>;
export type BodyProfile = { id: "me"; height: number | null; sex: "female" | "male" | null; goalWeight: number | null; /** AAAA-MM-DD */ birth: string | null; updatedAt: number };
/** load: kilograms. kcal: what this exercise burned. null: not said. */
export type Exercise = { name: string; sets: number | null; reps: number | null; load: number | null; minutes: number | null; kcal: number | null };
/** kcal: the total for the whole workout, when it is known; it wins over the sum of its exercises. */
export type Workout = { id: string; at: number; name: string; exercises: Exercise[]; kcal: number | null; note: string; updatedAt: number };
/** What you burned walking in a day. The id is the date (AAAA-MM-DD), so there is one per day. */
export type Walk = { id: string; at: number; kcal: number; minutes: number | null; steps: number | null; updatedAt: number };
/** Something you ate, or the total of the day. kcal: null when it is not known. protein: grams. */
export type Meal = { id: string; at: number; name: string; kcal: number | null; protein: number | null; updatedAt: number };
export type KnowledgeArea = "dev" | "mobile" | "seo" | "system" | "other";
/** known: you already master it, so Pulso stops suggesting it. */
export type TopicStatus = "queue" | "learning" | "applied" | "known";
/** Something to learn, why it helps you and how to practice it. findings: what the research found. learned: in your own words. */
export type StudyTopic = {
  id: string; at: number; title: string; area: KnowledgeArea; client: string | null; status: TopicStatus; what: string; why: string; concepts: string[];
  practice: { title: string; minutes: number; steps: string[] } | null; minutes: number; check: string; sources: { title: string; url: string }[];
  findings: string; learned: string; source: "pulso" | "ia" | "claude" | "propio"; updatedAt: number;
};
/** arm: the kind of suggestion, e.g. «beyond:review». taskId: the task it created. */
export type Offer = { arm: string; title: string; state: "shown" | "added" | "dismissed"; taskId: string | null };
/** What Pulso suggested in a day and what you did with it. The id is the date (AAAA-MM-DD). */
export type DayOutcome = { id: string; at: number; offers: Offer[]; updatedAt: number };
export type AnalysisRelation = { from: string; to: string; sign: 1 | -1; delayed: boolean; why: string };
/** A systemic analysis written by Claude through the MCP server. */
export type SavedAnalysis = {
  id: string; at: number; title: string; question: string; summary: string;
  variables: { name: string; state: string }[]; relations: AnalysisRelation[];
  levers: { title: string; why: string; check: string }[]; risks: string[]; assumptions: string[]; updatedAt: number;
};

type Records = { strategies: Strategy; progress: Progress; measures: Measure; profile: BodyProfile; analyses: SavedAnalysis; workouts: Workout; walks: Walk; meals: Meal; topics: StudyTopic; outcomes: DayOutcome };
export type PlanKind = keyof Records;
export type Plans = { [K in PlanKind]: (Records[K] | Tombstone)[] };

export const plansLimits = shared.plansLimits;
export const measureRanges = shared.measureRanges as unknown as Record<MeasureKey, [number, number]>;
export const energyRanges = shared.energyRanges as unknown as Record<"sets" | "reps" | "load" | "minutes" | "kcal" | "steps" | "protein", [number, number]>;
export const plansFrom = shared.plansFrom as (value: unknown) => Plans | null;
export const mergePlans = shared.mergePlans as (current: Plans | null | undefined, incoming: Plans | null | undefined) => Plans | null;

const only = (kind: PlanKind, record: Records[PlanKind] | Tombstone) =>
  ({ strategies: [], progress: [], measures: [], profile: [], analyses: [], workouts: [], walks: [], meals: [], topics: [], outcomes: [], [kind]: [record] }) as Plans;

/** The records that were not deleted, oldest first. */
export function livePlans<K extends PlanKind>(plans: Plans | null | undefined, kind: K): Records[K][] {
  return (plans?.[kind] ?? []).filter((item) => !("deleted" in item)) as Records[K][];
}
export const putPlan = <K extends PlanKind>(plans: Plans | null | undefined, kind: K, record: Records[K]) => mergePlans(plans, plansFrom(only(kind, record))) ?? undefined;
export function removePlan(plans: Plans | null | undefined, kind: PlanKind, id: string, now: number): Plans | undefined {
  const record = plans?.[kind]?.find((item) => item.id === id);
  if (!record) return plans ?? undefined;
  return mergePlans(plans, only(kind, { id, ...("at" in record ? { at: record.at } : {}), updatedAt: Math.max(now, record.updatedAt + 1), deleted: true })) ?? undefined;
}

export const emptyMeasure: Record<MeasureKey, null> = { weight: null, fat: null, waist: null, hip: null, neck: null, chest: null, arm: null, thigh: null, pulse: null };
export const newMeasure = (values: Partial<Record<MeasureKey, number | null>>, at: number, note = ""): Measure =>
  ({ id: newRecordId(), at, note, ...emptyMeasure, ...values, updatedAt: Date.now() });
