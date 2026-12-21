// RFC 9728 section 3.1: metadata for the resource `<origin>/mcp` lives at the
// well-known prefix followed by the resource path. MCP clients that get no
// resource_metadata hint probe this URL before the root document.
import { handleGetProtectedResource, handleOptionsProtectedResource } from "../handler";

export async function OPTIONS() {
  return handleOptionsProtectedResource();
}

export async function GET(req: Request) {
  return handleGetProtectedResource(req);
}
