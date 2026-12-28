# Handover MSO untuk ChatGPT

Per 26 Desember 2026, 04.00 WIB. Ditulis supaya agen baru (ChatGPT atau Codex) bisa melanjutkan
tanpa chat, tugas, atau memori sebelumnya. Kode dan dokumen acuan menang bila isinya berbeda.

Repo ini publik. Alamat server, nama akun, repo privat, dan temuan keamanan yang belum terbit
sengaja tidak ditulis di sini. Tanyakan ke pemilik (Rahman) bila perlu.

## Status singkat

- `main` di `52a12c26` (26 Des 2026, 02.57 WIB, merge #590). Tidak ada PR terbuka saat ini ditulis.
- Semua kerja fitur dihentikan atas permintaan pemilik. Tunggu arahan sebelum memulai fitur baru.
- UI sudah Svelte 5. Server masih Bun, dan dipindah ke Rust bertahap. Host metrics, `auth/me`,
  dan baca file (`fs/read`, `usage`, `list`, `search`, `raw`) sudah dijawab host Rust. Gambar kecil
  (thumbnail) masih dibuat Bun.
- #590 sudah di `main` tetapi belum dipasang. Instalasi pemilik masih di `7f7630c9`.
- Issue terbuka: [#584](https://github.com/rahmanef63/mso/issues/584) dan
  [#582](https://github.com/rahmanef63/mso/issues/582).

## Baca dulu, berurutan

1. [`../AGENTS.md`](../AGENTS.md): aturan kerja, worktree, pemeriksaan, dan pemasangan.
2. [`MIGRATION-STATUS.md`](./MIGRATION-STATUS.md): hitungan Svelte, Bun, dan Rust saat ini.
3. [`RUST-PORT.md`](./RUST-PORT.md): target, kebijakan crate, dan delapan langkah port.
4. [`COMPRESSED-CODE.md`](./COMPRESSED-CODE.md): berkas padat dan penggantinya.
5. [`HOST-CREDENTIAL-BOUNDARY.md`](./HOST-CREDENTIAL-BOUNDARY.md): keputusan soal akses kredensial host.
6. [`progress/`](./progress/README.md): alasan tiap perubahan, per tanggal.

## Tujuan dan keputusan pemilik

Kata-kata pemilik ditulis apa adanya.

| Tanggal | Keputusan |
|---|---|
| 21 Des 2026 | "full migrasi rust dan svelte, tidak ada lagi yang selain itu" |
| 21 Des 2026 | "Izinkan crate umum": crate umum boleh, versi dipatok, lolos `cargo deny` |
| 21 Des 2026 | Audit UI: "Gate dan dokumen dulu", lalu "Pecah komponen shell" |
| 21 Des 2026 | "Merge dan tag v0.3.1". Merge selesai, tag belum pernah dibuat |
| 21 Des 2026 | Integrations bagian 4 (sisa fitur manager lama): dijawab "Not yet" |
| 23 Des 2026 | "Mulai port Rust" |
| 24 Des 2026 | "Lanjut port auth/me" |
| 26 Des 2026 | "stop dulu, handofer semua project ke chatgpt, push semua info ke masing2 repo," |

Yang selalu menunggu persetujuan pemilik, satu per satu: merge PR, pemasangan ke host, menghapus
branch atau worktree, dan memasang alat baru di host. Merge tidak sama dengan memasang.

## Menjalankan, menguji, memasang

```bash
bun install --frozen-lockfile
bun run dev                 # pengembangan
bun run gate:smart          # pemeriksaan sesuai berkas yang berubah
bun run pr:local            # wajib sebelum PR siap ditinjau
bun run pr:security         # wajib sebelum PR siap ditinjau
node scripts/check-docs.mjs
node scripts/gen-changelog.mjs   # setelah commit terakhir, lalu commit hasilnya
```

- Rust ada di `rust-shell/`. Perintah format, clippy, tes, dan `cargo deny` ada di
  `.github/workflows/rust.yml`.
- Pemasangan memakai `mso update` atau Settings, Update MSO. `mso update status` menunjukkan versi
  yang terpasang. Pembaruan otomatis mati di instalasi pemilik.
- Bila jalur Rust bermasalah, `--no-native-metrics`, `--no-native-session` dan
  `--no-native-files` mengembalikannya ke Bun.
  Caranya ada di [`CUTOVER-RUNBOOK.md`](./CUTOVER-RUNBOOK.md).
- Jangan melewati tes, jangan memakai `--no-verify`, dan jangan push langsung ke `main` (dilindungi).

## Hasil CI terakhir di `main`

Rust, CodeQL, Security Core, Scorecard, Verify, Gitleaks, Semgrep, Trivy, OSV, dan Windows lulus di
`52a12c26`. Workflow CI berstatus gagal hanya karena job "Native host (macos-latest)" dibatalkan.
Jalankan ulang job itu sebelum menyimpulkan `main` hijau.

Pemindaian ZAP terjadwal masih gagal (#584). #590 memperbaiki sebagian. Sisanya dicatat di issue.

## Pekerjaan yang belum selesai

### Port ke Rust

1. Sisa langkah 1: pembacaan berkas (`app/api/v1/fs`), lalu health. Bandingkan jawaban Bun dan Rust,
   termasuk penolakan, seperti `scripts/rust-port-compare-sys.mjs` dan
   `scripts/rust-port-compare-auth-me.mjs`.
2. Langkah 2: sesi, OAuth, dan MCP.
3. Crate `mso-infra`, `mso-integrations`, `mso-sandbox`, dan `mso-vault` sudah ada tetapi belum
   dipakai route mana pun. Memindahkan data atau menyalakannya butuh persetujuan pemilik.

### Integrations dan MCP

- Yang masih ada di manager lama tercantum di
  [`progress/2026-12-21-svelte-connection-actions.md`](./progress/2026-12-21-svelte-connection-actions.md).
  Periksa dulu apa yang sudah ditambahkan #577 (MCP dan API kustom).
- Setelah setara, `/integrations` dilayani Svelte, lalu widget MCP dan halaman persetujuan OAuth
  dipindah, lalu kode padat di `lib/infra` dan `lib/mcp` dihapus.
- Katalog MCP lama dihapus hanya setelah seminggu tanpa panggilan nama lama dan semua pemanggil luar
  pindah ke V3. REST `/api/v1/agent-tools` dan federation masih memakai nama lama. Percobaannya ada
  di branch lokal `chore/mcp-remove-legacy-catalog` (3 commit, belum di-push, sekitar 52 tes masih
  harus diubah ke panggilan V3).

### UI

- Komponen shell masih besar: `AndroidShell`, `WorkspaceRoot`, `MacosDock`, `IosHomeScreen`,
  `UniversalPreview`, `WindowFrame`, `ControlCenter`, `MacosMenuBar`, `SettingsApp`. Batasnya ada di
  `feature.boundaries.json` dan hanya boleh turun.
- Sisa rencana audit UI: token warna di Integrations dan Image Editor, teks kecil di ponsel, satu
  dialog bersama, navigasi ponsel, header dan keadaan kosong, istilah, ikon, menu konteks, satu
  tempat untuk pengaturan tampilan (keputusan pemilik), Files dan Settings per shell, dan halaman
  persetujuan OAuth.
- Fitur V1 yang belum ada di Image Editor dan Reel Editor tercatat di
  [`progress/2026-12-24-file-gestures-reel-export-update-times.md`](./progress/2026-12-24-file-gestures-reel-export-update-times.md).

### Rilis

`scripts/install.sh` mematok `v0.3.1`. Rilis berikutnya: PR rilis yang
menaikkan versi, merge, tag `vX.Y.Z`, lalu `cargo run -p mso-release -- pin vX.Y.Z` dari `rust-shell/`.

## Belum pernah diuji

- `auth/me` dan System Monitor lewat host Rust dengan login asli pemilik.
- iPhone fisik, Safari, dan Firefox.
- Perubahan shell dari #587 dan #589 di instalasi pemilik.
- Unggah berkas sungguhan dari ChatGPT, dan masuk ke layanan MCP luar yang asli.
- `frontend/svelte/tests/permissions-policy.browser.mjs` belum masuk job browser standar.

## Pekerjaan lokal yang belum di-push

Di mesin pemilik ada beberapa worktree lama milik agen lain dengan perubahan yang belum di-commit,
satu stash, dan beberapa branch lokal. Semuanya dibiarkan di tempat. Lihat dengan:

```bash
git worktree list
git -C <worktree> status --short
git stash list
```

Sebagian besar tampaknya sudah masuk `main` lewat jalan lain, tetapi belum dibuktikan baris per
baris. Jangan hapus worktree yang masih punya perubahan tanpa persetujuan pemilik.

## Pertanyaan yang belum dijawab pemilik

1. Image Editor atau Reel Editor dulu?
2. Jadi membuat tag `v0.3.1`?
3. Kapan sisa Integrations dilanjutkan?
4. Apakah pengaturan tampilan disatukan di satu tempat?

## Langkah berikutnya yang disarankan

Setelah pemilik meminta lanjut:

1. Pasang `main` terbaru atas izin pemilik, lalu minta pemilik mencoba login dan System Monitor.
2. Selesaikan sisa #584 dan tangani #582.
3. Port pembacaan berkas ke Rust.
