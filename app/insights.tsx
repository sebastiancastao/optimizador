"use client";

import { ArrowDown, ArrowUp, CalendarRange, Check, Clock3, Gauge, Minus, Play, Scale, Sun, Timer, Users } from "lucide-react";
import { type FormEvent, useState } from "react";
import { ClientDot } from "./client-ui";
import { BALANCE_TOLERANCE, type ClientBalance, clientBalance, type Productivity } from "./productivity";
import { type ClientTargets, durationLabel, statusLabels, statusOf, type Task } from "./tasks";

const minutes = (value: number) => durationLabel(Math.round(value));
const percent = (share: number) => Math.round(share * 100) + " %";
const hourRange = (hour: number) => hour + ":00 – " + (hour + 1) + ":00";

export function ProductivityMetrics({ data }: { data: Productivity }) {
  const { totalMinutes, activeDays, bestWeekday, estimate } = data;
  const deviation = estimate ? Math.round((estimate.ratio - 1) * 100) : null;
  const statistics = [
    { icon: Timer, tone: "indigo", name: "Tiempo registrado", value: minutes(totalMinutes), detail: activeDays === 1 ? "En 1 día activo" : "En " + activeDays + " días activos" },
    { icon: Clock3, tone: "mint", name: "Promedio por día activo", value: activeDays ? minutes(totalMinutes / activeDays) : "—", detail: "Solo días con tiempo registrado" },
    { icon: CalendarRange, tone: "violet", name: "Día más productivo", value: bestWeekday?.label ?? "—", detail: bestWeekday ? minutes(bestWeekday.average) + " por día en promedio" : "Registra tiempo para descubrirlo" },
    {
      icon: Gauge, tone: "amber", name: "Real frente a previsto",
      value: deviation === null ? "—" : deviation === 0 ? "Exacto" : (deviation > 0 ? "+" : "−") + Math.abs(deviation) + " %",
      detail: estimate === null ? "Termina tareas con tiempo previsto" : (deviation! > 0 ? "Más de lo previsto" : deviation! < 0 ? "Menos de lo previsto" : "Como lo previste") + " · " + estimate.tasks + (estimate.tasks === 1 ? " tarea" : " tareas"),
    },
  ];
  return (
    <section className="metrics" aria-label="Indicadores de productividad">
      {statistics.map(({ icon: Icon, tone, name, value, detail }) => (
        <article className="metric card" key={name}>
          <div className="metric-label"><span className={"icon-tile " + tone}><Icon size={17} strokeWidth={2} /></span><span>{name}</span></div>
          <div className="metric-value">{value}</div>
          <div className="metric-detail">{detail}</div>
        </article>
      ))}
    </section>
  );
}

export function WeekdayChart({ data }: { data: Productivity }) {
  const peak = Math.max(...data.weekdays.map(({ average }) => average));
  return (
    <section className="card insight-card" aria-labelledby="weekday-heading">
      <div className="analysis-card-heading">
        <div>
          <h2 id="weekday-heading">Días más productivos</h2>
          <p>Tiempo que registraste tú, en promedio por cada día de la semana del periodo, y las tareas que terminaste.</p>
        </div>
      </div>
      {peak < 1 ? (
        <div className="empty-list"><CalendarRange size={25} /><p>Todavía no hay tiempo registrado en este periodo.</p></div>
      ) : (
        <div className="column-chart weekday-chart">
          {data.weekdays.map((stat) => {
            const best = stat === data.bestWeekday;
            const summary = stat.label + ": " + minutes(stat.average) + " por día en promedio, " + minutes(stat.minutes) + " en total en " +
              stat.days + (stat.days === 1 ? " día" : " días") + ", " + stat.completed + (stat.completed === 1 ? " tarea terminada." : " tareas terminadas.");
            return (
              <div className={"column" + (best ? " best" : "")} key={stat.label} tabIndex={0} aria-label={summary + (best ? " Tu día más productivo." : "")}>
                <span className="column-value" aria-hidden="true">{best || stat.average === peak ? minutes(stat.average) : ""}</span>
                <span className="column-track" aria-hidden="true"><span className="column-bar" style={{ height: stat.average / peak * 100 + "%" }} /></span>
                <span className="column-label" aria-hidden="true">{stat.label.slice(0, 3)}</span>
                <span className="column-detail" aria-hidden="true">{stat.completed} {stat.completed === 1 ? "terminada" : "terminadas"}</span>
                <span className="chart-tooltip" aria-hidden="true">
                  <strong>{stat.label}{best ? " · tu mejor día" : ""}</strong>
                  <span>Promedio: {minutes(stat.average)} por día</span>
                  <span>Total: {minutes(stat.minutes)} en {stat.days} {stat.days === 1 ? "día" : "días"}</span>
                  <span>{stat.completed} {stat.completed === 1 ? "tarea terminada" : "tareas terminadas"}</span>
                </span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

export function HourChart({ data }: { data: Productivity }) {
  const peak = Math.max(...data.hours);
  return (
    <section className="card insight-card" aria-labelledby="hour-heading">
      <div className="analysis-card-heading">
        <div>
          <h2 id="hour-heading">Horas más productivas</h2>
          <p>{data.bestHour === null ? "Tiempo registrado en cada hora del día." : "Tu hora con más tiempo registrado es de " + hourRange(data.bestHour) + "."}</p>
        </div>
        <span className="insight-badge"><Sun size={14} aria-hidden="true" />Hora de Bogotá</span>
      </div>
      {peak < 1 ? (
        <div className="empty-list"><Clock3 size={25} /><p>Todavía no hay tiempo registrado en este periodo.</p></div>
      ) : (
        <div className="column-chart hour-chart">
          {data.hours.map((value, hour) => (
            <div className={"column" + (hour === data.bestHour ? " best" : "")} key={hour} tabIndex={0} aria-label={hourRange(hour) + ": " + minutes(value) + "."}>
              <span className="column-track" aria-hidden="true">{value >= 0.5 && <span className="column-bar" style={{ height: value / peak * 100 + "%" }} />}</span>
              <span className="column-label" aria-hidden="true">{hour % 3 === 0 ? hour : ""}</span>
              <span className="chart-tooltip" aria-hidden="true"><strong>{hourRange(hour)}</strong><span>{minutes(value)}</span></span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function balanceState({ actual, target }: ClientBalance) {
  if (target === 0) return { tone: "excluded", label: "Sin objetivo", Icon: Minus };
  const gap = actual - target;
  if (Math.abs(gap) <= BALANCE_TOLERANCE) return { tone: "balanced", label: "Equilibrado", Icon: Check };
  return gap < 0 ? { tone: "under", label: "Por debajo", Icon: ArrowDown } : { tone: "over", label: "Por encima", Icon: ArrowUp };
}

export function ClientBalanceCard({ tasks, data, targets, saveTargets, edit, start }: {
  tasks: Task[]; data: Productivity; targets: ClientTargets; saveTargets: (targets: ClientTargets) => void;
  edit: (id: string) => void; start: (id: string) => void;
}) {
  const [draft, setDraft] = useState<Record<string, string> | null>(null);

  const rows = clientBalance(tasks, data.minutesByClient, targets);
  const logged = rows.reduce((sum, row) => sum + (row.target > 0 ? row.minutes : 0), 0);
  const focus = rows.filter((row) => row.missing >= 1).sort((a, b) => b.missing - a.missing)[0];
  const draftTotal = draft ? Object.values(draft).reduce((sum, value) => sum + (Number(value) || 0), 0) : 0;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || draftTotal <= 0) return;
    saveTargets({ ...targets, ...Object.fromEntries(Object.entries(draft).map(([key, value]) => [key, Math.min(100, Math.max(0, Number(value) || 0))])) });
    setDraft(null);
  }

  const openEditor = () => setDraft(Object.fromEntries(rows.map((row) => [row.key, String(Math.round(row.target * 100))])));
  const equalShares = () => setDraft(Object.fromEntries(rows.map((row) => [row.key, String(Math.round(100 / rows.length))])));

  return (
    <section className="card insight-card balance-card" aria-labelledby="balance-heading">
      <div className="analysis-card-heading">
        <div>
          <h2 id="balance-heading">Equilibrio entre clientes</h2>
          <p>El tiempo que registraste para cada cliente frente a la proporción que quieres mantener.</p>
        </div>
        {rows.length > 0 && !draft && <button className="button secondary" onClick={openEditor}><Scale size={16} />Ajustar proporción</button>}
      </div>

      {rows.length === 0 ? (
        <div className="empty-list"><Users size={25} /><p>Asigna un cliente a tus tareas (campo «Cliente» al crearlas o editarlas) para ver cómo repartes tu tiempo.</p></div>
      ) : draft ? (
        <form className="balance-editor" onSubmit={submit}>
          <p className="balance-hint">Indica qué porcentaje de tu tiempo quieres dedicar a cada cliente. Pon 0 para dejar fuera a un cliente que ya no atiendes.</p>
          <ul>
            {rows.map((row) => (
              <li key={row.key}>
                <label htmlFor={"target-" + row.key}><ClientDot name={row.name} />{row.name}</label>
                <span className="percent-input">
                  <input id={"target-" + row.key} type="number" min="0" max="100" step="1" inputMode="numeric" value={draft[row.key] ?? ""}
                    onChange={(event) => setDraft({ ...draft, [row.key]: event.target.value })} />%
                </span>
              </li>
            ))}
          </ul>
          <p className={"balance-hint" + (draftTotal <= 0 ? " error" : "")} role="status">
            {draftTotal <= 0 ? "Al menos un cliente necesita un porcentaje mayor que 0." :
              draftTotal === 100 ? "Suman 100 %." : "Suman " + draftTotal + " %; se ajustarán de forma proporcional."}
          </p>
          <div className="balance-actions">
            <button type="button" className="button secondary" onClick={equalShares}>Repartir por igual</button>
            <button type="button" className="button secondary" onClick={() => setDraft(null)}>Cancelar</button>
            <button type="submit" className="button primary" disabled={draftTotal <= 0}>Guardar proporción</button>
          </div>
        </form>
      ) : (
        <>
          {focus ? (
            <div className="balance-focus">
              <Scale size={18} aria-hidden="true" />
              <div>
                <strong>Dedica unas {minutes(focus.missing)} a {focus.name} para equilibrar.</strong>
                <span>{focus.nextTask ? "Siguiente tarea: " : "No tiene tareas abiertas a tu cargo."}
                  {focus.nextTask && <button className="link-button" onClick={() => edit(focus.nextTask!.id)}>{focus.nextTask.title}</button>}
                  {focus.nextTask && " · " + statusLabels[statusOf(focus.nextTask)]}
                </span>
              </div>
              {focus.nextTask && statusOf(focus.nextTask) !== "running" &&
                <button className="button primary" onClick={() => start(focus.nextTask!.id)}><Play size={14} fill="currentColor" />Iniciar</button>}
            </div>
          ) : logged >= 1 && (
            <p className="balance-ok"><Check size={16} aria-hidden="true" />Tu tiempo está repartido según la proporción que fijaste.</p>
          )}
          {logged < 1 && <p className="balance-hint padded">Aún no registraste tiempo para tus clientes en este periodo.</p>}

          <div className="balance-legend" aria-hidden="true"><span><i className="fill" />Tiempo real</span><span><i className="marker" />Objetivo</span></div>
          <ul className="balance-list">
            {rows.map((row) => {
              const state = balanceState(row);
              const included = row.target > 0;
              const summary = row.name + ": " + minutes(row.minutes) + (included ? ", " + percent(row.actual) + " del tiempo; objetivo " + percent(row.target) : ", fuera del equilibrio") + ". " + state.label +
                (row.missing >= 1 ? ". Le faltan " + minutes(row.missing) : "") + ". " + row.open + (row.open === 1 ? " tarea abierta." : " tareas abiertas.");
              return (
                <li key={row.key} tabIndex={0} aria-label={summary}>
                  <span className="balance-name" aria-hidden="true"><strong><ClientDot name={row.name} />{row.name}</strong><small>{minutes(row.minutes)} · {row.open} {row.open === 1 ? "abierta" : "abiertas"}</small></span>
                  <span className="balance-track" aria-hidden="true">
                    {included && row.actual > 0 && <span className="balance-fill" style={{ width: row.actual * 100 + "%" }} />}
                    {row.target > 0 && <span className="balance-marker" style={{ left: row.target * 100 + "%" }} />}
                  </span>
                  <span className="balance-share" aria-hidden="true">{included ? <>{percent(row.actual)}<small> / {percent(row.target)}</small></> : <small>—</small>}</span>
                  <span className={"balance-state " + state.tone} aria-hidden="true"><state.Icon size={12} />{state.label}</span>
                  <span className="chart-tooltip" aria-hidden="true">
                    <strong>{row.name}</strong>
                    <span>Tiempo: {minutes(row.minutes)}{included && " (" + percent(row.actual) + ")"}</span>
                    <span>{included ? "Objetivo: " + percent(row.target) : "Fuera del equilibrio (objetivo 0 %)"}</span>
                    {row.missing >= 1 && <span>Le faltan {minutes(row.missing)} para su proporción</span>}
                  </span>
                </li>
              );
            })}
          </ul>
          {data.unassignedMinutes >= 1 && <p className="balance-hint padded">{minutes(data.unassignedMinutes)} registrados en tareas sin cliente, que no cuentan para el equilibrio.</p>}
        </>
      )}
    </section>
  );
}
