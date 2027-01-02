"use client";

import { AlertTriangle, CheckCircle2, Dumbbell, Info, Ruler, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { fitness, measureInfo, measureKeys, type Trend, WEEKLY_EXERCISE } from "./fitness";
import type { Findings } from "./patterns";
import { type BodyProfile, livePlans, type Measure, type MeasureKey, measureRanges, newMeasure, type Plans, plansLimits } from "./plans";
import { dayKey, fromLocalTime, type Task } from "./tasks";
import TrainingView, { type TrainingActions } from "./training-view";

const number = (value: number, digits = 1) => value.toLocaleString("es-CO", { maximumFractionDigits: digits });
const signed = (value: number) => (value > 0 ? "+" : value < 0 ? "−" : "") + number(Math.abs(value));
const shortDate = (at: number) => { const date = dayKey(at); return Number(date.slice(8)) + "/" + Number(date.slice(5, 7)); };
const longDate = new Intl.DateTimeFormat("es-CO", { timeZone: "America/Bogota", day: "numeric", month: "long", year: "numeric" });
const toneIcons = { positive: CheckCircle2, warning: AlertTriangle, neutral: Info };
const main: MeasureKey[] = ["weight", "waist"];

function MeasureForm({ now, last, save }: { now: number; last?: Measure; save: (measure: Measure) => void }) {
  const [values, setValues] = useState<Partial<Record<MeasureKey, string>>>({});
  const [date, setDate] = useState("");
  const [note, setNote] = useState("");
  const filled = measureKeys.filter((key) => values[key]);
  const field = (key: MeasureKey) => {
    const { label, unit } = measureInfo[key];
    return <label key={key}>{label} ({unit})<input type="number" inputMode="decimal" step={0.1} min={measureRanges[key][0]} max={measureRanges[key][1]} value={values[key] ?? ""} onChange={(event) => setValues({ ...values, [key]: event.target.value })} placeholder={last?.[key] == null ? "" : number(last[key]!)} /></label>;
  };
  return (
    <form className="card task-form" aria-labelledby="measure-heading" onSubmit={(event) => {
      event.preventDefault();
      if (!filled.length) return;
      const today = dayKey(Date.now());
      const at = date && date !== today ? fromLocalTime(date, "08:00") : Date.now();
      save(newMeasure(Object.fromEntries(filled.map((key) => [key, Number(values[key])])), at, note.trim()));
      setValues({}); setDate(""); setNote("");
    }}>
      <h2 id="measure-heading"><Ruler size={18} aria-hidden="true" />Registrar medidas</h2>
      <p className="form-hint">Llena solo las que tengas. Una vez por semana, a la misma hora, basta para ver la tendencia.</p>
      <div className="measure-grid">{(["weight", "waist", "neck", "hip"] as const).map(field)}</div>
      <details><summary>Más medidas</summary><div className="measure-grid">{measureKeys.filter((key) => !["weight", "waist", "neck", "hip"].includes(key)).map(field)}</div></details>
      <div className="measure-grid"><label>Fecha<input type="date" max={dayKey(now)} value={date || dayKey(now)} onChange={(event) => setDate(event.target.value)} /></label>
        <label className="wide">Nota <span className="optional">(opcional)</span><input maxLength={plansLimits.note} value={note} onChange={(event) => setNote(event.target.value)} /></label>
        <button className="button primary" type="submit" disabled={!filled.length}>Guardar medidas</button></div>
    </form>
  );
}

function ProfileForm({ profile, save }: { profile: BodyProfile | null; save: (profile: BodyProfile) => void }) {
  const [height, setHeight] = useState(profile?.height ? String(profile.height) : "");
  const [sex, setSex] = useState(profile?.sex ?? "");
  const [goal, setGoal] = useState(profile?.goalWeight ? String(profile.goalWeight) : "");
  const [birth, setBirth] = useState(profile?.birth ?? "");
  return (
    <details className="card profile-form" open={!profile?.height}><summary><h2>Tu perfil</h2></summary>
      <form className="task-form" onSubmit={(event) => {
        event.preventDefault();
        save({ id: "me", height: height ? Number(height) : null, sex: sex === "" ? null : sex as "female" | "male", goalWeight: goal ? Number(goal) : null, birth: birth || null, updatedAt: Math.max(Date.now(), (profile?.updatedAt ?? 0) + 1) });
      }}>
        <div className="measure-grid">
          <label>Estatura (cm)<input type="number" inputMode="decimal" step={0.1} min={90} max={250} value={height} onChange={(event) => setHeight(event.target.value)} /></label>
          <label>Fecha de nacimiento<input type="date" min="1900-01-01" max={dayKey(Date.now())} value={birth} onChange={(event) => setBirth(event.target.value)} /></label>
          <label>Sexo, para las fórmulas<select value={sex} onChange={(event) => setSex(event.target.value)}><option value="">Sin elegir</option><option value="female">Mujer</option><option value="male">Hombre</option></select></label>
          <label>Peso objetivo (kg)<input type="number" inputMode="decimal" step={0.1} min={20} max={400} value={goal} onChange={(event) => setGoal(event.target.value)} /></label>
          <button className="button secondary" type="submit">Guardar perfil</button>
        </div>
        <p className="form-hint">Con tu estatura, cintura y cuello (y cadera, si eliges mujer) Pulso estima tu grasa corporal. Con tu peso y tu fecha de nacimiento, también lo que gastas en reposo.</p>
      </form>
    </details>
  );
}

function TrendChart({ name, trend }: { name: MeasureKey; trend: Trend }) {
  const [active, setActive] = useState<number | null>(null);
  const { label, unit } = measureInfo[name];
  const points = trend.points.slice(-60);
  const [first, last] = [points[0].at, points.at(-1)!.at];
  const values = points.map(({ value }) => value);
  const [min, max] = [Math.min(...values), Math.max(...values)];
  const x = (at: number) => last === first ? 50 : (at - first) / (last - first) * 100;
  const y = (value: number) => max === min ? 50 : 88 - (value - min) / (max - min) * 76;
  const shown = points[active ?? points.length - 1];
  return (
    <figure className="trend">
      <figcaption><strong>{label}</strong><span>{number(shown.value)} {unit}<small>{shortDate(shown.at)}</small></span></figcaption>
      {points.length > 1 && <div className="trend-plot" onPointerLeave={() => setActive(null)} onPointerMove={(event) => {
        const box = event.currentTarget.getBoundingClientRect();
        const place = (event.clientX - box.left) / box.width * 100;
        setActive(points.reduce((near, { at }, index) => Math.abs(x(at) - place) < Math.abs(x(points[near].at) - place) ? index : near, 0));
      }}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={label + " entre " + number(min) + " y " + number(max) + " " + unit}><path d={points.map(({ at, value }, index) => (index ? "L" : "M") + x(at) + " " + y(value)).join("")} /></svg>
        {points.map(({ at, value }, index) => (points.length <= 20 || index === active) && <i key={at + ":" + index} className={"history-dot" + (index === active ? " active" : "")} style={{ left: x(at) + "%", top: y(value) + "%" }} />)}
      </div>}
      <p>{trend.perWeek === null ? points.length < 3 ? "Con 3 medidas verás la tendencia." : "Hace falta al menos una semana entre medidas para ver la tendencia."
        : trend.clear ? signed(trend.perWeek) + " " + unit + " por semana" : "Sin cambio claro todavía"}{trend.points.length > 1 && " · " + signed(trend.change) + " " + unit + " desde el inicio"}</p>
    </figure>
  );
}

export default function FitnessView({ tasks, plans, findings, now, saveMeasure, saveProfile, saveWorkout, saveWalk, saveMeal, remove, addExercise }: TrainingActions & {
  tasks: Task[]; plans: Plans | undefined; findings: Findings; now: number; saveMeasure: (measure: Measure) => void; saveProfile: (profile: BodyProfile) => void; addExercise: () => void;
}) {
  const measures = useMemo(() => livePlans(plans, "measures"), [plans]);
  const profile = livePlans(plans, "profile")[0] ?? null;
  const clock = Math.floor(now / 300_000);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const data = useMemo(() => fitness(measures, profile, tasks, findings, now), [measures, plans, tasks, findings, clock]);
  const { trends, goal, exercise } = data;
  const top = Math.max(WEEKLY_EXERCISE * 1.15, ...exercise.map(({ minutes }) => minutes));
  const weight = trends.weight;
  const ordered = [...main, ...measureKeys.filter((key) => !main.includes(key))].filter((key) => trends[key]);
  const facts = [
    { label: "Peso", value: weight ? number(weight.latest) + " kg" : "—", detail: goal ? Math.abs(goal.remaining) < 0.5 ? "En tu objetivo" : "A " + number(Math.abs(goal.remaining)) + " kg de tu objetivo" : "Sin objetivo" },
    { label: "Grasa corporal", value: data.fat === null ? "—" : number(data.fat) + " %", detail: data.fatSource === "tape" ? "Estimada con cinta, ±4 puntos" : data.fatSource ? "La que mediste" : "Falta estatura, cintura y cuello" },
    { label: "Masa magra", value: data.lean === null ? "—" : number(data.lean) + " kg", detail: "Músculo, huesos y agua" },
    { label: "Cintura / estatura", value: data.waistToHeight === null ? "—" : number(data.waistToHeight, 2), detail: "Mejor por debajo de 0,5" },
    { label: "Masa corporal (IMC)", value: data.bmi === null ? "—" : number(data.bmi), detail: "No distingue músculo de grasa" },
  ];
  const history = [...measures].sort((a, b) => b.at - a.at);
  const [all, setAll] = useState(false);
  return (
    <div className="wellbeing fitness-view">
      <TrainingView plans={plans} now={now} resting={data.resting} restingMissing={data.restingMissing} saveWorkout={saveWorkout} saveWalk={saveWalk} saveMeal={saveMeal} remove={remove} />
      <MeasureForm now={now} last={history[0]} save={saveMeasure} />
      <ProfileForm key={profile?.updatedAt ?? 0} profile={profile} save={saveProfile} />
      {measures.length > 0 && <div className="fitness-facts">{facts.map(({ label, value, detail }) => <div className="card metric" key={label}><div className="metric-label">{label}</div><div className="metric-value">{value}</div><div className="metric-detail">{detail}</div></div>)}</div>}
      {data.insights.length > 0 && (
        <section className="card" aria-labelledby="insights-heading"><h2 id="insights-heading">Qué dicen tus datos</h2>
          <ul className="fitness-insights">{data.insights.map(({ id, tone, title, detail }) => { const Icon = toneIcons[tone]; return <li key={id} className={tone}><Icon size={17} aria-hidden="true" /><span><strong>{title}</strong>{detail}</span></li>; })}</ul>
          {goal?.expected && <p className="system-tip"><strong>A tu ritmo actual</strong> llegarías a tu peso objetivo hacia el {longDate.format(goal.expected)}{goal.to && goal.from ? ", entre el " + longDate.format(goal.from) + " y el " + longDate.format(goal.to) : ""}.</p>}
        </section>
      )}
      {ordered.length > 0 && <section className="card" aria-labelledby="trends-heading"><h2 id="trends-heading">Tu evolución</h2><div className="trend-grid">{ordered.map((key) => <TrendChart key={key} name={key} trend={trends[key]!} />)}</div></section>}
      <section className="card" aria-labelledby="exercise-heading"><h2 id="exercise-heading"><Dumbbell size={18} aria-hidden="true" />Ejercicio por semana</h2>
        {exercise.some(({ minutes }) => minutes > 0) ? <>
          <div className="week-bars exercise-bars"><em style={{ bottom: WEEKLY_EXERCISE / top * 100 + "%" }}><small>{WEEKLY_EXERCISE} min</small></em>
            {exercise.map(({ start, minutes }) => <span key={start} title={"Semana del " + Number(start.slice(8)) + "/" + Number(start.slice(5, 7)) + ": " + minutes + " min"}><small>{minutes}</small><b style={{ height: minutes / top * 100 + "%" }} /></span>)}</div>
          <p className="ai-footnote">Minutos en cada una de las últimas 8 semanas, según tus tareas de ejercicio. La línea es el mínimo que recomienda la OMS.</p>
        </> : <p className="ai-empty">Registra tus entrenamientos como tareas personales («Gimnasio», «Correr»…) y Pulso los relacionará con tu cuerpo, tu energía y tu trabajo.</p>}
        <button className="button secondary" onClick={addExercise}>Planear un entrenamiento</button>
      </section>
      {history.length > 0 && <section className="card record-list" aria-labelledby="measures-heading"><h2 id="measures-heading">Medidas registradas</h2>
        <ul>{history.slice(0, all ? undefined : 8).map((item) => <li key={item.id}><time>{dayKey(item.at)}</time><span>{measureKeys.flatMap((key) => item[key] === null ? [] : [measureInfo[key].label + " " + number(item[key]!) + " " + measureInfo[key].unit]).join(" · ")}{item.note && <small>{item.note}</small>}</span>
          <button className="icon-button" aria-label={"Borrar las medidas del " + dayKey(item.at)} onClick={() => remove("measures", item.id)}><Trash2 size={16} /></button></li>)}</ul>
        {history.length > 8 && <button className="link-button" onClick={() => setAll(!all)}>{all ? "Ver menos" : "Ver las " + history.length}</button>}</section>}
      <p className="ai-footnote">Son estimaciones para adultos, no un diagnóstico. Tus medidas, entrenamientos y calorías se guardan con tus tareas y no se envían a OpenAI.</p>
    </div>
  );
}
