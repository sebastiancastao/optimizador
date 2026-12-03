"use client";

import { Bot, Building2, Check, Pencil, Plus, ShieldAlert, Trash2 } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";
import { clientStyle } from "./client-ui";
import {
  allClients, cleanClientName, CLIENT_COLORS, type ClientColor, type ClientFilter, clientKey, clientPalette, type ClientRegistry,
  matchesClient, nextColor, NO_CLIENT,
} from "./clients";
import { type QualityLinks, qualityState } from "./quality";
import { CLIENT_NAME_LIMIT, durationLabel, elapsed, fromLocalTime, dayKey, isAgentTask, type Task } from "./tasks";

const minute = 60_000;
const week = 7 * 86_400_000;

type Stats = { open: number; done: number; minutes: number; agents: number; unreviewed: number };

function statsFor(tasks: Task[], now: number, links: QualityLinks): Stats {
  const since = fromLocalTime(dayKey(now)) - week + 86_400_000;
  return {
    open: tasks.filter((task) => task.finishedAt === null).length,
    done: tasks.filter((task) => task.finishedAt !== null).length,
    minutes: Math.round(tasks.filter((task) => !isAgentTask(task)).reduce((sum, task) => sum + elapsed(task, now, since), 0) / minute),
    agents: tasks.filter(isAgentTask).length,
    unreviewed: tasks.filter((task) => qualityState(task, links).kind === "unreviewed").length,
  };
}

export default function ClientsView({ tasks, now, registry, links, filter, setFilter, editClient, children }: {
  tasks: Task[]; now: number; registry: ClientRegistry; links: QualityLinks; filter: ClientFilter;
  setFilter: (filter: ClientFilter) => void; editClient: (key?: string) => void; children: ReactNode;
}) {
  const clients = allClients(tasks, registry);
  const withoutClient = tasks.filter((task) => matchesClient(task, NO_CLIENT));
  const select = (key: string) => setFilter(filter === key ? "" : key);

  return (
    <div className="clients-view">
      <section className="client-grid" aria-label="Clientes">
        {clients.map((client) => {
          const own = tasks.filter((task) => matchesClient(task, client.key));
          const stats = statsFor(own, now, links);
          return (
            <article key={client.key} className={"client-card card" + (filter === client.key ? " selected" : "")} style={clientStyle(client.color)}>
              <button className="client-card-main" aria-pressed={filter === client.key} onClick={() => select(client.key)}>
                <span className="client-avatar" aria-hidden="true">{client.name.slice(0, 1).toLocaleUpperCase("es")}</span>
                <span className="client-card-text">
                  <strong>{client.name}</strong>
                  <small>{stats.open} {stats.open === 1 ? "abierta" : "abiertas"} · {stats.done} {stats.done === 1 ? "terminada" : "terminadas"}</small>
                </span>
              </button>
              <button className="icon-button client-edit" title="Editar cliente" aria-label={"Editar cliente " + client.name} onClick={() => editClient(client.key)}><Pencil size={15} /></button>
              <dl className="client-stats">
                <div><dt>Últimos 7 días</dt><dd>{durationLabel(stats.minutes)}</dd></div>
                <div><dt>Con IA</dt><dd><Bot size={13} aria-hidden="true" />{stats.agents}</dd></div>
              </dl>
              {stats.unreviewed > 0 ? (
                <p className="client-alert"><ShieldAlert size={14} aria-hidden="true" />{stats.unreviewed === 1 ? "1 tarea de IA sin revisar" : stats.unreviewed + " tareas de IA sin revisar"}</p>
              ) : stats.agents > 0 && <p className="client-ok"><Check size={14} aria-hidden="true" />Resultados de IA revisados</p>}
              {!client.saved && <p className="client-unsaved">Solo aparece en tareas. <button className="link-button" onClick={() => editClient(client.key)}>Guardar cliente</button></p>}
            </article>
          );
        })}
        {withoutClient.length > 0 && (
          <article className={"client-card card no-client" + (filter === NO_CLIENT ? " selected" : "")}>
            <button className="client-card-main" aria-pressed={filter === NO_CLIENT} onClick={() => select(NO_CLIENT)}>
              <span className="client-avatar" aria-hidden="true"><Building2 size={17} /></span>
              <span className="client-card-text"><strong>Sin cliente</strong><small>{withoutClient.length} {withoutClient.length === 1 ? "tarea" : "tareas"}</small></span>
            </button>
          </article>
        )}
        <button className="client-card client-new" onClick={() => editClient()}><Plus size={19} />Nuevo cliente</button>
      </section>

      {clients.length === 0 && <p className="clients-empty">Crea tus clientes para darles un color y ver sus tareas juntas. También se crean solos al escribir un cliente nuevo en una tarea.</p>}

      {filter ? children : clients.length > 0 && <p className="clients-empty">Elige un cliente para ver sus tareas.</p>}
    </div>
  );
}

/** Creates or edits a client. Giving it another client's name merges both. */
export function ClientEditor({ clientKey: key, tasks, registry, save, remove, close }: {
  clientKey?: string; tasks: Task[]; registry: ClientRegistry;
  save: (previousKey: string | undefined, name: string, color: ClientColor) => void; remove: (key: string) => void; close: () => void;
}) {
  const clients = allClients(tasks, registry);
  const current = key === undefined ? undefined : clients.find((client) => client.key === key);
  const [name, setName] = useState(current?.name ?? "");
  const [color, setColor] = useState<ClientColor>(current?.color ?? nextColor(registry));
  const [error, setError] = useState("");
  const clean = cleanClientName(name);
  const other = clean ? clients.find((client) => client.key === clientKey(clean) && client.key !== key) : undefined;
  const taskCount = current ? tasks.filter((task) => matchesClient(task, current.key)).length : 0;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!clean) return setError("Escribe el nombre del cliente.");
    if (!current && other) return setError("Ya tienes un cliente llamado «" + other.name + "».");
    save(key, clean, color);
  }

  return (
    <form className="task-form client-form" onSubmit={submit}>
      <label>Nombre<input autoFocus required maxLength={CLIENT_NAME_LIMIT} value={name} onChange={(event) => { setName(event.target.value); setError(""); }} placeholder="Ej. Acme" /></label>
      <fieldset className="color-field">
        <legend>Color</legend>
        <div>
          {CLIENT_COLORS.map((option) => (
            <label key={option} className="color-swatch" style={clientStyle(option)} title={clientPalette[option].label}>
              <input type="radio" name="client-color" value={option} checked={color === option} onChange={() => setColor(option)} />
              <span aria-hidden="true">{color === option && <Check size={14} />}</span>
              <span className="sr-only">{clientPalette[option].label}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="client-preview" style={clientStyle(color)}><span className="client-tag"><i aria-hidden="true" />{clean || "Cliente"}</span></div>
      {current && other && <div className="form-hint merge-hint">Se unirá con «{other.name}»: sus {taskCount} {taskCount === 1 ? "tarea pasará" : "tareas pasarán"} a ese cliente.</div>}
      {current && taskCount > 0 && clean && current.name !== clean && !other && <div className="form-hint">Se cambiará el nombre en {taskCount === 1 ? "1 tarea" : "sus " + taskCount + " tareas"}.</div>}
      {error && <div className="form-error" role="alert">{error}</div>}
      <div className="dialog-footer editor-footer">
        {current?.saved && (taskCount === 0
          ? <button type="button" className="button delete-task" onClick={() => remove(current.key)}><Trash2 size={17} />Eliminar cliente</button>
          : <span className="client-delete-hint">Para eliminarlo, quítalo de sus tareas o únelo con otro cliente.</span>)}
        <button type="button" className="button secondary" onClick={close}>Cancelar</button>
        <button type="submit" className="button primary">{current?.saved ? "Guardar cambios" : "Guardar cliente"}</button>
      </div>
    </form>
  );
}
