// First-turn shortcuts only. The caller supplies the already authorized catalog.
// Neither inference nor this module grants permission or executes an action.
const refinable = new Set(["skills", "project-discovery", "project-memory", "agent-memory",
  "browser", "a2a", "project-mcp", "session-resume"]);
const action = /\b(?:ubah|jalankan|hapus|ganti|simpan|kirim|teruskan|delegasikan|buat|buatkan|tulis|tambah|pasang|aktifkan|matikan|nyalakan|mulai|lanjutkan|perbarui|hentikan|rekam|lupakan|restart|power|patch|edit|write|modify|send|run|execute|resume|forget|remember|delete|handoff|delegate|install|start|stop|call|connect|update)\b/i;
const project = /\b(?:proyek|project|repo|repositori)\b/i;
const memory = /\b(?:ingatan\w*|ingat\w*|memori\w*|riwayat|keputusan|sejarah|catatan|recall|history|memory)\b/i;
const tools = /\b(?:cpu|ram|vps|browser|mcp|peramban|aplikasi|agen|agent|proyek|project|repo|server|berkas|file|layar|kode|tools?|skills?|log|sesi)\b/i;
// A domain noun is not by itself an instruction to inspect its current state.
// Keep prompts with paths, live state, actions or another instruction on the normal route.
const live = /\b(?:find|search(?! engine\b)|open|fetch|download|upload|buka|unduh|unggah|now|current\w*|usage|available|remaining|connected|active|offline|ready|status|my|our|today|sekarang|saat ini|mesin ini|terhubung|tersambung|nyambung|aktif|siap|penggunaan|pemakaian|terpakai|tersisa|milik|saya|beban|bebas|sisa|terpasang|terkini|latest|installed|load|free|running|online|remote|health|kondisi|terakhir|berapa|how much|how many|check|show|list|inspect|read|cek|periksa|tunjuk\w*|tampil\w*|lihat\w*|perlihatkan|(?:mem)?baca\w*|cari\w*|ambil\w*|lalu|kemudian|then|also|sekalian|tugas|task|task_id)\b|[/\\\n;]/i;
const concept = /^(?:(?:tolong|please)\s+)?(?:apa (?:itu|beda\w*|perbedaan|fungsi|arti)|jelaskan (?:perbedaan|fungsi|arti|apa itu)|what(?:'s| is) (?:the difference|an?|cpu|ram)|explain (?:the difference|how|what)|how (?:do|does)\b.{1,60}\bdiffer|(?:kalau|jika) dijelaskan\b.{0,48}\bapa beda\w*)\b/i;
const explanation = /^(?:explain|jelaskan)\b.{0,100}\b(?:sederhana|simple terms|bedanya)\b/i;
const greeting = /^(?:(?:selamat )?(?:pagi|siang|sore|malam)|halo|hai|hello|hi|hey|good (?:morning|evening))\b[.!?, ]*(?:(?:(?:apa|gimana|bagaimana) kabar(?:mu)?(?: hari ini)?)|how are you|(?:nice|good) to (?:meet|see) you(?: again)?)?[.!?, ]*$/i;
const compare = /^(?:beda(?:nya)?|perbedaan)\b.{1,100}\b(?:dengan|sama|dan|antara)\b|^how (?:is|are)\b.{1,60}\bdifferent (?:from|to)\b/i;
const thanks = /^(?:thanks|thank you|terima kasih|makasih)\b/i;
const feedback = /^(?:menurutmu|what do you think)\b|^(?:aku|saya|i)\b.{0,96}\b(?:contoh (?:sapaan|kalimat|ucapan)|example (?:greetings|phrases))\b/i;
const farewell = /\b(?:thank you|terima kasih|have a (?:nice|good) (?:day|evening)|selamat malam)[.!, ]*$/i;
const understood = /^(?:that makes sense|i (?:understand|get it)|got it|(?:aku )?(?:paham|mengerti))(?: (?:now|sekarang))?[.,! ]+/i;
const followup = /\b(?:please|can you|could you|tolong|minta|segera|pindah\w*|lanjutkan|need|deploy|test|uji|build|rerun|scan\w*|audit|fix|capture|screenshot|tangkap\w*|restart|ambil\w*|ping|koneksi|informasi|log\w*|trace|stats|disk|volume|data|jadwal\w*|schedule|jaringan|network|password|token)\b/i;
const creative = /^(?:buatkan|bikin(?:in)?|tulis|write|kasih|ceritakan|tell|suggest|give)\s+.{0,32}\b(?:puisi|pantun|sajak|cerpen|poem|tebak-tebakan|lelucon|joke|riddle|haiku|names for|ideas for)\b/i;
const hypothetical = /^(?:kalau|jika|if you)\s+(?:kamu |aku )?(?:bisa|could)\s+(?:jadi|menjadi|be)\b/i;
const unclear = /^(?:bisa bantu|help with)\b.{0,80}\b(?:tadi|earlier|lupa|forgot)\b/i;
const incidental = new Set(["server-health", "skills", "browser"]);

// A refusal or a request for instructions is not a request to run a live read.
// Compound turns need the existing router to retain their other actions.
const noRead = /^(?:(?:please|tolong)\s+)?(?:jangan|tak perlu|tidak usah|do not|don't|never)\s+(?:tampil\w*|baca\w*|ambil\w*|periksa|cek|lihat\w*|read|show|check|inspect|capture|take a screenshot)\b/i;
const howTo = /^(?:(?:please|tolong)\s+)?(?:jelaskan (?:cara|bagaimana)|bagaimana (?:cara|caranya)|explain how to|how (?:do|can) i)\s+(?:cek|cekkan|periksa|memeriksa|mengecek|baca\w*|membaca|ambil|mengambil|check|read|capture|take a screenshot)\b/i;
const anotherClause = /[,;\n]|\b(?:dan|tapi|namun|kecuali|lalu|kemudian|sekalian|tetapi|melainkan|then|also|and|but|instead|except)\b|[.!?]\s+\S/i;
const readRoutes = new Set([...incidental, "file-read", "screen"]);

function conversation(text) {
  const request = creative.test(text);
  const subject = text.replace(understood, "");
  if (followup.test(text.replace(/^(?:tolong|please)\s+/i, ""))) return false;
  if (action.test(request ? text.replace(/^\S+\s+/, "") : text)) return false;
  if (live.test(subject)) {
    // A request for clarification, e.g. “cek yang tadi”, with no named domain.
    return unclear.test(text) && !tools.test(text) && !live.test(text.replace(/\bcek\b/i, ""));
  }
  if (concept.test(text) || explanation.test(text) || compare.test(text)) return true;
  if (tools.test(text)) return false;
  return request || greeting.test(text) || hypothetical.test(text) || unclear.test(text)
    || feedback.test(text) || (!text.includes("?") && (thanks.test(text) || farewell.test(text)));
}

const lookup = /\b(?:apa\w*|mana|siapa|adakah|berapa|tunjuk\w*|tampil\w*|cek|periksa|daftar\w*|lihat\w*|cari\w*|temukan|(?:mem)?baca\w*|perlihatkan|status|list|find|which|check|show|is|recall|search)\b/i;

export function firstReadIntent(text) {
  if (text.length > 512) return;
  // Fold punctuation and Indonesian possessives only for the first-turn heuristic.
  text = text.replace(/[‘’]/g, "\u0027").replace(/\b(browser|peramban)(?:ku|mu|nya)\b/gi, "$1");
  if ((noRead.test(text) || howTo.test(text)) && !anotherClause.test(text)) return ["no-read", []];
  if (conversation(text)) return ["conversation", []];
  if (action.test(text) || /\b(?:tugas|task|task_id)\b/i.test(text)) return;
  if (/\b(?:ambil\w*|tangkap\w*|tampilkan)\b.*\b(?:layar|screenshot)\b/i.test(text)) return ["screen", ["screen_capture"]];
  const browser = /\b(?:browser|peramban)\b/i.test(text)
    && /\b(?:siap|aktif|status|koneksi|terhubung|tersambung|nyambung|bisa dipakai|offline|ready|connected)\b/i.test(text);
  if (!lookup.test(text) && !(browser && /\?|\b(?:belum|sekarang|pastikan|now)\b/i.test(text))) return;
  if (/\b(?:aplikasi|layanan|apps?)\b/i.test(text) && /\b(?:logs?|galat|error|kesalahan|catatan)\b/i.test(text))
    return ["managed-app-diagnostics", ["apps_list", "apps_logs"]];
  // A filename can contain words such as "daftar". Match operations outside
  // literal file tokens, and keep the original text for explicit intent checks.
  const operation = text.replace(/(?:^|\s)(?:(?:\.{0,2}\/|[A-Za-z]:\\)\S+|[\w-]+\.[a-z0-9]{1,16})[,.!?]?(?=\s|$)/gi, " ");
  const read = /\b(?:(?:mem)?baca(?:kan|in)?|tampilkan|(?:per)?lihat(?:kan)?|apa isi)\b/i.test(operation);
  const target = /\b(?:readme|file|berkas)\b|(?:^|\s)(?:\.{0,2}\/|[A-Za-z]:\\)\S+\.\w+\b/i.test(text);
  if (read && target && !/\b(?:daftar|direktori|directory|struktur|berapa|statistik)\b/i.test(operation))
    return ["file-read", ["fs_read"]];
  if (/\b(?:mcp|konektor)\b/i.test(text) && project.test(text))
    return ["project-mcp", ["project_capabilities"]];
  if (memory.test(text) && project.test(text)) return ["project-memory", ["project_memory_search"]];
  if (memory.test(text) && /\b(?:pribadi\w*|ingat\w*|memori\w*|recall|agent memory)\b/i.test(text))
    return ["agent-memory", ["agent_memory_search"]];
  if (/\b(?:sesi|sessions?)\b/i.test(text) && /\b(?:agen|agents?|aktif|active|daftar)\b/i.test(text))
    return ["session-resume", ["agent_sessions_list"]];
  if (browser) return ["browser", ["browser_status"]];
  if (/\b(?:a2a|agen (?:mitra|lain|jarak jauh|eksternal|remote)|(?:remote|peer) agents?)\b/i.test(text))
    return ["a2a", ["a2a_agents_list", "a2a_agent_discover"]];
  if (project.test(text) && /\b(?:daftar|terdaftar|tersedia|apa saja|list|which)\b/i.test(text))
    return ["project-discovery", ["projects_list"]];
  if (/\b(?:keahlian|keterampilan|panduan|skills?)\b/i.test(text))
    return ["skills", ["skills_search", "skills_read"]];
}

export function refineReadIntent(route, byName) {
  if (route.continuation) return route;
  const result = firstReadIntent(route.text);
  if (!result) return route;
  const [id, names] = result;
  if (id === "conversation" || id === "no-read") {
    const suppressible = id === "no-read" ? readRoutes : incidental;
    if (!route.routeIds.every(hit => suppressible.has(hit))) return route;
    return { ...route, tools: [], routeIds: ["conversation"], catalogMatched: true };
  }
  if (route.routeIds.some(hit => !refinable.has(hit))) return route;
  if (id === "project-mcp" && byName.has("project_mcp_tools")) return route;
  if (names.some(name => byName.get(name)?.scope !== "read")) return route;
  // Keep unrelated catalog hits for mixed requests, even in a read-only session.
  if (route.routeIds.some(hit => hit !== id && hit !== "skills"
    && !(hit === "project-discovery" && ["project-memory", "project-mcp"].includes(id)))) return route;
  return { ...route, tools: names, routeIds: [id], catalogMatched: true };
}
