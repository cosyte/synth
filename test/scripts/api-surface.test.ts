/**
 * The export-surface records under `release/` agree with a fresh build of the declarations, one
 * record per entry point, and the check names a drift without rewriting anything.
 *
 * The check is `cosyte-api-surface` from `@cosyte/script-utils`, the package script `api-surface`
 * runs. The declarations are those of the run's one build (`../_helpers/shared-build.ts`), which is
 * always made from the current source, so the test never reads a `dist/` left over from another run.
 *
 * SECURITY: every subprocess call uses spawnSync with array args. No exec, no shell form.
 */

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { sharedBuild } from "../_helpers/shared-build.js";

const REPO_ROOT = join(import.meta.dirname, "..", "..");
/** The bin, read from the package's own `bin` map and run with this Node, never a shell shim. */
const BIN = sharedBin("cosyte-api-surface");
/** A build plus a script run are well over the suite's default timeout. */
const TIMEOUT = 180_000;

/** The subpaths `exports` names besides the root, each built to `<name>/index.d.ts`. */
const SUBPATHS = ["hl7", "fhir", "ccda", "x12", "ncpdp", "astm", "deid"] as const;

/** Each entry point, with the declarations it builds and the record that holds them. */
const ENTRIES = [
  {
    entry: "index",
    declarations: "index.d.ts",
    record: join(REPO_ROOT, "release", "public-api.json"),
  },
  ...SUBPATHS.map((name) => ({
    entry: name,
    declarations: join(name, "index.d.ts"),
    record: join(REPO_ROOT, "release", `public-api-${name}.json`),
  })),
];

/** A bin of `@cosyte/script-utils`, as its manifest names it. */
function sharedBin(name: string): string {
  // The package exports no `./package.json`, so its manifest is found beside its main entry.
  const manifestPath = join(
    dirname(createRequire(import.meta.url).resolve("@cosyte/script-utils")),
    "package.json",
  );
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
    bin?: Record<string, string>;
  };
  const entry = manifest.bin?.[name];
  if (entry === undefined) throw new Error(`${manifestPath} declares no ${name} bin`);
  return join(dirname(manifestPath), entry);
}

/** This file's own folder, for the drifted record it writes. */
let scratch: string;

beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), "api-surface-"));
  await sharedBuild();
}, TIMEOUT);

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

/** Run the check for one entry point against the fresh build, with a record of its own choice. */
function check(
  entry: string,
  declarations: string,
  record: string,
): { status: number | null; output: string } {
  const r = spawnSync(
    process.execPath,
    [
      BIN,
      "--entry",
      entry,
      "--declarations",
      join(REPO_ROOT, "dist", declarations),
      "--inventory",
      record,
    ],
    { cwd: REPO_ROOT, encoding: "utf8", timeout: TIMEOUT },
  );
  return { status: r.status, output: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}

describe("the export-surface records", () => {
  it("cover every entry point the manifest exports", () => {
    const manifest = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8")) as {
      exports: Record<string, unknown>;
    };
    const named = Object.keys(manifest.exports)
      .filter((key) => key !== "./package.json")
      .map((key) => (key === "." ? "index" : key.slice(2)));
    expect(named.sort()).toEqual(ENTRIES.map(({ entry }) => entry).sort());
  });

  for (const { entry, declarations, record } of ENTRIES) {
    it(`match a fresh build of the ${entry} entry point`, { timeout: TIMEOUT }, () => {
      const r = check(entry, declarations, record);
      expect(r.status, r.output).toBe(0);
    });
  }

  it("NEGATIVE CONTROL: name a drift and rewrite nothing", { timeout: TIMEOUT }, () => {
    const first = ENTRIES[0];
    if (first === undefined) throw new Error("no entry point to check");
    const { entry, declarations, record } = first;
    const parsed = JSON.parse(readFileSync(record, "utf8")) as {
      exports: { name: string }[];
      exportCount: number;
    };
    const [dropped, ...kept] = parsed.exports;
    const copy = join(scratch, "drifted.json");
    const drifted = `${JSON.stringify({ ...parsed, exports: kept, exportCount: kept.length }, null, 2)}\n`;
    writeFileSync(copy, drifted);
    const r = check(entry, declarations, copy);
    expect(r.status, r.output).toBe(1);
    expect(r.output).toContain(`added:   ${dropped?.name ?? ""}`);
    expect(readFileSync(copy, "utf8")).toBe(drifted);
  });
});
