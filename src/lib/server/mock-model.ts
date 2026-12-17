// Intelligent Mock Model (used when no live LLM provider key is configured):
// Streams realistic replies and exercises real tools (memory_add, web_fetch,
// web_search, analyze_spreadsheet, github_inspect, ask_user, browser_goto,
// send_external_action) and reads the bot's actual MEMORY.md + shared memory.
import { MastraLanguageModelV2Mock } from "@mastra/core/test-utils/llm-mock";
import { memoryForPrompt, sharedMemoryForPrompt } from "./memory-files";

type Part = Record<string, unknown>;
type PromptMessage = { role: string; content: unknown };

function lastUserText(prompt: PromptMessage[]): string {
  for (let i = prompt.length - 1; i >= 0; i--) {
    const m = prompt[i];
    if (m.role !== "user") continue;
    if (typeof m.content === "string") return m.content;
    if (Array.isArray(m.content)) {
      return m.content
        .filter((p: { type?: string }) => p.type === "text")
        .map((p: { text?: string }) => p.text ?? "")
        .join("\n");
    }
  }
  return "";
}

function streamOf(parts: Part[], delayMs = 15): ReadableStream<Part> {
  return new ReadableStream({
    async start(controller) {
      for (const part of parts) {
        controller.enqueue(part);
        if (part.type === "text-delta") await new Promise((r) => setTimeout(r, delayMs));
      }
      controller.close();
    },
  });
}

function textParts(text: string): Part[] {
  const words = text.match(/\S+\s*/g) ?? [text];
  return [
    { type: "text-start", id: "t" },
    ...words.map((delta) => ({ type: "text-delta", id: "t", delta })),
    { type: "text-end", id: "t" },
  ];
}

const usage = { inputTokens: 180, outputTokens: 95, totalTokens: 275 };

export function createMockModel(botName: string, botId?: string) {
  return new MastraLanguageModelV2Mock({
    provider: "mock",
    modelId: "mock/opencrewbot-2.0-sim",
    doStream: (async (options: { prompt: unknown; tools?: Array<{ name: string }> }) => {
      const prompt = options.prompt as PromptMessage[];
      const tools = new Set((options.tools ?? []).map((t) => t.name));
      const last = prompt[prompt.length - 1];
      const start = [{ type: "stream-start", warnings: [] }];

      if (last?.role === "tool") {
        const output = (last.content as Array<{ output?: { value?: unknown }; toolName?: string }>)?.[0];
        const value = output?.output && typeof output.output === "object" && "value" in output.output ? output.output.value : output?.output;
        const content = value && typeof value === "object" && "content" in value ? (value as { content: unknown }).content : value;
        const obj = content && typeof content === "object" ? (content as Record<string, unknown>) : null;
        const formatted =
          obj && typeof obj.markdownReport === "string"
            ? obj.markdownReport
            : obj && typeof obj.summary === "string"
              ? obj.summary
              : obj && typeof obj.text === "string"
                ? `### Live Fetch: ${String(obj.title ?? obj.url ?? "")}\n${obj.text.slice(0, 700)}`
                : JSON.stringify(content ?? "", null, 2).slice(0, 700);

        return {
          stream: streamOf([
            ...start,
            ...textParts(`${formatted}\n\n*(Executed real workspace tool via Mock Model mode — no live LLM key configured.)*`),
            { type: "finish", finishReason: "stop", usage },
          ]),
        };
      }

      const toolCall = (toolName: string, input: unknown) => ({
        stream: streamOf([
          ...start,
          { type: "tool-call", toolCallId: `mock-${Date.now()}`, toolName, input: JSON.stringify(input) },
          { type: "finish", finishReason: "tool-calls", usage },
        ]),
      });

      const lines = lastUserText(prompt).split("\n").filter(Boolean);
      const personLine = lines.filter((l) => l.startsWith("Person: ")).pop();
      const said = personLine ? personLine.slice("Person: ".length) : (lines.pop() ?? "");

      const remember = said.match(/(?:remember|prefer|always use|keep in mind)(?: that)?\s+(.+)/i);
      if (remember && tools.has("memory_add")) {
        return toolCall("memory_add", { note: remember[1].trim(), section: "User Preferences", why: "Explicit user preference" });
      }
      if (/\bask me\b/i.test(said) && tools.has("ask_user")) {
        return toolCall("ask_user", {
          question: "Which MeetUniversity product line should we prioritize first?",
          options: [
            { label: "Aspirations", description: "Class 11–12 student career discovery" },
            { label: "Study Abroad", description: "UG & PG university applications" },
            { label: "School Partnerships", description: "B2B private school contracts" },
          ],
        });
      }
      if (/\b(spreadsheet|csv|sales|funnel|bottleneck|conversion)\b/i.test(said) && tools.has("analyze_spreadsheet")) {
        return toolCall("analyze_spreadsheet", {});
      }
      const ghMatch = said.match(/(?:github\.com\/|repo(?:sitory)?\s+)([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/i);
      if ((ghMatch || /\b(inspect|review)\b.*\b(repo|github|codebase)\b/i.test(said)) && tools.has("github_inspect")) {
        return toolCall("github_inspect", { target: ghMatch ? ghMatch[1] : "." });
      }
      if (/\b(send|post|email|notify|slack|notion|create issue)\b/i.test(said) && tools.has("send_external_action")) {
        const provider = /slack/i.test(said) ? "slack" : /notion/i.test(said) ? "notion" : /github|issue/i.test(said) ? "github" : "gmail";
        return toolCall("send_external_action", {
          provider,
          action: provider === "github" ? "create_issue" : "send_message",
          target: provider === "slack" ? "#growth-team" : provider === "github" ? "Studio1-OSS/OpenCrewBot" : "team@meetuniversity.com",
          payload: { text: said.slice(0, 240) },
        });
      }
      const url = said.match(/\bopen (https?:\/\/\S+)/i);
      if (url && tools.has("browser_goto")) return toolCall("browser_goto", { url: url[1] });
      const fetchUrl = said.match(/\b(?:fetch|read|visit|check)\s+(https?:\/\/\S+)/i);
      if (fetchUrl && tools.has("web_fetch")) return toolCall("web_fetch", { url: fetchUrl[1] });
      const search = said.match(/(?:search|look up|find)\s+(?:for\s+)?(.+)/i);
      if (search && tools.has("web_search")) return toolCall("web_search", { query: search[1], maxResults: 3 });

      // Recall real MEMORY.md + shared memory so Memory persistence & edits reflect immediately!
      const ownMem = botId ? memoryForPrompt(botId).text : "";
      const sharedMem = sharedMemoryForPrompt();
      const ownLines = ownMem.split("\n").filter((l) => l.trim().startsWith("- ")).slice(-5);
      const sharedLines = sharedMem.split("\n").filter((l) => l.trim().startsWith("- ")).slice(-4);
      const memLines = [...ownLines, ...sharedLines];

      const memoryBlock = memLines.length
        ? `\n\n**Active Memory Applied:**\n${memLines.join("\n")}`
        : "";

      const reply =
        `**${botName}** *(Mock Model — real memory, tools & orchestration active)*\n\n` +
        `Received: "${said.slice(0, 220)}"` +
        memoryBlock +
        `\n\nTip: Use the **Task Execution / Chief of Staff** runner or ask in a room for full multi-agent parallel orchestration, or try \`analyze the sales spreadsheet\`, \`inspect github repo Studio1-OSS/OpenCrewBot\`, \`remember that I prefer bullet points\`, or \`send a slack update\`.`;

      return { stream: streamOf([...start, ...textParts(reply), { type: "finish", finishReason: "stop", usage }]) };
    }) as never,
  });
}
