// What the API routes call. Keeps validation, seeding, and side effects in one place.
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Bot, BotInput, ChatMessage, ConversationId, ConversationSummary, Room, RoomInput } from "@/lib/shared/types";
import { DATA_DIR } from "./config";
import { InputError } from "./errors";
import * as store from "./db";
import { publish } from "./bus";
import {
  DEFAULT_MODEL,
  inferProviderFromModel,
  isProviderConfigured,
  normalizeModelId,
  selectModelForComplexity,
  staticModelTier,
} from "./models";
import { deleteWorkspace, ensureSharedMemoryFiles, writeMemory } from "./memory-files";
import { forgetConversation, resetBot, runTurn, runningBots, stopConversation } from "./runtime";
import { messagePreview } from "@/lib/shared/preview";
import { roomConversationId, runRoom } from "./rooms";
import { seedBuiltinSkills } from "./skills";
import { recoverInterruptedPlansOnBoot } from "./execution-engine";
import { createScheduledWorkflow, startSchedulerLoop } from "./scheduler";
import { ensureDemoAssets } from "./workspace-tools";

export { InputError };

const g = globalThis as unknown as { __opencrewbotBoot?: Promise<void> };

export function boot(): Promise<void> {
  g.__opencrewbotBoot ??= (async () => {
    ensureSharedMemoryFiles();
    ensureDemoAssets();
    await sweepInterrupted();
    await recoverInterruptedPlansOnBoot();
    await seedBuiltinSkills();
    await seed();
    await repairSavedBotsOnBoot();
    startSchedulerLoop();
  })();
  return g.__opencrewbotBoot;
}

/** Sync saved bot providers with model IDs and upgrade retired or unconfigured-provider models to live configured models. */
async function repairSavedBotsOnBoot(): Promise<void> {
  const bots = await store.listBots();
  const mockMode = process.env.OPENCREWBOT_MOCK === "1";
  const pickCrossProviderFallback = async (primaryModel: string, primaryProvider: string) => {
    const candidates: Array<"groq" | "google" | "openrouter" | "openai" | "anthropic" | "local"> = [
      "groq",
      "google",
      "openrouter",
      "openai",
      "anthropic",
      "local",
    ];
    for (const p of candidates) {
      if (p === primaryProvider || !isProviderConfigured(p)) continue;
      const pick = await selectModelForComplexity("fast", p).catch(() => null);
      if (pick && pick.id !== primaryModel && pick.providerId !== "mock") return pick.id;
    }
    const anyPick = await selectModelForComplexity("fast").catch(() => null);
    return anyPick && anyPick.id !== primaryModel ? anyPick.id : undefined;
  };

  for (const bot of bots) {
    const normalizedModel = normalizeModelId(bot.model);
    let finalModel = normalizedModel;
    let finalProvider = inferProviderFromModel(normalizedModel, bot.provider);

    if (!mockMode && finalProvider !== "mock" && !isProviderConfigured(finalProvider)) {
      const tier = staticModelTier(normalizedModel);
      const replacement = await selectModelForComplexity(tier).catch(() => null);
      if (replacement && replacement.providerId && replacement.providerId !== "mock" && isProviderConfigured(replacement.providerId)) {
        finalModel = replacement.id;
        finalProvider = inferProviderFromModel(replacement.id);
      }
    }

    let finalFallback = bot.fallbackModel ? normalizeModelId(bot.fallbackModel) : undefined;
    const fbProvider = finalFallback ? inferProviderFromModel(finalFallback) : undefined;
    const fallbackNeedsUpgrade =
      !finalFallback ||
      finalFallback === finalModel ||
      (!mockMode && (!fbProvider || fbProvider === "mock" || !isProviderConfigured(fbProvider) || fbProvider === finalProvider));

    if (fallbackNeedsUpgrade && !mockMode) {
      finalFallback = (await pickCrossProviderFallback(finalModel, finalProvider)) ?? finalFallback;
    } else if (!finalFallback) {
      finalFallback = await selectModelForComplexity("fast")
        .then((m) => (m.id !== finalModel ? m.id : undefined))
        .catch(() => undefined);
    }

    if (finalModel !== bot.model || finalFallback !== bot.fallbackModel || finalProvider !== bot.provider) {
      await store.saveBot({
        ...bot,
        model: finalModel,
        provider: finalProvider,
        fallbackModel: finalFallback,
      });
    }
  }
}

async function sweepInterrupted() {
  const client = await store.db();
  const rows = await client.execute(`SELECT data FROM messages WHERE data LIKE '%"status":"streaming"%'`);
  for (const r of rows.rows) {
    const m = JSON.parse(String(r.data)) as ChatMessage;
    if (m.status !== "streaming") continue;
    m.status = "stopped";
    m.error = "Interrupted by a server restart.";
    for (const p of m.parts) if (p.kind === "tool" && (p.status === "running" || p.status === "awaiting-approval")) p.status = "denied";
    await store.saveMessage(m);
  }
}

const SEED_MARKER = join(DATA_DIR, ".seeded_v2");

async function seed() {
  if (existsSync(SEED_MARKER)) return;
  const existingBots = await store.listBots();
  const existingRooms = await store.listRooms();
  const byName = new Map(existingBots.map((b) => [b.name.toLowerCase(), b]));

  const baseTools = { webSearch: true, memory: true, codeMode: false, browser: false, askUser: true, workspaceTools: true };

  const ensureBot = async (spec: BotInput): Promise<Bot> => {
    const found = byName.get(spec.name.toLowerCase());
    if (found) return found;
    return createBot({ ...spec, createdBy: "seed" });
  };

  // Seed 8 specialized AI workforce agents (Section 7 minimum: 8 configurable agents)
  const atlas = await ensureBot({
    name: "Atlas",
    title: "Chief of Staff",
    description: "Decomposes complex goals into parallel task DAGs, coordinates specialists, monitors failures, and synthesizes deliverables.",
    instructions:
      "You are the Intelligent Chief of Staff. Break complex business objectives into parallel and dependent subtasks, verify outputs, and consolidate into executive deliverables.",
    emoji: "🧭",
    color: "#1f9d6b",
    model: DEFAULT_MODEL,
    provider: "nebius",
    fallbackModel: "deepseek-ai/DeepSeek-V4.1-Flash",
    tools: baseTools,
    skills: ["executive-synthesis", "market-research"],
    approval: "controlled",
    pinned: true,
  });

  const scout = await ensureBot({
    name: "Scout",
    title: "Market Research",
    description: "Researches markets, websites, and customer audiences with live web fetch and cited evidence.",
    instructions:
      "Research before answering anything time-sensitive. Fetch live sources, cite URLs, and save durable findings to memory.",
    emoji: "🔭",
    color: "#2f7df6",
    model: DEFAULT_MODEL,
    provider: "nebius",
    fallbackModel: "deepseek-ai/DeepSeek-V4-Flash-0731",
    tools: { ...baseTools, codeMode: true },
    skills: ["market-research", "competitor-analysis"],
    approval: "controlled",
    pinned: true,
  });

  const quill = await ensureBot({
    name: "Quill",
    title: "Marketing & Content",
    description: "Crafts campaign strategies, 30-day content calendars, executive decks, and tailored outreach emails.",
    instructions:
      "Write clear, conversion-focused copy and multi-channel calendars. Always respect user preferences in memory and request approval before sending external emails.",
    emoji: "✒️",
    color: "#e0663d",
    model: DEFAULT_MODEL,
    provider: "nebius",
    tools: { ...baseTools, webSearch: false },
    skills: ["campaign-strategy", "email-drafting", "presentation-creation"],
    approval: "ask",
    pinned: false,
  });

  const ledger = await ensureBot({
    name: "Ledger",
    title: "Business & Financial Analyst",
    description: "Analyzes sales spreadsheets, conversion funnels, unit economics, and revenue opportunities.",
    instructions:
      "Always run analyze_spreadsheet or execute_typescript on real datasets. Report exact metrics, segment breakdowns, bottlenecks, and charts.",
    emoji: "📊",
    color: "#f59e0b",
    model: "deepseek-ai/DeepSeek-V4-Pro",
    provider: "nebius",
    fallbackModel: DEFAULT_MODEL,
    tools: { ...baseTools, codeMode: true },
    skills: ["data-analysis", "financial-modelling"],
    approval: "controlled",
    pinned: false,
  });

  const forge = await ensureBot({
    name: "Forge",
    title: "Staff Software Engineer",
    description: "Inspects GitHub/local repositories, diagnoses technical issues, and produces prioritized development plans.",
    instructions:
      "Use github_inspect to inspect real files, dependencies, and open issues. Classify issues by severity and require human approval before modifying repos or creating issues.",
    emoji: "🛠️",
    color: "#8b5cf6",
    model: "moonshotai/Kimi-K2.7-Code",
    provider: "nebius",
    fallbackModel: DEFAULT_MODEL,
    tools: { ...baseTools, codeMode: true },
    skills: ["code-review"],
    approval: "ask",
    pinned: false,
  });

  const prism = await ensureBot({
    name: "Prism",
    title: "Competitor Intelligence",
    description: "Tracks rival platforms, pricing models, positioning shifts, and strategic white space.",
    instructions:
      "Build structured competitor comparison matrices and monitor changes over time with evidence-backed URLs.",
    emoji: "💎",
    color: "#ec4899",
    model: DEFAULT_MODEL,
    provider: "nebius",
    tools: baseTools,
    skills: ["competitor-analysis", "market-research"],
    approval: "controlled",
    pinned: false,
  });

  const pulse = await ensureBot({
    name: "Pulse",
    title: "Growth & Lead Generation",
    description: "Designs student & B2B school acquisition funnels, lead magnets, and conversion optimization plays.",
    instructions:
      "Focus on measurable funnel conversion, ICP clarity, and scalable channel experiments across Aspirations, Study Abroad, and School Partnerships.",
    emoji: "🚀",
    color: "#14b8a6",
    model: "deepseek-ai/DeepSeek-V4-Flash-0731",
    provider: "nebius",
    tools: baseTools,
    skills: ["lead-generation", "campaign-strategy"],
    approval: "controlled",
    pinned: false,
  });

  const sentinel = await ensureBot({
    name: "Sentinel",
    title: "QA & Verification",
    description: "Challenges assumptions, verifies claims against tool outputs, and enforces compliance and safety gates.",
    instructions:
      "Audit peer agent outputs for unsupported claims, missing citations, arithmetic discrepancies, or unapproved external actions.",
    emoji: "🛡️",
    color: "#ef4444",
    model: DEFAULT_MODEL,
    provider: "nebius",
    tools: baseTools,
    skills: ["executive-synthesis", "code-review"],
    approval: "ask",
    pinned: false,
  });

  // Seed 4 collaboration rooms (Section 7 minimum: 4 collaboration rooms)
  const roomNames = new Set(existingRooms.map((r) => r.name.toLowerCase()));
  const ensureRoom = async (spec: RoomInput): Promise<Room> => {
    const existing = existingRooms.find((r) => r.name.toLowerCase() === spec.name.toLowerCase());
    if (existing) return existing;
    return createRoom(spec);
  };

  const studioRoom = await ensureRoom({
    name: "Studio",
    topic: "Executive Chief of Staff & Cross-Functional Outcomes",
    emoji: "🎬",
    memberIds: [atlas.id, scout.id, quill.id, ledger.id, sentinel.id],
    leadId: atlas.id,
    responder: "auto",
    pinned: true,
  });

  const intelRoom = await ensureRoom({
    name: "Market Intelligence Lab",
    topic: "MeetUniversity Competitor Tracking & Pricing Research",
    emoji: "📡",
    memberIds: [atlas.id, scout.id, prism.id, ledger.id, sentinel.id],
    leadId: atlas.id,
    responder: "chief_of_staff",
    pinned: false,
  });

  if (!roomNames.has("growth & campaigns")) {
    await ensureRoom({
      name: "Growth & Campaigns",
      topic: "Aspirations Class 11 Campaigns, Funnels & Lead Gen",
      emoji: "📣",
      memberIds: [atlas.id, quill.id, pulse.id, scout.id],
      leadId: atlas.id,
      responder: "auto",
      pinned: false,
    });
  }

  if (!roomNames.has("engineering war room")) {
    await ensureRoom({
      name: "Engineering War Room",
      topic: "GitHub Repository Audits, Architecture & Dev Plans",
      emoji: "⚙️",
      memberIds: [atlas.id, forge.id, sentinel.id],
      leadId: forge.id,
      responder: "auto",
      pinned: false,
    });
  }

  // Seed 2 Scheduled AI Workflows (Module I + Demonstration 5)
  const existingSchedules = await store.listSchedules();
  if (existingSchedules.length === 0) {
    await createScheduledWorkflow({
      name: "MeetUniversity Weekly Competitor Monitor",
      description: "Monitors MeetUniversity competitors (IDP, Leverage Edu, Mindler, Univariety) for pricing & positioning updates.",
      schedule: "0 9 * * 1",
      conversationId: roomConversationId(intelRoom.id),
      prompt:
        "Research the competitive landscape for MeetUniversity (Aspirations, Study Abroad, School Partnerships), compare pricing & positioning, and generate a weekly competitor monitoring report.",
      assignedBotId: atlas.id,
      enabled: true,
    });
    await createScheduledWorkflow({
      name: "Daily Sales Funnel & Repo Health Digest",
      description: "Runs daily sales spreadsheet funnel checks and repository health review.",
      schedule: "every 24h",
      conversationId: roomConversationId(studioRoom.id),
      prompt:
        "Analyze the MeetUniversity sales spreadsheet for conversion bottlenecks and produce a concise executive digest.",
      assignedBotId: ledger.id,
      enabled: false,
    });
  }

  writeFileSync(SEED_MARKER, new Date().toISOString());
}

// ── bots ────────────────────────────────────────────────────────────────

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "bot";
}

async function uniqueHandle(wanted: string, exceptId?: string): Promise<string> {
  const taken = new Set((await store.listBots()).filter((b) => b.id !== exceptId).map((b) => b.handle));
  const base = slug(wanted);
  let handle = base;
  for (let n = 2; taken.has(handle) || ["everyone", "all"].includes(handle); n++) handle = `${base}${n}`;
  return handle;
}

function validateBot(input: Partial<BotInput>) {
  if (input.name !== undefined && !input.name.trim()) throw new InputError("A bot needs a name.");
  if (input.name && input.name.length > 40) throw new InputError("Keep the name under 40 characters.");
  if (input.instructions && input.instructions.length > 8000) throw new InputError("Instructions are limited to 8,000 characters.");
}

export async function createBot(input: BotInput): Promise<Bot> {
  validateBot(input);
  const model = normalizeModelId(input.model);
  const provider = inferProviderFromModel(model, input.provider);
  const fallbackModel = input.fallbackModel ? normalizeModelId(input.fallbackModel) : undefined;
  const bot: Bot = {
    ...input,
    model,
    provider,
    fallbackModel,
    id: randomUUID().slice(0, 8),
    name: input.name.trim(),
    connections: input.connections ?? [],
    skills: input.skills ?? [],
    tools: {
      webSearch: input.tools?.webSearch ?? true,
      memory: input.tools?.memory ?? true,
      codeMode: input.tools?.codeMode ?? false,
      browser: input.tools?.browser ?? false,
      askUser: input.tools?.askUser ?? true,
      workspaceTools: input.tools?.workspaceTools ?? true,
    },
    controlledLimits: input.controlledLimits ?? {
      maxToolCallsPerTurn: 6,
      allowReadTools: true,
      allowMemoryWrites: true,
      allowWorkspaceWrites: true,
      allowExternalWrites: false,
    },
    handle: await uniqueHandle(input.handle || input.name),
    createdAt: new Date().toISOString(),
  };
  await store.saveBot(bot);
  writeMemory(bot.id, `# ${bot.name}'s memory\n\n- Role: ${bot.title || "Specialist"}\n`, {
    why: `Initialized agent ${bot.name}`,
    source: bot.createdBy === "factory" ? "agent_factory" : "create_bot",
    authorBotId: bot.id,
  });
  publish({ type: "bots-changed" });
  return bot;
}

export async function updateBot(id: string, patch: Partial<BotInput>): Promise<Bot> {
  const bot = await store.getBot(id);
  if (!bot) throw new InputError("That bot doesn't exist.");
  validateBot(patch);
  const nextModel = normalizeModelId(patch.model ?? bot.model);
  const nextProvider = inferProviderFromModel(nextModel, patch.provider ?? bot.provider);
  const nextFallback = patch.fallbackModel !== undefined ? normalizeModelId(patch.fallbackModel) : bot.fallbackModel;
  const next: Bot = {
    ...bot,
    ...patch,
    id: bot.id,
    model: nextModel,
    provider: nextProvider,
    fallbackModel: nextFallback,
    createdAt: bot.createdAt,
    tools: { ...bot.tools, ...(patch.tools ?? {}) },
    skills: patch.skills ?? bot.skills,
    handle: patch.handle !== undefined || patch.name !== undefined ? await uniqueHandle(patch.handle || patch.name || bot.handle, id) : bot.handle,
  };
  await store.saveBot(next);
  await resetBot(id);
  publish({ type: "bots-changed" });
  return next;
}

export async function deleteBot(id: string): Promise<void> {
  await stopConversation(`dm:${id}`);
  await resetBot(id);
  await store.deleteBotRow(id);
  await store.clearMessages(`dm:${id}`);
  for (const room of await store.listRooms()) {
    if (!room.memberIds.includes(id)) continue;
    const memberIds = room.memberIds.filter((m) => m !== id);
    await store.saveRoom({ ...room, memberIds, leadId: room.leadId === id ? (memberIds[0] ?? null) : room.leadId });
  }
  deleteWorkspace(id);
  publish({ type: "bots-changed" });
  publish({ type: "rooms-changed" });
}

// ── rooms ───────────────────────────────────────────────────────────────

async function cleanRoomInput<T extends Partial<RoomInput>>(input: T): Promise<T> {
  if (input.name !== undefined && !input.name.trim()) throw new InputError("A room needs a name.");
  if (input.memberIds) {
    const known = new Set((await store.listBots()).map((b) => b.id));
    input.memberIds = [...new Set(input.memberIds)].filter((id) => known.has(id));
  }
  return input;
}

export async function createRoom(input: RoomInput): Promise<Room> {
  const clean = await cleanRoomInput(input);
  const room: Room = {
    ...clean,
    id: randomUUID().slice(0, 8),
    name: clean.name.trim(),
    leadId: clean.leadId && clean.memberIds.includes(clean.leadId) ? clean.leadId : (clean.memberIds[0] ?? null),
    createdAt: new Date().toISOString(),
  };
  await store.saveRoom(room);
  publish({ type: "rooms-changed" });
  return room;
}

export async function updateRoom(id: string, patch: Partial<RoomInput>): Promise<Room> {
  const room = await store.getRoom(id);
  if (!room) throw new InputError("That room doesn't exist.");
  const clean = await cleanRoomInput(patch);
  const next: Room = { ...room, ...clean, id: room.id, createdAt: room.createdAt };
  if (!next.leadId || !next.memberIds.includes(next.leadId)) next.leadId = next.memberIds[0] ?? null;
  await store.saveRoom(next);
  publish({ type: "rooms-changed" });
  return next;
}

export async function deleteRoom(id: string): Promise<void> {
  const conversationId = roomConversationId(id);
  await stopConversation(conversationId);
  await store.deleteRoomRow(id);
  await store.clearMessages(conversationId);
  publish({ type: "rooms-changed" });
}

// ── conversations ───────────────────────────────────────────────────────

function parseConversation(conversationId: ConversationId): { kind: "dm" | "room"; id: string } {
  const [kind, id] = conversationId.split(":");
  if ((kind !== "dm" && kind !== "room") || !id) throw new InputError("Unknown conversation.");
  return { kind, id };
}

export async function sendMessage(conversationId: ConversationId, text: string): Promise<ChatMessage> {
  const content = text.trim();
  if (!content) throw new InputError("Type a message first.");
  if (content.length > 20000) throw new InputError("Messages are limited to 20,000 characters.");
  const { kind, id } = parseConversation(conversationId);

  const bot = kind === "dm" ? await store.getBot(id) : null;
  const room = kind === "room" ? await store.getRoom(id) : null;
  if (kind === "dm" && !bot) throw new InputError("That bot doesn't exist.");
  if (kind === "room" && !room) throw new InputError("That room doesn't exist.");
  if (room && room.memberIds.length === 0) throw new InputError("Add at least one bot to this room first.");

  const message: ChatMessage = {
    id: randomUUID(),
    conversationId,
    role: "user",
    createdAt: new Date().toISOString(),
    status: "done",
    parts: [{ kind: "text", text: content }],
  };
  await store.saveMessage(message);
  await store.markRead(conversationId);
  publish({ type: "message", message });

  if (bot) void runTurn({ bot, conversationId, content }).catch(() => {});
  if (room) void runRoom(room, message).catch(() => {});
  return message;
}

export async function clearConversation(conversationId: ConversationId): Promise<void> {
  parseConversation(conversationId);
  await stopConversation(conversationId);
  await store.clearMessages(conversationId);
  await store.bumpGeneration(conversationId);
  forgetConversation(conversationId);
}

export async function summaries(): Promise<ConversationSummary[]> {
  const [bots, rooms, last, unread] = await Promise.all([store.listBots(), store.listRooms(), store.lastMessages(), store.unreadCounts()]);
  const names = new Map(bots.map((b) => [b.id, b.name]));
  const ids = [...bots.map((b) => `dm:${b.id}`), ...rooms.map((r) => roomConversationId(r.id))];
  return ids.map((id) => {
    const m = last.get(id);
    return {
      id,
      running: runningBots(id),
      unread: unread.get(id) ?? 0,
      lastMessage: m
        ? {
            text: messagePreview(m),
            createdAt: m.createdAt,
            author: m.role === "user" ? "You" : (names.get(m.botId ?? "") ?? "Bot"),
          }
        : undefined,
    };
  });
}
