import { handleDeleteFs } from "./handler";

export async function DELETE(req: Request) {
  return handleDeleteFs(req);
}
