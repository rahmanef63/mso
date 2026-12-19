import type { sessionConsentOffer } from "./session-consent";

type Offer = NonNullable<Awaited<ReturnType<typeof sessionConsentOffer>>>;

export const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export function hiddenInputs(fields: Record<string, string>) {
  return Object.entries(fields)
    .map(([key, value]) => `<input type="hidden" name="${esc(key)}" value="${esc(value)}">`)
    .join("");
}

export function sessionView(offer: Offer, fields: Record<string, string>) {
  const active = offer.activeUntil !== null;
  const duration = offer.expiresInSeconds < 60 ? `${offer.expiresInSeconds} detik` : `${Math.floor(offer.expiresInSeconds / 60)} menit`;
  const expiry = offer.activeUntil === null
    ? `Maksimal ${duration} tanpa akses offline.`
    : `Berlaku hingga <time datetime="${new Date(offer.activeUntil).toISOString()}">${new Date(offer.activeUntil).toUTCString()}</time> tanpa akses offline.`;
  const project = active
    ? offer.project
      ? `<p>Proyek <bdi><code>${esc(offer.project)}</code></bdi></p>${hiddenInputs({ session_project: offer.project })}`
      : "<p>Tanpa akses proyek.</p>"
    : `<label>ID proyek (opsional)<input type="text" name="session_project" maxlength="288" autocomplete="off"
        placeholder="Kosongkan untuk bantuan saja" spellcheck="false" dir="auto"></label>`;
  const actions = active
    ? `<button type="submit" name="session_approval" value="reuse">Gunakan izin sesi</button>
       <button class="btn-secondary" type="submit" name="session_approval" value="revoke">Cabut izin sesi</button>`
    : `<button type="submit" name="session_approval" value="grant">Izinkan semua untuk sesi ini</button>`;

  return `<form lang="id" class="session" method="POST" action="/oauth/authorize" aria-labelledby="session-heading">
    ${hiddenInputs({ ...fields, offline_access: "0", scope: "read", session_proof: offer.proof })}
    <h2 id="session-heading">${active ? "Izin sesi aktif" : "Izin terbatas untuk satu sesi"}</h2>
    <p>Perangkat pemilik <bdi><strong>${esc(offer.account)}</strong></bdi> · ${expiry}</p>
    <p>Hanya bantuan alat MCP dan metadata proyek pilihan. Tidak termasuk berkas, kredensial, perubahan, deploy, atau penghapusan.</p>
    <!-- Suppress implicit approval when Enter is pressed in the project field. -->
    <button hidden type="submit" disabled></button>
    ${project}
    <div class="actions">${actions}
      <button type="submit" class="btn-secondary" name="session_approval" value="deny">Tolak</button>
    </div>
  </form>`;
}
