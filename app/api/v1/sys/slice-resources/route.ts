import { handleGetSliceResources } from "./handler";

export async function GET(req: Request) {
  return handleGetSliceResources(req);
}
