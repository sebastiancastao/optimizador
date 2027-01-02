"use client";

import {
  Activity, Bot, BookOpen, Building2, CalendarDays, ChartColumn, ChartNoAxesGantt, Check, CheckCircle2, ChevronDown, ChevronRight, ClipboardList,
  Clock3, Compass, Copy, Dumbbell, FileText, Flag, Gift, HeartPulse, Layers, LayoutGrid, ListChecks, Lock, Mail, MoreHorizontal,
  Pause, Pencil, Play, Plus, RotateCcw, ScanText, ShieldAlert, ShieldCheck, Sparkles, Square, Target, Timer, Trash2, UserRound, Users, Waypoints, X, Zap,
} from "lucide-react";
import { type DragEvent, type FormEvent, Fragment, type HTMLAttributes, type KeyboardEvent, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { BottleneckButton, BottleneckFields, BottleneckForm } from "./bottleneck-ui";
import { ReworkBadge, ReworkForm, ReworkHistory, type ReworkRequest } from "./rework-ui";
import { LinkBadges, LinkFields, ProjectForm, ProjectsSection, type ProjectTarget } from "./projects-ui";
import { inheritSubtasks, matchProject, previousOptions, projectOf, saveProject } from "./projects";
import ActionRecommendations from "./action-recommendations";
import { parallelPlan } from "./agent-parallel";
import AgentParallelCard from "./agent-parallel-card";
import type { ChatActivity, ChatReply } from "./ai";
import { AnalysisContextText, KnowledgeSummary, WellbeingSummary } from "./ai-panel";
import Analysis from "./analysis";
import { applyActivities, chatPayload, plannedFields, undoActivities } from "./chat";
import ChatPanel, { type Recorded } from "./chat-panel";
import {
  type Checkin, type CheckinFields, live, newCheckin, newRecordId, type Prize, putRecord, removeRecord, type Wellbeing, type WellbeingKind,
} from "./checkins";
import { ClientDot, ClientsContext, clientStyle, ClientTag, TaskSubtitle } from "./client-ui";
import {
  allClients, type ClientColor, type ClientFilter, clientInfo, clientKey, cleanClientName, matchesClient, NO_CLIENT, registerClients, removeClient,
  renameClientInTasks, saveClient,
} from "./clients";
import ClientsView, { ClientEditor } from "./clients-view";
import { acceptUpload, changeSettings, type CloudStatus, connectDevice, queueChanges, syncWorkspace } from "./cloud";
import { useCompanion } from "./companion";
import { DAY, dayHeading, dayWord, focusOnDay, tasksForDay } from "./day";
import { DayNav, DayOverview, type DayScope } from "./day-nav";
import { dayOrder, moveInOrder } from "./day-order";
import { dayPlan, type DaySuggestion } from "./day-plan";
import DayPlanCard, { DayOrderCard } from "./day-plan-card";
import FitnessView from "./fitness-view";
import { knowledgePayload, studySuggestions } from "./knowledge";
import { learnFrom, recordAnswer, recordShown } from "./learning";
import KnowledgeView from "./knowledge-view";
import HandwritingReader from "./handwriting-reader";
import ParallelTimeline from "./parallel-timeline";
import { systemFindings } from "./patterns";
import { type DayOutcome, livePlans, type Offer, type PlanKind, type Plans, putPlan, removePlan, type StudyTopic } from "./plans";
import PrizesView from "./prizes-view";
import { type QualityLinks, qualityLinks, type QualityOption, qualityOptions, qualityState, qualityTaskFields, reviewOf } from "./quality";
import QualityPanel from "./quality-dialog";
import { RewardBadge, RewardField, Rewards } from "./reward-ui";
import { REWARD_POINTS, rewardReason } from "./rewards";
import StrategyView from "./strategy-view";
import SystemInsights from "./system-insights";
import SystemView from "./system-view";
import { BlockForm, BlockRow, BlockSelect, MoveButtons, ProgressBar, type Steps } from "./task-blocks";
import { addBlock, arrange, blocksOf, blockWith, changeBlock, type DropPlace, finishedBlocks, type LayoutItem, layoutLimits, placeItem, type TaskBlock, ungroup } from "./task-layout";
import {
  agentPrompt, bottleneckOf, type BottleneckReport, categories, type Category, CLIENT_NAME_LIMIT, type ClientTargets, clientOf, clockTime, dayKey, durationLabel, elapsed,
  emptyReport, type Execution, fromLocalTime, fullDate, goalLabel, isAgentTask, isExampleTask, markBottleneck, newSubtask, newTask, type Opportunity,
  opportunitiesFor, qualityKinds, recordStatusChanges, sendToRework, statusOptions, undoRework, type RewardMode, RUNNING_LIMIT, setFinishTime, settingsFrom, setTaskStatus, type ShownStatus, shownStatus, shownStatusLabels, statusLabels, statusOf, STORAGE_KEY, SUBTASK_LIMIT, SUBTASK_TITLE_LIMIT, type Subtask,
  subtaskProgress, type Task, type TaskFields, taskMeta, tasksToPause, timeAfter, timerLabel, trackTask, type WorkspaceData, type WorkspaceSettings,
} from "./tasks";
import { pointsBalance, systemIndex, wellbeingPayload, wellbeingPoints } from "./wellbeing";
import { historyPayload } from "./wellbeing-history";
import WellbeingView, { CheckinForm, pendingReading, SystemIndexCard } from "./wellbeing-view";

const initialTime = Date.UTC(2026, 10, 25, 15);
const emptyWorkspace: WorkspaceData = { version: 1, tasks: [] };
const minute = 60_000;
/** Value for a datetime-local input, in Bogotá time. */
const localInput = (timestamp: number) => dayKey(timestamp) + "T" + clockTime(timestamp);
const navigation = [
  { id: "resumen", label: "Resumen", icon: LayoutGrid },
  { id: "tareas", label: "Mis tareas", icon: ListChecks },
  { id: "sistema", label: "Mi sistema", icon: Waypoints },
  { id: "estrategia", label: "Estrategia", icon: Compass },
  { id: "conocimiento", label: "Conocimiento", icon: BookOpen },
  { id: "bienestar", label: "Bienestar", icon: HeartPulse },
  { id: "fitness", label: "Fitness", icon: Dumbbell },
  { id: "recompensas", label: "Recompensas", icon: Gift },
  { id: "clientes", label: "Clientes", icon: Building2 },
  { id: "paralelo", label: "En paralelo", icon: ChartNoAxesGantt },
  { id: "automatizacion", label: "Automatización", icon: Sparkles },
  { id: "analisis", label: "Análisis", icon: ChartColumn },
] as const;

type View = (typeof navigation)[number]["id"];
type Filter = "all" | "open" | "done";
type SaveAction = "save" | "start" | "finish";
type Overlay =
  | { kind: "task"; id?: string; draft?: Partial<TaskFields> }
  | { kind: "agent"; id: string }
  | { kind: "delete"; id: string }
  | { kind: "note" }
  | { kind: "client"; key?: string }
  | { kind: "quality"; id: string }
  | { kind: "bottleneck"; id: string }
  | { kind: "rework"; id: string }
  | { kind: "project"; target: ProjectTarget };
type ToastAction = { label: string; run: () => void };
type Notify = (message: string, action?: ToastAction) => void;
const emptySettings: WorkspaceSettings = { clientTargets: {}, changedAt: 0 };

const categoryIcons = { focus: FileText, admin: Mail, meetings: Users, planning: ClipboardList, personal: UserRound };

function readWorkspace(): WorkspaceData | null {
  const raw = window.localStorage.getItem(STORAGE_KEY);
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as Partial<WorkspaceData> | null;
    if (data?.version !== 1 || !Array.isArray(data.tasks)) return null;
    const cloud = data.cloud && Array.isArray(data.cloud.pending) ? data.cloud : undefined;
    const settings = settingsFrom(data.settings);
    return {
      version: 1,
      ...(settings ? { settings } : {}),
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
  const [toast, setToastState] = useState<{ message: string; action?: ToastAction } | null>(null);
  const setToast: Notify = useCallback((message, action) => setToastState(message ? { message, action } : null), []);
  const [clientFilter, setClientFilter] = useState<ClientFilter>("");
  /** The day shown in Resumen and Mis tareas; empty means today, so it follows the clock past midnight. */
  const [selectedDay, setSelectedDay] = useState("");
  const [dayScope, setDayScope] = useState<DayScope>("day");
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
            persist(acceptUpload(latest, result.tasks, result.changes, result.revision, result.settings, result.sentSettings));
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
    const timeout = window.setTimeout(() => setToastState(null), toast.action ? 8000 : 3500);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  function commit(change: (tasks: Task[]) => Task[], timestamp = Date.now()) {
    const current = latestData();
    const tasks = recordStatusChanges(current.tasks, change(current.tasks), timestamp);
    const cloud = queueChanges(current, tasks);
    persist({ ...current, tasks, cloud });
    if (cloud?.pending.length) requestSync.current();
  }

  /** changedAt dates the proportions; client edits keep it, since each client carries its own date. */
  function updateSettings(change: (settings: WorkspaceSettings) => WorkspaceSettings) {
    const current = latestData();
    const before = current.settings ?? emptySettings;
    const next = change(before);
    if (next === before) return;
    persist(changeSettings(current, next));
    requestSync.current();
  }

  function saveContext(text: string) {
    updateSettings((settings) => ({ ...settings, context: { text, changedAt: Date.now() } }));
    setToast(text ? "Contexto guardado. Lo usarán los próximos análisis." : "Contexto borrado.");
  }

  const updateWellbeing = (change: (wellbeing: Wellbeing | undefined) => Wellbeing | undefined) =>
    updateSettings((settings) => ({ ...settings, wellbeing: change(settings.wellbeing) }));
  const forget = (kind: WellbeingKind, id: string) => updateWellbeing((current) => removeRecord(current, kind, id, Date.now()));
  const putCheckin = (checkin: Checkin) => updateWellbeing((current) => putRecord(current, "checkins", checkin));

  const updatePlans = (change: (plans: Plans | undefined) => Plans | undefined) => updateSettings((settings) => ({ ...settings, plans: change(settings.plans) }));
  function dropPlan(kind: PlanKind, id: string, message: string) {
    const record = livePlans(latestData().settings?.plans, kind).find((item) => item.id === id);
    if (!record) return;
    updatePlans((plans) => removePlan(plans, kind, id, Date.now()));
    // Newer than the tombstone, so it comes back on every device.
    setToast(message, { label: "Deshacer", run: () => updatePlans((plans) => putPlan(plans, kind, { ...record, updatedAt: Math.max(Date.now(), record.updatedAt) + 2 })) });
  }

  /** Saves how you are. Answering a camera reading corrects it, and keeps the estimate to calibrate the next ones. */
  function saveCheckin(fields: CheckinFields, reading?: Checkin) {
    const timestamp = Date.now();
    putCheckin(reading ? { ...reading, ...fields, confirmed: true, updatedAt: timestamp } : newCheckin("manual", fields, timestamp));
    setNow(timestamp);
    setToast("Registro guardado. Entra en tus análisis.");
  }

  /** Records what the chat understood: how you are, what it learned about you and what you did. */
  function recordChat(reply: ChatReply): Recorded | undefined {
    const timestamp = Date.now();
    const labels: string[] = [];
    const undo: (() => void)[] = [];
    if (reply.checkin) {
      const checkin = newCheckin("chat", reply.checkin, timestamp);
      putCheckin(checkin);
      labels.push("Estado registrado");
      undo.push(() => forget("checkins", checkin.id));
    }
    const known = new Set(live(latestData().settings?.wellbeing, "memories").map(({ text }) => text.toLocaleLowerCase("es")));
    for (const { area, text } of reply.memories) {
      if (known.has(text.toLocaleLowerCase("es"))) continue;
      const memory = { id: newRecordId(), area, text, updatedAt: timestamp };
      updateWellbeing((current) => putRecord(current, "memories", memory));
      labels.push("Aprendí: " + text);
      undo.push(() => forget("memories", memory.id));
    }
    const before = latestData().tasks;
    const { tasks: after, applied } = applyActivities(before, reply.activities, timestamp);
    if (applied.length) {
      for (const { taskId } of applied) registerClient(after.find(({ id }) => id === taskId)?.client);
      commit(() => after, timestamp);
      const saved = latestData().tasks;
      labels.push(...applied.map(({ label }) => label));
      undo.push(() => commit((items) => undoActivities(items, before, saved, applied.map(({ taskId }) => taskId))));
    }
    setNow(timestamp);
    return labels.length ? { labels, undo: () => { for (const step of undo) step(); } } : undefined;
  }

  function redeemPrize(prize: Prize) {
    const timestamp = Date.now();
    const id = newRecordId();
    updateWellbeing((current) => putRecord(current, "redemptions", { id, name: prize.name, cost: prize.cost, at: timestamp, updatedAt: timestamp }));
    setToast("Disfruta «" + prize.name + "». Te lo ganaste.", { label: "Deshacer", run: () => forget("redemptions", id) });
  }

  /** The systemic move while an agent works: a task to improve its instruction. */
  function improveAgent(agent: Task) {
    const option = qualityOptions(agent, Date.now()).find(({ kind }) => kind === "prompt");
    if (option) createQualityTask(agent, option);
  }

  function saveClientTargets(clientTargets: ClientTargets) {
    updateSettings((settings) => ({ ...settings, clientTargets, changedAt: Date.now() }));
    setToast("Proporción guardada.");
  }

  /** Saves the clients named in tasks that are not saved yet, so they keep a color everywhere. */
  function registerClient(name: string | null | undefined) {
    updateSettings((settings) => {
      const clients = registerClients(settings.clients ?? {}, [name], Date.now());
      return clients === settings.clients ? settings : { ...settings, clients };
    });
  }

  function saveClientRecord(previousKey: string | undefined, name: string, color: ClientColor) {
    const timestamp = Date.now();
    const key = clientKey(name);
    updateSettings((settings) => {
      const clientTargets = { ...settings.clientTargets };
      // A renamed client keeps its proportion, unless it is merged into a client that has one.
      if (previousKey !== undefined && previousKey !== key && previousKey in clientTargets) {
        if (!(key in clientTargets)) clientTargets[key] = clientTargets[previousKey];
        delete clientTargets[previousKey];
      }
      return { ...settings, clientTargets, clients: saveClient(settings.clients ?? {}, previousKey, name, color, timestamp) };
    });
    if (previousKey !== undefined) commit((items) => renameClientInTasks(items, previousKey, name), timestamp);
    if (clientFilter === previousKey) setClientFilter(key);
    setOverlay(null);
    setToast(previousKey === undefined ? "Cliente guardado." : "Cliente actualizado.");
  }

  function saveProjectTasks({ name: previous, ids }: ProjectTarget, name: string, chosen: string[]) {
    commit((items) => saveProject(items, ids, chosen, name));
    setOverlay(null);
    setToast(chosen.length ? previous ? "Proyecto actualizado." : "Proyecto «" + name + "» creado." : "Proyecto deshecho. Sus tareas se conservan.");
  }

  function deleteClient(key: string) {
    updateSettings((settings) => {
      const clientTargets = { ...settings.clientTargets };
      delete clientTargets[key];
      return { ...settings, clientTargets, clients: removeClient(settings.clients ?? {}, key, Date.now()) };
    });
    if (clientFilter === key) setClientFilter("");
    setOverlay(null);
    setToast("Cliente eliminado.");
  }

  /** Adds a task linked to `source` that checks or improves it, and offers to open it. */
  function createQualityTask(source: Task, option: QualityOption) {
    const timestamp = Date.now();
    const created = newTask(qualityTaskFields(source, option), timestamp);
    registerClient(created.client);
    commit((items) => [created, ...items], timestamp);
    setNow(timestamp);
    setOverlay(null);
    setToast("Tarea de " + qualityKinds[option.kind].toLocaleLowerCase("es") + " creada.", { label: "Abrir", run: () => setOverlay({ kind: "task", id: created.id }) });
  }

  /** Saves the order the user chose for a day's tasks, or goes back to the suggested one (null). Past days are dropped. */
  function saveDayOrder(day: string, ids: string[] | null) {
    const timestamp = Date.now();
    const firstDay = dayKey(timestamp);
    updateSettings((settings) => {
      const kept = Object.entries(settings.dayOrders ?? {}).filter(([key]) => key >= firstDay && key !== day);
      return { ...settings, dayOrders: Object.fromEntries([...kept, [day, { ids: ids ?? [], changedAt: timestamp }]]) };
    });
    if (ids === null) setToast("Volviste al orden sugerido.");
  }

  /** Saves how "Mis tareas" is arranged. Only the list changes: the day's times follow saveDayOrder. */
  function saveLayout(items: LayoutItem[], message?: string) {
    const before = latestData().settings?.taskLayout?.items ?? [];
    const write = (next: LayoutItem[]) => updateSettings((settings) => ({
      ...settings, taskLayout: { items: next, changedAt: Math.max(Date.now(), (settings.taskLayout?.changedAt ?? 0) + 1) },
    }));
    write(items);
    if (message) setToast(message, { label: "Deshacer", run: () => write(before) });
  }

  /** Adds a suggested systemic task to the day as it is; it can be opened and changed right after. */
  function addSuggested(fields: TaskFields) {
    const timestamp = Date.now();
    const created = newTask(fields, timestamp);
    registerClient(created.client);
    commit((items) => [created, ...items], timestamp);
    setNow(timestamp);
    setToast("Tarea añadida al día.", { label: "Abrir", run: () => setOverlay({ kind: "task", id: created.id }) });
    return created.id;
  }

  const savedOutcomes = () => livePlans(latestData().settings?.plans, "outcomes");
  const saveOutcome = (outcome: DayOutcome) => updatePlans((current) => putPlan(current, "outcomes", outcome));
  const answerSuggestion = (day: string, item: DaySuggestion, state: Offer["state"], taskId: string | null = null) =>
    saveOutcome(recordAnswer(savedOutcomes(), day, item, state, taskId, Date.now()));

  /** Keeps a topic to study and, when asked, adds its task. */
  function saveTopic(topic: StudyTopic, task?: TaskFields) {
    updatePlans((current) => putPlan(current, "topics", topic));
    if (task) addSuggested(task);
    else setToast("Guardado en tu conocimiento.");
  }

  /** One click from a finished agent task to its review: creates it, or opens the one that exists. */
  function quickReview(id: string) {
    const current = latestData().tasks;
    const source = current.find((task) => task.id === id);
    if (!source) return;
    const existing = reviewOf(source, qualityLinks(current));
    if (existing) return setOverlay({ kind: "task", id: existing.id });
    const option = qualityOptions(source, Date.now()).find(({ kind }) => kind === "review");
    if (option) createQualityTask(source, option);
  }

  /** Keep the review shortcut for agent work. Other completions can be rewarded from the toast. */
  function finishedMessage(task: Task, timestamp: number): [string, ToastAction?] {
    const rewarded = rewardReason(task);
    const message = "Tarea terminada a las " + clockTime(timestamp) + "." + (rewarded ? " +" + REWARD_POINTS + " puntos." : "");
    if (isAgentTask(task) && !task.quality && !reviewOf(task, qualityLinks(latestData().tasks))) {
      return [message + " Revisa lo que hizo el agente.", { label: "Crear revisión", run: () => quickReview(task.id) }];
    }
    if (rewarded || task.reward === "never") return [message];
    return [message, { label: "Premiar +" + REWARD_POINTS, run: () => {
      // Another tab may have reopened or edited this task while the toast was visible.
      const current = latestData().tasks.find((item) => item.id === task.id);
      if (!current || current.finishedAt !== timestamp || current.reward === "never" || rewardReason(current)) return;
      commit((items) => items.map((item) => item.id === task.id ? { ...item, reward: "always" } : item));
      setToast("Tarea premiada. +" + REWARD_POINTS + " puntos.");
    } }];
  }

  function track(id: string, action: "start" | "pause" | "finish") {
    const timestamp = Date.now();
    let message: [string, ToastAction?] = [""];
    commit((tasks) => {
      const task = tasks.find((item) => item.id === id);
      if (!task || task.finishedAt !== null) return tasks;
      if (action === "start") message = [startMessage(tasks, task)];
      if (action === "pause") message = ["Tarea en pausa. Guardamos tu tiempo."];
      if (action === "finish") message = finishedMessage(task, timestamp);
      return trackTask(tasks, id, action, timestamp);
    }, timestamp);
    setNow(timestamp);
    if (message[0]) setToast(...message);
  }

  /** Marks the task at once, so its time stops, and then asks why. */
  function reportBottleneck(id: string) {
    const timestamp = Date.now();
    commit((tasks) => {
      const task = tasks.find((item) => item.id === id);
      return !task || bottleneckOf(task) ? tasks : markBottleneck(tasks, id, emptyReport, timestamp);
    }, timestamp);
    setNow(timestamp);
    setOverlay({ kind: "bottleneck", id });
  }

  function saveReport(id: string, report: BottleneckReport) {
    // Another tab may have reopened the task while the dialog was open.
    commit((tasks) => tasks.some((task) => task.id === id && task.finishedAt !== null) ? markBottleneck(tasks, id, report, Date.now()) : tasks);
    setOverlay(null);
    setToast("Motivo guardado. Entra en tus análisis.", { label: "Ver análisis", run: () => { window.location.hash = "analisis"; } });
  }

  function saveRework(id: string, request: ReworkRequest, start: boolean) {
    const timestamp = Date.now();
    const before = latestData().tasks.find((task) => task.id === id);
    setOverlay(null);
    // Another tab may have opened it again while the dialog was open.
    if (!before || before.finishedAt === null) return;
    commit((tasks) => {
      const next = sendToRework(tasks, id, request, timestamp);
      return start ? trackTask(next, id, "start", timestamp) : next;
    }, timestamp);
    setNow(timestamp);
    setToast((start ? "Reproceso en marcha." : "Tarea en reproceso, pendiente de rehacer.") + (rewardReason(before) ? " −" + REWARD_POINTS + " puntos hasta que la termines." : ""), {
      label: "Deshacer", run: () => commit((tasks) => undoRework(tasks, before)),
    });
  }

  function changeStatus(id: string, choice: ShownStatus) {
    if (choice === "bottleneck") return reportBottleneck(id);
    if (choice === "rework" && latestData().tasks.some((task) => task.id === id && task.finishedAt !== null)) return setOverlay({ kind: "rework", id });
    // An open rework goes back to waiting.
    const status = choice === "rework" ? "pending" : choice;
    const timestamp = Date.now();
    let message: [string, ToastAction?] = [""];
    commit((tasks) => {
      const task = tasks.find((item) => item.id === id);
      if (!task || shownStatus(task) === status) return tasks;
      if (bottleneckOf(task) && status === "done") {
        message = ["Ya no es un cuello de botella. Sigue terminada."];
        return setTaskStatus(tasks, id, status, timestamp);
      }
      message = status === "running" ? [startMessage(tasks, task)] : status === "done" ? finishedMessage(task, timestamp) : ["Estado: " + statusLabels[status] + "."];
      if (task.finishedAt !== null && rewardReason(task)) message[0] += " −" + REWARD_POINTS + " puntos.";
      return setTaskStatus(tasks, id, status, timestamp);
    }, timestamp);
    setNow(timestamp);
    if (message[0]) setToast(...message);
  }

  function updateSubtasks(id: string, change: (subtasks: Subtask[]) => Subtask[]) {
    commit((tasks) => tasks.map((task) => task.id === id ? { ...task, subtasks: change(task.subtasks ?? []) } : task));
  }

  function saveTask(fields: TaskFields, id: string | undefined, action: SaveAction, status?: ShownStatus, finishedAt?: number, report?: BottleneckReport) {
    const timestamp = Date.now();
    const created = id ? null : newTask(fields, timestamp);
    const taskId = created?.id ?? id!;
    const before = latestData().tasks.find((task) => task.id === taskId);
    registerClient(fields.client);
    commit((tasks) => {
      let next = created ? [created, ...tasks] : tasks.map((task) => task.id === taskId ? { ...task, ...fields } : task);
      if (action !== "save") return trackTask(next, taskId, action, timestamp);
      if (report) next = markBottleneck(next, taskId, report, timestamp);
      else if (status && status !== "bottleneck") next = setTaskStatus(next, taskId, status === "rework" ? "pending" : status, timestamp);
      if (finishedAt !== undefined) next = setFinishTime(next, taskId, finishedAt);
      // A running task handled by you pauses any other task you were timing (e.g. after reassigning it from an agent).
      const saved = next.find((task) => task.id === taskId);
      return saved && !isAgentTask(saved) && saved.runningSince !== null ? trackTask(next, taskId, "start", timestamp) : next;
    }, timestamp);
    setNow(timestamp);
    setOverlay(null);
    if (created) setFilter("all");
    const finished = action === "finish" || ((status === "done" || status === "bottleneck") && before?.finishedAt === null);
    if (finished && before) return setToast(...finishedMessage({ ...before, ...fields }, finishedAt ?? timestamp));
    if (before?.finishedAt != null) {
      const hadReward = Boolean(rewardReason(before));
      const hasReward = (!status || status === "done" || status === "bottleneck") && Boolean(rewardReason({ ...before, ...fields }));
      if (hadReward !== hasReward) return setToast("Cambios guardados. " + (hasReward ? "+" : "−") + REWARD_POINTS + " puntos.");
    }
    setToast(action === "start" ? "Tarea creada. Cronómetro en marcha." : action === "finish" ? "Tarea terminada a las " + clockTime(timestamp) + "." : id ? "Cambios guardados." : "Tarea añadida.");
  }

  function removeTask(id: string) {
    commit((items) => items.filter((task) => task.id !== id));
    setOverlay(null);
    setToast("Tarea eliminada.");
  }

  const { tasks } = data;
  const running = tasks.filter((task) => task.runningSince !== null && !isAgentTask(task))
    .sort((a, b) => b.runningSince! - a.runningSince!);
  const lastPaused = tasks
    .filter((task) => statusOf(task) === "paused" && !isAgentTask(task))
    .sort((a, b) => (b.sessions.at(-1)?.end ?? 0) - (a.sessions.at(-1)?.end ?? 0))[0];
  const nextTask = tasks.find((task) => statusOf(task) === "pending" && !isAgentTask(task));
  const suggestions = opportunitiesFor(tasks, now);
  const savedMinutes = suggestions.reduce((sum, { savedMinutes }) => sum + (savedMinutes ?? 0), 0);
  // Habits, routines and day patterns are recomputed when the tasks change, and at most every 5 minutes while a timer runs.
  const patternClock = Math.floor(now / (5 * minute));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const checkins = useMemo(() => live(data.settings?.wellbeing, "checkins"), [data.settings?.wellbeing]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const findings = useMemo(() => systemFindings(tasks, now, checkins), [tasks, checkins, patternClock]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const bonus = useMemo(() => wellbeingPoints(tasks, checkins, now), [tasks, checkins, patternClock]);
  const wellbeing = data.settings?.wellbeing;
  const plans = data.settings?.plans;
  const index = systemIndex(tasks, checkins, dayKey(now), now);
  const reading = pendingReading(checkins, now);
  const companion = useCompanion(tasks, checkins, now, putCheckin);
  const analysisContext = data.settings?.context?.text ?? "";
  const topics = useMemo(() => livePlans(plans, "topics"), [plans]);
  const outcomes = useMemo(() => livePlans(plans, "outcomes"), [plans]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const study = useMemo(() => studySuggestions(tasks, now, { context: analysisContext, topics, limit: 24 }), [tasks, topics, analysisContext, patternClock]);
  const knowledge = () => knowledgePayload(tasks, topics, study, Date.now());
  const plan = parallelPlan(tasks, now, { findings, context: analysisContext });
  const agentCard = plan && (
    <AgentParallelCard plan={plan} now={now} start={(id) => track(id, "start")} open={(id) => setOverlay({ kind: "task", id })}
      improveAgent={improveAgent} add={() => setOverlay({ kind: "task" })} />
  );
  const currentView = navigation.find(({ id }) => id === view)!;
  const today = dayKey(now);
  const date = selectedDay || today;
  const chooseDay = (day: string) => setSelectedDay(day === today ? "" : day);
  const dayTasks = tasksForDay(tasks, date, now);
  const clientTargets = data.settings?.clientTargets;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const daySuggestions = useMemo(() => dayPlan(tasks, date, now, { findings, context: analysisContext, targets: clientTargets, topics, outcomes }),
    [tasks, date, findings, analysisContext, clientTargets, topics, outcomes, patternClock]);
  const learned = useMemo(() => learnFrom(outcomes, tasks, date), [outcomes, tasks, date]);
  const manualOrder = data.settings?.dayOrders?.[date]?.ids;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const suggestedOrder = useMemo(() => dayOrder(tasks, date, now, { findings, context: analysisContext, manual: manualOrder }),
    [tasks, date, findings, analysisContext, manualOrder, patternClock]);
  // The day's list in Resumen follows the same order, and moving a task there changes it too.
  const listOrder: ListOrder | undefined = date >= today ? {
    sequence: [...suggestedOrder.steps.map((step) => step.taskId), ...suggestedOrder.later.map((item) => item.taskId)],
    movable: [...suggestedOrder.steps.filter((step) => !step.fixed).map((step) => step.taskId), ...suggestedOrder.later.map((item) => item.taskId)],
    custom: suggestedOrder.custom,
    reorder: (ids) => saveDayOrder(date, ids),
  } : undefined;
  // Mis tareas has its own order and blocks, only visual. Until the user arranges it, it reads in the day's order.
  const savedLayout = data.settings?.taskLayout?.items ?? [];
  const taskLayout: ListLayout | undefined = view === "tareas" ? {
    items: arrange(savedLayout, inDefaultOrder(tasks, dayScope === "day" ? listOrder?.sequence : undefined)),
    custom: savedLayout.some((item) => typeof item === "string"),
    save: saveLayout,
    // Renaming or folding a block must not fix the order of the other tasks.
    change: (id, change) => saveLayout(changeBlock(savedLayout, id, change)),
    reset: () => saveLayout(blocksOf(savedLayout), "Volviste al orden de Pulso. Tus bloques siguen ahí."),
  } : undefined;
  const dayStart = fromLocalTime(date);
  const dayListTitle = dayHeading("Tareas", date, now);
  const editTask = overlay?.kind === "task" ? tasks.find(({ id }) => id === overlay.id) : undefined;
  const taskToDelete = overlay?.kind === "delete" ? tasks.find(({ id }) => id === overlay.id) : undefined;
  const agent = overlay?.kind === "agent" ? suggestions.find(({ task }) => task.id === overlay.id) : undefined;
  const bottleneckTask = overlay?.kind === "bottleneck" ? tasks.find(({ id }) => id === overlay.id) : undefined;
  const reworkTask = overlay?.kind === "rework" ? tasks.find(({ id }) => id === overlay.id) : undefined;
  const qualityTask = overlay?.kind === "quality" ? tasks.find(({ id }) => id === overlay.id) : undefined;
  const registry = data.settings?.clients ?? {};
  const clients = allClients(tasks, registry);
  const links = qualityLinks(tasks);
  const filteredClient = clientFilter && clientFilter !== NO_CLIENT ? clients.find(({ key }) => key === clientFilter) : undefined;
  const addTask = () => setOverlay({ kind: "task" });
  const openTask = (id: string) => setOverlay({ kind: "task", id });
  const confirmRemoval = (id: string) => setOverlay({ kind: "delete", id });
  const openAgent = (id: string) => setOverlay({ kind: "agent", id });
  const openQuality = (id: string) => setOverlay({ kind: "quality", id });
  const editClient = (key?: string) => setOverlay({ kind: "client", key });
  const recommendations = (date === today || (view === "tareas" && dayScope === "all")) && (
    <ActionRecommendations key={today + clientFilter} tasks={tasks} today={today} clientFilter={clientFilter}
      create={(draft) => setOverlay({ kind: "task", draft })} />
  );
  const taskListProps = {
    linkable: tasks, now, filter, setFilter, edit: openTask, track, add: addTask, remove: confirmRemoval, changeStatus, reportBottleneck, updateSubtasks,
    links, clients, clientFilter, setClientFilter, quickReview, openQuality,
  };
  const closeOverlay = () => setOverlay(null);
  const pageDescriptions = {
    resumen: "Organiza tu tiempo y descubre qué puedes delegar a la IA.",
    tareas: "Registra lo que haces y fija una hora meta para terminar.",
    sistema: "Mira cómo se mueven entre sí tu cuerpo, tu mente, tu trabajo y tu calidad.",
    estrategia: "Decide a mediano y largo plazo con teoría de juegos, simulaciones y tu propio ritmo.",
    fitness: "Anota tus entrenamientos, tus calorías y tus medidas, y mira cómo cambian junto con tu energía y tu trabajo.",
    conocimiento: "Descubre qué estudiar para mejorar tu forma de trabajar y practícalo en tus propias tareas.",
    bienestar: "Tu cuerpo, tu mente y tu trabajo son un solo sistema. Mira cómo se afectan.",
    recompensas: "Cambia tus puntos por cosas que disfrutas.",
    clientes: "Distingue a tus clientes por color y revisa sus tareas en un solo lugar.",
    paralelo: "Compara tu horario con el de tus agentes de IA.",
    automatizacion: "Encuentra tareas que puedes simplificar con un agente de IA.",
    analisis: "Explora cómo se relacionan tus tareas, qué te frena y dónde puedes mejorar.",
  };
  const syncLabel = cloudStatus === "saved"
    ? data.cloud?.pending.length ? "Sincronizando con Supabase" : "Guardado en Supabase"
    : cloudStatus === "pending" ? "Guardado local · Sincronización pendiente"
    : cloudStatus === "locked" ? "Guardado local · Dispositivo sin conectar" : "Guardado local";

  return (
    <ClientsContext.Provider value={registry}>
    <AnalysisContextText.Provider value={analysisContext}>
    <WellbeingSummary.Provider value={() => wellbeing ? { ...wellbeingPayload(tasks, wellbeing, now), ...historyPayload(tasks, checkins, live(wellbeing, "memories"), now) } : null}>
    <KnowledgeSummary.Provider value={knowledge}>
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
              <h1>{view === "resumen" ? dayHeading("Resumen", date, now) : currentView.label}</h1>
              <p>{pageDescriptions[view]}</p>
            </div>
            <div className="page-heading-actions">
              <button className="button secondary note-trigger" onClick={() => setOverlay({ kind: "note" })}><ScanText size={18} />Leer nota</button>
              {view === "clientes" && <button className="button secondary" onClick={() => editClient()}><Building2 size={18} />Nuevo cliente</button>}
              <button className="button primary new-task" onClick={addTask}><Plus size={19} />Nueva tarea</button>
            </div>
          </div>

          {storageError && <p className="storage-error" role="alert">El navegador no pudo guardar los cambios. Mantén esta pestaña abierta para conservar tus tareas durante la sesión.</p>}
          {cloudStatus === "pending" && <p className="sync-notice" role="status">Tus cambios se guardan en este navegador mientras se recupera la conexión con Supabase.</p>}
          {cloudStatus === "locked" && <ConnectDevice connected={() => { setToast("Dispositivo conectado. Sincronizando tus tareas…"); requestSync.current(); }} />}

          {view === "resumen" && (
            <>
              <DayNav date={date} now={now} tasks={tasks} setDate={chooseDay} />
              <Metrics tasks={tasks} dayTasks={dayTasks} date={date} now={now} savedMinutes={savedMinutes} suggestionCount={suggestions.length} />
              <Rewards tasks={dayTasks} period={{ start: dayStart, end: dayStart + DAY }} label={dayHeading("Premios", date, now)} now={now} open={openTask} />
              <div className="dashboard-grid">
                <div className="dashboard-main">
                  {date === today && <FocusCards running={running} lastPaused={lastPaused} nextTask={nextTask} now={now} track={track} edit={openTask} add={addTask} />}
                  {date === today && agentCard}
                  {date === today && <SystemIndexCard index={index} tasks={tasks} now={now} open={openTask} compact />}
                  {date === today && (reading || !checkins.some(({ at, confirmed }) => confirmed && dayKey(at) === today)) && (
                    <CheckinForm key={reading?.id ?? "new"} reading={reading} askSleep={!checkins.some(({ at, sleep }) => sleep !== null && dayKey(at) === today)} save={saveCheckin} />
                  )}
                  {recommendations}
                  {date >= today && <DayOrderCard order={suggestedOrder} date={date} now={now} open={openTask} start={(id) => track(id, "start")}
                    reorder={(ids) => saveDayOrder(date, ids)} />}
                  {date >= today && <DayPlanCard suggestions={daySuggestions} tasks={tasks} findings={findings} date={date} now={now}
                    add={(fields, item) => { const id = addSuggested(fields); if (item) answerSuggestion(date, item, "added", id); }} open={openTask} learned={learned}
                    shown={(items) => { const outcome = recordShown(savedOutcomes(), date, items, Date.now()); if (outcome) saveOutcome(outcome); }}
                    dismiss={(item) => {
                      answerSuggestion(date, item, "dismissed");
                      setToast("No la verás más en este día. Pulso lo tendrá en cuenta.", { label: "Deshacer", run: () => answerSuggestion(date, item, "shown") });
                    }} />}
                  {date === today && <SystemInsights findings={findings} open={openTask} compact />}
                  <DayOverview tasks={tasks} dayTasks={dayTasks} date={date} now={now} edit={openTask} />
                  <ParallelTimeline tasks={tasks} now={now} date={date} compact edit={openTask} track={track} />
                  <TaskList tasks={dayTasks} {...taskListProps} title={dayListTitle} emptyText={"No hay tareas para " + dayWord(date, now) + "."} dayOrder={listOrder} />
                </div>
                <Radar suggestions={suggestions} savedMinutes={savedMinutes} openAgent={openAgent} />
              </div>
            </>
          )}
          {view === "tareas" && (
            <div className="tasks-workspace">
              <DayNav date={date} now={now} tasks={tasks} setDate={chooseDay} scope={dayScope} setScope={setDayScope} />
              <FocusCards running={running} lastPaused={lastPaused} nextTask={nextTask} now={now} track={track} edit={openTask} add={addTask} />
              {agentCard}
              {recommendations}
              {dayScope === "day"
                ? <TaskList tasks={dayTasks} {...taskListProps} title={dayListTitle} emptyText={"No hay tareas para " + dayWord(date, now) + "."} layout={taskLayout} />
                : <TaskList tasks={tasks} {...taskListProps} layout={taskLayout} />}
            </div>
          )}
          {view === "sistema" && <SystemView tasks={tasks} checkins={checkins} memories={live(wellbeing, "memories")} findings={findings} context={analysisContext} now={now}
            open={openTask} add={addSuggested} createQuality={createQualityTask} analyses={livePlans(plans, "analyses")} removeAnalysis={(id) => dropPlan("analyses", id, "Análisis eliminado.")} study={study[0]} />}
          {view === "estrategia" && <StrategyView tasks={tasks} plans={plans} now={now} add={addSuggested} study={study} saveTopic={saveTopic}
            saveStrategy={(strategy) => { updatePlans((current) => putPlan(current, "strategies", strategy)); setToast("Estrategia guardada."); }}
            saveProgress={(progress) => { updatePlans((current) => putPlan(current, "progress", progress)); setToast("Avance guardado. La simulación ya parte de ahí."); }}
            remove={(kind, id) => dropPlan(kind, id, kind === "strategies" ? "Estrategia eliminada." : "Avance eliminado.")} />}
          {view === "fitness" && <FitnessView tasks={tasks} plans={plans} findings={findings} now={now}
            saveMeasure={(measure) => { updatePlans((current) => putPlan(current, "measures", measure)); setToast("Medidas guardadas."); }}
            saveProfile={(profile) => { updatePlans((current) => putPlan(current, "profile", profile)); setToast("Perfil guardado."); }}
            saveWorkout={(workout) => { updatePlans((current) => putPlan(current, "workouts", workout)); setToast("Entrenamiento guardado."); }}
            saveWalk={(walk) => { updatePlans((current) => putPlan(current, "walks", walk)); setToast("Caminata guardada."); }}
            saveMeal={(meal) => { updatePlans((current) => putPlan(current, "meals", meal)); setToast("Consumo guardado."); }}
            remove={(kind, id) => dropPlan(kind, id, { measures: "Medidas eliminadas.", workouts: "Entrenamiento eliminado.", walks: "Caminata eliminada.", meals: "Consumo eliminado." }[kind])}
            addExercise={() => setOverlay({ kind: "task", draft: { title: "Ejercicio", category: "personal", effort: 45 } })} />}
          {view === "conocimiento" && <KnowledgeView tasks={tasks} plans={plans} suggestions={study} context={analysisContext} now={now} save={saveTopic} open={openTask} remove={(id) => dropPlan("topics", id, "Tema eliminado.")} />}
          {view === "bienestar" && <WellbeingView tasks={tasks} wellbeing={wellbeing} index={index} now={now} companion={companion} open={openTask}
            saveCheckin={saveCheckin} forget={forget} />}
          {view === "recompensas" && <PrizesView wellbeing={wellbeing} balance={pointsBalance(tasks, wellbeing, bonus)} bonus={bonus} now={now}
            savePrize={(name, cost) => updateWellbeing((current) => putRecord(current, "prizes", { id: newRecordId(), name, cost, updatedAt: Date.now() }))}
            removePrize={(id) => forget("prizes", id)} redeem={redeemPrize} undoRedeem={(id) => forget("redemptions", id)} />}
          {view === "clientes" && (
            <ClientsView tasks={tasks} now={now} registry={registry} links={links} filter={clientFilter} setFilter={setClientFilter} editClient={editClient}>
              {filteredClient && <ProjectsSection key={filteredClient.key} tasks={tasks} client={filteredClient.name} now={now} open={openTask}
                add={(draft) => setOverlay({ kind: "task", draft })} edit={(target) => setOverlay({ kind: "project", target })} />}
              <TaskList tasks={tasks} {...taskListProps} fixedClient />
            </ClientsView>
          )}
          {view === "paralelo" && <ParallelTimeline tasks={tasks} now={now} edit={openTask} track={track} />}
          {view === "automatizacion" && <Radar suggestions={suggestions} savedMinutes={savedMinutes} openAgent={openAgent} expanded />}
          {view === "analisis" && <Analysis tasks={tasks} now={now} edit={openTask} start={(id) => track(id, "start")}
            clientTargets={data.settings?.clientTargets ?? {}} saveClientTargets={saveClientTargets} findings={findings}
            context={analysisContext} saveContext={saveContext} reportBottleneck={reportBottleneck} add={addSuggested} study={study} saveTopic={saveTopic} />}
        </main>
      </div>

      {overlay?.kind === "task" && (overlay.id === undefined || editTask) && (
        <TaskEditor key={editTask?.id ?? "new:" + (overlay.draft?.follows ?? "")} tasks={tasks} task={editTask} draft={overlay.draft} now={now} clients={clients.map(({ name }) => name)} close={closeOverlay}
          defaultClient={editTask ? undefined : filteredClient?.name}
          defaultDate={!editTask && date !== today && (view === "resumen" || (view === "tareas" && dayScope === "day")) ? date : undefined}
          improves={editTask?.quality ? tasks.find(({ id }) => id === editTask.quality!.of) : undefined}
          openTask={openTask} openQuality={editTask && !editTask.quality ? () => openQuality(editTask.id) : undefined}
          continueTask={editTask && clientOf(editTask) ? () => setOverlay({ kind: "task", draft: {
            client: clientOf(editTask), project: projectOf(editTask), follows: editTask.id, category: editTask.category, execution: editTask.execution,
            subtasks: inheritSubtasks(editTask),
          } }) : undefined}
          openRework={editTask && editTask.finishedAt !== null ? () => setOverlay({ kind: "rework", id: editTask.id }) : undefined}
          save={(fields, action, status, finishedAt, report) => saveTask(fields, editTask?.id, action, status, finishedAt, report)}
          remove={editTask ? () => removeTask(editTask.id) : undefined}
        />
      )}
      {overlay?.kind === "project" && (
        <Dialog title={overlay.target.name ? "Editar proyecto" : "Nuevo proyecto"} close={closeOverlay}>
          <ProjectForm target={overlay.target} tasks={tasks} save={(name, ids) => saveProjectTasks(overlay.target, name, ids)} close={closeOverlay} />
        </Dialog>
      )}
      {overlay?.kind === "client" && (
        <Dialog title={overlay.key === undefined ? "Nuevo cliente" : "Editar cliente"} close={closeOverlay}>
          <ClientEditor clientKey={overlay.key} tasks={tasks} registry={registry} save={saveClientRecord} remove={deleteClient} close={closeOverlay} />
        </Dialog>
      )}
      {qualityTask && (
        <Dialog title="Mejorar la calidad" close={closeOverlay}>
          <QualityPanel task={qualityTask} now={now} links={links} create={(option) => createQualityTask(qualityTask, option)} open={openTask} />
        </Dialog>
      )}
      {bottleneckTask && (
        <Dialog title="Cuello de botella" close={closeOverlay}>
          <BottleneckForm key={bottleneckTask.id} task={bottleneckTask} save={(report) => saveReport(bottleneckTask.id, report)} close={closeOverlay} />
        </Dialog>
      )}
      {reworkTask && reworkTask.finishedAt !== null && (
        <Dialog title="Enviar a reproceso" close={closeOverlay}>
          <ReworkForm key={reworkTask.id} task={reworkTask} now={now} save={(request, start) => saveRework(reworkTask.id, request, start)} close={closeOverlay} />
        </Dialog>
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
      <ChatPanel record={recordChat} add={(activity: ChatActivity) => addSuggested(plannedFields(activity))}
        build={(messages) => chatPayload(messages, latestData().tasks, latestData().settings?.wellbeing, analysisContext, findings, Date.now(), knowledge())} />
      <div className="toast-region" role="status" aria-live="polite">{toast && (
        <div className="toast"><CheckCircle2 size={19} />{toast.message}
          {toast.action && <button className="toast-action" onClick={() => { setToastState(null); toast.action!.run(); }}>{toast.action.label}</button>}
        </div>
      )}</div>
    </div>
    </KnowledgeSummary.Provider>
    </WellbeingSummary.Provider>
    </AnalysisContextText.Provider>
    </ClientsContext.Provider>
  );
}

/** Shown when the hosted app can sync but this device has not given the private code yet. */
function ConnectDevice({ connected }: { connected: () => void }) {
  const [state, setState] = useState<"idle" | "busy" | "invalid" | "error">("idle");
  return (
    <form className="sync-notice connect-device" onSubmit={async (event) => {
      event.preventDefault();
      const code = String(new FormData(event.currentTarget).get("code")).trim();
      if (!code) return;
      setState("busy");
      const result = await connectDevice(code);
      if (result === "connected") connected();
      else setState(result);
    }}>
      <p>Tus tareas están solo en este navegador. Conecta este dispositivo con tu código privado para verlas en todos tus dispositivos y en Claude.</p>
      <label>Código privado de Pulso
        <input type="password" name="code" required autoComplete="current-password" maxLength={128} disabled={state === "busy"} />
      </label>
      <button className="button primary" type="submit" disabled={state === "busy"}>{state === "busy" ? "Conectando…" : "Conectar"}</button>
      {state === "invalid" && <p role="alert">Código incorrecto.</p>}
      {state === "error" && <p role="alert">No se pudo conectar. Inténtalo de nuevo.</p>}
    </form>
  );
}

function Metrics({ tasks, dayTasks, date, now, savedMinutes, suggestionCount }: {
  tasks: Task[]; dayTasks: Task[]; date: string; now: number; savedMinutes: number; suggestionCount: number;
}) {
  const midnight = fromLocalTime(date);
  const word = dayWord(date, now);
  const completed = dayTasks.filter((task) => task.finishedAt !== null && task.finishedAt >= midnight && task.finishedAt < midnight + DAY);
  // Tasks finished on another day are listed for context but do not count towards this day's total.
  const daily = dayTasks.filter((task) => task.finishedAt === null || completed.includes(task));
  const time = Math.floor(focusOnDay(tasks, date, now) / minute);
  const withGoal = completed.filter((task) => task.goal !== null);
  const onTime = withGoal.filter((task) => task.finishedAt! <= task.goal!).length;
  const statistics = [
    { icon: Clock3, tone: "indigo", name: "Tiempo de enfoque", value: durationLabel(time), detail: "Registrado " + word },
    { icon: CheckCircle2, tone: "mint", name: word === "hoy" ? "Completadas hoy" : "Completadas", value: <>{completed.length}<span className="metric-total"> / {daily.length}</span></>, detail: "Tareas " + (word.startsWith("el ") ? "de ese día" : "de " + word) },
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

/** Toast for starting `task`: says which task was paused to stay within the limit, if any. */
function startMessage(tasks: Task[], task: Task) {
  const paused = tasksToPause(tasks, task.id)[0];
  if (paused) return "Pusiste en pausa «" + paused.title + "»: puedes tener " + RUNNING_LIMIT + " tareas en curso a la vez.";
  const alongside = !isAgentTask(task) && tasks.some((item) => item.id !== task.id && item.runningSince !== null && !isAgentTask(item));
  return alongside ? "Cronómetro en marcha. Tienes " + RUNNING_LIMIT + " tareas en curso." : "Cronómetro en marcha.";
}

/** One focus card per running task (up to two), or the last paused task when none is running. */
function FocusCards({ running, lastPaused, ...props }: {
  running: Task[]; lastPaused?: Task; nextTask?: Task; now: number; track: Track; edit: (id: string) => void; add: () => void;
}) {
  if (running.length < 2) return <FocusCard task={running[0] ?? lastPaused} {...props} />;
  return <div className="focus-pair">{running.map((task) => <FocusCard key={task.id} task={task} {...props} />)}</div>;
}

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
      {task ? <p className="focus-category">{clientOf(task) && <ClientTag name={clientOf(task)!} className="on-dark" />}<span>{taskMeta(task)}</span></p>
        : <p className="focus-category">Inicia una tarea para ver cuánto tiempo le dedicas.</p>}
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

/**
 * The order of a day's open tasks, shared with the order card. sequence: every ordered task; movable: those the user can move
 * (not the ones held at their own time); reorder saves a new order, or goes back to the suggested one with null.
 */
type ListOrder = { sequence: string[]; movable: string[]; custom: boolean; reorder: (ids: string[] | null) => void };

/**
 * The arrangement of "Mis tareas", brought up to date with the tasks. custom: the user moved something, so it can go back.
 * It holds every open task, not only those shown, so moving one keeps the rest in place.
 */
type ListLayout = {
  items: LayoutItem[]; custom: boolean; save: (items: LayoutItem[], message?: string) => void;
  change: (id: string, change: Partial<Pick<TaskBlock, "name" | "collapsed">>) => void; reset: () => void;
};

const statusRank = { running: 0, paused: 1, pending: 2, done: 3 };
/** Open tasks come by their goal (or planned start), so the list reads as the agenda. */
const due = (task: Task) => task.goal ?? task.plannedStart ?? Infinity;

/** Tasks in the day's order when there is one (what already runs outside it goes first), then by status and time. */
function inDefaultOrder(tasks: Task[], sequence: string[] = []) {
  const place = new Map(sequence.map((id, index) => [id, index]));
  const rank = (task: Task) => place.get(task.id) ?? (task.runningSince !== null ? -1 : sequence.length);
  return [...tasks].sort((a, b) => rank(a) - rank(b) || statusRank[statusOf(a)] - statusRank[statusOf(b)] || Math.sign(due(a) - due(b) || 0));
}

function TaskList({ tasks: allTasks, linkable, now, filter, setFilter, edit, track, add, remove, changeStatus, reportBottleneck, updateSubtasks,
  links, clients, clientFilter, setClientFilter, quickReview, openQuality, fixedClient = false, title, emptyText, dayOrder: ordering, layout }: {
  tasks: Task[]; /** Every task: one in the list can continue another from a different day. */ linkable: Task[];
  now: number; filter: Filter; setFilter: (filter: Filter) => void;
  edit: (id: string) => void; track: Track; add: () => void; remove: (id: string) => void;
  changeStatus: (id: string, status: ShownStatus) => void; reportBottleneck: (id: string) => void;
  updateSubtasks: (id: string, change: (subtasks: Subtask[]) => Subtask[]) => void;
  links: QualityLinks; clients: { key: string; name: string }[]; clientFilter: ClientFilter; setClientFilter: (filter: ClientFilter) => void;
  quickReview: (id: string) => void; openQuality: (id: string) => void;
  /** In the client view the client is chosen above the list, so the list shows no client chips. */
  fixedClient?: boolean;
  /** Heading of the list, e.g. "Tareas de hoy". */
  title?: string;
  /** Shown when the list has no tasks at all, instead of the first-task hint. */
  emptyText?: string;
  /** For the list of one day: open tasks come in the day's order and can be moved. */
  dayOrder?: ListOrder;
  /** For Mis tareas: the user's own visual order, with blocks. */
  layout?: ListLayout;
}) {
  const registry = useContext(ClientsContext);
  const tasks = allTasks.filter((task) => matchesClient(task, clientFilter));
  const hasUnassigned = allTasks.some((task) => matchesClient(task, NO_CLIENT));
  const filterName = clientFilter === NO_CLIENT ? "Sin cliente" : clients.find(({ key }) => key === clientFilter)?.name;
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const toggleExpanded = (id: string) => setExpanded((current) => {
    const next = new Set(current);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  // Finished tasks go newest first.
  const filtered = tasks.filter((task) => filter === "all" || (filter === "done" ? task.finishedAt !== null : task.finishedAt === null));
  // With the day's order, open tasks read in it (tasks outside it, such as agents already working, go first); finished ones go last.
  const place = new Map(ordering?.sequence.map((id, index) => [id, index]));
  const visible = ordering && place.size
    ? filtered.sort((a, b) => Number(a.finishedAt !== null) - Number(b.finishedAt !== null) || (b.finishedAt ?? 0) - (a.finishedAt ?? 0) ||
      (place.get(a.id) ?? -1) - (place.get(b.id) ?? -1) || statusRank[statusOf(a)] - statusRank[statusOf(b)])
    : filtered.sort((a, b) => statusRank[statusOf(a)] - statusRank[statusOf(b)] || (b.finishedAt ?? 0) - (a.finishedAt ?? 0) || Math.sign(due(a) - due(b) || 0));
  // Moving goes past the neighbor that is shown, so a client filter moves a task among that client's tasks.
  const shownMovable = ordering ? visible.filter((task) => ordering.movable.includes(task.id)).map((task) => task.id) : [];
  const [dragging, setDragging] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ id: string; place: DropPlace } | null>(null);
  /** The tasks chosen for a new block, while it is being created. */
  const [picked, setPicked] = useState<string[] | null>(null);
  const moveNext = (id: string, target: string | undefined) => {
    const ids = ordering && target ? moveInOrder(ordering.movable, id, target) : null;
    if (ids) ordering!.reorder(ids);
  };
  const endDrag = () => { setDragging(null); setDrop(null); };

  // The finished tasks are a history: they are listed by date, without blocks.
  const arranged = filter === "done" ? undefined : layout;
  const blocks = layout ? blocksOf(layout.items) : [];
  // A block with every task finished leaves the list for its own section; it comes back if one is reopened or added.
  // It is judged by all its tasks, not only those of the day or client shown.
  const finished = layout ? finishedBlocks(layout.items, linkable) : [];
  const finishedIds = new Set(finished.map(({ id }) => id));
  const [finishedToggled, setFinishedToggled] = useState<boolean | null>(null);
  const showFinished = finishedToggled ?? filter === "done";
  const moveTo = (id: string, target: string, where: DropPlace) => {
    const items = arranged && placeItem(arranged.items, id, target, where);
    if (items) arranged.save(items);
  };
  type Entry = { task: Task; parent?: TaskBlock; steps?: Steps } | { block: TaskBlock; tasks: Task[]; steps?: Steps };
  const entries: Entry[] = [];
  if (arranged) {
    const shown = new Map(visible.map((task) => [task.id, task]));
    const shownIn = (block: TaskBlock) => block.taskIds.filter((id) => shown.has(id));
    // Empty blocks stay in sight to be filled, except while looking at one client.
    const top = arranged.items.filter((item) => typeof item === "string" ? shown.has(item) : !finishedIds.has(item.id) && (!clientFilter || shownIn(item).length > 0));
    const ids = top.map((item) => typeof item === "string" ? item : item.id);
    top.forEach((item, index) => {
      const id = ids[index];
      const steps: Steps = {
        up: index > 0 ? () => moveTo(id, ids[index - 1], "before") : undefined,
        down: index < ids.length - 1 ? () => moveTo(id, ids[index + 1], "after") : undefined,
      };
      if (typeof item === "string") return entries.push({ task: shown.get(item)!, steps });
      const members = new Set(item.taskIds);
      entries.push({ block: item, tasks: tasks.filter((task) => members.has(task.id)), steps });
      if (item.collapsed) return;
      const inside = shownIn(item);
      inside.forEach((taskId, position) => entries.push({
        task: shown.get(taskId)!, parent: item,
        // Past its first or last task, a task leaves the block.
        steps: {
          up: () => position > 0 ? moveTo(taskId, inside[position - 1], "before") : moveTo(taskId, item.id, "before"),
          down: () => position < inside.length - 1 ? moveTo(taskId, inside[position + 1], "after") : moveTo(taskId, item.id, "after"),
        },
      }));
    });
    entries.push(...visible.filter((task) => task.finishedAt !== null && !blockWith(arranged.items, task.id)).map((task) => ({ task })));
  } else {
    const inFinished = new Set(finished.flatMap((block) => block.taskIds));
    entries.push(...visible.filter((task) => !inFinished.has(task.id)).map((task) => ({ task })));
  }
  const finishedGroups = finished.map((block) => ({ block, tasks: tasks.filter((task) => block.taskIds.includes(task.id)) })).filter((group) => group.tasks.length > 0);
  const finishedEntries = finishedGroups.flatMap(({ block, tasks: members }): Entry[] =>
    [{ block, tasks: members }, ...(block.collapsed ? [] : members.map((task) => ({ task, parent: block })))]);

  /** Where a drop would land: by the half of the row under the pointer; the heading of a block takes tasks in. */
  function dropPlace(event: DragEvent<HTMLTableRowElement>, block: boolean): DropPlace {
    if (!arranged) return "before";
    const { top, height } = event.currentTarget.getBoundingClientRect();
    const position = (event.clientY - top) / height;
    if (block && !blocks.some(({ id }) => id === dragging)) return position < .3 ? "before" : "into";
    return position < .5 ? "before" : "after";
  }
  const dragProps = (id: string, block = false): HTMLAttributes<HTMLTableRowElement> => ({
    onDragStart: (event) => { setDragging(id); event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", id); },
    onDragOver: (event) => {
      if (!dragging) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      const where = dropPlace(event, block);
      if (drop?.id !== id || drop.place !== where) setDrop({ id, place: where });
    },
    onDrop: (event) => {
      event.preventDefault();
      if (dragging && arranged) moveTo(dragging, id, dropPlace(event, block));
      else if (dragging) moveNext(dragging, id);
      endDrag();
    },
    onDragEnd: endDrag,
  });
  const dragClass = (id: string) => dragging === id ? "dragging" : drop?.id === id ? (arranged ? "drop-" + drop.place : "drop-target") : "";
  const pick = (id: string) => setPicked((current) => current && (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  const options = [
    { id: "all", label: "Todas" }, { id: "open", label: "Pendientes" }, { id: "done", label: "Terminadas" },
  ] as const;
  const table = (rows: Entry[]) => (
    <table className="task-table">
      <thead><tr><th scope="col">Tarea</th><th scope="col">Hora meta</th><th scope="col">Estado</th><th scope="col"><span className="sr-only">Acciones</span></th></tr></thead>
      <tbody>{rows.map((entry) => {
        if ("block" in entry) {
          const { block } = entry;
          return (
            <BlockRow key={block.id} block={block} tasks={entry.tasks} steps={entry.steps} className={dragClass(block.id)} drag={entry.steps && dragProps(block.id, true)}
              toggle={() => layout!.change(block.id, { collapsed: !block.collapsed })} rename={(name) => layout!.change(block.id, { name })}
              remove={() => layout!.save(ungroup(layout!.items, block.id), "Bloque deshecho. Sus tareas siguen en la lista.")} />
          );
        }
        const { task, parent, steps } = entry;
        const Icon = categoryIcons[task.category];
        const status = statusOf(task);
        const overdue = task.goal !== null && (task.finishedAt ?? now) > task.goal;
        const progress = subtaskProgress(task);
        const open = expanded.has(task.id) && progress.total > 0;
        const panelId = "subtasks-" + task.id;
        const client = clientOf(task);
        const quality = qualityState(task, links);
        const position = shownMovable.indexOf(task.id);
        const movable = arranged ? steps !== undefined : position >= 0;
        const rowClass = [open ? "expanded" : "", client ? "has-client" : "", parent ? "in-block" : "", movable ? dragClass(task.id) : ""].filter(Boolean).join(" ");
        return (
          <Fragment key={task.id}>
            <tr className={rowClass} style={client ? clientStyle(clientInfo(client, registry).color) : undefined} draggable={movable}
              {...(movable ? dragProps(task.id) : {})}>
              <td>
                <div className="task-cell">
                  {arranged && picked && steps && <input type="checkbox" className="block-pick" aria-label={"Incluir " + task.title + " en el bloque"}
                    checked={picked.includes(task.id)} onChange={() => pick(task.id)} />}
                  {arranged && !picked && steps && <MoveButtons name={task.title} {...steps} />}
                  {ordering && filter !== "done" && shownMovable.length > 1 && task.finishedAt === null && (
                    movable ? (
                      <MoveButtons name={task.title} up={position > 0 ? () => moveNext(task.id, shownMovable[position - 1]) : undefined}
                        down={position < shownMovable.length - 1 ? () => moveNext(task.id, shownMovable[position + 1]) : undefined} />
                    ) : <span className="row-order fixed" title={ordering.sequence.includes(task.id) ? "Tiene hora fija: cambia su hora para moverla" : "Ya está en marcha"}>
                      {ordering.sequence.includes(task.id) ? <Lock size={12} aria-hidden="true" /> : null}
                    </span>
                  )}
                  <button className="task-title" onClick={() => edit(task.id)}><span className={"task-category-icon " + task.category}><Icon size={17} /></span><span className="task-title-text"><strong>{task.title}</strong>
                    <TaskSubtitle task={task}><LinkBadges task={task} tasks={linkable} /><ReworkBadge task={task} /><QualityBadge task={task} state={quality} /><RewardBadge task={task} /></TaskSubtitle>
                    {progress.total > 0 && <ProgressBar value={progress.done / progress.total} />}</span></button>
                  {progress.total > 0 && (
                    <button className={"subtask-toggle" + (progress.done === progress.total ? " complete" : "")} aria-expanded={open} aria-controls={open ? panelId : undefined}
                      title={open ? "Ocultar subtareas" : "Ver subtareas"} aria-label={progress.done + " de " + progress.total + " subtareas completadas. " + (open ? "Ocultar" : "Ver") + " subtareas de " + task.title}
                      onClick={() => toggleExpanded(task.id)}>
                      <ListChecks size={13} aria-hidden="true" />{progress.done}/{progress.total}{open ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronRight size={12} aria-hidden="true" />}
                    </button>
                  )}
                  {arranged && !picked && steps && <BlockSelect task={task} blocks={blocks.filter(({ id }) => !finishedIds.has(id))} finished={finished} current={parent} create={() => setPicked([task.id])}
                    move={(blockId) => blockId ? moveTo(task.id, blockId, "into") : parent && moveTo(task.id, parent.id, "after")} />}
                </div>
              </td>
              <td className={"table-goal" + (overdue ? " overdue" : "")}><span><Clock3 size={14} aria-hidden="true" />{goalLabel(task.goal, now)}</span></td>
              <td><StatusSelect task={task} onChange={(next) => changeStatus(task.id, next)} /><BottleneckButton task={task} report={() => reportBottleneck(task.id)} /></td>
              <td>
                <div className="row-actions">
                  {status === "done" && (quality.kind === "unreviewed" ? (
                    <button className="icon-button row-review" title="Crear revisión" aria-label={"Crear revisión de " + task.title} onClick={() => quickReview(task.id)}><ShieldAlert size={16} /></button>
                  ) : !task.quality && (
                    <button className="icon-button row-quality" title="Mejorar la calidad" aria-label={"Mejorar la calidad de " + task.title} onClick={() => openQuality(task.id)}><ShieldCheck size={16} /></button>
                  ))}
                  {status !== "done" &&
                    <button className={"icon-button row-track " + (status === "running" ? "running" : "")} title={status === "running" ? "Pausar tarea" : status === "paused" ? "Reanudar tarea" : "Iniciar tarea"} aria-label={(status === "running" ? "Pausar " : status === "paused" ? "Reanudar " : "Iniciar ") + task.title} onClick={() => track(task.id, status === "running" ? "pause" : "start")}>
                      {status === "running" ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
                    </button>}
                  <button className="icon-button row-edit" title="Editar tarea" aria-label={"Editar " + task.title} onClick={() => edit(task.id)}><Pencil size={15} /></button>
                  <button className="icon-button row-delete" title="Eliminar tarea" aria-label={"Eliminar " + task.title} onClick={() => remove(task.id)}><Trash2 size={16} /></button>
                </div>
              </td>
            </tr>
            {open && (
              <tr className="subtask-row" id={panelId}>
                <td colSpan={4}><SubtaskChecklist task={task} update={(change) => updateSubtasks(task.id, change)} /></td>
              </tr>
            )}
          </Fragment>
        );
      })}</tbody>
    </table>
  );
  return (
    <section className="task-card card" aria-labelledby="task-heading">
      <div className="task-card-heading">
        <h2 id="task-heading">{fixedClient && filterName ? "Tareas · " + filterName : title ?? "Mis tareas"}</h2>
        <div className="task-card-actions">
          {arranged && !picked && <button className="button secondary block-new" onClick={() => setPicked([])} disabled={blocks.length >= layoutLimits.blocks}><Layers size={15} />Nuevo bloque</button>}
          <button className="icon-button task-add" onClick={add} title="Añadir tarea" aria-label="Añadir tarea"><Plus size={20} /></button>
        </div>
      </div>
      {arranged && picked && <BlockForm count={picked.length} cancel={() => setPicked(null)} create={(name) => {
        arranged.save(addBlock(arranged.items, { id: newRecordId(), name }, picked), "Bloque «" + name + "» creado.");
        setPicked(null);
      }} />}
      {arranged && entries.length > 1 && (
        <p className="task-order-hint">
          Arrastra tareas o bloques, o usa sus flechas. Es solo el orden de esta lista: no cambia las horas.
          {arranged.custom && <button className="link-button" onClick={arranged.reset}><RotateCcw size={12} aria-hidden="true" />Volver al orden de Pulso</button>}
        </p>
      )}
      {ordering && filter !== "done" && shownMovable.length > 1 && (
        <p className="task-order-hint">
          {ordering.custom ? "En el orden que elegiste." : "En el orden sugerido por Pulso."} Arrastra una tarea o usa sus flechas para cambiarlo.
          {ordering.custom && <button className="link-button" onClick={() => ordering.reorder(null)}><RotateCcw size={12} aria-hidden="true" />Volver al sugerido</button>}
        </p>
      )}
      <div className="task-filters" aria-label="Filtrar tareas">
        {options.map(({ id, label }) => <button key={id} aria-pressed={filter === id} className={filter === id ? "selected" : ""} onClick={() => setFilter(id)}>{label}{id === "all" && <span>{tasks.length}</span>}</button>)}
      </div>
      {!fixedClient && clients.length > 0 && (
        <div className="client-chips" role="group" aria-label="Filtrar por cliente">
          <button aria-pressed={!clientFilter} onClick={() => setClientFilter("")}>Todos los clientes</button>
          {clients.map(({ key, name }) => (
            <button key={key} aria-pressed={clientFilter === key} style={clientStyle(clientInfo(name, registry).color)}
              onClick={() => setClientFilter(clientFilter === key ? "" : key)}><i aria-hidden="true" />{name}</button>
          ))}
          {hasUnassigned && <button aria-pressed={clientFilter === NO_CLIENT} onClick={() => setClientFilter(clientFilter === NO_CLIENT ? "" : NO_CLIENT)}>Sin cliente</button>}
        </div>
      )}
      {entries.length === 0 ? !(filter !== "open" && finishedGroups.length > 0) && (
        <div className="empty-list"><ListChecks size={25} /><p>{filter === "done" ? "Todavía no has terminado tareas" + (filterName ? " de este cliente." : ".") : filter === "open" ? "No tienes tareas pendientes" + (filterName ? " de este cliente." : ".") : filterName ? "Este cliente aún no tiene tareas." : emptyText ?? "Añade tu primera tarea para empezar."}</p>{filter !== "done" && <button className="button secondary" onClick={add}><Plus size={16} />Añadir tarea</button>}</div>
      ) : (
        table(entries)
      )}
      {finishedGroups.length > 0 && (
        <div className="finished-blocks">
          <h3><button className="block-toggle" aria-expanded={showFinished} onClick={() => setFinishedToggled(!showFinished)}>
            {showFinished ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}
            <strong>Bloques terminados</strong><small>{finishedGroups.length}</small>
          </button></h3>
          {showFinished && table(finishedEntries)}
        </div>
      )}
    </section>
  );
}

function QualityBadge({ task, state }: { task: Task; state: ReturnType<typeof qualityState> }) {
  if (task.quality) return <span className="quality-badge link"><ShieldCheck size={11} aria-hidden="true" />{qualityKinds[task.quality.kind]}</span>;
  if (state.kind === "unreviewed") return <span className="quality-badge unreviewed"><ShieldAlert size={11} aria-hidden="true" />Sin revisar</span>;
  if (state.kind === "open") return <span className="quality-badge open"><ShieldCheck size={11} aria-hidden="true" />{state.task.quality?.kind === "review" ? "En revisión" : qualityKinds[state.task.quality!.kind] + " pendiente"}</span>;
  if (state.kind === "done") return <span className="quality-badge done"><ShieldCheck size={11} aria-hidden="true" />{state.task.quality?.kind === "review" ? "Revisada" : qualityKinds[state.task.quality!.kind] + " hecha"}</span>;
  return null;
}

function StatusSelect({ task, onChange }: { task: Task; onChange: (status: ShownStatus) => void }) {
  const status = shownStatus(task);
  return (
    <span className={"task-status status-select " + status}>
      <i aria-hidden="true" />
      <span aria-hidden="true">{shownStatusLabels[status]}</span>
      <ChevronDown size={12} aria-hidden="true" />
      <select aria-label={"Estado de " + task.title} value={status} onChange={(event) => onChange(event.target.value as ShownStatus)}>
        {statusOptions(task).map((key) => <option key={key} value={key}>{shownStatusLabels[key]}</option>)}
      </select>
    </span>
  );
}

function SubtaskChecklist({ task, update }: { task: Task; update: (change: (subtasks: Subtask[]) => Subtask[]) => void }) {
  const [title, setTitle] = useState("");
  const subtasks = task.subtasks ?? [];
  const full = subtasks.length >= SUBTASK_LIMIT;

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!title.trim() || full) return;
    update((list) => [...list, newSubtask(title)]);
    setTitle("");
  }

  return (
    <div className="subtask-panel">
      <ul className="subtask-list">
        {subtasks.map((subtask) => (
          <li key={subtask.id}>
            <label className={"subtask-check" + (subtask.done ? " done" : "")}>
              <input type="checkbox" checked={subtask.done}
                onChange={() => update((list) => list.map((item) => item.id === subtask.id ? { ...item, done: !item.done } : item))} />
              <span>{subtask.title}</span>
            </label>
          </li>
        ))}
      </ul>
      <form className="subtask-add" onSubmit={add}>
        <input aria-label={"Nueva subtarea para " + task.title} placeholder={full ? "Límite de " + SUBTASK_LIMIT + " subtareas" : "Añadir subtarea"}
          maxLength={SUBTASK_TITLE_LIMIT} value={title} disabled={full} onChange={(event) => setTitle(event.target.value)} />
        <button className="icon-button" type="submit" aria-label="Añadir subtarea" title="Añadir subtarea" disabled={!title.trim() || full}><Plus size={16} /></button>
      </form>
    </div>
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
                <span className="idea-text"><strong>{idea.task.title}</strong><small>{clientOf(idea.task) && <><ClientDot name={clientOf(idea.task)!} />{clientOf(idea.task)} · </>}{idea.agent}</small>{expanded && <span className="idea-detail">{idea.recommendation}</span>}</span>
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

/** Reuses the spelling of an existing client when the typed name differs only in case or spacing. */
function matchClient(typed: string, clients: string[]) {
  const name = typed.trim().replace(/\s+/g, " ");
  if (!name) return null;
  return clients.find((existing) => existing.toLocaleLowerCase("es") === name.toLocaleLowerCase("es")) ?? name;
}

function TaskEditor({ tasks, continueTask, task, draft, now, clients, defaultClient, defaultDate, improves, openTask, openQuality, openRework, close, save, remove }: {
  tasks: Task[]; /** Starts a new task that continues this one. */ continueTask?: () => void;
  task?: Task; draft?: Partial<TaskFields>; now: number; clients: string[]; defaultClient?: string;
  /** For a new task, the goal date to suggest (the day being viewed). */
  defaultDate?: string;
  /** For a quality task, the task it improves (if it still exists). */
  improves?: Task; openTask: (id: string) => void; openQuality?: () => void; openRework?: () => void; close: () => void;
  save: (fields: TaskFields, action: SaveAction, status?: ShownStatus, finishedAt?: number, report?: BottleneckReport) => void; remove?: () => void;
}) {
  const initialStatus = task ? shownStatus(task) : "pending";
  const [status, setStatus] = useState<ShownStatus>(initialStatus);
  const isFinished = status === "done" || status === "bottleneck";
  const [report, setReport] = useState<BottleneckReport>(() => (task && bottleneckOf(task)) ?? emptyReport);
  const [finish, setFinish] = useState(task?.finishedAt != null ? localInput(task.finishedAt) : "");
  const [finishEdited, setFinishEdited] = useState(false);
  const finishAt = finish ? fromLocalTime(...(finish.split("T") as [string, string])) : NaN;
  const discarded = task && isFinished && finishEdited && Number.isFinite(finishAt) ? timeAfter(task, finishAt) : 0;
  const initial = task ?? draft;
  const [subtasks, setSubtasks] = useState<Subtask[]>(initial?.subtasks ?? []);
  const [newSubtaskTitle, setNewSubtaskTitle] = useState("");
  const [title, setTitle] = useState(initial?.title ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [client, setClient] = useState(initial?.client !== undefined ? clientOf(initial) ?? "" : defaultClient ?? "");
  const typedClient = cleanClientName(client);
  const [project, setProject] = useState(initial?.project ?? "");
  const [follows, setFollows] = useState(initial?.follows ?? "");
  // The list as it was brought from a previous task: untouched, choosing another one replaces it.
  const [brought, setBrought] = useState<Subtask[] | null>(!task && initial?.follows ? subtasks : null);
  const previous = previousOptions(tasks, matchClient(client, clients) ?? null, task?.id).find(({ id }) => id === follows);
  const withPrevious = previous ? inheritSubtasks(previous, subtasks) : subtasks;

  function chooseFollows(id: string, chosen?: Task) {
    setFollows(id);
    if (subtasks.length && subtasks !== brought) return;
    const list = chosen ? inheritSubtasks(chosen) : [];
    setSubtasks(list);
    setBrought(list);
  }

  const [category, setCategory] = useState<Category>(initial?.category ?? "focus");
  const [reward, setReward] = useState<RewardMode>(initial?.reward ?? "auto");
  const [execution, setExecution] = useState<Execution>(initial?.execution ?? "personal");
  const [schedule, setSchedule] = useState(task?.plannedStart != null ? localInput(task.plannedStart) : "");
  const [time, setTime] = useState(task?.goal != null ? clockTime(task.goal) : "");
  const [date, setDate] = useState(task?.goal != null ? dayKey(task.goal) : defaultDate ?? dayKey(now));
  const [effort, setEffort] = useState(initial?.effort?.toString() ?? "");
  const [recurring, setRecurring] = useState(initial?.recurring ?? false);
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
    const editFinish = isFinished && finishEdited;
    if (editFinish && (!Number.isFinite(finishAt) || finishAt > Date.now())) {
      setError(Number.isFinite(finishAt) ? "La hora de terminación no puede estar en el futuro." : "Elige una fecha válida para la hora de terminación.");
      return;
    }
    const action = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value");
    // A subtask typed but not yet added is kept; blank ones are dropped.
    const pending = newSubtaskTitle.trim() && subtasks.length < SUBTASK_LIMIT ? [newSubtask(newSubtaskTitle)] : [];
    const cleaned = [...subtasks, ...pending].map((item) => ({ ...item, title: item.title.trim() })).filter((item) => item.title);
    const clientName = matchClient(client, clients) ?? null;
    save(
      { title: title.trim(), client: clientName, project: matchProject(project, clientName, tasks),
        follows: previousOptions(tasks, clientName, task?.id).some(({ id }) => id === follows) ? follows : null, description: description.trim(), category, reward, goal, effort: effort ? Number(effort) : null, recurring, execution, plannedStart, subtasks: cleaned },
      action === "start" || action === "finish" ? action : "save",
      status !== initialStatus ? status : undefined,
      editFinish ? finishAt : undefined,
      status === "bottleneck" ? report : undefined,
    );
  }

  function changeStatus(next: ShownStatus) {
    setStatus(next);
    // Finishing from the editor defaults to now; the time can then be moved back.
    if ((next === "done" || next === "bottleneck") && !finish) setFinish(localInput(Date.now()));
  }

  function addSubtask() {
    if (!newSubtaskTitle.trim() || subtasks.length >= SUBTASK_LIMIT) return;
    setSubtasks((list) => [...list, newSubtask(newSubtaskTitle)]);
    setNewSubtaskTitle("");
  }

  const updateSubtask = (id: string, change: Partial<Subtask>) =>
    setSubtasks((list) => list.map((item) => item.id === id ? { ...item, ...change } : item));
  // Enter inside a subtask field must not submit the whole task form.
  const keepFormOpen = (event: KeyboardEvent<HTMLInputElement>, onEnter?: () => void) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    onEnter?.();
  };

  return (
    <Dialog title={task ? "Editar tarea" : "Nueva tarea"} close={close}>
      <form className="task-form" onSubmit={onSubmit}>
        <label>Nombre de la tarea<input autoFocus required maxLength={100} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Ej. Preparar el informe de la semana" /></label>
        {task?.quality && (
          <p className="quality-origin"><ShieldCheck size={15} aria-hidden="true" />{qualityKinds[task.quality.kind]} de {improves
            ? <button type="button" className="link-button" onClick={() => openTask(improves.id)}>«{improves.title}»</button>
            : "una tarea eliminada"}</p>
        )}
        <label>Cliente <span className="optional">(opcional)</span>{typedClient && <ClientTag name={matchClient(typedClient, clients)!} className="editor-client" />}
          <input list="client-options" maxLength={CLIENT_NAME_LIMIT} value={client} onChange={(event) => setClient(event.target.value)}
            placeholder={clients.length ? "Elige uno o escribe un cliente nuevo" : "Ej. Acme"} autoComplete="off" />
          <datalist id="client-options">{clients.map((name) => <option key={name} value={name} />)}</datalist>
        </label>
        <LinkFields task={task} tasks={tasks} client={matchClient(client, clients) ?? null} project={project} setProject={setProject} follows={follows} setFollows={chooseFollows}
          bringSubtasks={withPrevious !== subtasks ? () => setSubtasks(withPrevious) : undefined}
          open={openTask} continueTask={continueTask} />
        {task && (
          <div className={isFinished ? "form-grid status-grid" : undefined}>
            <label>Estado<span className="select-wrap"><select value={status} onChange={(event) => changeStatus(event.target.value as ShownStatus)}>
              {statusOptions(task).filter((key) => key !== "rework" || task.finishedAt === null).map((key) => <option value={key} key={key}>{shownStatusLabels[key]}</option>)}
            </select><ChevronDown aria-hidden="true" size={14} /></span></label>
            {isFinished && (
              <label>Hora de terminación<input type="datetime-local" required value={finish} max={localInput(now)}
                onChange={(event) => { setFinish(event.target.value); setFinishEdited(true); }} /></label>
            )}
          </div>
        )}
        {status === "bottleneck" && <BottleneckFields value={report} change={setReport} />}
        {discarded > 0 && <div className="form-hint">Se descartarán {durationLabel(discarded)} registrados después de esa hora.</div>}
        <fieldset className="execution-field">
          <legend>Quién la hará</legend>
          <div>
            <label><input type="radio" name="execution" value="personal" checked={execution === "personal"} onChange={() => setExecution("personal")} /><span><UserRound size={17} />Yo</span></label>
            <label><input type="radio" name="execution" value="agent" checked={execution === "agent"} onChange={() => setExecution("agent")} /><span><Bot size={17} />Agente de IA</span></label>
          </div>
        </fieldset>
        <label>Descripción <span className="optional">(opcional)</span><textarea rows={2} maxLength={1200} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="¿Qué necesitas hacer?" /></label>
        <fieldset className="subtask-editor">
          <legend>Subtareas <span className="optional">{subtasks.length ? "(" + subtasks.filter((item) => item.done).length + "/" + subtasks.length + ")" : "(opcional)"}</span></legend>
          {subtasks.length > 0 && <ProgressBar value={subtasks.filter((item) => item.done).length / subtasks.length} />}
          {subtasks.length > 0 && (
            <ul>
              {subtasks.map((subtask, index) => (
                <li className="subtask-edit-row" key={subtask.id}>
                  <input type="checkbox" checked={subtask.done} aria-label={"Completada: " + (subtask.title || "subtarea " + (index + 1))} onChange={(event) => updateSubtask(subtask.id, { done: event.target.checked })} />
                  <input className={subtask.done ? "done" : undefined} aria-label={"Subtarea " + (index + 1)} maxLength={SUBTASK_TITLE_LIMIT} value={subtask.title}
                    onChange={(event) => updateSubtask(subtask.id, { title: event.target.value })} onKeyDown={(event) => keepFormOpen(event)} />
                  <button type="button" className="icon-button subtask-remove" title="Quitar subtarea" aria-label={"Quitar " + (subtask.title || "subtarea " + (index + 1))}
                    onClick={() => setSubtasks((list) => list.filter((item) => item.id !== subtask.id))}><X size={16} /></button>
                </li>
              ))}
            </ul>
          )}
          <div className="subtask-edit-row subtask-new">
            <input aria-label="Nueva subtarea" placeholder={subtasks.length >= SUBTASK_LIMIT ? "Límite de " + SUBTASK_LIMIT + " subtareas" : "Añadir un paso y pulsar Enter"}
              maxLength={SUBTASK_TITLE_LIMIT} value={newSubtaskTitle} disabled={subtasks.length >= SUBTASK_LIMIT}
              onChange={(event) => setNewSubtaskTitle(event.target.value)} onKeyDown={(event) => keepFormOpen(event, addSubtask)} />
            <button type="button" className="button secondary" onClick={addSubtask} disabled={!newSubtaskTitle.trim() || subtasks.length >= SUBTASK_LIMIT}><Plus size={15} />Añadir</button>
          </div>
        </fieldset>
        <div className="form-grid">
          <label>Categoría<span className="select-wrap"><select value={category} onChange={(event) => setCategory(event.target.value as Category)}>{Object.entries(categories).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select><ChevronDown aria-hidden="true" size={14} /></span></label>
          <label>Tiempo previsto <span className="optional">(min)</span><input type="number" min="1" max="10080" value={effort} onChange={(event) => setEffort(event.target.value)} placeholder="Ej. 45" /></label>
        </div>
        <RewardField task={{ title, category, quality: initial?.quality }} mode={reward} change={setReward} />
        <div className="form-grid">
          <label>Hora meta <span className="optional">(opcional)</span><input type="time" value={time} onChange={(event) => setTime(event.target.value)} /></label>
          <label>Fecha de la meta<input type="date" required={Boolean(time)} value={date} onChange={(event) => setDate(event.target.value)} /></label>
        </div>
        <div className="field-with-action">
          <label htmlFor="planned-start">Inicio previsto <span className="optional">(opcional)</span></label>
          <div>
            <input id="planned-start" type="datetime-local" value={schedule} onChange={(event) => setSchedule(event.target.value)} />
            <button type="button" className="button secondary" onClick={() => setSchedule(localInput(Date.now()))}><Clock3 size={15} />Ahora</button>
          </div>
        </div>
        <div className="form-hint">Zona horaria de Bogotá (UTC−5)</div>
        <label className="checkbox-field"><input type="checkbox" checked={recurring} onChange={(event) => setRecurring(event.target.checked)} />Es una tarea recurrente</label>
        {task && (task.startedAt !== null || task.finishedAt !== null) && (
          <p className="task-timestamps">{[
            task.startedAt !== null && "Inicio " + goalLabel(task.startedAt, now),
            task.finishedAt !== null && "Fin " + goalLabel(task.finishedAt, now),
            durationLabel(Math.floor(elapsed(task, now) / minute)) + " registrados",
          ].filter(Boolean).join(" · ")}</p>
        )}
        {task && <ReworkHistory task={task} now={now} />}
        {error && <div className="form-error" role="alert">{error}</div>}
        {confirmDelete && task && remove ? (
          <DeleteConfirmation task={task} cancel={() => setConfirmDelete(false)} remove={remove} />
        ) : (
          <div className="dialog-footer editor-footer">
            {remove && <button type="button" className="button delete-task" onClick={() => setConfirmDelete(true)}><Trash2 size={17} />Eliminar tarea</button>}
            {openRework && <button type="button" className="button secondary" onClick={openRework}><RotateCcw size={16} />Rehacer</button>}
            {openQuality && <button type="button" className="button secondary" onClick={openQuality}><ShieldCheck size={16} />Mejorar calidad</button>}
            <button type="submit" className="button primary">{task ? "Guardar cambios" : "Guardar tarea"}</button>
            {task?.finishedAt === null && !isFinished && <button type="submit" value="finish" className="button secondary">Guardar y terminar</button>}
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
