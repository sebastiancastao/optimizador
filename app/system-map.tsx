import { ArrowRight, ArrowRightLeft, Repeat2 } from "lucide-react";
import { Fragment } from "react";
import type { SystemModel } from "./ai";
import { qualityKinds, statusLabels, statusOf, type Task } from "./tasks";

const relationLabels = { unblocks: "desbloquea", improves: "mejora", competes: "compite con" };

/** Recorded quality links stay visible even when AI is unavailable. Only display hypotheses with known endpoints. */
export default function SystemMap({ tasks, model, open }: {
  tasks: Map<string, Task>; model?: SystemModel; open: (id: string) => void;
}) {
  const recorded = [...tasks.values()].flatMap((task) => {
    const source = task.quality && tasks.get(task.quality.of);
    return source ? [{ task, source }] : [];
  });
  const relations = model?.relations.filter((item) => tasks.has(item.fromId) && tasks.has(item.toId)) ?? [];
  const loops = model?.loops.filter((loop) => loop.taskIds.every((id) => tasks.has(id))) ?? [];

  function node(task: Task) {
    return (
      <button className="system-node" onClick={() => open(task.id)}>
        {task.title}
        <small>{statusLabels[statusOf(task)]}{task.client && " · " + task.client}</small>
      </button>
    );
  }

  return (
    <>
      {recorded.length > 0 && (
        <details className="system-recorded" open={recorded.length <= 2}>
          <summary>Vínculos registrados en Pulso ({recorded.length})</summary>
          {recorded.map(({ task, source }) => (
            <div className="system-edge" key={task.id}>
              {node(task)}
              <span>{qualityKinds[task.quality!.kind]} de <ArrowRight size={15} aria-hidden="true" /></span>
              {node(source)}
            </div>
          ))}
        </details>
      )}
      {relations.length > 0 && (
        <>
          <h3 className="ai-subtitle">Posibles relaciones según la IA</h3>
          <ul className="system-relations">
            {relations.map(({ fromId, toId, kind, reason }) => (
              <li key={fromId + ":" + toId}>
                <div className="system-edge">
                  {node(tasks.get(fromId)!)}
                  <span>{relationLabels[kind]} {kind === "competes" ? <ArrowRightLeft size={15} aria-hidden="true" /> : <ArrowRight size={15} aria-hidden="true" />}</span>
                  {node(tasks.get(toId)!)}
                </div>
                <p>{reason}</p>
              </li>
            ))}
          </ul>
        </>
      )}
      {loops.length > 0 && (
        <>
          <h3 className="ai-subtitle">Ciclos de retroalimentación por comprobar</h3>
          <div className="system-loops">
            {loops.map((loop, index) => (
              <article key={index}>
                <h4><Repeat2 size={16} aria-hidden="true" />{loop.kind === "reinforcing" ? "Ciclo de refuerzo" : "Ciclo de equilibrio"}</h4>
                <div className="system-chain">
                  {loop.steps.map((step, i) => (
                    <Fragment key={i}><span>{step}</span><ArrowRight size={14} aria-hidden="true" /></Fragment>
                  ))}
                  <span>Vuelve al inicio</span>
                </div>
                <p>{loop.evidence}</p>
                <p><strong>Cómo comprobarlo</strong> · {loop.indicator}</p>
                <div className="system-sources">
                  {loop.taskIds.map((id) => (
                    <button key={id} className="link-button" onClick={() => open(id)}>{tasks.get(id)!.title} <ArrowRight size={12} aria-hidden="true" /></button>
                  ))}
                </div>
              </article>
            ))}
          </div>
        </>
      )}
    </>
  );
}
