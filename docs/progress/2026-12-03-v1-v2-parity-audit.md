# Audit paritas v1 vs v2 (Svelte + Rust)

**Date:** 2026-12-03
**Branch:** `docs/v1v2-parity-audit`
**Scope:** documentation + one behaviour fix (media format table). No backend, route or
schema change. Audit was read-only against `0c324015^` (last v1 tree) and `main` `efd6faf5`.

## Metode

15 workstream paralel, satu per keluarga fitur. Setiap klaim wajib punya bukti berupa
`git show 0c324015^:<path>` atau `file:line` di HEAD. Tujuh klaim terberat diverifikasi
ulang manual sebelum laporan ini ditulis.

| | v1 | v2 |
|---|---|---|
| UI | Next.js/React, `frontend/slices/**` (33 slice, 1031 file) | Svelte 5 + SvelteKit static, `frontend/svelte/src/lib/**` (23 modul) |
| Titik akhir | dihapus di `0c324015` (2026-11-23) | `main` sekarang |
| Backend | `app/api/**` (127 route) | `app/**/route.ts` (128 route), `lib/http/router.ts` |
| Host native | `rust-shell/` sudah ada | `rust-shell/` + `lib/host/**` (tidak berubah) |

## Angka

| Workstream | P0 | P1 | P2 | Utuh / sengaja beda |
|---|---|---|---|---|
| Shell: window manager | 2 | 12 | 17 | 6 |
| Shell: platform lifecycle | 4 | 10 | 16 | 5 |
| Rust host | 3 | 7 | 14 | 2 |
| Settings + Monitor | 1 | 9 | 17 | 2 |
| Assistant | 3 | 6 | 17 | 6 |
| Terminal | 0 | 7 | 28 | 5 |
| Files | 3 | 12 | 35 | 11 |
| Code editor | 0 | 2 | 8 | 3 |
| Creative | 6 | 29 | 15 | 1 |
| Media | 3 | 17 | 11 | 1 |
| Catalog + Docs + Create App | 4 | 6 | 21 | 5 |
| Managed Apps + Infra | 4 | 9 | 13 | 6 |
| Runtime apps | 1 | 9 | 8 | 0 |
| Integrations + Channels + Auth | 5 | 15 | 9 | 3 |
| Agents + Memori | 2 | 10 | 4 | 9 |
| **Total** | **41** | **160** | **233** | **65** |

41 P0 itu ±37 unik: persistensi layout dan auto-lock dilaporkan dua workstream.

## Koreksi premis

Backend hampir seluruhnya utuh, jadi mayoritas gap adalah surface Svelte yang tidak
diporting, bukan kapabilitas server yang hilang:

- `app/api/v1/fs/**` dan `lib/host/fs-api.ts`: nol diff.
- `app/api/v1/term/*`, `lib/host/pty.ts`, `term-service.ts`: identik byte-per-byte.
- `lib/managed-apps`, `lib/infra`, kedua route `app/api/v1/*`: beda 3 file kecil.
- `lib/memory-graph`, `lib/agent-vault`, `lib/agent-group`, `lib/agent/organization-*`: utuh.

`rust-shell/` juga bukan hasil konversi v2: ia sudah ada di v1, dan delta v1→v2 hanya
`apple_shell.rs`, `proxy.rs`, `server.rs`, dan guard geometri Tauri. Yang nyata adalah gap
**Node vs Rust**: Node memegang 100% kapabilitas OS; Rust hanya static server, proxy
ber-allowlist, tunnel WS/SSE, dan fs/sys read-only.

Beberapa surface v2 lebih kaya: code editor, Infrastructure, terminal, katalog, Channels.

## Lima pola akar masalah

1. **Registry statis memutus fitur dinamis.** `shell-registry.ts:78-108` dan
   `LazyWindowBody` memakai peta `LOADERS` hardcode; `getSlice()` mengembalikan `null` tanpa
   fallback. App yang didaftarkan lewat Create App tidak akan pernah terbuka.
2. **Kontrol hidup, state mati.** `autoLockMinutes` tanpa pembaca; `body.model` diabaikan
   route assistant; `size: 0` dan tanpa `mtime` di `fs-enumeration.ts:46-49`; quicklinks tanpa
   permukaan; `verified: true` hardcoded di `app/api/integrations/setup/handler.ts:40`;
   `serializeLayout`/`hydrateLayout` tanpa pemanggil di `window-store.ts:334-364`.
3. **Jalur destruktif kehilangan pagar.** Hapus file permanen tanpa Trash; rename/transfer
   tanpa guard bentrok (`lib/host/fs.ts:82`); uninstall tanpa typed-confirm padahal
   `docs/APPDECK.md:23` mewajibkannya; edit grup agent menghapus `member.telegram` senyap;
   ekspor gambar menulis teks data URL.
4. **Kontrak server-klien putus.** Camoufox `viewerTicket` dikirim server lalu dibuang klien;
   skema `EditorDocument` v2 beda dari v1; host FS Rust mengirim `mtime_ms` sementara klien
   menunggu `mtime`.
5. **Rust dibangun tapi tidak dipakai.** `self-update.sh:162` membangun `mso-shell-host`,
   tetapi `package.json:13` dan `service.sh:47` tetap menjalankan `node scripts/server.mjs`.

## 41 P0 menurut risiko

### A. Kehilangan data / destruktif

| # | Gap | Bukti | Target | Usaha |
|---|---|---|---|---|
| A1 | Hapus file tanpa Trash, langsung permanen | `files-mutation-ops.ts:55-71` | Svelte | M |
| A2 | Rename/transfer menimpa tujuan tanpa guard | `files-mutation-ops.ts:73-92`; `lib/host/fs.ts:82` | Svelte | S |
| A3 | Tanpa `uniqueName` untuk mkdir/paste/move | `files-mutation-ops.ts:44-53` | Svelte | S |
| A4 | Uninstall tanpa typed app-id + preview removal | `LifecycleTab.svelte:112-125` vs `docs/APPDECK.md:23` | Svelte | S |
| A5 | Edit grup agent menghapus `member.telegram` senyap | `agent-group-mutations.ts:64-69,85-96` | Svelte | M |
| A6 | "Save to VPS" gambar menulis teks data URL | `image-editor-export.ts:37-46` | Route + Svelte | M |
| A7 | Tanpa simpan/buka proyek + autosave | grep `localStorage\|autosave` di `lib/creative/**` = 0 | Svelte | M |

### B. Fitur inti yang membuat surface mati

| # | Gap | Bukti | Target | Usaha |
|---|---|---|---|---|
| B1 | Chat tidak mengirim `tools`; loop tool host hilang | `assistant-send.ts:79-113`; server siap di `app/api/assistant/handler.ts:134-149` | Route + Svelte | L |
| B2 | Kartu approval tool tidak ada | tidak ada komponen approval di `lib/assistant/**` | Svelte | L |
| B3 | Pemilih model mati | `ChatComposer.svelte:52-67`; route memanggil `prepareSelectedModel()` tanpa argumen | Route | S |
| B4 | App terdaftar/dibuat tidak bisa dibuka | `LazyWindowBody.svelte` `LOADERS` statis | Svelte + Rust | L |
| B5 | Toggle aplikasi bawaan/shell feature hilang | `visibleDockApps()` hanya filter role | Svelte | M |
| B6 | Embed Camoufox tidak bisa terotorisasi | `lib/camoufox/http.ts:79,84` vs `runtime-apps-api.ts` | Svelte | S |
| B7 | Integrations: grup Manage tak terjangkau | manager hanya di `lib/infra/connection-ui.ts` | Svelte | L |
| B8 | Reveal/copy secret hilang | tidak ada `reveal` di `lib/integrations/**` | Route + Svelte | M |
| B9 | Verify/health koneksi hilang | `IntegrationProviderDetail.svelte:127` | Svelte | S |
| B10 | Device-pending login tanpa copy id / retry | `LoginForm.svelte:56` | Svelte | S |
| B11 | Wizard onboarding login pertama hilang | v1 `first-login-onboarding.tsx` + 3 file | Svelte | L |
| B12 | Job update/uninstall tanpa poll/adopsi/Cancel | `appdeck-detail.ts:95-200` | Svelte | M |

### C. State & shell

| # | Gap | Bukti | Target | Usaha |
|---|---|---|---|---|
| C1 | Layout window tidak dipersist | `window-store.ts:334-364`; `WorkspaceRoot.svelte:66` | Svelte | M |
| C2 | Restore tidak MERGE dengan deep link | `window-store.ts:338-364` | Svelte | M |
| C3 | Registry command dinamis hilang | `shell-registry.ts:78-108` vs v1 `lib/commands.ts:36` | Svelte | M |
| C4 | Auto-lock idle tidak pernah ditegakkan | `autoLockMinutes` tanpa pembaca | Svelte | S |
| C5 | Lock screen terbuka tanpa verifikasi sesi | `WorkspaceRoot.svelte:960` | Svelte | S |
| C6 | Docs kehilangan 9 tautan + `/install` | `docs-sections.ts:12-91` | Route + Svelte | M |
| C7 | Tab Extensions tidak bisa dioperasikan keyboard | `ExtensionsView.svelte:112-122` | Svelte | S |
| C8 | `targetApp` di Memory Graph jadi node mati | `MemoryGraphApp.svelte:122-125` | Svelte | S |

### D. Kreatif & media

| # | Gap | Bukti | Target | Usaha |
|---|---|---|---|---|
| D1 | Doc `/api/v1/editor/exec` tidak bisa dibuka | `ImageEditorApp.svelte:11-21` vs v1 `types.ts:80-120` | Svelte + adapter | M |
| D2 | Reel tanpa ekspor video | `ReelProjectBar.svelte:77-78` | Svelte (atau Rust/ffmpeg) | L |
| D3 | Preview reel tidak frame-accurate | `ReelStagePreview.svelte:110-130` | Svelte | L |
| D4 | Tabel format 9 kind/±140 ext → 4 kind/47 ext | `media-api.ts` | Svelte | S |
| D5 | PDF tidak dirender | `MediaStage.svelte` | Svelte | S |
| D6 | 15 ekstensi yang server layani ditolak | `media-api.ts` vs `lib/host/fs.ts:136-148` | Svelte | S |

### E. Rust (program terpisah, bukan paritas v1)

| # | Gap | Bukti | Usaha |
|---|---|---|---|
| E1 | PTY interaktif nol di Rust | `proxy.rs` hanya tunnel; nol `openpty` | L |
| E2 | `exec` shell sengaja 404 | `server.rs:1375-1378` | L |
| E3 | FS tulis tidak ada di Rust | `fs_jail.rs` read-only | L |

## Bug fungsional di luar P0

- `/api/v1/fs/upload` dibatasi 4 MiB di Rust (`proxy.rs:96`) vs 200 MiB di Node
  (`server-body-policy.mjs:14`).
- Handler native Rust tidak memverifikasi sesi (`csrf.rs:51` hanya cek ada cookie `session`).
- Terminal tidak pernah dibuka dengan cwd/command (`LazyWindowBody.svelte:139` `return {}`),
  dan `pagehide`/`keepalive` close hilang sehingga PTY yatim sampai reaper 30 menit.
- Ketikan dibuang senyap sebelum status `connected` (`term-controller.ts:129`).
- Kolom Size/Modified tak akan pernah terisi (`fs-enumeration.ts:46-49`).
- `feature-contracts.ts:17` masih menandai Integrations `surfaceKind: "iframe"`.

## Urutan kerja

**Gelombang 0 (S, Svelte):** pagar destruktif, kontrol mati, tabel format media, `viewerTicket`,
body limit. **Gelombang 1 (M):** Trash, ekspor biner, persistensi proyek, job poll, layout
persist. **Gelombang 2 (L):** renderer app dinamis + registry command. **Gelombang 3 (L):**
tool loop + approval (satu paket), manager Integrations, onboarding, reel export.
**Gelombang 4 (opsional):** Rust PTY → exec → FS tulis → entrypoint.

Dari 41 P0, hanya 3 yang butuh Rust, dan itu bukan pemulihan fitur v1.

## Irisan yang sudah dikerjakan di branch ini

**Media D4/D5/D6** (`fix(media)`):

- `media-api.ts` sekarang satu tabel untuk semua konsumen, mencakup 8 kind: image (14 ext),
  video (11), audio (11), pdf, markdown, csv, html, text (±50). Total ≥97 ekstensi, naik dari
  47. Ekstensi yang sebelumnya ditolak: `jfif tif tiff heic heif avi wmv mpg mpeg 3gp aiff aif
  oga wma pdf`.
- Nama tanpa ekstensi yang memang teks (`Makefile`, `Dockerfile`, `LICENSE`, `README`, …)
  sekarang dikenali sebagai teks, bukan blob.
- PDF dirender inline lewat `iframe` ke `/api/v1/fs/raw`, dengan kartu download tetap ada.
  `MediaViewerApp` ikut membangun URL untuk kind `pdf`.
- `isPreviewable` mencakup pdf dan kind tekstual, jadi paging folder tidak lagi melompati
  dokumen yang bisa ditampilkan.
- Test baru `frontend/svelte/tests/media-formats.test.ts` (9 kasus) mengunci paritas ekstensi,
  dan `media-create-app.test.ts` diperbarui untuk kosakata kind yang baru.

Gate yang dijalankan di branch: 27/27 test media lulus, `svelte-check` 0 error 0 warning,
`check-features` sehat dalam ratchet.

## Batasan

Audit statis: tidak ada build, `cargo`, `mso`, browser, atau jaringan. Klaim runtime (cascade
CSS, role gating dengan sesi Viewer nyata, handshake noVNC, header framing n8n,
`publicDashboardUrl` loopback) belum diverifikasi. Tidak ada test komponen untuk
`IntegrationsView`, `ChannelsView`, `DevicesPanel`, `LoginForm`, dan tidak ada journey browser
untuk Files/Terminal.
