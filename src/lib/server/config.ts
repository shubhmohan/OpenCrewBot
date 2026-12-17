import { existsSync, mkdirSync, renameSync } from "node:fs";
import { resolve } from "node:path";
import type { AppStatus, ModelProvider } from "@/lib/shared/types";

// The data folder is chosen at runtime, so keep the bundler from tracing it.
export const DATA_DIR = resolve(/*turbopackIgnore: true*/ process.env.OPENCREWBOT_DATA_DIR || "./data");
export const WORKSPACES_DIR = resolve(DATA_DIR, "workspaces");
export const SHARED_MEMORY_DIR = resolve(WORKSPACES_DIR, "shared");
export const ROOM_MEMORY_DIR = resolve(WORKSPACES_DIR, "rooms");
export const PROJECT_MEMORY_DIR = resolve(WORKSPACES_DIR, "projects");
export const ARTIFACTS_DIR = resolve(DATA_DIR, "artifacts");
export const DEMO_DIR = resolve(DATA_DIR, "demo");

for (const dir of [WORKSPACES_DIR, SHARED_MEMORY_DIR, ROOM_MEMORY_DIR, PROJECT_MEMORY_DIR, ARTIFACTS_DIR, DEMO_DIR]) {
  mkdirSync(dir, { recursive: true });
}

// The app was called CrewRoom before; carry an existing database over once.
const APP_DB_PATH = resolve(DATA_DIR, "opencrewbot.db");
const LEGACY_DB_PATH = resolve(DATA_DIR, "crewroom.db");
if (!existsSync(APP_DB_PATH) && existsSync(LEGACY_DB_PATH)) renameSync(LEGACY_DB_PATH, APP_DB_PATH);

export const APP_DB_URL = `file:${APP_DB_PATH}`;
export const MASTRA_DB_URL = `file:${resolve(DATA_DIR, "mastra.db")}`;

/** The single local owner every bot thread belongs to. */
export const OWNER_ID = "owner";

export const keys = {
  nebius: () => Boolean(process.env.NEBIUS_API_KEY),
  openai: () => Boolean(process.env.OPENAI_API_KEY),
  anthropic: () => Boolean(process.env.ANTHROPIC_API_KEY),
  google: () => Boolean(process.env.GOOGLE_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY),
  openrouter: () => Boolean(process.env.OPENROUTER_API_KEY),
  groq: () => Boolean(process.env.GROQ_API_KEY),
  local: () => Boolean(process.env.LOCAL_LLM_URL),
  tavily: () => Boolean(process.env.TAVILY_API_KEY),
  jev: () => Boolean(process.env.TYPESAFE_API_KEY),
  browserbase: () => Boolean(process.env.BROWSERBASE_API_KEY),
  composio: () => Boolean(process.env.COMPOSIO_API_KEY),
  github: () => Boolean(process.env.GITHUB_TOKEN),
  slack: () => Boolean(process.env.SLACK_WEBHOOK_URL),
  notion: () => Boolean(process.env.NOTION_API_KEY),
  gmail: () => Boolean(process.env.GMAIL_WEBHOOK_URL),
};

export function activeProviders(): ModelProvider[] {
  const out: ModelProvider[] = [];
  if (keys.nebius()) out.push("nebius");
  if (keys.openai()) out.push("openai");
  if (keys.anthropic()) out.push("anthropic");
  if (keys.google()) out.push("google");
  if (keys.openrouter()) out.push("openrouter");
  if (keys.groq()) out.push("groq");
  if (keys.local()) out.push("local");
  if (!out.length) out.push("mock");
  return out;
}

/** Without a live LLM key (or when OPENCREWBOT_MOCK=1 for tests), bots run on the intelligent mock model. */
export const isMock = () =>
  process.env.OPENCREWBOT_MOCK === "1" ||
  (!keys.nebius() &&
    !keys.openai() &&
    !keys.anthropic() &&
    !keys.google() &&
    !keys.openrouter() &&
    !keys.groq() &&
    !keys.local());

export function appStatus(): AppStatus {
  return {
    mock: isMock(),
    activeProviders: activeProviders(),
    keys: {
      nebius: keys.nebius(),
      openai: keys.openai(),
      anthropic: keys.anthropic(),
      google: keys.google(),
      openrouter: keys.openrouter(),
      groq: keys.groq(),
      local: keys.local(),
      tavily: keys.tavily(),
      jev: keys.jev(),
      browserbase: keys.browserbase(),
      composio: keys.composio(),
      github: keys.github(),
      slack: keys.slack(),
      notion: keys.notion(),
      gmail: keys.gmail(),
    },
    dataDir: DATA_DIR,
  };
}
