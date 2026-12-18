// Module B: Dynamic Agent Factory
// Creates specialized agents from natural-language descriptions without editing source code.
import { Agent } from "@mastra/core/agent";
import { z } from "zod";
import type { ApprovalMode, Bot, BotInput, TaskComplexity } from "@/lib/shared/types";
import { isMock } from "./config";
import { listBots } from "./db";
import { resolveModelRoute, selectModelForComplexity } from "./models";
import { matchSkillsForTask } from "./skills";
import { createBot } from "./service";

const COLORS = ["#3b82f6", "#f59e0b", "#ec4899", "#22c55e", "#8b5cf6", "#14b8a6", "#ef4444", "#eab308"];
const EMOJIS = ["🧠", "📊", "🚀", "🔍", "🛡️", "📣", "⚙️", "💼"];

const GeneratedSpecSchema = z.object({
  name: z.string().min(2).max(40),
  title: z.string().min(2).max(40),
  description: z.string().min(5).max(300),
  instructions: z.string().min(10).max(4000),
  emoji: z.string().optional(),
  complexity: z.enum(["fast", "balanced", "strong", "code"]).default("balanced"),
  approval: z.enum(["ask", "controlled", "full"]).default("controlled"),
  expectedOutput: z.string().default("Structured Markdown report with executive summary, evidence table, and next actions."),
  tools: z.object({
    webSearch: z.boolean().default(true),
    memory: z.boolean().default(true),
    codeMode: z.boolean().default(false),
    browser: z.boolean().default(false),
    askUser: z.boolean().default(true),
    workspaceTools: z.boolean().default(true),
  }),
});

function inferSpecFromPrompt(prompt: string): z.infer<typeof GeneratedSpecSchema> {
  const lower = prompt.toLowerCase();
  const namedMatch = prompt.match(/(?:named|called)\s+["']?([A-Z][a-zA-Z0-9_-]{1,24})["']?/i);

  let role = "Specialist";
  let defaultName = "Nova";
  let emoji = EMOJIS[Math.floor(Math.random() * EMOJIS.length)];
  let complexity: TaskComplexity = "balanced";

  if (/financ|revenue|pricing|budget|unit economics/i.test(lower)) {
    role = "Financial Strategist";
    defaultName = "Sterling";
    emoji = "💹";
    complexity = "strong";
  } else if (/market|competitor|research|intelligence/i.test(lower)) {
    role = "Market Intelligence";
    defaultName = "Beacon";
    emoji = "📡";
  } else if (/campaign|marketing|social|content|growth|class 11|lead/i.test(lower)) {
    role = "Growth Strategist";
    defaultName = "Spark";
    emoji = "📣";
  } else if (/code|github|dev|engineer|security|review/i.test(lower)) {
    role = "Staff Engineer";
    defaultName = "Cipher";
    emoji = "🛠️";
    complexity = "code";
  } else if (/data|csv|spreadsheet|funnel|analytics/i.test(lower)) {
    role = "Data Analyst";
    defaultName = "Metric";
    emoji = "📊";
  } else if (/email|outreach|sales|partnership|school/i.test(lower)) {
    role = "Partnerships Lead";
    defaultName = "Bridge";
    emoji = "🤝";
  }

  let approval: ApprovalMode = "controlled";
  if (/full\s*access|autonomous/i.test(lower)) approval = "full";
  else if (/ask\s*first|strict|manual\s*approval/i.test(lower)) approval = "ask";

  const expectedOutput = /json/i.test(lower)
    ? "Structured JSON summary followed by concise Markdown recommendations."
    : /table|calendar/i.test(lower)
      ? "Markdown comparison/calendar table with actionable takeaways."
      : "Executive summary, evidence-backed findings, Markdown tables, and prioritized next steps.";

  return {
    name: namedMatch ? namedMatch[1] : defaultName,
    title: role,
    description: `Dynamically generated ${role} built from: ${prompt.trim().slice(0, 180)}`,
    instructions: [
      `Role directive: ${prompt.trim()}`,
      "Always inspect available tools, shared project memory, and individual MEMORY.md before answering.",
      "Cite sources/metrics directly from tool output and never fabricate external execution.",
    ].join("\n"),
    emoji,
    complexity,
    approval,
    expectedOutput,
    tools: {
      webSearch: !/no web/i.test(lower),
      memory: true,
      codeMode: /code|math|calculate|typescript|data/i.test(lower),
      browser: /browser|playwright/i.test(lower),
      askUser: true,
      workspaceTools: true,
    },
  };
}

export async function createAgentFromPrompt(prompt: string): Promise<Bot> {
  const cleanPrompt = prompt.trim();
  if (!cleanPrompt) throw new Error("Provide a natural-language description for the agent.");

  let spec: z.output<typeof GeneratedSpecSchema> = inferSpecFromPrompt(cleanPrompt);

  // If a live LLM provider is available, refine the agent spec via structured output
  if (!isMock()) {
    try {
      const existing = await listBots();
      const chief = existing[0];
      const route = chief ? resolveModelRoute(chief, "balanced") : null;
      if (route && !route.isMock) {
        const factoryAgent = new Agent({
          id: "agent-factory",
          name: "Agent Factory",
          instructions:
            "Generate a specialized AI workforce agent specification from the user's request. Return valid JSON matching the schema.",
          model: route.mastraSpec as never,
        });
        const res = await factoryAgent.generate(
          `Create an agent from this request:\n"${cleanPrompt}"`,
          { structuredOutput: { schema: GeneratedSpecSchema } },
        );
        if (res.object) {
          spec = {
            ...spec,
            ...res.object,
            tools: { ...spec.tools, ...res.object.tools },
          };
        }
      }
    } catch {
      // Fall back cleanly to deterministic spec extraction
    }
  }

  const matchedSkills = await matchSkillsForTask(cleanPrompt, [], 3);
  const modelOption = await selectModelForComplexity(spec.complexity);
  const fallbackOption = await selectModelForComplexity("fast");
  const existingBots = await listBots();
  const baseName = spec.name;
  let uniqueName = baseName;
  for (let i = 2; existingBots.some((b) => b.name.toLowerCase() === uniqueName.toLowerCase()); i++) {
    uniqueName = `${baseName} ${i}`;
  }

  const input: BotInput = {
    name: uniqueName,
    title: spec.title,
    description: spec.description,
    instructions: spec.instructions,
    emoji: spec.emoji || EMOJIS[existingBots.length % EMOJIS.length],
    color: COLORS[existingBots.length % COLORS.length],
    model: modelOption.id,
    provider: modelOption.providerId,
    fallbackModel: fallbackOption.id,
    tools: spec.tools,
    skills: matchedSkills.map((s) => s.id),
    expectedOutput: spec.expectedOutput,
    approval: spec.approval,
    controlledLimits: {
      maxToolCallsPerTurn: 6,
      allowReadTools: true,
      allowMemoryWrites: true,
      allowWorkspaceWrites: true,
      allowExternalWrites: spec.approval === "full",
    },
    createdBy: "factory",
    pinned: false,
  };

  return createBot(input);
}
