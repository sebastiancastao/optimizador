"use client";

import { AlertTriangle, Check, ChevronDown, Compass, Dices, Pencil, Plus, Shuffle, Swords, Target, Trash2, Waves } from "lucide-react";
import { type FormEvent, type PointerEvent, useMemo, useState } from "react";
import { butterfly, type LoadDynamics, loadDynamics, MIN_WEEKS, regimeLabels, regimeOf } from "./chaos";
import { newRecordId } from "./checkins";
import { type StudySuggestion, topicsForStrategy } from "./knowledge";
import { type KnowledgeActions, StudyCard } from "./knowledge-view";
import { livePlans, type Plans, plansLimits, type Progress, type Strategy } from "./plans";
import { chance, type Band, horizonLabels, horizonOf, MAX_MONTHS, measure, PATHS, percent, readStrategy, type StrategyReading, weightsOf } from "./strategy";
import { dayKey, fromLocalTime, type Task, type TaskFields } from "./tasks";

const compact = new Intl.NumberFormat("es-CO", { notation: "compact", maximumFractionDigits: 1 });
const plain = new Intl.NumberFormat("es-CO", { maximumFractionDigits: 1 });
const show = (value: number) => (Math.abs(value) >= 100_000 ? compact : plain).format(value);
const signed = (value: number) => (value > 0 ? "+" : "") + show(value);
const monthYear = new Intl.DateTimeFormat("es-CO", { timeZone: "America/Bogota", month: "short", year: "numeric" });
const regimeTone = { smooth: "good", damped: "good", cycles: "fair", chaos: "bad" } as const;

// ---------- Charts ----------

/** Where the metric can go: the middle future and the range that holds 8 of every 10. */
function FanChart({ bands, target, metric, now, months }: { bands: Band[]; target: number; metric: string; now: number; months: number }) {
  const [active, setActive] = useState<number | null>(null);
  const values = [target, ...bands.flatMap(({ low, high }) => [low, high])];
  const [min, max] = [Math.min(...values), Math.max(...values)];
  const room = (max - min || 1) * 0.06;
  const x = (index: number) => index / (bands.length - 1) * 1000;
  const y = (value: number) => 200 - (value - min + room) / (max - min + 2 * room) * 200;
  const line = (key: keyof Band) => bands.map((band, index) => (index ? "L" : "M") + x(index) + " " + y(band[key])).join("");
  const area = line("high") + bands.map((_, index) => bands.length - 1 - index).map((index) => "L" + x(index) + " " + y(bands[index].low)).join("") + "Z";
  const shown = active ?? months;
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    setActive(Math.round(Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) * (bands.length - 1)));
  };
  return (
    <figure className="fan">
      <p className="history-readout" aria-live="polite"><strong>{shown === 0 ? "Hoy" : "En " + shown + (shown === 1 ? " mes" : " meses") + " · " + monthYear.format(now + shown * 30.44 * 86_400_000)}</strong>
        <span>Mitad de los futuros por encima de {show(bands[shown].middle)}{metric && " " + metric}. 8 de cada 10 entre {show(bands[shown].low)} y {show(bands[shown].high)}.</span></p>
      <div className="fan-plot" onPointerMove={move} onPointerDown={move} onPointerLeave={() => setActive(null)} role="slider" tabIndex={0} aria-label="Mes de la simulación" aria-valuemin={0} aria-valuemax={months} aria-valuenow={shown}
        onKeyDown={(event) => { const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key]; if (step) { event.preventDefault(); setActive(Math.min(months, Math.max(0, shown + step))); } }}>
        <svg viewBox="0 0 1000 200" preserveAspectRatio="none" aria-hidden="true">
          <path className="fan-area" d={area} /><path className="fan-line" d={line("middle")} />
          <line className="fan-target" x1="0" x2="1000" y1={y(target)} y2={y(target)} />
          {active !== null && <line className="fan-cursor" x1={x(active)} x2={x(active)} y1="0" y2="200" />}
        </svg>
        <span className="fan-label" style={{ top: y(target) / 2 + "%" }}>Meta {show(target)}</span>
        <i className="history-dot active" style={{ left: x(shown) / 10 + "%", top: y(bands[shown].middle) / 2 + "%" }} />
      </div>
      <figcaption><span>Hoy</span><span>{months} {months === 1 ? "mes" : "meses"}</span></figcaption>
    </figure>
  );
}

function Butterfly({ reaction }: { reaction: number }) {
  const { first, second, apart } = useMemo(() => butterfly(reaction), [reaction]);
  const top = Math.max(1.5, ...first, ...second);
  const line = (values: number[]) => values.map((value, index) => (index ? "L" : "M") + index / (values.length - 1) * 1000 + " " + (120 - value / top * 115)).join("");
  return (
    <figure className="butterfly">
      <svg viewBox="0 0 1000 120" preserveAspectRatio="none" role="img" aria-label={"Dos semanas iniciales casi iguales, seguidas durante " + first.length + " semanas"}>
        <line x1="0" x2="1000" y1={120 - 115 / top} y2={120 - 115 / top} /><path className="one" d={line(first)} /><path className="two" d={line(second)} />
      </svg>
      <figcaption><span><i className="one" />Una semana normal</span><span><i className="two" />La misma, con 1 % más de carga</span></figcaption>
      <p>{apart === null ? "Las dos líneas siguen juntas: un cambio pequeño no altera tu rumbo, así que puedes planear a varios meses." : "Se separan en la semana " + apart + ": más allá de ahí no sirve planear tu carga con detalle."}</p>
    </figure>
  );
}

// ---------- Your load ----------

function LoadCard({ load }: { load: LoadDynamics }) {
  const weeks = load.weeks.slice(-16);
  const top = Math.max(1, ...weeks.map(({ hours }) => hours));
  const missing = MIN_WEEKS - 1 - load.pairs;
  return (
    <section className="card" aria-labelledby="load-heading">
      <div className="system-insights-heading">
        <span className="icon-tile indigo"><Waves size={18} /></span>
        <div><h2 id="load-heading">El ritmo de tu carga</h2><p>Teoría del caos aplicada a tus semanas de trabajo: cómo responde cada una a la anterior.</p></div>
      </div>
      {weeks.length > 0 && (
        <div className="week-bars" role="img" aria-label={"Horas de trabajo por semana: " + weeks.map(({ hours }) => plain.format(hours)).join(", ")}>
          {weeks.map(({ start, hours }) => <span key={start} title={"Semana del " + Number(start.slice(8)) + "/" + Number(start.slice(5, 7)) + ": " + plain.format(hours) + " h"}><b style={{ height: Math.max(1, hours / top * 100) + "%" }} /></span>)}
        </div>
      )}
      {weeks.length > 0 && <p className="ai-footnote">Horas por semana; la más alta, {plain.format(top)} h.</p>}
      {load.reaction === null || load.regime === null ? (
        <p className="ai-empty">{missing > 0 ? "Faltan " + missing + (missing === 1 ? " semana seguida" : " semanas seguidas") + " con cronómetro para medir tu reacción. Mientras tanto, las estrategias suponen una carga estable."
          : "Tus semanas no muestran un nivel al que tiendan a volver, así que todavía no se puede medir tu reacción."}</p>
      ) : (
        <>
          <p className="dynamics-lead"><Shuffle size={17} aria-hidden="true" /><span><strong className={"regime " + regimeTone[load.regime]}>{regimeLabels[load.regime]}.</strong>{" "}
            {{ smooth: "Tras una semana fuerte o floja vuelves poco a poco a tus " + plain.format(load.usual!) + " h habituales.", damped: "Compensas cada semana fuerte con una floja, pero el vaivén se apaga alrededor de " + plain.format(load.usual!) + " h.",
              cycles: "Alternas semanas de sobrecarga y de frenazo sin asentarte. Limitar tu semana más fuerte cortaría el ciclo.", chaos: "Reaccionas tan fuerte a cada semana que la siguiente es casi impredecible. Un tope semanal de horas te devolvería el control." }[load.regime]}</span></p>
          <Butterfly reaction={load.reaction} />
          <p className="ai-footnote">Reacción medida: {load.reaction.toFixed(2).replace(".", ",")} (entre {load.low.toFixed(1).replace(".", ",")} y {load.high.toFixed(1).replace(".", ",")}, con {load.pairs} pares de semanas). Hasta 2 se estabiliza; desde 2,7 hay caos.{" "}
            {regimeOf(load.low) !== regimeOf(load.high) && "El margen abarca varios comportamientos: tómalo como una pista."}</p>
        </>
      )}
    </section>
  );
}

// ---------- One strategy ----------

function StrategyDetail({ strategy, reading, now, add, added }: {
  strategy: Strategy; reading: StrategyReading; now: number; add: (fields: TaskFields) => void; added: (title: string) => boolean;
}) {
  const { game, forecast, choice, threat, milestones, warnings, measured } = reading;
  const [picked, setPicked] = useState<number | null>(null);
  const option = Math.min(picked ?? choice?.option ?? 0, strategy.options.length - 1);
  if (!forecast || !choice) return <p className="ai-empty">La fecha límite ya pasó. Edita la estrategia para darle una nueva fecha y volver a simular.</p>;
  const chosen = strategy.options[choice.option].name;
  const first = (chosen + ": primer paso").slice(0, 100);
  const weights = weightsOf(strategy);
  const mixed = game.mix.filter((share) => share >= 0.05).length > 1;
  return (
    <>
      <div className="dynamics-lead"><Target size={17} aria-hidden="true" /><div>
        <strong>{strategy.options.length > 1 ? "Sigue «" + chosen + "»" : "«" + chosen + "»"}: {chance(forecast.outcomes[choice.option].success)} de llegar a tiempo.</strong>
        {choice.reasons.length > 0 && <span> {choice.reasons.join(" ")}</span>}
        {threat && threat.success < forecast.outcomes[choice.option].success - 0.03 && <span> Lo que más la amenaza es «{strategy.scenarios[threat.scenario].name}»: si durara todo el plazo, bajaría a {chance(threat.success)}.</span>}
      </div></div>
      {warnings.map((text) => <p key={text} className="history-warning"><AlertTriangle size={15} aria-hidden="true" /> {text}</p>)}

      <h3><Dices size={16} aria-hidden="true" />Montecarlo: {PATHS.toLocaleString("es-CO")} futuros por opción</h3>
      <div className="option-bars" role="group" aria-label="Probabilidad de llegar a la meta por opción">
        {strategy.options.map(({ name }, index) => (
          <button key={index} aria-pressed={index === option} onClick={() => setPicked(index)}>
            <span>{name}{index === choice.option && strategy.options.length > 1 && <small><Check size={12} aria-hidden="true" />Recomendada</small>}</span>
            <span className="dimension-bar" aria-hidden="true"><i style={{ width: forecast.outcomes[index].success * 100 + "%" }} /></span><strong>{percent(forecast.outcomes[index].success)}</strong>
          </button>
        ))}
      </div>
      <FanChart key={option} bands={forecast.outcomes[option].bands} target={strategy.target} metric={strategy.metric} now={now} months={forecast.months} />
      <p className="ai-footnote">«{strategy.options[option].name}»: {percent(forecast.outcomes[option].setback)} de acabar peor que hoy. Variación por azar de {show(forecast.volatility)} al mes ({{ progress: "medida en tu avance", yours: "la que indicaste", assumed: "supuesta hasta que registres 4 avances" }[forecast.volatilitySource]}).
        {" "}Reacción {forecast.reaction.toFixed(1).replace(".", ",")} ({{ weeks: "medida en tus semanas", yours: "la que indicaste", assumed: "supuesta" }[forecast.reactionSource]}): llega el {percent(forecast.efficiency)} de tu esfuerzo.</p>

      <h3><Swords size={16} aria-hidden="true" />Teoría de juegos: tú frente a lo que pueda pasar</h3>
      <div className="wellbeing-scroll"><table className="game-table">
        <thead><tr><th scope="col">Cambio al mes</th>{strategy.scenarios.map(({ name }, index) => <th scope="col" key={index}>{name}<small>{percent(weights[index])}</small></th>)}<th scope="col">Esperado</th><th scope="col">Lo que podrías lamentar</th></tr></thead>
        <tbody>{strategy.options.map(({ name }, row) => (
          <tr key={row} className={row === choice.option ? "chosen" : undefined}><th scope="row">{name}</th>
            {strategy.effects[row].map((value, column) => <td key={column} className={game.gains[row][column] < 0 ? "loss" : undefined}>{signed(value)}{game.equilibria.some(([a, b]) => a === row && b === column) && <small>Equilibrio</small>}</td>)}
            <td>{signed(game.expected[row] * Math.sign(strategy.target - strategy.start))}</td><td>{show(game.regret[row])}</td></tr>
        ))}</tbody>
      </table></div>
      <ul className="dynamics-reading">
        {strategy.options.length > 1 && <li><strong>Mejor en promedio:</strong> {strategy.options[game.bestExpected].name}. <strong>Mejor en el peor caso:</strong> {strategy.options[game.safest].name}.</li>}
        {mixed && <li><strong>Para protegerte:</strong> reparte tu esfuerzo {game.mix.flatMap((share, index) => share >= 0.05 ? [percent(share) + " en " + strategy.options[index].name] : []).join(", ")}. Ninguna opción sola aguanta tan bien todos los escenarios.</li>}
        {strategy.rival && (game.equilibria.length ? <li><strong>Equilibrio de Nash:</strong> {game.equilibria.map(([a, b]) => strategy.options[a].name + " / " + strategy.scenarios[b].name).join("; ")}. Ahí nadie gana cambiando solo.</li>
          : <li><strong>Sin equilibrio estable:</strong> la otra parte siempre querrá responder a tu jugada, así que no seas predecible.</li>)}
      </ul>

      <h3><Compass size={16} aria-hidden="true" />Hitos para saber si vas bien</h3>
      <div className="wellbeing-scroll"><table className="game-table">
        <thead><tr><th scope="col">Fecha</th><th scope="col">Deberías ir por</th><th scope="col">Cambia de plan si estás {strategy.target > strategy.start ? "por debajo de" : "por encima de"}</th></tr></thead>
        <tbody>{milestones.map(({ month, at, expected, minimum }) => <tr key={month}><th scope="row">{monthYear.format(at)}</th><td>{show(expected)}</td><td>{show(minimum)}</td></tr>)}</tbody>
      </table></div>
      <button className="button secondary" disabled={added(first)} onClick={() => add({
        title: first, client: null, category: "planning", description: "Estrategia: " + strategy.name + ".", goal: null, effort: 45, recurring: false, execution: "personal", plannedStart: null, subtasks: [], quality: null, reward: "auto",
      })}>{added(first) ? <><Check size={14} aria-hidden="true" />Añadida</> : <><Plus size={14} aria-hidden="true" />Añadir el primer paso a mis tareas</>}</button>
      <p className="ai-footnote">La simulación solo sabe lo que tú le dices: sirve para comparar opciones y ver riesgos, no para adivinar. {measured.count < 4 && "Registra tu avance cada mes para que use tus datos reales."}</p>
    </>
  );
}

function ProgressForm({ strategy, progress, save, remove }: { strategy: Strategy; progress: Progress[]; save: (value: number) => void; remove: (id: string) => void }) {
  const [value, setValue] = useState("");
  const mine = progress.filter(({ strategyId }) => strategyId === strategy.id).sort((a, b) => b.at - a.at);
  return (
    <div className="progress-form">
      <form onSubmit={(event) => { event.preventDefault(); if (value === "") return; save(Number(value)); setValue(""); }}>
        <label>¿Cuánto llevas hoy?{strategy.metric && " (" + strategy.metric + ")"}<input type="number" step="any" required value={value} onChange={(event) => setValue(event.target.value)} placeholder={show(measure(strategy, progress).value)} /></label>
        <button className="button secondary" type="submit">Registrar avance</button>
      </form>
      {mine.length > 0 && <details><summary>Ver {mine.length === 1 ? "el avance registrado" : "los " + mine.length + " avances"}</summary><ul>{mine.map(({ id, at, value: amount }) => (
        <li key={id}><time>{dayKey(at)}</time><span>{show(amount)}</span><button className="icon-button" aria-label={"Borrar el avance del " + dayKey(at)} onClick={() => remove(id)}><Trash2 size={15} /></button></li>
      ))}</ul></details>}
    </div>
  );
}

// ---------- Form ----------

type Draft = {
  name: string; metric: string; start: string; target: string; deadline: string; options: string[]; scenarios: { name: string; weight: string }[]; effects: string[][]; rival: string[][]; hasRival: boolean;
  persistence: string; volatility: string; shockRate: string; shockSize: string; reaction: string; note: string;
};
type Template = { label: string; name: string; metric: string; options: string[]; scenarios: string[] };
const templates: Template[] = [
  { label: "Subir ingresos", name: "Subir mis ingresos", metric: "al mes", options: ["Conseguir clientes nuevos", "Vender más a los actuales", "Subir precios"], scenarios: ["Mercado normal", "Se va un cliente grande", "La competencia baja precios"] },
  { label: "Trabajar menos", name: "Trabajar menos horas", metric: "horas por semana", options: ["Delegar a agentes de IA", "Soltar lo que menos aporta", "Crear plantillas"], scenarios: ["Semanas normales", "Llega un pico de trabajo"] },
  { label: "Lanzar algo propio", name: "Hacer crecer mi proyecto", metric: "clientes", options: ["Lanzar pronto y ajustar", "Validar antes de construir", "Buscar un socio"], scenarios: ["Interés normal", "Poco interés", "Aparece un competidor"] },
];
const grid = (rows: number, columns: number, from: string[][] = []) => Array.from({ length: rows }, (_, row) => Array.from({ length: columns }, (__, column) => from[row]?.[column] ?? ""));
const emptyDraft: Draft = {
  name: "", metric: "", start: "", target: "", deadline: "", options: ["", ""], scenarios: [{ name: "Todo sigue igual", weight: "60" }, { name: "", weight: "40" }], effects: grid(2, 2), rival: grid(2, 2), hasRival: false,
  persistence: "0.6", volatility: "", shockRate: "", shockSize: "", reaction: "", note: "",
};
const draftOf = (item: Strategy): Draft => ({
  name: item.name, metric: item.metric, start: String(item.start), target: String(item.target), deadline: dayKey(item.deadline), options: item.options.map(({ name }) => name), scenarios: item.scenarios.map(({ name, weight }) => ({ name, weight: String(weight) })),
  effects: item.effects.map((row) => row.map(String)), rival: item.rival?.map((row) => row.map(String)) ?? grid(item.options.length, item.scenarios.length), hasRival: item.rival !== null, persistence: String(item.persistence),
  volatility: item.volatility === null ? "" : String(item.volatility), shockRate: item.shockRate ? String(item.shockRate) : "", shockSize: item.shockSize ? String(item.shockSize) : "", reaction: item.reaction === null ? "" : String(item.reaction), note: item.note,
});
/** A select keeps a value saved from Claude that is not one of its choices. */
const withSaved = (choices: [string, string][], value: string) => choices.some(([id]) => id === value) ? choices : [...choices, [value, "Personalizado (" + value + ")"] as [string, string]];

function StrategyForm({ strategy, now, save, close }: { strategy?: Strategy; now: number; save: (strategy: Strategy) => void; close: () => void }) {
  const [draft, setDraft] = useState<Draft>(() => strategy ? draftOf(strategy) : emptyDraft);
  const [error, setError] = useState("");
  const set = (change: Partial<Draft>) => setDraft((current) => ({ ...current, ...change }));
  const replace = <T,>(list: T[], index: number, value: T) => list.map((item, position) => position === index ? value : item);
  const cell = (key: "effects" | "rival", row: number, column: number, value: string) => set({ [key]: replace(draft[key], row, replace(draft[key][row], column, value)) });
  const without = <T,>(list: T[], index: number) => list.filter((_, position) => position !== index);
  const addOption = () => set({ options: [...draft.options, ""], effects: grid(draft.options.length + 1, draft.scenarios.length, draft.effects), rival: grid(draft.options.length + 1, draft.scenarios.length, draft.rival) });
  const addScenario = () => set({ scenarios: [...draft.scenarios, { name: "", weight: "20" }], effects: grid(draft.options.length, draft.scenarios.length + 1, draft.effects), rival: grid(draft.options.length, draft.scenarios.length + 1, draft.rival) });
  const apply = ({ name, metric, options, scenarios }: Template) => set({
    name, metric, options, scenarios: scenarios.map((item, index) => ({ name: item, weight: index ? "20" : "60" })), effects: grid(options.length, scenarios.length), rival: grid(options.length, scenarios.length), hasRival: false,
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    const [start, target, deadline] = [Number(draft.start), Number(draft.target), fromLocalTime(draft.deadline, "23:59")];
    if (start === target) return setError("La meta debe ser distinta de donde estás hoy.");
    if (!(deadline > now)) return setError("La fecha límite debe ser futura.");
    const id = strategy?.id ?? newRecordId();
    save({
      id, name: draft.name.trim(), metric: draft.metric.trim(), start, target, startedAt: strategy?.startedAt ?? now, deadline, options: draft.options.map((name) => ({ name: name.trim() })),
      scenarios: draft.scenarios.map(({ name, weight }) => ({ name: name.trim(), weight: Number(weight) })), effects: draft.effects.map((row) => row.map(Number)), rival: draft.hasRival ? draft.rival.map((row) => row.map(Number)) : null,
      persistence: Number(draft.persistence), volatility: draft.volatility === "" ? null : Number(draft.volatility), shockRate: Number(draft.shockRate), shockSize: Number(draft.shockSize), reaction: draft.reaction === "" ? null : Number(draft.reaction),
      note: draft.note.trim(), updatedAt: Math.max(Date.now(), (strategy?.updatedAt ?? 0) + 1),
    });
  }

  const table = (key: "effects" | "rival", caption: string) => (
    <div className="wellbeing-scroll"><table className="effect-grid"><caption>{caption}</caption>
      <thead><tr><td />{draft.scenarios.map(({ name }, column) => <th scope="col" key={column}>{name || "Escenario " + (column + 1)}</th>)}</tr></thead>
      <tbody>{draft.options.map((name, row) => <tr key={row}><th scope="row">{name || "Opción " + (row + 1)}</th>{draft.scenarios.map((scenario, column) => (
        <td key={column}><input type="number" step="any" required value={draft[key][row][column]} onChange={(event) => cell(key, row, column, event.target.value)} aria-label={(name || "Opción " + (row + 1)) + " si " + (scenario.name || "escenario " + (column + 1))} placeholder="0" /></td>
      ))}</tr>)}</tbody></table></div>
  );
  return (
    <form className="card task-form strategy-form" onSubmit={submit} aria-labelledby="strategy-form-heading">
      <h2 id="strategy-form-heading">{strategy ? "Editar estrategia" : "Nueva estrategia"}</h2>
      {!strategy && <div className="chat-suggestions"><span>Empieza con:</span>{templates.map((template) => <button type="button" key={template.label} onClick={() => apply(template)}>{template.label}</button>)}</div>}
      <label>¿Qué quieres lograr?<input required pattern=".*\S.*" maxLength={plansLimits.name} value={draft.name} onChange={(event) => set({ name: event.target.value })} placeholder="Ej.: subir mis ingresos" /></label>
      <div className="strategy-numbers">
        <label>Se mide en<input maxLength={plansLimits.metric} value={draft.metric} onChange={(event) => set({ metric: event.target.value })} placeholder="millones al mes" /></label>
        <label>{strategy ? "Valor inicial" : "Hoy estás en"}<input type="number" step="any" required value={draft.start} onChange={(event) => set({ start: event.target.value })} /></label>
        <label>Quieres llegar a<input type="number" step="any" required value={draft.target} onChange={(event) => set({ target: event.target.value })} /></label>
        <label>Para el<input type="date" required value={draft.deadline} min={dayKey(now + 86_400_000)} onChange={(event) => set({ deadline: event.target.value })} /></label>
      </div>
      <p className="form-hint">Hasta 12 meses es mediano plazo; más, largo plazo. Se simulan hasta {MAX_MONTHS} meses.</p>
      <fieldset><legend>Tus opciones: qué puedes hacer</legend>
        {draft.options.map((name, index) => <div className="choice-row" key={index}><input required pattern=".*\S.*" maxLength={plansLimits.choice} value={name} onChange={(event) => set({ options: replace(draft.options, index, event.target.value) })} aria-label={"Opción " + (index + 1)} placeholder={"Opción " + (index + 1)} />
          {draft.options.length > 1 && <button type="button" className="icon-button" aria-label={"Quitar la opción " + (index + 1)} onClick={() => set({ options: without(draft.options, index), effects: without(draft.effects, index), rival: without(draft.rival, index) })}><Trash2 size={15} /></button>}</div>)}
        {draft.options.length < plansLimits.choices && <button type="button" className="link-button" onClick={addOption}><Plus size={13} aria-hidden="true" />Otra opción</button>}
      </fieldset>
      <fieldset><legend>Los escenarios: qué puede pasar que no controlas</legend>
        {draft.scenarios.map(({ name, weight }, index) => <div className="choice-row" key={index}><input required pattern=".*\S.*" maxLength={plansLimits.choice} value={name} onChange={(event) => set({ scenarios: replace(draft.scenarios, index, { name: event.target.value, weight }) })} aria-label={"Escenario " + (index + 1)} placeholder={"Escenario " + (index + 1)} />
          <input className="weight" type="number" min={0} max={100} required value={weight} onChange={(event) => set({ scenarios: replace(draft.scenarios, index, { name, weight: event.target.value }) })} aria-label={"Peso del escenario " + (index + 1)} title="Qué tan probable es frente a los demás" />
          {draft.scenarios.length > 1 && <button type="button" className="icon-button" aria-label={"Quitar el escenario " + (index + 1)} onClick={() => set({ scenarios: without(draft.scenarios, index), effects: draft.effects.map((row) => without(row, index)), rival: draft.rival.map((row) => without(row, index)) })}><Trash2 size={15} /></button>}</div>)}
        {draft.scenarios.length < plansLimits.choices && <button type="button" className="link-button" onClick={addScenario}><Plus size={13} aria-hidden="true" />Otro escenario</button>}
        <p className="form-hint">El número es qué tan probable es cada uno frente a los demás.</p>
      </fieldset>
      {table("effects", "¿Cuánto cambiaría la medida cada mes? Usa un número negativo si baja.")}
      <label className="checkbox-field"><input type="checkbox" checked={draft.hasRival} onChange={(event) => set({ hasRival: event.target.checked })} />Los escenarios son decisiones de otra persona o empresa</label>
      {draft.hasRival && table("rival", "¿Cuánto gana la otra parte en cada caso? Basta una escala del 0 al 10.")}
      <details><summary>Ajustes de la simulación</summary><div className="strategy-numbers">
        <label>Un escenario suele durar<select value={draft.persistence} onChange={(event) => set({ persistence: event.target.value })}>{withSaved([["0", "Un mes"], ["0.6", "Unos 2 o 3 meses"], ["0.9", "Casi un año"]], draft.persistence).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
        <label>Variación por azar al mes<input type="number" min={0} step="any" value={draft.volatility} onChange={(event) => set({ volatility: event.target.value })} placeholder="Automática" /></label>
        <label>Golpes al año<input type="number" min={0} max={24} step="any" value={draft.shockRate} onChange={(event) => set({ shockRate: event.target.value })} placeholder="0" /></label>
        <label>Lo que te quita cada golpe<input type="number" min={0} step="any" value={draft.shockSize} onChange={(event) => set({ shockSize: event.target.value })} placeholder="0" /></label>
        <label>Si algo se desvía, cambias el plan<select value={draft.reaction} onChange={(event) => set({ reaction: event.target.value })}>{withSaved([["", "Medirlo de mis semanas"], ["0.8", "Poco"], ["1.8", "Bastante"], ["2.4", "Mucho"], ["3", "Por completo"]], draft.reaction).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
      </div></details>
      <label>Nota <span className="optional">(opcional)</span><textarea rows={2} maxLength={plansLimits.note} value={draft.note} onChange={(event) => set({ note: event.target.value })} /></label>
      {error && <p className="ai-error" role="alert">{error}</p>}
      <div className="dialog-footer"><button type="button" className="button secondary" onClick={close}>Cancelar</button><button type="submit" className="button primary">Guardar y simular</button></div>
    </form>
  );
}

// ---------- View ----------

export default function StrategyView({ tasks, plans, now, saveStrategy, saveProgress, remove, add, study, saveTopic }: {
  tasks: Task[]; plans: Plans | undefined; now: number; saveStrategy: (strategy: Strategy) => void; saveProgress: (progress: Progress) => void;
  remove: (kind: "strategies" | "progress", id: string) => void; add: (fields: TaskFields) => void;
  study: StudySuggestion[]; saveTopic: KnowledgeActions["save"];
}) {
  const strategies = useMemo(() => livePlans(plans, "strategies"), [plans]);
  const progress = useMemo(() => livePlans(plans, "progress"), [plans]);
  const today = dayKey(now);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const load = useMemo(() => loadDynamics(tasks, now), [tasks, today]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [form, setForm] = useState<{ id?: string } | null>(null);
  const selected = strategies.find(({ id }) => id === openId) ?? strategies.at(-1);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reading = useMemo(() => selected ? readStrategy(selected, progress, load, now) : null, [selected, progress, load, today]);
  const skills = selected && topicsForStrategy([selected.name, selected.metric, selected.note, ...selected.options.map(({ name }) => name)].join(" "), study);
  const openTitles = new Set(tasks.filter(({ finishedAt }) => finishedAt === null).map(({ title }) => title));
  const editing = form?.id ? strategies.find(({ id }) => id === form.id) : undefined;
  return (
    <div className="wellbeing system-view strategy-view">
      {form ? <StrategyForm key={form.id ?? "new"} strategy={editing} now={now} close={() => setForm(null)} save={(strategy) => { saveStrategy(strategy); setOpenId(strategy.id); setForm(null); }} />
        : <button className="button primary strategy-new" onClick={() => setForm({})}><Plus size={17} />Nueva estrategia</button>}
      {!strategies.length && !form && <section className="card"><h2>Decide a varios meses con números</h2>
        <p className="ai-empty">Di dónde estás, a dónde quieres llegar, qué puedes hacer y qué puede pasar. Pulso simula miles de futuros y te dice qué opción llega más veces, cuál aguanta mejor los golpes y cuándo cambiar de plan.</p></section>}
      {(["medium", "long"] as const).map((horizon) => {
        const items = strategies.filter((strategy) => horizonOf(strategy) === horizon);
        return items.length > 0 && (
          <section key={horizon} className="strategy-group" aria-labelledby={"horizon-" + horizon}><h2 id={"horizon-" + horizon}>{horizonLabels[horizon]}</h2>
            {items.map((strategy) => {
              const current = measure(strategy, progress);
              const done = Math.min(1, Math.max(0, (current.value - strategy.start) / (strategy.target - strategy.start)));
              const isOpen = selected?.id === strategy.id;
              return (
                <article key={strategy.id} className="card strategy-card">
                  <header>
                    <button className="strategy-title" aria-expanded={isOpen} onClick={() => setOpenId(strategy.id)}><ChevronDown size={17} aria-hidden="true" /><span><strong>{strategy.name}</strong>
                      <small>{show(current.value)} de {show(strategy.target)} {strategy.metric} · {monthYear.format(strategy.deadline)}</small></span></button>
                    <span className="dimension-bar" role="img" aria-label={"Avance: " + percent(done)}><i style={{ width: done * 100 + "%" }} /></span><strong>{percent(done)}</strong>
                    <button className="icon-button" aria-label={"Editar " + strategy.name} onClick={() => { setForm({ id: strategy.id }); window.scrollTo({ top: 0 }); }}><Pencil size={16} /></button>
                    <button className="icon-button" aria-label={"Eliminar " + strategy.name} onClick={() => remove("strategies", strategy.id)}><Trash2 size={16} /></button>
                  </header>
                  {isOpen && reading && <div className="strategy-body">{strategy.note && <p className="dynamics-note">{strategy.note}</p>}
                    <StrategyDetail key={strategy.id} strategy={strategy} reading={reading} now={now} add={add} added={(title) => openTitles.has(title)} />
                    <ProgressForm strategy={strategy} progress={progress} remove={(id) => remove("progress", id)} save={(value) => { const at = Date.now(); saveProgress({ id: newRecordId(), strategyId: strategy.id, at, value, updatedAt: at }); }} /></div>}
                </article>
              );
            })}
          </section>
        );
      })}
      {selected && skills && <StudyCard title={"Qué aprender para «" + selected.name + "»"} items={skills.items} save={saveTopic}
        note={skills.related ? "Conocimientos del tipo de trabajo que nombra esta estrategia. La simulación no los cuenta: si cambian tu ritmo, se verá en tu avance." : "Nada en esta estrategia apunta a un tema concreto, así que son los que más te convienen en general."} />}
      <LoadCard load={load} />
    </div>
  );
}
