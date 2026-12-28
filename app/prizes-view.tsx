"use client";

import { Gift, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { live, type Prize, type Wellbeing, wellbeingLimits } from "./checkins";
import { REWARD_POINTS } from "./rewards";
import { goalLabel } from "./tasks";
import { bonusRules, type BonusPoints, type pointsBalance } from "./wellbeing";

const ideas: [string, number][] = [["Un café especial", 50], ["Capítulo de una serie sin culpa", 80], ["Salir a comer", 300], ["Tarde libre", 600]];
const points = (value: number) => value.toLocaleString("es-CO") + (Math.abs(value) === 1 ? " punto" : " puntos");

export default function PrizesView({ wellbeing, balance, bonus, now, savePrize, removePrize, redeem, undoRedeem }: {
  wellbeing: Wellbeing | undefined; balance: ReturnType<typeof pointsBalance>; bonus: BonusPoints[]; now: number;
  savePrize: (name: string, cost: number) => void; removePrize: (id: string) => void; redeem: (prize: Prize) => void; undoRedeem: (id: string) => void;
}) {
  const [name, setName] = useState("");
  const [cost, setCost] = useState("100");
  const prizes = live(wellbeing, "prizes").sort((a, b) => a.cost - b.cost);
  const redemptions = live(wellbeing, "redemptions").reverse();
  const names = new Set(prizes.map((prize) => prize.name));
  const available = ideas.filter(([idea]) => !names.has(idea));
  const value = Number(cost);
  const valid = name.trim() !== "" && Number.isInteger(value) && value > 0 && value <= wellbeingLimits.cost;
  return (
    <div className="wellbeing">
      <section className="card prize-balance" aria-labelledby="balance-heading">
        <span className="icon-tile amber"><Gift size={18} /></span>
        <div>
          <h2 id="balance-heading">{points(balance.available)} para gastar</h2>
          <p>{points(balance.fromTasks)} por tareas · {points(balance.fromWellbeing)} por cuidarte · {points(balance.spent)} en premios</p>
        </div>
      </section>

      <section className="card prizes" aria-labelledby="prizes-heading">
        <h2 id="prizes-heading">Tus premios</h2>
        {prizes.length === 0 && <p className="ai-empty">Elige premios que de verdad disfrutes. Puedes empezar con una idea o crear el tuyo.</p>}
        <ul>
          {prizes.map((prize) => {
            const missing = prize.cost - balance.available;
            return (
              <li key={prize.id}>
                <span><strong>{prize.name}</strong><small>{points(prize.cost)}{missing > 0 && " · te faltan " + missing.toLocaleString("es-CO")}</small></span>
                <button className="button primary" disabled={missing > 0} onClick={() => redeem(prize)}>Canjear</button>
                <button className="icon-button" aria-label={"Quitar el premio " + prize.name} onClick={() => removePrize(prize.id)}><Trash2 size={16} /></button>
              </li>
            );
          })}
        </ul>
        {available.length > 0 && (
          <div className="chat-suggestions">{available.map(([idea, price]) => (
            <button key={idea} onClick={() => savePrize(idea, price)}><Plus size={12} aria-hidden="true" /> {idea} · {price}</button>
          ))}</div>
        )}
        <form className="checkin-extra" onSubmit={(event) => {
          event.preventDefault();
          if (!valid) return;
          savePrize(name.trim(), value);
          setName("");
        }}>
          <label>Premio<input type="text" value={name} maxLength={wellbeingLimits.prize} onChange={(event) => setName(event.target.value)} placeholder="Ej.: masaje" /></label>
          <label>Puntos<input type="number" min={1} max={wellbeingLimits.cost} value={cost} onChange={(event) => setCost(event.target.value)} /></label>
          <button className="button secondary" type="submit" disabled={!valid}><Plus size={16} />Añadir premio</button>
        </form>
      </section>

      <section className="card record-list" aria-labelledby="rules-heading">
        <h2 id="rules-heading">Cómo ganas puntos</h2>
        <ul>
          <li><span>Terminar una tarea personal, una revisión o una mejora</span><strong>+{REWARD_POINTS}</strong></li>
          <li><span>Registrar cómo estás (una vez al día)</span><strong>+{bonusRules.checkin}</strong></li>
          <li><span>Dormir 7 h o más</span><strong>+{bonusRules.sleep}</strong></li>
          <li><span>Cerrar un día en equilibrio (índice de 70 o más)</span><strong>+{bonusRules.balanced}</strong></li>
        </ul>
        <p className="ai-footnote">Nunca pierdes puntos por un mal día. Las lecturas de cámara sin confirmar no dan puntos.</p>
      </section>

      {bonus.length > 0 && (
        <section className="card record-list" aria-labelledby="bonus-heading">
          <h2 id="bonus-heading">Puntos recientes por cuidarte</h2>
          <ul>{bonus.slice(0, 8).map((item) => <li key={item.id}><span>{item.label}<small>{goalLabel(item.at, now).split(" · ")[0].replace(/^\d\d:\d\d$/, "Hoy")}</small></span><strong>+{item.points}</strong></li>)}</ul>
        </section>
      )}
      {redemptions.length > 0 && (
        <section className="card record-list" aria-labelledby="redeemed-heading">
          <h2 id="redeemed-heading">Premios canjeados</h2>
          <ul>{redemptions.slice(0, 20).map((item) => (
            <li key={item.id}><span>{item.name}<small>{goalLabel(item.at, now)}</small></span><strong>−{item.cost}</strong>
              <button className="link-button" onClick={() => undoRedeem(item.id)}>Devolver</button></li>
          ))}</ul>
        </section>
      )}
    </div>
  );
}
