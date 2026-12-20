// bun scripts/bench-skill-routing.ts on each revision, with the same fixture file.
// Offline ranking only. No learned recipes, mutations or provider calls.
import { performance } from "node:perf_hooks";
import { TOOLS } from "@/lib/mcp/tools";
import { visibleToolsForProfile } from "@/lib/mcp/tool-contract";
import { searchSkillMemory } from "@/lib/skills/search";

const pairs = [
  ["a2a", "Hubungkan sesi CLI agen eksternal agar progresnya masuk ke satu alur kerja", "Connect external AI CLI sessions to one durable workflow and record progress"],
  ["integrations", "Panduan untuk menambahkan koneksi penyedia dan memverifikasi kredensial secara privat", "Guide for adding a named provider connection and verifying credentials privately"],
  ["mso", "Panduan umum mengoperasikan MSO dan VPS", "General guide to operating MSO and its VPS"],
  ["mso-agent-bootstrap", "Baru tersambung ke MSO melalui MCP, apa langkah pertama?", "What should I do first when connecting to MSO through MCP?"],
  ["mso-agent-fleet", "Awasi beberapa sesi OpenCode dan subagen di Orca", "Supervise multiple OpenCode sessions and subagents in Orca"],
  ["mso-apps", "Peta aplikasi MSO dan cara aman mengoperasikannya", "Map the MSO apps to their safest operations"],
  ["mso-camoufox", "Bagaimana memeriksa status peramban Camoufox?", "How to check Camoufox browser status?"],
  ["mso-deploy", "Panduan rilis MSO sendiri, cek build dan kesehatan setelah restart", "Guide to shipping MSO itself with build and health checks after restart"],
  ["mso-image-editor", "Panduan mengedit dokumen gambar di editor MSO", "Guide to editing image documents with the MSO image editor"],
  ["mso-list", "Audit semua kemampuan MSO dan cakupan rute API", "Audit all MSO capabilities and API route coverage"],
  ["mso-mcp-feature-engineering", "Panduan memperbaiki skema tool MCP dan menyegarkan daftar aksi klien", "Guide to fixing an MCP tool schema and refreshing client actions"],
  ["mso-project-deploy", "Panduan merilis proyek ke Vercel dan Dokploy", "Guide to deploying a project to Vercel and Dokploy"],
  ["mso-repo-work", "Panduan periksa git dan ubah kode repositori proyek", "Guide to inspecting git and editing code in a project repository"],
  ["mso-service-debug", "Layanan MSO bermasalah setelah pembaruan, bagaimana mendiagnosis gangguan ini?", "How do I diagnose an MSO service failure after an update?"],
  ["mso-skill-authoring", "Cara membuat skill tepercaya baru dengan templat resmi MSO", "How to create a trusted skill with the official MSO template"],
  ["provider-automation", "Panduan otomasi alur kerja API penyedia yang berulang di proyek", "Guide to automating repeatable provider API workflows in a project"]
];
const variants = [
  ["a2a", "Bagaimana menyambungkan CLI eksternal dengan agen lain?", "Link an external CLI agent to this workflow"],
  ["integrations", "Di mana saya bisa menambah kredensial layanan?", "Add a provider connection for my own account"],
  ["mso", "Apa saja panduan umum MSO untuk pemula?", "I need a general guide to using MSO on a server"],
  ["mso-agent-bootstrap", "Sudah masuk, langkah awal pakai MCP apa?", "Which first steps should a new MSO client take?"],
  ["mso-agent-fleet", "Pantau armada agen yang sedang bekerja", "Coordinate several agent sessions in Orca"],
  ["mso-apps", "Cara memakai beberapa aplikasi MSO dengan aman", "How do I use the MSO apps safely?"],
  ["mso-camoufox", "Cek VNC untuk sesi browser", "Is the remote Camoufox browser ready?"],
  ["mso-deploy", "Bagaimana cara upgrade MSO di server sendiri?", "How should I upgrade the MSO host safely?"],
  ["mso-image-editor", "Bagaimana memakai editor gambar?", "How can I edit a photo inside MSO?"],
  ["mso-list", "Bantu inventaris semua endpoint API yang ada", "Which API routes can we audit?"],
  ["mso-mcp-feature-engineering", "Saya mau mengubah parameter tool MCP", "Change an MCP descriptor and update the client"],
  ["mso-project-deploy", "Panduan memasang aplikasi saya di Dokploy", "How can I publish my project on Vercel?"],
  ["mso-repo-work", "Periksa perubahan repositori dan jalankan tes", "Check the git diff before opening a PR"],
  ["mso-service-debug", "Kenapa layanan saya sering mati?", "How to troubleshoot a failed app restart?"],
  ["mso-skill-authoring", "Bagaimana menulis panduan skill baru?", "Write a new skill for my team"],
  ["provider-automation", "Tolong rancang otomasi API untuk pekerjaan berkala", "Plan a repeatable provider task against an API"],
];
const tools = visibleToolsForProfile(TOOLS, "exec", "chatgpt");

async function measure(queries: string[][]) {
  const ms: number[] = [];
  let first = 0, topFive = 0;
  for (const [expected, query] of queries) {
    const start = performance.now();
    const result = await searchSkillMemory(query, { projects: [], homeDir: "/nonexistent-mso-skill-bench", toolDocs: tools, topK: 5 });
    if (result.catalog.truncated) throw new Error("Incomplete fixture catalog");
    ms.push(performance.now() - start);
    if (result.hits[0]?.id === expected) first++;
    if (result.hits.some(h => h.id === expected)) topFive++;
  }
  ms.sort((a, b) => a - b);
  const latency = (p: number) => Math.round(ms[Math.ceil(p * ms.length) - 1] * 10) / 10;
  return { queries: queries.length, first, topFive, p50ms: latency(0.5), p95ms: latency(0.95) };
}

for (const [language, queries] of Object.entries({
  id: pairs.map(([id, query]) => [id, query]),
  en: pairs.map(([id, , query]) => [id, query]),
  idVariants: variants.map(([id, query]) => [id, query]),
  enVariants: variants.map(([id, , query]) => [id, query]),
  exact: [...pairs.map(([id]) => id), ...tools.map(t => t.name)].map(id => [id, id]),
})) console.log(JSON.stringify({ language, ...await measure(queries) }));
