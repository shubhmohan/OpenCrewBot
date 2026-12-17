import { connection } from "next/server";
import { handle } from "@/lib/server/http";
import { getUsageSummary } from "@/lib/server/models";

export async function GET() {
  await connection();
  return handle(async () => getUsageSummary());
}
