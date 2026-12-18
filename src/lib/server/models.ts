// Multi-Model Intelligence (Module J):
// Verified live catalogs & endpoints for Groq, Google Gemini, OpenRouter (incl. :free),
// Nebius Token Factory, OpenAI, Anthropic, Local OpenAI-compatible (Ollama), and Mock Mode.
// Includes complexity-aware routing, per-model & per-provider cooldown failover, and cost tracking.
import { randomUUID } from "node:crypto";
import type { Bot, ModelOption, ModelProvider, TaskComplexity, UsageRecord, UsageSummary } from "@/lib/shared/types";
import { activeProviders, keys } from "./config";
import { listUsageRecords, saveUsageRecord } from "./db";

export const DEFAULT_MODEL = "MiniMaxAI/MiniMax-M3";

type Row = [
  id: string,
  providerId: ModelProvider,
  context: number,
  tools: boolean,
  reasoning: boolean,
  vision: boolean,
  inPerM: number,
  outPerM: number,
  tier: TaskComplexity,
  isLocal?: boolean,
];

const STATIC: Row[] = [
  // Groq (official docs: https://console.groq.com/docs/models • https://api.groq.com/openai/v1)
  ["groq/openai/gpt-oss-20b", "groq", 131072, true, true, false, 0.075, 0.3, "fast"],
  ["groq/qwen/qwen3.8-27b", "groq", 131072, true, true, false, 0.2, 0.6, "balanced"],
  ["groq/openai/gpt-oss-120b", "groq", 131072, true, true, false, 0.15, 0.75, "strong"],
  // Google Gemini (official docs: https://ai.google.dev/gemini-api/docs/models • https://generativelanguage.googleapis.com)
  ["google/gemini-3.5-flash-lite", "google", 1048576, true, true, true, 0.1, 0.4, "fast"],
  ["google/gemini-3.8-flash", "google", 1048576, true, true, true, 0.15, 0.6, "balanced"],
  ["google/gemini-3.5-flash", "google", 1048576, true, true, true, 0.15, 0.6, "balanced"],
  ["google/gemini-4-hydrogen", "google", 1048576, true, true, true, 1.25, 10.0, "strong"],
  ["google/gemini-flash-latest", "google", 1048576, true, true, true, 0.15, 0.6, "fast"],
  // OpenRouter Free Tier (official docs: https://openrouter.ai/docs • https://openrouter.ai/api/v1)
  ["openrouter/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free", "openrouter", 256000, true, true, false, 0, 0, "fast"],
  ["openrouter/openrouter/free", "openrouter", 200000, true, true, false, 0, 0, "fast"],
  ["openrouter/nvidia/nemotron-3.5-lightning:free", "openrouter", 1000000, true, true, false, 0, 0, "fast"],
  ["openrouter/z-ai/glm-5.3:free", "openrouter", 1048576, true, true, false, 0, 0, "balanced"],
  ["openrouter/nvidia/nemotron-3-ultra-550b-a55b:free", "openrouter", 1000000, true, true, false, 0, 0, "strong"],
  ["openrouter/nvidia/nemotron-3.5-super-vl:free", "openrouter", 1000000, true, true, true, 0, 0, "strong"],
  ["openrouter/recursive/flint-v1.1:free", "openrouter", 262144, true, true, false, 0, 0, "balanced"],
  ["openrouter/google/gemma-4-26b-a4b-it:free", "openrouter", 262144, true, true, true, 0, 0, "fast"],
  ["openrouter/google/gemma-4-31b-it:free", "openrouter", 262144, true, true, true, 0, 0, "balanced"],
  ["openrouter/liquid/lfm-3-1.7b:free", "openrouter", 262144, true, true, false, 0, 0, "fast"],
  ["openrouter/anthropic/claude-sonnet-4.5", "openrouter", 200000, true, true, true, 3.0, 15.0, "strong"],
  // Nebius Token Factory
  ["MiniMaxAI/MiniMax-M3", "nebius", 1048576, true, true, false, 0.3, 1.2, "balanced"],
  ["deepseek-ai/DeepSeek-V4-Flash-0731", "nebius", 1024000, true, true, false, 0.14, 0.28, "fast"],
  ["deepseek-ai/DeepSeek-V4.1-Flash", "nebius", 1048000, true, true, true, 0.3, 1.2, "balanced"],
  ["deepseek-ai/DeepSeek-V4-Pro", "nebius", 1048576, true, true, false, 1.75, 3.5, "strong"],
  ["Qwen/Qwen3.5-397B-A17B", "nebius", 262144, true, true, false, 0.6, 3.6, "strong"],
  ["moonshotai/Kimi-K2.7-Code", "nebius", 262144, true, true, false, 0.95, 4, "code"],
  ["nvidia/Nemotron-3_5-Lightning", "nebius", 1048576, true, true, false, 0.06, 0.24, "fast"],
  // OpenAI
  ["openai/gpt-4.1-mini", "openai", 1047576, true, false, true, 0.4, 1.6, "fast"],
  ["openai/gpt-4.1", "openai", 1047576, true, false, true, 2.0, 8.0, "strong"],
  ["openai/gpt-4o", "openai", 128000, true, false, true, 2.5, 10.0, "balanced"],
  ["openai/o4-mini", "openai", 200000, true, true, true, 1.1, 4.4, "code"],
  // Anthropic
  ["anthropic/claude-haiku-4-5", "anthropic", 200000, true, true, true, 0.8, 4.0, "fast"],
  ["anthropic/claude-sonnet-4-5", "anthropic", 200000, true, true, true, 3.0, 15.0, "balanced"],
  ["anthropic/claude-opus-4-6", "anthropic", 200000, true, true, true, 15.0, 75.0, "strong"],
  // Local / Ollama / vLLM / LM Studio
  [`local/${process.env.LOCAL_LLM_MODEL || "llama3.2"}`, "local", 32768, true, false, false, 0, 0, "balanced", true],
  // Built-in intelligent Mock Model
  ["mock/opencrewbot-2.0-sim", "mock", 128000, true, true, false, 0, 0, "balanced", true],
];

/** Map deprecated or retired model IDs to their working replacements. */
export const RETIRED_MODEL_REPLACEMENTS: Record<string, string> = {
  "groq/llama-3.3-70b-versatile": "groq/openai/gpt-oss-120b",
  "groq/llama-3.1-8b-instant": "groq/openai/gpt-oss-20b",
  "google/gemini-2.5-pro": "google/gemini-3.5-flash-lite",
  "google/gemini-2.5-flash": "google/gemini-3.5-flash-lite",
  "google/gemini-4-argon": "google/gemini-3.5-flash-lite",
  "openrouter/nvidia/nemotron-3-super-120b-a12b:free": "openrouter/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
};

export function normalizeModelId(modelId: string): string {
  return RETIRED_MODEL_REPLACEMENTS[modelId] ?? modelId;
}

function label(id: string): string {
  const name = id.split("/").pop() ?? id;
  return name.replace(/[-_]/g, " ").replace(/\s+/g, " ").trim();
}

function providerConfigured(provider: ModelProvider): boolean {
  if (process.env.OPENCREWBOT_MOCK === "1") return provider === "mock";
  switch (provider) {
    case "nebius":
      return keys.nebius();
    case "openai":
      return keys.openai();
    case "anthropic":
      return keys.anthropic();
    case "google":
      return keys.google();
    case "openrouter":
      return keys.openrouter();
    case "groq":
      return keys.groq();
    case "local":
      return keys.local();
    case "mock":
      return true;
  }
}

export function isProviderConfigured(provider: ModelProvider): boolean {
  return providerConfigured(provider);
}

/** Always trust explicit modelId prefixes & known catalog entries first so switching models in UI never inherits a stale provider. */
export function inferProviderFromModel(modelId: string, explicit?: ModelProvider): ModelProvider {
  const normalized = normalizeModelId(modelId);
  if (normalized.startsWith("mock/")) return "mock";
  if (normalized.startsWith("local/")) return "local";
  if (normalized.startsWith("groq/")) return "groq";
  if (normalized.startsWith("openrouter/")) return "openrouter";
  if (normalized.startsWith("openai/")) return "openai";
  if (normalized.startsWith("anthropic/")) return "anthropic";
  if (normalized.startsWith("google/")) {
    return normalized.includes("gemini") || normalized.includes("gemma-4") ? "google" : "nebius";
  }
  const catalogProvider = STATIC_PROVIDER_MAP.get(normalized);
  if (catalogProvider) return catalogProvider;
  if (normalized.includes(":free")) return "openrouter";
  if (/^(MiniMaxAI|deepseek-ai|Qwen|moonshotai|nvidia|NousResearch|zai-org|meta-llama)\//i.test(normalized)) {
    return "nebius";
  }
  return explicit && explicit !== "mock" ? explicit : "nebius";
}

export function staticModelTier(modelId: string): TaskComplexity {
  const normalized = normalizeModelId(modelId);
  const found = staticOptions.find((o) => o.id === normalized);
  if (found?.tier) return found.tier;
  if (/code|k2/i.test(normalized)) return "code";
  if (/397b|pro|120b|ultra|super|hydrogen|carbon|opus|550b/i.test(normalized)) return "strong";
  if (/lite|20b|8b|mini|haiku|flash-0731|nano|lightning|1\.7b/i.test(normalized)) return "fast";
  return "balanced";
}

function fromRow([id, providerId, context, tools, reasoning, vision, inPerM, outPerM, tier, isLocal]: Row, live = false): ModelOption {
  return {
    id,
    label: label(id),
    provider: providerId,
    providerId,
    context,
    tools,
    reasoning,
    vision,
    inputPerM: inPerM,
    outputPerM: outPerM,
    live: live || (providerId !== "mock" && providerConfigured(providerId)),
    isLocal,
    tier,
  };
}

const staticOptions = STATIC.map((r) => fromRow(r));
const STATIC_PROVIDER_MAP = new Map<string, ModelProvider>(staticOptions.map((o) => [o.id, o.providerId ?? "nebius"]));

interface LiveModel {
  id: string;
  name?: string;
  context_length?: number;
  architecture?: { modality?: string };
  pricing?: { prompt?: string; completion?: string };
  supported_features?: string[] | null;
  supported_parameters?: string[] | null;
  status?: string | null;
}

const g = globalThis as unknown as { __opencrewbotModels?: { at: number; options: ModelOption[] } };
const LIVE_TTL_MS = 10 * 60 * 1000;

async function fetchLiveNebius(): Promise<ModelOption[]> {
  const key = process.env.NEBIUS_API_KEY;
  if (!key) return [];
  try {
    const res = await fetch("https://api.tokenfactory.nebius.com/v1/models?verbose=true", {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: LiveModel[] };
    const known = new Map(staticOptions.map((o) => [o.id, o]));
    const options: ModelOption[] = [];
    for (const m of json.data ?? []) {
      const modality = m.architecture?.modality ?? "text->text";
      if (!modality.endsWith("->text")) continue;
      if (m.status && m.status !== "active") continue;
      const base = known.get(m.id);
      const features = m.supported_features ? new Set(m.supported_features.map((f) => f.toLowerCase())) : null;
      const name = m.name ? label(m.name.split("/").pop() ?? m.name) : undefined;
      const perM = (v?: string) => (v === undefined ? null : Math.round(Number(v) * 1e6 * 10_000) / 10_000);
      options.push({
        id: m.id,
        label: name ?? base?.label ?? label(m.id),
        provider: "nebius",
        providerId: "nebius",
        context: m.context_length ?? base?.context ?? 0,
        tools: features ? features.has("tools") : (base?.tools ?? false),
        reasoning: features ? features.has("reasoning") : (base?.reasoning ?? false),
        vision: base?.vision ?? modality.includes("image"),
        inputPerM: perM(m.pricing?.prompt) ?? base?.inputPerM ?? null,
        outputPerM: perM(m.pricing?.completion) ?? base?.outputPerM ?? null,
        live: true,
        tier: base?.tier ?? "balanced",
      });
    }
    return options;
  } catch {
    return [];
  }
}

async function fetchLiveGroq(): Promise<ModelOption[]> {
  const key = process.env.GROQ_API_KEY;
  if (!key) return [];
  try {
    const res = await fetch("https://api.groq.com/openai/v1/models", {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: Array<{ id: string; context_window?: number; active?: boolean }> };
    const known = new Map(staticOptions.map((o) => [o.id, o]));
    const options: ModelOption[] = [];
    for (const m of json.data ?? []) {
      if (m.active === false) continue;
      if (/whisper|orpheus|guard|allam/i.test(m.id)) continue;
      const fullId = `groq/${m.id}`;
      const base = known.get(fullId);
      options.push({
        id: fullId,
        label: base?.label ?? `${label(m.id)} (Groq)`,
        provider: "groq",
        providerId: "groq",
        context: m.context_window ?? base?.context ?? 131072,
        tools: true,
        reasoning: /qwen|gpt-oss/i.test(m.id),
        vision: false,
        inputPerM: base?.inputPerM ?? 0.15,
        outputPerM: base?.outputPerM ?? 0.6,
        live: true,
        tier: base?.tier ?? (/20b|8b|instant/i.test(m.id) ? "fast" : /120b/i.test(m.id) ? "strong" : "balanced"),
      });
    }
    return options;
  } catch {
    return [];
  }
}

async function fetchLiveGoogle(): Promise<ModelOption[]> {
  const key = process.env.GOOGLE_GENERATIVE_AI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!key) return [];
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`, {
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as {
      models?: Array<{ name: string; displayName?: string; inputTokenLimit?: number; supportedGenerationMethods?: string[] }>;
    };
    const known = new Map(staticOptions.map((o) => [o.id, o]));
    const options: ModelOption[] = [];
    for (const m of json.models ?? []) {
      if (!(m.supportedGenerationMethods ?? []).includes("generateContent")) continue;
      const rawId = m.name.replace(/^models\//, "");
      if (!rawId.startsWith("gemini-")) continue;
      // Skip retired 2.5 series, gemini-4-argon, and specialized tts/image/transcribe/robotics models
      if (/gemini-2\.|gemini-4-argon|tts|image|transcribe|robotics|computer-use|nano-banana|lyria/i.test(rawId)) continue;
      const fullId = `google/${rawId}`;
      const base = known.get(fullId);
      options.push({
        id: fullId,
        label: base?.label ?? (m.displayName || label(rawId)),
        provider: "google",
        providerId: "google",
        context: m.inputTokenLimit ?? base?.context ?? 1048576,
        tools: true,
        reasoning: true,
        vision: true,
        inputPerM: base?.inputPerM ?? 0.15,
        outputPerM: base?.outputPerM ?? 0.6,
        live: true,
        tier: base?.tier ?? (/lite|flash/i.test(rawId) ? "fast" : /pro|hydrogen|carbon/i.test(rawId) ? "strong" : "balanced"),
      });
    }
    return options;
  } catch {
    return [];
  }
}

async function fetchLiveOpenRouter(): Promise<ModelOption[]> {
  if (!keys.openrouter()) return [];
  try {
    const res = await fetch("https://openrouter.ai/api/v1/models", {
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: LiveModel[] };
    const known = new Map(staticOptions.map((o) => [o.id, o]));
    const options: ModelOption[] = [];
    for (const m of json.data ?? []) {
      const isFree =
        m.id.endsWith(":free") ||
        m.id === "openrouter/free" ||
        (m.pricing?.prompt !== undefined && Number(m.pricing.prompt) === 0 && Number(m.pricing.completion ?? 0) === 0);
      if (!isFree) continue;
      if (m.id.startsWith("~") || m.id.includes("lyria") || m.id.includes("scaledown/toolcall")) continue;
      const params = new Set(m.supported_parameters ?? []);
      if (!params.has("tools")) continue;
      const fullId = `openrouter/${m.id}`;
      const base = known.get(fullId);
      const isFast = /lightning|nano|mini|1\.7b|26b|free$/i.test(m.id);
      const isStrong = /ultra|550b|super|glm-5/i.test(m.id);
      options.push({
        id: fullId,
        label: base?.label ?? `${m.name || label(m.id)} (Free)`,
        provider: "openrouter",
        providerId: "openrouter",
        context: m.context_length ?? base?.context ?? 128000,
        tools: true,
        reasoning: params.has("reasoning"),
        vision: (m.architecture?.modality ?? "").includes("image"),
        inputPerM: 0,
        outputPerM: 0,
        live: true,
        tier: base?.tier ?? (isStrong ? "strong" : isFast ? "fast" : "balanced"),
      });
    }
    return options;
  } catch {
    return [];
  }
}

async function fetchLiveLocal(): Promise<ModelOption[]> {
  const baseUrl = process.env.LOCAL_LLM_URL?.replace(/\/$/, "");
  if (!baseUrl) return [];
  try {
    const res = await fetch(`${baseUrl}/models`, {
      headers: process.env.LOCAL_LLM_API_KEY ? { Authorization: `Bearer ${process.env.LOCAL_LLM_API_KEY}` } : undefined,
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: Array<{ id: string }> };
    return (json.data ?? []).map((m) => ({
      id: `local/${m.id}`,
      label: `${m.id} (Local)`,
      provider: "local",
      providerId: "local" as const,
      context: 32768,
      tools: true,
      reasoning: m.id.includes("qwen3") || m.id.includes("r1"),
      vision: false,
      inputPerM: 0,
      outputPerM: 0,
      live: true,
      isLocal: true,
      tier: "balanced" as const,
    }));
  } catch {
    return [];
  }
}

export async function listModels(fresh = false): Promise<ModelOption[]> {
  const cached = g.__opencrewbotModels;
  if (!fresh && cached && Date.now() - cached.at < LIVE_TTL_MS) return cached.options;
  const [liveNebius, liveGroq, liveGoogle, liveOpenRouter, liveLocal] = await Promise.all([
    fetchLiveNebius(),
    fetchLiveGroq(),
    fetchLiveGoogle(),
    fetchLiveOpenRouter(),
    fetchLiveLocal(),
  ]);
  const byId = new Map<string, ModelOption>();
  for (const s of staticOptions) {
    // Only show static options for configured providers or mock/general reference; live fetch overrides with real active models
    byId.set(s.id, { ...s, live: s.providerId === "mock" ? false : providerConfigured(s.providerId ?? "nebius") });
  }
  // Remove static groq/google models if live fetch succeeded so retired models don't linger
  if (liveGroq.length) {
    for (const [id, opt] of byId) if (opt.providerId === "groq") byId.delete(id);
    for (const gq of liveGroq) byId.set(gq.id, gq);
  }
  if (liveGoogle.length) {
    for (const [id, opt] of byId) if (opt.providerId === "google") byId.delete(id);
    for (const gg of liveGoogle) byId.set(gg.id, gg);
  }
  if (liveOpenRouter.length) {
    for (const [id, opt] of byId) if (opt.providerId === "openrouter" && (opt.inputPerM ?? 0) === 0) byId.delete(id);
    for (const o of liveOpenRouter) byId.set(o.id, o);
  }
  for (const n of liveNebius) byId.set(n.id, n);
  for (const l of liveLocal) byId.set(l.id, l);
  const options = [...byId.values()].sort(
    (a, b) => Number(b.live) - Number(a.live) || Number(b.tools) - Number(a.tools) || a.id.localeCompare(b.id),
  );
  g.__opencrewbotModels = { at: Date.now(), options };
  return options;
}

export async function findModel(id: string): Promise<ModelOption | undefined> {
  const norm = normalizeModelId(id);
  return (await listModels()).find((m) => m.id === norm) ?? staticOptions.find((m) => m.id === norm);
}

export function costUsd(model: ModelOption | undefined, input: number, output: number): number | null {
  if (!model || model.inputPerM === null || model.outputPerM === null) return null;
  return (input * model.inputPerM + output * model.outputPerM) / 1e6;
}

/** Task-based model routing: pick an appropriate configured live model for task complexity. */
export async function selectModelForComplexity(complexity: TaskComplexity, preferredProvider?: ModelProvider): Promise<ModelOption> {
  const catalog = await listModels();
  const active = new Set(activeProviders());
  const candidates = catalog.filter(
    (m) => m.providerId && active.has(m.providerId) && m.live && m.tools && !(m.providerId === "openrouter" && (m.inputPerM ?? 0) > 0),
  );
  const pool = preferredProvider && active.has(preferredProvider) ? candidates.filter((m) => m.providerId === preferredProvider) : candidates;
  const effectivePool = (pool.length ? pool : candidates).slice().sort((a, b) => {
    const localDiff = Number(Boolean(a.isLocal)) - Number(Boolean(b.isLocal));
    if (localDiff !== 0) return localDiff;
    return providerSpeedRank(a.providerId ?? "nebius") - providerSpeedRank(b.providerId ?? "nebius");
  });
  return (
    effectivePool.find((m) => m.tier === complexity) ??
    effectivePool.find((m) => m.tier === "balanced") ??
    effectivePool[0] ??
    staticOptions[staticOptions.length - 1]
  );
}

export interface ResolvedModelRoute {
  provider: ModelProvider;
  modelId: string;
  isMock: boolean;
  fallbackUsed: boolean;
  mastraSpec: string | { id: `${string}/${string}`; url: string; apiKey?: string };
}

interface Cooldown {
  until: number;
  reason: string;
}

const gCooldowns = globalThis as unknown as {
  __opencrewbotProviderCooldowns?: Map<ModelProvider, Cooldown>;
  __opencrewbotModelCooldowns?: Map<string, Cooldown>;
};
const providerCooldowns = (gCooldowns.__opencrewbotProviderCooldowns ??= new Map());
const modelCooldowns = (gCooldowns.__opencrewbotModelCooldowns ??= new Map());

export function isFailoverError(message: string): boolean {
  return /\b(400|401|402|403|404|429|500|502|503|504)\b|rate[\s-]*limit|temporarily|high demand|too many requests|quota|credit|insufficient|billing|balance|exceeded|overloaded|timeout|econnrefused|fetch failed|unavailable|no longer available|not found|does not exist|no endpoints|try again later/i.test(
    message,
  );
}

/** Cool down a specific failing model or whole provider when account/endpoint fails. */
export function markModelFailed(modelId: string, provider: ModelProvider, reason: string): void {
  if (provider === "mock") return;
  const isAccountOrConnection = /\b(401|402|403)\b|credit|insufficient|billing|balance|invalid api key|econnrefused/i.test(reason);
  if (isAccountOrConnection) {
    markProviderFailed(provider, reason);
    return;
  }
  const isRetiredOrMissing = /no longer available|not found|does not exist|\b404\b/i.test(reason);
  const ttlMs = isRetiredOrMissing ? 30 * 60_000 : /\b(429|503)\b|rate[\s-]*limit|high demand|too many requests/i.test(reason) ? 2 * 60_000 : 60_000;
  modelCooldowns.set(modelId, { until: Date.now() + ttlMs, reason: reason.slice(0, 200) });
}

export function markProviderFailed(provider: ModelProvider, reason: string): void {
  if (provider === "mock") return;
  const isBillingOrAuth = /\b(401|402|403)\b|credit|insufficient|billing|balance|quota|invalid api key/i.test(reason);
  const isRateLimit = /\b429\b|rate[\s-]*limit|too many requests/i.test(reason);
  const ttlMs = isBillingOrAuth ? 10 * 60_000 : isRateLimit ? 2 * 60_000 : 60_000;
  providerCooldowns.set(provider, { until: Date.now() + ttlMs, reason: reason.slice(0, 200) });
}

export function getProviderCooldowns(): Record<string, { until: string; reason: string }> {
  const now = Date.now();
  const out: Record<string, { until: string; reason: string }> = {};
  for (const [provider, cd] of providerCooldowns.entries()) {
    if (cd.until > now) out[provider] = { until: new Date(cd.until).toISOString(), reason: cd.reason };
    else providerCooldowns.delete(provider);
  }
  for (const [modelId, cd] of modelCooldowns.entries()) {
    if (cd.until > now) out[`model:${modelId}`] = { until: new Date(cd.until).toISOString(), reason: cd.reason };
    else modelCooldowns.delete(modelId);
  }
  return out;
}

function isCoolingDown(modelId: string, provider: ModelProvider): boolean {
  const now = Date.now();
  const pCd = providerCooldowns.get(provider);
  if (pCd) {
    if (pCd.until > now) return true;
    providerCooldowns.delete(provider);
  }
  const mCd = modelCooldowns.get(modelId);
  if (mCd) {
    if (mCd.until > now) return true;
    modelCooldowns.delete(modelId);
  }
  return false;
}

function buildRouteForCandidate(c: { modelId: string; provider: ModelProvider; fallback: boolean }): ResolvedModelRoute {
  const normalizedId = normalizeModelId(c.modelId);
  if (c.provider === "local") {
    const localName =
      normalizedId.startsWith("local/")
        ? normalizedId.slice("local/".length) || process.env.LOCAL_LLM_MODEL || "llama3.2"
        : process.env.LOCAL_LLM_MODEL || "llama3.2";
    return {
      provider: "local",
      modelId: `local/${localName}`,
      isMock: false,
      fallbackUsed: c.fallback,
      mastraSpec: {
        id: `openai/${localName}`,
        url: process.env.LOCAL_LLM_URL || "http://127.0.0.1:11434/v1",
        apiKey: process.env.LOCAL_LLM_API_KEY || "ollama",
      },
    };
  }

  const mastraId = normalizedId.startsWith(`${c.provider}/`) ? normalizedId : `${c.provider}/${normalizedId}`;
  return {
    provider: c.provider,
    modelId: normalizedId,
    isMock: false,
    fallbackUsed: c.fallback,
    mastraSpec: mastraId,
  };
}

function providerSpeedRank(p: ModelProvider): number {
  switch (p) {
    case "groq":
      return 0; // LPU: 130-800ms
    case "google":
      return 1; // gemini-3.5-flash-lite: ~1.5s
    case "openrouter":
      return 2; // :free pool: ~1.5-3.5s
    case "openai":
    case "anthropic":
    case "nebius":
      return 3;
    case "local":
      return 9; // local CPU/GPU fallback
    case "mock":
      return 10;
  }
}

function tierPriority(tier: TaskComplexity, target: TaskComplexity = "balanced"): number {
  if (target === "fast") return tier === "fast" ? 0 : tier === "balanced" ? 1 : tier === "code" ? 2 : 3;
  if (target === "strong" || target === "code") return tier === target ? 0 : tier === "strong" ? 1 : tier === "balanced" ? 2 : 3;
  return tier === "balanced" ? 0 : tier === "fast" ? 1 : tier === "strong" ? 2 : 3;
}

/** Return an ordered list of configured live model routes tuned for latency & accuracy, skipping cooled-down models/providers first. */
export function resolveModelCandidates(
  bot: Pick<Bot, "model" | "provider" | "fallbackModel">,
  complexity: TaskComplexity = "balanced",
): ResolvedModelRoute[] {
  const raw: Array<{ modelId: string; provider: ModelProvider; fallback: boolean }> = [];
  const primaryModel = normalizeModelId(bot.model);
  const primaryProvider = inferProviderFromModel(primaryModel, bot.provider);
  raw.push({ modelId: primaryModel, provider: primaryProvider, fallback: false });

  if (bot.fallbackModel) {
    const fbModel = normalizeModelId(bot.fallbackModel);
    raw.push({ modelId: fbModel, provider: inferProviderFromModel(fbModel), fallback: true });
  }

  // Fallback across all active configured providers ordered by speed + task tier (local Ollama last)
  const sortedRows = staticOptions
    .filter((r) => r.providerId !== "mock" && r.tools)
    .filter((r) => !(r.providerId === "openrouter" && (r.inputPerM ?? 0) > 0))
    .slice()
    .sort((a, b) => {
      const localDiff = Number(Boolean(a.isLocal)) - Number(Boolean(b.isLocal));
      if (localDiff !== 0) return localDiff;
      const speedDiff = providerSpeedRank(a.providerId ?? "nebius") - providerSpeedRank(b.providerId ?? "nebius");
      if (speedDiff !== 0) return speedDiff;
      return tierPriority(a.tier ?? "balanced", complexity) - tierPriority(b.tier ?? "balanced", complexity);
    });

  for (const row of sortedRows) {
    const p = row.providerId ?? "nebius";
    if (providerConfigured(p)) {
      raw.push({ modelId: row.id, provider: p, fallback: true });
    }
  }

  const configured = raw.filter((c) => c.provider !== "mock" && providerConfigured(c.provider));
  const seen = new Set<string>();
  const healthy: ResolvedModelRoute[] = [];
  const cooledDown: ResolvedModelRoute[] = [];

  for (const c of configured) {
    const route = buildRouteForCandidate(c);
    const key = `${route.provider}:${route.modelId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (isCoolingDown(route.modelId, route.provider)) cooledDown.push(route);
    else healthy.push(route);
  }

  const liveRoutes = [...healthy, ...cooledDown];
  if (liveRoutes.length) return liveRoutes;

  return [
    {
      provider: "mock",
      modelId: "mock/opencrewbot-2.0-sim",
      isMock: true,
      fallbackUsed: bot.provider !== "mock" && !bot.model.startsWith("mock/"),
      mastraSpec: "mock/opencrewbot-2.0-sim",
    },
  ];
}

export function resolveModelRoute(bot: Pick<Bot, "model" | "provider" | "fallbackModel">, complexity: TaskComplexity = "balanced"): ResolvedModelRoute {
  return resolveModelCandidates(bot, complexity)[0];
}

export function tunedProviderOptions(complexity: TaskComplexity = "balanced") {
  const effort = complexity === "strong" || complexity === "code" ? "medium" : "low";
  return {
    openai: { reasoningEffort: effort },
    google: { thinkingConfig: { thinkingBudget: complexity === "strong" ? 1024 : 256 } },
    deepseek: { reasoningEffort: effort },
    openrouter: { reasoning: { effort } },
  };
}

export async function recordUsage(input: {
  botId: string;
  botName: string;
  model: string;
  provider: string;
  inputTokens: number;
  outputTokens: number;
  planId?: string;
  taskId?: string;
}): Promise<UsageRecord> {
  const modelOpt = await findModel(input.model);
  const cost = costUsd(modelOpt, input.inputTokens, input.outputTokens) ?? 0;
  const record: UsageRecord = {
    id: randomUUID(),
    createdAt: new Date().toISOString(),
    botId: input.botId,
    botName: input.botName,
    model: input.model,
    provider: input.provider,
    inputTokens: input.inputTokens,
    outputTokens: input.outputTokens,
    costUsd: Number(cost.toFixed(6)),
    planId: input.planId,
    taskId: input.taskId,
  };
  await saveUsageRecord(record);
  return record;
}

export async function getUsageSummary(): Promise<UsageSummary> {
  const records = await listUsageRecords(300);
  const byProvider: UsageSummary["byProvider"] = {};
  const byBot: UsageSummary["byBot"] = {};
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalCostUsd = 0;

  for (const r of records) {
    totalInputTokens += r.inputTokens;
    totalOutputTokens += r.outputTokens;
    totalCostUsd += r.costUsd;
    const tokens = r.inputTokens + r.outputTokens;

    if (!byProvider[r.provider]) byProvider[r.provider] = { tokens: 0, costUsd: 0, calls: 0 };
    byProvider[r.provider].tokens += tokens;
    byProvider[r.provider].costUsd += r.costUsd;
    byProvider[r.provider].calls += 1;

    if (!byBot[r.botId]) byBot[r.botId] = { botName: r.botName, tokens: 0, costUsd: 0, calls: 0 };
    byBot[r.botId].tokens += tokens;
    byBot[r.botId].costUsd += r.costUsd;
    byBot[r.botId].calls += 1;
  }

  return {
    totalInputTokens,
    totalOutputTokens,
    totalCostUsd: Number(totalCostUsd.toFixed(6)),
    byProvider,
    byBot,
    recent: records.slice(0, 40),
  };
}
