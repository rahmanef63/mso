// The two action steps with the most checks: matching a control and receiving a download.
import { createHash } from "node:crypto";
import { LIMIT, fail, resourceUrl, safe } from "./agent-policy.mjs";

// Confirms that the captured element is still the one named control, and that its link is in scope.
export async function resolveTarget({ page, command: c, spec, ref, allowed }) {
  const loc = page.getByRole(spec.role, { name: spec.name, exact: true });
  if (await loc.count() !== 1) return fail("stale_target");
  const [visible, retained, link, writable] = await Promise.all([
    loc.isVisible(), loc.evaluate((el, captured) => el === captured && el.isConnected, ref),
    ref.evaluate((el) => el.closest("a[href]")?.href ?? null),
    c.op !== "type" || ref.evaluate((el) => el.matches('textarea,input[type=text],input[type=search],input:not([type])')
      && !el.matches("[readonly],[disabled]") && !/(pass|token|email|user(name)?|otp|cc-|tel)/i.test(
        [el.type,el.name,el.autocomplete,el.id,el.getAttribute("aria-label"),el.placeholder].filter(Boolean).join(" "))),
  ]);
  if (!visible || !retained) return fail("stale_target");
  if (!writable) return fail("sensitive_or_unsupported_input");
  if (link && !allowed(link)) return fail("outside_scope");
  if (c.op === "download") {
    if (spec.downloadUrl && link && resourceUrl(spec.downloadUrl) !== resourceUrl(link)) return fail("download_target_mismatch");
    const expectedDownload = resourceUrl(spec.downloadUrl ?? link);
    if (!expectedDownload || !allowed(expectedDownload)) return fail("unbound_download");
    return { ok: true, expectedDownload };
  }
  return { ok: true };
}

export async function receiveDownload({ page, ref, spec, expectedDownload, timeoutMs, assertLease, store }) {
  const [download] = await Promise.all([
    page.waitForEvent("download", {
      timeout: timeoutMs, predicate: (d) => resourceUrl(d.url()) === expectedDownload,
    }), ref.click({ timeout: timeoutMs }),
  ]);
  try {
    if (resourceUrl(download.url()) !== expectedDownload) throw safe("download_target_mismatch");
    const stream = await download.createReadStream();
    if (!stream) throw safe("download_failed");
    const chunks = []; let size = 0;
    for await (const chunk of stream) {
      size += chunk.length;
      if (size > LIMIT.artifact) { stream.destroy(); throw safe("artifact_too_large"); }
      chunks.push(chunk);
    }
    assertLease();
    const bytes = Buffer.concat(chunks), sha256 = createHash("sha256").update(bytes).digest("hex");
    if (spec.expectedSha256 && spec.expectedSha256 !== sha256) throw safe("download_integrity_mismatch");
    // Store before the download is deleted, while the lease check above still holds.
    store(bytes, sha256);
  } finally { await download.delete().catch(() => {}); }
}
