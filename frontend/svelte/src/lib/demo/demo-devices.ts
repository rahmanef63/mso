import type { DeviceInventory } from "../host-api.ts";

/** One offline inventory per demo session. It never reaches an auth endpoint. */
export function demoDevices(epoch: number) {
  const hour = 3_600_000;
  const inventory: DeviceInventory = {
    approved: {
      "demo-visitor": { label: "MSO Interactive Demo", approvedAt: epoch, lastSeen: epoch, role: "owner" },
      "demo-desktop": { label: "Edge · Windows", approvedAt: epoch - 32 * hour, lastSeen: epoch - hour, role: "operator" },
      "demo-mobile": { label: "Safari · iPhone", approvedAt: epoch - 70 * hour, lastSeen: epoch - 25 * hour, role: "viewer" },
      "demo-cli": { label: "MSO CLI", approvedAt: epoch - 64 * hour, role: "operator" },
    },
    pending: {
      "demo-android": { label: "Chrome · Android", firstSeen: epoch, lastSeen: epoch, attempts: 1, ip: "192.0.2.7" },
    },
  };
  function update({ deviceId, action, role }: Record<string, unknown>): number {
    if (deviceId === "demo-visitor") return 409;
    if (typeof deviceId !== "string") return 400;
    const approved = Object.hasOwn(inventory.approved, deviceId);
    if (action === "revoke" && approved) {
      delete inventory.approved[deviceId];
      return 200;
    }
    if (role !== "viewer" && role !== "operator" && role !== "owner") return 400;
    if (action === "approve" && Object.hasOwn(inventory.pending, deviceId)) {
      inventory.approved[deviceId] = { label: inventory.pending[deviceId].label, approvedAt: Date.now(), role };
      delete inventory.pending[deviceId];
      return 200;
    }
    if (action === "set_role" && approved) {
      inventory.approved[deviceId].role = role;
      return 200;
    }
    return 404;
  }
  return { inventory, update };
}
