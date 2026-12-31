import type { Emotion } from "./emotions";
import * as shared from "../worker/wellbeing-data.mjs";

export type CheckinSource = "manual" | "camera" | "chat";
export type Levels = { mood: number; energy: number; stress: number };
/** Levels go from 1 to 5. null: not said. */
export type Checkin = {
  id: string; at: number; source: CheckinSource;
  /** false: an estimate from the camera that you have not confirmed. */
  confirmed: boolean;
  mood: number | null; energy: number | null; stress: number | null;
  /** How your body feels: 1 very bad, 5 very good. */
  body: number | null;
  /** Hours slept the night before. */
  sleep: number | null;
  note: string;
  /** What the camera estimated before calibration, kept to learn from your corrections. */
  raw?: Levels;
  /** What the emotion model saw in the camera reading. */
  emotion?: Emotion;
  updatedAt: number;
};
export type MemoryArea = "cuerpo" | "mente" | "trabajo" | "relaciones" | "metas" | "gustos";
export const memoryAreaLabels: Record<MemoryArea, string> = {
  cuerpo: "Cuerpo", mente: "Mente", trabajo: "Trabajo", relaciones: "Relaciones", metas: "Metas", gustos: "Gustos",
};
/** Something about you that Pulso learned from the chat. */
export type Memory = { id: string; area: MemoryArea; text: string; updatedAt: number };
export type Prize = { id: string; name: string; cost: number; updatedAt: number };
export type Redemption = { id: string; name: string; cost: number; at: number; updatedAt: number };
export type Tombstone = { id: string; at?: number; updatedAt: number; deleted: true };

type Records = { checkins: Checkin; memories: Memory; prizes: Prize; redemptions: Redemption };
export type WellbeingKind = keyof Records;
export type Wellbeing = { [K in WellbeingKind]: (Records[K] | Tombstone)[] };

export const wellbeingLimits = shared.wellbeingLimits;
export const wellbeingFrom = shared.wellbeingFrom as (value: unknown) => Wellbeing | null;
export const mergeWellbeing = shared.mergeWellbeing as (current: Wellbeing | null | undefined, incoming: Wellbeing | null | undefined) => Wellbeing | null;

export const newRecordId = () => globalThis.crypto?.randomUUID?.() ?? Date.now() + "-" + Math.random().toString(36).slice(2);

/** The records that were not deleted, oldest first. */
export function live<K extends WellbeingKind>(data: Wellbeing | null | undefined, kind: K): Records[K][] {
  return (data?.[kind] ?? []).filter((item) => !("deleted" in item)) as Records[K][];
}

export function putRecord<K extends WellbeingKind>(data: Wellbeing | null | undefined, kind: K, record: Records[K]): Wellbeing | undefined {
  return mergeWellbeing(data, { checkins: [], memories: [], prizes: [], redemptions: [], [kind]: [record] }) ?? undefined;
}

export function removeRecord(data: Wellbeing | null | undefined, kind: WellbeingKind, id: string, now: number): Wellbeing | undefined {
  const record = data?.[kind].find((item) => item.id === id);
  if (!record) return data ?? undefined;
  const tombstone: Tombstone = { id, ...("at" in record ? { at: record.at } : {}), updatedAt: Math.max(now, record.updatedAt + 1), deleted: true };
  return mergeWellbeing(data, { checkins: [], memories: [], prizes: [], redemptions: [], [kind]: [tombstone] }) ?? undefined;
}

export type CheckinFields = Partial<Pick<Checkin, "mood" | "energy" | "stress" | "body" | "sleep" | "note" | "raw" | "emotion" | "at">>;
export function newCheckin(source: CheckinSource, fields: CheckinFields, now: number): Checkin {
  return {
    id: newRecordId(), at: now, source, confirmed: source !== "camera",
    mood: null, energy: null, stress: null, body: null, sleep: null, note: "", ...fields, updatedAt: now,
  };
}
