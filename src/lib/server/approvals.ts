// Module G: Three-tier Human Approval & Autonomy Engine + Audit Logs
// - ask ("Ask First"): every external/execute/sensitive action requires approval
// - controlled ("Controlled Access"): pre-approved read/workspace/memory actions run within defined limits; external writes still require approval
// - full ("Full Access"): permitted actions run autonomously and are audited
// Rejected actions are strictly blocked and NEVER execute.
import { randomUUID } from "node:crypto";
import type { ApprovalMode, ApprovalRequest, AuditLogEntry, Bot, ConversationId } from "@/lib/shared/types";
import { getApproval, listApprovals, listAuditLogs, saveApproval, saveAuditLog } from "./db";
import { publish } from "./bus";

type PendingResolver = {
  resolve: (decision: { approved: boolean; reason?: string }) => void;
  actionPreview: string;
};

const g = globalThis as unknown as { __opencrewbotApprovals?: Map<string, PendingResolver> };
const waiters = (g.__opencrewbotApprovals ??= new Map());

export type ActionScope = "read" | "memory" | "workspace" | "external_write" | "browser_write" | "other";

export interface PolicyEvaluation {
  allowedImmediately: boolean;
  requiresApproval: boolean;
  blockedByLimit: boolean;
  decisionLabel: AuditLogEntry["decision"];
  reason: string;
}

export function evaluatePermissionPolicy(
  bot: Pick<Bot, "approval" | "controlledLimits">,
  scope: ActionScope,
  callsThisTurn = 0,
): PolicyEvaluation {
  const mode: ApprovalMode = bot.approval ?? "ask";
  const limits = bot.controlledLimits ?? {
    maxToolCallsPerTurn: 6,
    allowReadTools: true,
    allowMemoryWrites: true,
    allowWorkspaceWrites: true,
    allowExternalWrites: false,
  };

  if (mode === "full") {
    return {
      allowedImmediately: true,
      requiresApproval: false,
      blockedByLimit: false,
      decisionLabel: "auto_full",
      reason: "Full Access mode permits autonomous execution.",
    };
  }

  if (mode === "controlled") {
    if (callsThisTurn >= limits.maxToolCallsPerTurn) {
      return {
        allowedImmediately: false,
        requiresApproval: true,
        blockedByLimit: true,
        decisionLabel: "blocked_limit",
        reason: `Controlled Access per-turn tool limit (${limits.maxToolCallsPerTurn}) reached; human approval required.`,
      };
    }
    if (scope === "read" && limits.allowReadTools) {
      return {
        allowedImmediately: true,
        requiresApproval: false,
        blockedByLimit: false,
        decisionLabel: "auto_controlled",
        reason: "Controlled Access allows read/analysis tools within turn limit.",
      };
    }
    if (scope === "memory" && limits.allowMemoryWrites) {
      return {
        allowedImmediately: true,
        requiresApproval: false,
        blockedByLimit: false,
        decisionLabel: "auto_controlled",
        reason: "Controlled Access allows persistent memory updates within turn limit.",
      };
    }
    if (scope === "workspace" && limits.allowWorkspaceWrites) {
      return {
        allowedImmediately: true,
        requiresApproval: false,
        blockedByLimit: false,
        decisionLabel: "auto_controlled",
        reason: "Controlled Access allows local workspace artifact writes within turn limit.",
      };
    }
    if (scope === "external_write" && limits.allowExternalWrites) {
      return {
        allowedImmediately: true,
        requiresApproval: false,
        blockedByLimit: false,
        decisionLabel: "auto_controlled",
        reason: "Controlled Access explicitly permits external writes.",
      };
    }
    return {
      allowedImmediately: false,
      requiresApproval: true,
      blockedByLimit: false,
      decisionLabel: "approved",
      reason: "Controlled Access requires human approval for external or browser-mutating actions.",
    };
  }

  // Ask First ("ask")
  if (scope === "read") {
    return {
      allowedImmediately: true,
      requiresApproval: false,
      blockedByLimit: false,
      decisionLabel: "auto_controlled",
      reason: "Read-only lookup allowed under Ask First.",
    };
  }
  return {
    allowedImmediately: false,
    requiresApproval: true,
    blockedByLimit: false,
    decisionLabel: "approved",
    reason: "Ask First requires human approval for external or mutating actions.",
  };
}

export async function recordAudit(entry: Omit<AuditLogEntry, "id" | "createdAt">): Promise<AuditLogEntry> {
  const full: AuditLogEntry = {
    id: randomUUID(),
    createdAt: new Date().toISOString(),
    ...entry,
  };
  await saveAuditLog(full);
  publish({ type: "approvals-changed" });
  return full;
}

export async function createApprovalRequest(input: {
  planId?: string;
  taskId?: string;
  conversationId?: ConversationId;
  botId: string;
  botName: string;
  toolName: string;
  actionTitle: string;
  preview: string;
  payload: Record<string, unknown>;
  riskLevel: "low" | "medium" | "high";
  permissionMode: ApprovalMode;
}): Promise<ApprovalRequest> {
  const req: ApprovalRequest = {
    id: randomUUID(),
    status: "pending",
    createdAt: new Date().toISOString(),
    executed: false,
    ...input,
  };
  await saveApproval(req);
  publish({ type: "approvals-changed", approvalId: req.id });
  return req;
}

/** Pause execution until the human approves or rejects in the Approval Centre or API. */
export function waitForApprovalDecision(approvalId: string, timeoutMs = 15 * 60 * 1000): Promise<{ approved: boolean; reason?: string }> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (waiters.has(approvalId)) {
        waiters.delete(approvalId);
        void decideApproval(approvalId, false, "Timed out waiting for human approval.");
        resolve({ approved: false, reason: "Timed out waiting for human approval." });
      }
    }, timeoutMs);

    waiters.set(approvalId, {
      actionPreview: approvalId,
      resolve: (res: { approved: boolean; reason?: string }) => {
        clearTimeout(timer);
        resolve(res);
      },
    });
  });
}

export async function decideApproval(
  approvalId: string,
  approve: boolean,
  reason?: string,
  decidedBy = "human-reviewer",
): Promise<ApprovalRequest> {
  const existing = await getApproval(approvalId);
  if (!existing) throw new Error("Approval request not found.");
  if (existing.status !== "pending") return existing;

  const updated: ApprovalRequest = {
    ...existing,
    status: approve ? "approved" : "rejected",
    decidedAt: new Date().toISOString(),
    decidedBy,
    reason: reason || (approve ? "Approved by human reviewer." : "Rejected by human reviewer. Execution blocked."),
    // Strictly false on rejection — rejected actions NEVER execute.
    executed: existing.executed && approve,
  };
  await saveApproval(updated);

  await recordAudit({
    botId: updated.botId,
    botName: updated.botName,
    toolName: updated.toolName,
    permissionMode: updated.permissionMode,
    decision: approve ? "approved" : "rejected",
    actionPreview: `${updated.actionTitle}: ${updated.preview}`.slice(0, 300),
    executed: false, // Execution, if approved, updates this after running
    planId: updated.planId,
    taskId: updated.taskId,
    details: updated.reason,
  });

  const waiter = waiters.get(approvalId);
  if (waiter) {
    waiters.delete(approvalId);
    waiter.resolve({ approved: approve, reason: updated.reason });
  }
  publish({ type: "approvals-changed", approvalId });
  return updated;
}

export async function markApprovalExecuted(approvalId: string, executionResult: string): Promise<void> {
  const existing = await getApproval(approvalId);
  if (!existing || existing.status !== "approved") return;
  await saveApproval({ ...existing, executed: true, executionResult });
  publish({ type: "approvals-changed", approvalId });
}

export async function cancelPendingApprovalsForPlan(planId: string): Promise<void> {
  const all = await listApprovals(200);
  for (const a of all) {
    if (a.planId === planId && a.status === "pending") {
      await saveApproval({
        ...a,
        status: "cancelled",
        decidedAt: new Date().toISOString(),
        decidedBy: "system",
        reason: "Task plan cancelled.",
        executed: false,
      });
      await recordAudit({
        botId: a.botId,
        botName: a.botName,
        toolName: a.toolName,
        permissionMode: a.permissionMode,
        decision: "cancelled",
        actionPreview: `${a.actionTitle}: ${a.preview}`.slice(0, 300),
        executed: false,
        planId,
        taskId: a.taskId,
        details: "Cancelled before execution.",
      });
      const waiter = waiters.get(a.id);
      if (waiter) {
        waiters.delete(a.id);
        waiter.resolve({ approved: false, reason: "Cancelled." });
      }
    }
  }
  publish({ type: "approvals-changed" });
}

export async function getApprovalsAndAudit() {
  const [approvals, auditLogs] = await Promise.all([listApprovals(100), listAuditLogs(150)]);
  return { approvals, auditLogs };
}
