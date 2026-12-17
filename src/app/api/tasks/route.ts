import { connection } from "next/server";
import { runChiefOfStaffGoal } from "@/lib/server/chief-of-staff";
import { listTaskPlans } from "@/lib/server/db";
import { InputError } from "@/lib/server/errors";
import { body, handle } from "@/lib/server/http";

export async function GET() {
  await connection();
  return handle(async () => ({ plans: await listTaskPlans(50) }));
}

export async function POST(request: Request) {
  return handle(async () => {
    const input = await body<{ conversationId?: string; goal?: string; chiefBotId?: string; waitForCompletion?: boolean }>(request);
    if (!input.goal?.trim()) throw new InputError("Provide a goal for the Chief of Staff.");
    const plan = await runChiefOfStaffGoal({
      conversationId: input.conversationId || "room:studio",
      goal: input.goal.trim(),
      chiefBotId: input.chiefBotId,
      postToTranscript: Boolean(input.conversationId),
      waitForCompletion: Boolean(input.waitForCompletion),
    });
    return { plan };
  });
}
