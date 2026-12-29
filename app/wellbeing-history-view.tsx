"use client";

import { CalendarClock, ChevronLeft, ChevronRight, HeartPulse, Link2 } from "lucide-react";
import { type KeyboardEvent, type PointerEvent, useMemo, useState } from "react";
import type { Checkin, Memory } from "./checkins";
import { DAY, dayWord } from "./day";
import { clockTime, dayKey, durationLabel, goalLabel, type Task } from "./tasks";
import {
  dayDetail, dayRelations, doubtfulDays, FORGOTTEN_HOURS, type Indicator, indicatorLabels, indicators, INPUT_DAYS, inputEvents, type InputKind, inputLabels, inputSummary,
  MIN_DAYS, MIN_SAMPLES, momentRelations, type Outcome, outcomeLabels, type Relation, relationText, wellbeingDays,
} from "./wellbeing-history";

const number = (value: number | null) => value === null ? "—" : (Math.round(value * 10) / 10).toLocaleString("es-CO");
const shortDate = (date: string) => Number(date.slice(8)) + "/" + Number(date.slice(5, 7));
const count = (value: number, one: string, many: string) => value + " " + (value === 1 ? one : many);
const levels = indicators.filter((key) => key !== "sleep");

type Point = { x: number; label: string; values: Record<Indicator, number | null>; confirmed: boolean; extra: string; notes: string };
type Mode = "day" | "month" | "quarter" | "all";
const modes: { id: Mode; label: string; days: number | null }[] = [
  { id: "day", label: "Un día", days: 1 }, { id: "month", label: "30 días", days: 30 }, { id: "quarter", label: "90 días", days: 90 }, { id: "all", label: "Todo", days: null },
];

/** One indicator on its own scale. Marks are HTML so they stay round at any width. */
function Panel({ name, unit, points, min, max, active, join }: {
  name: Indicator; unit: string; points: Point[]; min: number; max: number; active: number; join: boolean;
}) {
  const known = points.filter(({ values }) => values[name] !== null);
  const y = (value: number) => 88 - (Math.min(max, Math.max(min, value)) - min) / (max - min) * 76;
  let pen = false;
  const path = points.map((point) => {
    const value = point.values[name];
    // A day without data is a gap; within a day, records that skip an indicator are not.
    if (value === null) { if (!join) pen = false; return ""; }
    const step = (pen ? "L" : "M") + point.x * 1000 + " " + y(value);
    pen = true;
    return step;
  }).join("");
  return (
    <>
      <div className="history-label"><strong>{indicatorLabels[name]}</strong>
        <small>{known.length ? "Promedio " + number(known.reduce((sum, { values }) => sum + values[name]!, 0) / known.length) + unit : "Sin registros"}</small></div>
      <div className="history-plot">
        <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
          {[min, (min + max) / 2, max].map((value) => <line key={value} x1="0" x2="1000" y1={y(value)} y2={y(value)} />)}
          <path d={path} />
        </svg>
        <span className="history-scale top">{max}{unit}</span><span className="history-scale bottom">{min}{unit}</span>
        {points.map((point, index) => point.values[name] !== null && (
          <i key={index} className={"history-dot" + (point.confirmed ? "" : " estimated") + (index === active ? " active" : "")} style={{ left: point.x * 100 + "%", top: y(point.values[name]!) + "%" }} />
        ))}
      </div>
    </>
  );
}

function HistoryCard({ tasks, checkins, now }: { tasks: Task[]; checkins: Checkin[]; now: number }) {
  const today = dayKey(now);
  const recorded = useMemo(() => [...new Set(checkins.map(({ at }) => dayKey(at)))].sort(), [checkins]);
  // With few days, a chart by day would be a couple of dots: the clock says more.
  const [chosen, setMode] = useState<Mode | null>(null);
  const mode = chosen ?? (recorded.length < 5 ? "day" : "month");
  const [picked, setPicked] = useState<string | null>(null);
  const date = picked ?? (recorded.includes(today) && checkins.filter(({ at }) => dayKey(at) === today).length >= 3 ? today : recorded.filter((day) => day < today).at(-1) ?? today);
  const [active, setActive] = useState<number | null>(null);
  const clock = Math.floor(now / 300_000);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const days = useMemo(() => mode === "day" ? [] : wellbeingDays(tasks, checkins, now, modes.find(({ id }) => id === mode)!.days), [tasks, checkins, mode, clock]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const detail = useMemo(() => dayDetail(tasks, checkins, date, now), [tasks, checkins, date, clock]);

  const place = (at: number) => (at - detail.start) / (detail.end - detail.start);
  const points: Point[] = mode === "day"
    ? detail.records.map((record) => ({ x: place(record.at), label: clockTime(record.at), values: record, confirmed: record.confirmed, extra: record.confirmed ? "" : "Cámara, sin confirmar", notes: record.note }))
    : days.map((day, index) => ({
      x: (index + .5) / days.length, label: shortDate(day.date), values: day.state, confirmed: day.state.confirmed > 0,
      extra: "Trabajo " + durationLabel(Math.round(day.work)) + " · " + count(day.finished, "tarea terminada", "tareas terminadas"), notes: day.notes.join(" "),
    }));
  const hasData = (point: Point) => indicators.some((key) => point.values[key] !== null) || Boolean(point.notes);
  const lastWithData = points.findLastIndex(hasData);
  const selected = active !== null && active < points.length ? active : lastWithData;
  const point = points[selected];
  const peak = Math.max(60, ...days.map(({ work }) => work));
  const most = Math.max(1, ...days.map(({ finished }) => finished));
  const position = recorded.indexOf(date);
  const previous = recorded.filter((day) => day < date).at(-1);
  const next = recorded.find((day) => day > date);
  const dayWork = detail.work.reduce((sum, { start, end }) => sum + (end - start) / 60_000, 0);
  const forgotten = mode === "day" ? detail.forgotten : null;
  const ticks = mode === "day"
    ? Array.from({ length: Math.round((detail.end - detail.start) / 3_600_000) + 1 }, (_, index) => detail.start + index * 3_600_000)
      .filter((_, index, all) => index % Math.ceil(all.length / 7) === 0).map((at) => ({ x: place(at), label: (new Date(at - 5 * 3_600_000).getUTCHours()) + ":00" }))
    : days.flatMap(({ date: day }, index) => index % Math.ceil(days.length / 6) === 0 ? [{ x: (index + .5) / days.length, label: shortDate(day) }] : []);

  function follow(event: PointerEvent<HTMLDivElement>) {
    const plot = event.currentTarget.querySelector(".history-plot")?.getBoundingClientRect();
    if (!plot || !points.length) return;
    const x = (event.clientX - plot.left) / plot.width;
    setActive(points.reduce((best, item, index) => Math.abs(item.x - x) < Math.abs(points[best].x - x) ? index : best, 0));
  }
  function step(event: KeyboardEvent) {
    const move = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key];
    if (!move || !points.length) return;
    event.preventDefault();
    setActive(Math.min(points.length - 1, Math.max(0, selected + move)));
  }
  const describe = (item: Point) => [item.label, ...indicators.flatMap((key) => item.values[key] === null ? [] : [indicatorLabels[key] + " " + number(item.values[key]) + (key === "sleep" ? " h" : "")]), item.extra].filter(Boolean).join(" · ");

  return (
    <section className="card history-card" aria-labelledby="history-heading">
      <div className="history-heading">
        <div><h2 id="history-heading"><HeartPulse size={18} aria-hidden="true" />Tu bienestar en el tiempo</h2>
          <p>{recorded.length ? "Hay registros de " + count(recorded.length, "día", "días") + ". Debajo ves tu trabajo en el mismo momento." : "Aún no hay registros. Empieza por decir cómo estás."}</p></div>
        <div className="range-filter" role="group" aria-label="Periodo del gráfico">
          {modes.map(({ id, label }) => <button key={id} aria-pressed={mode === id} onClick={() => { setMode(id); setActive(null); }}>{label}</button>)}
        </div>
      </div>
      {mode === "day" && (
        <div className="history-day">
          <button className="icon-button" aria-label="Día anterior con registros" disabled={!previous} onClick={() => { setPicked(previous!); setActive(null); }}><ChevronLeft size={18} /></button>
          <strong>{dayWord(date, now).replace(/^el /, "").replace(/^./, (letter) => letter.toLocaleUpperCase("es"))}</strong>
          <button className="icon-button" aria-label="Día siguiente con registros" disabled={!next} onClick={() => { setPicked(next!); setActive(null); }}><ChevronRight size={18} /></button>
          <span>{position >= 0 ? count(detail.records.length, "registro", "registros") : "Sin registros"}</span>
        </div>
      )}
      <p className="history-readout" aria-live="polite">{point && hasData(point) ? <><strong>{describe(point)}</strong>{point.notes && <span>{point.notes}</span>}</>
        : point ? <><strong>{point.label}</strong><span>Sin registros de bienestar. {point.extra}</span></> : "Sin registros en este día."}</p>
      <div className={"history-chart" + (points.length > 45 ? " dense" : "")} role="slider" tabIndex={0} aria-label={mode === "day" ? "Registro del día" : "Día del gráfico"} aria-valuemin={0} aria-valuemax={Math.max(0, points.length - 1)}
        aria-valuenow={Math.max(0, selected)} aria-valuetext={point ? describe(point) : "Sin registros"} onPointerMove={follow} onPointerDown={follow} onKeyDown={step}>
        {levels.map((key) => <Panel key={key} name={key} unit="" points={points} min={1} max={5} active={selected} join={mode === "day"} />)}
        {(mode !== "day" || points.some(({ values }) => values.sleep !== null)) && <Panel name="sleep" unit=" h" points={points} min={0} max={10} active={selected} join={mode === "day"} />}
        <div className="history-label work"><strong>Trabajo</strong><small>{mode === "day" ? durationLabel(Math.round(dayWork)) : "Máximo " + durationLabel(Math.round(Math.max(0, ...days.map(({ work }) => work))))}</small></div>
        <div className="history-plot work">
          {mode === "day" ? detail.work.map(({ start, end }) => <i key={start} className="history-band" title={clockTime(start) + "–" + clockTime(end)} style={{ left: place(start) * 100 + "%", width: (place(end) - place(start)) * 100 + "%" }} />)
            : days.map(({ date: day, work }, index) => work >= 1 && <i key={day} className={"history-bar" + (index === selected ? " active" : "")} style={{ left: index / days.length * 100 + "%", width: 100 / days.length + "%", height: work / peak * 88 + "%" }}><b /></i>)}
        </div>
        <div className="history-label work"><strong>Terminadas</strong><small>{mode === "day" ? count(detail.finished.length, "tarea", "tareas") : "Máximo " + Math.max(0, ...days.map(({ finished }) => finished)) + " al día"}</small></div>
        <div className="history-plot work">
          {mode === "day" ? detail.finished.map((task) => <i key={task.id} className="history-dot work" title={clockTime(task.finishedAt!) + " " + task.title} style={{ left: place(task.finishedAt!) * 100 + "%", top: "50%" }} />)
            : days.map(({ date: day, finished }, index) => finished > 0 && <i key={day} className={"history-bar" + (index === selected ? " active" : "")} style={{ left: index / days.length * 100 + "%", width: 100 / days.length + "%", height: finished / most * 88 + "%" }}><b /></i>)}
        </div>
        <span /><div className="history-axis" aria-hidden="true">{ticks.map(({ x, label }) => <span key={label + x} style={{ left: x * 100 + "%" }}>{label}</span>)}</div>
      </div>
      {forgotten && <p className="history-warning">El cronómetro contó sin parar, de {goalLabel(forgotten.start, now)} a {goalLabel(forgotten.end, now)} ({durationLabel(Math.round((forgotten.end - forgotten.start) / 60_000))}). Si lo olvidaste encendido, corrige la hora de terminación de esa tarea: este día no se usa para buscar relaciones.</p>}
      <ul className="history-legend">
        <li><i className="history-dot" />{mode === "day" ? "Lo dijiste tú" : "Días con respuestas tuyas"}</li>
        <li><i className="history-dot estimated" />Solo cámara, sin confirmar</li>
        <li>Escalas de 1 a 5; en estrés, 5 es mucho</li>
      </ul>
      <details className="dynamics-table"><summary>Ver los datos en una tabla</summary>
        <div className="wellbeing-scroll wellbeing-week"><table>
          <thead><tr><th scope="col">{mode === "day" ? "Hora" : "Día"}</th>{indicators.map((key) => <th scope="col" key={key}>{indicatorLabels[key]}</th>)}<th scope="col">{mode === "day" ? "Origen" : "Trabajo y tareas"}</th></tr></thead>
          <tbody>{points.filter((item) => hasData(item) || mode !== "day").reverse().map((item) => <tr key={item.label + item.x}><th scope="row">{item.label}</th>{indicators.map((key) => <td key={key}>{number(item.values[key])}</td>)}<td>{item.extra || "Tú"}</td></tr>)}</tbody>
        </table></div>
      </details>
    </section>
  );
}

const verdicts = { up: "Sube", down: "Baja", none: "Sin relación clara" };
function RelationTable({ relations, rows, outcomes, unit }: { relations: Relation[]; rows: Indicator[]; outcomes: Outcome[]; unit: string }) {
  return (
    <div className="wellbeing-scroll"><table className="relation-table">
      <thead><tr><th scope="col">Cuando sube…</th>{outcomes.map((outcome) => <th scope="col" key={outcome}>{outcomeLabels[outcome]}</th>)}</tr></thead>
      <tbody>{rows.map((indicator) => (
        <tr key={indicator}><th scope="row">{indicatorLabels[indicator]}</th>{outcomes.map((outcome) => {
          const relation = relations.find((item) => item.indicator === indicator && item.outcome === outcome)!;
          return <td key={outcome} className={relation.verdict}>{relation.verdict === "missing" ? "Faltan datos" : verdicts[relation.verdict]}<small>{relation.verdict === "missing" ? relation.count < MIN_SAMPLES ? relation.count + " de " + MIN_SAMPLES + " " + unit : relation.days + " de " + MIN_DAYS + " días" : relation.count + " " + unit}</small></td>;
        })}</tr>
      ))}</tbody>
    </table></div>
  );
}

function RelationsCard({ tasks, checkins, now }: { tasks: Task[]; checkins: Checkin[]; now: number }) {
  const clock = Math.floor(now / 300_000);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const byDay = useMemo(() => dayRelations(tasks, checkins, now), [tasks, checkins, clock]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const byMoment = useMemo(() => momentRelations(tasks, checkins, now), [tasks, checkins, clock]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const doubtful = useMemo(() => {
    const days = doubtfulDays(tasks, now, now - 90 * DAY);
    return new Set(checkins.map(({ at }) => dayKey(at)).filter((date) => days.has(date))).size;
  }, [tasks, checkins, clock]);
  const clear = (list: Relation[]) => list.filter(({ verdict }) => verdict === "up" || verdict === "down").sort((a, b) => b.strength - a.strength);
  const findings = [...clear(byDay).map((item) => ({ item, unit: "días" })), ...clear(byMoment.relations).map((item) => ({ item, unit: "momentos" }))];
  const enough = [...byDay, ...byMoment.relations].some(({ verdict }) => verdict !== "missing");
  return (
    <section className="card relations-card" aria-labelledby="relations-heading">
      <h2 id="relations-heading"><Link2 size={18} aria-hidden="true" />Tu bienestar y tu productividad</h2>
      {findings.length > 0 ? (
        <ul className="relation-findings">{findings.slice(0, 6).map(({ item, unit }) => <li key={item.indicator + item.outcome}>{relationText(item)}<small>{item.count} {unit}</small></li>)}</ul>
      ) : <p className="relation-empty">{enough ? "Con los datos que hay, ninguna relación destaca todavía." : "Aún no hay datos suficientes para decir cómo se relacionan. Abajo ves cuánto falta."}</p>}
      {doubtful > 0 && <p>{doubtful === 1 ? "No se usa 1 día" : "No se usan " + doubtful + " días"} con registros porque el cronómetro contó más de {FORGOTTEN_HOURS} horas sin parar.</p>}
      <h3>Por días</h3>
      <p>Cómo fueron tus días de trabajo según cómo estabas. Hoy no cuenta porque no ha terminado.</p>
      <RelationTable relations={byDay} rows={indicators} outcomes={["work", "focus", "finished", "onTime"]} unit="días" />
      <h3>Por momentos</h3>
      <p>Cuánto trabajaste con cronómetro la hora antes y la hora después de cada registro. {byMoment.moments > 0 && "Son " + count(byMoment.moments, "momento", "momentos") + " de " + count(byMoment.days, "día", "días") + "."}</p>
      <RelationTable relations={byMoment.relations} rows={levels} outcomes={["previous", "next"]} unit="momentos" />
      <p className="ai-footnote">Compara tus propios registros de hasta 90 días y necesita al menos {MIN_SAMPLES} con ambos datos, de {MIN_DAYS} días distintos o más. Son coincidencias, no causas: la hora del día también influye, y al mirar tantas parejas alguna puede salir por azar.</p>
    </section>
  );
}

const PAGE = 10;
function InputsCard({ tasks, checkins, memories, now }: { tasks: Task[]; checkins: Checkin[]; memories: Memory[]; now: number }) {
  const [shown, setShown] = useState(PAGE);
  const [kind, setKind] = useState<InputKind | "all">("all");
  const clock = Math.floor(now / 60_000);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const events = useMemo(() => inputEvents(tasks, checkins, memories, now), [tasks, checkins, memories, clock]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const summary = useMemo(() => inputSummary(events, checkins, now), [events, checkins]);
  const kinds = Object.keys(inputLabels) as InputKind[];
  const top = Math.max(1, ...kinds.flatMap((item) => summary.hours[item]));
  const visible = kind === "all" ? events : events.filter((event) => event.kind === kind);
  const missing = summary.coverage.filter(({ days }) => days === 0).map(({ indicator }) => indicatorLabels[indicator].toLocaleLowerCase("es"));
  const unconfirmed = summary.coverage.filter(({ days, confirmed }) => days > 0 && confirmed === 0).map(({ indicator }) => indicatorLabels[indicator].toLocaleLowerCase("es"));
  const join = (items: string[]) => items.join(", ").replace(/, ([^,]*)$/, " y $1");
  let lastDay = "";
  return (
    <section className="card inputs-card" aria-labelledby="inputs-heading">
      <h2 id="inputs-heading"><CalendarClock size={18} aria-hidden="true" />Cuándo le das información a Pulso</h2>
      {events.length === 0 ? <p className="ai-empty">No hay registros en los últimos {INPUT_DAYS} días.</p> : <>
        <ul className="inputs-summary">
          {summary.peak !== null && <li>Tu hora con más registros es entre las {summary.peak}:00 y las {summary.peak + 1}:00.</li>}
          <li>Días con cada dato, de los últimos {INPUT_DAYS}: {summary.coverage.map(({ indicator, days }) => indicatorLabels[indicator].toLocaleLowerCase("es") + " " + days).join(", ")}.</li>
          {missing.length > 0 && <li><strong>Te falta registrar:</strong> {join(missing)}. Sin eso, Pulso no puede relacionarlo con tu trabajo.</li>}
          {unconfirmed.length > 0 && <li><strong>Solo lo sabe por la cámara:</strong> {join(unconfirmed)}. Confirma alguna lectura para que pese más.</li>}
        </ul>
        <h3>Qué cuentas a cada hora</h3>
        <div className="wellbeing-scroll"><table className="input-hours">
          <thead><tr><th scope="col"><span className="sr-only">Información</span></th>{Array.from({ length: 24 }, (_, hour) => <th scope="col" key={hour}>{hour}</th>)}<th scope="col">Total</th></tr></thead>
          <tbody>{kinds.map((item) => (
            <tr key={item}><th scope="row">{inputLabels[item]}</th>
              {summary.hours[item].map((value, hour) => <td key={hour} title={inputLabels[item] + ", " + hour + ":00: " + value} style={value ? { background: "color-mix(in srgb, var(--brand) " + Math.round(12 + 34 * value / top) + "%, #fff)" } : undefined}>{value || ""}</td>)}
              <td className="total">{summary.totals[item]}</td></tr>
          ))}</tbody>
        </table></div>
        <div className="inputs-log-heading"><h3>Registro a registro</h3>
          <label>Mostrar <select value={kind} onChange={(event) => { setKind(event.target.value as InputKind | "all"); setShown(PAGE); }}>
            <option value="all">Todo</option>{kinds.map((item) => <option key={item} value={item}>{inputLabels[item]} ({summary.totals[item]})</option>)}</select></label></div>
        <ol className="inputs-log">{visible.slice(0, shown).map((event, index) => {
          const day = dayKey(event.at);
          const heading = day !== lastDay;
          lastDay = day;
          return (
            <li key={event.at + event.kind + index} className={heading ? "new-day" : undefined}>
              {heading && <strong className="inputs-day">{dayWord(day, now).replace(/^el /, "")}</strong>}
              <time dateTime={new Date(event.at).toISOString()}>{clockTime(event.at)}</time><span><b>{event.title}</b>{event.detail && <small>{event.detail}</small>}</span>
            </li>
          );
        })}</ol>
        {visible.length === 0 && <p className="ai-empty">Nada de este tipo en los últimos {INPUT_DAYS} días.</p>}
        {visible.length > shown && <button className="button secondary" onClick={() => setShown(shown + 20)}>Ver más ({visible.length - shown})</button>}
      </>}
    </section>
  );
}

export default function WellbeingHistory(props: { tasks: Task[]; checkins: Checkin[]; memories: Memory[]; now: number }) {
  return <><HistoryCard {...props} /><RelationsCard {...props} /><InputsCard {...props} /></>;
}
