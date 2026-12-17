"use client";

import clsx from "clsx";
import { ArrowUpRight } from "lucide-react";
import { useApp } from "./OpenCrewBotApp";
import { Drawer } from "./ui";

function KeyRow({ name, envVar, ok, what, href }: { name: string; envVar: string; ok: boolean; what: string; href: string }) {
  return (
    <li className="px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <span className="text-[14px] font-medium">{name}</span>
        <span className={clsx("flex items-center gap-1.5 text-[12px]", ok ? "text-ok" : "text-faint")}>
          <span className={clsx("h-2 w-2 rounded-full", ok ? "bg-ok" : "bg-[#3a3a3a]")} />
          {ok ? "Connected" : "Not set"}
        </span>
      </div>
      <p className="mt-1 text-[12.5px] leading-snug text-mute">{what}</p>
      <div className="mt-1.5 flex items-center justify-between gap-2">
        <code className="rounded-md bg-raised-2 px-1.5 py-0.5 font-mono text-[11.5px] text-mute">{envVar}</code>
        <a className="inline-flex items-center gap-0.5 text-[12px] text-mute hover:text-ink" href={href} target="_blank" rel="noopener noreferrer">
          Docs <ArrowUpRight size={12} />
        </a>
      </div>
    </li>
  );
}

export function SettingsPanel({ onClose }: { onClose: () => void }) {
  const { state } = useApp();
  const status = state.status;
  return (
    <Drawer title="Settings & Multi-Model Providers" onClose={onClose}>
      <section className="mb-5 rounded-2xl bg-raised p-4">
        <div className="text-[13px] font-medium text-ink">
          Active Model Mode: {status?.mock ? "Intelligent Mock Mode (real tools active)" : status?.activeProviders.join(", ").toUpperCase()}
        </div>
        <p className="mt-1 text-[12.5px] text-mute">
          Supports Nebius, OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, and local Ollama/vLLM endpoints with automatic fallback routing.
        </p>
      </section>

      <section>
        <h3 className="text-[12.5px] font-medium text-mute">LLM Providers & Keys</h3>
        <p className="mt-1 text-[12.5px] leading-relaxed text-mute">
          Secrets live strictly on the server in <code className="rounded-md bg-raised-2 px-1 font-mono text-[11.5px]">.env</code>. Restart the server after editing.
        </p>
        <ul className="mt-3 divide-y divide-line rounded-2xl bg-raised">
          <KeyRow name="Nebius Token Factory" envVar="NEBIUS_API_KEY" ok={Boolean(status?.keys.nebius)} what="Open-source models (MiniMax, DeepSeek, Qwen, Kimi)." href="https://tokenfactory.nebius.com" />
          <KeyRow name="OpenAI" envVar="OPENAI_API_KEY" ok={Boolean(status?.keys.openai)} what="GPT-4.1, GPT-4o, and o4-mini reasoning models." href="https://platform.openai.com" />
          <KeyRow name="Anthropic" envVar="ANTHROPIC_API_KEY" ok={Boolean(status?.keys.anthropic)} what="Claude Haiku, Sonnet, and Opus models." href="https://console.anthropic.com" />
          <KeyRow name="Google Gemini" envVar="GOOGLE_GENERATIVE_AI_API_KEY" ok={Boolean(status?.keys.google)} what="Gemini 2.5 Flash & Pro models." href="https://aistudio.google.com" />
          <KeyRow name="OpenRouter" envVar="OPENROUTER_API_KEY" ok={Boolean(status?.keys.openrouter)} what="300+ hosted & :free models via openrouter.ai." href="https://openrouter.ai/keys" />
          <KeyRow name="Groq" envVar="GROQ_API_KEY" ok={Boolean(status?.keys.groq)} what="Ultra-fast inference for Llama 3.3 70B & Qwen models." href="https://console.groq.com/keys" />
          <KeyRow name="Local Endpoint (Ollama/vLLM)" envVar="LOCAL_LLM_URL" ok={Boolean(status?.keys.local)} what="Any local OpenAI-compatible inference server." href="https://ollama.com" />
          <KeyRow name="GitHub API" envVar="GITHUB_TOKEN" ok={Boolean(status?.keys.github)} what="Higher GitHub API limits and gated issue/PR creation." href="https://github.com/settings/tokens" />
          <KeyRow name="Tavily" envVar="TAVILY_API_KEY" ok={Boolean(status?.keys.tavily)} what="Web search and deep site crawling (web_fetch works without a key)." href="https://app.tavily.com" />
          <KeyRow name="Composio" envVar="COMPOSIO_API_KEY" ok={Boolean(status?.keys.composio)} what="OAuth integrations for Slack, Gmail, Notion, GitHub." href="https://platform.composio.dev" />
          <KeyRow name="Browserbase" envVar="BROWSERBASE_API_KEY" ok={Boolean(status?.keys.browserbase)} what="Live interactive cloud browsers." href="https://www.browserbase.com" />
          <KeyRow name="Jev (TypeSafe)" envVar="TYPESAFE_API_KEY" ok={Boolean(status?.keys.jev)} what="Low-latency Auto room routing." href="https://typesafe.ai" />
        </ul>
      </section>

      <section className="mt-6">
        <h3 className="text-[12.5px] font-medium text-mute">Persistent Storage</h3>
        <p className="mt-2 rounded-2xl bg-raised px-4 py-3 font-mono text-[12px] break-all text-mute">{status?.dataDir}</p>
      </section>
    </Drawer>
  );
}
