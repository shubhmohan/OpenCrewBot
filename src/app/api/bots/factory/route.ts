import { createAgentFromPrompt } from "@/lib/server/agent-factory";
import { body, handle } from "@/lib/server/http";
import { InputError } from "@/lib/server/errors";

export async function POST(request: Request) {
  return handle(async () => {
    const { prompt } = await body<{ prompt?: string }>(request);
    if (!prompt?.trim()) throw new InputError("Provide a natural-language description for the agent.");
    const bot = await createAgentFromPrompt(prompt);
    return { bot };
  });
}
