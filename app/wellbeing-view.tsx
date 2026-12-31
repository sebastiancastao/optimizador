"use client";

import { ArrowRight, Bell, Brain, Camera, HeartPulse, Loader2, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { type Checkin, type CheckinFields, live, memoryAreaLabels, type Wellbeing, wellbeingLimits } from "./checkins";
import type { Companion } from "./companion";
import { DAY, dayWord, shiftDay } from "./day";
import { emotionCounts, emotionText, rankEmotions } from "./emotions";
import { clockTime, dayKey, goalLabel, type Task } from "./tasks";
import {
  bodyWords, dayState, dimensionLabels, energyWords, leverage, moodWords, stressWords, type SystemIndex, systemIndex,
} from "./wellbeing";
import WellbeingHistory from "./wellbeing-history-view";

const scales = [
  { key: "mood", label: "Ánimo", words: moodWords }, { key: "energy", label: "Energía", words: energyWords },
  { key: "stress", label: "Estrés", words: stressWords }, { key: "body", label: "Cuerpo", words: bodyWords },
] as const;
type ScaleKey = (typeof scales)[number]["key"];
type Draft = Record<ScaleKey, number | null>;
const emptyDraft: Draft = { mood: null, energy: null, stress: null, body: null };
const number = (value: number | null) => value === null ? "—" : (Math.round(value * 10) / 10).toLocaleString("es-CO");

/** The latest camera estimate of the day you have not answered yet. */
export const pendingReading = (checkins: Checkin[], now: number) => {
  const last = checkins.at(-1);
  return last && !last.confirmed && dayKey(last.at) === dayKey(now) ? last : undefined;
};

export function SystemIndexCard({ index, tasks, now, open, compact = false }: {
  index: SystemIndex; tasks: Task[]; now: number; open: (id: string) => void; compact?: boolean;
}) {
  const tip = leverage(index, tasks, dayKey(now), now);
  return (
    <section className="card system-index" aria-labelledby="system-index-heading">
      <div className="system-insights-heading">
        <span className="icon-tile indigo"><HeartPulse size={18} /></span>
        <div>
          <h2 id="system-index-heading">Tu sistema hoy</h2>
          <p>Productividad es cómo estás, cómo te enfocas, qué cumples y qué mejoras. No cuántas tareas haces.</p>
        </div>
        <strong className="system-total">{index.total ?? "—"}<small>/ 100</small></strong>
      </div>
      {index.total === null && <p className="ai-empty">Faltan datos para el índice: se calcula con al menos tres dimensiones medidas.</p>}
      <ul className="dimension-list">
        {index.dimensions.map(({ id, score, reason }) => (
          <li key={id}>
            <span>{dimensionLabels[id]}</span>
            <span className="dimension-bar" aria-hidden="true"><i style={{ width: (score ?? 0) + "%" }} /></span>
            <strong>{score ?? "—"}</strong>
            <small>{reason}</small>
          </li>
        ))}
      </ul>
      {tip && (
        <p className="system-tip"><strong>{tip.title}.</strong> {tip.detail}{" "}
          {tip.taskId && <button className="link-button" onClick={() => open(tip.taskId!)}>Ver la tarea<ArrowRight size={12} aria-hidden="true" /></button>}</p>
      )}
      {compact && <a className="button secondary" href="#bienestar">Ver mi bienestar<ArrowRight size={15} aria-hidden="true" /></a>}
    </section>
  );
}

/** Starts from the camera estimate when there is one, so confirming it takes one tap. */
export function CheckinForm({ reading, askSleep, save }: {
  reading?: Checkin; askSleep: boolean; save: (fields: CheckinFields, reading?: Checkin) => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => reading
    ? { mood: Math.round(reading.mood!), energy: Math.round(reading.energy!), stress: Math.round(reading.stress!), body: null } : emptyDraft);
  const [sleep, setSleep] = useState("");
  const [note, setNote] = useState("");
  const hours = sleep === "" ? null : Number(sleep);
  const empty = Object.values(draft).every((value) => value === null) && hours === null && !note.trim();
  return (
    <form className="card checkin" aria-labelledby="checkin-heading" onSubmit={(event) => {
      event.preventDefault();
      if (empty) return;
      save({ ...draft, sleep: hours, note: note.trim() }, reading);
      setDraft(emptyDraft);
      setSleep("");
      setNote("");
    }}>
      <h2 id="checkin-heading">{reading ? "¿Te sientes así?" : "¿Cómo estás ahora?"}</h2>
      <p>{reading ? "La cámara estimó esto a las " + clockTime(reading.at) + (reading.emotion ? ", con expresión de " + emotionText(reading.emotion).toLocaleLowerCase("es") : "") + ". Corrige lo que no encaje: Pulso aprende de tus correcciones."
        : "Marca solo lo que quieras. Cada día con registro suma puntos."}</p>
      {scales.map(({ key, label, words }) => (
        <fieldset key={key} className="scale">
          <legend>{label}</legend>
          <div>
            {words.map((word, position) => (
              <label key={word} className={draft[key] === position + 1 ? "selected" : undefined}>
                <input type="radio" name={"scale-" + key} checked={draft[key] === position + 1} onChange={() => setDraft({ ...draft, [key]: position + 1 })} />
                {word}
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      <div className="checkin-extra">
        {askSleep && <label>Horas que dormiste<input type="number" min={0} max={24} step={0.5} inputMode="decimal" value={sleep} onChange={(event) => setSleep(event.target.value)} /></label>}
        <label>Nota (opcional)<input type="text" maxLength={wellbeingLimits.note} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Ej.: me duele la espalda" /></label>
        <button className="button primary" type="submit" disabled={empty}>{reading ? "Confirmar" : "Registrar"}</button>
      </div>
    </form>
  );
}

/** The clearest emotions of the last reading, and how often each one leads. */
function EmotionReading({ last, checkins, now }: { last?: Checkin; checkins: Checkin[]; now: number }) {
  if (!last?.emotion) return null;
  const counts = emotionCounts(checkins, now - 30 * DAY);
  const total = counts.reduce((sum, { count }) => sum + count, 0);
  return (
    <div className="emotion-reading">
      <h3>Tu última expresión<small>{goalLabel(last.at, now)}</small></h3>
      <ul>{rankEmotions(last.emotion).slice(0, 4).map(({ name, score }) => (
        <li key={name}><span>{name}</span><span className="dimension-bar" aria-hidden="true"><i style={{ width: score * 100 + "%" }} /></span><strong>{Math.round(score * 100)} %</strong></li>
      ))}</ul>
      {total >= 3 && <p>En 30 días, {total} lecturas: {counts.slice(0, 4).map(({ name, count }) => name.toLocaleLowerCase("es") + " " + count).join(", ")}.</p>}
    </div>
  );
}

function SensorCard({ companion, checkins, now }: { companion: Companion; checkins: Checkin[]; now: number }) {
  const { prefs, camera } = companion;
  const last = checkins.filter(({ raw }) => raw).at(-1);
  const hourOptions = (first: number, end: number) => Array.from({ length: end - first + 1 }, (_, index) => first + index)
    .map((value) => <option key={value} value={value}>{String(value).padStart(2, "0")}:00</option>);
  return (
    <section className="card sensor" aria-labelledby="sensor-heading">
      <h2 id="sensor-heading">Acompañamiento cada hora</h2>
      <label className="switch-row">
        <input type="checkbox" role="switch" checked={prefs.camera} onChange={(event) => companion.setCamera(event.target.checked)} />
        <span><strong><Camera size={15} aria-hidden="true" />Reconocer mis emociones con la cámara</strong>
          <small>Se enciende unos 3 segundos cada hora. Dos modelos gratuitos la analizan en este navegador, sin OpenAI ni otro servicio: la imagen no se guarda ni se envía. La primera vez se descargan unos 45 MB.</small></span>
      </label>
      <label className="switch-row">
        <input type="checkbox" role="switch" checked={prefs.notifications} onChange={(event) => companion.setNotifications(event.target.checked)} />
        <span><strong><Bell size={15} aria-hidden="true" />Enviarme notificaciones</strong>
          <small>Registro de cada hora, pausas, metas cercanas y cierre del día.</small></span>
      </label>
      {companion.notificationsBlocked && <p className="ai-error" role="alert">El navegador tiene bloqueadas las notificaciones de Pulso. Permítelas en el candado de la barra de direcciones.</p>}
      <div className="sensor-hours">
        <label>Desde<select value={prefs.from} onChange={(event) => companion.setHours(Number(event.target.value), Math.max(prefs.to, Number(event.target.value) + 1))}>{hourOptions(0, 23)}</select></label>
        <label>Hasta<select value={prefs.to} onChange={(event) => companion.setHours(Math.min(prefs.from, Number(event.target.value) - 1), Number(event.target.value))}>{hourOptions(1, 24)}</select></label>
        <button className="button secondary" disabled={camera.status === "reading"} onClick={companion.readNow}>
          {camera.status === "reading" ? <Loader2 size={15} className="spin" /> : <Camera size={15} />}{camera.status === "reading" ? "Leyendo…" : "Leer ahora"}
        </button>
      </div>
      {camera.status === "error" && <p className="ai-error" role="alert">{camera.message}</p>}
      <EmotionReading last={last} checkins={checkins} now={now} />
      <p className="ai-footnote">
        {last ? "Última lectura: " + goalLabel(last.at, now) + ". " : ""}Funciona mientras Pulso esté abierto en una pestaña y el equipo despierto.
        Una expresión no es una emoción: lo que tú confirmas siempre pesa más.
      </p>
    </section>
  );
}

function WeekTable({ tasks, checkins, now }: { tasks: Task[]; checkins: Checkin[]; now: number }) {
  const today = dayKey(now);
  return (
    <section className="card wellbeing-week" aria-labelledby="week-heading">
      <h2 id="week-heading">Tus últimos 7 días</h2>
      <div className="wellbeing-scroll">
        <table>
          <thead><tr><th scope="col">Día</th><th scope="col">Sueño</th>{scales.map(({ key, label }) => <th scope="col" key={key}>{label}</th>)}<th scope="col">Sistema</th></tr></thead>
          <tbody>
            {Array.from({ length: 7 }, (_, offset) => shiftDay(today, -offset)).map((date) => {
              const state = dayState(checkins, date);
              return (
                <tr key={date}>
                  <th scope="row">{dayWord(date, now).replace(/^el /, "")}</th>
                  <td>{state.sleep === null ? "—" : number(state.sleep) + " h"}</td>
                  {scales.map(({ key }) => <td key={key}>{number(state[key])}</td>)}
                  <td><strong>{systemIndex(tasks, checkins, date, now).total ?? "—"}</strong></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="ai-footnote">Escalas de 1 a 5; en estrés, 5 es mucho. Con al menos 3 días de cada tipo, Análisis compara cómo trabajas según tu sueño, energía y estrés.</p>
    </section>
  );
}

export default function WellbeingView({ tasks, wellbeing, index, now, companion, open, saveCheckin, forget }: {
  tasks: Task[]; wellbeing: Wellbeing | undefined; index: SystemIndex; now: number; companion: Companion; open: (id: string) => void;
  saveCheckin: (fields: CheckinFields, reading?: Checkin) => void; forget: (kind: "checkins" | "memories", id: string) => void;
}) {
  const checkins = useMemo(() => live(wellbeing, "checkins"), [wellbeing]);
  const memories = useMemo(() => live(wellbeing, "memories"), [wellbeing]);
  const today = dayKey(now);
  const reading = pendingReading(checkins, now);
  const todays = checkins.filter(({ at }) => dayKey(at) === today).reverse();
  return (
    <div className="wellbeing">
      <SystemIndexCard index={index} tasks={tasks} now={now} open={open} />
      <CheckinForm key={reading?.id ?? "new"} reading={reading} askSleep={dayState(checkins, today).sleep === null} save={saveCheckin} />
      <WellbeingHistory tasks={tasks} checkins={checkins} memories={memories} now={now} />
      <SensorCard companion={companion} checkins={checkins} now={now} />
      <WeekTable tasks={tasks} checkins={checkins} now={now} />
      {todays.length > 0 && (
        <section className="card record-list" aria-labelledby="today-heading">
          <h2 id="today-heading">Registros de hoy</h2>
          <ul>{todays.map((checkin) => (
            <li key={checkin.id}>
              <time>{clockTime(checkin.at)}</time>
              <span>
                {[...scales.flatMap(({ key, label }) => checkin[key] === null ? [] : [label + " " + number(checkin[key])]),
                  ...(checkin.sleep === null ? [] : ["Sueño " + number(checkin.sleep) + " h"])].join(" · ")}
                {checkin.note && <small>{checkin.note}</small>}
                {!checkin.confirmed && <small>Estimado por la cámara, sin confirmar</small>}
                {checkin.emotion && <small>Expresión: {emotionText(checkin.emotion).toLocaleLowerCase("es")}</small>}
              </span>
              <button className="icon-button" aria-label={"Borrar el registro de las " + clockTime(checkin.at)} onClick={() => forget("checkins", checkin.id)}><Trash2 size={16} /></button>
            </li>
          ))}</ul>
        </section>
      )}
      <section className="card record-list" aria-labelledby="memories-heading">
        <h2 id="memories-heading"><Brain size={18} aria-hidden="true" />Lo que Pulso sabe de ti</h2>
        {memories.length === 0 ? <p className="ai-empty">Aún nada. Cuéntale en el chat qué te da energía, qué te la quita y qué quieres lograr.</p>
          : <ul>{memories.map((memory) => (
            <li key={memory.id}>
              <span className="factor-kind">{memoryAreaLabels[memory.area]}</span><span>{memory.text}</span>
              <button className="icon-button" aria-label={"Olvidar: " + memory.text} onClick={() => forget("memories", memory.id)}><Trash2 size={16} /></button>
            </li>
          ))}</ul>}
      </section>
    </div>
  );
}
