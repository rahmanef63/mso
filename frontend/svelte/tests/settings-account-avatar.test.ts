import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ApiError,
  ICON_ROUTE_LIMIT_BYTES,
  ICON_TRANSPORT_LIMIT_BYTES,
  iconFileProblem,
  iconUploadError,
  readAccountAvatar,
  removeAccountIcon,
  uploadAccountIcon,
  validateIconUpload,
} from "../src/lib/settings/settings-account-api.ts";

const signal = new AbortController().signal;
const bridge = { surface: "web" as const, apiBaseOrigin: null };

const imageProfile = { name: "Owner", icon: { type: "image", src: "data:image/webp;base64,AAAA" } };

function blobOf(type: string, bytes: number): Blob {
  return new Blob([new Uint8Array(bytes)], { type });
}

test("limits mirror the transport and the route", () => {
  assert.equal(ICON_TRANSPORT_LIMIT_BYTES, 1024 * 1024);
  assert.equal(ICON_ROUTE_LIMIT_BYTES, 8 * 1024 * 1024);
});

test("iconFileProblem accepts only the decodable image types", () => {
  for (const type of ["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"]) {
    assert.equal(iconFileProblem({ type, size: 2048 }), null, type);
  }
  for (const type of ["image/svg+xml", "image/heic", "application/pdf", "text/html", ""]) {
    assert.match(String(iconFileProblem({ type, size: 2048 })), /PNG, JPEG, WebP, GIF, or AVIF/);
  }
  assert.match(String(iconFileProblem({ type: "image/png", size: 0 })), /could not be decoded/);
  assert.match(String(iconFileProblem({ type: "image/png", size: ICON_ROUTE_LIMIT_BYTES + 1 })), /too large/);
});

test("validateIconUpload gates on the 1 MiB transport limit before the route limit", () => {
  assert.equal(validateIconUpload("image/png", 1024), null);
  assert.equal(validateIconUpload("image/png", ICON_TRANSPORT_LIMIT_BYTES), null);
  assert.match(String(validateIconUpload("image/png", ICON_TRANSPORT_LIMIT_BYTES + 1)), /too large/);
  assert.match(String(validateIconUpload("image/png", 0)), /could not be decoded/);
  assert.match(String(validateIconUpload("image/png", Number.NaN)), /could not be decoded/);
  assert.match(String(validateIconUpload("image/svg+xml", 1024)), /PNG, JPEG/);
});

test("iconUploadError maps every server code and falls back to the status", () => {
  assert.match(iconUploadError("too_large", 413), /too large/);
  assert.match(iconUploadError("unsupported_type", 415), /PNG, JPEG/);
  assert.match(iconUploadError("owner_required", 403), /Owner device/);
  assert.match(iconUploadError("demo", 403), /demo mode/);
  assert.match(iconUploadError("cross_origin_blocked", 403), /share an origin/);
  assert.match(iconUploadError("unauthorized", 401), /session is unavailable/);
  assert.equal(iconUploadError("", 500), "Avatar upload failed (500).");
});

test("uploadAccountIcon posts raw bytes with the blob content type", async () => {
  let seenType = "";
  let seenBody: unknown;
  const blob = blobOf("image/webp", 512);
  const profile = await uploadAccountIcon(blob, signal, async (input, init) => {
    assert.equal(String(input), "/api/auth/account/icon");
    assert.equal(init?.method, "POST");
    assert.equal(init?.credentials, "same-origin");
    assert.equal(init?.cache, "no-store");
    seenType = String((init?.headers as Record<string, string>)["Content-Type"]);
    seenBody = init?.body;
    return Response.json(imageProfile);
  }, bridge);
  assert.equal(seenType, "image/webp");
  assert.equal(seenBody, blob);
  assert.equal(profile.icon.src, imageProfile.icon.src);
});

test("uploadAccountIcon refuses oversized or unsupported blobs before any request", async () => {
  for (const blob of [blobOf("image/png", 0), blobOf("image/svg+xml", 64), blobOf("image/png", ICON_TRANSPORT_LIMIT_BYTES + 1)]) {
    let called = false;
    await assert.rejects(
      uploadAccountIcon(blob, signal, async () => { called = true; return Response.json(imageProfile); }, bridge),
      (e: unknown) => e instanceof ApiError && e.status === 400,
    );
    assert.equal(called, false);
  }
});

test("uploadAccountIcon surfaces the server error code and rejects a non-image profile", async () => {
  await assert.rejects(
    uploadAccountIcon(blobOf("image/png", 512), signal, async () => Response.json({ error: "too_many_pixels" }, { status: 422 }), bridge),
    (e: unknown) => e instanceof ApiError && e.status === 422 && /too many pixels/.test(e.message),
  );
  await assert.rejects(
    uploadAccountIcon(blobOf("image/png", 512), signal, async () => Response.json({ name: "Owner", icon: { type: "preset", id: "user" } }), bridge),
    (e: unknown) => e instanceof ApiError && e.status === 502,
  );
});

test("readAccountAvatar returns the stored data url only for an image icon", async () => {
  assert.equal(await readAccountAvatar(signal, async () => Response.json(imageProfile), bridge), imageProfile.icon.src);
  assert.equal(await readAccountAvatar(signal, async () => Response.json({ name: "Owner", icon: { type: "preset", id: "user" } }), bridge), null);
  assert.equal(await readAccountAvatar(signal, async () => Response.json({}), bridge), null);
  assert.equal(await readAccountAvatar(signal, async () => Response.json({ error: "unauthorized" }, { status: 401 }), bridge), null);
  assert.equal(await readAccountAvatar(signal, async () => Response.json({ icon: { type: "image", src: "https://evil.example/x.png" } }), bridge), null);
});

test("removeAccountIcon writes the default preset back through the JSON route", async () => {
  let body: unknown;
  await removeAccountIcon(signal, async (input, init) => {
    assert.equal(String(input), "/api/auth/account");
    assert.equal(init?.method, "POST");
    body = JSON.parse(String(init?.body));
    return Response.json({ name: "Owner", icon: { type: "preset", id: "user" } });
  }, bridge);
  assert.deepEqual(body, { icon: { type: "preset", id: "user" } });

  await assert.rejects(
    removeAccountIcon(signal, async () => Response.json({ error: "owner_required" }, { status: 403 }), bridge),
    (e: unknown) => e instanceof ApiError && e.status === 403 && /Owner device/.test(e.message),
  );
});
