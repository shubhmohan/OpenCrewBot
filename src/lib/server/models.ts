// Multi-Model Intelligence (Module J):
// Supports Nebius Token Factory, OpenAI, Anthropic, Google Gemini, OpenRouter,
// Groq, local OpenAI-compatible endpoints (Ollama/vLLM/LM Studio), and Mock Mode.
// Includes task-based routing, fallback chains, and persistent token/cost tracking.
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
  // OpenRouter & Groq
  ["openrouter/anthropic/claude-sonnet-4.5", "openrouter", 200000, true, true, true, 3.0, 15.0, "balanced"],
  ["groq/llama-3.3-70b-versatile", "groq", 128000, true, false, false, 0.59, 0.79, "fast"],
  // Local / Ollama / vLLM / LM Studio
  [`local/${process.env.LOCAL_LLM_MODEL || "llama3.2"}`, "local", 128000, true, false, false, 0, 0, "balanced", true],
  // Built-in intelligent Mock Model
  ["mock/opencrewbot-2.0-sim", "mock", 128000, true, true, false, 0, 0, "balanced", true],
];

function label(id: string): string {
  const name = id.split("/").pop() ?? id;
  return name.replace(/[-_]/g, " ").replace(/\s+/g, " ").trim();
}

function providerConfigured(provider: ModelProvider): boolean {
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
    // google/gemma-3-27b-it is hosted on Nebius unless gemini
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
      signal: AbortSignal.timeout(8000),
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

export async function listModels(fresh = false): Promise<ModelOption[]> {
  const cached = g.__opencrewbotModels;
  if (!fresh && cached && Date.now() - cached.at < LIVE_TTL_MS) return cached.options;
  const liveNebius = await fetchLiveNebius();
  const byId = new Map<string, ModelOption>();
  for (const s of staticOptions) byId.set(s.id, { ...s, live: s.providerId === "mock" ? false : providerConfigured(s.providerId ?? "nebius") });
  for (const n of liveNebius) byId.set(n.id, n);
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

/** Resolve primary or fallback model for a bot, respecting configured providers and local endpoints. */
export function resolveModelRoute(bot: Pick<Bot, "model" | "provider" | "fallbackModel">, complexity?: TaskComplexity): ResolvedModelRoute {
  const candidates: Array<{ modelId: string; provider: ModelProvider; fallback: boolean }> = [];
  const primaryProvider = inferProviderFromModel(bot.model, bot.provider);
  candidates.push({ modelId: bot.model, provider: primaryProvider, fallback: false });

  if (bot.fallbackModel) {
    candidates.push({ modelId: bot.fallbackModel, provider: inferProviderFromModel(bot.fallbackModel), fallback: true });
  }

  // Automatic fallback to any active configured provider
  for (const row of staticOptions) {
    const p = row.providerId ?? "nebius";
    if (p !== "mock" && providerConfigured(p)) {
      if (!complexity || row.tier === complexity || row.tier === "balanced") {
        candidates.push({ modelId: row.id, provider: p, fallback: true });
      }
    }
  }

  for (const c of candidates) {
    if (c.provider === "mock") continue;
    if (!providerConfigured(c.provider)) continue;

    if (c.provider === "local") {
      const localName = c.modelId.replace(/^local\//, "") || process.env.LOCAL_LLM_MODEL || "llama3.2";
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

    const mastraId =
      c.provider === "nebius" && !c.modelId.startsWith("nebius/")
        ? `nebius/${c.modelId}`
        : c.modelId.includes("/")
          ? c.modelId
          : `${c.provider}/${c.modelId}`;

    return {
      provider: c.provider,
      modelId: c.modelId,
      isMock: false,
      fallbackUsed: c.fallback,
      mastraSpec: mastraId,
    };
  }

  return {
    provider: "mock",
    modelId: "mock/opencrewbot-2.0-sim",
    isMock: true,
    fallbackUsed: bot.provider !== "mock" && !bot.model.startsWith("mock/"),
    mastraSpec: "mock/opencrewbot-2.0-sim",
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
