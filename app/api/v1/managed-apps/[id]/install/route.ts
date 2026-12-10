import { handlePostManagedAppInstall } from "./handler";

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return handlePostManagedAppInstall(req, id);
}
