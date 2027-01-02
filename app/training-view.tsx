"use client";

import { Dumbbell, Flame, Footprints, Pencil, Plus, Trash2, Utensils, X } from "lucide-react";
import { useMemo, useState } from "react";
import { newRecordId } from "./checkins";
import { energyRanges, type Exercise, type Meal, type Plans, plansLimits, type Walk, type Workout } from "./plans";
import type { Resting } from "./fitness";
import { dayKey, fromLocalTime } from "./tasks";
import { dayBalance, energyDay, exerciseText, recentDays, workoutKcal } from "./training";

export type TrainingActions = {
  saveWorkout: (workout: Workout) => void; saveWalk: (walk: Walk) => void; saveMeal: (meal: Meal) => void;
  remove: (kind: "measures" | "workouts" | "walks" | "meals", id: string) => void;
};

const whole = (value: number) => Math.round(value).toLocaleString("es-CO");
const kcalText = (value: number | null) => value === null ? "—" : whole(value) + " kcal";
const shortDay = new Intl.DateTimeFormat("es-CO", { timeZone: "America/Bogota", weekday: "short", day: "numeric", month: "short" });
const dayLabel = (date: string) => shortDay.format(fromLocalTime(date, "12:00"));
const momentOf = (date: string) => date === dayKey(Date.now()) ? Date.now() : fromLocalTime(date, "12:00");
const numeric = (text: string) => text === "" ? null : Number(text);
const typed = (value: number | null | undefined) => value == null ? "" : String(value);

function Amount({ label, range, step = 1, value, change, required }: { label: string; range: keyof typeof energyRanges; step?: number; value: string; change: (value: string) => void; required?: boolean }) {
  const [min, max] = energyRanges[range];
  return <label>{label}<input type="number" inputMode="decimal" min={min} max={max} step={step} value={value} required={required} onChange={(event) => change(event.target.value)} /></label>;
}

const fields = [["sets", "Series", 1], ["reps", "Reps", 1], ["load", "Peso (kg)", 0.01], ["minutes", "Minutos", 1], ["kcal", "Kcal", 1]] as const;
type Row = { key: string; name: string } & Record<(typeof fields)[number][0], string>;
const rowOf = (exercise?: Exercise): Row => ({
  key: newRecordId(), name: exercise?.name ?? "", sets: typed(exercise?.sets), reps: typed(exercise?.reps), load: typed(exercise?.load), minutes: typed(exercise?.minutes), kcal: typed(exercise?.kcal),
});

function WorkoutForm({ date, workout, save, close }: { date: string; workout: Workout | null; save: (workout: Workout) => void; close: () => void }) {
  const [name, setName] = useState(workout?.name ?? "");
  const [rows, setRows] = useState<Row[]>(() => workout ? workout.exercises.map(rowOf) : [rowOf()]);
  const [total, setTotal] = useState(typed(workout?.kcal));
  const [note, setNote] = useState(workout?.note ?? "");
  const change = (key: string, values: Partial<Row>) => setRows(rows.map((row) => row.key === key ? { ...row, ...values } : row));
  const added = rows.reduce((sum, row) => sum + Number(row.kcal), 0);
  const named = rows.filter((row) => row.name.trim());
  return (
    <form className="task-form training-form" aria-label={workout ? "Editar entrenamiento" : "Añadir entrenamiento"} onSubmit={(event) => {
      event.preventDefault();
      if (!named.length) return;
      save({
        id: workout?.id ?? newRecordId(), at: workout?.at ?? momentOf(date), name: name.trim(), kcal: numeric(total), note: note.trim(), updatedAt: Math.max(Date.now(), (workout?.updatedAt ?? 0) + 1),
        exercises: named.map((row) => ({ name: row.name.trim(), sets: numeric(row.sets), reps: numeric(row.reps), load: numeric(row.load), minutes: numeric(row.minutes), kcal: numeric(row.kcal) })),
      });
      close();
    }}>
      <label>Entrenamiento <span className="optional">(opcional)</span><input maxLength={plansLimits.name} value={name} placeholder="Pierna, espalda, cardio…" onChange={(event) => setName(event.target.value)} /></label>
      {rows.map((row, index) => (
        <fieldset className="exercise-row" key={row.key}><legend className="sr-only">Ejercicio {index + 1}</legend>
          <label className="exercise-name">Ejercicio<input required maxLength={plansLimits.exercise} value={row.name} placeholder="Sentadilla" onChange={(event) => change(row.key, { name: event.target.value })} /></label>
          {fields.map(([key, label, step]) => <Amount key={key} label={label} range={key} step={step} value={row[key]} change={(value) => change(row.key, { [key]: value })} />)}
          <button type="button" className="icon-button" disabled={rows.length === 1} aria-label={"Quitar " + (row.name || "ejercicio " + (index + 1))} onClick={() => setRows(rows.filter((item) => item !== row))}><X size={16} /></button>
        </fieldset>
      ))}
      <button type="button" className="button secondary training-add" disabled={rows.length >= plansLimits.exercises} onClick={() => setRows([...rows, rowOf()])}><Plus size={16} aria-hidden="true" />Otro ejercicio</button>
      <div className="measure-grid">
        <label>Kcal totales <span className="optional">(opcional)</span><input type="number" inputMode="numeric" min={energyRanges.kcal[0]} max={energyRanges.kcal[1]} value={total} placeholder={added ? whole(added) : ""} onChange={(event) => setTotal(event.target.value)} /></label>
        <label className="wide">Nota <span className="optional">(opcional)</span><input maxLength={plansLimits.note} value={note} onChange={(event) => setNote(event.target.value)} /></label>
      </div>
      <p className="form-hint">Si tu reloj solo da el total, escríbelo en «Kcal totales». Si lo dejas vacío se suman las de los ejercicios.</p>
      <div className="training-buttons"><button className="button primary" type="submit" disabled={!named.length}>Guardar entrenamiento</button><button className="button secondary" type="button" onClick={close}>Cancelar</button></div>
    </form>
  );
}

function WalkForm({ date, walk, save }: { date: string; walk: Walk | null; save: (walk: Walk) => void }) {
  const [kcal, setKcal] = useState(typed(walk?.kcal));
  const [minutes, setMinutes] = useState(typed(walk?.minutes));
  const [steps, setSteps] = useState(typed(walk?.steps));
  return (
    <form className="task-form" onSubmit={(event) => {
      event.preventDefault();
      if (kcal === "") return;
      save({ id: date, at: walk?.at ?? momentOf(date), kcal: Number(kcal), minutes: numeric(minutes), steps: numeric(steps), updatedAt: Math.max(Date.now(), (walk?.updatedAt ?? 0) + 1) });
    }}>
      <div className="measure-grid"><Amount label="Kcal quemadas" range="kcal" value={kcal} change={setKcal} required /><Amount label="Minutos" range="minutes" value={minutes} change={setMinutes} /><Amount label="Pasos" range="steps" value={steps} change={setSteps} />
        <button className="button secondary" type="submit">{walk ? "Actualizar" : "Guardar"} caminata</button></div>
    </form>
  );
}

function MealForm({ date, save }: { date: string; save: (meal: Meal) => void }) {
  const [name, setName] = useState("");
  const [kcal, setKcal] = useState("");
  const [protein, setProtein] = useState("");
  return (
    <form className="task-form" onSubmit={(event) => {
      event.preventDefault();
      if (kcal === "" && !name.trim()) return;
      save({ id: newRecordId(), at: momentOf(date), name: name.trim(), kcal: numeric(kcal), protein: numeric(protein), updatedAt: Date.now() });
      setName(""); setKcal(""); setProtein("");
    }}>
      <div className="measure-grid"><label>Qué consumiste<input maxLength={plansLimits.meal} value={name} placeholder="Almuerzo, o total del día" onChange={(event) => setName(event.target.value)} /></label>
        <Amount label="Kcal" range="kcal" value={kcal} change={setKcal} required={!name.trim()} /><Amount label="Proteína (g)" range="protein" value={protein} change={setProtein} />
        <button className="button secondary" type="submit">Añadir consumo</button></div>
    </form>
  );
}

export default function TrainingView({ plans, now, resting, restingMissing, saveWorkout, saveWalk, saveMeal, remove }: TrainingActions & { plans: Plans | undefined; now: number; resting: Resting | null; restingMissing: string | null }) {
  const today = dayKey(now);
  const [picked, setPicked] = useState<string | null>(null);
  const date = picked ?? today;
  const [editing, setEditing] = useState<string | null>(null);
  const day = useMemo(() => energyDay(plans, date), [plans, date]);
  const week = useMemo(() => recentDays(plans, fromLocalTime(today, "12:00"), 7), [plans, today]);
  const pick = (value: string) => { setPicked(value && value < today ? value : null); setEditing(null); };
  const { spent, balance, why } = dayBalance(day, resting?.kcal ?? null, today);
  const facts = [
    { label: "Quemadas en ejercicio", value: day.exercise }, { label: "Quemadas caminando", value: day.walking },
    { label: "En reposo, al día", value: resting?.kcal ?? null, detail: resting ? "Entre " + whole(resting.low) + " y " + whole(resting.high) : "Falta " + restingMissing }, { label: "Consumidas", value: day.eaten, detail: [day.protein === null ? "" : whole(day.protein) + " g de proteína", day.unknownMeals ? day.unknownMeals + " sin calorías" : ""].filter(Boolean).join(" · ") },
  ];
  const form = (workout: Workout | null) => <WorkoutForm key={date + (workout?.id ?? "")} date={date} workout={workout} save={saveWorkout} close={() => setEditing(null)} />;
  return (
    <section className="card training" aria-labelledby="training-heading">
      <header><h2 id="training-heading"><Flame size={18} aria-hidden="true" />Entrenamientos y calorías</h2>
        <label>Día<input type="date" max={today} value={date} onChange={(event) => pick(event.target.value)} /></label></header>
      <dl className="energy-facts">{facts.map(({ label, value, detail }) => <div key={label}><dt>{label}</dt><dd>{kcalText(value)}{detail && <small>{detail}</small>}</dd></div>)}</dl>
      {spent !== null && <p className="energy-balance"><strong>Gasto total aproximado: {whole(spent)} kcal.</strong> {balance === null ? why + " Por eso no se calcula el balance."
        : Math.abs(balance) <= spent * 0.1 ? "Consumiste más o menos lo que gastaste." : "Consumiste unas " + whole(Math.abs(balance)) + " kcal " + (balance < 0 ? "menos" : "más") + " de lo que gastaste."}</p>}

      <h3><Dumbbell size={16} aria-hidden="true" />Ejercicios</h3>
      {day.workouts.map((workout) => editing === workout.id ? <div key={workout.id}>{form(workout)}</div> : (
        <article className="workout" key={workout.id}>
          <div><strong>{workout.name || "Entrenamiento"}</strong><span>{kcalText(workoutKcal(workout))}</span>
            <button className="icon-button" aria-label={"Editar " + (workout.name || "entrenamiento")} onClick={() => setEditing(workout.id)}><Pencil size={15} /></button>
            <button className="icon-button" aria-label={"Borrar " + (workout.name || "entrenamiento")} onClick={() => remove("workouts", workout.id)}><Trash2 size={16} /></button></div>
          <ul>{workout.exercises.map((exercise, index) => <li key={index}>{exerciseText(exercise)}</li>)}</ul>
          {workout.note && <p>{workout.note}</p>}
        </article>
      ))}
      {editing === "new" ? form(null) : <button className="button primary training-add" onClick={() => setEditing("new")}><Plus size={16} aria-hidden="true" />Añadir entrenamiento</button>}

      <h3><Footprints size={16} aria-hidden="true" />Caminando{day.walk && <button className="icon-button" aria-label="Borrar la caminata de este día" onClick={() => remove("walks", date)}><Trash2 size={16} /></button>}</h3>
      <WalkForm key={"walk" + date + (day.walk?.updatedAt ?? "")} date={date} walk={day.walk} save={saveWalk} />

      <h3><Utensils size={16} aria-hidden="true" />Consumo</h3>
      {day.meals.length > 0 && <div className="record-list"><ul>{day.meals.map((meal) => <li key={meal.id}><span>{meal.name || "Consumo"}{meal.protein !== null && <small>{whole(meal.protein)} g de proteína</small>}</span><b>{kcalText(meal.kcal)}</b>
        <button className="icon-button" aria-label={"Borrar " + (meal.name || "consumo")} onClick={() => remove("meals", meal.id)}><Trash2 size={16} /></button></li>)}</ul></div>}
      <MealForm key={"meal" + date} date={date} save={saveMeal} />

      {week.some(({ empty }) => !empty) && <div className="energy-scroll"><table className="energy-table"><caption>Últimos 7 días (kcal)</caption>
        <thead><tr><th scope="col">Día</th><th scope="col">Ejercicio</th><th scope="col">Caminando</th><th scope="col">Quemado</th><th scope="col">Consumido</th></tr></thead>
        <tbody>{week.map((item) => <tr key={item.date} className={item.date === date ? "chosen" : undefined}><th scope="row"><button className="link-button" aria-current={item.date === date ? "date" : undefined} onClick={() => pick(item.date)}>{dayLabel(item.date)}</button></th>
          {[item.exercise, item.walking, item.burned, item.eaten].map((value, index) => <td key={index}>{value === null ? "—" : whole(value)}</td>)}</tr>)}</tbody></table></div>}
      <p className="ai-footnote">«Quemado» es solo ejercicio y caminata. El gasto total suma además tu gasto en reposo y un 20 % por la digestión y el movimiento normal del día. Es una estimación: no la uses para comer muy poco. También puedes pedirle a Claude que lo anote.</p>
    </section>
  );
}
