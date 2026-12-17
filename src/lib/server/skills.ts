// Reusable Skills Ecosystem (Module F):
// Built-in business and engineering skills + dynamic matching for tasks and agents.
import { randomUUID } from "node:crypto";
import type { Skill, SkillInput } from "@/lib/shared/types";
import { deleteSkillRow, getSkill, listSkills, saveSkill } from "./db";
import { publish } from "./bus";

export const BUILTIN_SKILLS: Omit<Skill, "createdAt">[] = [
  {
    id: "market-research",
    name: "Market Research",
    category: "Intelligence",
    description: "Research industries, target segments, customer pain points, market sizing, and positioning with cited sources.",
    instructions:
      "Use web_search and web_fetch/read_page to gather verifiable evidence. Triangulate at least 3 sources, separate observed facts from estimates, and cite URLs.",
    requiredTools: ["web_search", "web_fetch"],
    outputTemplate: "### Market Overview\n### Customer Segments\n### Positioning & Opportunities\n### Sources",
    tags: ["market", "research", "industry", "customers", "positioning", "meetuniversity", "aspirations"],
    builtin: true,
  },
  {
    id: "competitor-analysis",
    name: "Competitor Analysis",
    category: "Intelligence",
    description: "Compare direct and indirect competitors across products, pricing, target audience, strengths, and gaps.",
    instructions:
      "Identify 4–6 direct and adjacent competitors. Build a structured Markdown comparison table (Product, Pricing, Target Customer, Differentiator, Weakness) and highlight strategic white spaces.",
    requiredTools: ["web_search", "web_fetch"],
    outputTemplate: "### Competitor Matrix\n| Competitor | Product | Pricing | Target | Positioning | Gap |\n### Strategic Opportunities",
    tags: ["competitor", "competitive", "landscape", "pricing", "benchmark", "monitoring"],
    builtin: true,
  },
  {
    id: "financial-modelling",
    name: "Financial Modelling",
    category: "Analytics",
    description: "Build unit economics, funnel revenue projections, CAC/LTV analysis, and sensitivity scenarios.",
    instructions:
      "State all assumptions explicitly, verify arithmetic via analyze_spreadsheet or execute_typescript, and present Base / Upside / Downside scenarios in Markdown tables.",
    requiredTools: ["analyze_spreadsheet", "execute_typescript"],
    outputTemplate: "### Key Assumptions\n### Revenue & Unit Economics Model\n### Sensitivity Scenarios",
    tags: ["financial", "revenue", "pricing", "roi", "unit economics", "forecast", "budget"],
    builtin: true,
  },
  {
    id: "presentation-creation",
    name: "Presentation Creation",
    category: "Communication",
    description: "Structure executive slide decks, stakeholder narratives, and pitch outlines with clear slide-by-slide takeaways.",
    instructions:
      "Organize into Title, Problem, Evidence, Solution, Execution Plan, and Next Steps. Write concise bullet points (max 5 per slide) and save the deck via write_artifact.",
    requiredTools: ["write_artifact"],
    outputTemplate: "## Slide 1: Executive Headline\n- Key takeaway\n- Supporting metric",
    tags: ["presentation", "deck", "slides", "pitch", "executive", "report"],
    builtin: true,
  },
  {
    id: "email-drafting",
    name: "Email Drafting",
    category: "Communication",
    description: "Draft high-converting outreach, partnership, lifecycle, and stakeholder emails tailored to audience persona.",
    instructions:
      "Lead with value, match the user's preferred tone from PREFERENCES.md, include a clear CTA, and pause for human approval before sending externally.",
    requiredTools: ["write_artifact", "send_external_action"],
    outputTemplate: "**Subject:** ...\n**Audience:** ...\n\nBody...\n\n**CTA:** ...",
    tags: ["email", "outreach", "newsletter", "lifecycle", "copy", "communication"],
    builtin: true,
  },
  {
    id: "code-review",
    name: "Code Review",
    category: "Engineering",
    description: "Inspect GitHub or local repositories for bugs, security risks, architecture bottlenecks, and prioritized fixes.",
    instructions:
      "Use github_inspect to read real repository files, dependencies, and open issues. Classify issues by severity (P0/P1/P2), cite exact file paths, and require approval before opening PRs or issues.",
    requiredTools: ["github_inspect", "write_artifact"],
    outputTemplate: "### Repository Health\n### Issues Found (P0/P1/P2)\n### Prioritized Development Plan\n### Proposed Patch Plan",
    tags: ["code", "github", "repo", "repository", "security", "architecture", "bug", "engineering", "development"],
    builtin: true,
  },
  {
    id: "data-analysis",
    name: "Data Analysis",
    category: "Analytics",
    description: "Parse CSV/tabular datasets, calculate conversion funnels, identify bottlenecks, and render visual charts.",
    instructions:
      "Always call analyze_spreadsheet on the actual dataset rather than guessing numbers. Report sample sizes, segment breakdowns, conversion bottlenecks, and ASCII/Markdown bar charts.",
    requiredTools: ["analyze_spreadsheet", "write_artifact"],
    outputTemplate: "### Dataset Summary\n### Funnel & Bottlenecks\n### Segment Breakdown\n### Visualisation\n### Recommendations",
    tags: ["data", "spreadsheet", "csv", "sales", "funnel", "conversion", "analytics", "metrics", "chart"],
    builtin: true,
  },
  {
    id: "lead-generation",
    name: "Lead Generation",
    category: "Growth",
    description: "Design ICP profiles, channel funnels, school/student acquisition playbooks, and lead-scoring criteria.",
    instructions:
      "Define Ideal Customer Profile, top acquisition channels, lead magnet concepts, qualification criteria, and measurable funnel targets.",
    requiredTools: ["web_search", "write_artifact"],
    outputTemplate: "### Target ICP\n### Channel Mix\n### Lead Capture & Qualification Funnel",
    tags: ["lead", "leads", "growth", "acquisition", "pipeline", "students", "schools", "partnerships"],
    builtin: true,
  },
  {
    id: "campaign-strategy",
    name: "Campaign Strategy",
    category: "Growth",
    description: "Plan multi-channel marketing campaigns, audience concern mapping, creative concepts, and 30-day calendars.",
    instructions:
      "Map audience pain points and objections, craft 3 distinct creative concepts, produce a full 30-day multi-channel content calendar table, and draft sample ad/post assets.",
    requiredTools: ["web_search", "write_artifact"],
    outputTemplate: "### Audience Concerns\n### Campaign Strategy & Concepts\n### 30-Day Content Calendar\n### Sample Assets",
    tags: ["campaign", "marketing", "class 11", "content calendar", "creative", "social", "aspirations"],
    builtin: true,
  },
  {
    id: "executive-synthesis",
    name: "Executive Synthesis",
    category: "Orchestration",
    description: "Synthesize parallel specialist findings into one cohesive, decision-ready business deliverable.",
    instructions:
      "Resolve contradictions across agent outputs, highlight confidence levels, list next actions with owners, and record key decisions to DECISIONS.md.",
    requiredTools: ["memory_shared_write", "write_artifact"],
    outputTemplate: "### Executive Summary\n### Integrated Findings\n### Action Plan & Owners",
    tags: ["summary", "consolidate", "deliverable", "plan", "chief", "strategy"],
    builtin: true,
  },
];

export async function seedBuiltinSkills(): Promise<void> {
  const existing = new Set((await listSkills()).map((s) => s.id));
  const now = new Date().toISOString();
  for (const s of BUILTIN_SKILLS) {
    if (!existing.has(s.id)) {
      await saveSkill({ ...s, createdAt: now });
    }
  }
}

export async function createOrUpdateSkill(input: SkillInput): Promise<Skill> {
  const id = (input.id || input.name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40) || randomUUID().slice(0, 8);
  const prev = await getSkill(id);
  const skill: Skill = {
    id,
    name: input.name.trim(),
    description: input.description.trim(),
    category: input.category.trim() || "Custom",
    instructions: input.instructions.trim(),
    requiredTools: input.requiredTools ?? [],
    outputTemplate: input.outputTemplate ?? "",
    tags: input.tags ?? [],
    builtin: prev?.builtin ?? false,
    createdAt: prev?.createdAt ?? new Date().toISOString(),
  };
  await saveSkill(skill);
  publish({ type: "skills-changed" });
  return skill;
}

export async function removeSkill(id: string): Promise<void> {
  await deleteSkillRow(id);
  publish({ type: "skills-changed" });
}

/** Dynamically match the most relevant skills for a task or prompt. */
export async function matchSkillsForTask(prompt: string, botSkillIds: string[] = [], limit = 3): Promise<Skill[]> {
  const all = await listSkills();
  const q = prompt.toLowerCase();
  const scored = all.map((skill) => {
    let score = botSkillIds.includes(skill.id) ? 3 : 0;
    if (q.includes(skill.name.toLowerCase())) score += 5;
    for (const tag of skill.tags) {
      if (q.includes(tag.toLowerCase())) score += 2;
    }
    return { skill, score };
  });
  return scored
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.skill);
}
