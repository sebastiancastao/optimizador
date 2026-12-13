"use client";

import { ArrowRight, Clock3, ListChecks, Plus, ShieldCheck, Sparkles } from "lucide-react";
import { type QualityLinks, type QualityOption, qualityOptions } from "./quality";
import { REWARD_POINTS } from "./rewards";
import { durationLabel, qualityKinds, statusLabels, statusOf, type Task } from "./tasks";

/** Lists the tasks that would improve `task`, and the ones already created for it. */
export default function QualityPanel({ task, now, links, create, open }: {
  task: Task; now: number; links: QualityLinks; create: (option: QualityOption) => void; open: (id: string) => void;
}) {
  const linked = links.get(task.id) ?? [];
  const created = new Set(linked.map((item) => item.quality!.kind));
  const options = qualityOptions(task, now);

  return (
    <div className="quality-panel">
      <p className="dialog-description"><strong>{task.title}</strong><br />Cada mejora incluye una lista de comprobación y te da {REWARD_POINTS} puntos al terminarla. Puedes cambiar el premio al editar la tarea.</p>
      {linked.length > 0 && (
        <section className="quality-linked" aria-labelledby="quality-linked-heading">
          <h3 id="quality-linked-heading"><ShieldCheck size={15} />Ya creadas</h3>
          <ul>
            {linked.map((item) => (
              <li key={item.id}>
                <button className="quality-linked-item" onClick={() => open(item.id)}>
                  <span><strong>{item.title}</strong><small>{qualityKinds[item.quality!.kind]}</small></span>
                  <span className={"task-status " + statusOf(item)}><i />{statusLabels[statusOf(item)]}</span>
                  <ArrowRight size={15} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {options.length === 0 ? <p className="no-ideas">Esta tarea ya es de calidad: revisa o mejora otra tarea.</p> : (
        <ul className="quality-options">
          {options.map((option) => (
            <li key={option.kind} className={option.recommended ? "recommended" : undefined}>
              <div className="quality-option-heading">
                <strong>{qualityKinds[option.kind]}</strong>
                {option.recommended && <span className="quality-recommended"><Sparkles size={12} />Recomendada</span>}
                <span className="quality-effort"><Clock3 size={12} />~{durationLabel(option.effort)}</span>
              </div>
              <p>{option.reason}</p>
              <details>
                <summary><ListChecks size={13} />{option.steps.length} pasos</summary>
                <ol>{option.steps.map((step) => <li key={step}>{step}</li>)}</ol>
              </details>
              <button className={"button " + (option.recommended && !created.has(option.kind) ? "primary" : "secondary")} onClick={() => create(option)}>
                <Plus size={15} />{created.has(option.kind) ? "Crear otra" : "Crear tarea"}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
