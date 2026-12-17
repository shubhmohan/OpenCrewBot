"use client";

import clsx from "clsx";
import {
  Activity,
  AlertTriangle,
  BookOpen,
  CalendarClock,
  Check,
  FileText,
  Pause,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/client/api";
import type {
  ApprovalRequest,
  AuditLogEntry,
  IntegrationDescriptor,
  MemoryDocument,
  MemoryProvenance,
  ScheduledWorkflow,
  ScheduleRun,
  Skill,
  TaskPlan,
  UsageSummary,
} from "@/lib/shared/types";
import { useApp } from "./OpenCrewBotApp";
import { Button, Drawer, Field, inputClass } from "./ui";

function Badge({ tone, children }: { tone: "ok" | "warn" | "danger" | "info" | "neutral"; children: React.ReactNode }) {
  const styles: Record<string, string> = {
    ok: "bg-ok/15 text-ok ring-1 ring-ok/30",
    warn: "bg-warn-soft text-warn ring-1 ring-warn/30",
    danger: "bg-danger-soft text-danger ring-1 ring-danger/30",
    info: "bg-accent-soft text-[#8db4ff] ring-1 ring-accent/30",
    neutral: "bg-raised-2 text-mute ring-1 ring-line",
  };
  return <span className={clsx("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium", styles[tone])}>{children}</span>;
}

const DEMO_GOALS = [
  {
    label: "Demo 1: MeetUniversity Market Intelligence",
    goal: "Research the competitive landscape for MeetUniversity (Aspirations, Study Abroad, School Partnerships). Identify competitors, their products, publicly available pricing, target customers, positioning, and strategic opportunities.",
  },
  {
    label: "Demo 2: Class 11 Aspirations Campaign",
    goal: "Create a marketing campaign targeting Class 11 students for MeetUniversity Aspirations. Research the audience, identify concerns, develop creative concepts, and prepare a 30-day content calendar.",
  },
  {
    label: "Demo 3: Sales Spreadsheet Analysis",
    goal: "Analyse the MeetUniversity sales spreadsheet, identify conversion bottlenecks, segment performance and revenue opportunities, and prepare business recommendations.",
  },
  {
    label: "Demo 4: GitHub Repo Dev Plan",
    goal: "Inspect the GitHub repository Studio1-OSS/OpenCrewBot, identify technical issues and recommend prioritized improvements, and prepare a development plan requiring human approval.",
  },
];

// ── 1. Task Execution Dashboard & History (Modules A, C, D) ─────────────

export function TasksDashboardPanel({ onClose }: { onClose: () => void }) {
  const { state, toast } = useApp();
  const [plans, setPlans] = useState<TaskPlan[]>([]);
  const [goal, setGoal] = useState("");
  const [launching, setLaunching] = useState(false);
  const [interruptInputs, setInterruptInputs] = useState<Record<string, string>>({});
  const [expandedPlan, setExpandedPlan] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await api.listTasks();
      setPlans(data.plans);
      setExpandedPlan((prev) => prev ?? data.plans[0]?.id ?? null);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to load task plans.");
    }
  }, [toast]);

  useEffect(() => {
    let cancelled = false;
    api
      .listTasks()
      .then((data) => {
        if (cancelled) return;
        setPlans(data.plans);
        setExpandedPlan((prev) => prev ?? data.plans[0]?.id ?? null);
      })
      .catch((e) => !cancelled && toast(e instanceof Error ? e.message : "Failed to load task plans."));
    return () => {
      cancelled = true;
    };
  }, [state.tasksVersion, toast]);

  const launch = async () => {
    if (!goal.trim()) return;
    setLaunching(true);
    try {
      const { plan } = await api.runChiefGoal({
        goal: goal.trim(),
        conversationId: state.active || (state.rooms[0] ? `room:${state.rooms[0].id}` : undefined),
      });
      setGoal("");
      setExpandedPlan(plan.id);
      toast(`Chief of Staff launched task plan ${plan.id}.`);
      await load();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to launch goal.");
    } finally {
      setLaunching(false);
    }
  };

  const act = async (planId: string, action: "cancel" | "resume" | "interrupt") => {
    try {
      await api.taskAction(planId, action, interruptInputs[planId]);
      if (action === "interrupt") setInterruptInputs((m) => ({ ...m, [planId]: "" }));
      toast(`Plan ${planId}: ${action} applied.`);
      await load();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Action failed.");
    }
  };

  const toneOf = (s: string) =>
    s === "completed" ? "ok" : s === "running" || s === "retrying" ? "info" : s === "awaiting_approval" || s === "paused" ? "warn" : s === "failed" || s === "cancelled" ? "danger" : "neutral";

  return (
    <Drawer title="Chief of Staff · Task Execution & History" onClose={onClose}>
      <div className="space-y-5">
        <section className="rounded-2xl bg-raised p-4">
          <div className="mb-2 flex items-center gap-2 text-[13.5px] font-medium text-ink">
            <Sparkles size={15} className="text-accent" /> Launch Autonomous Workforce Goal
          </div>
          <textarea
            className={clsx(inputClass, "min-h-20 resize-y text-[13.5px]")}
            placeholder="Describe a complex business outcome (Chief of Staff decomposes, assigns agents, runs parallel waves, and consolidates)..."
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
          />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {DEMO_GOALS.map((d) => (
              <button
                key={d.label}
                type="button"
                onClick={() => setGoal(d.goal)}
                className="rounded-full bg-raised-2 px-2.5 py-1 text-[11.5px] text-mute hover:text-ink"
              >
                {d.label}
              </button>
            ))}
          </div>
          <div className="mt-3 flex justify-end">
            <Button variant="primary" size="sm" disabled={launching || !goal.trim()} onClick={launch}>
              <Play size={13} /> {launching ? "Planning…" : "Run with Chief of Staff"}
            </Button>
          </div>
        </section>

        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-[12.5px] font-medium text-mute">Execution Plans & History ({plans.length})</h3>
            <Button size="sm" variant="ghost" onClick={() => void load()}>
              <RefreshCw size={13} /> Refresh
            </Button>
          </div>

          {plans.length === 0 && <p className="rounded-2xl bg-raised p-4 text-[13px] text-mute">No task plans executed yet. Launch a goal above or message a room.</p>}

          {plans.map((plan) => {
            const open = expandedPlan === plan.id;
            return (
              <div key={plan.id} className="rounded-2xl bg-raised p-3.5 ring-1 ring-line">
                <button type="button" onClick={() => setExpandedPlan(open ? null : plan.id)} className="flex w-full items-start justify-between gap-2 text-left">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[11.5px] text-faint">#{plan.id}</span>
                      <Badge tone={toneOf(plan.status)}>{plan.status}</Badge>
                      {plan.recoverable && <Badge tone="warn">recoverable</Badge>}
                    </div>
                    <p className="mt-1 text-[14px] font-medium text-ink">{plan.title}</p>
                    <p className="mt-0.5 text-[12px] text-faint">
                      {plan.tasks.length} tasks · {plan.totalTokens.toLocaleString()} tokens · ${plan.totalCostUsd.toFixed(4)}
                    </p>
                  </div>
                </button>

                {open && (
                  <div className="mt-3 space-y-3 border-t border-line pt-3">
                    <div className="flex flex-wrap gap-2">
                      {(plan.status === "running" || plan.status === "planning") && (
                        <Button size="sm" variant="danger" onClick={() => void act(plan.id, "cancel")}>
                          <Square size={12} /> Cancel Plan
                        </Button>
                      )}
                      {(plan.status === "paused" || plan.status === "failed" || plan.status === "cancelled") && (
                        <Button size="sm" variant="primary" onClick={() => void act(plan.id, "resume")}>
                          <RefreshCw size={12} /> Resume / Recover
                        </Button>
                      )}
                    </div>

                    <div className="flex gap-2">
                      <input
                        className={clsx(inputClass, "py-1.5 text-[12.5px]")}
                        placeholder="Interrupt & adapt with a new instruction..."
                        value={interruptInputs[plan.id] ?? ""}
                        onChange={(e) => setInterruptInputs((m) => ({ ...m, [plan.id]: e.target.value }))}
                      />
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={!interruptInputs[plan.id]?.trim()}
                        onClick={() => void act(plan.id, "interrupt")}
                      >
                        Adapt
                      </Button>
                    </div>

                    <div className="space-y-2">
                      {plan.tasks.map((t) => (
                        <div key={t.id} className="rounded-xl bg-raised-2 p-2.5 text-[12.5px]">
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="font-medium text-ink">
                              {t.title} <span className="font-mono text-[11px] text-faint">({t.id})</span>
                            </span>
                            <div className="flex items-center gap-1.5">
                              {t.mode && <Badge tone={t.mode === "live" ? "ok" : "warn"}>{t.mode}</Badge>}
                              <Badge tone={toneOf(t.status)}>{t.status}</Badge>
                            </div>
                          </div>
                          <p className="mt-1 text-[11.5px] text-mute">
                            Agent: <strong className="text-ink">{t.assignedBotName}</strong> · Wave {t.parallelGroup} · Deps:{" "}
                            {t.dependsOn.length ? t.dependsOn.join(", ") : "none"} · Attempts: {t.attempts}
                          </p>
                          {t.skillsUsed.length > 0 && (
                            <p className="mt-0.5 text-[11px] text-faint">Skills: {t.skillsUsed.join(", ")}</p>
                          )}
                          {t.error && <p className="mt-1 text-[11.5px] text-danger">Error: {t.error}</p>}
                          {t.output && (
                            <details className="mt-1.5">
                              <summary className="cursor-pointer text-[11.5px] text-[#8db4ff]">View task output</summary>
                              <pre className="mt-1 max-h-48 overflow-auto rounded-lg bg-app p-2 text-[11px] whitespace-pre-wrap text-mute">{t.output}</pre>
                            </details>
                          )}
                        </div>
                      ))}
                    </div>

                    {plan.finalDeliverable && (
                      <details open className="rounded-xl bg-app p-3 ring-1 ring-line">
                        <summary className="cursor-pointer text-[12.5px] font-medium text-ok">Consolidated Final Deliverable</summary>
                        <pre className="mt-2 max-h-64 overflow-auto text-[12px] whitespace-pre-wrap text-ink">{plan.finalDeliverable}</pre>
                      </details>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </section>
      </div>
    </Drawer>
  );
}

// ── 2. Approval Centre & Audit Log (Module G) ───────────────────────────

export function ApprovalCentrePanel({ onClose }: { onClose: () => void }) {
  const { state, toast } = useApp();
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [testBotId, setTestBotId] = useState("");
  const [testProvider, setTestProvider] = useState<"slack" | "gmail" | "notion" | "github">("slack");
  const [testTarget, setTestTarget] = useState("#meetuniversity-growth");

  const activeBotId = testBotId || state.bots[0]?.id || "";

  const load = useCallback(async () => {
    try {
      const data = await api.listApprovals();
      setApprovals(data.approvals);
      setAuditLogs(data.auditLogs);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to load approvals.");
    }
  }, [toast]);

  useEffect(() => {
    let cancelled = false;
    api
      .listApprovals()
      .then((data) => {
        if (cancelled) return;
        setApprovals(data.approvals);
        setAuditLogs(data.auditLogs);
      })
      .catch((e) => !cancelled && toast(e instanceof Error ? e.message : "Failed to load approvals."));
    return () => {
      cancelled = true;
    };
  }, [state.approvalsVersion, toast]);

  const decide = async (id: string, approve: boolean) => {
    try {
      await api.decideApproval(id, approve);
      toast(approve ? "Action approved." : "Action rejected — execution permanently blocked.");
      await load();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Decision failed.");
    }
  };

  const triggerTestRequest = async () => {
    if (!activeBotId) return;
    try {
      const res = await api.requestExternalAction({
        botId: activeBotId,
        provider: testProvider,
        action: testProvider === "github" ? "create_issue" : "send_message",
        target: testTarget,
        payload: { text: "Demo external action awaiting human approval." },
      });
      toast(res.result.summary);
      await load();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to queue action.");
    }
  };

  return (
    <Drawer title="Approval Centre & Audit Log" onClose={onClose}>
      <div className="space-y-5">
        <section className="rounded-2xl bg-raised p-3.5">
          <p className="text-[12.5px] font-medium text-ink">Test External Action Gate</p>
          <p className="mt-0.5 text-[12px] text-mute">Queue an external Slack/Gmail/Notion/GitHub action under an agent&apos;s permission level.</p>
          <div className="mt-2.5 grid grid-cols-2 gap-2">
            <select className={inputClass} value={activeBotId} onChange={(e) => setTestBotId(e.target.value)}>
              {state.bots.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.approval})
                </option>
              ))}
            </select>
            <select className={inputClass} value={testProvider} onChange={(e) => setTestProvider(e.target.value as typeof testProvider)}>
              <option value="slack">Slack</option>
              <option value="gmail">Gmail</option>
              <option value="notion">Notion</option>
              <option value="github">GitHub</option>
            </select>
          </div>
          <div className="mt-2 flex gap-2">
            <input className={inputClass} value={testTarget} onChange={(e) => setTestTarget(e.target.value)} placeholder="#channel or email" />
            <Button size="sm" variant="secondary" onClick={() => void triggerTestRequest()}>
              Queue
            </Button>
          </div>
        </section>

        <section className="space-y-2.5">
          <h3 className="text-[12.5px] font-medium text-mute">Approval Queue ({approvals.length})</h3>
          {approvals.length === 0 && <p className="rounded-2xl bg-raised p-4 text-[13px] text-mute">No approval requests yet.</p>}
          {approvals.map((a) => (
            <div key={a.id} className="rounded-2xl bg-raised p-3.5 ring-1 ring-line">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[13.5px] font-medium text-ink">{a.actionTitle}</span>
                <div className="flex gap-1.5">
                  <Badge tone="neutral">{a.permissionMode}</Badge>
                  <Badge tone={a.status === "approved" ? "ok" : a.status === "pending" ? "warn" : "danger"}>{a.status}</Badge>
                </div>
              </div>
              <p className="mt-1 text-[12px] text-mute">
                Agent: <strong>{a.botName}</strong> · Tool: <code>{a.toolName}</code> · Executed: <strong>{a.executed ? "YES" : "NO"}</strong>
              </p>
              <pre className="mt-2 rounded-xl bg-app p-2.5 text-[11.5px] whitespace-pre-wrap text-mute">{a.preview}</pre>
              {a.reason && <p className="mt-1.5 text-[12px] text-faint">{a.reason}</p>}
              {a.status === "pending" && (
                <div className="mt-3 flex justify-end gap-2">
                  <Button size="sm" variant="danger" onClick={() => void decide(a.id, false)}>
                    <X size={13} /> Reject
                  </Button>
                  <Button size="sm" variant="primary" onClick={() => void decide(a.id, true)}>
                    <Check size={13} /> Approve
                  </Button>
                </div>
              )}
            </div>
          ))}
        </section>

        <section className="space-y-2">
          <h3 className="text-[12.5px] font-medium text-mute">Immutable Audit Log ({auditLogs.length})</h3>
          <div className="max-h-72 space-y-1.5 overflow-y-auto rounded-2xl bg-raised p-2.5">
            {auditLogs.map((l) => (
              <div key={l.id} className="rounded-xl bg-raised-2 px-3 py-2 text-[12px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-ink">
                    {l.botName} · {l.toolName}
                  </span>
                  <Badge tone={l.decision === "rejected" || l.decision === "blocked_limit" ? "danger" : l.decision === "approved" ? "ok" : "info"}>
                    {l.decision}
                  </Badge>
                </div>
                <p className="mt-0.5 text-[11.5px] text-mute">{l.actionPreview}</p>
                <p className="mt-0.5 text-[11px] text-faint">
                  Executed: {l.executed ? "true" : "false"} · Mode: {l.permissionMode} · {new Date(l.createdAt).toLocaleString()}
                </p>
              </div>
            ))}
          </div>
        </section>
      </div>
    </Drawer>
  );
}

// ── 3. Multi-Scope Persistent Memory Manager (Module E) ─────────────────

export function MemoryManagerPanel({ onClose }: { onClose: () => void }) {
  const { state, toast } = useApp();
  const [docs, setDocs] = useState<MemoryDocument[]>([]);
  const [provenance, setProvenance] = useState<MemoryProvenance[]>([]);
  const [selectedKey, setSelectedKey] = useState("preferences");
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await api.listAllMemory();
      setDocs(data.documents);
      setProvenance(data.provenance);
      const current = data.documents.find((d) => d.scopeKey === selectedKey) ?? data.documents[0];
      if (current) {
        setSelectedKey(current.scopeKey);
        setDraft(current.content);
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to load memory.");
    }
  }, [selectedKey, toast]);

  useEffect(() => {
    let cancelled = false;
    api
      .listAllMemory()
      .then((data) => {
        if (cancelled) return;
        setDocs(data.documents);
        setProvenance(data.provenance);
        setSelectedKey((prev) => {
          const current = data.documents.find((d) => d.scopeKey === prev) ?? data.documents[0];
          if (current) setDraft(current.content);
          return current?.scopeKey ?? prev;
        });
      })
      .catch((e) => !cancelled && toast(e instanceof Error ? e.message : "Failed to load memory."));
    return () => {
      cancelled = true;
    };
  }, [state.sharedMemoryVersion, toast]);

  const activeDoc = docs.find((d) => d.scopeKey === selectedKey);

  const save = async () => {
    if (!activeDoc) return;
    setSaving(true);
    try {
      await api.saveScopedMemory(activeDoc.scopeKey, draft, "Manual edit via Memory Manager");
      toast(`Saved ${activeDoc.label}.`);
      await load();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to save memory.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer title="Memory Manager & Provenance" onClose={onClose}>
      <div className="space-y-4">
        <Field label="Memory Scope" hint="Edit agent, room, project, preference, decision, or task context Markdown files.">
          <select
            className={inputClass}
            value={selectedKey}
            onChange={(e) => {
              const key = e.target.value;
              setSelectedKey(key);
              const found = docs.find((d) => d.scopeKey === key);
              if (found) setDraft(found.content);
            }}
          >
            {docs.map((d) => (
              <option key={d.scopeKey} value={d.scopeKey}>
                [{d.scope}] {d.label}
              </option>
            ))}
          </select>
        </Field>

        <textarea
          className={clsx(inputClass, "h-64 resize-y font-mono text-[12.5px] leading-relaxed")}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          spellCheck={false}
        />

        <div className="flex items-center justify-between">
          <span className="truncate font-mono text-[11px] text-faint">{activeDoc?.path}</span>
          <Button size="sm" variant="primary" disabled={saving || draft === activeDoc?.content} onClick={() => void save()}>
            {saving ? "Saving…" : "Save Memory File"}
          </Button>
        </div>

        <section className="space-y-2 pt-2">
          <h3 className="text-[12.5px] font-medium text-mute">Memory Provenance (What, When, Why)</h3>
          <div className="max-h-60 space-y-1.5 overflow-y-auto rounded-2xl bg-raised p-2.5">
            {provenance.length === 0 && <p className="p-2 text-[12px] text-faint">No provenance entries recorded yet.</p>}
            {provenance.map((p) => (
              <div key={p.id} className="rounded-xl bg-raised-2 px-3 py-2 text-[12px]">
                <div className="flex items-center justify-between gap-2">
                  <Badge tone="info">{p.scopeKey}</Badge>
                  <span className="text-[11px] text-faint">{new Date(p.createdAt).toLocaleString()}</span>
                </div>
                <p className="mt-1 text-ink">{p.note}</p>
                <p className="mt-0.5 text-[11px] text-mute">
                  Why: {p.why} · Source: <code>{p.source}</code>
                </p>
              </div>
            ))}
          </div>
        </section>
      </div>
    </Drawer>
  );
}

// ── 4. Skills & Tools Manager (Module F) ────────────────────────────────

export function SkillsManagerPanel({ onClose }: { onClose: () => void }) {
  const { state, toast } = useApp();
  const [skills, setSkills] = useState<Skill[]>([]);
  const [name, setName] = useState("");
  const [category, setCategory] = useState("Strategy");
  const [description, setDescription] = useState("");
  const [instructions, setInstructions] = useState("");

  const load = useCallback(async () => {
    try {
      const data = await api.listSkills();
      setSkills(data.skills);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to load skills.");
    }
  }, [toast]);

  useEffect(() => {
    let cancelled = false;
    api
      .listSkills()
      .then((data) => {
        if (!cancelled) setSkills(data.skills);
      })
      .catch((e) => !cancelled && toast(e instanceof Error ? e.message : "Failed to load skills."));
    return () => {
      cancelled = true;
    };
  }, [state.skillsVersion, toast]);

  const add = async () => {
    if (!name.trim() || !instructions.trim()) return;
    try {
      await api.saveSkill({
        name,
        category,
        description: description || name,
        instructions,
        requiredTools: ["web_fetch"],
        outputTemplate: "### Summary\n### Findings",
        tags: name.toLowerCase().split(/\s+/),
      });
      setName("");
      setDescription("");
      setInstructions("");
      toast("Reusable skill added.");
      await load();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to add skill.");
    }
  };

  return (
    <Drawer title="Skills & Tools Ecosystem" onClose={onClose}>
      <div className="space-y-5">
        <section className="space-y-2">
          <h3 className="text-[12.5px] font-medium text-mute">Available Skills ({skills.length})</h3>
          <div className="space-y-2">
            {skills.map((s) => (
              <div key={s.id} className="rounded-2xl bg-raised p-3.5 ring-1 ring-line">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[14px] font-medium text-ink">{s.name}</span>
                  <div className="flex items-center gap-1.5">
                    <Badge tone={s.builtin ? "info" : "ok"}>{s.category}</Badge>
                    {!s.builtin && (
                      <button
                        type="button"
                        onClick={() => void api.deleteSkill(s.id).then(load)}
                        className="text-faint hover:text-danger"
                        title="Delete custom skill"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </div>
                <p className="mt-1 text-[12.5px] text-mute">{s.description}</p>
                <p className="mt-1 text-[11px] text-faint">Tools: {s.requiredTools.join(", ") || "any"}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="space-y-2.5 rounded-2xl bg-raised p-4">
          <h3 className="text-[13px] font-medium text-ink">Add Reusable Skill</h3>
          <div className="grid grid-cols-2 gap-2">
            <input className={inputClass} placeholder="Skill name" value={name} onChange={(e) => setName(e.target.value)} />
            <input className={inputClass} placeholder="Category" value={category} onChange={(e) => setCategory(e.target.value)} />
          </div>
          <input className={inputClass} placeholder="Short description" value={description} onChange={(e) => setDescription(e.target.value)} />
          <textarea
            className={clsx(inputClass, "min-h-20")}
            placeholder="Instructions for agents loading this skill..."
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
          />
          <Button size="sm" variant="primary" disabled={!name.trim() || !instructions.trim()} onClick={() => void add()}>
            <Plus size={13} /> Save Skill
          </Button>
        </section>
      </div>
    </Drawer>
  );
}

// ── 5. Scheduled AI Workflows (Module I) ────────────────────────────────

export function SchedulesPanel({ onClose }: { onClose: () => void }) {
  const { state, toast } = useApp();
  const [schedules, setSchedules] = useState<ScheduledWorkflow[]>([]);
  const [runs, setRuns] = useState<ScheduleRun[]>([]);
  const [name, setName] = useState("");
  const [schedule, setSchedule] = useState("every 60m");
  const [prompt, setPrompt] = useState("");

  const load = useCallback(async () => {
    try {
      const data = await api.listSchedules();
      setSchedules(data.schedules);
      setRuns(data.runs);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to load workflows.");
    }
  }, [toast]);

  useEffect(() => {
    let cancelled = false;
    api
      .listSchedules()
      .then((data) => {
        if (cancelled) return;
        setSchedules(data.schedules);
        setRuns(data.runs);
      })
      .catch((e) => !cancelled && toast(e instanceof Error ? e.message : "Failed to load workflows."));
    return () => {
      cancelled = true;
    };
  }, [state.schedulesVersion, toast]);

  const create = async () => {
    if (!name.trim() || !prompt.trim()) return;
    try {
      await api.createSchedule({
        name,
        description: "Custom recurring workflow",
        schedule,
        conversationId: state.rooms[0] ? `room:${state.rooms[0].id}` : "room:studio",
        prompt,
      });
      setName("");
      setPrompt("");
      toast("Scheduled workflow created.");
      await load();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to create workflow.");
    }
  };

  return (
    <Drawer title="Scheduled AI Workflows" onClose={onClose}>
      <div className="space-y-5">
        <section className="space-y-2.5">
          <h3 className="text-[12.5px] font-medium text-mute">Configured Workflows ({schedules.length})</h3>
          {schedules.map((w) => (
            <div key={w.id} className="rounded-2xl bg-raised p-3.5 ring-1 ring-line">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-[14px] font-medium text-ink">{w.name}</span>
                    <Badge tone={w.enabled ? "ok" : "neutral"}>{w.enabled ? "active" : "paused"}</Badge>
                    {w.lastStatus && <Badge tone={w.lastStatus === "completed" ? "ok" : w.lastStatus === "running" ? "info" : "danger"}>{w.lastStatus}</Badge>}
                  </div>
                  <p className="mt-1 text-[12px] text-mute">{w.description || w.prompt}</p>
                  <p className="mt-1 font-mono text-[11px] text-faint">Schedule: {w.schedule}</p>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => {
                    toast(`Running "${w.name}"...`);
                    void api.runScheduleNow(w.id).then(() => {
                      toast(`Finished "${w.name}".`);
                      void load();
                    });
                  }}
                >
                  <Play size={12} /> Run Now
                </Button>
                <Button size="sm" variant="secondary" onClick={() => void api.toggleSchedule(w.id, !w.enabled).then(load)}>
                  {w.enabled ? <Pause size={12} /> : <Play size={12} />} {w.enabled ? "Pause" : "Resume"}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void api.deleteSchedule(w.id).then(load)}>
                  <Trash2 size={12} />
                </Button>
              </div>
            </div>
          ))}
        </section>

        <section className="space-y-2.5 rounded-2xl bg-raised p-4">
          <h3 className="text-[13px] font-medium text-ink">Create Workflow</h3>
          <div className="grid grid-cols-2 gap-2">
            <input className={inputClass} placeholder="Workflow name" value={name} onChange={(e) => setName(e.target.value)} />
            <input className={inputClass} placeholder="every 60m or 0 9 * * 1" value={schedule} onChange={(e) => setSchedule(e.target.value)} />
          </div>
          <textarea
            className={clsx(inputClass, "min-h-20")}
            placeholder="Instruction to run on schedule (e.g. Monitor MeetUniversity competitors and write weekly report)..."
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />
          <Button size="sm" variant="primary" disabled={!name.trim() || !prompt.trim()} onClick={() => void create()}>
            <CalendarClock size={13} /> Save Workflow
          </Button>
        </section>

        <section className="space-y-2">
          <h3 className="text-[12.5px] font-medium text-mute">Execution History ({runs.length})</h3>
          <div className="max-h-60 space-y-1.5 overflow-y-auto rounded-2xl bg-raised p-2.5">
            {runs.length === 0 && <p className="p-2 text-[12px] text-faint">Click &quot;Run Now&quot; on any workflow to view execution history.</p>}
            {runs.map((r) => (
              <div key={r.id} className="rounded-xl bg-raised-2 px-3 py-2 text-[12px]">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-ink">{r.scheduleName}</span>
                  <Badge tone={r.status === "completed" ? "ok" : r.status === "running" ? "info" : "danger"}>{r.status}</Badge>
                </div>
                <p className="mt-0.5 text-[11px] text-faint">{new Date(r.startedAt).toLocaleString()}</p>
                {r.error && <p className="mt-1 text-[11.5px] text-danger">{r.error}</p>}
                {r.summary && <p className="mt-1 line-clamp-3 text-[11.5px] text-mute">{r.summary}</p>}
              </div>
            ))}
          </div>
        </section>
      </div>
    </Drawer>
  );
}

// ── 6. Integrations (Live vs Simulated), Usage & Artifacts ──────────────

export function IntegrationsAndUsagePanel({ onClose }: { onClose: () => void }) {
  const { toast } = useApp();
  const [integrations, setIntegrations] = useState<IntegrationDescriptor[]>([]);
  const [artifacts, setArtifacts] = useState<Array<{ name: string; bytes: number; updatedAt: string }>>([]);
  const [previewArtifact, setPreviewArtifact] = useState<{ name: string; content: string } | null>(null);
  const [usage, setUsage] = useState<UsageSummary | null>(null);

  useEffect(() => {
    void Promise.all([api.listIntegrations(), api.getUsage()])
      .then(([i, u]) => {
        setIntegrations(i.integrations);
        setArtifacts(i.artifacts);
        setUsage(u);
      })
      .catch((e) => toast(e instanceof Error ? e.message : "Failed to load overview."));
  }, [toast]);

  const openArtifact = async (name: string) => {
    const res = await api.readArtifact(name);
    if (res.content !== null) setPreviewArtifact({ name, content: res.content });
  };

  return (
    <Drawer title="Integrations, Artifacts & Cost Ledger" onClose={onClose}>
      <div className="space-y-5">
        <section className="space-y-2">
          <h3 className="text-[12.5px] font-medium text-mute">Live vs. Simulated Integrations</h3>
          <div className="space-y-2">
            {integrations.map((int) => (
              <div key={int.id} className="rounded-2xl bg-raised p-3 ring-1 ring-line">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13.5px] font-medium text-ink">{int.name}</span>
                  <Badge tone={int.mode === "live" ? "ok" : int.mode === "simulated" ? "warn" : "neutral"}>
                    {int.mode === "live" ? "LIVE" : int.mode === "simulated" ? "SIMULATED" : "UNCONFIGURED"}
                  </Badge>
                </div>
                <p className="mt-1 text-[12px] text-mute">{int.description}</p>
                {int.envVar && <p className="mt-1 font-mono text-[11px] text-faint">Env: {int.envVar}</p>}
              </div>
            ))}
          </div>
        </section>

        {usage && (
          <section className="rounded-2xl bg-raised p-3.5 ring-1 ring-line">
            <h3 className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
              <Activity size={14} className="text-ok" /> Token & Cost Tracking
            </h3>
            <p className="mt-1 text-[12.5px] text-mute">
              Total: <strong>{(usage.totalInputTokens + usage.totalOutputTokens).toLocaleString()}</strong> tokens · Estimated Cost:{" "}
              <strong>${usage.totalCostUsd.toFixed(4)}</strong>
            </p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {Object.entries(usage.byProvider).map(([p, v]) => (
                <div key={p} className="rounded-xl bg-raised-2 px-3 py-2 text-[12px]">
                  <div className="font-medium text-ink uppercase">{p}</div>
                  <div className="text-mute">{v.tokens.toLocaleString()} tok · {v.calls} calls</div>
                </div>
              ))}
            </div>
          </section>
        )}

        <section className="space-y-2">
          <h3 className="flex items-center gap-1.5 text-[12.5px] font-medium text-mute">
            <FileText size={13} /> Generated Deliverable Artifacts ({artifacts.length})
          </h3>
          {artifacts.length === 0 && <p className="rounded-2xl bg-raised p-3 text-[12.5px] text-faint">Run any analysis or campaign task to generate deliverables.</p>}
          <div className="space-y-1.5">
            {artifacts.map((a) => (
              <button
                key={a.name}
                type="button"
                onClick={() => void openArtifact(a.name)}
                className="flex w-full items-center justify-between rounded-xl bg-raised px-3 py-2 text-left text-[12.5px] hover:bg-raised-2"
              >
                <span className="truncate font-mono text-ink">{a.name}</span>
                <span className="text-[11px] text-faint">{a.bytes} B</span>
              </button>
            ))}
          </div>
          {previewArtifact && (
            <div className="rounded-2xl bg-app p-3 ring-1 ring-line">
              <div className="mb-2 flex items-center justify-between">
                <span className="font-mono text-[12px] text-ink">{previewArtifact.name}</span>
                <button type="button" onClick={() => setPreviewArtifact(null)} className="text-faint hover:text-ink">
                  <X size={14} />
                </button>
              </div>
              <pre className="max-h-60 overflow-auto text-[11.5px] whitespace-pre-wrap text-mute">{previewArtifact.content}</pre>
            </div>
          )}
        </section>
      </div>
    </Drawer>
  );
}

export { BookOpen, ShieldCheck, AlertTriangle };
