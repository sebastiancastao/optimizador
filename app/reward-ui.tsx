import { ChevronDown, Trophy } from "lucide-react";
import type { Period } from "./productivity";
import { REWARD_POINTS, rewardReason, rewardsIn } from "./rewards";
import { goalLabel, type RewardMode, type Task } from "./tasks";

export function RewardField({ task, mode, change }: {
  task: Pick<Task, "quality" | "title" | "category">; mode: RewardMode; change: (mode: RewardMode) => void;
}) {
  const automatic = rewardReason(task);
  const reason = rewardReason({ ...task, reward: mode });
  return (
    <div className="reward-field">
      <label>Premio al terminar
        <span className="select-wrap">
          <select value={mode} onChange={(event) => change(event.target.value as RewardMode)} aria-describedby="reward-hint">
            <option value="auto">Automático</option>
            <option value="always">Premiar</option>
            <option value="never">Sin premio</option>
          </select>
          <ChevronDown size={14} aria-hidden="true" />
        </span>
      </label>
      <p id="reward-hint" aria-live="polite">
        <strong><Trophy size={14} aria-hidden="true" />{reason ? "+" + REWARD_POINTS : "0"} puntos</strong>
        {mode === "auto" ? automatic ?? "Elige «Premiar» para incluirla." : reason ?? "Excluida por ti"}
      </p>
    </div>
  );
}

export function RewardBadge({ task }: { task: Task }) {
  const reason = rewardReason(task);
  if (!reason) return null;
  const earned = task.finishedAt !== null;
  return (
    <span className={"reward-badge" + (earned ? " earned" : "")} title={reason}>
      <Trophy size={11} aria-hidden="true" />
      {earned ? "+" : ""}{REWARD_POINTS} pts
      <span className="sr-only">{earned ? " ganados" : " al terminar"} · {reason}</span>
    </span>
  );
}

export function Rewards({ tasks, period, label, now, open }: {
  tasks: Task[]; period: Period; label: string; now: number; open: (id: string) => void;
}) {
  const { earned, points } = rewardsIn(tasks, period);
  return (
    <details className="card rewards">
      <summary>
        <span className="icon-tile amber"><Trophy size={17} aria-hidden="true" /></span>
        <span className="rewards-title">{label}<small>{earned.length === 1 ? "1 tarea premiada" : earned.length + " tareas premiadas"}</small></span>
        <strong>{points} puntos</strong>
        <ChevronDown size={16} aria-hidden="true" />
      </summary>
      <p>Ganas {REWARD_POINTS} puntos por cada tarea terminada de categoría Personal y por cada revisión o mejora vinculada o reconocida por su título. Puedes cambiar el premio al editar la tarea. Si la reabres, sus puntos se descuentan hasta que la termines de nuevo.</p>
      {earned.length > 0 && (
        <ul>
          {earned.map(({ task, reason, at }) => (
            <li key={task.id}>
              <button onClick={() => open(task.id)}>
                <span>{task.title}<small>{reason} · {goalLabel(at, now)}</small></span>
                <span>+{REWARD_POINTS} pts</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
