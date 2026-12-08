export type AIKind = "day" | "actions";
export type AITone = "positive" | "warning" | "neutral";
export type AIInsight = {
  headline: string;
  summary: string;
  insights: { title: string; detail: string; tone: AITone }[];
  actions: { title: string; detail: string; taskId: string | null; minutes: number | null }[];
};
/** signature: what the data looked like when the analysis was made, to tell when it is out of date. */
export type AIEntry = { result: AIInsight; at: number; signature: string; model?: string };

const CACHE_KEY = "pulso.ai.v1";
const CACHE_LIMIT = 16;

const errorMessages: Record<string, string> = {
  ai_unconfigured: "La IA no está activada. Añade OPENAI_API_KEY en el archivo .env del servidor y reinícialo.",
  ai_key_invalid: "OpenAI rechazó la clave. Revisa OPENAI_API_KEY en el servidor.",
  ai_quota: "OpenAI no tiene saldo o cuota disponible para esta clave en este momento.",
  ai_model: "OpenAI no aceptó el modelo configurado. Revisa OPENAI_MODEL en el servidor.",
  ai_rate_limited: "Hiciste muchas consultas seguidas. Espera unos minutos e inténtalo de nuevo.",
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

export async function requestInsight(kind: AIKind, cacheKey: string, data: object, signature: string, signal?: AbortSignal):
  Promise<{ entry: AIEntry } | { error: string }> {
  try {
    const response = await fetch("/api/ai", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind, data }),
      signal,
    });
    const body = await response.json().catch(() => null) as { result?: AIInsight; model?: string; error?: string } | null;
    if (!response.ok || !body?.result) {
      if (response.status === 404) return { error: "El servidor no tiene la ruta /api/ai. Reinicia npm run dev para cargarla." };
      return { error: errorMessages[body?.error ?? ""] ?? "No se pudo contactar con ChatGPT. Inténtalo de nuevo en un momento." };
    }
    const entry = { result: body.result, at: Date.now(), signature, model: body.model };
    storeInsight(cacheKey, entry);
    return { entry };
  } catch (error) {
    if ((error as Error)?.name === "AbortError") return { error: "" };
    return { error: "Sin conexión con el servidor. Revisa tu conexión e inténtalo de nuevo." };
  }
}
