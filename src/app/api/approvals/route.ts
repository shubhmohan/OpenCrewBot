import { connection } from "next/server";
import { decideApproval, getApprovalsAndAudit } from "@/lib/server/approvals";
import { getBot } from "@/lib/server/db";
import { InputError } from "@/lib/server/errors";
import { body, handle } from "@/lib/server/http";
import { executeExternalAction } from "@/lib/server/workspace-tools";

export async function GET() {
  await connection();
  return handle(async () => getApprovalsAndAudit());
}

export async function POST(request: Request) {
  return handle(async () => {
    const input = await body<{
      mode?: "decide" | "request";
      approvalId?: string;
      approve?: boolean;
      reason?: string;
      botId?: string;
      provider?: "github" | "slack" | "gmail" | "notion";
      action?: string;
      target?: string;
      payload?: Record<string, unknown>;
    }>(request);

    if (input.mode === "request") {
      const bot = input.botId ? await getBot(input.botId) : null;
      if (!bot) throw new InputError("Select a valid agent.");
      const res = await executeExternalAction(
        bot,
        {
          provider: input.provider || "slack",
          action: input.action || "send_message",
          target: input.target || "#general",
          payload: input.payload ?? { text: "External action preview" },
        },
        { waitForHuman: false },
      );
      return { result: res };
    }

    if (!input.approvalId || typeof input.approve !== "boolean") {
      throw new InputError("Provide approvalId and approve boolean.");
    }
    const approval = await decideApproval(input.approvalId, input.approve, input.reason);
    return { approval };
  });
}
