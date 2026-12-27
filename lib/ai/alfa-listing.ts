import { beginListing, finishListing, StaleConnection } from "@/lib/config/alfa-access";
import { commitCodexRefresh, ownerConnection, readConfig } from "@/lib/config/store";
import { PROVIDERS } from "@/lib/models";
import { discoverEndpointModels } from "@/lib/models/discover.js";
import { codexModels, ensureFreshCodex } from "./oauth/codex";

// Only the owner's explicit verification command reaches this code. No prompt,
// generation, public catalog, custom URL or inference fallback is involved.
export async function verifyAlfaListing(provider: string, expected: string) {
  const current = async (revision: string) => {
    const c = await ownerConnection(await readConfig(undefined, true), provider);
    if (!c.eligible || revision !== c.revision) throw new StaleConnection();
    return c;
  };
  let c = await current(expected);
  const nonce = beginListing(c);
  let ids: string[];
  if (c.bundle) {
    const fresh = await ensureFreshCodex(c.bundle);
    if (fresh !== c.bundle) c = await current(await commitCodexRefresh(c.revision, fresh));
    else c = await current(c.revision);
    ids = await codexModels(fresh);
  } else {
    if (provider !== "anthropic" && provider !== "openai") throw new StaleConnection();
    const { baseUrl } = PROVIDERS[provider];
    const rows = await discoverEndpointModels({ baseUrl, apiKey: c.apiKey, protocol: provider }, { timeoutMs: 10_000 });
    ids = rows.map(row => row.id);
  }
  if (!finishListing(await current(c.revision), nonce, ids)) throw new Error("No verified chat models");
}
