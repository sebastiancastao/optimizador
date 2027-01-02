"use client";

import { ArrowRight, Check, Plus, Repeat2, ShieldCheck, Target, TrendingDown, TrendingUp, Waypoints } from "lucide-react";
import { Fragment, useMemo, useState } from "react";
import AIPanel from "./ai-panel";
import { bottlenecksPayload, bottleneckStats } from "./bottlenecks";
import { type Checkin, type Memory, memoryAreaLabels } from "./checkins";
import { DAY } from "./day";
import {
  type Advice, advise, dynamics, dynamicsPayload, evidenceLabels, GOOD_SCORE, type Link, MODEL_DAYS, type Variable, type VariableId, variableLabels,
} from "./dynamics";
import { changeLabel, effectLabels, type Findings, patternsBrief } from "./patterns";
import type { StudySuggestion } from "./knowledge";
import type { SavedAnalysis } from "./plans";
import SavedAnalyses from "./saved-analyses-view";
import { reworksPayload, reworkStats } from "./reworks";
import { productivity } from "./productivity";
import type { QualityOption } from "./quality";
import { systemPayload, systemSample } from "./system";
import SystemDiagram, { loopState, stateOf } from "./system-diagram";
import { clockTime, durationLabel, fromLocalTime, isExampleTask, statusKey, type Task, type TaskFields } from "./tasks";

const minute = 60_000;
const names = (ids: VariableId[]) => ids.map((id) => variableLabels[id].toLocaleLowerCase("es").replace(/\bia$/, "IA")).join(", ").replace(/, ([^,]*)$/, " y $1");

function Chain({ path, closed = false }: { path: VariableId[]; closed?: boolean }) {
  return (
    <span className="dynamics-chain">
      {path.map((id, index) => <Fragment key={id}>{index > 0 && <ArrowRight size={12} aria-hidden="true" />}<span>{variableLabels[id]}</span></Fragment>)}
      {closed && <Repeat2 size={13} aria-label="y vuelve al inicio" />}
    </span>
  );
}

/** The last 28 days. Gaps are days without a record. */
function Spark({ variable }: { variable: Variable }) {
  const { series } = variable;
  const values = series.flatMap(({ value }) => value === null ? [] : [value]);
  if (values.length < 3) return <p className="dynamics-note">Hacen falta al menos 3 días para dibujar su evolución.</p>;
  const [min, max] = [Math.min(...values), Math.max(...values)];
  const x = (index: number) => 6 + index / (series.length - 1) * 268;
  const y = (value: number) => max === min ? 28 : 48 - (value - min) / (max - min) * 40;
  let pen = false;
  const path = series.map(({ value }, index) => { if (value === null) { pen = false; return ""; } const step = (pen ? "L" : "M") + x(index) + " " + y(value); pen = true; return step; }).join("");
  const label = (value: number) => (Math.round(value * 10) / 10).toLocaleString("es-CO");
  return (
    <figure className="dynamics-spark">
      <svg viewBox="0 0 280 56" role="img" aria-label={"Últimos 28 días: entre " + label(min) + " y " + label(max)}>
        <path d={path} />
        {series.map(({ date, value }, index) => value !== null && (
          <g key={date}><title>{date.slice(8) + "/" + date.slice(5, 7) + ": " + label(value)}</title><circle className="hit" cx={x(index)} cy={y(value)} r={7} /><circle cx={x(index)} cy={y(value)} r={2} /></g>
        ))}
      </svg>
      <figcaption>Últimos 28 días · mínimo {label(min)}, máximo {label(max)}</figcaption>
    </figure>
  );
}

function Relation({ link, from }: { link: Link; from: boolean }) {
  return (
    <li>
      <span className={"dynamics-sign " + (link.sign > 0 ? "plus" : "minus")} aria-hidden="true">{link.sign > 0 ? "+" : "−"}</span>
      <span><strong>{from ? (link.sign > 0 ? "Aumenta " : "Reduce ") + variableLabels[link.to].toLocaleLowerCase("es") : variableLabels[link.from] + (link.sign > 0 ? " lo aumenta" : " lo reduce")}</strong>
        {link.lag === 1 && " al día siguiente"}. {link.why}<Verdict link={link} /></span>
    </li>
  );
}
const Verdict = ({ link }: { link: Link }) => (
  <small className={"dynamics-evidence " + link.evidence}>{evidenceLabels[link.evidence]}{link.evidence !== "definition" && " · " + link.days + (link.days === 1 ? " día" : " días")}</small>
);

export default function SystemView({ tasks: allTasks, checkins, memories, findings, context, now, open, add, createQuality, analyses, removeAnalysis, study }: {
  tasks: Task[]; checkins: Checkin[]; memories: Memory[]; findings: Findings; context: string; now: number;
  open: (id: string) => void; add: (fields: TaskFields) => void; createQuality: (task: Task, option: QualityOption) => void;
  analyses: SavedAnalysis[]; removeAnalysis: (id: string) => void; study?: StudySuggestion;
}) {
  const clock = Math.floor(now / (5 * minute));
  const tasks = useMemo(() => allTasks.filter((task) => !isExampleTask(task)), [allTasks]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const model = useMemo(() => dynamics(tasks, checkins, now), [tasks, checkins, clock]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const advice = useMemo(() => advise(model, tasks, findings, now, 4, study), [model, tasks, findings, study]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const rhythm = useMemo(() => productivity(tasks, now, { start: now - 30 * DAY, end: now }), [tasks, clock]);
  const [selected, setSelected] = useState<VariableId | null>(null);
  const [loopId, setLoopId] = useState<string | null>(null);
  const loop = model.loops.find(({ id }) => id === loopId) ?? null;
  const variable = model.variables.find(({ id }) => id === selected);
  const pickVariable = (id: VariableId) => { setLoopId(null); setSelected(selected === id ? null : id); };
  const pickLoop = (id: string) => { setSelected(null); setLoopId(loopId === id ? null : id); };

  const blocked = bottleneckStats(tasks, { start: now - 30 * DAY, end: now + 1 });
  const redone = reworkStats(tasks, { start: now - 30 * DAY, end: now + 1 }, now);
  const missing = model.variables.filter(({ measured }) => !measured);
  const helping = model.variables.filter(({ score }) => score !== null && score >= GOOD_SCORE).sort((a, b) => b.score! - a.score!).slice(0, 3);
  const hurting = model.variables.filter(({ score }) => score !== null && score < GOOD_SCORE).sort((a, b) => a.score! - b.score!).slice(0, 3);
  const matches = model.links.filter(({ evidence }) => evidence === "match");
  const opposite = model.links.filter(({ evidence }) => evidence === "opposite");
  const scored = model.loops.filter((item) => item.score !== null);
  const worst = [...scored].sort((a, b) => a.score! - b.score!)[0];
  const phrase = ({ from, to, sign }: Link) => variableLabels[from] + (sign > 0 ? " aumenta " : " reduce ") + variableLabels[to].toLocaleLowerCase("es");

  const habits = findings.factors.filter(({ kind, frequency }) => kind === "habit" && frequency);
  const clients = [...rhythm.minutesByClient].sort(([, a], [, b]) => b - a).slice(0, 5);
  const areas = (Object.keys(memoryAreaLabels) as Memory["area"][]).flatMap((area) => {
    const items = memories.filter((memory) => memory.area === area);
    return items.length ? [{ area, items }] : [];
  });
  const recentTasks = tasks.filter((task) => task.finishedAt === null || now - task.finishedAt < 30 * DAY);
  const openTitles = new Set(tasks.filter((task) => task.finishedAt === null).map(({ title }) => title));

  function renderAdvice(item: Advice, index: number) {
    const { action } = item;
    const added = action?.kind === "add" && openTitles.has(action.fields.title);
    return (
      <li key={item.id}>
        <span className="ai-step" aria-hidden="true">{index + 1}</span>
        <div>
          <strong>{item.title}</strong>
          <p>{item.detail}</p>
          <Chain path={item.chain} />
          <p className="dynamics-note">Para comprobarlo: {item.check}</p>
          {action?.kind === "open" && <button className="button secondary" onClick={() => open(action.taskId)}>Ver la tarea<ArrowRight size={14} aria-hidden="true" /></button>}
          {action?.kind === "quality" && <button className="button secondary" onClick={() => createQuality(action.task, action.option)}><ShieldCheck size={14} aria-hidden="true" />Crear tarea de calidad</button>}
          {action?.kind === "add" && <button className="button secondary" disabled={added} onClick={() => add(action.fields)}>
            {added ? <><Check size={14} aria-hidden="true" />Añadida</> : <><Plus size={14} aria-hidden="true" />Añadir a mis tareas</>}</button>}
        </div>
      </li>
    );
  }

  return (
    <div className="system-view">
      <section className="card" aria-labelledby="dynamics-heading">
        <div className="system-insights-heading">
          <span className="icon-tile indigo"><Waypoints size={18} /></span>
          <div>
            <h2 id="dynamics-heading">Tu sistema en un diagrama</h2>
            <p>Cada flecha dice cómo una parte mueve a otra. Toca una variable o un ciclo para verlo por separado.</p>
          </div>
        </div>
        <div className="dynamics-loops" role="group" aria-label="Ciclos del sistema">
          {model.loops.map((item) => (
            <button key={item.id} aria-pressed={loopId === item.id} onClick={() => pickLoop(item.id)}><i className={stateOf(item.score)} aria-hidden="true" />{item.name}<small>{loopState(item)}</small></button>
          ))}
        </div>
        <SystemDiagram model={model} selected={selected} loop={loop} select={pickVariable} />
        <ul className="dynamics-legend" aria-label="Leyenda">
          <li><i className="line plus" />+ aumenta</li><li><i className="line minus" />− reduce</li>
          <li><i className="line thick" />Línea continua: tus datos coinciden</li><li><i className="line dashed" />Discontinua: hipótesis por comprobar</li>
          <li>? tus datos dicen lo contrario</li><li>El número es el puntaje: 100 es lo mejor para ti</li>
        </ul>
        <div aria-live="polite">
          {loop && (
            <div className="dynamics-detail">
              <h3>{loop.name}<small>{loop.kind === "reinforcing" ? "Ciclo de refuerzo: lo que empieza, crece" : "Ciclo de equilibrio: frena el exceso"}</small></h3>
              <Chain path={loop.path} closed />
              <p>{loop.story}</p>
              <p>{loop.score === null ? "Todavía faltan datos para saber cómo va." : "Ahora: " + loopState(loop) + " (" + loop.score + " de 100, promedio de sus variables)."}</p>
            </div>
          )}
          {variable && (
            <div className="dynamics-detail">
              <h3>{variable.label}<small>{variable.value}{variable.score !== null && " · " + variable.score + " de 100"}</small>
                {variable.trend && <small>{variable.trend === "up" ? <TrendingUp size={14} aria-hidden="true" /> : <TrendingDown size={14} aria-hidden="true" />}{variable.trend === "up" ? "Sube" : "Baja"} frente a las dos semanas anteriores</small>}</h3>
              <p>{variable.source}</p>
              <div className="dynamics-columns">
                <Spark variable={variable} />
                <ul className="dynamics-relations">
                  {model.links.filter(({ to }) => to === variable.id).map((link) => <Relation key={link.from} link={link} from={false} />)}
                  {model.links.filter(({ from }) => from === variable.id).map((link) => <Relation key={link.to} link={link} from />)}
                </ul>
              </div>
            </div>
          )}
        </div>
        <details className="dynamics-table">
          <summary>Ver todas las relaciones en una tabla</summary>
          <div className="dynamics-scroll"><table>
            <thead><tr><th scope="col">Relación</th><th scope="col">Por qué</th><th scope="col">Qué dicen tus datos</th></tr></thead>
            <tbody>{model.links.map((link) => <tr key={link.from + link.to}><th scope="row">{phrase(link)}{link.lag === 1 && " (al día siguiente)"}</th><td>{link.why}</td><td><Verdict link={link} /></td></tr>)}</tbody>
          </table></div>
        </details>
      </section>

      <section className="card" aria-labelledby="reading-heading">
        <h2 id="reading-heading">Qué está pasando en tu sistema</h2>
        {model.lever ? (
          <p className="dynamics-lead"><Target size={17} aria-hidden="true" /><span>Tu punto de palanca es <strong>{model.lever.label.toLocaleLowerCase("es")}</strong> ({model.lever.value.toLocaleLowerCase("es")}): tiene margen de mejora y participa en {model.loops.filter(({ path }) => path.includes(model.lever!.id)).length} de los {model.loops.length} ciclos. Un cambio ahí se nota en el resto.</span></p>
        ) : <p className="dynamics-lead"><Target size={17} aria-hidden="true" /><span>{model.variables.some(({ score }) => score !== null) ? "Nada de lo que Pulso puede medir te frena ahora mismo." : "Registra tareas con cronómetro y cómo te sientes para ver qué te frena."}</span></p>}
        <ul className="dynamics-reading">
          {worst && worst.score! < GOOD_SCORE && <li><strong>Ciclo que más te frena:</strong> {worst.name.toLocaleLowerCase("es")}. {worst.story}</li>}
          {blocked.tasks.length > 0 && <li><strong>Cuellos de botella (30 días):</strong> {blocked.tasks.length}{blocked.lost > 0 && ", con " + durationLabel(blocked.lost) + " perdidos"}.{blocked.causes[0] && " Motivo más reportado: " + blocked.causes[0].label.toLocaleLowerCase("es") + " (" + blocked.causes[0].tasks.length + ")."} <a className="link-button" href="#analisis">Ver el detalle</a></li>}
          {redone.cases.length > 0 && <li><strong>Reprocesos (30 días):</strong> {redone.cases.length}{redone.minutes >= 1 && ", con " + durationLabel(Math.round(redone.minutes)) + " de trabajo repetido"}. Motivo más frecuente: {redone.causes[0].label.toLocaleLowerCase("es")} ({redone.causes[0].cases.length}). <a className="link-button" href="#analisis">Ver el detalle</a></li>}
          {helping.length > 0 && <li><strong>A tu favor:</strong> {names(helping.map(({ id }) => id))}.</li>}
          {hurting.length > 0 && <li><strong>Con más margen:</strong> {names(hurting.map(({ id }) => id))}.</li>}
          {matches.length > 0 && <li><strong>Tus días respaldan:</strong> {matches.map(phrase).join("; ")}.</li>}
          {opposite.length > 0 && <li><strong>En tu caso ocurre lo contrario de lo esperado en:</strong> {opposite.map(phrase).join("; ")}. Vale la pena mirar por qué.</li>}
          {missing.length > 0 && <li><strong>Pulso aún no puede medir:</strong> {names(missing.map(({ id }) => id))}. {missing.some(({ id }) => ["sleep", "energy", "mood", "stress"].includes(id)) && <a className="link-button" href="#bienestar">Registrar cómo estoy</a>}</li>}
        </ul>
        <p className="ai-footnote">Los puntajes describen tus últimos 14 días. Cada relación se compara con hasta {MODEL_DAYS} días (hoy no cuenta) y necesita al menos 10. Son correlaciones, no pruebas de causa; al mirar tantas, alguna puede coincidir por azar.</p>
      </section>

      <div className="dynamics-advice">
        {([["productivity", "Para mejorar tu productividad"], ["quality", "Para mejorar tu calidad"]] as const).map(([goal, title]) => {
          const items = advice.filter((item) => item.goal === goal);
          return (
            <section className="card" key={goal} aria-labelledby={"advice-" + goal}>
              <h2 id={"advice-" + goal}>{title}</h2>
              {items.length ? <ol>{items.map(renderAdvice)}</ol> : <p className="ai-empty">{goal === "quality" ? "No hay entregas recientes sin revisar ni procesos pendientes de mejora." : "Con más días registrados, Pulso podrá decirte qué cambiar primero."}</p>}
            </section>
          );
        })}
      </div>

      <AIPanel kind="system" cacheKey="system:model" title="Análisis sistémico con IA" auto
        description="ChatGPT une este modelo con tus tareas, tu bienestar y tu contexto para encontrar ciclos y experimentos que las reglas no ven."
        build={() => ({ ...systemPayload(systemSample(recentTasks), recentTasks.length, "abiertas y terminadas en 30 días", now), modeloDinamico: dynamicsPayload(model), cuellosDeBotella: bottlenecksPayload(blocked), reprocesos: reworksPayload(redone), patrones: patternsBrief(findings) })}
        signature={JSON.stringify(recentTasks.map((task) => [task.id, task.title, statusKey(task), task.goal, task.effort, task.client]))}
        tasks={tasks} now={now} open={open} minutesLabel="Tiempo sugerido" empty={recentTasks.length ? undefined : "Añade tareas para analizar cómo se relacionan."} />

      <SavedAnalyses analyses={analyses} add={add} openTitles={openTitles} remove={removeAnalysis} />

      <section className="card" aria-labelledby="known-heading">
        <h2 id="known-heading">Lo que Pulso sabe de ti</h2>
        <div className="dynamics-known">
          <div>
            <h3>Tu ritmo (30 días)</h3>
            {rhythm.totalMinutes >= 1 ? <ul>
              <li>{durationLabel(Math.round(rhythm.totalMinutes))} cronometradas en {rhythm.activeDays} {rhythm.activeDays === 1 ? "día" : "días"}</li>
              {rhythm.bestHour !== null && <li>Trabajas más hacia las {clockTime(fromLocalTime("2026-01-01") + rhythm.bestHour * 60 * minute)}</li>}
              {rhythm.bestWeekday && <li>Tu día con más trabajo: {rhythm.bestWeekday.label.toLocaleLowerCase("es")}</li>}
              {rhythm.estimate && rhythm.estimate.tasks >= 5 && <li>Tus tareas duran {(Math.round(rhythm.estimate.ratio * 10) / 10).toLocaleString("es-CO")} veces lo previsto</li>}
            </ul> : <p>Usa el cronómetro para conocer tu ritmo.</p>}
          </div>
          <div>
            <h3>Tus hábitos</h3>
            {habits.length ? <ul>{habits.map((factor) => <li key={factor.id}>{factor.label}: {(Math.round(factor.frequency!.recentPerWeek * 10) / 10).toLocaleString("es-CO")} por semana{factor.main && " · " + effectLabels[factor.main].toLocaleLowerCase("es") + " " + changeLabel(factor.effects[factor.main]!)}</li>)}</ul>
              : <p>Registra ejercicio, descanso o lectura como tareas personales.</p>}
          </div>
          <div>
            <h3>Tus clientes (30 días)</h3>
            {clients.length ? <ul>{clients.map(([key, minutes]) => <li key={key}>{tasks.find((task) => task.client?.trim().toLocaleLowerCase("es") === key)?.client ?? key}: {durationLabel(Math.round(minutes))}</li>)}</ul> : <p>Sin tiempo registrado por cliente.</p>}
          </div>
          {areas.map(({ area, items }) => <div key={area}><h3>{memoryAreaLabels[area]}</h3><ul>{items.map(({ id, text }) => <li key={id}>{text}</li>)}</ul></div>)}
          {context && <div><h3>Tu contexto</h3><p className="dynamics-context">{context}</p></div>}
        </div>
        <p className="dynamics-note">{areas.length ? "" : "Cuéntale a Pulso en el chat quién eres, qué te importa y cómo trabajas: aquí verás lo que aprende. "}
          <a className="link-button" href="#bienestar">Corregir lo que sabe</a>{" · "}<a className="link-button" href="#analisis">Editar mi contexto</a></p>
      </section>
    </div>
  );
}
