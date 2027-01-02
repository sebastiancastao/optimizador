"use client";

import { ArrowRight, ChevronDown, CornerDownRight, FolderKanban, Link2, Pencil, Plus } from "lucide-react";
import { type FormEvent, useState } from "react";
import { cleanProjectName, inheritSubtasks, matchProject, nextOf, previousOf, previousOptions, projectGroups, projectKey, projectNames, projectOf, sameClient } from "./projects";
import { durationLabel, goalLabel, PROJECT_NAME_LIMIT, shownStatus, statusLabel, type Task, type TaskFields } from "./tasks";

export function LinkBadges({ task, tasks }: { task: Task; tasks: Task[] }) {
  const project = projectOf(task);
  const previous = previousOf(task, tasks);
  return <>
    {project && <span className="quality-badge project" title={"Proyecto: " + project}><FolderKanban size={11} aria-hidden="true" /><span>{project}</span></span>}
    {previous && <span className="quality-badge follows" title={"Continúa «" + previous.title + "»"}><Link2 size={11} aria-hidden="true" />Continuación</span>}
  </>;
}

/** The project and the previous task, inside the task editor. client: the name typed there. */
export function LinkFields({ task, tasks, client, project, setProject, follows, setFollows, bringSubtasks, open, continueTask }: {
  task?: Task; tasks: Task[]; client: string | null; project: string; setProject: (name: string) => void; follows: string; setFollows: (id: string, previous?: Task) => void;
  /** Missing when the previous task has no subtasks or progress to add. */ bringSubtasks?: () => void; open: (id: string) => void; continueTask?: () => void;
}) {
  const options = previousOptions(tasks, client, task?.id);
  const selected = options.find(({ id }) => id === follows);
  // The current choice stays available however old it is.
  const shown = selected && options.indexOf(selected) >= 100 ? [selected, ...options.slice(0, 100)] : options.slice(0, 100);
  const next = task ? nextOf(task, tasks) : [];
  const moved = task && (next.length > 0 || previousOf(task, tasks)) && !sameClient(task, { client });
  return (
    <fieldset className="link-fields">
      <legend>Proyecto y continuación <span className="optional">(opcional)</span></legend>
      {!client ? <p className="form-hint">Elige un cliente para enlazarla con otras tareas de la misma marca.</p> : (
        <div className="form-grid">
          <label>Proyecto<input list="project-options" maxLength={PROJECT_NAME_LIMIT} value={project} onChange={(event) => setProject(event.target.value)} placeholder="Ej. Lanzamiento web" autoComplete="off" />
            <datalist id="project-options">{projectNames(tasks, client).map((name) => <option key={name} value={name} />)}</datalist></label>
          <label>Continúa a<span className="select-wrap"><select value={selected ? follows : ""} disabled={!options.length} onChange={(event) => {
            const previous = options.find(({ id }) => id === event.target.value);
            setFollows(event.target.value, previous);
            if (previous && !project.trim()) setProject(projectOf(previous) ?? "");
          }}>
            <option value="">{options.length ? "Ninguna tarea" : "No hay otras tareas"}</option>
            {shown.map((item) => <option key={item.id} value={item.id}>{item.title} · {statusLabel(item)}</option>)}
          </select><ChevronDown aria-hidden="true" size={14} /></span></label>
        </div>
      )}
      {moved && <p className="form-hint">Al cambiar de cliente dejará de estar enlazada con las tareas del anterior.</p>}
      {(selected || next.length > 0 || continueTask) && (
        <div className="link-list">
          {selected && <span><CornerDownRight size={13} aria-hidden="true" />Viene de <button type="button" className="link-button" onClick={() => open(selected.id)}>{selected.title}</button></span>}
          {selected && bringSubtasks && <button type="button" className="link-button" onClick={bringSubtasks}>Traer sus subtareas y su avance</button>}
          {next.map((item) => <span key={item.id}><ArrowRight size={13} aria-hidden="true" />Sigue en <button type="button" className="link-button" onClick={() => open(item.id)}>{item.title}</button></span>)}
          {continueTask && <button type="button" className="link-button" onClick={continueTask}>Crear su continuación</button>}
        </div>
      )}
    </fieldset>
  );
}

export type ProjectTarget = { client: string; name: string | null; ids: string[] };

/** The projects of one client, with their tasks in order. */
export function ProjectsSection({ tasks, client, now, open, add, edit }: {
  tasks: Task[]; client: string; now: number; open: (id: string) => void; add: (draft: Partial<TaskFields>) => void; edit: (target: ProjectTarget) => void;
}) {
  const [expanded, setExpanded] = useState<string[]>([]);
  const groups = projectGroups(tasks, client, now);
  return (
    <section className="card projects-card" aria-labelledby="projects-heading">
      <div className="projects-heading">
        <div><h2 id="projects-heading">Proyectos · {client}</h2>{!groups.length && <p>Reúne en un proyecto las tareas de esta marca que van juntas, o enlázalas como continuación.</p>}</div>
        <button className="button secondary" onClick={() => edit({ client, name: null, ids: [] })}><Plus size={15} />Nuevo proyecto</button>
      </div>
      {groups.length > 0 && <ul className="project-list">{groups.map((group) => {
        const all = expanded.includes(group.key) || group.tasks.length <= 6;
        // Collapsed, show where the work is now.
        const from = all ? 0 : Math.min(group.tasks.length - 5, Math.max(0, group.tasks.findIndex((task) => task.finishedAt === null) - 1));
        const visible = all ? group.tasks : group.tasks.slice(from, from + 5);
        const title = group.name ?? "Continuación de «" + group.tasks[0].title + "»";
        const last = group.tasks.at(-1)!;
        return (
          <li key={group.key}>
            <div className="project-title">
              {group.name ? <FolderKanban size={16} aria-hidden="true" /> : <Link2 size={16} aria-hidden="true" />}
              <strong>{title}
                <small>{group.done} de {group.tasks.length} {group.tasks.length === 1 ? "terminada" : "terminadas"}{group.minutes >= 1 && " · " + durationLabel(Math.round(group.minutes))}</small></strong>
              <button className="icon-button" title={group.name ? "Editar proyecto" : "Convertir en proyecto"} aria-label={(group.name ? "Editar proyecto " : "Convertir en proyecto: ") + title}
                onClick={() => edit({ client, name: group.name, ids: group.tasks.map(({ id }) => id) })}><Pencil size={14} /></button>
              <button className="icon-button" title="Añadir tarea" aria-label={"Añadir tarea a " + title}
                onClick={() => add({ client, project: group.name, ...(group.name ? {} : { follows: last.id, subtasks: inheritSubtasks(last) }), category: last.category })}><Plus size={16} /></button>
            </div>
            <span className="balance-track" aria-hidden="true"><span className="balance-fill" style={{ width: group.done / group.tasks.length * 100 + "%" }} /></span>
            <ol>{visible.map((task) => {
              const previous = previousOf(task, tasks);
              return (
                <li key={task.id}>
                  <button className="link-button" onClick={() => open(task.id)}>{task.title}</button>
                  <span className={"task-status " + shownStatus(task)}>{statusLabel(task)}</span>
                  {task.finishedAt === null && task.goal !== null && <small>Meta {goalLabel(task.goal, now)}</small>}
                  {previous && <small className="project-previous"><CornerDownRight size={12} aria-hidden="true" />Continúa «{previous.title}»</small>}
                </li>
              );
            })}</ol>
            {group.tasks.length > 6 && <button className="link-button" onClick={() => setExpanded((keys) => all ? keys.filter((key) => key !== group.key) : [...keys, group.key])}>{all ? "Ver menos" : "Ver las " + group.tasks.length + " tareas"}</button>}
          </li>
        );
      })}</ul>}
    </section>
  );
}

export function ProjectForm({ target, tasks, save, close }: { target: ProjectTarget; tasks: Task[]; save: (name: string, ids: string[]) => void; close: () => void }) {
  const [name, setName] = useState(target.name ?? "");
  const [chosen, setChosen] = useState(target.ids);
  const options = previousOptions(tasks, target.client);
  const [listed] = useState(() => [...options].sort((a, b) => Number(target.ids.includes(b.id)) - Number(target.ids.includes(a.id))).map(({ id }) => id));
  const clean = cleanProjectName(name);
  const merged = clean && projectNames(tasks, target.client).some((item) => projectKey(item) === projectKey(clean)) && (!target.name || projectKey(target.name) !== projectKey(clean));
  return (
    <form className="task-form" onSubmit={(event: FormEvent) => {
      event.preventDefault();
      const final = target.name && projectKey(target.name) === projectKey(clean) ? clean : matchProject(name, target.client, tasks);
      if (final) save(final, chosen);
    }}>
      <label>Nombre del proyecto<input autoFocus required pattern=".*\S.*" maxLength={PROJECT_NAME_LIMIT} value={name} onChange={(event) => setName(event.target.value)} placeholder="Ej. Lanzamiento web" /></label>
      {merged && <div className="form-hint">{target.client} ya tiene un proyecto con ese nombre: las tareas se unirán a él.</div>}
      <fieldset className="project-picker"><legend>Tareas de {target.client} ({chosen.length})</legend>
        {listed.length ? <ul>{listed.map((id) => {
          const task = options.find((item) => item.id === id);
          if (!task) return null;
          const other = projectOf(task);
          return <li key={id}><label className="checkbox-field"><input type="checkbox" checked={chosen.includes(id)} onChange={() => setChosen((ids) => ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id])} />
            <span>{task.title}<small>{statusLabel(task)}{other && (!target.name || projectKey(other) !== projectKey(target.name)) && " · En «" + other + "»"}</small></span></label></li>;
        })}</ul> : <p className="form-hint">Este cliente todavía no tiene tareas.</p>}</fieldset>
      {target.name && !chosen.length && <div className="form-hint">Sin tareas, el proyecto desaparece. Las tareas se conservan.</div>}
      <div className="dialog-footer">
        <button type="button" className="button secondary" onClick={close}>Cancelar</button>
        <button type="submit" className="button primary" disabled={!target.name && !chosen.length}>Guardar proyecto</button>
      </div>
    </form>
  );
}
