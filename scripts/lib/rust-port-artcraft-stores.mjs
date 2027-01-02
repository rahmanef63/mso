// Install-state and job-store shapes plus demo mode.
import { join } from "node:path";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import {
  CATALOG, JOBS, JOB, ARTIFACT,
} from "./rust-port-artcraft-harness.mjs";
import { compare } from "./rust-port-artcraft-view.mjs";
import {
  viewer, owner, artifactUrl, setupMain, ensureDirs,
} from "./rust-port-artcraft-fixtures.mjs";

export async function runStoreVariants() {
  // Install-state and job-store edge shapes.
  const installVariants = [
    ["missing install state", null],
    ["malformed install state", "{"],
    ["array install state", "[]"],
    ["null apps", JSON.stringify({ apps: null })],
    ["array apps", JSON.stringify({ apps: [] })],
    ["scalar apps", JSON.stringify({ apps: "no" })],
    ["weird records", JSON.stringify({
      schemaVersion: 9, manifestVersion: 7, platform: null, updatedAt: false,
      apps: {
        photocraft: { appId: "photocraft", version: "v", stage: "runnable", archiveSha256: "a",
          licenseFiles: [], assetFiles: [], extra: { z: 1, a: 2 }, n: 1.0, big: 1e21,
          control: "a/b\u0001", "10": "ten", "2": "two" },
        figcraft: null, vectorcraft: false, wordcraft: 0, deckcraft: "", pdfcraft: [1, 2],
      },
    })],
  ];
  for (const [name, raw] of installVariants) {
    await compare({
      setup: f => {
        ensureDirs(f);
        if (raw !== null) writeFileSync(join(f.artcraft, "state/install-state.json"), raw);
      },
      cases: [
        [name + " catalog", ["GET", CATALOG, viewer], 200],
        [name + " filter", ["GET", CATALOG + "?priority=P0", viewer], 200],
      ],
    });
  }
  await compare({
    setup: f => {
      ensureDirs(f);
      const real = join(f.scratch, "install-real.json");
      writeFileSync(real, JSON.stringify({ apps: { photocraft: { appId: "photocraft", stage: "runnable" } } }));
      symlinkSync(real, join(f.artcraft, "state/install-state.json"));
    },
    cases: [["symlink install state", ["GET", CATALOG, viewer], 200]],
  });

  const jobVariants = [
    ["missing jobs", null],
    ["malformed jobs", "{"],
    ["null jobs", JSON.stringify({ jobs: null })],
    ["array jobs", JSON.stringify({ jobs: [] })],
    ["weird jobs array", JSON.stringify({ jobs: [
      { id: "ac_1", tenantId: "t", projectId: "p", createdAt: "2026-01-01T00:00:00.000Z" },
      { id: "ac_2", tenantId: "t", projectId: "p", createdAt: "2026-01-02T00:00:00.000Z" },
    ] })],
    ["numeric keys", JSON.stringify({ jobs: {
      "10": { id: "ten", tenantId: "t", projectId: "p", createdAt: "2026-01-01T00:00:00.000Z" },
      "2": { id: "two", tenantId: "t", projectId: "p", createdAt: "2026-01-01T00:00:00.000Z" },
      a: { id: "a", tenantId: "t", projectId: "p", createdAt: "2026-01-01T00:00:00.000Z" },
    } })],
    ["own proto keys", JSON.stringify({ jobs: {
      __proto__: { id: "own-proto", tenantId: "t", projectId: "p", createdAt: "2026-01-01T00:00:00.000Z" },
      constructor: { id: "own-ctor", tenantId: "t", projectId: "p", createdAt: "2026-01-02T00:00:00.000Z" },
    } })],
    ["single null job", JSON.stringify({ jobs: { only: null } })],
    ["null job with scope", JSON.stringify({ jobs: { only: null } })],
  ];
  for (const [name, raw] of jobVariants) {
    await compare({
      setup: f => {
        ensureDirs(f);
        if (raw !== null) writeFileSync(join(f.artcraft, "state/jobs.json"), raw);
      },
      cases: (() => {
        const nullJob = name === "single null job" || name === "null job with scope";
        const arrayJobs = name === "array jobs" || name === "weird jobs array";
        const filledArray = name === "weird jobs array";
        return [
          [name + " list", ["GET", JOBS, viewer], 200],
          [name + " scoped", ["GET", JOBS + "?tenantId=t", viewer], nullJob ? 500 : 200],
          [name + " item 0", ["GET", JOBS + "/0", viewer], filledArray ? 200 : 404],
          [name + " item length", ["GET", JOBS + "/length", viewer], filledArray ? 200 : 404],
          [name + " item map", ["GET", JOBS + "/map", viewer], arrayJobs ? 200 : 404],
          [name + " item proto", ["GET", JOBS + "/__proto__", viewer], 200],
          [name + " item constructor", ["GET", JOBS + "/constructor", viewer], 200],
        ];
      })(),
    });
  }
  await compare({
    setup: f => {
      ensureDirs(f);
      const real = join(f.scratch, "jobs-real.json");
      writeFileSync(real, JSON.stringify({ jobs: {
        ac_1: { id: "ac_1", tenantId: "t", projectId: "p", createdAt: "2026-01-01T00:00:00.000Z" },
      } }));
      symlinkSync(real, join(f.artcraft, "state/jobs.json"));
    },
    cases: [
      ["symlink jobs list", ["GET", JOBS, viewer], 200],
      ["symlink jobs item", ["GET", JOB, viewer], 200],
    ],
  });

  // Demo mode refuses every ArtCraft read with 401.
  await compare({
    setup: setupMain,
    extraEnv: { NEXT_PUBLIC_OS_DEMO: "1" },
    cases: [
      ["demo catalog", ["GET", CATALOG, owner], 401],
      ["demo jobs", ["GET", JOBS, owner], 401],
      ["demo job", ["GET", JOB, owner], 401],
      ["demo artifact", ["GET", artifactUrl(), owner], 401],
      ["demo POST cross-site", ["POST", CATALOG, { "Sec-Fetch-Site": "cross-site" }], 403],
      ["demo POST same-origin", ["POST", CATALOG, { "Sec-Fetch-Site": "same-origin" }], 405],
    ],
  });
}
