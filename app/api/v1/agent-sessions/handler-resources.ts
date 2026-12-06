import { rateLimited } from "@/lib/host/limits-api";
import { listOwnerResources, readOwnerResource } from "@/lib/agent/resource-explorer";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

export async function handleOwnerResources(params: URLSearchParams, principal: string) {
  if (rateLimited(`owner-resources:${principal}`, 90, 60_000))
    return Response.json({ error: "rate_limited" }, { status: 429, headers });
  try {
    if (!params.has("artifact")) return Response.json(await listOwnerResources(params), { headers });
    const artifact = await readOwnerResource(params.get("session") ?? "", params.get("artifact") ?? "");
    if (!artifact) return Response.json({ error: "resource_not_found" }, { status: 404, headers });
    if (params.get("mode") === "preview" && artifact.entry.kind === "report") {
      const text = artifact.bytes.toString("utf8");
      return Response.json({ text: text.slice(0, 32000), truncated: text.length > 32000 }, { headers });
    }
    const preview = params.get("mode") === "preview" && artifact.entry.kind === "screenshot";
    return new Response(Uint8Array.from(artifact.bytes), { headers: {
      ...headers,
      "Content-Type": artifact.entry.mimeType,
      "Content-Disposition": `${preview ? "inline" : "attachment"}; filename="${artifact.entry.filename}"`,
      "Content-Security-Policy": "default-src 'none'; sandbox",
    } });
  } catch (error) {
    const invalid = error instanceof Error && error.message === "invalid resource filter";
    return Response.json({ error: invalid ? "invalid_resource_filter" : "resource_unavailable" }, {
      status: invalid ? 400 : 503, headers,
    });
  }
}
