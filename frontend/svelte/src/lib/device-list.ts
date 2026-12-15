import type { ApprovedDevice, DeviceInventory, PendingDevice } from "./host-api.ts";

export type AccessEntry = { id: string; item: ApprovedDevice | PendingDevice };

export function deviceGlyph(label: string) {
  if (/\b(cli|terminal|shell)\b/i.test(label)) return "terminal";
  if (/iphone|android|ipad|mobile|pixel/i.test(label)) return "phone";
  return "computer";
}

export function accessGroups(inventory: DeviceInventory, currentId: string | null, query: string) {
  const term = query.trim().toLowerCase();
  function matches(item: AccessEntry["item"], id: string) {
    const detail = "role" in item ? item.role : item.ip;
    return [item.label, detail, id].some(value => value.toLowerCase().includes(term));
  }
  function entries(group: DeviceInventory["approved"] | DeviceInventory["pending"]) {
    return Object.entries<AccessEntry["item"]>(group)
      .filter(([id, item]) => matches(item, id))
      .map(([id, item]) => ({ id, item }));
  }
  const approved = entries(inventory.approved).sort((a, b) =>
    Number(b.id === currentId) - Number(a.id === currentId) || activity(b.item) - activity(a.item));
  const requests = entries(inventory.pending).sort((a, b) => activity(b.item) - activity(a.item));
  return [
    { name: "Requests", rows: requests },
    { name: "Approved", rows: approved },
  ].filter(group => group.rows.length);
}

function activity(item: AccessEntry["item"]) {
  return item.lastSeen ?? ("approvedAt" in item ? item.approvedAt : item.firstSeen);
}

const shortDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const longDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export function deviceDate(time: number, precise = false) {
  return Number.isFinite(new Date(time).valueOf()) ? (precise ? longDate : shortDate).format(time) : "Unknown";
}
