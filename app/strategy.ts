import { type LoadDynamics, loadEfficiency, MAX_REACTION, nextLoad, regimeLabels, regimeOf } from "./chaos";
import { DAY } from "./day";
import type { Progress, Strategy } from "./plans";
import { dayKey } from "./tasks";

// A strategy seen four ways. Game theory compares your options against what can happen; a stochastic process moves the metric month
// by month (scenarios that last, random change and setbacks); Monte Carlo repeats that process thousands of times; and the load of
// the chaos model says how much of your effort arrives when you overreact to deviations.

const MONTH = 30.44 * DAY;
export const MAX_MONTHS = 60;
export const MEDIUM_MONTHS = 12;
export const PATHS = 2000;
/** Differences below this many points are within the noise of the simulation and the inputs. */
export const TIE = 0.03;
const WEEKS_PER_MONTH = 4;

export const horizonOf = ({ startedAt, deadline }: Pick<Strategy, "startedAt" | "deadline">) => (deadline - startedAt) / MONTH <= MEDIUM_MONTHS + 0.5 ? "medium" : "long";
export const horizonLabels = { medium: "Mediano plazo", long: "Largo plazo" } as const;

// ---------- Game theory ----------

export type Game = {
  /** Gain towards the target per month: positive always helps. */
  gains: number[][];
  expected: number[]; worst: number[]; regret: number[];
  bestExpected: number; safest: number; leastRegret: number;
  /** For each option, one that is at least as good in every scenario. */
  dominatedBy: (number | null)[];
  /** Cells [option, scenario] where nobody gains by moving alone. Only with the gains of the other player. */
  equilibria: [number, number][];
  /** How to split your effort so the worst case hurts least, and what it guarantees per month. */
  mix: number[]; guaranteed: number;
};

const best = (values: number[], better: (a: number, b: number) => boolean) => values.reduce((top, value, index) => better(value, values[top]) ? index : top, 0);

/** Solves the zero-sum game by fictitious play: each side keeps answering the average of the other. */
function mixedStrategy(gains: number[][]) {
  const [rows, columns] = [gains.length, gains[0].length];
  const plays = Array<number>(rows).fill(0);
  const rowTotals = Array<number>(rows).fill(0);
  const columnTotals = Array<number>(columns).fill(0);
  const rounds = 6000;
  for (let round = 0; round < rounds; round++) {
    const row = best(rowTotals, (a, b) => a > b);
    plays[row]++;
    for (let column = 0; column < columns; column++) columnTotals[column] += gains[row][column];
    const column = best(columnTotals, (a, b) => a < b);
    for (let index = 0; index < rows; index++) rowTotals[index] += gains[index][column];
  }
  const mix = plays.map((value) => value / rounds);
  return { mix, guaranteed: Math.min(...gains[0].map((_, column) => mix.reduce((sum, share, row) => sum + share * gains[row][column], 0))) };
}

export const weightsOf = ({ scenarios }: Pick<Strategy, "scenarios">) => {
  const total = scenarios.reduce((sum, { weight }) => sum + weight, 0);
  return scenarios.map(({ weight }) => total > 0 ? weight / total : 1 / scenarios.length);
};

export function playGame(strategy: Strategy): Game {
  const direction = Math.sign(strategy.target - strategy.start);
  const gains = strategy.effects.map((row) => row.map((value) => value * direction));
  const weights = weightsOf(strategy);
  const expected = gains.map((row) => row.reduce((sum, value, column) => sum + value * weights[column], 0));
  const worst = gains.map((row) => Math.min(...row));
  const top = weights.map((_, column) => Math.max(...gains.map((row) => row[column])));
  const regret = gains.map((row) => Math.max(...row.map((value, column) => top[column] - value)));
  const dominatedBy = gains.map((row, index) => {
    const found = gains.findIndex((other, position) => position !== index && other.every((value, column) => value >= row[column]) && other.some((value, column) => value > row[column]));
    return found < 0 ? null : found;
  });
  const equilibria: [number, number][] = strategy.rival ? gains.flatMap((row, option) => row.flatMap((value, scenario): [number, number][] =>
    value >= top[scenario] && strategy.rival![option][scenario] >= Math.max(...strategy.rival![option]) ? [[option, scenario]] : [])) : [];
  return {
    gains, expected, worst, regret, dominatedBy, equilibria,
    bestExpected: best(expected, (a, b) => a > b), safest: best(worst, (a, b) => a > b), leastRegret: best(regret, (a, b) => a < b), ...mixedStrategy(gains),
  };
}

// ---------- Random numbers ----------

/** Mulberry32: the same seed gives the same futures, so the results only change when your data does. */
function randomFrom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}
const seedOf = (text: string) => [...text].reduce((hash, letter) => Math.imul(hash ^ letter.charCodeAt(0), 16777619), 2166136261) >>> 0;

// ---------- What your progress says ----------

export type Measured = { value: number; at: number; count: number; perMonth: number | null; volatility: number | null };
/** Where you are now, how fast you move and how much that speed varies. */
export function measure(strategy: Strategy, progress: Progress[]): Measured {
  const points = [{ at: strategy.startedAt, value: strategy.start }, ...progress.filter(({ strategyId, at }) => strategyId === strategy.id && at >= strategy.startedAt).sort((a, b) => a.at - b.at)];
  const last = points.at(-1)!;
  const steps = points.slice(1).map(({ at, value }, index) => ({ months: (at - points[index].at) / MONTH, change: value - points[index].value })).filter(({ months }) => months >= 0.1);
  const months = steps.reduce((sum, step) => sum + step.months, 0);
  const perMonth = months >= 0.5 ? steps.reduce((sum, { change }) => sum + change, 0) / months : null;
  const volatility = perMonth !== null && steps.length >= 4
    ? Math.sqrt(steps.reduce((sum, step) => sum + (step.change - perMonth * step.months) ** 2 / step.months, 0) / (steps.length - 1)) : null;
  return { value: last.value, at: last.at, count: points.length - 1, perMonth, volatility };
}

// ---------- Monte Carlo ----------

export type Band = { low: number; middle: number; high: number };
export type Outcome = {
  /** Share of futures at or past the target on the deadline. */
  success: number;
  /** Share of futures that end further from the target than today. */
  setback: number;
  /** By month, from now to the deadline: 10 %, 50 % and 90 % of the futures. */
  bands: Band[];
  /** Success if one scenario lasted the whole time. */
  byScenario: number[];
};
export type Forecast = {
  months: number; volatility: number; volatilitySource: "progress" | "yours" | "assumed";
  reaction: number; reactionSource: "weeks" | "yours" | "assumed"; efficiency: number;
  outcomes: Outcome[];
};

const quantile = (sorted: Float64Array, share: number) => sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))];

export function forecast(strategy: Strategy, progress: Progress[], load: LoadDynamics | null, now: number, paths = PATHS): Forecast | null {
  if (strategy.deadline <= now) return null;
  const months = Math.min(MAX_MONTHS, Math.max(1, Math.round((strategy.deadline - now) / MONTH)));
  const current = measure(strategy, progress);
  const direction = Math.sign(strategy.target - strategy.start);
  const total = Math.max(1, (strategy.deadline - strategy.startedAt) / MONTH);
  const volatility = strategy.volatility ?? current.volatility ?? 0.25 * Math.abs(strategy.target - strategy.start) / Math.sqrt(total);
  const reaction = Math.min(MAX_REACTION, strategy.reaction ?? load?.reaction ?? 1);
  const weights = weightsOf(strategy);
  const shock = 1 - Math.exp(-strategy.shockRate / 12);
  const seed = seedOf(strategy.id);
  const pick = (random: number) => { let sum = 0; const found = weights.findIndex((weight) => random < (sum += weight)); return found < 0 ? weights.length - 1 : found; };

  // Your load each month in each future. It starts within 10 % of your usual one, so a chaotic reaction spreads the futures apart.
  const efficiency = new Float64Array(paths * months);
  const random = randomFrom(seed ^ 0x9e3779b9);
  for (let path = 0; path < paths; path++) {
    let x = 0.9 + 0.2 * random();
    for (let month = 0; month < months; month++) {
      let sum = 0;
      for (let week = 0; week < WEEKS_PER_MONTH; week++) { sum += loadEfficiency(x); x = nextLoad(x, reaction); }
      efficiency[path * months + month] = sum / WEEKS_PER_MONTH;
    }
  }

  function run(option: number, fixed: number | null, count: number) {
    // Every option meets the same luck, so the differences between them come from the options.
    const next = randomFrom(seed);
    const values = Array.from({ length: months + 1 }, () => new Float64Array(count));
    for (let path = 0; path < count; path++) {
      let value = current.value;
      let scenario = pick(next());
      values[0][path] = value;
      for (let month = 1; month <= months; month++) {
        const [stay, other, u, angle, hit] = [next(), next(), next(), next(), next()];
        if (month > 1 && stay >= strategy.persistence) scenario = pick(other);
        const effect = strategy.effects[option][fixed ?? scenario];
        // Overload spoils what your effort gains; it does not soften what you lose.
        value += effect * direction > 0 ? effect * efficiency[path * months + month - 1] : effect;
        value += volatility * Math.sqrt(-2 * Math.log(1 - u)) * Math.cos(2 * Math.PI * angle);
        if (hit < shock) value -= direction * strategy.shockSize;
        values[month][path] = value;
      }
    }
    return values;
  }
  const share = (values: Float64Array, test: (value: number) => boolean) => values.reduce((sum, value) => sum + Number(test(value)), 0) / values.length;
  const reached = (value: number) => (value - strategy.target) * direction >= 0;

  return {
    months, volatility, volatilitySource: strategy.volatility !== null ? "yours" : current.volatility !== null ? "progress" : "assumed",
    reaction, reactionSource: strategy.reaction !== null ? "yours" : load?.reaction != null ? "weeks" : "assumed",
    efficiency: efficiency.reduce((sum, value) => sum + value, 0) / efficiency.length,
    outcomes: strategy.options.map((_, option) => {
      const values = run(option, null, paths);
      return {
        success: share(values[months], reached), setback: share(values[months], (value) => (value - current.value) * direction < 0),
        bands: values.map((list) => { const sorted = list.slice().sort(); return { low: quantile(sorted, 0.1), middle: quantile(sorted, 0.5), high: quantile(sorted, 0.9) }; }),
        byScenario: strategy.scenarios.map((__, scenario) => share(run(option, scenario, Math.min(paths, 600))[months], reached)),
      };
    }),
  };
}

// ---------- Reading ----------

export type Milestone = { month: number; at: number; expected: number; minimum: number };
export type StrategyReading = {
  game: Game; forecast: Forecast | null; measured: Measured;
  /** The option to follow, and why. null when the deadline has passed. */
  choice: { option: number; reasons: string[] } | null;
  /** The scenario that hurts that option most. */
  threat: { scenario: number; success: number } | null;
  milestones: Milestone[];
  warnings: string[];
};

export const percent = (value: number) => Math.round(value * 100) + " %";
export const chance = (value: number) => value > 0.99 ? "más de 99 %" : value < 0.01 ? "menos de 1 %" : percent(value);

export function readStrategy(strategy: Strategy, progress: Progress[], load: LoadDynamics | null, now: number): StrategyReading {
  const game = playGame(strategy);
  const measured = measure(strategy, progress);
  const result = forecast(strategy, progress, load, now);
  const reading: StrategyReading = { game, forecast: result, measured, choice: null, threat: null, milestones: [], warnings: [] };
  if (!result) return reading;
  const { outcomes } = result;
  const top = Math.max(...outcomes.map(({ success }) => success));
  // Among options that the simulation cannot tell apart, the one you would regret least.
  const close = outcomes.flatMap(({ success }, index) => top - success <= TIE ? [index] : []);
  const option = close.reduce((chosen, index) => game.regret[index] < game.regret[chosen] ? index : chosen);
  const reasons: string[] = [];
  if (strategy.options.length > 1) {
    reasons.push(close.length > 1 ? "Empata en probabilidad con " + close.filter((index) => index !== option).map((index) => "«" + strategy.options[index].name + "»").join(" y ") + " y es la que menos lamentarías." : "Es la que más futuros simulados llevan a la meta.");
    if (game.safest === option) reasons.push("También es la que mejor aguanta el peor escenario.");
    else reasons.push("Si no puedes permitirte un mal resultado, «" + strategy.options[game.safest].name + "» pierde menos en el peor escenario.");
    if (game.leastRegret === option && close.length === 1) reasons.push("Pase lo que pase, es la decisión que menos lamentarías.");
  }
  reading.choice = { option, reasons };
  const outcome = outcomes[option];
  if (strategy.scenarios.length > 1) {
    const scenario = best(outcome.byScenario, (a, b) => a < b);
    reading.threat = { scenario, success: outcome.byScenario[scenario] };
  }
  const up = strategy.target > strategy.start;
  const marks = [...new Set([1, 3, 6, 12, 24, 36, 48].filter((month) => month < result.months).concat(result.months))];
  reading.milestones = marks.map((month) => ({ month, at: month === result.months ? strategy.deadline : now + month * MONTH, expected: outcome.bands[month].middle, minimum: up ? outcome.bands[month].low : outcome.bands[month].high }));

  if (top < 0.2) reading.warnings.push("Ninguna opción llega casi nunca. Cambia la meta, la fecha o busca una opción distinta: esforzarte más en estas no basta.");
  if (measured.perMonth !== null && measured.count >= 2) {
    const planned = game.expected[option] * (up ? 1 : -1);
    if ((planned - measured.perMonth) * (up ? 1 : -1) > Math.abs(planned) * 0.3) reading.warnings.push("Tu avance real por mes es menor que el que supone esta opción. Ajusta los efectos: la simulación puede ser optimista.");
  }
  const regime = regimeOf(result.reaction);
  if ((regime === "cycles" || regime === "chaos") && result.efficiency < 0.97) reading.warnings.push("Con tu forma de reaccionar, la carga " + (regime === "chaos" ? "se vuelve impredecible" : "sube y baja sin parar") + " y solo llega el " + percent(result.efficiency) + " de tu esfuerzo. Corrige menos y más despacio.");
  strategy.options.forEach(({ name }, index) => { const other = game.dominatedBy[index]; if (other !== null) reading.warnings.push("«" + name + "» sobra: «" + strategy.options[other].name + "» es igual o mejor en todos los escenarios."); });
  return reading;
}

const tidy = (value: number) => Number(value.toPrecision(4));
/** For Claude through the MCP server. */
export function strategyPayload(strategy: Strategy, progress: Progress[], load: LoadDynamics | null, now: number) {
  const { game, forecast: result, measured, choice, threat, milestones, warnings } = readStrategy(strategy, progress, load, now);
  const names = strategy.options.map(({ name }) => name);
  const by = (values: number[]) => Object.fromEntries(values.map((value, index) => [names[index], tidy(value)]));
  return {
    id: strategy.id, nombre: strategy.name, plazo: horizonLabels[horizonOf(strategy)], metrica: strategy.metric, inicio: strategy.start, meta: strategy.target,
    fechaLimite: dayKey(strategy.deadline), nota: strategy.note, escenarios: strategy.scenarios.map(({ name }, index) => ({ nombre: name, probabilidad: percent(weightsOf(strategy)[index]) })),
    avance: { actual: measured.value, registros: measured.count, cambioPorMes: measured.perMonth === null ? null : tidy(measured.perMonth) },
    opciones: names.map((name, index) => ({
      nombre: name, efectoPorMes: Object.fromEntries(strategy.scenarios.map((scenario, column) => [scenario.name, strategy.effects[index][column]])),
      ...(result ? { probabilidadDeLlegar: percent(result.outcomes[index].success), probabilidadDeRetroceder: percent(result.outcomes[index].setback),
        alFinal: { pesimista10: tidy(result.outcomes[index].bands.at(-1)!.low), mediana: tidy(result.outcomes[index].bands.at(-1)!.middle), alto90: tidy(result.outcomes[index].bands.at(-1)!.high) } } : {}),
    })),
    teoriaDeJuegos: {
      gananciaEsperadaPorMes: by(game.expected), peorCasoPorMes: by(game.worst), arrepentimientoMaximo: by(game.regret), masSegura: names[game.safest], menosArrepentimiento: names[game.leastRegret],
      equilibriosDeNash: game.equilibria.map(([option, scenario]) => names[option] + " / " + strategy.scenarios[scenario].name), mezclaMasSegura: Object.fromEntries(game.mix.map((value, index) => [names[index], percent(value)])),
    },
    procesoEstocastico: result && { mesesRestantes: result.months, variacionMensual: tidy(result.volatility), origenDeLaVariacion: { progress: "avance registrado", yours: "la indicó el usuario", assumed: "supuesta" }[result.volatilitySource],
      persistenciaDelEscenario: strategy.persistence, golpesPorAno: strategy.shockRate, costoDeCadaGolpe: strategy.shockSize, simulaciones: PATHS },
    caos: result && { reaccion: tidy(result.reaction), regimen: regimeLabels[regimeOf(result.reaction)], esfuerzoQueLlega: percent(result.efficiency) },
    recomendacion: choice && { opcion: names[choice.option], motivos: choice.reasons },
    mayorAmenaza: threat && { escenario: strategy.scenarios[threat.scenario].name, probabilidadDeLlegarSiDura: percent(threat.success) },
    hitos: milestones.map(({ at, expected, minimum }) => ({ fecha: dayKey(at), esperado: tidy(expected), alarma: tidy(minimum) })), avisos: warnings,
  };
}
