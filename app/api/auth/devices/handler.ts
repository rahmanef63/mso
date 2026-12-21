import { MsoRequest, MsoResponse } from "@/lib/http/mso-fetch";
import { readRequestJson } from "@/lib/security/request-body";
import {
  approveDevice,
  isApproved,
  isValidDeviceId,
  listDevices,
  publicDeviceStore,
  revokeDevice,
  setDeviceRole,
} from "@/lib/auth/device-store";
import { getSessionContext } from "@/lib/auth/require-session";
import { DeviceRoleError, isDeviceRole } from "@/lib/auth/roles";
import { terminateCamoufoxSessions } from "@/lib/camoufox/service";
import { audit } from "@/lib/host/audit-api";

async function ownerContext() {
  const context = await getSessionContext();
  if (!context || context.role !== "owner") return null;
  return context;
}

export async function handleGetDevices(): Promise<Response> {
  if (!(await ownerContext())) {
    return MsoResponse.json({ error: "Owner role required" }, { status: 403 });
  }
  return MsoResponse.json(publicDeviceStore(await listDevices()), { headers: { "Cache-Control": "no-store" } });
}

export async function handlePostDevices(req: MsoRequest): Promise<Response> {
  const context = await ownerContext();
  if (!context) return MsoResponse.json({ error: "Owner role required" }, { status: 403 });

  let body: { action?: string; deviceId?: string; label?: string; role?: unknown };
  try {
    body = await readRequestJson(req, 16 * 1024);
  } catch {
    return MsoResponse.json({ error: "Invalid request body" }, { status: 400 });
  }
  const { action, deviceId, label } = body;
  if (!isValidDeviceId(deviceId)) {
    return MsoResponse.json({ error: "Missing or invalid device id" }, { status: 400 });
  }
  if ((action === "revoke" || action === "set_role") && deviceId === context.session.device_id) {
    return MsoResponse.json(
      { error: "Use another owner device or the local CLI to change this device" },
      { status: 409 },
    );
  }

  try {
    if (action === "approve") {
      // Least privilege in the web UI: an omitted role creates a viewer. The local
      // bootstrap CLI preserves its historical owner default separately.
      const role = body.role === undefined ? "viewer" : body.role;
      if (!isDeviceRole(role)) return MsoResponse.json({ error: "Invalid device role" }, { status: 400 });
      await approveDevice(deviceId, typeof label === "string" ? label : undefined, role);
      await audit({
        action: "auth.device",
        actor: context.session.device_id,
        target: deviceId,
        detail: `approved as ${role}`,
      });
    } else if (action === "set_role") {
      if (!isDeviceRole(body.role)) return MsoResponse.json({ error: "Invalid device role" }, { status: 400 });
      await setDeviceRole(deviceId, body.role);
      if (body.role === "viewer") await terminateCamoufoxSessions().catch(() => {});
      await audit({
        action: "auth.device",
        actor: context.session.device_id,
        target: deviceId,
        detail: `role=${body.role}`,
      });
    } else if (action === "revoke") {
      const wasApproved = await isApproved(deviceId);
      // Revoke first: after this write, the target cannot start a new request or
      // reconnect. Then tear down the shared VNC unit to evict a live socket.
      await revokeDevice(deviceId);
      await audit({
        action: "auth.device",
        actor: context.session.device_id,
        target: deviceId,
        detail: "revoked",
      });
      if (wasApproved) {
        try {
          await terminateCamoufoxSessions();
        } catch {
          return MsoResponse.json(
            { error: "device_revoked_browser_teardown_failed", revoked: true },
            { status: 503, headers: { "Cache-Control": "no-store" } },
          );
        }
      }
    } else {
      return MsoResponse.json({ error: "action must be approve, set_role, or revoke" }, { status: 400 });
    }
  } catch (error) {
    if (error instanceof DeviceRoleError) {
      return MsoResponse.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }

  return MsoResponse.json(
    { ok: true, ...publicDeviceStore(await listDevices()) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
