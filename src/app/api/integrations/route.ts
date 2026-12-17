import { connection } from "next/server";
import { handle } from "@/lib/server/http";
import { listArtifacts, listIntegrationsCatalog, readArtifact } from "@/lib/server/workspace-tools";

export async function GET(request: Request) {
  await connection();
  return handle(async () => {
    const artifact = new URL(request.url).searchParams.get("artifact");
    if (artifact) {
      return { name: artifact, content: readArtifact(artifact) };
    }
    return {
      integrations: listIntegrationsCatalog(),
      artifacts: listArtifacts(),
    };
  });
}
