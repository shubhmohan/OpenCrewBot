# OpenCrewBot 2.0 — Architecture, Feature Audit & Live-vs-Simulated Matrix

> Built upon [Studio1-OSS/OpenCrewBot](https://github.com/Studio1-OSS/OpenCrewBot) (MIT License © 2026 Studio1HQ).  
> All original MIT attribution and core Mastra + Next.js + LibSQL architecture are preserved and substantially extended.

---

## 1. Feature Audit: Original OpenCrewBot vs. OpenCrewBot 2.0

| Area | Original OpenCrewBot (v0.1.0) | OpenCrewBot 2.0 (Extended) |
| --- | --- | --- |
| **Orchestration (Module A)** | Sequential room `@mention` handoff (`MAX_HANDOFF_DEPTH = 2`), Jev/lead single-turn routing | **Intelligent Chief of Staff** (`src/lib/server/chief-of-staff.ts`): decomposes natural-language goals into multi-wave DAG task plans, matches capabilities/skills, runs parallel waves, monitors failures, and consolidates final deliverables |
| **Agent Creation (Module B)** | 3 seeded bots (`Scout`, `Quill`, `Atlas`), manual form creation only | **8 seeded specialists** + **Natural-Language Dynamic Agent Factory** (`src/lib/server/agent-factory.ts`, `/api/bots/factory`) generating name, role, persona, model, skills, permissions, expected output, and `MEMORY.md` without code edits |
| **Collaboration (Module C)** | 1 seeded room (`Studio`), basic catch-up prompt | **4 seeded collaboration rooms** (`Studio`, `Market Intelligence Lab`, `Growth & Campaigns`, `Engineering War Room`), parallel `@everyone` turns, cycle/edge-pair loop guards, and mid-run interruption adaptation |
| **Task Execution (Module D)** | Mastra built-in `task_*` / `submit_plan` disabled; no execution engine | **Autonomous Task Execution Engine** (`src/lib/server/execution-engine.ts`): visible DAG plans, task IDs, dependencies, parallel groups, timestamps, retries, timeouts, cancellation, restart recovery (`recoverInterruptedPlansOnBoot`), and persistent execution history |
| **Memory (Module E)** | Per-bot `MEMORY.md` only, no provenance | **Multi-Scope Markdown Memory** (`src/lib/server/memory-files.ts`): Agent `MEMORY.md`, Room memory, Project memory, `PREFERENCES.md`, `DECISIONS.md`, `TASK_CONTEXT.md`, UI **Memory Manager**, secret redaction, and SQLite **Memory Provenance** (what, when, why, source) |
| **Skills & Tools (Module F)** | 5 basic tool toggles | **10+ Reusable Skills** (`src/lib/server/skills.ts`) with dynamic task matching + real local/live workspace tools (`analyze_spreadsheet`, `github_inspect`, `web_fetch`, `write_artifact`, `read_artifact`, `send_external_action`) |
| **Permissions & Safety (Module G)** | Binary `"ask" \| "full"` mode for browser/MCP only | **3 Permission Levels** (`Ask First`, `Controlled Access`, `Full Access`) with turn limits, **Approval Centre** (`src/lib/server/approvals.ts`), action previews, strict rejection blocking (`executed: false`), and immutable **Audit Log** |
| **Integrations (Module H)** | Composio / MCP / Tavily / Browserbase (all required external keys) | **3+ Live Integrations without paid keys required** (Workspace & CSV Data Engine, GitHub & Local Repo Inspector, Direct HTTP `web_fetch`), plus Slack/Gmail/Notion/Composio/MCP with explicit **LIVE vs SIMULATED** badges |
| **Automation (Module I)** | Not implemented | **Scheduled AI Workflows Engine** (`src/lib/server/scheduler.ts`): cron/interval scheduling, manual Run Now, pause/resume, run history, and failure reporting |
| **Models & Cost (Module J)** | Hardcoded to `nebius/<model>` + basic scripted mock | **Multi-Provider Router** (`src/lib/server/models.ts`): Nebius, OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, Local Ollama/vLLM, task-based model selection, automatic fallbacks, and persistent Token & Cost Ledger |

---

## 2. System Architecture & Execution Flow

```text
User Request (Chat / Room / Task Dashboard / Scheduled Workflow)
   │
   ├──► Memory & Skill Hydration
   │      ├─ Individual Agent MEMORY.md + Shared (PREFERENCES, DECISIONS, Project, Room)
   │      └─ Dynamic Skill Matcher (10+ reusable skills)
   │
   ├──► Intelligent Chief of Staff (Module A)
   │      └─ Goal ──► TaskPlan DAG (Wave 1 Parallel Tasks ──► Wave 2 Verification ──► Consolidation)
   │
   ├──► Autonomous Execution Engine (Module D)
   │      ├─ Runs independent tasks concurrently (Promise.all)
   │      ├─ Enforces timeouts, retries, cycle guards, mid-run interruptions, & SQLite recovery
   │      └─ Multi-Model Router (Nebius / OpenAI / Anthropic / Gemini / Local / Mock) + Usage Ledger
   │
   ├──► Three-Tier Approval & Policy Gate (Module G)
   │      ├─ Ask First / Controlled Access / Full Access
   │      └─ External writes pause in Approval Centre ──► Reject blocks execution & writes Audit Log
   │
   └──► Consolidated Deliverable + Artifacts + Persistent Provenance
```

---

## 3. Live vs. Simulated / Mocked Features

| Feature / Integration | Status | Notes |
| --- | --- | --- |
| **SQLite Persistence (`opencrewbot.db`, `mastra.db`)** | **LIVE** | Local LibSQL databases store bots, rooms, transcripts, task plans, approvals, audit logs, schedules, provenance, usage |
| **Multi-Scope Markdown Memory & Redaction** | **LIVE** | Reads/writes real `.md` files under `data/workspaces/` and persists across restarts |
| **CSV / Spreadsheet Data Engine (`analyze_spreadsheet`)** | **LIVE** | Real RFC-4180 CSV parser calculating win rates, segment revenue, conversion bottlenecks, and ASCII charts on `demo-data/meetuniversity_sales.csv` |
| **GitHub & Local Repo Inspector (`github_inspect`)** | **LIVE** | Calls GitHub REST API (`api.github.com`) for public/authenticated repos and scans local filesystem repos |
| **Direct HTTP Web Fetch (`web_fetch`)** | **LIVE** | Fetches public URLs (e.g. `https://www.meetuniversity.com/`) and extracts readable text |
| **Artifact Writer (`write_artifact`)** | **LIVE** | Writes Markdown reports, campaign calendars, and dev plans to `data/artifacts/` |
| **Three-Tier Approvals & Audit Log** | **LIVE** | Enforced server-side; rejected external actions never execute |
| **Scheduled AI Workflows Engine** | **LIVE** | Background interval/cron loop + manual trigger + persistent run history |
| **Multi-Provider LLM Calls** | **LIVE (with key) / SIMULATED (Mock Mode)** | Live when `NEBIUS_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`, `OPENROUTER_API_KEY`, `GROQ_API_KEY`, or `LOCAL_LLM_URL` is set; otherwise uses `mock-model.ts` while still running real workspace tools |
| **Tavily Search / Browserbase / Composio** | **LIVE (with key) / UNCONFIGURED** | Requires respective API keys in `.env` |
| **Slack / Gmail / Notion External Writes** | **LIVE (with webhook/token) / SIMULATED (dry-run)** | Executes live HTTP/API calls when `SLACK_WEBHOOK_URL`, `GMAIL_WEBHOOK_URL`, `NOTION_API_KEY`, or `COMPOSIO_API_KEY` are set; otherwise produces an explicitly labeled **SIMULATED** dry-run (never faked as live) |

---

## 4. Cost, Model & Dependency Breakdown

- **Application Stack:** Next.js 16.4 (MIT), React 19 (MIT), Tailwind CSS v4 (MIT), Mastra `@mastra/core`, `@mastra/libsql`, `@mastra/memory`, `@mastra/quickjs`, `@mastra/tavily`, `@mastra/agent-browser`, `@mastra/mcp` (Apache-2.0 / MIT), `@libsql/client` (MIT), `lucide-react` (ISC), `zod` (MIT).
- **Local Zero-Cost Mode:** Running with `Mock Mode` + `Local Ollama` + built-in CSV/GitHub/WebFetch tools costs **\$0.00**.
- **Hosted LLM Token Costs:** Tracked per turn and per task plan in `usage_ledger` (visible in the **Live/Cost** drawer). Typical per-million-token rates range from `\$0.06–\$0.40/M` (fast tier: Nemotron Lightning, DeepSeek Flash, GPT-4.1-mini, Gemini 2.5 Flash) up to `\$1.75–\$15.00/M` (strong tier: DeepSeek-V4-Pro, GPT-4.1, Claude Sonnet/Opus).

---

## 5. Known Limitations & Troubleshooting

- **Cloud Browser (`Browserbase`) & OAuth (`Composio`):** Require external vendor API keys to open live remote browser sessions or OAuth flows; without keys, they are clearly labeled as unconfigured/simulated.
- **Next.js `pnpm test` E2E Runner:** Requires `pnpm build` first because `scripts/verify-e2e.mjs` boots the production server (`next start`).
- **Port/Host Binding:** Listens on `127.0.0.1` by default for local security (inherited from OpenCrewBot).
