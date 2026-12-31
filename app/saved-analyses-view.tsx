"use client";

import { ArrowRight, Check, ChevronDown, Plus, Repeat2, Trash2 } from "lucide-react";
import { Fragment, useMemo, useState } from "react";
import type { SavedAnalysis } from "./plans";
import { feedbackLoops, leveragePoints } from "./saved-analyses";
import type { TaskFields } from "./tasks";

const SIZE = { width: 900, height: 480 };
const wrap = (text: string) => {
  const lines = [""];
  for (const word of text.split(" ")) { const line = lines.at(-1)!; if (line && (line + " " + word).length > 18) lines.push(word); else lines[lines.length - 1] = line ? line + " " + word : word; }
  return lines.length > 2 ? [lines[0], lines[1].slice(0, 16) + "…"] : lines.map((line) => line.length > 20 ? line.slice(0, 19) + "…" : line);
};

/** The variables around an ellipse, with an arrow for each relation. */
function Diagram({ analysis, path }: { analysis: SavedAnalysis; path: string[] | null }) {
  const places = new Map(analysis.variables.map(({ name }, index) => {
    const angle = -Math.PI / 2 + index / analysis.variables.length * 2 * Math.PI;
    return [name, [SIZE.width / 2 + 350 * Math.cos(angle), SIZE.height / 2 + 195 * Math.sin(angle)] as const];
  }));
  const isOn = (from: string, to: string) => !path || path.some((name, index) => name === from && path[(index + 1) % path.length] === to);
  return (
    <div className="dynamics-scroll" tabIndex={0} role="group" aria-label={"Diagrama de " + analysis.title + "; desplázalo de lado en pantallas pequeñas"}>
      <svg className="dynamics" viewBox={"0 0 " + SIZE.width + " " + SIZE.height} role="img" aria-label="Las relaciones están en la lista de abajo">
        <defs>{(["plus", "minus"] as const).map((kind) => <marker key={kind} id={"saved-" + kind} className={"dynamics-arrow " + kind} viewBox="0 0 10 10" refX="7" refY="5" markerWidth="11" markerHeight="11" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0 10 5 0 10z" /></marker>)}</defs>
        {analysis.relations.map(({ from, to, sign, delayed, why }, index) => {
          const [a, b] = [places.get(from)!, places.get(to)!];
          const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
          // Always bowed to the same side, so A → B and B → A do not overlap.
          const bow = Math.min(46, length * 0.16);
          const middle = [(a[0] + b[0]) / 2 - (b[1] - a[1]) / length * bow, (a[1] + b[1]) / 2 + (b[0] - a[0]) / length * bow];
          const edge = (point: readonly [number, number], air: number) => { const [dx, dy] = [middle[0] - point[0], middle[1] - point[1]]; const scale = Math.min((74 + air) / Math.abs(dx || 1e-6), (24 + air) / Math.abs(dy || 1e-6)); return [point[0] + dx * scale, point[1] + dy * scale]; };
          const [start, end] = [edge(a, 2), edge(b, 8)];
          const place = [0, 1].map((axis) => 0.16 * start[axis] + 0.48 * middle[axis] + 0.36 * end[axis]);
          const kind = sign > 0 ? "plus" : "minus";
          return <g key={index} className={"dynamics-link strong " + kind + (isOn(from, to) ? "" : " dim")}><title>{from + (sign > 0 ? " aumenta " : " reduce ") + to + (delayed ? " (con demora)" : "") + (why ? ". " + why : "")}</title>
            <path className="dynamics-hit" d={"M" + start + " Q" + middle + " " + end} /><path className="dynamics-line" style={delayed ? { strokeDasharray: "7 5" } : undefined} d={"M" + start + " Q" + middle + " " + end} markerEnd={"url(#saved-" + kind + ")"} />
            <g transform={"translate(" + place + ")"}><circle r={9} /><text textAnchor="middle" y={4.5}>{sign > 0 ? "+" : "−"}</text></g></g>;
        })}
        {analysis.variables.map(({ name, state }) => {
          const [x, y] = places.get(name)!;
          const lines = wrap(name);
          return <g key={name} className={"dynamics-node saved" + (!path || path.includes(name) ? "" : " dim")} transform={"translate(" + (x - 74) + " " + (y - 24) + ")"}><title>{name + (state ? ": " + state : "")}</title><rect width={148} height={48} rx={11} />
            {lines.map((line, index) => <text key={index} className="dynamics-name" x={74} y={(lines.length > 1 ? 20 : 29) + index * 17} textAnchor="middle">{line}</text>)}</g>;
        })}
      </svg>
    </div>
  );
}

function Detail({ analysis, add, added }: { analysis: SavedAnalysis; add: (fields: TaskFields) => void; added: (title: string) => boolean }) {
  const loops = useMemo(() => feedbackLoops(analysis), [analysis]);
  const points = leveragePoints(analysis, loops).slice(0, 3).filter(({ loops: count }) => count > 0);
  const [active, setActive] = useState<number | null>(null);
  const loop = active === null ? null : loops[active];
  const list = (title: string, items: string[]) => items.length > 0 && <div><h3>{title}</h3><ul className="dynamics-reading">{items.map((item) => <li key={item}>{item}</li>)}</ul></div>;
  return (
    <div className="saved-body">
      {analysis.question && <p className="dynamics-note">{analysis.question}</p>}
      <p className="dynamics-context">{analysis.summary}</p>
      {loops.length > 0 && <div className="dynamics-loops" role="group" aria-label="Ciclos">{loops.map((item, index) => <button key={index} aria-pressed={active === index} onClick={() => setActive(active === index ? null : index)}>{item.kind === "reinforcing" ? "Refuerzo" : "Equilibrio"} {index + 1}<small>{item.path.length} variables</small></button>)}</div>}
      <Diagram analysis={analysis} path={loop?.path ?? null} />
      <div aria-live="polite">{loop && <div className="dynamics-detail"><span className="dynamics-chain">{loop.path.map((name, index) => <Fragment key={name}>{index > 0 && <ArrowRight size={12} aria-hidden="true" />}<span>{name}</span></Fragment>)}<Repeat2 size={13} aria-label="y vuelve al inicio" /></span>
        <p>{loop.kind === "reinforcing" ? "Ciclo de refuerzo: lo que empieza, crece, para bien o para mal." : "Ciclo de equilibrio: frena los cambios y devuelve el sistema a su nivel."}{loop.delayed && " Tiene una demora: el efecto se nota tarde y es fácil pasarse."}</p></div>}</div>
      <p className="ai-footnote">+ aumenta, − reduce, línea discontinua: con demora. {points.length > 0 && "Mayor palanca según los ciclos: " + points.map(({ name, loops: count }) => name + " (" + count + (count === 1 ? " ciclo)" : " ciclos)")).join(", ") + "."}</p>
      <details className="dynamics-table"><summary>Ver variables y relaciones</summary><ul className="dynamics-reading">
        {analysis.variables.filter(({ state }) => state).map(({ name, state }) => <li key={name}><strong>{name}:</strong> {state}</li>)}
        {analysis.relations.map(({ from, to, sign, delayed, why }, index) => <li key={index}><strong>{from} {sign > 0 ? "aumenta" : "reduce"} {to}</strong>{delayed && " (con demora)"}{why && ". " + why}</li>)}
      </ul></details>
      {analysis.levers.length > 0 && <div className="dynamics-advice saved-levers"><div><h3>Qué cambiar</h3><ol>{analysis.levers.map(({ title, why, check }, index) => <li key={index}><span className="ai-step" aria-hidden="true">{index + 1}</span><div><strong>{title}</strong>{why && <p>{why}</p>}{check && <p className="dynamics-note">Para comprobarlo: {check}</p>}
        <button className="button secondary" disabled={added(title)} onClick={() => add({ title, client: null, category: "planning", description: [why, check && "Para comprobarlo: " + check].filter(Boolean).join("\n"), goal: null, effort: 30, recurring: false, execution: "personal", plannedStart: null, subtasks: [], quality: null, reward: "auto" })}>
          {added(title) ? <><Check size={14} aria-hidden="true" />Añadida</> : <><Plus size={14} aria-hidden="true" />Añadir a mis tareas</>}</button></div></li>)}</ol></div></div>}
      {list("Riesgos", analysis.risks)}{list("Supuestos sin comprobar", analysis.assumptions)}
    </div>
  );
}

export default function SavedAnalyses({ analyses, add, openTitles, remove }: { analyses: SavedAnalysis[]; add: (fields: TaskFields) => void; openTitles: Set<string>; remove: (id: string) => void }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const sorted = [...analyses].sort((a, b) => b.at - a.at);
  return (
    <section className="card" aria-labelledby="saved-heading">
      <h2 id="saved-heading">Análisis creados con Claude</h2>
      {!sorted.length ? <p className="ai-empty">Pídele a Claude, con el conector de Pulso: «crea un análisis sistémico de por qué se retrasan mis entregas». Aparecerá aquí con su diagrama, sus ciclos y qué cambiar.</p>
        : <ul className="saved-list">{sorted.map((analysis) => {
          const isOpen = openId === analysis.id;
          return <li key={analysis.id}><header><button className="strategy-title" aria-expanded={isOpen} onClick={() => setOpenId(isOpen ? null : analysis.id)}><ChevronDown size={17} aria-hidden="true" /><span><strong>{analysis.title}</strong><small>{new Date(analysis.at).toLocaleDateString("es-CO", { timeZone: "America/Bogota", day: "numeric", month: "long" })}</small></span></button>
            <button className="icon-button" aria-label={"Eliminar " + analysis.title} onClick={() => remove(analysis.id)}><Trash2 size={16} /></button></header>
            {isOpen && <Detail analysis={analysis} add={add} added={(title) => openTitles.has(title)} />}</li>;
        })}</ul>}
    </section>
  );
}
