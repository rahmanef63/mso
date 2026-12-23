import { safeProviderFetch } from "@/lib/host/ssrf";
import { credentialHeader, redactSecret } from "./credential-header";
import { CUSTOM_API_METHODS, CUSTOM_API_PROVIDER, customApiMethods, customApiUrl } from "./custom-api-config";
import { directConnectionValues } from "./connection-service";
import { IntegrationError, type ConnectionSelector } from "./identity";

const TIMEOUT_MS = 20_000;
const MAX_REQUEST = 64 * 1024;
const MAX_RESPONSE = 256 * 1024;

async function boundedText(response: Response): Promise<{ text: string; truncated: boolean }> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (response.body) for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    if (size + chunk.byteLength > MAX_RESPONSE) return { text: Buffer.concat([...chunks, chunk.subarray(0, MAX_RESPONSE - size)]).toString("utf8"), truncated: true };
    size += chunk.byteLength;
    chunks.push(chunk);
  }
  return { text: Buffer.concat(chunks).toString("utf8"), truncated: false };
}

type ApiRequest = { method?: unknown; path?: unknown; query?: unknown; body?: unknown };

export async function sendCustomApi(values: Record<string, string>, input: ApiRequest) {
  if (!values.baseUrl || !values.apiKey) throw new IntegrationError("required_fields_missing");
  const method = input.method === undefined ? "GET" : String(input.method).toUpperCase();
  if (!CUSTOM_API_METHODS.includes(method)) throw new IntegrationError("invalid_api_method");
  if (!customApiMethods(values.allowedMethods).includes(method)) throw new IntegrationError("api_method_not_allowed", 403);
  const url = customApiUrl(values.baseUrl, input.path, input.query);
  const body = input.body === undefined ? undefined : JSON.stringify(input.body);
  if (body !== undefined && method === "GET") throw new IntegrationError("api_body_not_allowed");
  if (body !== undefined && Buffer.byteLength(body) > MAX_REQUEST) throw new IntegrationError("api_body_too_large", 413);
  const headers = { accept: "application/json, text/*;q=0.8", ...(body === undefined ? {} : { "content-type": "application/json" }), ...credentialHeader(values, values.apiKey) };
  let response: Response, content: Awaited<ReturnType<typeof boundedText>>;
  try {
    // Redirects are not followed, so the key never goes to another address.
    response = await safeProviderFetch(url, { method, headers, body, signal: AbortSignal.timeout(TIMEOUT_MS) });
    content = await boundedText(response);
  } catch { throw new IntegrationError("api_request_failed", 502); }
  const type = response.headers.get("content-type")?.split(";")[0].trim() || null;
  let data: unknown = content.text;
  if (!content.truncated && type?.includes("json")) try { data = JSON.parse(content.text); } catch { /* Shown as text. */ }
  return { status: response.status, ok: response.ok, contentType: type, truncated: content.truncated, body: redactSecret(data, values.apiKey) };
}

export async function runCustomApi(selector: ConnectionSelector, input: ApiRequest) {
  return sendCustomApi(await directConnectionValues(CUSTOM_API_PROVIDER, selector), input);
}

export async function doctorCustomApi(values: Record<string, string>): Promise<string | null> {
  if (!values.baseUrl || !values.apiKey || !values.testPath) return null;
  const result = await sendCustomApi({ ...values, allowedMethods: "GET" }, { path: values.testPath });
  if (!result.ok) throw new Error(`API check returned HTTP ${result.status}`);
  return `API check answered HTTP ${result.status}. Other paths keep their own permission checks.`;
}
