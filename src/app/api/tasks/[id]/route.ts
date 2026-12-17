import { getTaskPlan } from "@/lib/server/db";
import { InputError } from "@/lib/server/errors";
import { cancelTaskPlan, interruptTaskPlan, resumeTaskPlan } from "@/lib/server/execution-engine";
import { body, handle } from "@/lib/server/http";

export async function GET(_request: Request, context: RouteContext<"/api/tasks/[id]">) {
  return handle(async () => {
    const { id } = await context.params;
    const plan = await getTaskPlan(id);
    if (!plan) throw new InputError("Task plan not found.");
    return { plan };
  });
}

export async function POST(request: Request, context: RouteContext<"/api/tasks/[id]">) {
  return handle(async () => {
    const { id } = await context.params;
    const { action, instruction } = await body<{ action?: "cancel" | "resume" | "interrupt"; instruction?: string }>(request);
    if (action === "cancel") return { plan: await cancelTaskPlan(id) };
    if (action === "resume") return { plan: await resumeTaskPlan(id) };
    if (action === "interrupt") {
      if (!instruction?.trim()) throw new InputError("Provide the new instruction for interruption.");
      return { plan: await interruptTaskPlan(id, instruction) };
    }
    throw new InputError("Unsupported task action.");
  });
}
