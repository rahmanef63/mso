// Disposable HOME password fixtures for the Camoufox session comparison.
import { chmodSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function resetPassword(home) {
  for (const name of [".vnc/passwd.txt", ".vnc/passwd-target.txt", ".vnc/custom.txt"]) {
    rmSync(join(home, name), { recursive: true, force: true });
  }
}

export function passwordFile(home, bytes, mode = 0o600) {
  const dir = join(home, ".vnc");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const file = join(dir, "passwd.txt");
  rmSync(file, { recursive: true, force: true });
  writeFileSync(file, bytes, { mode });
  chmodSync(file, mode);
  return file;
}

export const writePassword = passwordFile;

export function linkPassword(home, targetRelative) {
  const dir = join(home, ".vnc");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const link = join(dir, "passwd.txt");
  rmSync(link, { recursive: true, force: true });
  symlinkSync(targetRelative, link);
}

export function defaultPassword(home) {
  resetPassword(home);
  passwordFile(home, "vncpassword\n");
}
