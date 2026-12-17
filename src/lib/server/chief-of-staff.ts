// Module A: Intelligent Chief of Staff
// Decomposes complex natural-language requests into a multi-agent TaskPlan DAG,
// matches capabilities & skills, dispatches parallel/dependent tasks via the
// execution engine, and consolidates outputs into one final business deliverable.
import { Agent } from "@mastra/core/agent";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Bot, ChatMessage, ConversationId, TaskNode, TaskPlan } from "@/lib/shared/types";
import { publish } from "./bus";
import { isMock } from "./config";
import { listBots, saveMessage, saveTaskPlan } from "./db";
import { executeTaskPlan } from "./execution-engine";
import { appendScopedMemory } from "./memory-files";
import { resolveModelRoute, tunedProviderOptions } from "./models";
import { matchSkillsForTask } from "./skills";

const PlannedNodeSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  assignedHandleOrRole: z.string(),
  dependsOn: z.array(z.string()).default([]),
  parallelGroup: z.number().int().default(1),
  complexity: z.enum(["fast", "balanced", "strong", "code"]).default("balanced"),
  requiresApproval: z.boolean().default(false),
});

const PlanDraftSchema = z.object({
  title: z.string(),
  tasks: z.array(PlannedNodeSchema).min(2).max(8),
});

function pickAgentByCapability(bots: Bot[], hint: string, fallback: Bot): Bot {
  const q = hint.toLowerCase();
  const exact = bots.find((b) => b.handle === q || b.name.toLowerCase() === q);
  if (exact) return exact;
  const scored = bots.map((b) => {
    const hay = `${b.name} ${b.title} ${b.description} ${b.skills.join(" ")}`.toLowerCase();
    let score = 0;
    for (const token of q.split(/[^a-z0-9]+/).filter((w) => w.length > 2)) {
      if (hay.includes(token)) score += 2;
    }
    return { b, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.score > 0 ? scored[0].b : fallback;
}

function deterministicDecompose(goal: string, bots: Bot[], chief: Bot): Array<z.infer<typeof PlannedNodeSchema>> {
  const q = goal.toLowerCase();
  const byRole = (pattern: RegExp) => bots.find((b) => pattern.test(`${b.name} ${b.title} ${b.description}`)) ?? chief;

  const scout = byRole(/scout|research|intelligence/i);
  const prism = byRole(/prism|competitor/i);
  const quill = byRole(/quill|writing|marketing|campaign/i);
  const pulse = byRole(/pulse|growth|lead/i);
  const ledger = byRole(/ledger|financial|business|data|analyst/i);
  const forge = byRole(/forge|engineer|code|dev/i);
  const sentinel = byRole(/sentinel|qa|verif/i);

  const tasks: Array<z.infer<typeof PlannedNodeSchema>> = [];

  if (/\b(campaign|marketing|class 11|30-day|content calendar)\b/i.test(q)) {
    tasks.push(
      {
        id: "t1",
        title: "Research Class 11 Student & Parent Audience",
        description: `Analyze Class 11 career discovery concerns, objections, and triggers for MeetUniversity Aspirations: ${goal}`,
        assignedHandleOrRole: scout.handle,
        dependsOn: [],
        parallelGroup: 1,
        complexity: "balanced",
        requiresApproval: false,
      },
      {
        id: "t2",
        title: "Design Growth Funnel & Lead Magnets",
        description: `Define acquisition channels and lead-capture funnel for Class 11 students: ${goal}`,
        assignedHandleOrRole: pulse.handle,
        dependsOn: [],
        parallelGroup: 1,
        complexity: "balanced",
        requiresApproval: false,
      },
      {
        id: "t3",
        title: "Draft Creative Concepts, 30-Day Calendar & Assets",
        description: `Build campaign strategy, 3 creative concepts, 30-day content calendar, and sample copy using audience research.`,
        assignedHandleOrRole: quill.handle,
        dependsOn: ["t1", "t2"],
        parallelGroup: 2,
        complexity: "strong",
        requiresApproval: false,
      },
    );
  } else if (/\b(competitor|competitive|market research|market intelligence|landscape|meetuniversity\.com|positioning)\b/i.test(q)) {
    tasks.push(
      {
        id: "t1",
        title: "Research MeetUniversity Product Lines & Positioning",
        description: `Fetch https://www.meetuniversity.com/ and document Aspirations, Study Abroad, and School Partnerships for: ${goal}`,
        assignedHandleOrRole: scout.handle,
        dependsOn: [],
        parallelGroup: 1,
        complexity: "balanced",
        requiresApproval: false,
      },
      {
        id: "t2",
        title: "Benchmark Direct & Indirect Competitors",
        description: `Analyze competing platforms, pricing, target customers, and white-space opportunities for: ${goal}`,
        assignedHandleOrRole: prism.handle,
        dependsOn: [],
        parallelGroup: 1,
        complexity: "strong",
        requiresApproval: false,
      },
      {
        id: "t3",
        title: "Verify Findings & Challenge Assumptions",
        description: "Cross-check research evidence, pricing accuracy, and positioning claims.",
        assignedHandleOrRole: sentinel.handle,
        dependsOn: ["t1", "t2"],
        parallelGroup: 2,
        complexity: "fast",
        requiresApproval: false,
      },
    );
  } else if (/\b(spreadsheet|csv|sales|bottleneck|conversion|segment)\b/i.test(q)) {
    tasks.push(
      {
        id: "t1",
        title: "Analyze Sales Spreadsheet & Funnel Metrics",
        description: `Run analyze_spreadsheet on meetuniversity_sales.csv to compute win rates, segment revenue, and bottlenecks for: ${goal}`,
        assignedHandleOrRole: ledger.handle,
        dependsOn: [],
        parallelGroup: 1,
        complexity: "strong",
        requiresApproval: false,
      },
      {
        id: "t2",
        title: "Recommend Channel & Conversion Interventions",
        description: "Translate conversion bottlenecks into prioritized GTM and counselor-ops recommendations.",
        assignedHandleOrRole: pulse.handle,
        dependsOn: ["t1"],
        parallelGroup: 2,
        complexity: "balanced",
        requiresApproval: false,
      },
    );
  } else if (/github|repo|repository|technical issue|code|development plan/i.test(q)) {
    tasks.push(
      {
        id: "t1",
        title: "Inspect Repository Structure, Dependencies & Issues",
        description: `Run github_inspect on target repository and catalog P0/P1/P2 technical issues: ${goal}`,
        assignedHandleOrRole: forge.handle,
        dependsOn: [],
        parallelGroup: 1,
        complexity: "code",
        requiresApproval: false,
      },
      {
        id: "t2",
        title: "Verify Architecture Risks & Prioritize Dev Plan",
        description: "Review proposed fixes, security implications, and acceptance tests.",
        assignedHandleOrRole: sentinel.handle,
        dependsOn: ["t1"],
        parallelGroup: 2,
        complexity: "balanced",
        requiresApproval: false,
      },
      {
        id: "t3",
        title: "Request Human Approval for Proposed External Repo Action",
        description: "Prepare gated GitHub issue/PR action requiring explicit human approval before execution.",
        assignedHandleOrRole: forge.handle,
        dependsOn: ["t2"],
        parallelGroup: 3,
        complexity: "fast",
        requiresApproval: true,
      },
    );
  } else {
    tasks.push(
      {
        id: "t1",
        title: "Research & Gather Primary Evidence",
        description: `Investigate context, sources, and workspace data for: ${goal}`,
        assignedHandleOrRole: scout.handle,
        dependsOn: [],
        parallelGroup: 1,
        complexity: "balanced",
        requiresApproval: false,
      },
      {
        id: "t2",
        title: "Analyze Metrics & Domain Risks",
        description: `Evaluate business impact, quantitative metrics, and feasibility for: ${goal}`,
        assignedHandleOrRole: ledger.handle,
        dependsOn: [],
        parallelGroup: 1,
        complexity: "strong",
        requiresApproval: false,
      },
      {
        id: "t3",
        title: "Draft Structured Deliverable",
        description: `Produce clear stakeholder output and verification check for: ${goal}`,
        assignedHandleOrRole: quill.handle,
        dependsOn: ["t1", "t2"],
        parallelGroup: 2,
        complexity: "balanced",
        requiresApproval: /\b(send|post|slack|gmail|email|notion|publish|create issue)\b/i.test(q),
      },
    );
  }

  tasks.push({
    id: `t${tasks.length + 1}`,
    title: "Consolidate Final Executive Deliverable",
    description: `Synthesize all verified agent outputs into one cohesive business deliverable for: ${goal}`,
    assignedHandleOrRole: chief.handle,
    dependsOn: [tasks[tasks.length - 1].id],
    parallelGroup: Math.max(...tasks.map((t) => t.parallelGroup)) + 1,
    complexity: "strong",
    requiresApproval: false,
  });

  return tasks;
}

export async function createPlanFromGoal(input: {
  conversationId: ConversationId;
  goal: string;
  chiefBotId?: string;
  maxRetries?: number;
  timeoutMs?: number;
}): Promise<TaskPlan> {
  const bots = await listBots();
  if (!bots.length) throw new Error("No agents configured.");
  const chief =
    (input.chiefBotId ? bots.find((b) => b.id === input.chiefBotId) : undefined) ??
    bots.find((b) => /atlas|chief|lead|plan/i.test(`${b.name} ${b.title}`)) ??
    bots[0];

  let draftTitle = input.goal.slice(0, 80);
  let draftNodes: Array<z.output<typeof PlannedNodeSchema>> = deterministicDecompose(input.goal, bots, chief);

  if (!isMock()) {
    try {
      const route = resolveModelRoute(chief, "fast");
      if (!route.isMock) {
        const roster = bots.map((b) => `- @${b.handle} (${b.name}, ${b.title}): ${b.description}`).join("\n");
        const planner = new Agent({
          id: `chief-planner-${chief.id}`,
          name: chief.name,
          instructions:
            "You are the Chief of Staff. Decompose the complex business goal into a DAG of 3–6 specialized tasks. Mark independent tasks with empty dependsOn and the same parallelGroup so they run in parallel. End with a consolidation task assigned to yourself.",
          model: route.mastraSpec as never,
        });
        const res = await planner.generate(
          `Available agents:\n${roster}\n\nGoal: ${input.goal}`,
          {
            structuredOutput: { schema: PlanDraftSchema },
            abortSignal: AbortSignal.timeout(12_000),
            modelSettings: { temperature: 0.1 },
            providerOptions: tunedProviderOptions("fast") as never,
          },
        );
        if (res.object) {
          draftTitle = res.object.title;
          draftNodes = res.object.tasks.map((t) => ({
            ...t,
            dependsOn: t.dependsOn ?? [],
            parallelGroup: t.parallelGroup ?? 1,
            complexity: t.complexity ?? "balanced",
            requiresApproval: t.requiresApproval ?? false,
          }));
        }
      }
    } catch {
      // Deterministic decomposition guarantees reliable planning even if structured LLM call fails
    }
  }

  const planId = randomUUID().slice(0, 10);
  const now = new Date().toISOString();
  const idMap = new Map<string, string>();
  draftNodes.forEach((n, idx) => idMap.set(n.id, `${planId}-t${idx + 1}`));

  const tasks: TaskNode[] = await Promise.all(
    draftNodes.map(async (n, idx) => {
      const assigned = pickAgentByCapability(bots, n.assignedHandleOrRole, chief);
      const matched = await matchSkillsForTask(`${n.title} ${n.description}`, assigned.skills, 2);
      return {
        id: idMap.get(n.id) ?? `${planId}-t${idx + 1}`,
        planId,
        title: n.title,
        description: n.description,
        assignedBotId: assigned.id,
        assignedBotName: assigned.name,
        dependsOn: n.dependsOn.map((d) => idMap.get(d)).filter((d): d is string => Boolean(d)),
        parallelGroup: n.parallelGroup,
        complexity: n.complexity,
        status: "pending",
        attempts: 0,
        maxRetries: input.maxRetries ?? 1,
        timeoutMs: input.timeoutMs ?? 45_000,
        requiresApproval: n.requiresApproval,
        skillsUsed: matched.map((s) => s.id),
        notes: [],
      };
    }),
  );

  const plan: TaskPlan = {
    id: planId,
    conversationId: input.conversationId,
    title: draftTitle,
    goal: input.goal,
    chiefBotId: chief.id,
    status: "planning",
    createdAt: now,
    updatedAt: now,
    totalTokens: 0,
    totalCostUsd: 0,
    handoffCount: 0,
    maxHandoffs: 10,
    tasks,
  };

  await saveTaskPlan(plan);
  publish({ type: "tasks-changed", planId });
  return plan;
}

export async function runChiefOfStaffGoal(input: {
  conversationId: ConversationId;
  goal: string;
  chiefBotId?: string;
  postToTranscript?: boolean;
  waitForCompletion?: boolean;
}): Promise<TaskPlan> {
  const plan = await createPlanFromGoal(input);
  const bots = await listBots();
  const chief = bots.find((b) => b.id === plan.chiefBotId) ?? bots[0];

  if (input.postToTranscript !== false) {
    const planSummary = [
      `### Chief of Staff Task Plan (\`${plan.id}\`)`,
      `**Goal:** ${plan.goal}`,
      "",
      "| Task | Agent | Dependencies | Parallel Wave |",
      "| --- | --- | --- | :---: |",
      ...plan.tasks.map(
        (t) =>
          `| **${t.title}** (\`${t.id}\`) | ${t.assignedBotName} | ${t.dependsOn.length ? t.dependsOn.join(", ") : "none"} | Wave ${t.parallelGroup} |`,
      ),
      "",
      "_Executing independent tasks in parallel. Live progress is also visible in the **Tasks** dashboard._",
    ].join("\n");

    const planMsg: ChatMessage = {
      id: randomUUID(),
      conversationId: input.conversationId,
      role: "bot",
      botId: chief?.id,
      createdAt: new Date().toISOString(),
      status: "done",
      parts: [{ kind: "text", text: planSummary }],
      route: { by: "chief_of_staff", planId: plan.id },
    };
    await saveMessage(planMsg);
    publish({ type: "message", message: planMsg });
  }

  const runPromise = executeTaskPlan(plan.id).then(async (finished) => {
    appendScopedMemory("decisions", `Chief of Staff completed "${finished.title}" -> status: ${finished.status}.`, {
      why: "Autonomous workforce execution",
      source: "chief_of_staff",
      authorBotId: chief?.id,
    });

    if (input.postToTranscript !== false && finished.finalDeliverable) {
      const deliverableMsg: ChatMessage = {
        id: randomUUID(),
        conversationId: input.conversationId,
        role: "bot",
        botId: chief?.id,
        createdAt: new Date().toISOString(),
        status: finished.status === "failed" ? "error" : "done",
        parts: [{ kind: "text", text: finished.finalDeliverable }],
        route: { by: "chief_of_staff", planId: finished.id },
        usage: { input: finished.totalTokens, output: 0, costUsd: finished.totalCostUsd },
      };
      await saveMessage(deliverableMsg);
      publish({ type: "message", message: deliverableMsg });
    }
    return finished;
  });

  if (input.waitForCompletion) return runPromise;
  void runPromise.catch(() => {});
  return plan;
}
