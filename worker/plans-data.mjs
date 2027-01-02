import { recordStore, recordText, recordTime } from "./record-store.mjs";

// Your strategies and their progress, your body measurements, workouts, walks and meals, what you study, how you answer the suggestions, and the systemic analyses saved from Claude.
// The app and the sync API share this file.

export const plansLimits = {
  strategies: 30, progress: 2000, measures: 1500, profile: 1, analyses: 60, workouts: 600, walks: 800, meals: 2500, topics: 150, outcomes: 120, offers: 20,
  name: 100, metric: 40, choice: 80, choices: 5, note: 500, title: 120, question: 300, summary: 3000,
  variables: 14, relations: 40, levers: 8, points: 8, detail: 600, exercises: 20, exercise: 60, meal: 120, topic: 88, practice: 90, concepts: 10, concept: 140, steps: 8, step: 200, sources: 8, sourceTitle: 140, url: 400, findings: 3000, learned: 2000,
};
/** Measurements, with the range a person can have. Centimetres, kilograms, percent and beats per minute. */
export const measureRanges = {
  weight: [20, 400], fat: [2, 75], waist: [35, 250], hip: [40, 250], neck: [18, 80], chest: [40, 250], arm: [10, 90], thigh: [20, 130], pulse: [25, 220],
};

/** What can be written down about exercise and food. Kilocalories, kilograms, minutes, grams. */
export const energyRanges = {
  sets: [1, 50], reps: [1, 1000], load: [0, 600], minutes: [1, 1440], kcal: [0, 10000], steps: [0, 150000], protein: [0, 1000],
};

const planNumber = (value, min, max) => typeof value === "number" && Number.isFinite(value) && value >= min && value <= max ? value : null;
const planList = (value, limit, parse) => Array.isArray(value) ? value.slice(0, limit).map(parse).filter((item) => item !== null) : [];
const planBig = 1e15;

function planGrid(value, rows, columns) {
  if (!Array.isArray(value) || value.length !== rows) return null;
  const grid = value.map((row) => Array.isArray(row) && row.length === columns ? row.map((cell) => planNumber(cell, -planBig, planBig)) : [null]);
  return grid.flat().includes(null) ? null : grid;
}

/** A number within its range, rounded to the given decimals. */
function energyNumber(value, key, decimals = 0) {
  const number = planNumber(value, ...energyRanges[key]);
  return number === null ? null : Math.round(number * 10 ** decimals) / 10 ** decimals;
}

const topicAreas = ["dev", "mobile", "seo", "system", "other"];
const topicStatuses = ["queue", "learning", "applied", "known"];
const topicSources = ["pulso", "ia", "claude", "propio"];
/** Only https links: they are shown as links in the app. */
function sourceFrom(value) {
  const url = recordText(value?.url, plansLimits.url + 1);
  if (!/^https:\/\/[^\s<>"]+$/.test(url) || url.length > plansLimits.url) return null;
  return { title: recordText(value.title, plansLimits.sourceTitle) || url, url };
}

/** A real calendar date (AAAA-MM-DD) from 1900 on, or null. */
function birthFrom(value) {
  if (typeof value !== "string" || !/^(19|20)\d{2}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + "T00:00:00Z");
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value) && date.getTime() < Date.now() ? value : null;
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
    return item.id === "me" ? { height: planNumber(item.height, 90, 250), sex: ["female", "male"].includes(item.sex) ? item.sex : null, goalWeight: planNumber(item.goalWeight, 20, 400), birth: birthFrom(item.birth) } : null;
  },
  workouts(item) {
    if (!recordTime(item.at)) return null;
    const exercises = planList(item.exercises, plansLimits.exercises, (value) => {
      const name = recordText(value?.name, plansLimits.exercise);
      return name ? {
        name, sets: energyNumber(value.sets, "sets"), reps: energyNumber(value.reps, "reps"), load: energyNumber(value.load, "load", 2),
        minutes: energyNumber(value.minutes, "minutes"), kcal: energyNumber(value.kcal, "kcal"),
      } : null;
    });
    return exercises.length ? { at: item.at, name: recordText(item.name, plansLimits.name), exercises, kcal: energyNumber(item.kcal, "kcal"), note: recordText(item.note, plansLimits.note) } : null;
  },
  // One per day: its id is the date, so writing it again corrects it.
  walks(item) {
    const kcal = energyNumber(item.kcal, "kcal");
    return kcal !== null && recordTime(item.at) && /^\d{4}-\d{2}-\d{2}$/.test(item.id)
      ? { at: item.at, kcal, minutes: energyNumber(item.minutes, "minutes"), steps: energyNumber(item.steps, "steps") } : null;
  },
  meals(item) {
    const [name, kcal] = [recordText(item.name, plansLimits.meal), energyNumber(item.kcal, "kcal")];
    return (name || kcal !== null) && recordTime(item.at) ? { at: item.at, name, kcal, protein: energyNumber(item.protein, "protein") } : null;
  },
  topics(item) {
    const title = recordText(item.title, plansLimits.topic);
    if (!title || !recordTime(item.at)) return null;
    const some = (limit) => (value) => recordText(value, limit) || null;
    const practice = recordText(item.practice?.title, plansLimits.practice);
    return {
      at: item.at, title, area: topicAreas.includes(item.area) ? item.area : "other", client: recordText(item.client, 60) || null, status: topicStatuses.includes(item.status) ? item.status : "queue",
      what: recordText(item.what, plansLimits.detail), why: recordText(item.why, 1000), concepts: planList(item.concepts, plansLimits.concepts, some(plansLimits.concept)),
      practice: practice ? { title: practice, minutes: energyNumber(item.practice.minutes, "minutes") ?? 30, steps: planList(item.practice.steps, plansLimits.steps, some(plansLimits.step)) } : null,
      minutes: energyNumber(item.minutes, "minutes") ?? 30, check: recordText(item.check, 300), sources: planList(item.sources, plansLimits.sources, sourceFrom),
      findings: recordText(item.findings, plansLimits.findings), learned: recordText(item.learned, plansLimits.learned), source: topicSources.includes(item.source) ? item.source : "propio",
    };
  },
  // One per day: its id is the date. What Pulso suggested that day and what you did with it.
  outcomes(item) {
    if (!recordTime(item.at) || !/^\d{4}-\d{2}-\d{2}$/.test(item.id)) return null;
    const offers = planList(item.offers, plansLimits.offers, (offer) => {
      const title = recordText(offer?.title, 200);
      return title && typeof offer.arm === "string" && /^[^\s].{0,159}$/.test(offer.arm) && ["shown", "added", "dismissed"].includes(offer.state)
        ? { arm: offer.arm, title, state: offer.state, taskId: typeof offer.taskId === "string" && offer.taskId.length <= 64 ? offer.taskId : null } : null;
    });
    return offers.length ? { at: item.at, offers } : null;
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
