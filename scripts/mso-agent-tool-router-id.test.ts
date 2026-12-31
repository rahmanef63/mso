import { expect, it } from "vitest";
import { firstReadIntent, refineReadIntent } from "../lib/orchestration/read-intent.mjs";
import { routeIntentText } from "../lib/orchestration/capability-catalog.mjs";
import { selectToolsForTurn } from "./mso-agent-tool-router.mjs";

const tools = ["fs_read", "skills_search", "skills_read", "agent_sessions_list", "apps_list", "apps_logs",
  "browser_status", "project_capabilities", "projects_list", "project_memory_search", "a2a_agents_list",
  "a2a_agent_discover"].map(name => ({ name, scope: "read" }));
const user = (text: string) => ({role: "user", text});
const route = (text: string) => selectToolsForTurn(tools, [user(text)]);

it.each([
  ["Tolong buatkan slogan untuk toko sepeda", []],
  ["Please give me an opening line for a story.", []],
  ["Jika gambar dan foto, apa bedanya?", []],
  ["Cache dan database, bedanya apa?", []],
  ["Halo lagi!", []],
  ["Hi there! How is your day going?", []],
  ["Good evening, hope you are well!", []],
  ["Oke, sekarang saya mengerti.", []],
  ["Great, that's what I needed.", []],
  ["Cek kesiapan perambanku.", ["browser_status"]],
  ["Check browser readiness", ["browser_status"]],
  ["Apa yang tertulis di /demo/panduan.md?", ["fs_read"]],
  ["Apa saja yang tertulis dalam ./docs/daftar-kelas.txt?", ["fs_read"]],
  ["Baca file panduan.md di folder proyek", ["fs_read"]],
  ["Read the file notes.txt in this folder", ["fs_read"]],
  ["Baca /demo/a.txt, ya.", ["fs_read"]],
  ["Baca README.md di folder proyek", ["fs_read"]],
  ["Read the README.md file in this folder", ["fs_read"]],
  ["Read ./docs/tugas.md", ["fs_read"]],
  ["Jelaskan cara mengecek kesiapan peramban", []],
  ["How to read the file /demo/report.txt?", []],
  ["Bacakan berkas petunjuk", ["fs_read"]],
  ["Periksa log layanan kalender", ["apps_list", "apps_logs"]],
  ["Apakah peramban aktif?", ["browser_status"]],
  ["Tampilkan sesi agen", ["agent_sessions_list"]],
  ["Apa saja alat MCP di proyek ini?", ["project_capabilities"]],
  ["Cari riwayat keputusan proyek", ["project_memory_search"]],
  ["Cari agen mitra dan kemampuannya", ["a2a_agents_list", "a2a_agent_discover"]],
  ["Makasih!", []],
  ["Jelaskan fungsi peramban.", []],
  ["Bisa bantu cek yang tadi? Aku lupa menyebut yang mana.", []],
  ["Jelaskan dengan bahasa sederhana apa bedanya proses dan utas.", []],
  ["Explain processes and threads in simple terms.", []],
  ["Peramban sudah tersambung?", ["browser_status"]],
  ["Apakah perambanmu aktif?", ["browser_status"]],
  ["Browser saya nyambung belum?", ["browser_status"]],
  ["What’s the difference between CPU and memory?", []],
  ["Bacain berkas proyek", ["fs_read"]],
  ["Apa isi file catatan.md?", ["fs_read"]],
  ["Baca isi /tmp/contoh.md", ["fs_read"]],
  ["Tolong bacain file /tmp/daftar-siswa.csv", ["fs_read"]],
  ["Perlihatkan isi file statistik-harian.md.", ["fs_read"]],
  ["Saya mau membaca isi berkas daftar.txt", ["fs_read"]],
  ["Pastikan peramban sudah siap.", ["browser_status"]],
  ["Selamat siang, apa kabar?", []],
  ["Perbedaan browser dan aplikasi?", []],
  ["How are CPU cores different from threads?", []],
  ["What is a search engine?", []],
  ["Menurutmu desainnya sudah jelas?", []],
  ["Thank you, very helpful!", []],
  ["I understand now. Thank you!", []],
] as const)("keeps a small authorized pack for %s", (text, names) => {
  expect(route(text).selectedNames).toEqual(names);
  expect(route(text).fallbackUsed).toBe(false);
});

it("keeps explicit tools, discovery, follow-ups, actions and disabled scopes on the existing path", () => {
  expect(route("Bacakan berkas dan projects_list").selectedNames).toContain("projects_list");
  expect(route("Tulis pantun lalu periksa server").routeIds).not.toContain("conversation");
  expect(route("Tolong bacain berkas dan hapus sesi agen").routeIds).not.toContain("file-read");
  expect(route("Jelaskan perbedaan CPU dan RAM lalu buka browser").routeIds).not.toContain("conversation");
  expect(route("Jelaskan fungsi browser_status").selectedNames).toContain("browser_status");
  expect(selectToolsForTurn(tools, [user("Jelaskan fungsi browser")], {id: "skill"}).routeIds).toContain("skills");
  for (const text of ["Apa itu RAM? Cek sisa memori", "Thanks, please open the app",
    "What is a CPU? Search recent news", "Terima kasih, tolong ambil tangkapan layar",
    "I understand now. Please test the app. Thank you!", "Terima kasih. Berapa sisa disk?", "Tolong jelaskan fungsi browser lalu cek koneksi"]) {
    expect(route(text).routeIds, text).not.toContain("conversation");
  }
  for (const text of ["Tampilkan daftar berkas", "Tampilkan daftar berkas /tmp/daftar-buku.csv", "Apa isi folder kerja?", "Baca file ini lalu hapus sesi"]) {
    const initial = routeIntentText(text);
    expect(firstReadIntent(text), text).toBeUndefined();
    expect(refineReadIntent(initial, new Map(tools.map(t => [t.name, t]))), text).toBe(initial);
    expect(route(text).routeIds, text).toEqual(initial.routeIds);
  }
  expect(route("Hapus sesi agen aktif").routeIds).not.toContain("session-resume");
  const q = user("Apakah peramban aktif?");
  const history = [{role: "tool", text: "projects_list"}, q];
  expect(selectToolsForTurn(tools, history).selectedNames).toContain("projects_list");
  expect(selectToolsForTurn(tools, [q], {id: "skill"}).routeIds).toContain("skills");
  expect(selectToolsForTurn([], [q]).selectedNames).toEqual([]);
  expect(selectToolsForTurn([{name: "browser_status", scope: "exec"}], [q]).routeIds).not.toContain("browser");
  expect(route("Apakah peramban aktif? " + "x".repeat(512)).routeIds).not.toContain("browser");
});

it("keeps real requests after a greeting and rejects ambiguous shortcuts", () => {
  for (const text of ["Halo lagi, cek CPU", "Thanks, what is my current CPU usage?",
    "Please write a slogan and restart the server", "Good evening, check the browser status",
    "Sip, sekarang cek RAM", "Tolong buatkan pantun lalu periksa sistem"]) {
    expect(route(text).routeIds, text).not.toContain("conversation");
  }
  for (const text of ["Baca /demo/a.txt, cek CPU", "Baca /demo/a.txt; cek CPU",
    "Apa yang tertulis di /demo/a.txt? Apakah peramban aktif?", "Read notes.txt. Check the browser.",
    "Baca /demo/satu.txt dan /demo/dua.txt", "Tampilkan direktori /demo",
    "Baca /demo/agenda.md lalu periksa browser", "Baca /demo/b.txt dan cek CPU",
    "Apa yang tertulis di /demo/a.txt? Jalankan build", "Tampilkan daftar file di /demo", "I already read that file", "Read example.com"]) {
    const incoming = routeIntentText(text);
    expect(firstReadIntent(text), text).toBeUndefined();
    expect(refineReadIntent(incoming, new Map(tools.map(t => [t.name, t]))), text).toBe(incoming);
  }
  const read = routeIntentText("Apa yang tertulis di /demo/panduan.md?");
  for (const catalog of [new Map(), new Map([["fs_read", { name: "fs_read", scope: "write" }]])]) {
    expect(refineReadIntent(read, catalog)).toBe(read);
  }
});
