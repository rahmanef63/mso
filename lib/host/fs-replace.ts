import { promises as fs } from "node:fs";
import type { FileHandle } from "node:fs/promises";

/** Atomic writes replace the inode, so the permissions and owner must be carried over
 * explicitly: without this, saving a deploy script drops its execute bit and saving a
 * web root file makes it unreadable to the web server. Set-id bits are never carried
 * onto new content, and a symlink entry never lends its target's metadata. */
export async function applyReplacedMetadata(handle: FileHandle, target: string, createMode: number): Promise<void> {
  const previous = await fs.lstat(target).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!previous?.isFile()) { await handle.chmod(createMode); return; }
  const current = await handle.stat();
  // Best effort: only root, or a member of the previous group, may do this.
  if (current.uid !== previous.uid || current.gid !== previous.gid) await handle.chown(previous.uid, previous.gid).catch(() => undefined);
  await handle.chmod(previous.mode & 0o777);
}

/** Write a private temporary, then apply final metadata before it becomes visible. */
export async function writeReplacement(tmp: string, target: string, data: Uint8Array, createMode: number): Promise<void> {
  const handle = await fs.open(tmp, "wx", 0o600);
  try {
    await handle.writeFile(data);
    await applyReplacedMetadata(handle, target, createMode);
  } finally { await handle.close(); }
}
