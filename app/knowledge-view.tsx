"use client";

import { BookOpen, Check, ChevronDown, ExternalLink, GraduationCap, Hammer, Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import type { LearnTopic } from "./ai";
import AIPanel from "./ai-panel";
import { newRecordId } from "./checkins";
import { ClientTag } from "./client-ui";
import { areaLabels, EVIDENCE_DAYS, learnPayload, STUDY_TARGET, studyMinutes, type StudySuggestion, studySuggestions, studyTask, topicProgress, topicStatusLabels } from "./knowledge";
import { type KnowledgeArea, livePlans, type Plans, plansLimits, type StudyTopic, type TopicStatus } from "./plans";
import { clientNames, durationLabel, type Task, type TaskFields } from "./tasks";

export type KnowledgeActions = {
  /** Saves the topic and, with a task, adds it too. */
  save: (topic: StudyTopic, task?: TaskFields) => void; open: (id: string) => void;
};
const statuses = Object.keys(topicStatusLabels) as TopicStatus[];
const groupTitles: Record<TopicStatus, string> = { learning: "Estudiando", queue: "Por estudiar", applied: "Aplicado", known: "Ya lo domino" };
const order: TopicStatus[] = ["learning", "queue", "applied", "known"];
const fresh = (topic: StudyTopic, change: Partial<StudyTopic>): StudyTopic => ({ ...topic, ...change, updatedAt: Math.max(Date.now(), topic.updatedAt + 1) });

function TopicDetails({ topic }: { topic: StudyTopic }) {
  return (
    <div className="topic-details">
      {topic.concepts.length > 0 && <><h4>Conceptos clave</h4><ul>{topic.concepts.map((concept) => <li key={concept}>{concept}</li>)}</ul></>}
      {topic.practice && <><h4>Práctica: {topic.practice.title} <small>{durationLabel(topic.practice.minutes)}</small></h4><ol>{topic.practice.steps.map((step) => <li key={step}>{step}</li>)}</ol></>}
      {topic.findings && <><h4>Lo que encontró la investigación</h4><p className="topic-findings">{topic.findings}</p></>}
      {topic.check && <p><strong>Para comprobarlo:</strong> {topic.check}</p>}
      {topic.sources.length > 0 && <><h4>Dónde estudiarlo</h4><ul className="topic-sources">{topic.sources.map(({ title, url }) => <li key={url}><a href={url} target="_blank" rel="noopener noreferrer">{title}<ExternalLink size={12} aria-hidden="true" /></a></li>)}</ul></>}
    </div>
  );
}

const Heading = ({ topic }: { topic: StudyTopic }) => <span className="topic-meta">{topic.client && <ClientTag name={topic.client} />}<span>{areaLabels[topic.area]} · {durationLabel(topic.minutes)}</span></span>;

function Suggestion({ item, save }: { item: StudySuggestion } & Pick<KnowledgeActions, "save">) {
  const { topic, reasons, after } = item;
  const learning = (kind: "study" | "practice") => save(fresh(topic, { status: "learning", at: Date.now() }), studyTask(topic, kind));
  return (
    <li className="topic">
      <h3>{topic.title}</h3><Heading topic={topic} />
      <p>{topic.what}</p>
      <p className="topic-why"><strong>Por qué tú:</strong> {reasons.join(" ")}</p>
      {after && <p className="topic-why">Te será más fácil después de «{after}».</p>}
      <details><summary>Conceptos, práctica y fuentes</summary><TopicDetails topic={topic} /></details>
      <div className="topic-buttons">
        <button className="button primary" onClick={() => learning("study")}><BookOpen size={15} aria-hidden="true" />Crear tarea de estudio</button>
        {topic.practice && <button className="button secondary" onClick={() => learning("practice")}><Hammer size={15} aria-hidden="true" />Crear práctica</button>}
        <button className="button secondary" onClick={() => save(fresh(topic, { status: "known", at: Date.now() }))}><Check size={15} aria-hidden="true" />Ya lo domino</button>
      </div>
    </li>
  );
}

function SavedTopic({ topic, tasks, now, save, open, remove }: { topic: StudyTopic; tasks: Task[]; now: number; remove: (id: string) => void } & KnowledgeActions) {
  const [learned, setLearned] = useState(topic.learned);
  const { minutes, study, practice, practiced } = topicProgress(topic, tasks, now);
  return (
    <li className="topic saved">
      <details>
        <summary><ChevronDown size={16} aria-hidden="true" /><span><strong>{topic.title}</strong><Heading topic={topic} /></span></summary>
        {topic.what && <p>{topic.what}</p>}{topic.why && <p className="topic-why"><strong>Por qué tú:</strong> {topic.why}</p>}
        <TopicDetails topic={topic} />
        <form className="task-form" onSubmit={(event) => { event.preventDefault(); save(fresh(topic, { learned: learned.trim() })); }}>
          <label>Qué aprendí y dónde lo uso<textarea rows={3} maxLength={plansLimits.learned} value={learned} onChange={(event) => setLearned(event.target.value)} /></label>
          <button className="button secondary" type="submit" disabled={learned.trim() === topic.learned}>Guardar lo aprendido</button>
        </form>
      </details>
      <div className="topic-buttons">
        <label className="topic-status"><span className="sr-only">Estado de {topic.title}</span><select value={topic.status} onChange={(event) => save(fresh(topic, { status: event.target.value as TopicStatus }))}>{statuses.map((id) => <option key={id} value={id}>{topicStatusLabels[id]}</option>)}</select></label>
        {study ? <button className="button secondary" onClick={() => open(study.id)}>Abrir estudio</button>
          : topic.status !== "known" && <button className="button secondary" onClick={() => save(fresh(topic, { status: "learning" }), studyTask(topic))}><BookOpen size={15} aria-hidden="true" />Tarea de estudio</button>}
        {practice ? <button className="button secondary" onClick={() => open(practice.id)}>Abrir práctica</button>
          : topic.practice && !practiced && topic.status !== "known" && <button className="button secondary" onClick={() => save(fresh(topic, { status: "learning" }), studyTask(topic, "practice"))}><Hammer size={15} aria-hidden="true" />Práctica</button>}
        <small>{minutes > 0 && durationLabel(minutes) + " dedicados"}{minutes > 0 && practiced && " · "}{practiced && "Práctica hecha"}</small>
        <button className="icon-button" aria-label={"Eliminar " + topic.title} onClick={() => remove(topic.id)}><Trash2 size={16} /></button>
      </div>
    </li>
  );
}

function NewTopic({ clients, save }: { clients: string[] } & Pick<KnowledgeActions, "save">) {
  const [title, setTitle] = useState("");
  const [why, setWhy] = useState("");
  const [area, setArea] = useState<KnowledgeArea>("dev");
  const [client, setClient] = useState("");
  return (
    <details className="topic-new"><summary>Añadir un tema propio</summary>
      <form className="task-form" onSubmit={(event) => {
        event.preventDefault();
        if (!title.trim()) return;
        const at = Date.now();
        save({ id: newRecordId(), at, title: title.trim(), area, client: client || null, status: "queue", what: "", why: why.trim(), concepts: [], practice: null, minutes: 30, check: "", sources: [], findings: "", learned: "", source: "propio", updatedAt: at });
        setTitle(""); setWhy("");
      }}>
        <div className="measure-grid"><label className="wide">Tema<input required maxLength={plansLimits.topic} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
          <label>Área<select value={area} onChange={(event) => setArea(event.target.value as KnowledgeArea)}>{Object.entries(areaLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
          <label>Cliente<select value={client} onChange={(event) => setClient(event.target.value)}><option value="">Ninguno</option>{clients.map((name) => <option key={name}>{name}</option>)}</select></label></div>
        <label>Para qué te sirve <span className="optional">(opcional)</span><input maxLength={plansLimits.detail} value={why} onChange={(event) => setWhy(event.target.value)} /></label>
        <button className="button secondary" type="submit"><Plus size={15} aria-hidden="true" />Añadir tema</button>
      </form>
    </details>
  );
}

const fromAI = (item: LearnTopic): StudyTopic => {
  const at = Date.now();
  return { ...item, id: newRecordId(), at, status: "queue", sources: [], findings: "", learned: "", source: "ia", updatedAt: at };
};

/** A short list for other views, with what to study in relation to them. */
export function StudyCard({ title, note, items, save }: { title: string; note: string; items: StudySuggestion[] } & Pick<KnowledgeActions, "save">) {
  if (!items.length) return null;
  return (
    <section className="card study-card" aria-label={title}><h2><GraduationCap size={18} aria-hidden="true" />{title}</h2><p className="form-hint">{note}</p>
      <ul>{items.map(({ topic, reasons }) => <li key={topic.id}><span><strong>{topic.title}</strong><small>{reasons[0]}</small></span>
        <button className="button secondary" aria-label={"Crear tarea para estudiar " + topic.title} onClick={() => save(fresh(topic, { status: "learning", at: Date.now() }), studyTask(topic))}><Plus size={14} aria-hidden="true" />Estudiar</button></li>)}</ul>
      <a className="link-button" href="#conocimiento">Ver todo en Conocimiento</a></section>
  );
}

export default function KnowledgeView({ tasks, plans, suggestions, context, now, save, open, remove }: {
  tasks: Task[]; plans: Plans | undefined; suggestions: StudySuggestion[]; context: string; now: number; remove: (id: string) => void;
} & KnowledgeActions) {
  const topics = useMemo(() => livePlans(plans, "topics"), [plans]);
  const [filter, setFilter] = useState("");
  const [all, setAll] = useState(false);
  const [question, setQuestion] = useState("");
  // Each client has its own list: a topic that matters more to another one still helps here.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const byClient = useMemo(() => new Map(clientNames(tasks).map((client): [string, StudySuggestion[]] => [client, studySuggestions(tasks, now, { context, topics, client, limit: 24 })]).filter(([, items]) => items.length)), [tasks, suggestions, context, topics]);
  const clients = [...byClient.keys()];
  const current = clients.includes(filter) || filter === "system" ? filter : "";
  const shown = byClient.get(current) ?? suggestions.filter(({ topic }) => !current || topic.client === null);
  const minutes = studyMinutes(tasks, now);
  const titles = new Set(topics.map(({ title }) => title.toLocaleLowerCase("es")));
  const facts = [
    ["Estudio en 14 días", minutes ? durationLabel(minutes) : "—", "Meta: " + durationLabel(STUDY_TARGET)], ["Estudiando", String(topics.filter(({ status }) => status === "learning").length), "Mejor de uno en uno"],
    ["Aplicados", String(topics.filter(({ status }) => status === "applied").length), "Lo que ya cambió tu trabajo"],
  ];
  return (
    <div className="wellbeing knowledge">
      <div className="fitness-facts">{facts.map(([label, value, detail]) => <div className="card metric" key={label}><div className="metric-label">{label}</div><div className="metric-value">{value}</div><div className="metric-detail">{detail}</div></div>)}</div>
      <section className="card" aria-labelledby="study-heading"><h2 id="study-heading">Qué te conviene estudiar</h2>
        <p className="form-hint">Sale de tu contexto y de tus tareas de los últimos {EVIDENCE_DAYS} días. Son sugerencias: Pulso no sabe cuánto sabes.</p>
        {clients.length > 0 && <div className="chat-suggestions topic-filter" role="group" aria-label="Filtrar temas">{[["", "Todo"], ...clients.map((name) => [name, name]), ...(suggestions.some(({ topic }) => !topic.client) ? [["system", "General"]] : [])].map(([id, label]) => <button key={id} aria-pressed={current === id} onClick={() => setFilter(id)}>{label}</button>)}</div>}
        {shown.length ? <ol className="topic-list">{shown.slice(0, all ? undefined : 4).map((item) => <Suggestion key={item.topic.id} item={item} save={save} />)}</ol>
          : <p className="ai-empty">{topics.length ? "No quedan sugerencias aquí. Pide una investigación con IA o añade un tema propio." : "Cuenta en tu contexto (pestaña Análisis) qué haces para cada cliente, o registra tareas con su cliente, y Pulso te dirá qué estudiar."}</p>}
        {shown.length > 4 && <button className="link-button" onClick={() => setAll(!all)}>{all ? "Ver menos" : "Ver las " + shown.length}</button>}
      </section>

      <section className="card task-form" aria-label="Enfocar la investigación"><label>¿Qué quieres mejorar? <span className="optional">(opcional)</span><input maxLength={300} value={question} placeholder="En PDS hago vibe coding: ¿qué conceptos debería aprender?" onChange={(event) => setQuestion(event.target.value)} /></label></section>
      <AIPanel kind="learn" cacheKey="learn" title="Explorar temas con IA" description="ChatGPT cruza tu pregunta, tus clientes y tus bloqueos para proponer conceptos que no están en la lista."
        build={() => learnPayload(tasks, topics, suggestions, question.trim(), now)} signature={question.trim() + JSON.stringify(suggestions.map(({ topic }) => topic.id))}
        tasks={tasks} now={now} open={open} minutesLabel="Tiempo sugerido" empty={tasks.length ? undefined : "Añade tareas para que la IA sepa en qué trabajas."}
        extra={(result) => <ol className="topic-list">{result.topics?.map((item) => {
          const added = titles.has(item.title.toLocaleLowerCase("es"));
          const topic = fromAI(item);
          return <li className="topic" key={item.title}><h3>{item.title}</h3><Heading topic={topic} /><p>{item.what}</p><p className="topic-why"><strong>Por qué tú:</strong> {item.why}</p>
            <details><summary>Conceptos y práctica</summary><TopicDetails topic={topic} /></details>
            <div className="topic-buttons"><button className={"button " + (added ? "secondary" : "primary")} disabled={added} onClick={() => save(fresh(fromAI(item), { status: "learning" }), studyTask(topic))}>{added ? "Guardado" : "Crear tarea de estudio"}</button>
              {!added && <button className="button secondary" onClick={() => save(fromAI(item))}>Guardar para después</button>}</div></li>;
        })}</ol>} />

      <section className="card" aria-labelledby="topics-heading"><h2 id="topics-heading">Mi conocimiento</h2>
        {!topics.length && <p className="ai-empty">Aquí verás lo que estudias, lo que aprendes y lo que ya aplicas. También puedes pedirle a Claude que investigue un tema con fuentes y lo guarde aquí.</p>}
        {order.map((status) => { const items = topics.filter((topic) => topic.status === status); return items.length > 0 && <div key={status}><h3 className="topic-group">{groupTitles[status]}</h3><ul className="topic-list">{items.map((topic) => <SavedTopic key={topic.id + topic.learned} topic={topic} tasks={tasks} now={now} save={save} open={open} remove={remove} />)}</ul></div>; })}
        <NewTopic clients={clientNames(tasks)} save={save} />
      </section>
    </div>
  );
}
