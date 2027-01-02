import type { MemoryArea } from "./checkins";
import type { KnowledgeArea } from "./plans";

export type AIKind = "day" | "actions" | "system" | "plan" | "learn";
export type AITone = "positive" | "warning" | "neutral";
export type SystemModel = {
  relations: { fromId: string; toId: string; kind: "unblocks" | "improves" | "competes"; reason: string }[];
  loops: { kind: "reinforcing" | "balancing"; steps: string[]; evidence: string; taskIds: string[]; indicator: string }[];
};
/** A new systemic task proposed for a day. start is "HH:MM" (Bogotá) or null. */
export type PlanTask = {
  title: string; client: string | null; category: "focus" | "admin" | "meetings" | "planning" | "personal";
  start: string | null; minutes: number | null; why: string; check: string;
};
/** Something to learn, proposed by the AI. */
export type LearnTopic = {
  title: string; client: string | null; area: KnowledgeArea; what: string; why: string; concepts: string[];
  practice: { title: string; minutes: number; steps: string[] }; minutes: number; check: string;
};
export type AIInsight = {
  headline: string;
  summary: string;
  insights: { title: string; detail: string; tone: AITone }[];
  actions: { title: string; detail: string; taskId: string | null; minutes: number | null }[];
  system?: SystemModel;
  tasks?: PlanTask[];
  topics?: LearnTopic[];
};
/** signature: what the data looked like when the analysis was made, to tell when it is out of date. */
export type AIEntry = { result: AIInsight; at: number; signature: string; model?: string; usage?: AIUsage; backup?: string };
/** Tokens of one answer. cached: the part of the input that OpenAI charged at its lower price. */
export type AIUsage = { input: number; cached: number; output: number };

const CACHE_KEY = "pulso.ai.v1";
const CACHE_LIMIT = 16;
// Reuse an accepted code across panels until this tab reloads. Never persist it.
let tabCode = "";
/** Whether the AI was already unlocked in this tab, so an automatic analysis can run without asking. */
export const hasAccessCode = () => tabCode !== "";

const errorMessages: Record<string, string> = {
  ai_unconfigured: "Falta configurar OPENAI_API_KEY en el servidor.",
  ai_access_unconfigured: "El acceso privado a la IA no está configurado en este servidor.",
  ai_key_invalid: "OpenAI rechazó la clave. Revisa OPENAI_API_KEY en el servidor.",
  ai_credits: "Se agotó el saldo de la API de OpenAI. Añade créditos en la facturación de la API para volver a analizar.",
  ai_project_limit: "El proyecto de OpenAI alcanzó su límite de gasto. Revisa el límite del proyecto.",
  ai_key_limit: "La clave de OpenAI alcanzó su límite de gasto. Revisa el límite de esa clave.",
  ai_org_limit: "Tu organización de OpenAI alcanzó su límite de uso. Revisa los límites de la organización.",
  ai_quota: "La API de OpenAI no tiene cuota disponible. Revisa el saldo y los límites de uso del proyecto.",
  ai_model: "OpenAI no aceptó el modelo configurado. Revisa OPENAI_MODEL en el servidor.",
  ai_request: "OpenAI rechazó el formato de la consulta. Revisa los parámetros del análisis en el servidor.",
  ai_rate_limited: "Se alcanzó el límite temporal de consultas. Espera unos minutos e inténtalo de nuevo.",
  ai_refused: "ChatGPT no quiso responder a esta consulta.",
  sign_in_required: "Inicia sesión para usar el análisis con IA.",
};

/** A short hash of a string, enough to notice that the data changed. */
export function signatureOf(value: string) {
  let hash = 5381;
  for (let index = 0; index < value.length; index++) hash = (hash * 33) ^ value.charCodeAt(index);
  return (hash >>> 0).toString(36);
}

function readCache(): Record<string, AIEntry> {
  try {
    const value = JSON.parse(window.localStorage.getItem(CACHE_KEY) ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

export function cachedInsight(key: string): AIEntry | null {
  const entry = readCache()[key];
  return entry && typeof entry.at === "number" && entry.result?.headline ? entry : null;
}

function storeInsight(key: string, entry: AIEntry) {
  try {
    const entries = Object.entries({ ...readCache(), [key]: entry }).sort(([, a], [, b]) => b.at - a.at).slice(0, CACHE_LIMIT);
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // The analysis still shows; it is just not kept for the next visit.
  }
}

export type ChatActivity = {
  title: string; client: string | null; category: PlanTask["category"]; taskId: string | null;
  state: "done" | "doing" | "planned"; minutes: number | null; ended: string | null;
};
/** What the chat understood from your last message, besides its reply. */
export type ChatReply = {
  reply: string;
  checkin: { mood: number | null; energy: number | null; stress: number | null; body: number | null; sleep: number | null; note: string } | null;
  activities: ChatActivity[];
  memories: { area: MemoryArea; text: string }[];
  suggestions: string[];
};

type AIFailure = { error: string; needsCode?: boolean };

export async function requestInsight(kind: AIKind, cacheKey: string, data: object, signature: string, signal?: AbortSignal, code?: string):
  Promise<{ entry: AIEntry } | AIFailure> {
  const reply = await askAI<AIInsight>(kind, data, signal, code);
  if ("error" in reply) return reply;
  const entry = { result: reply.result, at: Date.now(), signature, model: reply.model, usage: reply.usage, backup: reply.backup };
  storeInsight(cacheKey, entry);
  return { entry };
}

/** Why the small open model answered instead of ChatGPT. */
export const backupReason = (error: string) => error === "ai_unconfigured" ? "ChatGPT no está configurado." : errorMessages[error] ?? "ChatGPT no respondió.";

export const requestChat = (data: object, signal?: AbortSignal, code?: string) => askAI<ChatReply>("chat", data, signal, code);

async function askAI<T>(kind: AIKind | "chat", data: object, signal?: AbortSignal, code = tabCode): Promise<{ result: T; model?: string; usage?: AIUsage; backup?: string } | AIFailure> {
  try {
    if (code && !/^[A-Za-z0-9_@.!#$%&*+-]{1,128}$/.test(code)) return { error: "Código incorrecto. Revisa el código privado de Pulso.", needsCode: true };
    const response = await fetch("/api/ai", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(code && { Authorization: "Bearer " + code }) },
      redirect: "error",
      body: JSON.stringify({ kind, data }),
      signal,
    });
    const body = await response.json().catch(() => null) as { result?: T; model?: string; usage?: AIUsage; backup?: string; error?: string } | null;
    if (!response.ok || !body?.result) {
      if (body?.error === "ai_code_required") {
        tabCode = "";
        return { error: code ? "Código incorrecto. Inténtalo de nuevo." : "", needsCode: true };
      }
      // The server checks the code before anything else, so a later failure (no credits, a bad answer) means it was right.
      if (body?.error && body.error !== "ai_access_unconfigured") tabCode = code;
      if (response.status === 404) return { error: "Esta versión de Pulso no tiene disponible el servicio de IA. Revisa el despliegue del servidor." };
      return { error: errorMessages[body?.error ?? ""] ?? "No se pudo contactar con ChatGPT. Inténtalo de nuevo en un momento." };
    }
    tabCode = code;
    return { result: body.result, model: body.model, usage: body.usage, backup: body.backup };
  } catch (error) {
    if ((error as Error)?.name === "AbortError") return { error: "" };
    return { error: "Sin conexión con el servidor. Revisa tu conexión e inténtalo de nuevo." };
  }
}
