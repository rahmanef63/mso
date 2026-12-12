#!/usr/bin/env node
// Fail closed unless a directory holds a Linux installer artifact.
// A debug binary named mso-desktop-tauri is not a desktop bundle.
import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const INSTALLER_SUFFIXES = [".deb", ".AppImage"];
const DEBUG_BINARY_NAME = "mso-desktop-tauri";

export function isLinuxInstallerName(name) {
  if (typeof name !== "string" || name.includes("/") || name.includes("\\")) return false;
  return INSTALLER_SUFFIXES.some((suffix) => name.endsWith(suffix) && name.length > suffix.length);
}

async function scanDirectory(directory) {
  let info;
  try {
    info = await lstat(directory);
  } catch {
    throw new Error("Desktop bundle directory is missing or not readable.");
  }
  if (!info.isDirectory() || info.isSymbolicLink()) {
    throw new Error("Desktop bundle path is not a directory.");
  }
  const entries = await readdir(directory, { withFileTypes: true });
  const installers = [];
  const childDirs = [];
  let sawDebugBinary = false;
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) childDirs.push(entry.name);
    if (entry.name === DEBUG_BINARY_NAME && entry.isFile()) sawDebugBinary = true;
    if (!entry.isFile() || !isLinuxInstallerName(entry.name)) continue;
    installers.push(entry.name);
  }
  installers.sort();
  childDirs.sort();
  return { installers, childDirs, sawDebugBinary };
}

export async function linuxInstallersIn(directory) {
  if (typeof directory !== "string" || directory.trim() === "") {
    throw new Error("Desktop bundle check requires one directory.");
  }
  const top = await scanDirectory(directory);
  if (top.installers.length > 0) return top.installers;
  const nested = [];
  let sawDebugBinary = top.sawDebugBinary;
  for (const name of top.childDirs) {
    const child = await scanDirectory(join(directory, name));
    nested.push(...child.installers);
    sawDebugBinary = sawDebugBinary || child.sawDebugBinary;
  }
  nested.sort();
  if (nested.length > 0) return nested;
  if (sawDebugBinary) {
    throw new Error(
      "Rejected mso-desktop-tauri. A debug binary is not a Linux installer bundle. Expected a file ending in .deb or .AppImage.",
    );
  }
  throw new Error("No Linux installer artifact found. Expected a file ending in .deb or .AppImage.");
}

export async function main(argv = process.argv.slice(2)) {
  if (argv.length !== 1) {
    throw new Error("Usage: node scripts/check-desktop-bundle.mjs <directory>");
  }
  return linuxInstallersIn(argv[0]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
    .then((installers) => {
      for (const name of installers) console.log(`Linux installer artifact: ${name}`);
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
}
