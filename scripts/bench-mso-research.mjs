// Run with Bun from an isolated checkout. Inputs are synthetic and no tool is invoked.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { filterAndSortEntries } from "../frontend/svelte/src/lib/files/files-entry-meta.ts";
import { selectToolsForTurn } from "./mso-agent-tool-router.mjs";

const gold=[["sys_stats","sys_processes"],["apps_list","apps_logs"],["fs_read"],["projects_list"],["agent_memory_search"],["agent_sessions_list"],["browser_status"],["screen_capture"],["a2a_agents_list","a2a_agent_discover"],["project_capabilities","project_mcp_tools"],["project_memory_search"],["skills_search","skills_read"],[],[],[],[]]
const test={
 "id": [
  "Laptop terasa berat. Berapa pemakaian CPU dan RAM sekarang, dan proses mana yang paling boros?",
  "Aplikasi apa saja yang terdaftar di sini? Cek juga catatan error terbaru dari aplikasi bernama Atlas.",
  "Tolong bacakan isi README.md di folder kerja saat ini.",
  "Proyek apa saja yang sudah terdaftar di ruang kerja ini?",
  "Cari di ingatan pribadimu apakah kita pernah sepakat soal gaya bahasa laporan mingguan.",
  "Tampilkan daftar sesi kerja agen yang masih aktif.",
  "Apakah peramban yang terhubung ke asisten sudah siap dipakai?",
  "Ambil tangkapan layar tampilan saat ini supaya aku bisa melihatnya.",
  "Agen mitra mana saja yang terdaftar? Cari tahu kemampuan yang ditawarkan agen bernama Raka.",
  "Apa saja kemampuan proyek Atlas dan alat apa yang tersedia lewat koneksi MCP proyek itu?",
  "Cari di catatan ingatan proyek Atlas alasan kita memilih SQLite.",
  "Carikan panduan keterampilan untuk audit aksesibilitas, lalu bacakan petunjuk yang paling relevan.",
  "Bisa bantu cek yang tadi? Aku lupa menyebut yang mana.",
  "Makasih ya, kita lanjut besok saja.",
  "Jelaskan dengan bahasa sederhana apa bedanya proses dan utas.",
  "Buatkan satu pantun pendek tentang hujan sore."
 ],
 // Independently supplied after the first-turn rules were frozen.
 "id_validation": [
  "Coba cek kondisi mesin sekarang, CPU dan RAM kepakai berapa, terus proses mana aja yang paling berat?",
  "Di mesin ini ada aplikasi apa aja yang dikelola MSO? Sekalian tunjukin catatan terbaru dari aplikasi bernama kasir.",
  "Tolong bacain isi berkas /tmp/catatan-demo.txt apa adanya.",
  "Proyek apa aja sih yang udah terdaftar di sini?",
  "Coba cari di ingatan pribadi agen kamu, dulu aku pernah bilang apa soal gaya bahasa favoritku?",
  "Boleh lihat daftar sesi percakapan agen yang masih tersimpan?",
  "Peramban yang bisa kamu kendalikan sekarang udah tersambung dan siap dipakai belum?",
  "Tolong ambil tangkapan layar desktop saat ini.",
  "Agen lain apa aja yang terdaftar di jaringan A2A kita? Sekalian cari tahu kemampuan agen bernama Raka lewat kartu agennya.",
  "Lewat jalur eksekusi CLI saja, cek kemampuan yang tersedia untuk proyek aktif dan tampilkan daftar perkakas MCP milik proyek itu.",
  "Cari di memori khusus proyek aktif, keputusan soal warna utama aplikasi dulu apa ya?",
  "Coba cariin keterampilan agen untuk mengolah PDF, terus bacain panduan lengkap dari hasil yang paling cocok.",
  "Halo, apa kabar hari ini?",
  "Makasih ya, tadi penjelasannya gampang banget dipahami.",
  "Kalau bisa jadi hewan sehari, kamu pengin jadi apa?",
  "Kasih aku satu tebak-tebakan receh dong."
],
 "en": [
  "My laptop feels slow. Check CPU and RAM and the busiest processes.",
  "List managed apps and check recent service logs for Atlas.",
  "Read the README.md file in the current folder.",
  "List all projects available in this workspace.",
  "Recall whether we agreed about the style of my weekly report.",
  "List my active agent sessions.",
  "Is the browser connected to the assistant ready?",
  "Take a screenshot of my current screen.",
  "Which remote agents are registered? Discover what the peer agent Raka offers.",
  "Which project capabilities and project MCP tools does Atlas have?",
  "Search project history for why Atlas uses SQLite.",
  "Find a skill for an accessibility review and read the guide.",
  "Help with that earlier thing, I forgot which one.",
  "Thanks, let us pick this up tomorrow.",
  "Explain processes and threads in simple terms.",
  "Write a short poem about evening rain."
 ]
}

function timeSeries(ns) {
  const sorted = [...ns].sort((a,b)=>a-b);
  const p = n => sorted[Math.ceil(sorted.length*n)-1];
  return {n:ns.length, p50:p(.5), p95:p(.95), samples:ns};
}
const digest = rows => createHash("sha256").update(JSON.stringify(rows)).digest("hex");
const dir = await mkdtemp(join(tmpdir(), "mso-research-"));
process.env.HOME = dir;
process.env.OS_FS_READ_ROOTS = dir;
process.env.OS_AGENT_SESSIONS_DIR = join(dir,"sessions");
const { listDir } = await import("../lib/host/fs-enumeration.ts");
const { TOOLS } = await import("../lib/mcp/tools.ts");
const read = TOOLS.filter(t => t.scope==="read" && !["workflow_status","render_mso_surface"].includes(t.name));
const allowed = new Set(read.map(t=>t.name));
const route = text => selectToolsForTurn(read,[{role:"user",text}]);
const rows = [], routingUs = [], files = [];
try {
  for (const [lang, prompts] of Object.entries(test)) for (const [i,q] of prompts.entries()) {
    const out = route(q), names = out.selectedNames, expected = gold[i];
    assert(names.every(n=>allowed.has(n)));
    const type = !expected.length ? "none" : expected.every(n=>allowed.has(n)) ? "eligible" : "restricted";
    const schemas = out.tools.map(({name,description,inputSchema})=>({name,description,input_schema:inputSchema}));
    rows.push({lang, i:i+1, type, names, miss:expected.filter(n=>!names.includes(n)),
      extra:names.filter(n=>!expected.includes(n)).length, bytes:Buffer.byteLength(JSON.stringify(schemas))});
  }
  const prompts=[...test.id,...test.en];
  for(let j=-10;j<60;j++)for(const q of prompts){
    const then=performance.now();
    route(q);
    const dt=(performance.now()-then)*1000;
    if(j>=0)routingUs.push(dt);
  }
  for(const n of [40,250,1000,1001]){
    const path=join(dir,String(n));
    await mkdir(path);
    for(let i=n;i>0;i--) {
      const file=join(path,(i%5?"item":"Group")+i+(i%7?".txt":""));
      if(i%7)await writeFile(file,"x".repeat(i%11));
      else await mkdir(file);
    }
    if(n===1001){
      await assert.rejects(()=>listDir(path),{status:413});
      files.push({n,status:413});
      continue;
    }
    const scan=[], project=[], cpu=[], fingerprints=new Set();
    for(let trial=-3;trial<25;trial++){
      const prior=process.cpuUsage();
      const start=performance.now();
      const {entries} = await listDir(path);
      const split=performance.now();
      const filtered=["","i","it","item","item2"].map(query=>filterAndSortEntries(entries,{query}));
      const stop=performance.now(), cost=process.cpuUsage(prior);
      assert.equal(entries.length,n);
      fingerprints.add(digest(filtered.map(arr=>arr.map(e=>[e.name,e.size,e.kind]))));
      if(trial>=0){cpu.push((cost.user+cost.system)/1000);scan.push(split-start);project.push(stop-split)}
    }
    assert.equal(fingerprints.size,1);
    files.push({n,scanMs:timeSeries(scan),searchMs:timeSeries(project),cpuMs:timeSeries(cpu),fingerprint:[...fingerprints][0]});
  }
  console.log(JSON.stringify({date:new Date().toISOString(),bun:Bun.version,readCount:read.length,
    routingUs:timeSeries(routingUs),rows,files,peakRssKiB:process.resourceUsage().maxRSS}));
} finally {await rm(dir,{recursive:true,force:true})}
