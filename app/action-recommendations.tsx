"use client";

import { Bot, ChevronDown, Clock3, Plus, Repeat2 } from "lucide-react";
import { useMemo, useState } from "react";
import { ClientTag } from "./client-ui";
import { type ClientFilter, matchesClient } from "./clients";
import { dayWord } from "./day";
import { weekdayOf, weekdays } from "./productivity";
import { recommendedActions, repeatDraft } from "./recommendations";
import { clientOf, dayKey, durationLabel, fromLocalTime, isAgentTask, type Task, type TaskFields } from "./tasks";

export default function ActionRecommendations({ tasks, today, clientFilter, create }: {
  tasks: Task[]; today: string; clientFilter: ClientFilter; create: (draft: TaskFields) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const recommendations = useMemo(() => recommendedActions(tasks, today), [tasks, today]);
  const actions = recommendations.filter(({ source }) => matchesClient(source, clientFilter));
  const suggested = actions.filter((item) => !item.doneToday).slice(0, 3);
  const visible = expanded ? actions : suggested;
  const midnight = fromLocalTime(today);
  const weekday = weekdays[weekdayOf(midnight)].toLocaleLowerCase("es");
  const usualDay = "Sueles hacerla los " + weekday + (weekday.endsWith("s") ? "" : "s");

  return (
    <section className="card recommendations" aria-labelledby="recommendations-heading">
      <div className="recommendations-header">
        <h2 id="recommendations-heading"><Repeat2 size={19} aria-hidden="true" />Acciones recomendadas</h2>
        {actions.length > suggested.length && (
          <button className="link-button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? "Ver menos" : "Ver todas (" + actions.length + ")"}<ChevronDown size={15} aria-hidden="true" />
          </button>
        )}
      </div>
      {visible.length === 0 && <p>{actions.length
        ? "Ya completaste hoy tus acciones habituales. Puedes verlas todas si necesitas repetir alguna."
        : "Las sugerencias aparecen al completar una tarea dos veces, o una si la marcaste como recurrente. Se omiten las que siguen abiertas."}</p>}
      {visible.map((action) => {
        const { source, count, minutes, doneToday, sameWeekday } = action;
        const client = clientOf(source);
        const reason = doneToday ? "Hecha hoy" : sameWeekday ? usualDay
          : "Última vez " + dayWord(dayKey(source.finishedAt!), midnight);
        return (
          <button key={source.id} className="recommendation" onClick={() => create(repeatDraft(action))}>
            <span className="recommendation-body">
              <span className="recommendation-title">
                <strong>{source.title}</strong>
                {client && <ClientTag name={client} />}
                {isAgentTask(source) && <span><Bot size={14} aria-hidden="true" /> Agente de IA</span>}
              </span>
              <small>
                <span>{count === 1 ? "Recurrente" : count + " veces"} · {reason}</span>
                {minutes !== null && <span className="recommendation-time"><Clock3 size={12} aria-hidden="true" />{durationLabel(minutes)} aprox.</span>}
              </small>
            </span>
            <span className="repeat-button"><Plus size={15} aria-hidden="true" />Repetir</span>
          </button>
        );
      })}
    </section>
  );
}
