// First-turn shortcuts only. The caller supplies the already authorized catalog.
// Neither inference nor this module grants permission or executes an action.
const refinable = new Set(["skills", "project-discovery", "project-memory", "agent-memory",
  "browser", "a2a", "project-mcp", "session-resume"]);
const action = /\b(?:ubah|jalankan|hapus|ganti|simpan|kirim|teruskan|delegasikan|buat|buatkan|tulis|tambah|pasang|aktifkan|matikan|nyalakan|mulai|lanjutkan|perbarui|hentikan|rekam|lupakan|restart|power|patch|edit|write|modify|send|run|execute|resume|forget|remember|delete|handoff|delegate|install|start|stop|call|connect|update)\b/i;
const project = /\b(?:proyek|project|repo|repositori)\b/i;
const memory = /\b(?:ingatan\w*|ingat\w*|memori\w*|riwayat|keputusan|sejarah|catatan|recall|history|memory)\b/i;
const tools = /\b(?:cpu|ram|vps|browser|mcp|peramban|aplikasi|agen|agent|proyek|project|repo|server|berkas|file|layar|kode|tools?|skills?|log|sesi)\b/i;
const chat = /^(?:(?:thanks|thank you|terima kasih|makasih|halo|hai|hello)(?:[.!?, ]+(?:ya|saja|besok|kita|lanjut|let us|pick this up|tomorrow))*|(?:buatkan|tulis|write)\b.{0,36}\b(?:puisi|pantun|poem)\b.*|(?:explain|jelaskan)\b.*\b(?:sederhana|simple terms|bedanya)\b.*|(?:bisa bantu|help with)\b.*\b(?:tadi|earlier|lupa|forgot)\b.*)[.!?, ]*$/i;
const lookup = /\b(?:apa\w*|mana|siapa|adakah|berapa|tunjuk\w*|tampil\w*|cek|periksa|daftar\w*|lihat\w*|cari\w*|temukan|baca\w*|status|list|find|which|check|show|is|recall|search)\b/i;

export function firstReadIntent(text) {
  if (text.length > 512) return;
  if (!tools.test(text) && chat.test(text)) return ["conversation", []];
  if (action.test(text) || /\b(?:tugas|task|task_id)\b/i.test(text)) return;
  if (/\b(?:ambil\w*|tangkap\w*|tampilkan)\b.*\b(?:layar|screenshot)\b/i.test(text)) return ["screen", ["screen_capture"]];
  if (!lookup.test(text)) return;
  if (/\b(?:aplikasi|layanan|apps?)\b/i.test(text) && /\b(?:logs?|galat|error|kesalahan|catatan)\b/i.test(text))
    return ["managed-app-diagnostics", ["apps_list", "apps_logs"]];
  if (/\b(?:bacakan|tampilkan|baca|lihatkan)\b.*\b(?:readme|file|berkas)\b/i.test(text))
    return ["file-read", ["fs_read"]];
  if (/\b(?:mcp|konektor)\b/i.test(text) && project.test(text))
    return ["project-mcp", ["project_capabilities"]];
  if (memory.test(text) && project.test(text)) return ["project-memory", ["project_memory_search"]];
  if (memory.test(text) && /\b(?:pribadi\w*|ingat\w*|memori\w*|recall|agent memory)\b/i.test(text))
    return ["agent-memory", ["agent_memory_search"]];
  if (/\b(?:sesi|sessions?)\b/i.test(text) && /\b(?:agen|agents?|aktif|active|daftar)\b/i.test(text))
    return ["session-resume", ["agent_sessions_list"]];
  if (/\b(?:browser|peramban)\b/i.test(text) && /\b(?:siap|aktif|status|koneksi|terhubung|ready|connected)\b/i.test(text))
    return ["browser", ["browser_status"]];
  if (/\b(?:a2a|agen (?:mitra|lain|jarak jauh|eksternal|remote)|(?:remote|peer) agents?)\b/i.test(text))
    return ["a2a", ["a2a_agents_list", "a2a_agent_discover"]];
  if (project.test(text) && /\b(?:daftar|terdaftar|tersedia|apa saja|list|which)\b/i.test(text))
    return ["project-discovery", ["projects_list"]];
  if (/\b(?:keahlian|keterampilan|panduan|skills?)\b/i.test(text))
    return ["skills", ["skills_search", "skills_read"]];
}

export function refineReadIntent(route, byName) {
  if (route.continuation || route.routeIds.some(id => !refinable.has(id))) return route;
  const result = firstReadIntent(route.text);
  if (!result) return route;
  const [id, names] = result;
  if (id === "project-mcp" && byName.has("project_mcp_tools")) return route;
  if (names.some(name => byName.get(name)?.scope !== "read")) return route;
  // Keep unrelated catalog hits for mixed requests, even in a read-only session.
  if (route.routeIds.some(hit => hit !== id && hit !== "skills"
    && !(hit === "project-discovery" && ["project-memory", "project-mcp"].includes(id)))) return route;
  return { ...route, tools: names, routeIds: [id], catalogMatched: true };
}
