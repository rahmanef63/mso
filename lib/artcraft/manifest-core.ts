import type { ArtCraftPriority, CapabilityMaturity } from "./types";

export interface RawArtCraftSpec {
  id: string;
  name: string;
  priority: ArtCraftPriority;
  category: string;
  repo: string;
  version: string;
  archiveName: string;
  archiveSha256: string;
  binaryName: string;
  formats: readonly string[];
  caps: readonly [string, string, CapabilityMaturity, string?][];
  limits: readonly string[];
  previewCapHint?: string;
}

export const RAW_SPECS_CORE: readonly RawArtCraftSpec[] = [
  {
    id: "photocraft", name: "PhotoCraft", priority: "P0", category: "raster",
    repo: "storytold/photocraft", version: "v0.24.6",
    archiveName: "photocraft-0.24.6-linux-x86_64.tar.gz",
    archiveSha256: "b4fe2594df1481a3c24348ecfaab2611e8594f757373b70975f5802635a27859",
    binaryName: "photocraft-cli", formats: ["psd", "xcf", "pcraft", "png", "jpg", "jpeg", "webp", "tiff"],
    caps: [["inspect", "Inspect layered raster document metadata", "verified"], ["edit", "Apply non-destructive raster adjustments and export", "verified"], ["convert", "Convert layered/raster images to PNG/JPEG/WebP", "verified"], ["preview", "Render capped <=1920px preview", "verified"]],
    limits: ["4K full-canvas renders require high free RAM; previews capped at 1920px long edge."],
    previewCapHint: "max 1920px long edge",
  },
  {
    id: "vectorcraft", name: "VectorCraft", priority: "P0", category: "vector",
    repo: "storytold/vectorcraft", version: "v0.26.0",
    archiveName: "vectorcraft-0.26.0-linux-x86_64.tar.gz",
    archiveSha256: "46af105429dbf799e1150123ed19e40c546ecfe2a77a9b790a29b7438ce48691",
    binaryName: "vectorcraft-cli", formats: ["svg", "vcraft", "eps", "ai"],
    caps: [["inspect", "Inspect vector layers and paths", "verified"], ["edit", "Transform and export complex vector documents", "verified"], ["preview", "Rasterize complex SVG/vector to safe PNG", "verified"]],
    limits: ["Simple SVG inspect/sanitize prefers pure-code without spawning VectorCraft."],
    previewCapHint: "max 1920px long edge",
  },
  {
    id: "figcraft", name: "FigCraft", priority: "P0", category: "ui-design",
    repo: "storytold/figcraft", version: "v0.21.0",
    archiveName: "figcraft-0.21.0-linux-x86_64.tar.gz",
    archiveSha256: "89efe1ee3cfdd1db99afe319428045041509a1dec1e64addcdd3e06662e567b7",
    binaryName: "figcraft-cli", formats: ["fig", "fcraft", "svg", "png"],
    caps: [["inspect", "Inspect UI frames and design tokens", "verified"], ["edit", "Create/modify UI design frames and export", "verified"], ["convert", "Convert SVG/UI frames to PNG", "verified"], ["preview", "Export frame preview PNG", "verified"]],
    limits: ["Complex remote Figma cloud sync is disabled in local CLI mode."],
  },
  {
    id: "wordcraft", name: "WordCraft", priority: "P1", category: "document",
    repo: "storytold/wordcraft", version: "v0.21.0",
    archiveName: "wordcraft-0.21.0-linux-x86_64.tar.gz",
    archiveSha256: "c2528a92a18eed37bd19439323cf86fb67d05088b5c9ef925a5105c2e9b5dde7",
    binaryName: "wordcraft-cli", formats: ["docx", "odt", "rtf", "wcraft", "txt", "md", "pdf"],
    caps: [["inspect", "Inspect document structure and text", "verified"], ["edit", "Generate or revise rich documents", "verified"], ["convert", "Convert text/DOCX documents to PDF or DOCX", "verified"], ["preview", "Export document pages for preview", "verified"]],
    limits: ["Plain TXT/MD read prefers pure-code; WordCraft used for rich document conversion/layout."],
  },
  {
    id: "gridcraft", name: "GridCraft", priority: "P1", category: "spreadsheet",
    repo: "storytold/gridcraft", version: "v0.20.0",
    archiveName: "gridcraft-0.20.0-linux-x86_64.tar.gz",
    archiveSha256: "c990bb81168d50382ac5194b09cb93db4cd37a21ccd517c190f5557f57233165",
    binaryName: "gridcraft-cli", formats: ["xlsx", "ods", "gcraft", "csv", "tsv"],
    caps: [["inspect", "Inspect workbook sheets and formulas", "verified"], ["edit", "Create/update workbook formulas and sheets", "verified"], ["convert", "Convert CSV <-> XLSX workbooks", "verified"], ["preview", "Extract tabular preview from workbook", "verified"]],
    limits: ["CSV/TSV read and simple filtering use pure-code with zero CLI spawn."],
  },
  {
    id: "deckcraft", name: "DeckCraft", priority: "P1", category: "presentation",
    repo: "storytold/deckcraft", version: "v0.20.0",
    archiveName: "deckcraft-0.20.0-linux-x86_64.tar.gz",
    archiveSha256: "3ba276cb994b598aa20dfc3d32aaa39a025deeac59aeaba2c55c120b07d920c8",
    binaryName: "deckcraft-cli", formats: ["pptx", "odp", "dcraft", "pdf"],
    caps: [["inspect", "Inspect slide deck outline", "verified"], ["edit", "Edit/build presentation slides", "verified"], ["preview", "Render capped slide deck PNGs", "verified"]],
    limits: ["Slide renders default to 0.5 scale to stay within RAM budget."],
  },
  {
    id: "pdfcraft", name: "PdfCraft", priority: "P1", category: "pdf",
    repo: "storytold/pdfcraft", version: "v0.23.2",
    archiveName: "pdfcraft-cli-0.23.2-linux-x86_64.tar.gz",
    archiveSha256: "39a39bffa0509b3579639c6588024a7bc3b5e749d7701a41ec41ddcc95b7e4d1",
    binaryName: "pdfcraft-cli", formats: ["pdf"],
    caps: [["inspect", "Inspect PDF page count, metadata, and text", "verified"], ["edit", "Merge/split/annotate/export PDF pages", "verified"], ["preview", "Render PDF page image at bounded DPI (96 DPI default)", "verified"]],
    limits: ["High-DPI batch rendering of large PDFs is bounded per page to protect RAM."],
  },
  {
    id: "cadcraft", name: "CADCraft", priority: "P2", category: "cad",
    repo: "storytold/cadcraft", version: "v0.21.0",
    archiveName: "cadcraft-0.21.0-linux-x86_64.tar.gz",
    archiveSha256: "b636a7e7e5a417f3f3425167013b848a9829b961f21372603654a5523524dff4",
    binaryName: "cadcraft-cli", formats: ["dxf", "dwg", "cadcraft", "svg"],
    caps: [["inspect", "Inspect 2D CAD layers and entities", "verified"], ["preview", "Render 2D CAD drawing to PNG/SVG", "verified"]],
    limits: ["Proprietary DWG support depends on upstream CLI parser."],
  },
  {
    id: "solidcraft", name: "SolidCraft", priority: "P2", category: "3d-cad",
    repo: "tangency-labs/solidcraft", version: "v0.66.0",
    archiveName: "solidcraft-cli-0.66.0-linux-x86_64.tar.gz",
    archiveSha256: "2f3ac755a7eed592d3b4d67c6f417bace59f58909ddd9e4a35fd1cca09f83490",
    binaryName: "solidcraft-cli", formats: ["step", "stp", "stl", "obj", "glb", "scraft", "json"],
    caps: [["build", "Build parametric 3D solid from typed spec JSON to STL/STEP", "verified"], ["preview", "Export mesh or safe thumbnail for 3D preview", "experimental", "Depends on CLI render flag support"]],
    limits: ["Heavy CSG booleans are bounded by worker RAM and timeout caps."],
  },
];
