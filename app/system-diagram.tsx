"use client";

import type { KeyboardEvent } from "react";
import { type Dynamics, type Evidence, evidenceLabels, GOOD_SCORE, type Link, type Loop, type Variable, type VariableId, variableLabels } from "./dynamics";

const WIDTH = 1120;
const HEIGHT = 745;
const BOX = { width: 148, height: 58 };
/** Center of each variable: body on the left, results on the right, quality at the bottom. */
const places: Record<VariableId, [number, number]> = {
  sleep: [94, 70], energy: [330, 70], focus: [570, 70], output: [820, 70], onTime: [640, 200],
  care: [94, 330], mood: [330, 215], stress: [450, 400], workload: [690, 330], backlog: [850, 455],
  delegate: [1026, 260], quality: [640, 580], improve: [340, 580], learn: [640, 695],
};
/** How far an arrow bows to one side, so it does not run over another variable. */
const bows: Partial<Record<string, number>> = {
  "output>backlog": -16, "workload>care": 6, "stress>sleep": -34, "backlog>improve": 42, "delegate>quality": -150, "backlog>stress": -14,
  "quality>backlog": 26, "onTime>mood": 8, "workload>output": 34, "backlog>workload": -14, "backlog>delegate": 18, "delegate>output": 14, "stress>focus": 14, "output>onTime": 8, "backlog>learn": -34,
};

type Point = [number, number];
/** Where the line from the center of a box towards `to` leaves the box, with some air. */
function edgeOf([x, y]: Point, [tx, ty]: Point, air: number): Point {
  const [dx, dy] = [tx - x, ty - y];
  const scale = Math.min((BOX.width / 2 + air) / Math.abs(dx || 1e-6), (BOX.height / 2 + air) / Math.abs(dy || 1e-6));
  return [x + dx * scale, y + dy * scale];
}
function curve({ from, to }: Link) {
  const [a, b] = [places[from], places[to]];
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  // A quadratic curve passes at half the distance of its control point.
  const bow = 2 * (bows[from + ">" + to] ?? 0) / length;
  const control: Point = [(a[0] + b[0]) / 2 - (b[1] - a[1]) * bow, (a[1] + b[1]) / 2 + (b[0] - a[0]) * bow];
  const [start, end] = [edgeOf(a, control, 2), edgeOf(b, control, 7)];
  const at = (t: number): Point => [0, 1].map((axis) => (1 - t) ** 2 * start[axis] + 2 * t * (1 - t) * control[axis] + t * t * end[axis]) as Point;
  return { path: "M" + start + " Q" + control + " " + end, sign: at(.6) };
}

export const stateOf = (score: number | null) => score === null ? "none" : score >= GOOD_SCORE ? "good" : score >= 40 ? "fair" : "bad";
export const stateLabels = { none: "Sin puntaje", good: "A favor", fair: "Inestable", bad: "En contra" };
/** A harmful loop that is quiet is not in your favor: it is under control. */
export const loopState = ({ id, score }: Loop) => score === null ? "sin datos" : score >= GOOD_SCORE ? (["burnout", "effort", "rework"].includes(id) ? "bajo control" : "a favor") : score >= 40 ? "inestable" : "te frena";
const strong = (evidence: Evidence) => evidence === "match" || evidence === "definition";
const inLoop = (loop: Loop, link: Link) => loop.path.some((id, index) => id === link.from && loop.path[(index + 1) % loop.path.length] === link.to);

/** The causal diagram. Choosing a variable or a loop leaves the rest in the background. */
export default function SystemDiagram({ model, selected, loop, select }: {
  model: Dynamics; selected: VariableId | null; loop: Loop | null; select: (id: VariableId) => void;
}) {
  const isOn = (link: Link) => loop ? inLoop(loop, link) : !selected || link.from === selected || link.to === selected;
  const near = new Set(model.links.filter(isOn).flatMap(({ from, to }) => [from, to]));
  const onKey = (event: KeyboardEvent, id: VariableId) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); select(id); } };

  function node({ id, label, value, score }: Variable) {
    const [x, y] = places[id];
    const state = stateOf(score);
    return (
      <g key={id} className={["dynamics-node", state, near.has(id) ? "" : "dim", selected === id ? "selected" : "", model.lever?.id === id ? "lever" : ""].filter(Boolean).join(" ")}
        transform={"translate(" + (x - BOX.width / 2) + " " + (y - BOX.height / 2) + ")"} role="button" tabIndex={0} aria-pressed={selected === id}
        aria-label={label + ": " + value + ". " + (score === null ? "Sin puntaje" : score + " de 100, " + stateLabels[state].toLocaleLowerCase("es")) + (model.lever?.id === id ? ". Punto de palanca" : "")}
        onClick={() => select(id)} onKeyDown={(event) => onKey(event, id)}>
        <rect width={BOX.width} height={BOX.height} rx={12} />
        <text className="dynamics-name" x={12} y={24}>{label}</text>
        <text className="dynamics-value" x={12} y={43}>{value.length > 23 ? value.slice(0, 22) + "…" : value}</text>
        {model.lever?.id === id && <g className="dynamics-flag" transform={"translate(" + -6 + " -11)"}><rect width={68} height={19} rx={9.5} /><text x={34} y={13.5} textAnchor="middle">Palanca</text></g>}
        {score !== null && <g className="dynamics-score" transform={"translate(" + (BOX.width - 17) + " " + (BOX.height - 4) + ")"}><rect x={-17} y={-9} width={34} height={19} rx={9.5} /><text textAnchor="middle" y={5}>{score}</text></g>}
      </g>
    );
  }

  return (
    <div className="dynamics-scroll" tabIndex={0} role="group" aria-label="Diagrama causal; desplázalo de lado en pantallas pequeñas">
      <svg className="dynamics" viewBox={"0 0 " + WIDTH + " " + HEIGHT} role="group" aria-label="Diagrama de tu sistema">
        <defs>
          {(["plus", "minus"] as const).map((kind) => (
            <marker key={kind} id={"arrow-" + kind} className={"dynamics-arrow " + kind} viewBox="0 0 10 10" refX="7" refY="5" markerWidth="11" markerHeight="11" markerUnits="userSpaceOnUse" orient="auto">
              <path d="M0 0 10 5 0 10z" />
            </marker>
          ))}
        </defs>
        {[...model.links].sort((a, b) => Number(isOn(a)) - Number(isOn(b))).map((link) => {
          const { path, sign } = curve(link);
          const kind = link.sign > 0 ? "plus" : "minus";
          return (
            <g key={link.from + link.to} className={["dynamics-link", kind, strong(link.evidence) ? "strong" : "", link.evidence === "opposite" ? "opposite" : "", isOn(link) ? "" : "dim"].filter(Boolean).join(" ")}>
              <title>{variableLabels[link.from] + (link.sign > 0 ? " aumenta " : " reduce ") + variableLabels[link.to] + ". " + link.why + " " + evidenceLabels[link.evidence] + (link.evidence === "definition" ? "." : " (" + link.days + " días).")}</title>
              <path className="dynamics-hit" d={path} />
              <path className="dynamics-line" d={path} markerEnd={"url(#arrow-" + kind + ")"} />
              <g transform={"translate(" + sign + ")"}><circle r={9} /><text textAnchor="middle" y={4.5}>{link.evidence === "opposite" ? "?" : link.sign > 0 ? "+" : "−"}</text></g>
            </g>
          );
        })}
        {model.variables.map(node)}
      </svg>
    </div>
  );
}
