import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { scriptBlocks } from "./lib/import-graph.mjs";

const framework = /^(?:react|react-dom|next)(?:$|\/|@)/;

type Manifest = {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
};

function directPackages(pkg: Manifest) {
  return (["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"] as const)
    .flatMap(group => Object.entries(pkg[group] ?? {}).flatMap(([name, version]) => {
      if (group === "peerDependencies" && pkg.peerDependenciesMeta?.[name]?.optional) return [];
      const target = version.startsWith("npm:") ? version.slice(4) : name;
      return framework.test(name) || framework.test(target) ? [name] : [];
    }));
}

function resolvedPackages(path: string, text: string) {
  const { config, error } = ts.parseConfigFileTextToJson(path, text);
  if (error) throw new Error(String(error.messageText));
  const packages: unknown[] = Object.values(config.packages);
  return packages.map(entry => {
    if (!Array.isArray(entry) || typeof entry[0] !== "string") {
      throw new Error(`Unexpected package resolution in ${path}`);
    }
    return entry[0] as string;
  }).filter(name => framework.test(name));
}

function runtimeFiles(dir: string) {
  const files = readdirSync(dir, { recursive: dir !== "scripts", withFileTypes: true })
    .filter(file => file.isFile() && /\.(?:[cm]?[jt]s|[jt]sx|svelte)$/.test(file.name))
    .filter(file => !/\.(?:test|spec)\.[^.]+$/.test(file.name))
    .filter(file => dir !== "scripts" || /^server[.-]/.test(file.name))
    .map(file => join(file.parentPath, file.name));
  if (dir === "scripts") files.push("proxy.ts");
  return files;
}

function violations(path: string, source: string) {
  if (/\.[jt]sx$/.test(path)) return [path];
  const body = path.endsWith(".svelte") ? scriptBlocks(source) : source;
  return ts.preProcessFile(body, true, true).importedFiles
    .filter(spec => framework.test(spec.fileName))
    .map(spec => `${path} imports ${spec.fileName}`);
}

describe("MSO V2 framework migration", () => {
  it.each(["", "frontend/svelte/"])("keeps %spackage.json and its Bun resolutions free of React and Next.js", dir => {
    const pkg = JSON.parse(readFileSync(dir + "package.json", "utf8"));
    const lock = dir + "bun.lock";
    expect(directPackages(pkg)).toEqual([]);
    expect(resolvedPackages(lock, readFileSync(lock, "utf8"))).toEqual([]);
  });

  it.each(["frontend/svelte/src", "app", "lib", "scripts"])("checks %s runtime imports and JSX files", dir => {
    const runtime = runtimeFiles(dir);
    expect(runtime.length).toBeGreaterThan(0);
    if (dir === "app") expect(runtime).toContain(join("app", ".well-known", "agent-card.json", "route.ts"));
    expect(runtime.flatMap(file => violations(file, readFileSync(file, "utf8")))).toEqual([]);
  });

  it("detects aliases and resolved frameworks while allowing tooling and optional peer metadata", () => {
    expect(directPackages({
      dependencies: { view: "npm:react@19", "react-refresh": "1" },
      devDependencies: { next: "16", "eslint-plugin-react": "1" },
      peerDependencies: { "react-dom": "*" },
      peerDependenciesMeta: { "react-dom": { optional: true } },
    })).toEqual(["view", "next"]);
    expect(resolvedPackages("bun.lock", `{
      "packages": {
        "tool": ["tool@1.0.0-next.1", "", {"peerDependencies":{"react":"*"},"optionalPeers":["react"]}],
        "tool/react-dom": ["react-dom@19.0.0", "", {}],
      }
    }`)).toEqual(["react-dom@19.0.0"]);
  });

  it("detects script imports, re-exports, dynamic imports, require calls and JSX source files", () => {
    expect(violations("View.svelte", `<script module>export * from 'react/jsx-runtime';</script>
      <script lang="ts">import React from "react"; import("react-dom/client");</script>`))
      .toEqual(["View.svelte imports react/jsx-runtime", "View.svelte imports react", "View.svelte imports react-dom/client"]);
    expect(violations("route.ts", "const api = require('next/server'); import 'next';"))
      .toEqual(["route.ts imports next/server", "route.ts imports next"]);
    for (const file of ["page.tsx", "widget.jsx"]) expect(violations(file, "<View />")).toEqual([file]);
  });

  it("allows code examples, unrelated modules and compatible build metadata names", () => {
    expect(violations("editor.ts", `
      // import React from "react";
      import "./next";
      import "react-refresh/runtime";
      const sample = "import('next/link')";
      const version = process.env.NEXT_PUBLIC_COMMIT_SHA;
    `)).toEqual([]);
  });
});
