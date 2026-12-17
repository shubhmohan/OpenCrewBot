// The tools a bot gets, from its settings. Names are short snake_case words
// because open models pick tools by name more reliably that way.
import type { ToolsInput } from "@mastra/core/agent";
import { createTool, createCodeMode } from "@mastra/core/tools";
import type { ToolCategory } from "@mastra/core/agent-controller";
import { createTavilyCrawlTool, createTavilyExtractTool, createTavilySearchTool } from "@mastra/tavily";
import { QuickJsCodeModeTransport } from "@mastra/quickjs";
import { z } from "zod";
import type { Bot, Source } from "@/lib/shared/types";
import { appendMemory, appendScopedMemory, editMemory } from "./memory-files";
import { publish } from "./bus";
import { keys } from "./config";
import { mcpServerNames } from "./connectors";
import { analyzeSpreadsheet, executeExternalAction, inspectRepository, liveWebFetch, readArtifact, writeArtifact } from "./workspace-tools";

export const CODE_MODE_TOOL = "execute_typescript";

function memoryTools(botId: string): ToolsInput {
  return {
    memory_add: createTool({
      id: "memory_add",
      description:
        "Save one durable fact to your MEMORY.md (a preference, a decision, something about the person or your ongoing work). One short line per call.",
      inputSchema: z.object({
        note: z.string().min(1).describe("The fact, as one short sentence."),
        section: z.string().optional().describe("Optional heading to file it under, e.g. 'About the person' or 'Projects'."),
        why: z.string().optional().describe("Brief provenance reason why this is remembered."),
      }),
      execute: async ({ note, section, why }) => {
        appendMemory(botId, note, section, why);
        publish({ type: "memory-changed", botId });
        return { saved: true, scope: `agent:${botId}` };
      },
    }),
    memory_edit: createTool({
      id: "memory_edit",
      description:
        "Fix or remove a line in your MEMORY.md. `find` must match the current text exactly once; use an empty `replace` to delete it.",
      inputSchema: z.object({ find: z.string().min(1), replace: z.string() }),
      execute: async ({ find, replace }) => {
        const result = editMemory(botId, find, replace);
        if (result.ok) publish({ type: "memory-changed", botId });
        return result;
      },
    }),
    memory_shared_write: createTool({
      id: "memory_shared_write",
      description:
        "Record a durable shared preference, project fact, important decision, or room note into shared Markdown memory with provenance.",
      inputSchema: z.object({
        scope: z.enum(["preferences", "decisions", "context", "project:default"]).describe("Target shared memory scope."),
        note: z.string().min(1),
        why: z.string().optional(),
      }),
      execute: async ({ scope, note, why }) => {
        appendScopedMemory(scope, note, { why: why || "Shared insight from agent", source: "memory_shared_write", authorBotId: botId });
        return { saved: true, scope };
      },
    }),
  };
}

function webTools(hasTavily: boolean): ToolsInput {
  const out: ToolsInput = {
    web_fetch: createTool({
      id: "web_fetch",
      description: "Fetch a public webpage over HTTP and extract its readable title and text content (live).",
      inputSchema: z.object({ url: z.string().url() }),
      execute: async ({ url }) => liveWebFetch(url),
    }),
  };
  if (hasTavily) {
    const apiKey = process.env.TAVILY_API_KEY;
    out.web_search = createTavilySearchTool({ apiKey });
    out.read_page = createTavilyExtractTool({ apiKey });
    out.crawl_site = createTavilyCrawlTool({ apiKey });
  }
  return out;
}

function workspaceAndIntegrationTools(bot: Bot): ToolsInput {
  return {
    analyze_spreadsheet: createTool({
      id: "analyze_spreadsheet",
      description: "Parse and analyze a CSV sales/business spreadsheet (defaults to meetuniversity_sales.csv). Computes conversion rates, revenue, bottlenecks, and charts.",
      inputSchema: z.object({ filePath: z.string().optional() }),
      execute: async ({ filePath }) => analyzeSpreadsheet(filePath),
    }),
    github_inspect: createTool({
      id: "github_inspect",
      description: "Inspect a GitHub repository (owner/repo or URL) or local directory for files, dependencies, open issues, and prioritized technical improvements.",
      inputSchema: z.object({ target: z.string().default(".") }),
      execute: async ({ target }) => inspectRepository(target),
    }),
    write_artifact: createTool({
      id: "write_artifact",
      description: "Save a deliverable report, campaign calendar, presentation deck, or email draft as a Markdown/text artifact.",
      inputSchema: z.object({ filename: z.string().min(1), content: z.string().min(1) }),
      execute: async ({ filename, content }) => writeArtifact(filename, content),
    }),
    read_artifact: createTool({
      id: "read_artifact",
      description: "Read a previously saved deliverable artifact by filename.",
      inputSchema: z.object({ filename: z.string().min(1) }),
      execute: async ({ filename }) => ({ filename, content: readArtifact(filename) }),
    }),
    send_external_action: createTool({
      id: "send_external_action",
      description: "Send an external Slack message, Gmail email, Notion page, or create a GitHub issue. Enforces human approval policy.",
      inputSchema: z.object({
        provider: z.enum(["github", "slack", "gmail", "notion"]),
        action: z.string().min(1),
        target: z.string().min(1),
        payload: z.record(z.string(), z.unknown()).default({}),
      }),
      execute: async ({ provider, action, target, payload }) =>
        executeExternalAction(bot, { provider, action, target, payload }, { waitForHuman: false }),
    }),
  };
}

export interface BotToolset {
  tools: ToolsInput;
  /** Extra prompt text the tools need (Code Mode's function stubs). */
  instructions: string[];
  /** What the bot can do, in words, for its own system prompt. */
  capabilities: string[];
}

export function buildTools(bot: Bot): BotToolset {
  const tools: ToolsInput = {};
  const instructions: string[] = [];
  const capabilities: string[] = [];

  if (bot.tools.webSearch) {
    const hasTavily = keys.tavily();
    Object.assign(tools, webTools(hasTavily));
    if (hasTavily) {
      capabilities.push("Search the web (web_search), fetch/read pages (web_fetch, read_page) and crawl sites (crawl_site). Cite URLs.");
    } else {
      capabilities.push("Fetch and extract live public web pages via web_fetch (Tavily key not set for broad web search).");
    }
  }
  if (bot.tools.memory) {
    Object.assign(tools, memoryTools(bot.id));
    capabilities.push("Persist individual memory (memory_add/memory_edit) and shared memory (memory_shared_write).");
  }
  if (bot.tools.workspaceTools !== false) {
    Object.assign(tools, workspaceAndIntegrationTools(bot));
    capabilities.push(
      "Analyze CSV spreadsheets (analyze_spreadsheet), inspect GitHub/local repos (github_inspect), write artifacts (write_artifact), and dispatch gated external actions (send_external_action).",
    );
  }
  if (bot.tools.codeMode) {
    const reachable = { ...tools };
    const codeMode = createCodeMode({ tools: reachable, timeout: 60_000 }, new QuickJsCodeModeTransport({ memoryLimitMb: 128 }));
    tools[CODE_MODE_TOOL] = codeMode.tool;
    instructions.push(codeMode.instructions);
    capabilities.push(
      `Run TypeScript with ${CODE_MODE_TOOL} when a question needs several tool calls, filtering, or exact arithmetic.`,
    );
  }
  if (bot.tools.browser && keys.browserbase()) {
    capabilities.push("Drive a real cloud browser with browser_* tools for interactive pages.");
  }
  return { tools, instructions, capabilities };
}

const READ_ONLY_VERB = /^(get|list|search|read|fetch|find|view|show|describe|lookup|query|inspect|analyze)(_|$)/;

export function toolCategory(toolName: string): ToolCategory | null {
  if (["web_search", "web_fetch", "read_page", "crawl_site", "ask_user", "analyze_spreadsheet", "github_inspect", "read_artifact", CODE_MODE_TOOL].includes(toolName)) {
    return "read";
  }
  if (toolName.startsWith("memory_") || toolName === "write_artifact") return "edit";
  if (toolName === "send_external_action") return "execute";
  if (toolName.startsWith("COMPOSIO_")) {
    return /SEARCH_TOOLS|GET_TOOL_SCHEMAS|MANAGE_CONNECTIONS/.test(toolName) ? "read" : "mcp";
  }
  if (toolName.startsWith("mcp_")) {
    const action = toolName.split("_").slice(2).join("_");
    return READ_ONLY_VERB.test(action) ? "read" : "mcp";
  }
  if (toolName.startsWith("browser_")) {
    return /snapshot|screenshot|scroll|wait|tabs|close|get_|read|extract|console/.test(toolName) ? "read" : "execute";
  }
  return "other";
}

function host(url: unknown): string {
  try {
    return new URL(String(url)).host.replace(/^www\./, "");
  } catch {
    return String(url ?? "");
  }
}

function composioAction(slug: string): string {
  const [app, ...rest] = String(slug).toLowerCase().split("_");
  return `${app.charAt(0).toUpperCase()}${app.slice(1)}: ${rest.join(" ")}`;
}

export function toolLabel(name: string, args: unknown): { label: string; detail?: string } {
  const a = (args ?? {}) as Record<string, unknown>;
  if (name.startsWith("COMPOSIO_")) {
    if (/SEARCH_TOOLS/.test(name)) {
      const queries = Array.isArray(a.queries) ? a.queries.map((q) => (q as { use_case?: string })?.use_case ?? q) : [];
      return { label: "Looked up app actions", detail: queries.map(String).join(", ") || undefined };
    }
    if (/MULTI_EXECUTE/.test(name)) {
      const runs = Array.isArray(a.tools) ? a.tools.map((t) => composioAction((t as { tool_slug?: string })?.tool_slug ?? "")) : [];
      return { label: "Used connected apps", detail: runs.join(", ") || undefined };
    }
    return { label: composioAction(name.replace(/^COMPOSIO_/, "")) };
  }
  if (name.startsWith("mcp_")) {
    const [, id, ...rest] = name.split("_");
    return { label: `${mcpServerNames.get(id) ?? "MCP"}: ${rest.join(" ")}` };
  }
  switch (name) {
    case "web_search":
      return { label: "Searched the web", detail: String(a.query ?? "") };
    case "web_fetch":
      return { label: "Fetched live page", detail: host(a.url) };
    case "read_page": {
      const urls = Array.isArray(a.urls) ? a.urls : [a.urls ?? a.url];
      return { label: "Read", detail: urls.map(host).join(", ") };
    }
    case "crawl_site":
      return { label: "Crawled", detail: host(a.url) };
    case "memory_add":
      return { label: "Saved to memory", detail: String(a.note ?? "") };
    case "memory_edit":
      return { label: "Updated memory" };
    case "memory_shared_write":
      return { label: "Saved shared memory", detail: String(a.scope ?? "") };
    case "analyze_spreadsheet":
      return { label: "Analyzed spreadsheet", detail: String(a.filePath ?? "meetuniversity_sales.csv") };
    case "github_inspect":
      return { label: "Inspected repository", detail: String(a.target ?? ".") };
    case "write_artifact":
      return { label: "Saved deliverable", detail: String(a.filename ?? "") };
    case "read_artifact":
      return { label: "Read deliverable", detail: String(a.filename ?? "") };
    case "send_external_action":
      return { label: `External: ${String(a.provider ?? "")} ${String(a.action ?? "")}`, detail: String(a.target ?? "") };
    case CODE_MODE_TOOL:
      return { label: "Ran code" };
    case "ask_user":
      return { label: "Asked you" };
    default:
      if (name.startsWith("browser_")) {
        const action = name.slice("browser_".length).replace(/_/g, " ");
        return { label: `Browser: ${action}`, detail: a.url ? host(a.url) : undefined };
      }
      return { label: name.replace(/_/g, " ") };
  }
}

export function toolSources(result: unknown): Source[] | undefined {
  const r = result as { results?: Array<{ title?: string; url?: string }>; url?: string; title?: string } | null;
  if (!r) return undefined;
  if (Array.isArray(r.results)) {
    const sources = r.results
      .filter((x) => typeof x?.url === "string")
      .map((x) => ({ title: x.title || host(x.url), url: x.url as string }));
    return sources.length ? sources.slice(0, 8) : undefined;
  }
  if (typeof r.url === "string") return [{ title: r.title || host(r.url), url: r.url }];
  return undefined;
}

export function toolPreview(result: unknown): string | undefined {
  if (result === undefined || result === null) return undefined;
  if (typeof result === "string") return result.slice(0, 600);
  const r = result as Record<string, unknown>;
  if (typeof r.markdownReport === "string" && r.markdownReport) return r.markdownReport.slice(0, 600);
  if (typeof r.summary === "string" && r.summary) return r.summary.slice(0, 600);
  if (typeof r.text === "string" && r.text) return r.text.slice(0, 600);
  if (typeof r.answer === "string" && r.answer) return r.answer.slice(0, 600);
  if (typeof r.error === "string") return r.error.slice(0, 600);
  if (typeof r.reason === "string") return r.reason.slice(0, 600);
  try {
    return JSON.stringify(result).slice(0, 600);
  } catch {
    return undefined;
  }
}
