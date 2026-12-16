"use client";

import { NotebookPen } from "lucide-react";
import { useState } from "react";
import { CONTEXT_LIMIT } from "./tasks";

/** What the user tells the analysis engine: goals, priorities, constraints. Saved with the workspace settings. */
export default function AnalysisContextCard({ text, save }: { text: string; save: (text: string) => void }) {
  const [draft, setDraft] = useState(text);
  const changed = draft.trim() !== text.trim();
  return (
    <form className="card analysis-context" aria-labelledby="analysis-context-heading" onSubmit={(event) => {
      event.preventDefault();
      if (changed) save(draft.trim());
    }}>
      <h2 id="analysis-context-heading"><NotebookPen size={19} aria-hidden="true" />Contexto para el análisis</h2>
      <p>
        Cuéntale a Pulso lo que no se ve en tus tareas: tus objetivos, qué clientes son prioridad, tus restricciones de horario o lo que quieres mejorar.
        Se usa en los análisis con IA, en las recomendaciones mientras trabaja un agente (los clientes que nombres suben de prioridad) y en Claude.
      </p>
      <label className="sr-only" htmlFor="analysis-context-text">Contexto</label>
      <textarea id="analysis-context-text" value={draft} maxLength={CONTEXT_LIMIT} onChange={(event) => setDraft(event.target.value)}
        placeholder="Ej.: Este mes la prioridad es Vozy. Trabajo mejor en la mañana. Quiero delegar más reportes a agentes y no pasar de 2 reuniones al día." />
      <div className="analysis-context-footer">
        <span>{draft.length} / {CONTEXT_LIMIT} · Se sincroniza con tus dispositivos</span>
        <button className="button primary" type="submit" disabled={!changed}>Guardar contexto</button>
      </div>
    </form>
  );
}
