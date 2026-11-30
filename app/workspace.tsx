"use client";

import {
  Activity, Bot, CalendarDays, ChartNoAxesGantt, Check, CheckCircle2, ChevronDown, ChevronRight, ClipboardList,
  Clock3, Copy, FileText, Flag, LayoutGrid, ListChecks, Mail, MoreHorizontal,
  Pause, Play, Plus, ScanText, Sparkles, Square, Target, Timer, Trash2, UserRound, Users, X, Zap,
} from "lucide-react";
import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { acceptUpload, type CloudStatus, queueChanges, syncWorkspace } from "./cloud";
import HandwritingReader from "./handwriting-reader";
import type { TaskDraft } from "./handwriting";
import ParallelTimeline from "./parallel-timeline";
import {
  agentPrompt, categories, type Category, clockTime, dayKey, durationLabel, elapsed,
  type Execution, fromLocalTime, fullDate, goalLabel, isAgentTask, isExampleTask, newTask, type Opportunity,
  opportunitiesFor, statusLabels, statusOf, STORAGE_KEY, type Task, type TaskFields,
  timerLabel, trackTask, type WorkspaceData,
} from "./tasks";

const initialTime = Date.UTC(2026, 10, 25, 15);
const emptyWorkspace: WorkspaceData = { version: 1, tasks: [] };
const minute = 60_000;
const navigation = [
  { id: "resumen", label: "Resumen", icon: LayoutGrid },
  { id: "tareas", label: "Mis tareas", icon: ListChecks },
  { id: "paralelo", label: "En paralelo", icon: ChartNoAxesGantt },
  { id: "automatizacion", label: "Automatización", icon: Sparkles },
] as const;

type View = (typeof navigation)[number]["id"];
type Filter = "all" | "open" | "done";
type SaveAction = "save" | "start" | "finish";
type Overlay =
  | { kind: "task"; id?: string; draft?: TaskDraft }
  | { kind: "agent"; id: string }
  | { kind: "delete"; id: string }
  | { kind: "note" };

const categoryIcons = { focus: FileText, admin: Mail, meetings: Users, planning: ClipboardList, personal: UserRound };

function readWorkspace(): WorkspaceData | null {
  const raw = window.localStorage.getItem(STORAGE_KEY);
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as Partial<WorkspaceData> | null;
    if (data?.version !== 1 || !Array.isArray(data.tasks)) return null;
    const cloud = data.cloud && Array.isArray(data.cloud.pending) ? data.cloud : undefined;
    return {
      version: 1,
      tasks: data.tasks.filter((task) => !isExampleTask(task)),
      cloud: cloud ? { ...cloud, pending: cloud.pending.filter(({ task, id }) => !isExampleTask(task ?? { id })) } : undefined,
    };
  } catch {
    return null;
  }
}

function getView(): View {
  const hash = window.location.hash.slice(1);
  return navigation.find(({ id }) => id === hash)?.id ?? "resumen";
}

export default function Workspace() {
  const [data, setData] = useState(emptyWorkspace);
  const dataRef = useRef(data);
  const unsavedChanges = useRef(false);
  const requestSync = useRef<() => void>(() => {});
  const [now, setNow] = useState(initialTime);
  const [view, setView] = useState<View>("resumen");
  const [filter, setFilter] = useState<Filter>("all");
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const [toast, setToast] = useState("");
  const [storageError, setStorageError] = useState(false);
  const [cloudStatus, setCloudStatus] = useState<CloudStatus>("local");
  const hasActiveTask = data.tasks.some((task) => task.runningSince !== null);

  const latestData = useCallback(() => {
    try {
      if (!unsavedChanges.current) return readWorkspace() ?? dataRef.current;
    } catch {
      setStorageError(true);
    }
    return dataRef.current;
  }, []);

  const persist = useCallback((next: WorkspaceData) => {
    dataRef.current = next;
    setData(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      unsavedChanges.current = false;
      setStorageError(false);
    } catch {
      unsavedChanges.current = true;
      setStorageError(true);
    }
  }, []);

  useEffect(() => {
    function replace(next: WorkspaceData) {
      dataRef.current = next;
      setData(next);
    }

    setNow(Date.now());
    setView(getView());

    try {
      const saved = readWorkspace();
      if (saved) replace(saved);
    } catch {
      setStorageError(true);
    }

    const refreshTime = () => setNow(Date.now());
    const changeView = () => {
      setView(getView());
      setFilter("all");
      window.scrollTo({ top: 0 });
    };
    const syncTab = (event: StorageEvent) => {
      if (unsavedChanges.current || (event.key !== STORAGE_KEY && event.key !== null)) return;
      try {
        const saved = readWorkspace();
        if (saved) replace(saved);
      } catch {
        setStorageError(true);
      }
    };

    window.addEventListener("hashchange", changeView);
    window.addEventListener("storage", syncTab);
    document.addEventListener("visibilitychange", refreshTime);
    return () => {
      window.removeEventListener("hashchange", changeView);
      window.removeEventListener("storage", syncTab);
      document.removeEventListener("visibilitychange", refreshTime);
    };
  }, []);

  useEffect(() => {
    let stopped = false;
    let requestedAgain = false;
    let inFlight: AbortController | null = null;

    async function synchronize() {
      if (inFlight || stopped) {
        requestedAgain = true;
        return;
      }
      inFlight = new AbortController();
      const timeout = window.setTimeout(() => inFlight?.abort(), 15_000);
      try {
        const previous = latestData();
        const result = await syncWorkspace(previous, inFlight.signal);
        if (!stopped) {
          setCloudStatus(result.status);
          if (result.status === "saved") {
            const latest = latestData();
            if (previous.cloud?.revision !== latest.cloud?.revision && result.revision !== undefined &&
                result.revision < (latest.cloud?.revision ?? 0)) requestedAgain = true;
            persist(acceptUpload(latest, result.tasks, result.changes, result.revision));
          }
        }
      } catch {
        if (!stopped) setCloudStatus("pending");
      } finally {
        window.clearTimeout(timeout);
        inFlight = null;
        if (requestedAgain && !stopped) {
          requestedAgain = false;
          void synchronize();
        }
      }
    }

    const sync = () => { void synchronize(); };
    requestSync.current = sync;
    const timer = window.setInterval(sync, 30_000);
    const returnToPage = () => { if (document.visibilityState === "visible") sync(); };
    document.addEventListener("visibilitychange", returnToPage);
    window.addEventListener("online", sync);
    sync();

    return () => {
      stopped = true;
      requestSync.current = () => {};
      inFlight?.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", returnToPage);
      window.removeEventListener("online", sync);
    };
  }, [latestData, persist]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), hasActiveTask ? 1000 : 15_000);
    return () => window.clearInterval(timer);
  }, [hasActiveTask]);

  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(""), 3500);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  function commit(change: (tasks: Task[]) => Task[]) {
    const current = latestData();
    const tasks = change(current.tasks);
    const cloud = queueChanges(current, tasks);
    persist({ version: 1, tasks, cloud });
    if (cloud?.pending.length) requestSync.current();
  }

  function track(id: string, action: "start" | "pause" | "finish") {
    const timestamp = Date.now();
    let message = "";
    commit((tasks) => {
      const task = tasks.find((item) => item.id === id);
      if (!task || task.finishedAt !== null) return tasks;
      if (action === "start") {
        const previous = !isAgentTask(task) && tasks.find((item) => item.id !== id && item.runningSince !== null && !isAgentTask(item));
        message = previous ? "Pusiste en pausa «" + previous.title + "»." : "Cronómetro en marcha.";
      }
      if (action === "pause") message = "Tarea en pausa. Guardamos tu tiempo.";
      if (action === "finish") message = "Tarea terminada a las " + clockTime(timestamp) + ".";
      return trackTask(tasks, id, action, timestamp);
    });
    setNow(timestamp);
    if (message) setToast(message);
  }

  function saveTask(fields: TaskFields, id: string | undefined, action: SaveAction) {
    const timestamp = Date.now();
    const created = id ? null : newTask(fields, timestamp);
    const taskId = created?.id ?? id!;
    commit((tasks) => {
      const next = created ? [created, ...tasks] : tasks.map((task) => task.id === taskId ? { ...task, ...fields } : task);
      if (action !== "save") return trackTask(next, taskId, action, timestamp);
      const reassigned = tasks.find((task) => task.id === taskId);
      return reassigned && isAgentTask(reassigned) && fields.execution === "personal" && reassigned.runningSince !== null
        ? trackTask(next, taskId, "start", timestamp) : next;
    });
    setNow(timestamp);
    setOverlay(null);
    if (created) setFilter("all");
    setToast(action === "start" ? "Tarea creada. Cronómetro en marcha." : action === "finish" ? "Tarea terminada a las " + clockTime(timestamp) + "." : id ? "Cambios guardados." : "Tarea añadida.");
  }

  function removeTask(id: string) {
    commit((items) => items.filter((task) => task.id !== id));
    setOverlay(null);
    setToast("Tarea eliminada.");
  }

  const { tasks } = data;
  const active = tasks.find((task) => task.runningSince !== null && !isAgentTask(task));
  const lastPaused = tasks
    .filter((task) => statusOf(task) === "paused" && !isAgentTask(task))
    .sort((a, b) => (b.sessions.at(-1)?.end ?? 0) - (a.sessions.at(-1)?.end ?? 0))[0];
  const nextTask = tasks.find((task) => statusOf(task) === "pending" && !isAgentTask(task));
  const suggestions = opportunitiesFor(tasks, now);
  const savedMinutes = suggestions.reduce((sum, { savedMinutes }) => sum + (savedMinutes ?? 0), 0);
  const currentView = navigation.find(({ id }) => id === view)!;
  const editTask = overlay?.kind === "task" ? tasks.find(({ id }) => id === overlay.id) : undefined;
  const taskToDelete = overlay?.kind === "delete" ? tasks.find(({ id }) => id === overlay.id) : undefined;
  const agent = overlay?.kind === "agent" ? suggestions.find(({ task }) => task.id === overlay.id) : undefined;
  const addTask = () => setOverlay({ kind: "task" });
  const openTask = (id: string) => setOverlay({ kind: "task", id });
  const confirmRemoval = (id: string) => setOverlay({ kind: "delete", id });
  const openAgent = (id: string) => setOverlay({ kind: "agent", id });
  const closeOverlay = () => setOverlay(null);
  const pageDescriptions = {
    resumen: "Organiza tu tiempo y descubre qué puedes delegar a la IA.",
    tareas: "Registra lo que haces y fija una hora meta para terminar.",
    paralelo: "Compara tu horario con el de tus agentes de IA.",
    automatizacion: "Encuentra tareas que puedes simplificar con un agente de IA.",
  };
  const syncLabel = cloudStatus === "saved"
    ? data.cloud?.pending.length ? "Sincronizando con Supabase" : "Guardado en Supabase"
    : cloudStatus === "pending" ? "Guardado local · Sincronización pendiente" : "Guardado local";

  return (
    <div className="workspace">
      <aside className="sidebar">
        <a href="#resumen" className="brand" aria-label="Pulso, ir al resumen">
          <span className="brand-mark"><Activity size={23} strokeWidth={2.5} /></span>
          <span>Pulso<span className="brand-period">.</span></span>
        </a>
        <nav aria-label="Navegación principal" className="sidebar-nav">
          <div className="nav-label">Espacio de trabajo</div>
          {navigation.map(({ id, label, icon: Icon }) => (
            <a key={id} className={"nav-link" + (id === view ? " current" : "")} href={"#" + id} aria-current={id === view ? "page" : undefined}>
              <Icon size={19} strokeWidth={1.9} /> <span>{label}</span>
            </a>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="profile">
            <span className="profile-avatar"><UserRound size={18} strokeWidth={1.9} /></span>
            <span><strong>Espacio personal</strong><small role="status">{syncLabel}</small></span>
          </div>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="breadcrumbs"><span>Espacio de trabajo</span><ChevronRight aria-hidden="true" size={15} /><strong>{currentView.label}</strong></div>
          <div className="date-pill"><CalendarDays size={16} /><time dateTime={dayKey(now)}>{fullDate(now)}</time></div>
        </header>

        <main className="content">
          <div className="page-heading">
            <div>
              <h1>{view === "resumen" ? "Resumen de hoy" : currentView.label}</h1>
              <p>{pageDescriptions[view]}</p>
            </div>
            <div className="page-heading-actions">
              <button className="button secondary note-trigger" onClick={() => setOverlay({ kind: "note" })}><ScanText size={18} />Leer nota</button>
              <button className="button primary new-task" onClick={addTask}><Plus size={19} />Nueva tarea</button>
            </div>
          </div>

          {storageError && <p className="storage-error" role="alert">El navegador no pudo guardar los cambios. Mantén esta pestaña abierta para conservar tus tareas durante la sesión.</p>}
          {cloudStatus === "pending" && <p className="sync-notice" role="status">Tus cambios se guardan en este navegador mientras se recupera la conexión con Supabase.</p>}

          {view === "resumen" && (
            <>
              <Metrics tasks={tasks} now={now} savedMinutes={savedMinutes} suggestionCount={suggestions.length} />
              <div className="dashboard-grid">
                <div className="dashboard-main">
                  <FocusCard task={active ?? lastPaused} nextTask={nextTask} now={now} track={track} edit={openTask} add={addTask} />
                  <ParallelTimeline tasks={tasks} now={now} compact edit={openTask} track={track} />
                  <TaskList tasks={tasks} now={now} filter={filter} setFilter={setFilter} edit={openTask} track={track} add={addTask} remove={confirmRemoval} />
                </div>
                <Radar suggestions={suggestions} savedMinutes={savedMinutes} openAgent={openAgent} />
              </div>
            </>
          )}
          {view === "tareas" && (
            <div className="tasks-workspace">
              <FocusCard task={active ?? lastPaused} nextTask={nextTask} now={now} track={track} edit={openTask} add={addTask} />
              <TaskList tasks={tasks} now={now} filter={filter} setFilter={setFilter} edit={openTask} track={track} add={addTask} remove={confirmRemoval} />
            </div>
          )}
          {view === "paralelo" && <ParallelTimeline tasks={tasks} now={now} edit={openTask} track={track} />}
          {view === "automatizacion" && <Radar suggestions={suggestions} savedMinutes={savedMinutes} openAgent={openAgent} expanded />}
        </main>
      </div>

      {overlay?.kind === "task" && (overlay.id === undefined || editTask) && (
        <TaskEditor key={editTask?.id ?? "new"} task={editTask} draft={overlay.draft} now={now} close={closeOverlay}
          save={(fields, action) => saveTask(fields, editTask?.id, action)}
          remove={editTask ? () => removeTask(editTask.id) : undefined}
        />
      )}
      {taskToDelete && (
        <Dialog title="Eliminar tarea" close={closeOverlay}>
          <DeleteConfirmation task={taskToDelete} cancel={closeOverlay} remove={() => removeTask(taskToDelete.id)} />
        </Dialog>
      )}
      {overlay?.kind === "note" && (
        <Dialog title="Leer nota manuscrita" close={closeOverlay}>
          <HandwritingReader onUse={(draft) => setOverlay({ kind: "task", draft })} />
        </Dialog>
      )}
      {agent && <AgentDialog key={agent.task.id} opportunity={agent} close={closeOverlay} notify={setToast} assign={() => {
        commit((items) => items.map((task) => task.id === agent.task.id ? { ...task, execution: "agent" } : task));
        closeOverlay();
        setToast("Tarea marcada para un agente de IA.");
      }} />}
      <div className="toast-region" role="status" aria-live="polite">{toast && <div className="toast"><CheckCircle2 size={19} />{toast}</div>}</div>
    </div>
  );
}

function Metrics({ tasks, now, savedMinutes, suggestionCount }: { tasks: Task[]; now: number; savedMinutes: number; suggestionCount: number }) {
  const today = dayKey(now);
  const midnight = fromLocalTime(today);
  const completed = tasks.filter((task) => task.finishedAt !== null && dayKey(task.finishedAt) === today);
  const daily = tasks.filter((task) =>
    [task.createdAt, task.finishedAt, task.startedAt, task.goal].some((date) => date !== null && dayKey(date) === today) ||
    elapsed(task, now, midnight) > 0,
  );
  const time = Math.floor(tasks.reduce((sum, task) => sum + (isAgentTask(task) ? 0 : elapsed(task, now, midnight)), 0) / minute);
  const withGoal = completed.filter((task) => task.goal !== null);
  const onTime = withGoal.filter((task) => task.finishedAt! <= task.goal!).length;
  const statistics = [
    { icon: Clock3, tone: "indigo", name: "Tiempo de enfoque", value: durationLabel(time), detail: "Registrado hoy" },
    { icon: CheckCircle2, tone: "mint", name: "Completadas hoy", value: <>{completed.length}<span className="metric-total"> / {daily.length}</span></>, detail: "Tareas del día" },
    { icon: Target, tone: "amber", name: "Metas a tiempo", value: withGoal.length ? Math.round(onTime / withGoal.length * 100) + "%" : "—", detail: "De las completadas con meta" },
    { icon: Zap, tone: "violet", name: "Ahorro potencial", value: durationLabel(savedMinutes), detail: suggestionCount === 1 ? "1 oportunidad detectada" : suggestionCount + " oportunidades detectadas" },
  ];
  return (
    <section className="metrics" aria-label="Indicadores de hoy">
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

type Track = (id: string, action: "start" | "pause" | "finish") => void;

function FocusCard({ task, nextTask, now, track, edit, add }: {
  task?: Task; nextTask?: Task; now: number; track: Track; edit: (id: string) => void; add: () => void;
}) {
  const running = task?.runningSince != null;
  const goal = task?.goal ?? null;
  const remaining = goal === null ? null : Math.ceil((goal - now) / minute);
  const overdue = goal !== null && goal < now;
  const hasTask = Boolean(task);
  return (
    <section className="focus-card" aria-label="Sesión de enfoque">
      <div className="focus-decoration" aria-hidden="true">
        <i /><i /><i /><i /><span className="orbit-dot first" /><span className="orbit-dot second" />
      </div>
      <div className="focus-top">
        <div className="focus-status"><span className={running ? "live-dot" : "muted-dot"} />{running ? "En curso" : hasTask ? "En pausa" : "Sesión de enfoque"}</div>
        {task && <button className="focus-more icon-button" aria-label="Editar tarea activa" title="Editar tarea" onClick={() => edit(task.id)}><MoreHorizontal size={21} /></button>}
      </div>
      <h2>{task?.title ?? "Empieza a registrar tu tiempo"}</h2>
      <p className="focus-category">{task ? categories[task.category] : "Inicia una tarea para ver cuánto tiempo le dedicas."}</p>
      <div className="focus-bottom">
        <div className="focus-stats">
          <div className="focus-duration">
            <span className="focus-caption"><Timer size={15} />Tiempo transcurrido</span>
            <span className="timer" role="timer" aria-label="Tiempo transcurrido">{timerLabel(task ? elapsed(task, now) : 0)}</span>
          </div>
          <div className="focus-goal">
            <span className="focus-caption"><Flag size={14} />Hora meta</span>
            {task && goal === null ? <button className="set-goal" onClick={() => edit(task.id)}>Fijar meta</button> : <strong className="goal-time">{goal === null ? "—" : goalLabel(goal, now)}</strong>}
            {remaining !== null && <span className={"goal-remaining" + (overdue ? " overdue" : "")}>{overdue ? "Meta vencida" : remaining === 0 ? "La meta es ahora" : "Quedan " + durationLabel(remaining)}</span>}
          </div>
        </div>
        <div className="focus-actions">
          {task && running && <button className="button focus-pause" title="Pausar tarea" aria-label="Pausar tarea" onClick={() => track(task.id, "pause")}><Pause size={17} fill="currentColor" /></button>}
          {task && !running && <button className="button focus-pause" title="Reanudar tarea" aria-label="Reanudar tarea" onClick={() => track(task.id, "start")}><Play size={17} fill="currentColor" /></button>}
          {task ? (
            <button className="button focus-finish" onClick={() => track(task.id, "finish")}><Square size={14} fill="currentColor" />Terminar</button>
          ) : (
            <button className="button focus-finish" onClick={nextTask ? () => track(nextTask.id, "start") : add}>
              {nextTask ? <Play size={15} fill="currentColor" /> : <Plus size={18} />}
              {nextTask ? "Iniciar tarea" : "Nueva tarea"}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

function TaskList({ tasks, now, filter, setFilter, edit, track, add, remove }: {
  tasks: Task[]; now: number; filter: Filter; setFilter: (filter: Filter) => void;
  edit: (id: string) => void; track: Track; add: () => void; remove: (id: string) => void;
}) {
  const order = { running: 0, paused: 1, pending: 2, done: 3 };
  const visible = tasks.filter((task) => filter === "all" || (filter === "done" ? task.finishedAt !== null : task.finishedAt === null))
    .sort((a, b) => order[statusOf(a)] - order[statusOf(b)] || (b.finishedAt ?? 0) - (a.finishedAt ?? 0));
  const options = [
    { id: "all", label: "Todas" }, { id: "open", label: "Pendientes" }, { id: "done", label: "Terminadas" },
  ] as const;
  return (
    <section className="task-card card" aria-labelledby="task-heading">
      <div className="task-card-heading">
        <h2 id="task-heading">Mis tareas</h2>
        <button className="icon-button task-add" onClick={add} title="Añadir tarea" aria-label="Añadir tarea"><Plus size={20} /></button>
      </div>
      <div className="task-filters" aria-label="Filtrar tareas">
        {options.map(({ id, label }) => <button key={id} aria-pressed={filter === id} className={filter === id ? "selected" : ""} onClick={() => setFilter(id)}>{label}{id === "all" && <span>{tasks.length}</span>}</button>)}
      </div>
      {visible.length === 0 ? (
        <div className="empty-list"><ListChecks size={25} /><p>{filter === "done" ? "Todavía no has terminado tareas." : filter === "open" ? "No tienes tareas pendientes." : "Añade tu primera tarea para empezar."}</p>{filter !== "done" && <button className="button secondary" onClick={add}><Plus size={16} />Añadir tarea</button>}</div>
      ) : (
        <table className="task-table">
          <thead><tr><th scope="col">Tarea</th><th scope="col">Hora meta</th><th scope="col">Estado</th><th scope="col"><span className="sr-only">Acciones</span></th></tr></thead>
          <tbody>{visible.map((task) => {
            const Icon = categoryIcons[task.category];
            const status = statusOf(task);
            const overdue = task.goal !== null && (task.finishedAt ?? now) > task.goal;
            return (
              <tr key={task.id}>
                <td><button className="task-title" onClick={() => edit(task.id)}><span className={"task-category-icon " + task.category}><Icon size={17} /></span><span className="task-title-text"><strong>{task.title}</strong><small>{isAgentTask(task) ? "Agente de IA · " : ""}{categories[task.category]}</small></span></button></td>
                <td className={"table-goal" + (overdue ? " overdue" : "")}><span><Clock3 size={14} aria-hidden="true" />{goalLabel(task.goal, now)}</span></td>
                <td><span className={"task-status " + status}><i />{statusLabels[status]}</span></td>
                <td>
                  <div className="row-actions">
                    {status !== "done" &&
                      <button className={"icon-button row-track " + (status === "running" ? "running" : "")} title={status === "running" ? "Pausar tarea" : status === "paused" ? "Reanudar tarea" : "Iniciar tarea"} aria-label={(status === "running" ? "Pausar " : status === "paused" ? "Reanudar " : "Iniciar ") + task.title} onClick={() => track(task.id, status === "running" ? "pause" : "start")}>
                        {status === "running" ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
                      </button>}
                    <button className="icon-button row-delete" title="Eliminar tarea" aria-label={"Eliminar " + task.title} onClick={() => remove(task.id)}><Trash2 size={16} /></button>
                  </div>
                </td>
              </tr>
            );
          })}</tbody>
        </table>
      )}
    </section>
  );
}

function Radar({ suggestions, savedMinutes, openAgent, expanded = false }: {
  suggestions: Opportunity[]; savedMinutes: number; openAgent: (id: string) => void; expanded?: boolean;
}) {
  const visible = expanded ? suggestions : suggestions.slice(0, 3);
  return (
    <section className={"radar card" + (expanded ? " expanded" : "")} aria-labelledby="radar-heading">
      <div className="radar-header">
        <span className="icon-tile violet radar-mark"><Sparkles size={21} /></span>
        <div><h2 id="radar-heading">Radar de IA</h2><p>Oportunidades de automatización</p></div>
      </div>
      <div className="savings">
        <div><strong>{durationLabel(savedMinutes)}</strong><span>de ahorro estimado</span></div>
        <div className="savings-art" aria-hidden="true"><i /><i /><i /><Zap size={21} /></div>
      </div>
      {expanded && <p className="radar-method">El radar identifica patrones en tus tareas. El ahorro por ejecución se estima usando el tiempo registrado o previsto.</p>}
      <div className="ideas">
        <h3><Sparkles size={15} />{expanded ? "Todas las oportunidades" : "Sugerencias para ti"}</h3>
        {visible.length === 0 ? <p className="no-ideas">Añade una tarea con una descripción o márcala como recurrente para encontrar oportunidades.</p> :
          visible.map((idea) => {
            const Icon = categoryIcons[idea.task.category];
            return (
              <button className="idea" key={idea.task.id} onClick={() => openAgent(idea.task.id)} aria-label={"Ver oportunidad para " + idea.task.title}>
                <span className={"task-category-icon " + idea.task.category}><Icon size={17} /></span>
                <span className="idea-text"><strong>{idea.task.title}</strong><small>{idea.agent}</small>{expanded && <span className="idea-detail">{idea.recommendation}</span>}</span>
                {idea.savedMinutes !== null && <span className="saving-badge">~{durationLabel(idea.savedMinutes)}</span>}
              </button>
            );
          })}
      </div>
      {!expanded && <a className="button radar-link" href="#automatizacion">Ver oportunidades</a>}
    </section>
  );
}

function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog ref={dialog} className="dialog" aria-labelledby="dialog-title" onCancel={close} onClick={(event) => {
      if (event.currentTarget === event.target) close();
    }}>
      <div className="dialog-inner">
        <div className="dialog-header"><h2 id="dialog-title">{title}</h2><button className="icon-button" aria-label="Cerrar" onClick={close}><X size={22} /></button></div>
        {children}
      </div>
    </dialog>
  );
}

function DeleteConfirmation({ task, cancel, remove }: { task: Task; cancel: () => void; remove: () => void }) {
  return (
    <div className="delete-confirm">
      <p>Se borrará <strong>«{task.title}»</strong> y su tiempo registrado.</p>
      <button type="button" className="button secondary" onClick={cancel} autoFocus>Cancelar</button>
      <button type="button" className="button danger-fill" onClick={remove}><Trash2 size={16} />Eliminar tarea</button>
    </div>
  );
}

function TaskEditor({ task, draft, now, close, save, remove }: {
  task?: Task; draft?: TaskDraft; now: number; close: () => void; save: (fields: TaskFields, action: SaveAction) => void;
  remove?: () => void;
}) {
  const [title, setTitle] = useState(task?.title ?? draft?.title ?? "");
  const [description, setDescription] = useState(task?.description ?? draft?.description ?? "");
  const [category, setCategory] = useState<Category>(task?.category ?? "focus");
  const [execution, setExecution] = useState<Execution>(task?.execution ?? "personal");
  const [schedule, setSchedule] = useState(task?.plannedStart != null ? dayKey(task.plannedStart) + "T" + clockTime(task.plannedStart) : "");
  const [time, setTime] = useState(task?.goal != null ? clockTime(task.goal) : "");
  const [date, setDate] = useState(task?.goal != null ? dayKey(task.goal) : dayKey(now));
  const [effort, setEffort] = useState(task?.effort?.toString() ?? "");
  const [recurring, setRecurring] = useState(task?.recurring ?? false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState("");

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const goal = time ? fromLocalTime(date, time) : null;
    const [scheduleDate, scheduleTime] = schedule.split("T");
    const plannedStart = schedule ? fromLocalTime(scheduleDate, scheduleTime) : null;
    if (!title.trim() || (goal !== null && !Number.isFinite(goal))) {
      setError(!title.trim() ? "Escribe el nombre de la tarea." : "Elige una fecha válida para la hora meta.");
      return;
    }
    if (plannedStart !== null && (!Number.isFinite(plannedStart) || (goal !== null && plannedStart >= goal))) {
      setError("El inicio previsto debe ser una fecha válida y anterior a la hora meta.");
      return;
    }
    const action = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value");
    save({ title: title.trim(), description: description.trim(), category, goal, effort: effort ? Number(effort) : null, recurring, execution, plannedStart }, action === "start" || action === "finish" ? action : "save");
  }

  return (
    <Dialog title={task ? "Editar tarea" : "Nueva tarea"} close={close}>
      <form className="task-form" onSubmit={onSubmit}>
        <label>Nombre de la tarea<input autoFocus required maxLength={100} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Ej. Preparar el informe de la semana" /></label>
        <fieldset className="execution-field">
          <legend>Quién la hará</legend>
          <div>
            <label><input type="radio" name="execution" value="personal" checked={execution === "personal"} onChange={() => setExecution("personal")} /><span><UserRound size={17} />Yo</span></label>
            <label><input type="radio" name="execution" value="agent" checked={execution === "agent"} onChange={() => setExecution("agent")} /><span><Bot size={17} />Agente de IA</span></label>
          </div>
        </fieldset>
        <label>Descripción <span className="optional">(opcional)</span><textarea rows={2} maxLength={1200} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="¿Qué necesitas hacer?" /></label>
        <div className="form-grid">
          <label>Categoría<span className="select-wrap"><select value={category} onChange={(event) => setCategory(event.target.value as Category)}>{Object.entries(categories).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select><ChevronDown aria-hidden="true" size={14} /></span></label>
          <label>Tiempo previsto <span className="optional">(min)</span><input type="number" min="1" max="10080" value={effort} onChange={(event) => setEffort(event.target.value)} placeholder="Ej. 45" /></label>
        </div>
        <div className="form-grid">
          <label>Hora meta <span className="optional">(opcional)</span><input type="time" value={time} onChange={(event) => setTime(event.target.value)} /></label>
          <label>Fecha de la meta<input type="date" required={Boolean(time)} value={date} onChange={(event) => setDate(event.target.value)} /></label>
        </div>
        <label>Inicio previsto <span className="optional">(opcional)</span><input type="datetime-local" value={schedule} onChange={(event) => setSchedule(event.target.value)} /></label>
        <div className="form-hint">Zona horaria de Bogotá (UTC−5)</div>
        <label className="checkbox-field"><input type="checkbox" checked={recurring} onChange={(event) => setRecurring(event.target.checked)} />Es una tarea recurrente</label>
        {task && (task.startedAt !== null || task.finishedAt !== null) && (
          <p className="task-timestamps">{[
            task.startedAt !== null && "Inicio " + goalLabel(task.startedAt, now),
            task.finishedAt !== null && "Fin " + goalLabel(task.finishedAt, now),
            durationLabel(Math.floor(elapsed(task, now) / minute)) + " registrados",
          ].filter(Boolean).join(" · ")}</p>
        )}
        {error && <div className="form-error" role="alert">{error}</div>}
        {confirmDelete && task && remove ? (
          <DeleteConfirmation task={task} cancel={() => setConfirmDelete(false)} remove={remove} />
        ) : (
          <div className="dialog-footer editor-footer">
            {remove && <button type="button" className="button delete-task" onClick={() => setConfirmDelete(true)}><Trash2 size={17} />Eliminar tarea</button>}
            <button type="submit" className="button primary">{task ? "Guardar cambios" : "Guardar tarea"}</button>
            {task?.finishedAt === null && <button type="submit" value="finish" className="button secondary">Guardar y terminar</button>}
            {!task && <button type="submit" value="start" className="button secondary"><Play size={15} />Guardar e iniciar</button>}
          </div>
        )}
      </form>
    </Dialog>
  );
}

function AgentDialog({ opportunity, close, notify, assign }: { opportunity: Opportunity; close: () => void; notify: (message: string) => void; assign: () => void }) {
  const [prompt, setPrompt] = useState(() => agentPrompt(opportunity));
  const [copied, setCopied] = useState(false);
  const [copyHint, setCopyHint] = useState(false);
  const instruction = useRef<HTMLTextAreaElement>(null);

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
      notify("Instrucción copiada.");
    } catch {
      instruction.current?.focus();
      instruction.current?.select();
      setCopyHint(true);
    }
  }

  return (
    <Dialog title={opportunity.agent} close={close}>
      <p className="dialog-description"><strong>{opportunity.task.title}</strong><br />{opportunity.recommendation}</p>
      {opportunity.savedMinutes !== null && <p className="agent-saving"><Zap size={16} /> Ahorro estimado de {durationLabel(opportunity.savedMinutes)} por ejecución</p>}
      <label className="prompt-label">Instrucción para el agente<textarea ref={instruction} rows={7} value={prompt} onChange={(event) => { setPrompt(event.target.value); setCopied(false); setCopyHint(false); }} /></label>
      {copyHint && <p className="radar-method" role="status">La instrucción está seleccionada. Usa el comando Copiar de tu navegador.</p>}
      <div className="dialog-footer">
        {!isAgentTask(opportunity.task) && opportunity.task.finishedAt === null && <button className="button secondary" onClick={assign}><Bot size={17} />Marcar para IA</button>}
        <a className="button secondary" href="https://chatgpt.com/" target="_blank" rel="noreferrer">Abrir ChatGPT</a>
        <button className="button primary" onClick={copyPrompt} disabled={!prompt.trim()}>{copied ? <Check size={17} /> : <Copy size={17} />}{copied ? "Copiada" : "Copiar instrucción"}</button>
      </div>
    </Dialog>
  );
}
