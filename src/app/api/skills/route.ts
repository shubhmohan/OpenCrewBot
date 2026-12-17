import { connection } from "next/server";
import type { SkillInput } from "@/lib/shared/types";
import { listSkills } from "@/lib/server/db";
import { InputError } from "@/lib/server/errors";
import { body, handle } from "@/lib/server/http";
import { createOrUpdateSkill, removeSkill } from "@/lib/server/skills";

export async function GET() {
  await connection();
  return handle(async () => ({ skills: await listSkills() }));
}

export async function POST(request: Request) {
  return handle(async () => {
    const input = await body<SkillInput>(request);
    if (!input.name?.trim() || !input.instructions?.trim()) {
      throw new InputError("Skill name and instructions are required.");
    }
    return { skill: await createOrUpdateSkill(input) };
  });
}

export async function DELETE(request: Request) {
  return handle(async () => {
    const id = new URL(request.url).searchParams.get("id");
    if (!id) throw new InputError("Missing skill id.");
    await removeSkill(id);
    return { ok: true };
  });
}
