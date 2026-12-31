import type { AnalysisRelation, SavedAnalysis } from "./plans";
import { dayKey } from "./tasks";

// The analyses Claude saves through the MCP server. Their feedback loops are derived here from the relations, not taken from the text.

const MAX_LOOPS = 12;
const MAX_LENGTH = 7;
/** kind: a loop with an even number of negative relations feeds itself; with an odd number, it holds itself back. */
export type FeedbackLoop = { path: string[]; kind: "reinforcing" | "balancing"; delayed: boolean };

/** The loops of the diagram, shortest first. */
export function feedbackLoops({ variables, relations }: Pick<SavedAnalysis, "variables" | "relations">): FeedbackLoop[] {
  const order = new Map(variables.map(({ name }, index) => [name, index]));
  const loops: AnalysisRelation[][] = [];
  let level: AnalysisRelation[][] = relations.map((relation) => [relation]);
  for (let length = 1; length <= MAX_LENGTH && loops.length < MAX_LOOPS && level.length; length++) {
    const next: AnalysisRelation[][] = [];
    for (const path of level) {
      const [first, last] = [path[0].from, path.at(-1)!.to];
      // Each loop is found once, from its first variable in the list.
      if (last === first) { loops.push(path); continue; }
      if (order.get(last)! < order.get(first)! || path.some(({ from }) => from === last)) continue;
      for (const relation of relations) if (relation.from === last && next.length < 5000) next.push([...path, relation]);
    }
    level = next;
  }
  return loops.slice(0, MAX_LOOPS).map((path) => ({
    path: path.map(({ from }) => from), kind: path.filter(({ sign }) => sign < 0).length % 2 ? "balancing" : "reinforcing", delayed: path.some(({ delayed }) => delayed),
  }));
}

/** Variables in most loops and that move most others: where a change spreads furthest. */
export function leveragePoints(analysis: Pick<SavedAnalysis, "variables" | "relations">, loops = feedbackLoops(analysis)) {
  return analysis.variables.map(({ name }) => ({ name, loops: loops.filter(({ path }) => path.includes(name)).length, moves: analysis.relations.filter(({ from }) => from === name).length }))
    .filter(({ loops: count, moves }) => count + moves > 0).sort((a, b) => b.loops - a.loops || b.moves - a.moves);
}

/** For Claude through the MCP server. */
export function analysisPayload(analysis: SavedAnalysis) {
  const loops = feedbackLoops(analysis);
  return {
    id: analysis.id, fecha: dayKey(analysis.at), titulo: analysis.title, pregunta: analysis.question, resumen: analysis.summary,
    variables: analysis.variables.map(({ name, state }) => ({ nombre: name, estado: state })),
    relaciones: analysis.relations.map(({ from, to, sign, delayed, why }) => ({ de: from, a: to, efecto: sign > 0 ? "aumenta" : "reduce", conDemora: delayed, porQue: why })),
    ciclos: loops.map(({ path, kind, delayed }) => ({ camino: [...path, path[0]].join(" → "), tipo: kind === "reinforcing" ? "refuerzo" : "equilibrio", conDemora: delayed })),
    puntosDePalanca: leveragePoints(analysis, loops).slice(0, 3).map(({ name, loops: count, moves }) => ({ variable: name, ciclos: count, influyeEn: moves })),
    palancas: analysis.levers.map(({ title, why, check }) => ({ titulo: title, porQue: why, comoComprobarlo: check })), riesgos: analysis.risks, supuestos: analysis.assumptions,
  };
}
