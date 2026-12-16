"use client";

import { Bot, Play, Plus, Waypoints } from "lucide-react";
import type { ParallelCandidate, ParallelPlan } from "./agent-parallel";
import { ClientTag } from "./client-ui";
import { clientOf, durationLabel, elapsed, statusOf, type Task } from "./tasks";

const minute = 60_000;

function Candidate({ item, label, systemic, start, open }: {
  item: ParallelCandidate; label?: string; systemic: boolean; start: (id: string) => void; open: (id: string) => void;
}) {
  const client = clientOf(item.task);
  const reasons = item.reasons.slice(0, 3);
  return (
    <li className={"parallel-option" + (systemic ? " systemic" : "")}>
      <div className="parallel-option-body">
        {(label || systemic) && (
          <p className="parallel-option-labels">
            {label && <span className="parallel-label">{label}</span>}
            {systemic && <span className="systemic-badge"><Waypoints size={12} aria-hidden="true" />Aplica pensamiento sistémico</span>}
          </p>
        )}
        <button className="parallel-option-title" onClick={() => open(item.task.id)}>{item.task.title}</button>
        <p className="parallel-option-meta">
          {client && <ClientTag name={client} />}
          {reasons.map((reason) => <span key={reason}>{reason}</span>)}
        </p>
        {systemic && item.systemic.length > 0 && <p className="systemic-why">{item.systemic.join(" ")}</p>}
      </div>
      <button className="button secondary parallel-start" onClick={() => start(item.task.id)}>
        <Play size={14} fill="currentColor" aria-hidden="true" />{statusOf(item.task) === "paused" ? "Reanudar" : "Empezar"}
      </button>
    </li>
  );
}

/** Shown while an agent works: what to do in parallel, and which task works on the system. */
export default function AgentParallelCard({ plan, now, start, open, improveAgent, add }: {
  plan: ParallelPlan; now: number; start: (id: string) => void; open: (id: string) => void;
  improveAgent: (agent: Task) => void; add: () => void;
}) {
  const { agent, agents, remaining, ownRunning, best, systemic, alternatives } = plan;
  const spent = Math.round(elapsed(agent, now) / minute);
  const timing = "Lleva " + durationLabel(spent) + (remaining !== null ? " · quedan unos " + durationLabel(remaining) : "");
  const bestIsSystemic = best !== null && best === systemic;

  return (
    <section className="card agent-parallel" aria-labelledby="agent-parallel-heading">
      <header className="agent-parallel-header">
        <h2 id="agent-parallel-heading"><Bot size={19} aria-hidden="true" />Mientras el agente trabaja</h2>
        <p>
          <button className="link-button" onClick={() => open(agent.id)}>{agent.title}</button>
          {" · "}{timing}{agents.length > 1 && " · " + agents.length + " agentes en curso"}
        </p>
      </header>

      {ownRunning.length > 0 && (
        <p className="agent-parallel-note">Ya avanzas en paralelo: {ownRunning.map((task) => "«" + task.title + "»").join(" y ")}.</p>
      )}

      {best === null ? (
        <div className="agent-parallel-empty">
          <p>No tienes tareas abiertas que encajen ahora. Aprovecha para planear lo siguiente.</p>
          <button className="button secondary" onClick={add}><Plus size={15} aria-hidden="true" />Nueva tarea</button>
        </div>
      ) : (
        <ul className="parallel-options">
          <Candidate item={best} label="Hazla en paralelo" systemic={bestIsSystemic} start={start} open={open} />
          {systemic && !bestIsSystemic && <Candidate item={systemic} systemic start={start} open={open} />}
          {alternatives.map((item) => <Candidate key={item.task.id} item={item} systemic={false} start={start} open={open} />)}
        </ul>
      )}

      {plan.improveAgent && (
        <div className="systemic-suggestion">
          <Waypoints size={16} aria-hidden="true" />
          <p>
            <strong>Pensamiento sistémico:</strong> ninguna tarea abierta mejora el sistema. Mientras el agente trabaja,
            prepara una mejor instrucción para él: así la próxima vez acierta a la primera y revisas menos.
          </p>
          <button className="button secondary" onClick={() => improveAgent(plan.improveAgent!)}><Plus size={15} aria-hidden="true" />Crear tarea</button>
        </div>
      )}
    </section>
  );
}
