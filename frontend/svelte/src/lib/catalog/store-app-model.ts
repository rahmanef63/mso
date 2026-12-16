import type { AppCatalogSnapshot, ConnectedAppManifest } from "./catalog-api.ts";
import type { ShellAppRegistryRow } from "./catalog-registry-api.ts";
import type { ManagedAppItem } from "../managed-apps/managed-apps-api.ts";
import type { UpdateStatus } from "../managed-apps/appdeck-schema.ts";
import { buildCatalogCards, classifyConnected, MANAGED_META, safeExternalUrl, type CatalogCard, type CatalogCategoryId, type CatalogSortId } from "./catalog-model.ts";

export type StoreSection = "discover" | "installed" | "updates";
export type StoreFilter = { section: StoreSection; query: string; category: CatalogCategoryId; sort: CatalogSortId };
export const STORE_SECTIONS: ReadonlyArray<{ id: StoreSection; label: string; icon: string }> = [
  { id: "discover", label: "Discover", icon: "grid" },
  { id: "installed", label: "Installed", icon: "check" },
  { id: "updates", label: "Updates", icon: "download" },
];
export type StoreApp = CatalogCard & {
  managed?: ManagedAppItem;
  registered?: ShellAppRegistryRow;
  manifest?: ConnectedAppManifest;
};

export function buildStoreApps(
  catalog: AppCatalogSnapshot | null,
  managed: readonly ManagedAppItem[],
  registered: readonly ShellAppRegistryRow[],
): StoreApp[] {
  const cards = new Map<string, StoreApp>();
  const catalogEntries = catalog?.entries ?? [];
  const manifests = new Map(catalogEntries.flatMap((entry) =>
    entry.kind === "connected" ? [[entry.manifest.id, entry.manifest] as const] : []));
  if (catalog) {
    for (const card of buildCatalogCards(catalog)) cards.set(card.key, {
      ...card, manifest: card.kind === "connected" ? manifests.get(card.id) : undefined,
      searchText: card.kind === "connected" ? manifests.get(card.id)?.version : undefined,
    });
  }
  for (const app of managed) {
    const key = `managed:${app.id}`;
    const meta = Object.hasOwn(MANAGED_META, app.id) ? MANAGED_META[app.id] : undefined;
    cards.set(key, {
      key, id: app.id, kind: "managed", kindLabel: "Managed App", managed: app,
      searchText: [app.state, app.version, app.installationType].join(" "),
      title: meta?.title ?? app.name, summary: meta?.summary ?? (app.description || "Managed runtime"),
      category: meta?.category ?? "productivity", meta: "MSO host", launchUrl: null,
      spotlight: cards.get(key)?.spotlight ?? false,
    });
  }
  for (const app of registered) {
    const key = `connected:${app.id}`;
    const manifest = app.manifest;
    cards.set(key, {
      key, id: app.id, kind: "connected", kindLabel: "Connected App", registered: app, manifest,
      searchText: [app.origin, manifest?.version].join(" "),
      title: app.title.trim() || app.id, summary: app.description.trim() || manifest?.description || "Registered app",
      category: classifyConnected(app.id, `${app.title} ${app.description}`),
      meta: manifest?.publisher ?? "Host registry", launchUrl: null, spotlight: false,
    });
  }
  return [...cards.values()];
}

export function isInstalled(app: StoreApp): boolean {
  return app.managed?.installed === true || Boolean(app.registered);
}

export function matchesStoreSection(app: StoreApp, section: StoreSection, update?: UpdateStatus): boolean {
  if (section === "installed") return isInstalled(app);
  if (section === "updates") return app.managed?.installed === true && update?.updateAvailable === true;
  return true;
}

export function registeredLaunchUrl(app?: ShellAppRegistryRow): string | null {
  if (!app || app.blocked) return null;
  const url = safeExternalUrl(app.url);
  if (!url || new URL(url).origin !== app.origin) return null;
  if (app.renderer === "iframe" && !url.startsWith("https:")) return null;
  return url;
}

export function managedWorkspaceId(app: ManagedAppItem): "n8n" | "t3" | null {
  if (!app.installed || app.state !== "running" || !app.dashboardAvailable) return null;
  return app.id === "n8n" || app.id === "t3" ? app.id : null;
}

export type StoreAction = { label: string; kind: "open" | "manage" | "connect"; href?: string };

export function storeAppAction(
  app: StoreApp, options: { canRegister: boolean; demo: boolean; workspaceLauncher: boolean; update?: UpdateStatus },
): StoreAction | undefined {
  if (app.registered) {
    const url = registeredLaunchUrl(app.registered);
    if (url) return { label: "Open", kind: "open", ...(app.registered.renderer === "remote" ? { href: url } : {}) };
    return;
  }
  if (app.kind === "connected") {
    if (app.manifest && options.canRegister) return { label: "Connect", kind: "connect" };
    return;
  }
  const managed = app.managed;
  if (!managed || options.demo) return;
  if (!managed.installed) return { label: "Install", kind: "manage" };
  if (options.update?.updateAvailable === true && options.update.capabilities?.apply !== false) {
    return { label: "Update", kind: "manage" };
  }
  if (options.workspaceLauncher && managedWorkspaceId(managed)) return { label: "Open", kind: "open" };
  const href = managed.dashboardAvailable ? safeExternalUrl(managed.publicDashboardUrl) : null;
  if (href) return { label: "Open", kind: "open", href };
  return { label: "Manage", kind: "manage" };
}

export function catalogAppStatus(app: StoreApp): string | null {
  if (app.registered) return app.registered.blocked ? "Blocked" : "Connected";
  if (!app.managed) return null;
  if (!app.managed.installed) return "Available";
  return app.managed.state === "running" && app.managed.healthy !== false ? "Running" : "Installed";
}
