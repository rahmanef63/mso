import { createSecretKey, randomBytes, scrypt, webcrypto, type KeyObject } from "node:crypto";

type Binding = {
  snapshot: KeyObject;
  revision: string;
  preference?: { seed: string; id: Promise<string> };
};

export const supported = ["openai", "anthropic", "openai-codex"] as const;
const bindings = new Map<string, Binding>();
const opaqueId = () => randomBytes(32).toString("hex");
const unsupported = opaqueId();

// Keep one private comparison key per supported provider. A changed credential
// gets fresh randomness, including when a previous environment key returns.
export function revisionFor(provider: string, values: unknown[]): string {
  if (!supported.some(id => id === provider)) return unsupported;
  const bytes = Buffer.from(JSON.stringify(values));
  const snapshot = createSecretKey(bytes);
  bytes.fill(0);
  const previous = bindings.get(provider);
  if (previous?.snapshot.equals(snapshot)) return previous.revision;
  const revision = opaqueId();
  bindings.set(provider, { snapshot, revision });
  return revision;
}

export function currentRevision(provider: string, revision: string) {
  return bindings.get(provider)?.revision === revision;
}

// Only a verified owner needs a durable preference key. Share concurrent work
// for the same revision and salt. Never derive it from a rotating OAuth token.
function preferenceId(identity: string, salt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    scrypt(identity, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (error, key) => {
      if (error) reject(error);
      else resolve("s1:" + key.toString("hex"));
    });
  });
}

export async function accountKeys(provider: string, revision: string, identity: string,
  seed: string, accounts: Record<string, string[]>) {
  const binding = bindings.get(provider);
  if (!binding || binding.revision !== revision || !identity) throw new Error("Stale account");
  if (binding.preference?.seed !== seed) {
    const id = preferenceId(identity, "alfa:s1:" + provider + ":" + seed);
    binding.preference = { seed, id };
    id.catch(() => { if (binding.preference?.id === id) delete binding.preference; });
  }
  const id = await binding.preference.id;
  if (Object.hasOwn(accounts, id)) return { id };

  // Earlier drafts indexed preferences by a MAC. Verify existing entries
  // only, and retire the matching one on the owner's next explicit save.
  const legacy = Object.keys(accounts).filter(key => /^[a-f0-9]{64}$/.test(key));
  if (legacy.length) {
    const key = await webcrypto.subtle.importKey("raw", Buffer.from(seed),
      { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    const data = Buffer.from(JSON.stringify([provider, identity]));
    try {
      for (const entry of legacy) {
        if (await webcrypto.subtle.verify("HMAC", key, Buffer.from(entry, "hex"), data)) return { id, legacy: entry };
      }
    } finally {
      data.fill(0);
    }
  }
  return { id };
}
