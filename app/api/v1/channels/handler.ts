import { MsoRequest, MsoResponse } from "@/lib/http/mso-fetch";
import { getSessionContext } from "@/lib/auth/require-session";
import { readSetupJson } from "@/lib/infra/setup-http";
import { rateLimited } from "@/lib/host/rate-limit";
import {
  ChannelError,
  channelsSnapshot,
  createChannelConfig,
  deleteChannelConfig,
  sendChannelText,
  testChannel,
  updateChannelConfig,
} from "@/lib/channels";

const headers = { "Cache-Control": "no-store, private", "Referrer-Policy": "no-referrer" };

const failure = (error: unknown) => {
  const value = error instanceof ChannelError ? error : new ChannelError("channel_operation_failed", 400);
  return MsoResponse.json({ error: value.code }, { status: value.status, headers });
};

async function owner() {
  const context = await getSessionContext();
  return context?.role === "owner" ? context : null;
}

export async function handleGetChannels() {
  if (!(await owner())) return MsoResponse.json({ error: "owner_required" }, { status: 403, headers });
  try {
    return MsoResponse.json(await channelsSnapshot(), { headers });
  } catch (error) {
    return failure(error);
  }
}

export async function handlePostChannels(req: MsoRequest) {
  const context = await owner();
  if (!context) return MsoResponse.json({ error: "owner_required" }, { status: 403, headers });
  try {
    const body = await readSetupJson(req, 64 * 1024);
    const action = typeof body.action === "string" ? body.action : "";
    if (rateLimited(`channels:${action}:${context.session.device_id}`, action === "send" ? 60 : 30, 60_000)) {
      throw new ChannelError("rate_limited", 429);
    }
    if (action === "create") {
      if (!body.data || typeof body.data !== "object" || Array.isArray(body.data)) throw new ChannelError("invalid_channel_data");
      return MsoResponse.json(await createChannelConfig(body.data as Record<string, unknown>), { headers });
    }
    if (action === "update") {
      if (typeof body.id !== "string" || !Number.isSafeInteger(body.expectedRevision) || !body.data || typeof body.data !== "object" || Array.isArray(body.data)) {
        throw new ChannelError("invalid_channel_update");
      }
      return MsoResponse.json(await updateChannelConfig(body.id, Number(body.expectedRevision), body.data as Record<string, unknown>), { headers });
    }
    if (action === "delete") {
      if (typeof body.id !== "string" || !Number.isSafeInteger(body.expectedRevision)) throw new ChannelError("invalid_channel_delete");
      return MsoResponse.json(await deleteChannelConfig(body.id, Number(body.expectedRevision)), { headers });
    }
    if (action === "test") {
      if (typeof body.id !== "string") throw new ChannelError("invalid_channel_id");
      return MsoResponse.json(await testChannel(body.id), { headers });
    }
    if (action === "send") {
      if (typeof body.id !== "string" || typeof body.text !== "string") throw new ChannelError("invalid_channel_send");
      return MsoResponse.json(await sendChannelText(body.id, { text: body.text, ...(typeof body.target === "string" ? { target: body.target } : {}) }), { headers });
    }
    throw new ChannelError("unknown_channel_action");
  } catch (error) {
    return failure(error);
  }
}
