// Multi-Model Intelligence (Module J):
// Supports Nebius Token Factory, OpenAI, Anthropic, Google Gemini, OpenRouter (incl. live :free models),
// Groq, local OpenAI-compatible endpoints (Ollama/vLLM/LM Studio), and Mock Mode.
// Includes complexity-aware routing, per-model & per-provider cooldown failover, and token/cost tracking.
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
  // Nebius Token Factory
  ["MiniMaxAI/MiniMax-M3", "nebius", 1048576, true, true, false, 0.3, 1.2, "balanced"],
  ["deepseek-ai/DeepSeek-V4-Flash-0731", "nebius", 1024000, true, true, false, 0.14, 0.28, "fast"],
  ["deepseek-ai/DeepSeek-V4.1-Flash", "nebius", 1048000, true, true, true, 0.3, 1.2, "balanced"],
  ["deepseek-ai/DeepSeek-V4-Pro", "nebius", 1048576, true, true, false, 1.75, 3.5, "strong"],
  ["Qwen/Qwen3.5-397B-A17B", "nebius", 262144, true, true, false, 0.6, 3.6, "strong"],
  ["moonshotai/Kimi-K2.7-Code", "nebius", 262144, true, true, false, 0.95, 4, "code"],
  ["Qwen/Qwen3-235B-A22B-Instruct-2507", "nebius", 262144, true, false, false, 0.2, 0.6, "balanced"],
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
  // Google Gemini
  ["google/gemini-2.5-flash", "google", 1048576, true, true, true, 0.15, 0.6, "fast"],
  ["google/gemini-2.5-pro", "google", 1048576, true, true, true, 1.25, 10.0, "strong"],
  // OpenRouter Free Tier (verified fast & tool-capable live models first) + Paid
  ["openrouter/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free", "openrouter", 256000, true, true, false, 0, 0, "fast"],
  ["openrouter/z-ai/glm-5.3:free", "openrouter", 1048576, true, true, false, 0, 0, "balanced"],
  ["openrouter/openrouter/free", "openrouter", 200000, true, true, false, 0, 0, "balanced"],
  ["openrouter/nvidia/nemotron-3-ultra-550b-a55b:free", "openrouter", 1000000, true, true, false, 0, 0, "strong"],
  ["openrouter/nvidia/nemotron-3.5-super-vl:free", "openrouter", 1000000, true, true, true, 0, 0, "strong"],
  ["openrouter/nvidia/nemotron-3.5-lightning:free", "openrouter", 1000000, true, true, false, 0, 0, "fast"],
  ["openrouter/recursive/flint-v1.1:free", "openrouter", 262144, true, true, false, 0, 0, "balanced"],
  ["openrouter/google/gemma-4-26b-a4b-it:free", "openrouter", 262144, true, true, true, 0, 0, "fast"],
  ["openrouter/google/gemma-4-31b-it:free", "openrouter", 262144, true, true, true, 0, 0, "balanced"],
  ["openrouter/liquid/lfm-3-1.7b:free", "openrouter", 262144, true, true, false, 0, 0, "fast"],
  ["openrouter/anthropic/claude-sonnet-4.5", "openrouter", 200000, true, true, true, 3.0, 15.0, "strong"],
  // Groq
  ["groq/llama-3.3-70b-versatile", "groq", 128000, true, false, false, 0.59, 0.79, "fast"],
  ["groq/openai/gpt-oss-120b", "groq", 131072, true, true, false, 0.15, 0.75, "strong"],
  // Local / Ollama / vLLM / LM Studio
  [`local/${process.env.LOCAL_LLM_MODEL || "llama3.2"}`, "local", 32768, true, false, false, 0, 0, "balanced", true],
  // Built-in intelligent Mock Model
  ["mock/opencrewbot-2.0-sim", "mock", 128000, true, true, false, 0, 0, "balanced", true],
];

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

export function inferProviderFromModel(modelId: string, explicit?: ModelProvider): ModelProvider {
  if (explicit && explicit !== "mock") return explicit;
  if (modelId.startsWith("mock/")) return "mock";
  if (modelId.startsWith("openai/")) return "openai";
  if (modelId.startsWith("anthropic/")) return "anthropic";
  if (modelId.startsWith("google/")) {
    return modelId.includes("gemini") ? "google" : "nebius";
  }
  if (modelId.startsWith("openrouter/")) return "openrouter";
  if (modelId.startsWith("groq/")) return "groq";
  if (modelId.startsWith("local/")) return "local";
  return explicit ?? "nebius";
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
      signal: AbortSignal.timeout(5000),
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
  const [liveNebius, liveOpenRouter, liveLocal] = await Promise.all([fetchLiveNebius(), fetchLiveOpenRouter(), fetchLiveLocal()]);
  const byId = new Map<string, ModelOption>();
  for (const s of staticOptions) byId.set(s.id, { ...s, live: s.providerId === "mock" ? false : providerConfigured(s.providerId ?? "nebius") });
  for (const n of liveNebius) byId.set(n.id, n);
  for (const o of liveOpenRouter) byId.set(o.id, o);
  for (const l of liveLocal) byId.set(l.id, l);
  const options = [...byId.values()].sort(
    (a, b) => Number(b.live) - Number(a.live) || Number(b.tools) - Number(a.tools) || a.id.localeCompare(b.id),
  );
  g.__opencrewbotModels = { at: Date.now(), options };
  return options;
}

export async function findModel(id: string): Promise<ModelOption | undefined> {
  return (await listModels()).find((m) => m.id === id) ?? staticOptions.find((m) => m.id === id);
}

export function costUsd(model: ModelOption | undefined, input: number, output: number): number | null {
  if (!model || model.inputPerM === null || model.outputPerM === null) return null;
  return (input * model.inputPerM + output * model.outputPerM) / 1e6;
}

/** Task-based model routing: pick an appropriate configured model for task complexity. */
export async function selectModelForComplexity(complexity: TaskComplexity, preferredProvider?: ModelProvider): Promise<ModelOption> {
  const catalog = await listModels();
  const active = new Set(activeProviders());
  const candidates = catalog.filter((m) => m.providerId && active.has(m.providerId));
  const pool = preferredProvider && active.has(preferredProvider) ? candidates.filter((m) => m.providerId === preferredProvider) : candidates;
  const effectivePool = pool.length ? pool : candidates;
  return (
    effectivePool.find((m) => m.tier === complexity && m.tools) ??
    effectivePool.find((m) => m.tier === "balanced" && m.tools) ??
    effectivePool[0] ??
    staticOptions[staticOptions.length - 1]
  );
}

export interface ResolvedModelRoute {
  provider: ModelProvider;
  modelId: string;
  isMock: boolean;
  fallbackUsed: boolean;
  /** Mastra model string or OpenAI-compatible config object. */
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
  return /\b(400|401|402|403|404|429|500|502|503|504)\b|rate\s*limit|too many requests|quota|credit|insufficient|billing|balance|exceeded|overloaded|timeout|econnrefused|fetch failed|unavailable|no endpoints/i.test(
    message,
  );
}

/** Cool down a specific failing model (429/404/upstream saturation) or whole provider (401/402/ECONNREFUSED). */
export function markModelFailed(modelId: string, provider: ModelProvider, reason: string): void {
  if (provider === "mock") return;
  const isAccountOrConnection = /\b(401|402|403)\b|credit|insufficient|billing|balance|invalid api key|econnrefused/i.test(reason);
  if (isAccountOrConnection) {
    markProviderFailed(provider, reason);
    return;
  }
  const ttlMs = /\b(404|429)\b|rate\s*limit|too many requests|no endpoints/i.test(reason) ? 2 * 60_000 : 60_000;
  modelCooldowns.set(modelId, { until: Date.now() + ttlMs, reason: reason.slice(0, 200) });
}

export function markProviderFailed(provider: ModelProvider, reason: string): void {
  if (provider === "mock") return;
  const isBillingOrAuth = /\b(401|402|403)\b|credit|insufficient|billing|balance|quota|invalid api key/i.test(reason);
  const isRateLimit = /\b429\b|rate\s*limit|too many requests/i.test(reason);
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
  if (c.provider === "local") {
    const localName =
      (c.fallback ? process.env.LOCAL_LLM_MODEL : undefined) ||
      c.modelId.replace(/^local\//, "") ||
      process.env.LOCAL_LLM_MODEL ||
      "llama3.2";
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

  const mastraId = c.modelId.startsWith(`${c.provider}/`) ? c.modelId : `${c.provider}/${c.modelId}`;
  return {
    provider: c.provider,
    modelId: c.modelId,
    isMock: false,
    fallbackUsed: c.fallback,
    mastraSpec: mastraId,
  };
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
  const primaryProvider = inferProviderFromModel(bot.model, bot.provider);
  raw.push({ modelId: bot.model, provider: primaryProvider, fallback: false });

  if (bot.fallbackModel) {
    raw.push({ modelId: bot.fallbackModel, provider: inferProviderFromModel(bot.fallbackModel), fallback: true });
  }

  // Automatic complexity-aware fallback: fast cloud models first (avoiding paid OpenRouter unless primary), then local Ollama
  const sortedRows = staticOptions
    .filter((r) => r.providerId !== "mock" && r.tools)
    .filter((r) => !(r.providerId === "openrouter" && (r.inputPerM ?? 0) > 0))
    .slice()
    .sort((a, b) => {
      const localDiff = Number(Boolean(a.isLocal)) - Number(Boolean(b.isLocal));
      if (localDiff !== 0) return localDiff;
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

/** Resolve primary or fallback model for a bot, respecting configured providers, cooldowns, and local endpoints. */
export function resolveModelRoute(bot: Pick<Bot, "model" | "provider" | "fallbackModel">, complexity: TaskComplexity = "balanced"): ResolvedModelRoute {
  return resolveModelCandidates(bot, complexity)[0];
}

/** Provider options tuned for low latency without sacrificing accuracy on tool-calling & synthesis. */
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
