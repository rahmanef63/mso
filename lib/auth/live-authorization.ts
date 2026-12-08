import { currentSessionPolicy, getApprovedDevice } from "./device-store";
import { isActiveEphemeralViewerSession } from "./ephemeral-viewer";
import { configuredSessionCookieScope } from "./session-cookie";
import { deviceSessionValid } from "./live-session";
import { roleAtLeast, type DeviceRole } from "./roles";
import {
  isEphemeralViewerDeviceId,
  MAX_EPHEMERAL_VIEWER_TTL_MS,
  type SessionPayload,
} from "./session";

export async function liveSessionAuthorized(session: SessionPayload, role: DeviceRole): Promise<boolean> {
  if (!session.device_id) return false;
  if (session.ephemeral_viewer === true) {
    if (!roleAtLeast("viewer", role)) return false;
    const ttl = session.expires_at - session.issued_at;
    if (
      !isEphemeralViewerDeviceId(session.device_id) ||
      ttl <= 0 ||
      ttl > MAX_EPHEMERAL_VIEWER_TTL_MS ||
      session.expires_at <= Date.now() ||
      !isActiveEphemeralViewerSession(session.device_id)
    ) {
      return false;
    }
    const policy = await currentSessionPolicy(configuredSessionCookieScope());
    return session.cookie_scope === policy.scope && session.cookie_epoch === policy.epoch;
  }
  const [device, policy] = await Promise.all([getApprovedDevice(session.device_id), currentSessionPolicy(configuredSessionCookieScope())]);
  return deviceSessionValid(session, device) && roleAtLeast(device.role, role) &&
    session.cookie_scope === policy.scope && session.cookie_epoch === policy.epoch;
}
