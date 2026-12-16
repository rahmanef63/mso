#!/usr/bin/env node
// Manual developer refresh script for the curated Jellykit tool directory snapshot.
// Strictly bounded to the 13 official category pages; never crawls individual /tools/* pages
// and is never executed during app startup, builds, or routine test runs.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "parse5";

const ORIGIN = "https://jellykit.site";
const CATEGORIES = [
  "pdf", "images", "media", "developer", "data", "text",
  "design", "files", "utilities", "business", "career", "social", "security",
];
const SLUG_PATH_RE = /^\/tools\/([a-z0-9]+(?:-[a-z0-9]+)*)\/?$/;
const VIDEO_EXTRA = new Set(["extract-audio", "mute-video", "screen-recorder", "webcam-recorder"]);
const AUDIO_EXTRA = new Set([
  "extract-audio", "voice-recorder", "reverse-audio", "normalize-audio",
  "remove-silence", "stereo-to-mono", "tone-generator", "noise-generator",
  "frequency-sweep", "binaural-beats", "dtmf-generator", "metronome",
]);

function attr(node, name) {
  return node.attrs?.find((item) => item.name === name)?.value ?? "";
}

function walk(node, visit) {
  visit(node);
  for (const child of node.childNodes ?? []) walk(child, visit);
}

function textContent(node) {
  let out = "";
  walk(node, (cur) => {
    if (cur.nodeName === "#text") out += cur.value;
  });
  return out.replace(/\u2014/g, "-").replace(/\s+/g, " ").trim();
}

function extractShortLabel(anchor) {
  let heading = "";
  let boldSpan = "";
  walk(anchor, (node) => {
    if (heading) return;
    if (/^h[234]$/.test(node.nodeName)) {
      heading = textContent(node);
      return;
    }
    if (!boldSpan && node.nodeName === "span" && /\bfont-(?:extrabold|bold|semibold)\b/.test(attr(node, "class"))) {
      boldSpan = textContent(node);
    }
  });
  return heading || boldSpan;
}

function parseCategoryHtml(html) {
  const doc = parse(html);
  const mains = [];
  walk(doc, (node) => {
    if (node.nodeName === "main") mains.push(node);
  });
  const items = [];
  const seen = new Set();
  for (const main of mains) {
    walk(main, (node) => {
      if (node.nodeName !== "a") return;
      const match = SLUG_PATH_RE.exec(attr(node, "href").trim());
      if (!match) return;
      const slug = match[1];
      const label = extractShortLabel(node);
      if (!label) return;
      if (!seen.has(slug)) {
        seen.add(slug);
        items.push({ slug, label });
      }
    });
  }
  return items;
}

function classifyMediaSubsets(mediaSlugs) {
  const video = [];
  const audio = [];
  for (const slug of mediaSlugs) {
    if (slug.startsWith("video-") || slug.startsWith("gif-") || VIDEO_EXTRA.has(slug)) {
      video.push(slug);
    }
    if (slug.startsWith("audio-") || AUDIO_EXTRA.has(slug)) {
      audio.push(slug);
    }
  }
  return { video, audio };
}

async function fetchCategory(cat) {
  const url = `${ORIGIN}/${cat}/`;
  const res = await fetch(url, {
    headers: { "user-agent": "MSO-Jellykit-Catalog-Refresh/1.0" },
    redirect: "error",
  });
  if (!res.ok) throw new Error(`${url} returned HTTP ${res.status}`);
  return parseCategoryHtml(await res.text());
}

async function main() {
  const today = new Date().toISOString().slice(0, 10);
  const toolMap = new Map();
  const categories = [];
  let memberships = 0;

  for (const id of CATEGORIES) {
    const entries = await fetchCategory(id);
    const toolSlugs = entries.map((item) => item.slug);
    memberships += toolSlugs.length;
    categories.push({ id, path: `/${id}/`, toolSlugs });
    for (const { slug, label } of entries) {
      const existing = toolMap.get(slug);
      if (!existing) {
        toolMap.set(slug, { slug, label, categories: [id] });
      } else {
        if (!existing.categories.includes(id)) existing.categories.push(id);
        if (label.length < existing.label.length) existing.label = label;
      }
    }
  }

  const mediaCat = categories.find((c) => c.id === "media");
  const mediaSubsets = classifyMediaSubsets(mediaCat?.toolSlugs ?? []);
  const tools = [...toolMap.values()].sort((a, b) => a.slug.localeCompare(b.slug));
  const snapshot = {
    schemaVersion: 1,
    catalogVersion: today,
    generatedAt: today,
    sourceOrigin: ORIGIN,
    sourceUrls: CATEGORIES.map((id) => `${ORIGIN}/${id}/`),
    attribution: {
      label: "Jellykit by Abhinav Jha",
      aboutUrl: `${ORIGIN}/about/`,
      developerHandle: "@AbhinavXJ",
      developerUrl: "https://x.com/AbhinavXJ",
    },
    categories,
    mediaSubsets,
    tools,
  };

  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const outPath = path.join(root, "frontend/svelte/src/lib/jellykit/jellykit-catalog.json");
  mkdirSync(path.dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
  console.log(
    `Refreshed ${outPath}: ${categories.length} categories, ${memberships} memberships, `
    + `${tools.length} unique slugs (video=${mediaSubsets.video.length}, audio=${mediaSubsets.audio.length})`,
  );
}

await main();
