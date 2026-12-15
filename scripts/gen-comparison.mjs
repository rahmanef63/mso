#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataPath = path.join(root, "docs/comparison-data.json");
const readmePath = path.join(root, "README.md");
const detailPath = path.join(root, "docs/COMPARISON.md");
const check = process.argv.includes("--check");
const allowedRatings = new Set(["strong", "partial", "none"]);
const requiredLabels = { strong: "Strong", partial: "Partial", none: "Not offered" };
const officialHosts = new Set([
  "github.com",
  "cockpit-project.org",
  "coolify.io",
  "next.coolify.io",
  "docs.portainer.io",
  "learn.netdata.cloud",
  "tailscale.com",
  "runtipi.io"
]);

const data = JSON.parse(fs.readFileSync(dataPath, "utf8"));
const fail = (message) => { console.error(`comparison: ${message}`); process.exit(1); };
const escape = (value) => String(value).replaceAll("|", "\\|").replaceAll("\n", " ");

if (data.schemaVersion !== 1) fail("unsupported schemaVersion");
if (!Array.isArray(data.criteria) || !data.criteria.length) fail("criteria are required");
if (!Array.isArray(data.products) || !data.products.length) fail("products are required");
for (const [rating, label] of Object.entries(requiredLabels)) {
  if (data.legend?.[rating] !== label) fail(`legend.${rating} must be the SEO-readable text ${JSON.stringify(label)}`);
}
const reviewed = new Date(`${data.reviewedAt}T00:00:00Z`);
if (!Number.isFinite(reviewed.getTime())) fail("reviewedAt must be YYYY-MM-DD");
const ageDays = Math.floor((Date.now() - reviewed.getTime()) / 86_400_000);
if (ageDays < -1) fail("reviewedAt is in the future");
if (ageDays > data.expiresAfterDays) fail(`comparison review is ${ageDays} days old; refresh official sources and reviewedAt`);

const criteria = data.criteria.map((criterion) => criterion.id);
const productIds = new Set();
for (const product of data.products) {
  if (!product.id || productIds.has(product.id)) fail(`duplicate/missing product id: ${product.id}`);
  productIds.add(product.id);
  for (const criterion of criteria) {
    const rating = product.ratings?.[criterion];
    if (!rating || !allowedRatings.has(rating.value)) fail(`${product.id}.${criterion} has no valid rating`);
    if (product.id === "mso") {
      for (const evidence of rating.evidence ?? []) {
        if (path.isAbsolute(evidence) || evidence.includes("..") || !fs.existsSync(path.join(root, evidence))) {
          fail(`missing/unsafe MSO evidence: ${evidence}`);
        }
      }
      if (!(rating.evidence ?? []).length) fail(`MSO rating ${criterion} requires repository evidence`);
    }
  }
  if (!Array.isArray(product.sources) || !product.sources.length) fail(`${product.id} requires official sources`);
  for (const source of product.sources) {
    let url;
    try { url = new URL(source.url); } catch { fail(`${product.id} has invalid source URL`); }
    if (url.protocol !== "https:" || !officialHosts.has(url.hostname)) fail(`${product.id} source is not on an approved official host: ${source.url}`);
  }
}

const ratingLabel = (value) => data.legend[value];
const tableHeader = `| Product | Best fit | ${data.criteria.map((criterion) => escape(criterion.label)).join(" | ")} |`;
const tableRule = `|---|---|${data.criteria.map(() => ":---:").join("|")}|`;
const tableRows = data.products.map((product) =>
  `| **${escape(product.name)}** | ${escape(product.bestFor)} | ${data.criteria.map((criterion) => ratingLabel(product.ratings[criterion.id].value)).join(" | ")} |`
);
const shortLabels = {
  workspace: "Workspace",
  hostOps: "Linux admin",
  delivery: "App delivery",
  observability: "Monitoring",
  delegation: "Roles",
  aiControl: "AI and MCP",
};
const summaryRows = data.products.map((product) => {
  const anchor = product.name.toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, "").replaceAll(" ", "-");
  const link = `[**${escape(product.name)}**](docs/COMPARISON.md#${anchor})`;
  const ratings = criteria.map((id) => {
    const value = product.ratings[id].value;
    const label = ratingLabel(value);
    return value === "strong" ? `**${label}**` : label;
  });
  return `| ${link}<br>${escape(product.bestFor)} | ${ratings.join(" | ")} |`;
});
// GitHub strips inline CSS. Keep the chart standalone and provide a linked text table below.
const xml = (text) => String(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const column = (index) => 235 + 142 * index;
const width = column(criteria.length) + 16;
const height = 90 + 52 * data.products.length;
const matrix = [
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="title description">`,
  '<title id="title">MSO and other self-hosted tools by capability</title>',
  '<desc id="description">Each row is one product. Strong indicates a core strength, Partial indicates limited coverage, and Not offered indicates a capability outside the core scope.</desc>',
  `<rect width="${width}" height="${height}" rx="18" fill="#101a2b"/>`,
  '<g font-family="system-ui, sans-serif" font-size="17" fill="#ecf2ff">',
  '<text x="26" y="43" font-weight="600" fill="#bdcbe2">Product</text>',
  ...data.criteria.map(({ id, label }, i) =>
    `<text x="${column(i) + 65}" y="43" text-anchor="middle" fill="#bdcbe2">${xml(shortLabels[id] ?? label)}</text>`),
  ...data.products.flatMap((product, row) => {
    const y = 64 + row * 52;
    const fill = product.id === "mso" ? "#243c61" : row % 2 ? "#152236" : "#101a2b";
    return [
      `<rect x="10" y="${y}" width="${width - 20}" height="52" rx="9" fill="${fill}"/>`,
      `<text x="26" y="${y + 32}" font-weight="600">${xml(product.name)}</text>`,
      ...criteria.map((id, i) => {
        const value = product.ratings[id].value;
        const [bg, fg] = { strong: ["#90ead6", "#072f33"], partial: ["#304666", "#ecf2ff"], none: [fill, "#b3c2d8"] }[value];
        const x = column(i);
        return `<rect x="${x}" y="${y + 7}" width="130" height="38" rx="7" fill="${bg}"/><text x="${x + 65}" y="${y + 32}" fill="${fg}" text-anchor="middle">${xml(ratingLabel(value))}</text>`;
      }),
    ];
  }),
  "</g></svg>",
  "",
].join("\n");
const compact = [
  "",
  "## Product comparison",
  "",
  "MSO combines an agent workspace with MCP access. For Linux administration, compare Cockpit. For app deployment, compare Coolify and Runtipi. For metrics, compare Netdata.",
  "",
  "[![MSO compared with nine alternatives across six capabilities. Open the full comparison for sources.](./docs/media/comparison.svg)](./docs/COMPARISON.md)",
  "",
  "<details><summary>Compare by use case and open the evidence for each product</summary>",
  "",
  "**Strong** marks a core strength. **Partial** means limited coverage. **Not offered** means outside the product’s core scope.",
  "",
  `| Product and best fit | ${data.criteria.map(({ id, label }) => escape(shortLabels[id] ?? label)).join(" | ")} |`,
  `|---|${criteria.map(() => ":---:").join("|")}|`,
  ...summaryRows,
  "",
  "</details>",
  "",
  `[Criteria](docs/COMPARISON.md#criteria) · [Method](docs/COMPARISON.md#method) · [Notes and evidence](docs/COMPARISON.md#notes-and-evidence) · Reviewed ${data.reviewedAt}`,
  "",
].join("\n");

const start = "<!-- comparison:start -->";
const end = "<!-- comparison:end -->";
const readme = fs.readFileSync(readmePath, "utf8");
const startIndex = readme.indexOf(start);
const endIndex = readme.indexOf(end);
if (startIndex < 0 || endIndex < startIndex) fail("README comparison markers are missing");
const nextReadme = `${readme.slice(0, startIndex + start.length)}\n${compact}\n${readme.slice(endIndex)}`;

const details = [
  "<!-- Generated by scripts/gen-comparison.mjs from docs/comparison-data.json. Do not edit by hand. -->",
  "# Product comparison",
  "",
  `Last reviewed: **${data.reviewedAt}** · freshness gate: **${data.expiresAfterDays} days**`,
  "",
  data.positioning,
  "",
  "## Method",
  "",
  "- Ratings describe the documented product surface, not speed, popularity, or a universal winner.",
  "- `Strong` means a first-class product strength, `Partial` means available with deliberate scope limitations, and `Not offered` means it is not a core product surface.",
  "- MSO cells must point to repository evidence that exists at build time.",
  "- Competitor claims use official project documentation only and must be manually re-reviewed before the freshness window expires.",
  "- Edition-dependent or adjacent capabilities are marked partial unless they are consistently core to the product.",
  "",
  "## Criteria",
  "",
  ...data.criteria.flatMap((criterion) => [`### ${criterion.label}`, "", criterion.definition, ""]),
  "## Matrix",
  "",
  tableHeader,
  tableRule,
  ...tableRows,
  "",
  "## Notes and evidence",
  "",
  ...data.products.flatMap((product) => [
    `### ${product.name}`,
    "",
    `**Best fit:** ${product.bestFor}`,
    "",
    ...data.criteria.flatMap((criterion) => {
      const rating = product.ratings[criterion.id];
      const evidence = (rating.evidence ?? []).length
        ? ` Evidence: ${(rating.evidence ?? []).map((entry) => `\`${entry}\``).join(", ")}.`
        : "";
      return [`- **${criterion.label} (${ratingLabel(rating.value)}):** ${rating.note}${evidence}`];
    }),
    "",
    "Official sources:",
    ...product.sources.map((source) => `- [${source.label}](${source.url})`),
    "",
  ]),
  "## Interpretation",
  "",
  "MSO can lead its chosen category by integrating daily work that otherwise requires several tools: files, PTY, editors, service/package visibility, managed apps, device-scoped roles, AI, MCP, and CLI parity. It should not dilute that advantage by pretending to be a deeper Linux administrator than Cockpit, a broader PaaS than Coolify, a stronger container control plane than Portainer, a richer observability platform than Netdata, or a stronger identity network than Tailscale.",
  "",
].join("\n");

function writeOrCheck(file, next) {
  let current = "";
  try { current = fs.readFileSync(file, "utf8"); }
  catch (error) { if (error?.code !== "ENOENT") throw error; }
  if (check) {
    if (current !== next) fail(`${path.relative(root, file)} is stale; run node scripts/gen-comparison.mjs`);
  } else {
    fs.writeFileSync(file, next);
    console.log(`wrote ${path.relative(root, file)}`);
  }
}

writeOrCheck(path.join(root, "docs/media/comparison.svg"), matrix);
writeOrCheck(readmePath, nextReadme);
writeOrCheck(detailPath, details);
if (check) console.log(`comparison: current — ${data.products.length} products, ${data.criteria.length} criteria, reviewed ${data.reviewedAt}`);
