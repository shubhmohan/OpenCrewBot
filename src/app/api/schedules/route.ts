import { connection } from "next/server";
import { InputError } from "@/lib/server/errors";
import { body, handle } from "@/lib/server/http";
import {
  createScheduledWorkflow,
  deleteScheduledWorkflow,
  getSchedulesOverview,
  toggleScheduledWorkflow,
  triggerScheduledWorkflow,
} from "@/lib/server/scheduler";

export async function GET() {
  await connection();
  return handle(async () => getSchedulesOverview());
}

export async function POST(request: Request) {
  return handle(async () => {
    const input = await body<{
      action?: "create" | "run" | "toggle";
      id?: string;
      enabled?: boolean;
      name?: string;
      description?: string;
      schedule?: string;
      conversationId?: string;
      prompt?: string;
      assignedBotId?: string;
    }>(request);

    if (input.action === "run") {
      if (!input.id) throw new InputError("Missing workflow id.");
      return { run: await triggerScheduledWorkflow(input.id) };
    }
    if (input.action === "toggle") {
      if (!input.id || typeof input.enabled !== "boolean") throw new InputError("Missing id or enabled flag.");
      return { workflow: await toggleScheduledWorkflow(input.id, input.enabled) };
    }

    if (!input.name?.trim() || !input.prompt?.trim()) {
      throw new InputError("Workflow name and prompt are required.");
    }
    const workflow = await createScheduledWorkflow({
      name: input.name,
      description: input.description || "",
      schedule: input.schedule || "every 60m",
      conversationId: input.conversationId || "room:studio",
      prompt: input.prompt,
      assignedBotId: input.assignedBotId,
    });
    return { workflow };
  });
}

export async function DELETE(request: Request) {
  return handle(async () => {
    const id = new URL(request.url).searchParams.get("id");
    if (!id) throw new InputError("Missing workflow id.");
    await deleteScheduledWorkflow(id);
    return { ok: true };
  });
}
