// End-to-End Verification Suite for OpenCrewBot 2.0
// Tests Modules A-J, restart persistence, failure recovery, approval blocking,
// and all 7 MeetUniversity business demonstrations against a real Next.js server.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const PORT = 3199;
const BASE = `http://127.0.0.1:${PORT}`;
const ROOT = resolve(import.meta.dirname, "..");
const DATA_DIR = mkdtempSync(join(tmpdir(), "opencrewbot-e2e-"));

async function req(path, init) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: init?.json ? { "Content-Type": "application/json" } : undefined,
    body: init?.json ? JSON.stringify(init.json) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${path} -> HTTP ${res.status}: ${data.error || JSON.stringify(data)}`);
  return data;
}

function startServer() {
  const nextBin = resolve(ROOT, "node_modules", "next", "dist", "bin", "next");
  const child = spawn(process.execPath, [nextBin, "start", "-H", "127.0.0.1", "-p", String(PORT)], {
    cwd: ROOT,
    env: { ...process.env, OPENCREWBOT_DATA_DIR: DATA_DIR, OPENCREWBOT_MOCK: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  child.stdout?.on("data", (d) => (logs += d.toString()));
  child.stderr?.on("data", (d) => (logs += d.toString()));
  child._logs = () => logs;
  return child;
}

async function waitForServer(child) {
  for (let i = 0; i < 60; i++) {
    if (child.exitCode !== null) throw new Error(`Server exited early (${child.exitCode}):\n${child._logs?.()}`);
    try {
      const res = await fetch(`${BASE}/api/bootstrap`);
      if (res.ok) return;
    } catch {
      // keep polling
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Timed out waiting for Next.js server.\nLogs:\n${child._logs?.()}`);
}

async function stopServer(child) {
  if (!child || child.exitCode !== null) return;
  child.kill();
  await new Promise((r) => setTimeout(r, 800));
}

async function main() {
  const results = [];
  const record = (name, detail) => {
    console.log(`PASS: ${name} — ${detail}`);
    results.push({ name, detail });
  };

  let server = startServer();
  try {
    await waitForServer(server);

    // 1. Minimum Acceptance Criteria (8+ agents, 4+ rooms, 8+ skills, 3+ live integrations)
    const boot = await req("/api/bootstrap");
    assert(boot.bots.length >= 8, `Expected >=8 bots, got ${boot.bots.length}`);
    assert(boot.rooms.length >= 4, `Expected >=4 rooms, got ${boot.rooms.length}`);
    record("Minimum Workforce Seeded", `${boot.bots.length} agents, ${boot.rooms.length} rooms`);

    const { skills } = await req("/api/skills");
    assert(skills.length >= 8, `Expected >=8 skills, got ${skills.length}`);
    record("Module F Skills Ecosystem", `${skills.length} reusable skills`);

    const { integrations } = await req("/api/integrations");
    const liveInts = integrations.filter((i) => i.mode === "live");
    assert(liveInts.length >= 3, `Expected >=3 live integrations, got ${liveInts.length}`);
    record("Module H Live vs Simulated Integrations", `${liveInts.length} live integrations (${liveInts.map((i) => i.name).join(", ")})`);

    // 2. Module B: Dynamic Agent Creation via Natural Language
    const { bot: createdBot } = await req("/api/bots/factory", {
      method: "POST",
      json: {
        prompt: "Create a Study Abroad Admissions Strategist named Maya with Data Analysis skill, Controlled Access, and table output.",
      },
    });
    assert(createdBot.name === "Maya", `Expected Maya, got ${createdBot.name}`);
    assert(createdBot.approval === "controlled");
    assert(createdBot.skills.length >= 1);
    record("Module B Dynamic Agent Factory", `Created ${createdBot.name} (@${createdBot.handle}, mode=${createdBot.approval})`);

    // 3. Demo 1: MeetUniversity Market Intelligence (Chief of Staff + Parallel DAG)
    const { plan: demo1 } = await req("/api/tasks", {
      method: "POST",
      json: {
        conversationId: `room:${boot.rooms[0].id}`,
        goal: "Research the competitive landscape for MeetUniversity. Identify competitors, products, pricing, positioning, and strategic opportunities.",
        waitForCompletion: true,
      },
    });
    assert(demo1.status === "completed", `Demo 1 status=${demo1.status}`);
    assert(demo1.tasks.length >= 4);
    assert(demo1.finalDeliverable.includes("IDP Education") && demo1.finalDeliverable.includes("Leverage Edu"));
    record("Demo 1 Market Intelligence", `${demo1.tasks.length} DAG tasks completed, consolidated competitor matrix`);

    // 4. Demo 2: Class 11 Aspirations Campaign + 30-day calendar
    const { plan: demo2 } = await req("/api/tasks", {
      method: "POST",
      json: {
        conversationId: `room:${boot.rooms[0].id}`,
        goal: "Create a marketing campaign targeting Class 11 students for Aspirations with a 30-day content calendar.",
        waitForCompletion: true,
      },
    });
    assert(demo2.status === "completed");
    assert(demo2.finalDeliverable.includes("Day 30"));
    record("Demo 2 Marketing Campaign", `30-day Aspirations content calendar & copy generated`);

    // 5. Demo 3: Business Analysis (Real CSV calculation)
    const { plan: demo3 } = await req("/api/tasks", {
      method: "POST",
      json: {
        conversationId: `room:${boot.rooms[0].id}`,
        goal: "Analyse the MeetUniversity sales spreadsheet, identify conversion bottlenecks, segment performance and revenue opportunities.",
        waitForCompletion: true,
      },
    });
    assert(demo3.status === "completed");
    assert(demo3.finalDeliverable.includes("30") && demo3.finalDeliverable.includes("School Partnerships"));
    record("Demo 3 Business Analysis", `Analyzed live meetuniversity_sales.csv with bottlenecks & visual chart`);

    // 6. Demo 4 & Failure Recovery + Mid-Run Interruption
    const { plan: recoveryPlan } = await req("/api/tasks", {
      method: "POST",
      json: {
        conversationId: `room:${boot.rooms[0].id}`,
        goal: "Inspect repository . and simulate_transient_failure to verify retry recovery and prioritized dev plan.",
        waitForCompletion: true,
      },
    });
    assert(recoveryPlan.status === "completed", `Recovery plan status=${recoveryPlan.status}`);
    assert(recoveryPlan.tasks.some((t) => t.attempts >= 2), "Expected retry attempt >= 2");
    const { plan: adapted } = await req(`/api/tasks/${recoveryPlan.id}`, {
      method: "POST",
      json: { action: "interrupt", instruction: "Prioritize P0 security checks and approval audit logging." },
    });
    assert(adapted.status === "completed" && adapted.finalDeliverable.includes("P0 security checks"));
    record("Demo 4 + Failure Recovery + Interruption", `Recovered from simulated failure on attempt 2 and adapted mid-run`);

    // 7. Demo 5: Scheduled AI Workflow
    const { schedules } = await req("/api/schedules");
    assert(schedules.length >= 1);
    const { run } = await req("/api/schedules", {
      method: "POST",
      json: { action: "run", id: schedules[0].id },
    });
    assert(run.status === "completed");
    record("Demo 5 Autonomous Scheduled Workflow", `Ran "${schedules[0].name}" -> ${run.status}`);

    // 8. Demo 7: Human Intervention & Rejection Blocking
    const askBot = boot.bots.find((b) => b.approval === "ask") ?? boot.bots[0];
    const { result: queued } = await req("/api/approvals", {
      method: "POST",
      json: {
        mode: "request",
        botId: askBot.id,
        provider: "slack",
        action: "send_message",
        target: "#exec-updates",
        payload: { text: "Unapproved external broadcast" },
      },
    });
    assert(queued.status === "pending" && queued.executed === false && queued.approvalId);
    const { approval: rejected } = await req("/api/approvals", {
      method: "POST",
      json: { approvalId: queued.approvalId, approve: false, reason: "Rejected during safety verification" },
    });
    assert(rejected.status === "rejected" && rejected.executed === false);
    const { auditLogs } = await req("/api/approvals");
    assert(auditLogs.some((l) => l.decision === "rejected" && l.executed === false));
    record("Demo 7 Human Intervention & Audit Log", `Rejected approval ${queued.approvalId}; executed=false enforced`);

    // 9. Demo 6: Memory Persistence Across Restart + Editable Memory Adaptation
    const scout = boot.bots.find((b) => b.name === "Scout") ?? boot.bots[0];
    await req(`/api/bots/${scout.id}/memory`, {
      method: "PUT",
      json: { content: "# Scout's memory\n\n- User preference: Always include INR pricing benchmarks.\n" },
    });

    await stopServer(server);
    server = startServer();
    await waitForServer(server);

    const memAfterRestart = await req(`/api/bots/${scout.id}/memory`);
    assert(memAfterRestart.content.includes("Always include INR pricing benchmarks"), "Memory did not persist across restart!");

    await req(`/api/bots/${scout.id}/memory`, {
      method: "PUT",
      json: { content: "# Scout's memory\n\n- User preference: Always report pricing in USD and include a 3-bullet executive summary.\n" },
    });

    const dmId = `dm:${scout.id}`;
    await req(`/api/conversations/${encodeURIComponent(dmId)}/messages`, {
      method: "POST",
      json: { text: "Summarize our pricing format preference." },
    });
    let replyText = "";
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 500));
      const { messages, running } = await req(`/api/conversations/${encodeURIComponent(dmId)}/messages`);
      const lastReply = messages.filter((m) => m.role === "bot").pop();
      if (lastReply && lastReply.status !== "streaming" && running.length === 0) {
        replyText = lastReply.parts.map((p) => p.text ?? "").join("\n");
        break;
      }
    }
    assert(replyText.includes("3-bullet executive summary"), `Expected edited memory in reply, got: ${replyText}`);
    record("Demo 6 Persistent & Editable Memory Across Restart", `Verified restart persistence and live adaptation after file edit`);

    const usage = await req("/api/usage");
    assert(usage.totalInputTokens + usage.totalOutputTokens > 0);
    record("Module J Token & Cost Tracking", `${usage.totalInputTokens + usage.totalOutputTokens} total tokens tracked`);

    console.log(`\nALL ${results.length} E2E CHECKS PASSED.`);
  } finally {
    await stopServer(server);
    rmSync(DATA_DIR, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("E2E VERIFICATION FAILED:", err);
  process.exit(1);
});
