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
export type BodyProfile = { id: "me"; height: number | null; sex: "female" | "male" | null; goalWeight: number | null; updatedAt: number };
export type AnalysisRelation = { from: string; to: string; sign: 1 | -1; delayed: boolean; why: string };
/** A systemic analysis written by Claude through the MCP server. */
export type SavedAnalysis = {
  id: string; at: number; title: string; question: string; summary: string;
  variables: { name: string; state: string }[]; relations: AnalysisRelation[];
  levers: { title: string; why: string; check: string }[]; risks: string[]; assumptions: string[]; updatedAt: number;
};

type Records = { strategies: Strategy; progress: Progress; measures: Measure; profile: BodyProfile; analyses: SavedAnalysis };
export type PlanKind = keyof Records;
export type Plans = { [K in PlanKind]: (Records[K] | Tombstone)[] };

export const plansLimits = shared.plansLimits;
export const measureRanges = shared.measureRanges as unknown as Record<MeasureKey, [number, number]>;
export const plansFrom = shared.plansFrom as (value: unknown) => Plans | null;
export const mergePlans = shared.mergePlans as (current: Plans | null | undefined, incoming: Plans | null | undefined) => Plans | null;

const only = (kind: PlanKind, record: Records[PlanKind] | Tombstone) =>
  ({ strategies: [], progress: [], measures: [], profile: [], analyses: [], [kind]: [record] }) as Plans;

/** The records that were not deleted, oldest first. */
export function livePlans<K extends PlanKind>(plans: Plans | null | undefined, kind: K): Records[K][] {
  return (plans?.[kind] ?? []).filter((item) => !("deleted" in item)) as Records[K][];
}
export const putPlan = <K extends PlanKind>(plans: Plans | null | undefined, kind: K, record: Records[K]) => mergePlans(plans, plansFrom(only(kind, record))) ?? undefined;
export function removePlan(plans: Plans | null | undefined, kind: PlanKind, id: string, now: number): Plans | undefined {
  const record = plans?.[kind].find((item) => item.id === id);
  if (!record) return plans ?? undefined;
  return mergePlans(plans, only(kind, { id, ...("at" in record ? { at: record.at } : {}), updatedAt: Math.max(now, record.updatedAt + 1), deleted: true })) ?? undefined;
}

export const emptyMeasure: Record<MeasureKey, null> = { weight: null, fat: null, waist: null, hip: null, neck: null, chest: null, arm: null, thigh: null, pulse: null };
export const newMeasure = (values: Partial<Record<MeasureKey, number | null>>, at: number, note = ""): Measure =>
  ({ id: newRecordId(), at, note, ...emptyMeasure, ...values, updatedAt: Date.now() });
