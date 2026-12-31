import { strict as assert } from "node:assert";
import { test } from "node:test";
import { butterfly, loadDynamics, lyapunov, nextLoad, regimeOf } from "../app/chaos";
import { DAY } from "../app/day";
import type { Progress, Strategy } from "../app/plans";
import { forecast, horizonOf, measure, playGame, readStrategy } from "../app/strategy";
import { fromLocalTime, newTask, type Task } from "../app/tasks";

const now = fromLocalTime("2026-12-14", "15:00");
const month = 30.44 * DAY;
const strategy = (fields: Partial<Strategy> = {}): Strategy => ({
  id: "s1", name: "Ingresos", metric: "millones", start: 10, target: 22, startedAt: now, deadline: now + 12 * month, options: [{ name: "A" }, { name: "B" }], scenarios: [{ name: "Normal", weight: 50 }, { name: "Crisis", weight: 50 }],
  effects: [[3, -1], [1, 1]], rival: null, persistence: 0.6, volatility: 0, shockRate: 0, shockSize: 0, reaction: 1, note: "", updatedAt: now, ...fields,
});

test("game theory: expected value, worst case, regret, dominated options and mixed strategy", () => {
  const game = playGame(strategy({ effects: [[4, -2], [0, 2]] }));
  assert.deepEqual([game.expected, game.worst, game.regret], [[1, 1], [-2, 0], [4, 4]]);
  assert.equal(game.safest, 1);
  // The exact solution: 4p = -2p + 2(1 - p), so p = 1/4 and it guarantees 1.
  assert.ok(Math.abs(game.mix[0] - 0.25) < 0.02 && Math.abs(game.guaranteed - 1) < 0.1, JSON.stringify(game));
  assert.deepEqual(playGame(strategy({ effects: [[3, 2], [1, 2]] })).dominatedBy, [null, 0]);
  // Prisoner's dilemma: both defect.
  assert.deepEqual(playGame(strategy({ effects: [[3, 0], [5, 1]], rival: [[3, 5], [0, 1]] })).equilibria, [[1, 1]]);
  // A target below the start: lowering the metric is the gain.
  assert.deepEqual(playGame(strategy({ start: 50, target: 40, effects: [[-2, 1], [0, 0]] })).gains[0], [2, -1]);
});

test("Monte Carlo matches what can be solved by hand", () => {
  const sure = strategy({ options: [{ name: "A" }], scenarios: [{ name: "Normal", weight: 1 }], effects: [[1]], reaction: 1, volatility: 1 });
  // Drift of about 1 a month over 12 months towards exactly the expected value: close to half of the futures arrive.
  const half = forecast(sure, [], null, now)!;
  assert.equal(half.months, 12);
  assert.ok(half.outcomes[0].success > 0.42 && half.outcomes[0].success < 0.53, String(half.outcomes[0].success));
  // One standard deviation (sqrt 12) past the middle: 84 %.
  const likely = forecast({ ...sure, target: 22 - Math.sqrt(12) }, [], null, now)!.outcomes[0].success;
  assert.ok(Math.abs(likely - 0.84) < 0.04, String(likely));
  assert.deepEqual(forecast(sure, [], null, now), half);
  const last = half.outcomes[0].bands.at(-1)!;
  assert.ok(Math.abs(last.high - last.low - 2 * 1.2816 * Math.sqrt(12)) < 0.6);
  // 12 setbacks a year of 1 cancel the drift.
  const shocked = forecast({ ...sure, shockRate: 12, shockSize: 1 }, [], null, now)!.outcomes[0].bands.at(-1)!.middle;
  assert.ok(shocked > 13.5 && shocked < 15.5, String(shocked));
  assert.equal(forecast(sure, [], null, now + 13 * month), null);
});

test("overreacting wastes effort, and lasting scenarios spread the futures", () => {
  const calm = forecast(strategy(), [], null, now)!;
  const wild = forecast(strategy({ reaction: 3 }), [], null, now)!;
  assert.ok(calm.efficiency > 0.99 && wild.efficiency < 0.85);
  assert.ok(wild.outcomes[1].bands.at(-1)!.middle < calm.outcomes[1].bands.at(-1)!.middle);
  const width = (persistence: number) => { const last = forecast(strategy({ persistence }), [], null, now)!.outcomes[0].bands.at(-1)!; return last.high - last.low; };
  assert.ok(width(0.9) > width(0) * 1.5);
});

test("warns about overreacting only when it costs effort", () => {
  const warned = (reaction: number) => readStrategy(strategy({ reaction }), [], null, now).warnings.some((text) => text.includes("forma de reaccionar"));
  assert.deepEqual([1, 2.03, 3].map(warned), [false, false, true]);
});

test("the reading recommends, warns and measures the progress", () => {
  const progress: Progress[] = [1, 2, 3, 4].map((index) => ({ id: "p" + index, strategyId: "s1", at: now + index * month, value: 10 + index * 0.5 + (index % 2 ? 0.1 : -0.1), updatedAt: now }));
  const item = strategy({ effects: [[2, 2], [1, 1]], deadline: now + 24 * month, volatility: null });
  const measured = measure(item, progress);
  assert.ok(Math.abs(measured.perMonth! - 0.475) < 0.01 && measured.volatility! > 0.1 && measured.volatility! < 0.3);
  const reading = readStrategy(item, progress, null, now + 4 * month);
  assert.equal(reading.choice!.option, 0);
  assert.equal(reading.forecast!.volatilitySource, "progress");
  assert.ok(reading.warnings.some((text) => text.includes("avance real")) && reading.warnings.some((text) => text.includes("«B» sobra")));
  assert.equal(reading.milestones.at(-1)!.month, 20);
  assert.deepEqual([horizonOf(item), horizonOf(strategy())], ["long", "medium"]);
});

test("chaos: the Ricker map settles, cycles and becomes chaotic where theory says", () => {
  assert.deepEqual([0.8, 1.8, 2.3, 3].map(regimeOf), ["smooth", "damped", "cycles", "chaos"]);
  assert.ok(lyapunov(1.5) < 0 && lyapunov(3) > 0);
  assert.equal(butterfly(1.5).apart, null);
  assert.ok(butterfly(3).apart! > 1);
});

test("the reaction is measured from the weeks of work, and needs enough of them", () => {
  const weeks = (count: number, reaction: number): Task[] => {
    let load = 0.7;
    const today = fromLocalTime("2026-12-14");
    return Array.from({ length: count }, (_, index) => {
      const start = today - (count - index) * 7 * DAY + 9 * 3_600_000;
      const hours = load * 20;
      load = nextLoad(load, reaction);
      return { ...newTask({ title: "Trabajo", client: null, category: "focus", description: "", goal: null, effort: null, recurring: false, execution: "personal", plannedStart: null, subtasks: [], quality: null, reward: "auto" }, start),
        startedAt: start, finishedAt: start + hours * 3_600_000, sessions: [{ start, end: start + hours * 3_600_000 }] };
    });
  };
  const load = loadDynamics(weeks(16, 2.3), now);
  assert.ok(Math.abs(load.reaction! - 2.3) < 0.05 && Math.abs(load.usual! - 20) < 0.5, JSON.stringify([load.reaction, load.usual]));
  assert.equal(load.regime, "cycles");
  assert.equal(loadDynamics(weeks(5, 2.3), now).reaction, null);
  assert.deepEqual(loadDynamics([], now).weeks, []);
});
