import { MsoRequest } from "@/lib/http/mso-fetch";
import { handleGetModularFeatureAsset } from "@/lib/features/http-service";

export async function GET(
  _request: MsoRequest,
  context: { params: Promise<{ id: string; path: string[] }> },
) {
  const { id, path } = await context.params;
  return handleGetModularFeatureAsset(id, path);
}
