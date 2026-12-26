import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { assembleMemoryGraph } from "./assemble";
import { readVaultNotes } from "./vault";

const previous = process.env.OS_FS_READ_ROOTS;

afterEach(() => {
  if (previous === undefined) delete process.env.OS_FS_READ_ROOTS;
  else process.env.OS_FS_READ_ROOTS = previous;
});

describe("readVaultNotes", () => {
  it("reads markdown inside the read root and skips hidden tool directories", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "mso-memory-graph-"));
    process.env.OS_FS_READ_ROOTS = root;
    await mkdir(path.join(root, "daily"), { recursive: true });
    await mkdir(path.join(root, ".obsidian"), { recursive: true });
    await writeFile(path.join(root, "daily", "Alpha.md"), "# Alpha\n\nLinked [[Beta]]\n");
    await writeFile(path.join(root, ".obsidian", "Secret.md"), "# Secret\n");
    const scan = await readVaultNotes(root);
    expect(scan.root).toBe(root);
    expect(scan.notes.map((note) => note.title)).toEqual(["Alpha"]);
    expect(scan.notes[0]).toMatchObject({ group: "daily", kind: "note" });
    expect(scan.notes[0]?.text).toContain("[[Beta]]");
  });

  it("redacts the graph projection before deriving headings, excerpts and links without changing the vault", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "mso-vault-projection-"));
    process.env.OS_FS_READ_ROOTS = root;
    const note = path.join(root, "Launch.md");
    const body = "# token=HeadingCanary\npassword=BodyCanary\n[[secret=LinkCanary]]\n[[Beta]]";
    try {
      await writeFile(note, body);
      await writeFile(path.join(root, "Beta.md"), "# Beta");
      const scan = await readVaultNotes(root);
      const graph = assembleMemoryGraph(scan.notes, []);
      expect(JSON.stringify(graph)).not.toMatch(/Canary/i);
      expect(graph.nodes.find(n => n.id === "note:Launch")?.title).toContain("[redacted]");
      expect(graph.edges.some(e => e.target === "note:Beta" && e.resolved)).toBe(true);
      expect(await readFile(note, "utf8")).toBe(body);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("refuses a root outside the readable roots", async () => {
    const allowed = await mkdtemp(path.join(os.tmpdir(), "mso-memory-allowed-"));
    const blocked = await mkdtemp(path.join(os.tmpdir(), "mso-memory-blocked-"));
    process.env.OS_FS_READ_ROOTS = allowed;
    vi.stubEnv("OS_FS_READ_ROOTS", allowed);
    const scan = await readVaultNotes(blocked);
    expect(scan.notes).toEqual([]);
    expect(scan.root).toBeNull();
    expect(scan.warning).toMatch(/outside|readable/i);
  });
});
