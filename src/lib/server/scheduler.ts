// Module I: Scheduled AI Workflows Engine
// Supports interval/cron expressions, manual execution, pause/resume,
// persistent run history, and failure reporting.
import { randomUUID } from "node:crypto";
import type { ScheduledWorkflow, ScheduleRun } from "@/lib/shared/types";
import { publish } from "./bus";
import { runChiefOfStaffGoal } from "./chief-of-staff";
import { deleteScheduleRow, getSchedule, listScheduleRuns, listSchedules, saveSchedule, saveScheduleRun } from "./db";

const g = globalThis as unknown as { __opencrewbotScheduler?: { timer?: ReturnType<typeof setInterval>; started: boolean } };
const schedState = (g.__opencrewbotScheduler ??= { started: false });

/** Compute next run timestamp from simple intervals ("every 15m", "every 1h", "every 1d") or 5-field cron ("0 9 * * 1"). */
export function computeNextRunIso(scheduleExpr: string, from = new Date()): string {
  const expr = scheduleExpr.trim().toLowerCase();
  const minMatch = expr.match(/every\s+(\d+)\s*m/);
  if (minMatch) return new Date(from.getTime() + Math.max(1, Number(minMatch[1])) * 60_000).toISOString();

  const hrMatch = expr.match(/every\s+(\d+)\s*h/);
  if (hrMatch) return new Date(from.getTime() + Math.max(1, Number(hrMatch[1])) * 3_600_000).toISOString();

  const dayMatch = expr.match(/every\s+(\d+)\s*d/);
  if (dayMatch) return new Date(from.getTime() + Math.max(1, Number(dayMatch[1])) * 86_400_000).toISOString();

  if (expr === "@hourly") return new Date(from.getTime() + 3_600_000).toISOString();
  if (expr === "@daily") return new Date(from.getTime() + 86_400_000).toISOString();
  if (expr === "@weekly") return new Date(from.getTime() + 7 * 86_400_000).toISOString();

  // Basic 5-field cron stepping minute-by-minute up to 7 days
  const parts = expr.split(/\s+/);
  if (parts.length === 5) {
    const matchField = (field: string, value: number) => {
      if (field === "*") return true;
      if (field.startsWith("*/")) {
        const step = Number(field.slice(2));
        return step > 0 && value % step === 0;
      }
      return field.split(",").some((f) => Number(f) === value);
    };
    const cursor = new Date(from.getTime() + 60_000);
    cursor.setSeconds(0, 0);
    for (let i = 0; i < 60 * 24 * 7; i++) {
      if (
        matchField(parts[0], cursor.getMinutes()) &&
        matchField(parts[1], cursor.getHours()) &&
        matchField(parts[2], cursor.getDate()) &&
        matchField(parts[3], cursor.getMonth() + 1) &&
        matchField(parts[4], cursor.getDay())
      ) {
        return cursor.toISOString();
      }
      cursor.setTime(cursor.getTime() + 60_000);
    }
  }

  return new Date(from.getTime() + 24 * 3_600_000).toISOString();
}

export async function createScheduledWorkflow(input: {
  name: string;
  description: string;
  schedule: string;
  conversationId: string;
  prompt: string;
  assignedBotId?: string;
  enabled?: boolean;
}): Promise<ScheduledWorkflow> {
  const wf: ScheduledWorkflow = {
    id: randomUUID().slice(0, 8),
    name: input.name.trim(),
    description: input.description.trim(),
    schedule: input.schedule.trim() || "every 60m",
    conversationId: input.conversationId,
    prompt: input.prompt.trim(),
    assignedBotId: input.assignedBotId,
    enabled: input.enabled ?? true,
    nextRunAt: computeNextRunIso(input.schedule || "every 60m"),
    createdAt: new Date().toISOString(),
  };
  await saveSchedule(wf);
  publish({ type: "schedules-changed", scheduleId: wf.id });
  return wf;
}

export async function toggleScheduledWorkflow(id: string, enabled: boolean): Promise<ScheduledWorkflow> {
  const wf = await getSchedule(id);
  if (!wf) throw new Error("Scheduled workflow not found.");
  const next: ScheduledWorkflow = {
    ...wf,
    enabled,
    nextRunAt: enabled ? computeNextRunIso(wf.schedule) : wf.nextRunAt,
  };
  await saveSchedule(next);
  publish({ type: "schedules-changed", scheduleId: id });
  return next;
}

export async function deleteScheduledWorkflow(id: string): Promise<void> {
  await deleteScheduleRow(id);
  publish({ type: "schedules-changed", scheduleId: id });
}

export async function triggerScheduledWorkflow(id: string): Promise<ScheduleRun> {
  const wf = await getSchedule(id);
  if (!wf) throw new Error("Scheduled workflow not found.");

  const run: ScheduleRun = {
    id: randomUUID().slice(0, 10),
    scheduleId: wf.id,
    scheduleName: wf.name,
    status: "running",
    startedAt: new Date().toISOString(),
  };
  await saveScheduleRun(run);
  await saveSchedule({ ...wf, lastStatus: "running", lastRunAt: run.startedAt });
  publish({ type: "schedules-changed", scheduleId: wf.id });

  try {
    const plan = await runChiefOfStaffGoal({
      conversationId: wf.conversationId,
      goal: wf.prompt,
      chiefBotId: wf.assignedBotId,
      postToTranscript: true,
      waitForCompletion: true,
    });

    const completed: ScheduleRun = {
      ...run,
      status: plan.status === "failed" ? "failed" : "completed",
      completedAt: new Date().toISOString(),
      planId: plan.id,
      summary: (plan.finalDeliverable || plan.title).slice(0, 1500),
      error: plan.status === "failed" ? "One or more tasks failed during scheduled execution." : undefined,
    };
    await saveScheduleRun(completed);
    await saveSchedule({
      ...wf,
      lastRunAt: run.startedAt,
      nextRunAt: computeNextRunIso(wf.schedule),
      lastStatus: completed.status,
      lastError: completed.error,
    });
    publish({ type: "schedules-changed", scheduleId: wf.id });
    return completed;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const failed: ScheduleRun = {
      ...run,
      status: "failed",
      completedAt: new Date().toISOString(),
      error: msg,
    };
    await saveScheduleRun(failed);
    await saveSchedule({
      ...wf,
      lastRunAt: run.startedAt,
      nextRunAt: computeNextRunIso(wf.schedule),
      lastStatus: "failed",
      lastError: msg,
    });
    publish({ type: "schedules-changed", scheduleId: wf.id });
    return failed;
  }
}

export function startSchedulerLoop(): void {
  if (schedState.started) return;
  schedState.started = true;
  schedState.timer = setInterval(async () => {
    try {
      const now = Date.now();
      const all = await listSchedules();
      for (const wf of all) {
        if (!wf.enabled || wf.lastStatus === "running" || !wf.nextRunAt) continue;
        if (new Date(wf.nextRunAt).getTime() <= now) {
          void triggerScheduledWorkflow(wf.id).catch(() => {});
        }
      }
    } catch {
      // keep background loop alive
    }
  }, 30_000);
  if (typeof schedState.timer.unref === "function") schedState.timer.unref();
}

export async function getSchedulesOverview() {
  const [schedules, runs] = await Promise.all([listSchedules(), listScheduleRuns(undefined, 50)]);
  return { schedules, runs };
}
