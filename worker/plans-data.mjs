import { recordStore, recordText, recordTime } from "./record-store.mjs";

// Your strategies and their progress, your body measurements and the systemic analyses saved from Claude.
// The app and the sync API share this file.

export const plansLimits = {
  strategies: 30, progress: 2000, measures: 1500, profile: 1, analyses: 60,
  name: 100, metric: 40, choice: 80, choices: 5, note: 500, title: 120, question: 300, summary: 3000,
  variables: 14, relations: 40, levers: 8, points: 8, detail: 600,
};
/** Measurements, with the range a person can have. Centimetres, kilograms, percent and beats per minute. */
export const measureRanges = {
  weight: [20, 400], fat: [2, 75], waist: [35, 250], hip: [40, 250], neck: [18, 80], chest: [40, 250], arm: [10, 90], thigh: [20, 130], pulse: [25, 220],
};

const planNumber = (value, min, max) => typeof value === "number" && Number.isFinite(value) && value >= min && value <= max ? value : null;
const planList = (value, limit, parse) => Array.isArray(value) ? value.slice(0, limit).map(parse).filter((item) => item !== null) : [];
const planBig = 1e15;

function planGrid(value, rows, columns) {
  if (!Array.isArray(value) || value.length !== rows) return null;
  const grid = value.map((row) => Array.isArray(row) && row.length === columns ? row.map((cell) => planNumber(cell, -planBig, planBig)) : [null]);
  return grid.flat().includes(null) ? null : grid;
}

const planParsers = {
  strategies(item) {
    const name = recordText(item.name, plansLimits.name);
    const [start, target] = [planNumber(item.start, -planBig, planBig), planNumber(item.target, -planBig, planBig)];
    if (!name || start === null || target === null || start === target || !recordTime(item.startedAt) || !recordTime(item.deadline) || item.deadline <= item.startedAt) return null;
    const named = (choice) => { const text = recordText(choice?.name, plansLimits.choice); return text ? { name: text } : null; };
    const options = planList(item.options, plansLimits.choices, named);
    const scenarios = planList(item.scenarios, plansLimits.choices, (choice) => {
      const base = named(choice);
      return base && { ...base, weight: planNumber(choice.weight, 0, 100) ?? 1 };
    });
    // The grids point at options and scenarios by position, so a dropped name makes the whole strategy invalid.
    const effects = planGrid(item.effects, options.length, scenarios.length);
    if (!options.length || !scenarios.length || !effects) return null;
    return {
      name, metric: recordText(item.metric, plansLimits.metric), start, target, startedAt: item.startedAt, deadline: item.deadline, options, scenarios, effects,
      rival: planGrid(item.rival, options.length, scenarios.length),
      persistence: planNumber(item.persistence, 0, 0.99) ?? 0.6, volatility: planNumber(item.volatility, 0, planBig),
      shockRate: planNumber(item.shockRate, 0, 24) ?? 0, shockSize: planNumber(item.shockSize, 0, planBig) ?? 0,
      reaction: planNumber(item.reaction, 0, 3.5), note: recordText(item.note, plansLimits.note),
    };
  },
  progress(item) {
    const value = planNumber(item.value, -planBig, planBig);
    return value !== null && typeof item.strategyId === "string" && item.strategyId.length <= 64 && recordTime(item.at) ? { strategyId: item.strategyId, at: item.at, value } : null;
  },
  measures(item) {
    if (!recordTime(item.at)) return null;
    const values = Object.fromEntries(Object.entries(measureRanges).map(([key, [min, max]]) => {
      const value = planNumber(item[key], min, max);
      return [key, value === null ? null : Math.round(value * 10) / 10];
    }));
    return Object.values(values).some((value) => value !== null) ? { at: item.at, ...values, note: recordText(item.note, plansLimits.note) } : null;
  },
  profile(item) {
    return item.id === "me" ? { height: planNumber(item.height, 90, 250), sex: ["female", "male"].includes(item.sex) ? item.sex : null, goalWeight: planNumber(item.goalWeight, 20, 400) } : null;
  },
  analyses(item) {
    const title = recordText(item.title, plansLimits.title);
    if (!title || !recordTime(item.at)) return null;
    const text = (value) => recordText(value, plansLimits.detail) || null;
    const seen = new Set();
    const variables = planList(item.variables, plansLimits.variables, (value) => {
      const name = recordText(value?.name, 60);
      const key = name.toLocaleLowerCase("es");
      if (!name || seen.has(key)) return null;
      seen.add(key);
      return { name, state: recordText(value.state, 120) };
    });
    const names = new Set(variables.map(({ name }) => name));
    return {
      at: item.at, title, question: recordText(item.question, plansLimits.question), summary: recordText(item.summary, plansLimits.summary), variables,
      relations: planList(item.relations, plansLimits.relations, (value) => value && names.has(value.from) && names.has(value.to) && value.from !== value.to
        ? { from: value.from, to: value.to, sign: value.sign === -1 ? -1 : 1, delayed: value.delayed === true, why: recordText(value.why, 240) } : null),
      levers: planList(item.levers, plansLimits.levers, (value) => {
        const name = recordText(value?.title, 100);
        return name ? { title: name, why: recordText(value.why, plansLimits.detail), check: recordText(value.check, 300) } : null;
      }),
      risks: planList(item.risks, plansLimits.points, text), assumptions: planList(item.assumptions, plansLimits.points, text),
    };
  },
};
const planStore = recordStore(planParsers, plansLimits);
export const plansFrom = planStore.from;
export const mergePlans = planStore.merge;
