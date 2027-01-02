"use client";

import { ChevronDown, ChevronRight, ChevronUp, Layers, Pencil, Ungroup, X } from "lucide-react";
import { type FormEvent, type HTMLAttributes, useState } from "react";
import { blockProgress, layoutLimits, type TaskBlock } from "./task-layout";
import { durationLabel, type Task } from "./tasks";

/** Moves one place up or down; missing at the ends of the list. */
export type Steps = { up?: () => void; down?: () => void };

export function MoveButtons({ name, up, down }: Steps & { name: string }) {
  return (
    <span className="row-order">
      <button disabled={!up} onClick={up} title="Subir" aria-label={"Subir " + name}><ChevronUp size={14} /></button>
      <button disabled={!down} onClick={down} title="Bajar" aria-label={"Bajar " + name}><ChevronDown size={14} /></button>
    </span>
  );
}

/** value: from 0 to 1. Hidden from screen readers: the same progress is always written next to it. */
export function ProgressBar({ value }: { value: number }) {
  return <span className={"progress-bar" + (value >= 1 ? " complete" : "")} aria-hidden="true"><span style={{ width: value * 100 + "%" }} /></span>;
}

/** The heading row of a block. tasks: those of the block that belong to this list. */
export function BlockRow({ block, tasks, className, drag, steps, toggle, rename, remove }: {
  block: TaskBlock; tasks: Task[]; className: string; /** Missing for a finished block, which is not moved. */ drag?: HTMLAttributes<HTMLTableRowElement>; steps?: Steps;
  toggle: () => void; rename: (name: string) => void; remove: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const done = tasks.filter((task) => task.finishedAt !== null).length;
  const progress = blockProgress(tasks);
  // Only a complete block reads 100 %.
  const percent = progress < 1 ? Math.min(99, Math.round(progress * 100)) : 100;
  const minutes = tasks.reduce((sum, task) => sum + (task.finishedAt === null ? task.effort ?? 0 : 0), 0);

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get("name")).trim();
    if (!name) return;
    if (name !== block.name) rename(name);
    setEditing(false);
  }

  return (
    <tr className={"block-row " + className} draggable={Boolean(drag) && !editing} {...drag}>
      <td colSpan={4}>
        <div className="block-heading">
          {steps && <MoveButtons name={"el bloque " + block.name} {...steps} />}
          {editing ? (
            <form className="block-name-form" onSubmit={save} onKeyDown={(event) => { if (event.key === "Escape") setEditing(false); }}>
              <input name="name" aria-label="Nombre del bloque" defaultValue={block.name} maxLength={layoutLimits.name} required autoFocus />
              <button className="button secondary" type="submit">Guardar</button>
            </form>
          ) : (
            <button className="block-toggle" aria-expanded={!block.collapsed} onClick={toggle}>
              {block.collapsed ? <ChevronRight size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
              <strong>{block.name}</strong>
              <small>{tasks.length ? done + "/" + tasks.length + " hechas · " + percent + " %" : "Sin tareas aquí"}{minutes > 0 && " · " + durationLabel(minutes)}</small>
              {tasks.length > 0 && <ProgressBar value={progress} />}
            </button>
          )}
          <button className="icon-button" title="Cambiar nombre" aria-label={"Cambiar nombre de " + block.name} onClick={() => setEditing(!editing)}>
            {editing ? <X size={15} /> : <Pencil size={14} />}
          </button>
          <button className="icon-button" title="Deshacer bloque (conserva sus tareas)" aria-label={"Deshacer el bloque " + block.name} onClick={remove}><Ungroup size={16} /></button>
        </div>
      </td>
    </tr>
  );
}

/** Moves a task to a block without dragging, for the keyboard and touch screens. */
export function BlockSelect({ task, blocks, finished, current, move, create }: {
  task: Task; blocks: TaskBlock[]; /** Adding a task to one of these makes it active again. */ finished: TaskBlock[]; current?: TaskBlock; move: (blockId: string | null) => void; create: () => void;
}) {
  return (
    <span className={"block-select" + (current ? " active" : "")} title={current ? "En el bloque " + current.name : "Mover a un bloque"}>
      <Layers size={14} aria-hidden="true" />
      <select aria-label={"Bloque de " + task.title} value={current?.id ?? ""}
        onChange={(event) => event.target.value === "new" ? create() : move(event.target.value || null)}>
        <option value="">Sin bloque</option>
        {blocks.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        {finished.length > 0 && <optgroup label="Bloques terminados">{finished.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</optgroup>}
        <option value="new">Nuevo bloque…</option>
      </select>
    </span>
  );
}

/** Names a new block while its tasks are chosen in the list. */
export function BlockForm({ count, create, cancel }: { count: number; create: (name: string) => void; cancel: () => void }) {
  return (
    <form className="block-form" onKeyDown={(event) => { if (event.key === "Escape") cancel(); }} onSubmit={(event) => {
      event.preventDefault();
      const name = String(new FormData(event.currentTarget).get("name")).trim();
      if (name) create(name);
    }}>
      <label>Nombre del bloque<input name="name" placeholder="Ej.: Mañana, Correos, Cliente X" maxLength={layoutLimits.name} required autoFocus autoComplete="off" /></label>
      <button className="button primary" type="submit">Crear bloque{count > 0 && " (" + count + ")"}</button>
      <button className="button secondary" type="button" onClick={cancel}>Cancelar</button>
      <p role="status">{count ? count + (count === 1 ? " tarea elegida." : " tareas elegidas.") : "Marca en la lista las tareas que irán juntas, o créalo vacío."}</p>
    </form>
  );
}
