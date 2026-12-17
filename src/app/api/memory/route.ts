import { connection } from "next/server";
import { listBots, listMemoryProvenance, listRooms } from "@/lib/server/db";
import { InputError } from "@/lib/server/errors";
import { body, handle } from "@/lib/server/http";
import { listAllMemoryDocuments, writeScopedMemory } from "@/lib/server/memory-files";

export async function GET() {
  await connection();
  return handle(async () => {
    const [bots, rooms, provenance] = await Promise.all([listBots(), listRooms(), listMemoryProvenance(undefined, 120)]);
    const documents = listAllMemoryDocuments(
      bots.map((b) => b.id),
      rooms.map((r) => r.id),
    );
    return { documents, provenance };
  });
}

export async function PUT(request: Request) {
  return handle(async () => {
    const { scopeKey, content, why } = await body<{ scopeKey?: string; content?: string; why?: string }>(request);
    if (!scopeKey?.trim()) throw new InputError("Missing scopeKey.");
    if (typeof content !== "string") throw new InputError("Missing content.");
    const document = writeScopedMemory(scopeKey, content, { why: why || "Edited in Memory Manager", source: "memory_manager_ui" });
    return { document };
  });
}
