import { readFileSync } from "node:fs";
import { MsoResponse } from "@/lib/http/mso-fetch";

// Rust embeds the same browser program. Keep each runtime's cache key tied to its build.
const BUILD_ID = process.env.NEXT_PUBLIC_BUILD_ID || "dev";
const SW = readFileSync(new URL("./worker.js", import.meta.url), "utf8")
  .replaceAll("__MSO_BUILD_ID__", () => BUILD_ID);

export function handleGetSw(): MsoResponse {
  return new MsoResponse(SW, {
    headers: {
      "Content-Type": "application/javascript; charset=utf-8",
      "Cache-Control": "no-cache, no-store, must-revalidate",
      "Service-Worker-Allowed": "/",
    },
  });
}
