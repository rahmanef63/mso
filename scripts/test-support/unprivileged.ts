// Tests that need a normal account must not depend on who started the suite. Containers and
// some CI images run as root, where `chmod 000` stops nothing and owner-only commands refuse.
import fs from "node:fs";
import path from "node:path";
import { vi } from "vitest";

/** The conventional `nobody`/`nogroup` id. It only has to be a non-root id. */
export const UNPRIVILEGED_ID = 65534;

const isRoot = (): boolean => process.getuid?.() === 0;

/** Give a fixture tree to the account that `becomeUnprivileged` switches to. No-op unless root. */
export function giveToUnprivileged(target: string): void {
  if (!isRoot()) return;
  if (fs.lstatSync(target).isDirectory()) {
    for (const name of fs.readdirSync(target)) giveToUnprivileged(path.join(target, name));
  }
  fs.lchownSync(target, UNPRIVILEGED_ID, UNPRIVILEGED_ID);
}

/**
 * When root, drop the effective uid/gid of this test worker (the kernel then enforces ordinary
 * permissions, also for child processes) and report the same id from `process.getuid()`.
 * Returns the function that restores the previous identity. No-op for a normal user.
 */
export function becomeUnprivileged(): () => void {
  if (!isRoot()) return () => undefined;
  const groups = process.getgroups!();
  const gid = process.getegid!();
  process.setgroups!([]);
  process.setegid!(UNPRIVILEGED_ID);
  process.seteuid!(UNPRIVILEGED_ID);
  const posix = process as Required<Pick<NodeJS.Process, "getuid" | "getgid">>;
  const uidSpy = vi.spyOn(posix, "getuid").mockReturnValue(UNPRIVILEGED_ID);
  const gidSpy = vi.spyOn(posix, "getgid").mockReturnValue(UNPRIVILEGED_ID);
  return () => {
    uidSpy.mockRestore();
    gidSpy.mockRestore();
    process.seteuid!(0);
    process.setegid!(gid);
    process.setgroups!(groups);
  };
}
