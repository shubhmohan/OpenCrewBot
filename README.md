<div align="center">

<img src="docs/logo.svg" alt="OpenCrewBot mascot" width="96" height="96">

# OpenCrewBot 2.0 — Autonomous AI Workforce

**Extended from [Studio1-OSS/OpenCrewBot](https://github.com/Studio1-OSS/OpenCrewBot) (MIT License © 2026 Studio1HQ).**

Turn a multi-bot chat app into an autonomous AI operating system with an Intelligent Chief of Staff, parallel DAG task execution, natural-language Dynamic Agent Factory, multi-scope Markdown memory with provenance, reusable skills, 3-tier human approval gates, live integrations, scheduled workflows, and multi-provider LLM routing.

</div>

---

## Key Capabilities (Modules A–J)

- **Module A — Intelligent Chief of Staff (`Atlas`):** Decomposes complex business goals into a multi-wave Task DAG, assigns specialists, runs independent tasks in parallel, monitors failures, and synthesizes one final deliverable.
- **Module B — Dynamic Agent Factory:** Create fully configured agents (name, role, persona, model, fallback, skills, tools, permissions, expected output, `MEMORY.md`) from natural language without editing source code.
- **Module C — Multi-Agent Collaboration Rooms:** 4 seeded rooms (*Studio*, *Market Intelligence Lab*, *Growth & Campaigns*, *Engineering War Room*) supporting parallel collaboration, peer verification, cycle/loop guards, and mid-run interruption adaptation.
- **Module D — Autonomous Task Execution Engine:** Visible task plans with Task IDs, dependencies, status, timestamps, retries, timeouts, cancellation, restart recovery, and persistent execution history.
- **Module E — Multi-Scope Persistent Memory:** Editable Markdown files for Agent `MEMORY.md`, Room memory, Project memory, `PREFERENCES.md`, `DECISIONS.md`, and `TASK_CONTEXT.md` with secret redaction and provenance tracking (what, when, why).
- **Module F — Reusable Skills & Workspace Tools:** 10 built-in skills (Market Research, Competitor Analysis, Financial Modelling, Presentation Creation, Email Drafting, Code Review, Data Analysis, Lead Generation, Campaign Strategy, Executive Synthesis) + live CSV/spreadsheet analyzer, GitHub/local repo inspector, live HTTP `web_fetch`, and artifact writer.
- **Module G — Three-Tier Approval & Audit Log:** `Ask First`, `Controlled Access`, and `Full Access` permission policies, **Approval Centre** previews, strict rejection blocking (rejected actions never execute), and immutable SQLite audit logs.
- **Module H — Integrations (Live vs. Simulated):** Live Workspace Data Engine, GitHub & Local Repo Inspector, and Direct HTTP Web Fetch out of the box, plus Slack/Gmail/Notion/Composio/MCP/Tavily/Browserbase with clear **LIVE** vs **SIMULATED** status badges.
- **Module I — Scheduled AI Workflows:** Cron/interval scheduling, manual Run Now, pause/resume, run history, and failure reporting.
- **Module J — Multi-Model Intelligence:** Nebius Token Factory, OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, Local Ollama/vLLM endpoints, task-based routing, fallback models, and persistent Token & Cost Ledger.

See [docs/ARCHITECTURE_AND_AUDIT.md](docs/ARCHITECTURE_AND_AUDIT.md) for the full architecture, original-vs-2.0 feature audit, live-vs-simulated matrix, and cost breakdown.

---

## Quick Start

**Requirements:** Node.js `>= 22.13` and `pnpm`.

```sh
pnpm install
cp .env.example .env   # optional — works out of the box in Mock Mode with real local tools
pnpm dev
```

Open **http://localhost:3000**.

To run the production build and full automated E2E verification suite (including all 7 MeetUniversity business demonstrations, restart persistence, failure recovery, and approval rejection):

```sh
pnpm exec next typegen
pnpm exec tsc --noEmit
pnpm lint
pnpm build
pnpm test
```

---

## 7 MeetUniversity Business Demonstrations

Sample dataset included at `demo-data/meetuniversity_sales.csv`.

1. **Market Intelligence:** Open **Tasks** or **Market Intelligence Lab** and run the MeetUniversity competitor landscape prompt to generate a multi-agent parallel research matrix and consolidated report.
2. **Marketing Campaign:** Run the **Class 11 Aspirations** campaign prompt to produce audience research, creative concepts, a 30-day content calendar, and downloadable artifact in **Live/Cost**.
3. **Business Analysis:** Ask **Ledger** or **Tasks** to analyze the MeetUniversity sales spreadsheet — parses `meetuniversity_sales.csv` live to compute win rates, segment revenue, bottlenecks, and visual charts.
4. **Development Team:** Ask **Forge** or **Engineering War Room** to inspect `Studio1-OSS/OpenCrewBot` (or `.`) for P0/P1/P2 technical issues, a prioritized dev plan, and a gated approval request before external repo actions.
5. **Autonomous Routine:** Open **Schedules** and click **Run Now** on *MeetUniversity Weekly Competitor Monitor* to view execution history and the generated report.
6. **Persistent & Editable Memory:** Open **Memory**, edit an agent's `MEMORY.md` or `PREFERENCES.md`, restart the server, and verify the agent adapts to the updated memory.
7. **Human Intervention (Approval Rejection):** Open **Approvals**, queue an external Slack/GitHub/Gmail action, click **Reject**, and inspect the **Audit Log** confirming `executed: false`.

---

## License

Preserves the original [MIT License](LICENSE) © 2026 Studio1HQ.
