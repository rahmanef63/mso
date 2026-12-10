import { handleGetManagedAppPreflight } from "./handler";

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return handleGetManagedAppPreflight(req, id);
}
