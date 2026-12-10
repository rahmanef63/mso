import { handleGetModularFeatures } from "@/lib/features/http-service";

export async function GET() {
  return handleGetModularFeatures();
}
