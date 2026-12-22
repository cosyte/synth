/**
 * Tests for `scripts/phi-scan.ts`: this repository's two plug-ins to the shared PHI scan engine
 * from `@cosyte/script-utils`, and the command they run in.
 *
 * The engine's own suite covers enumeration, the bytes git carries, links, gitlinks, renames,
 * unmerged paths, `--allow-fixture`, and the completeness refusals. What this file covers is what
 * this repository owns:
 *
 *   - each arm of the field detector (HL7 v2, FHIR, C-CDA, X12, NCPDP SCRIPT and Telecom, ASTM),
 *     called directly, on generator output that must pass and on edited output that must not;
 *   - the floor plug-in, which reports what the engine's floor clears and this repository never
 *     cleared (an `ID`-declared dashed SSN in an issuable area, a path-scoped `EMAIL` line);
 *   - line numbers: LF, CR and CRLF counted the same way, found by binary search, and absent in
 *     the engine's escape-decoded view rather than wrong; a 40,000-line file in linear time;
 *   - the command: exit codes, the report naming a place and a rule and never the value, the
 *     `--staged` scope, the sweep reading a tracked file outside the roots, and this checkout
 *     scanning clean.
 *
 * THIS FILE IS INSIDE THE CORPUS THE SCAN SWEEPS, so every violator below is assembled at run time
 * (`token`, `digits`, `addr`, `el`): a name element, a PID segment, a dashed SSN or an address
 * spelled out here would be a correct hit against this file. Every value is plainly invented.
 *
 * Command tests run in throwaway git repositories under the system temp directory (resolved
 * through `realpathSync`, since macOS keeps it behind the `/var` link), with `node` running the
 * scanner through its type stripping. SECURITY: every subprocess uses `spawnSync` with array
 * arguments and no shell.
 */

import { describe, it, expect, afterAll } from "vitest";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  realpathSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { performance } from "node:perf_hooks";

import type { AllowList, PhiFinding } from "@cosyte/script-utils/phi-scan";
import { decodeSourceLiterals } from "@cosyte/script-utils/phi-scan";

import {
  isSyntheticDea,
  isSyntheticNpi,
  isSyntheticSsn,
  lineAt,
  lineStarts,
  synthFieldDetector,
  synthFloorDetector,
} from "../../scripts/phi-scan.js";
import { generate837P, roundTrip } from "../../src/x12/index.js";
import { generateNewRx, generateB1 } from "../../src/ncpdp/index.js";
import {
  generateAstmResult,
  generateAstmResultFramed,
  generateAstmQuirk,
} from "../../src/astm/index.js";
import { generateHl7, generateHl7Quirk } from "../../src/hl7/index.js";
import { generateCcdaQuirk } from "../../src/ccda/index.js";
import { isItinFormatted } from "../../src/index.js";

const REPO_ROOT = process.cwd();
const SCANNER_PATH = join(REPO_ROOT, "scripts", "phi-scan.ts");
const ALLOW_LIST_PATH = join(REPO_ROOT, "scripts", "phi-allow-list.txt");
/** The system temp directory with every link in its path resolved. */
const TMP = realpathSync(tmpdir());

/** Assemble a value at run time, so the literal never sits in this scanned file. */
const token = (...parts: string[]): string => parts.join("");
const digits = token;
const addr = (user: string, ...domain: string[]): string => `${user}@${domain.join(".")}`;
const el = (tag: string, value: string): string => `<${tag}>${value}</${tag}>`;
/** The FHIR name key, assembled so a `family` key with a value never sits in this file. */
const FAMILY_KEY = token("fam", "ily");
/** The NCPDP field separator, built rather than written as an escape the decoded view would read. */
const FS = String.fromCharCode(0x1c);

/** Invented, undeclared name tokens. */
const UNDECLARED_A = token("Zeno", "var");
const UNDECLARED_B = token("Plim", "bury");
/** A phone in the unassigned 000 area code, outside the fictional block. */
const PHONE = digits("000", "123", "4567");
/** A nine-digit SSN shape in an issuable area, undashed. */
const ISSUABLE_SSN = digits("123", "45", "6789");
/** A dashed SSN shape in an issuable area. */
const DASHED_ISSUABLE = [digits("234"), digits("56"), digits("7890")].join("-");
/** A dashed SSN shape in the never-issued 900 area. */
const DASHED_NEVER_ISSUED = [digits("900"), digits("11"), digits("2222")].join("-");

/** The committed allow-list, read into the engine's shape, plus `extra` lines. */
function allowList(extra: readonly string[] = []): AllowList {
  const allow: AllowList = {
    names: new Set(),
    dobs: new Set(),
    ids: new Set(),
    emailDomains: new Set(),
    addresses: new Set(),
    cities: new Set(),
    zips: new Set(),
    phones: new Set(),
    emails: new Set(),
    fileEmails: new Map(),
    personNames: new Set(),
    personNamePrefixes: new Set(),
    dates: new Set(),
  };
  const lines = [...readFileSync(ALLOW_LIST_PATH, "utf8").split(/\r?\n/), ...extra];
  for (const raw of lines) {
    const line = raw.trim();
    const sp = line.indexOf(" ");
    if (line.startsWith("#") || sp < 0) continue;
    const tag = line.slice(0, sp);
    const value = line.slice(sp + 1).trim();
    if (tag === "NAME") allow.names.add(value.toUpperCase());
    else if (tag === "ID") allow.ids.add(value.toUpperCase());
    else if (tag === "EMAILDOMAIN") allow.emailDomains.add(value.toLowerCase());
    else if (tag === "EMAIL") {
      const parts = value.split(/\s+/);
      if (parts.length === 2) {
        const [path = "", address = ""] = parts;
        const inFile = allow.fileEmails.get(path) ?? new Set<string>();
        inFile.add(address.toLowerCase());
        allow.fileEmails.set(path, inFile);
      } else {
        allow.emails.add(value.toLowerCase());
      }
    }
  }
  return allow;
}

const ALLOW = allowList();

/** The field detector's findings for one file. */
function fields(text: string, path = "test/fixtures/sample.txt", allow = ALLOW): PhiFinding[] {
  return [...synthFieldDetector.detect({ path, text, bytes: Buffer.from(text), allow })];
}

/** The floor plug-in's findings for one file. */
function floor(text: string, path = "test/fixtures/sample.txt", allow = ALLOW): PhiFinding[] {
  return [...synthFloorDetector.detect({ path, text, bytes: Buffer.from(text), allow })];
}

/** `place rule` for each finding, for a readable assertion. */
const summary = (found: readonly PhiFinding[]): string[] =>
  found.map((f) => `${f.place} ${f.rule}`);

// ---------------------------------------------------------------------------
// Synthetic shapes
// ---------------------------------------------------------------------------

describe("phi-scan: the synthetic shapes", () => {
  it("reads a never-issued SSN area as synthetic and an issuable one as not", () => {
    expect(isSyntheticSsn(digits("900", "12", "3456"))).toBe(true);
    expect(isSyntheticSsn(digits("666", "12", "3456"))).toBe(true);
    expect(isSyntheticSsn(digits("000", "12", "3456"))).toBe(true);
    expect(isSyntheticSsn(ISSUABLE_SSN)).toBe(false);
    expect(isSyntheticSsn(digits("12345678"))).toBe(false);
  });

  it("leaves the ITIN half of the 9xx space to the property layer, on purpose", () => {
    const itin = [digits("987"), digits("65"), digits("4321")].join("-");
    expect(isSyntheticSsn(itin)).toBe(true);
    expect(isItinFormatted(itin), "the library half does reject it").toBe(true);
  });

  it("reads a Luhn-valid NPI and a checksum-valid DEA as possibly real", () => {
    expect(isSyntheticNpi(digits("123456", "7893"))).toBe(false);
    expect(isSyntheticNpi(digits("123456", "7894"))).toBe(true);
    expect(isSyntheticDea(token("AB", "1234563"))).toBe(false);
    expect(isSyntheticDea(token("AB", "1234564"))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// The field detector, arm by arm
// ---------------------------------------------------------------------------

describe("phi-scan: HL7 v2", () => {
  const MSH = "MSH|^~\\&|COSYTE-SYNTH|SYNTH-FAC|RECEIVER|RECV-FAC|20250101||ADT^A01|C1|P|2.5";
  const pid = (name: string, phone: string, ssn: string): string =>
    ["PID", "1", "", "MRN1", "", name, "", "19801020", "F", "", "", "", "", phone]
      .concat(["", "", "", "", "", ssn])
      .join("|");
  const msg = (name: string, phone: string, ssn: string): string =>
    [MSH, pid(name, phone, ssn), "PV1|1|I"].join("\r");

  it("passes generated messages", () => {
    for (const seed of [1, 2, 3])
      expect(fields(generateHl7("ADT^A01", seed).toString())).toEqual([]);
    for (const quirk of ["unknown-zsegment", "unknown-escape"] as const) {
      expect(fields(generateHl7Quirk({ seed: 9101, quirk }).content)).toEqual([]);
    }
  });

  it("flags an undeclared PID-5 name, an issuable PID-19 SSN, and a PID-13 phone", () => {
    const name = `${UNDECLARED_A}^${UNDECLARED_B}`;
    expect(summary(fields(msg(name, "5550100", "900112222")))).toEqual([
      "PID-5 name",
      "PID-5 name",
    ]);
    expect(summary(fields(msg("Mockridge^Exampla", "5550100", ISSUABLE_SSN)))).toEqual([
      "PID-19 ssn",
    ]);
    expect(summary(fields(msg("Mockridge^Exampla", PHONE, "900112222")))).toEqual(["PID-13 phone"]);
  });

  it("reads the delimiters the message declares", () => {
    const text = [
      "MSH#@~\\&#S#F#R#F#20250101##ADT@A01#C2#P#2.5",
      `PID#1##M##${UNDECLARED_A}@Testina`,
    ].join("\r");
    expect(summary(fields(text))).toEqual(["PID-5 name"]);
  });
});

describe("phi-scan: FHIR", () => {
  const patient = (family: string, given: string, phone: string): string =>
    JSON.stringify({
      resourceType: "Patient",
      name: [{ family, given: [given] }],
      telecom: [{ system: "phone", value: phone }],
    });

  it("passes a declared Patient and flags an undeclared name and phone", () => {
    expect(fields(patient("Mockridge", "Exampla", "(476) 555-0161"))).toEqual([]);
    expect(summary(fields(patient(UNDECLARED_A, UNDECLARED_B, PHONE)))).toEqual([
      "Patient.name name",
      "Patient.name name",
      "Patient.telecom phone",
    ]);
  });

  it("reads a phone whose system and value are not adjacent in a JSON file", () => {
    const text = JSON.stringify({
      resourceType: "Patient",
      telecom: [{ system: "phone", use: "home", value: PHONE }],
    });
    expect(summary(fields(text, "test/fixtures/p.json"))).toEqual(["Patient.telecom phone"]);
  });

  it("reads a resource written as a TypeScript object literal, by its resourceType", () => {
    const text = [
      "const p = {",
      '  resourceType: "Patient",',
      `  name: [{ ${FAMILY_KEY}: "${UNDECLARED_A}" }],`,
      "};",
    ].join("\n");
    const found = fields(text, "test/p.test.ts");
    expect(summary(found)).toEqual(["Patient.name name"]);
    expect(found[0]?.line).toBe(3);
    // Without the marker, a `family` key is ordinary code.
    expect(fields(text.replace("resourceType", "kind"), "test/p.test.ts")).toEqual([]);
  });
});

describe("phi-scan: C-CDA", () => {
  const doc = (given: string, phone: string): string =>
    `<ClinicalDocument xmlns="urn:hl7-org:v3"><recordTarget><patientRole>` +
    `<telecom value="tel:${phone}"/><patient><name>${el("given", given)}` +
    `${el("family", "Mockridge")}</name></patient></patientRole></recordTarget></ClinicalDocument>`;

  it("passes generated quirk documents", () => {
    for (const quirk of [
      "template-extension-absent",
      "deprecated-loinc",
      "deprecated-code-system",
    ] as const) {
      expect(fields(generateCcdaQuirk({ seed: 9201, quirk }).content, "q.xml")).toEqual([]);
    }
  });

  it("flags an undeclared name and a phone, in `.xml` and inline in TypeScript alike", () => {
    const text = doc(UNDECLARED_A, `+1-${PHONE}`);
    const expected = ["name/given name", "telecom phone"];
    expect(summary(fields(text, "test/fixtures/d.xml")).sort()).toEqual(expected);
    expect(summary(fields(`export const d = \`${text}\`;\n`, "test/d.test.ts")).sort()).toEqual(
      expected,
    );
  });

  it("reads a name fragment in an `.xml` file with no CDA marker", () => {
    expect(summary(fields(`<name>${el("given", UNDECLARED_A)}</name>`, "f.XML"))).toEqual([
      "name/given name",
    ]);
  });
});

describe("phi-scan: X12", () => {
  const clean = (): string => roundTrip(generate837P({ seed: 6001 })).content;

  it("passes a generated 837P", () => {
    expect(fields(clean())).toEqual([]);
  });

  it("flags a Luhn-valid NPI, an issuable REF*SY SSN, and an NM1*34 SSN", () => {
    const npi = clean().replace(/(NM1\*85\*2\*[^~]*XX\*)\d{10}/, `$1${digits("123456", "7893")}`);
    expect(summary(fields(npi))).toEqual(["NM1 provider-id"]);
    const ref = clean().replace(/REF\*SY\*\d{9}/, `REF*SY*${ISSUABLE_SSN}`);
    expect(summary(fields(ref))).toEqual(["REF*SY ssn"]);
    const qual = `${clean()}NM1*IL*1*TESTINA*FIXTURA****34*900112222~`;
    expect(summary(fields(qual))).toEqual(["NM1 ssn"]);
  });

  it("flags an undeclared person name and a PER phone with no 555", () => {
    const text = `${clean()}NM1*IL*1*${UNDECLARED_A}*TESTINA~PER*IC*TESTINA*TE*${PHONE}~`;
    expect(summary(fields(text))).toEqual(["NM1 name", "PER phone"]);
  });
});

describe("phi-scan: NCPDP", () => {
  it("passes a generated SCRIPT NewRx and a generated Telecom B1", () => {
    expect(fields(generateNewRx({ seed: 7001 }), "n.xml")).toEqual([]);
    expect(fields(generateB1({ seed: 7004 }), "b.ncpdp")).toEqual([]);
  });

  it("flags an undeclared SCRIPT name, a Luhn-valid NPI and a checksum-valid DEA", () => {
    const base = generateNewRx({ seed: 7001 });
    const name = base.replace(/<LastName>[^<]+<\/LastName>/, el("LastName", UNDECLARED_A));
    expect(summary(fields(name))).toEqual(["<LastName> name"]);
    const npi = base.replace(/<NPI>\d{10}<\/NPI>/, el("NPI", digits("123456", "7893")));
    expect(summary(fields(npi))).toEqual(["<NPI> provider-id"]);
    const dea = base.replace(/<DEANumber>[^<]+<\/DEANumber>/, el("DEANumber", "AB1234563"));
    expect(summary(fields(dea))).toEqual(["<DEANumber> provider-id"]);
  });

  it("flags Telecom fields by their field id", () => {
    const base = generateB1({ seed: 7004 });
    const db = base.replace(new RegExp(`${FS}DB\\d{10}`), `${FS}DB${digits("123456", "7893")}`);
    expect(summary(fields(db))).toEqual(["DB provider-id"]);
    const cq = base.replace(new RegExp(`${FS}CQ\\d+`), `${FS}CQ${PHONE}`);
    expect(summary(fields(cq))).toEqual(["CQ phone"]);
    const cy = [base, `CY${ISSUABLE_SSN}`, `CA${UNDECLARED_A}`].join(FS);
    expect(summary(fields(cy))).toEqual(["CY identifier", "CA name"]);
  });
});

describe("phi-scan: ASTM", () => {
  const editP = (index: number, value: string): string =>
    generateAstmResult({ seed: 8001 }).replace(/\rP\|([^\r]*)/, (_m, body: string) => {
      const f = `P|${body}`.split("|");
      f[index] = value;
      return `\r${f.join("|")}`;
    });

  it("passes generated messages, bare, framed, and in quirk mode", () => {
    expect(fields(generateAstmResult({ seed: 8001 }))).toEqual([]);
    let framed = "";
    for (const b of generateAstmResultFramed({ seed: 8004 })) framed += String.fromCharCode(b);
    expect(fields(framed)).toEqual([]);
    for (const quirk of ["unknown-escape", "unknown-record-type"] as const) {
      expect(fields(generateAstmQuirk({ seed: 9301, quirk }).content)).toEqual([]);
    }
  });

  it("flags an undeclared P-6 name and a P-3 id of no synthetic shape", () => {
    expect(summary(fields(editP(5, `${UNDECLARED_A}^${UNDECLARED_B}^J`)))).toEqual([
      "P-6 name",
      "P-6 name",
    ]);
    expect(summary(fields(editP(2, ISSUABLE_SSN)))).toEqual(["P-3 identifier"]);
  });
});

// ---------------------------------------------------------------------------
// The floor plug-in
// ---------------------------------------------------------------------------

describe("phi-scan: the floor plug-in keeps what the engine's floor clears", () => {
  it("flags an issuable dashed SSN that an ID line declares, and only that", () => {
    const declared = allowList([`ID ${DASHED_ISSUABLE}`, `ID ${DASHED_NEVER_ISSUED}`]);
    expect(summary(floor(`a ${DASHED_ISSUABLE}\n`, undefined, declared))).toEqual(["(ssn) ssn"]);
    // Undeclared, the engine's floor reports it, so this plug-in does not report it twice.
    expect(floor(`a ${DASHED_ISSUABLE}\n`)).toEqual([]);
    // A never-issued value an ID line declares is synthetic.
    expect(floor(`a ${DASHED_NEVER_ISSUED}\n`, undefined, declared)).toEqual([]);
  });

  it("flags an address only a path-scoped EMAIL line clears", () => {
    const other = addr("desk", "mailhost", "zz");
    const scoped = allowList([`EMAIL test/fixtures/sample.txt ${other}`]);
    expect(summary(floor(`write ${other}\n`, undefined, scoped))).toEqual(["(email) email"]);
    expect(floor(`write ${other}\n`)).toEqual([]);
  });

  it("flags an address an EMAIL line names only with a leading character", () => {
    const named = allowList([`EMAIL -${addr("front", "mailhost", "zz")}`]);
    expect(summary(floor(`x -${addr("front", "mailhost", "zz")}\n`, undefined, named))).toEqual([
      "(email) email",
    ]);
  });

  it("leaves the two declared addresses and the reserved domains cleared", () => {
    const text = [
      addr("hello", "cosyte", "com"),
      addr("cgp", "lists", "HL7", "org"),
      addr("someone", "example", "com"),
    ].join("\n");
    expect(floor(text)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Line numbers
// ---------------------------------------------------------------------------

describe("phi-scan: line numbers", () => {
  it("counts LF, CR, and CRLF as one line end each", () => {
    for (const end of ["\n", "\r", "\r\n"]) {
      const text = ["a", "b", "", "c"].join(end);
      const starts = lineStarts(text);
      expect(starts).toHaveLength(4);
      expect(lineAt(starts, text.indexOf("c"))).toBe(4);
      expect(lineAt(starts, 0)).toBe(1);
    }
    // Mixed ends in one text.
    const mixed = "a\r\nb\rc\nd";
    expect(lineAt(lineStarts(mixed), mixed.indexOf("d"))).toBe(4);
  });

  it("numbers a finding the same whichever line end the file uses", () => {
    const lines = ["MSH|^~\\&|A|B|C|D|20250101||ADT^A01|M5|P|2.5", "EVN|A01"];
    const seg = `PID|1||P5||${UNDECLARED_A}^Testina`;
    for (const end of ["\n", "\r", "\r\n"]) {
      const found = fields([...lines, seg, ""].join(end));
      expect(found.map((f) => f.line)).toEqual([3]);
    }
    const x12 = `${roundTrip(generate837P({ seed: 6001 })).content}\r\nNM1*IL*1*${UNDECLARED_A}~`;
    const found = fields(x12);
    expect(found.map((f) => f.line)).toEqual([2]);
  });

  it("gives no line in the escape-decoded view, rather than a wrong one", () => {
    const path = "test/escaped.test.ts";
    const raw = [
      'const a = "x\\ny\\nz";',
      `const d = { resourceType: "Patient", ${FAMILY_KEY}: "${UNDECLARED_A}" };`,
    ].join("\n");
    const decoded = decodeSourceLiterals(raw);
    expect(decoded).not.toBe(raw);
    expect(fields(raw, path).map((f) => f.line)).toEqual([2]);
    // The engine's next call for this path is over the decoded view: same finding, no line.
    expect(fields(decoded, path).map((f) => f.line)).toEqual([undefined]);
  });

  /** The best of five timings of `fn`, in milliseconds. */
  function bestOf(fn: () => void): number {
    let best = Number.POSITIVE_INFINITY;
    for (let i = 0; i < 5; i += 1) {
      const t0 = performance.now();
      fn();
      best = Math.min(best, performance.now() - t0);
    }
    return best;
  }

  /** An HL7 message of `n` PID lines, each with an undeclared name when `dirty`. */
  const bigHl7 = (n: number, dirty: boolean): string => {
    const seg = dirty ? `PID|1||P||${UNDECLARED_A}` : "PID|1||P||Mockridge^Exampla";
    return ["MSH|^~\\&|A|B|C|D|20250101||ADT^A01|M|P|2.5", ...Array<string>(n).fill(seg)].join(
      "\n",
    );
  };

  it("scans a 40,000-line clean file in linear time", () => {
    const small = bigHl7(10_000, false);
    const large = bigHl7(40_000, false);
    expect(fields(large)).toEqual([]);
    const tSmall = bestOf(() => fields(small));
    const tLarge = bestOf(() => fields(large));
    // Four times the lines: linear is about 4x, quadratic about 16x.
    expect(tLarge, `10k lines ${tSmall.toFixed(1)} ms, 40k ${tLarge.toFixed(1)} ms`).toBeLessThan(
      tSmall * 8 + 20,
    );
  });

  it("numbers 40,000 findings in linear time", () => {
    const small = bigHl7(10_000, true);
    const large = bigHl7(40_000, true);
    const found = fields(large);
    expect(found).toHaveLength(40_000);
    expect(found[39_999]?.line).toBe(40_001);
    const tSmall = bestOf(() => fields(small));
    const tLarge = bestOf(() => fields(large));
    expect(tLarge, `10k lines ${tSmall.toFixed(1)} ms, 40k ${tLarge.toFixed(1)} ms`).toBeLessThan(
      tSmall * 8 + 20,
    );
  });
});

// ---------------------------------------------------------------------------
// The command
// ---------------------------------------------------------------------------

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Run the scanner with `cwd` as the repository root. */
function runScanner(cwd: string, args: readonly string[]): RunResult {
  const r = spawnSync(process.execPath, [SCANNER_PATH, ...args], {
    cwd,
    encoding: "utf8",
    shell: false,
  });
  return { code: r.status ?? -1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

function git(cwd: string, args: readonly string[]): void {
  const r = spawnSync("git", [...args], { cwd, encoding: "utf8", shell: false });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr ?? ""}`);
}

function put(root: string, rel: string, content: string): void {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content);
}

/**
 * A throwaway repository the scanner accepts as a root: the committed allow-list plus `extra`
 * lines, an inert file under each scan root, an override log, all committed.
 */
function withRoot<T>(extra: readonly string[], fn: (root: string) => T): T {
  const root = mkdtempSync(join(TMP, "phi-scan-root-"));
  try {
    mkdirSync(join(root, "scripts"), { recursive: true });
    copyFileSync(ALLOW_LIST_PATH, join(root, "scripts", "phi-allow-list.txt"));
    if (extra.length > 0) {
      writeFileSync(
        join(root, "scripts", "phi-allow-list.txt"),
        `${readFileSync(ALLOW_LIST_PATH, "utf8")}\n${extra.join("\n")}\n`,
      );
    }
    put(root, "src/seed.ts", "export {};\n");
    put(root, "test/seed.ts", "export {};\n");
    put(root, "phi-scan-overrides.md", "# log\n\n## Entries\n");
    git(root, ["init", "-q", "-b", "main"]);
    git(root, ["config", "user.email", "fixture@example.com"]);
    git(root, ["config", "user.name", "fixture"]);
    git(root, ["config", "maintenance.auto", "false"]);
    git(root, ["config", "core.autocrlf", "false"]);
    git(root, ["add", "-A"]);
    git(root, ["commit", "-q", "-m", "base"]);
    return fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** An HL7 message with two undeclared name tokens in PID-5 on line 2. */
const HL7_VIOLATOR = [
  "MSH|^~\\&|A|B|C|D|20250101||ADT^A01|M1|P|2.5",
  `PID|1||P1||${UNDECLARED_A}^${UNDECLARED_B}`,
  "",
].join("\r");

describe("phi-scan: the command", () => {
  it("exits 0 over this checkout", () => {
    const r = runScanner(REPO_ROOT, []);
    expect(r.code, r.stderr).toBe(0);
    expect(r.stdout).toContain("OK");
  });

  it("exits 1 on a hit, naming the place, the line and the rule, never the value", () => {
    withRoot([], (root) => {
      const email = addr("zzinvented", "mailhost", "zz");
      put(root, "test/fixtures/m.hl7", HL7_VIOLATOR);
      put(root, "test/fixtures/note.txt", `${email} ${DASHED_ISSUABLE}\n`);
      const r = runScanner(root, ["test/fixtures/m.hl7", "test/fixtures/note.txt"]);
      expect(r.code, r.stderr).toBe(1);
      const all = `${r.stdout}${r.stderr}`;
      for (const planted of [UNDECLARED_A, UNDECLARED_B, email, DASHED_ISSUABLE]) {
        expect(all).not.toContain(planted);
      }
      expect(r.stderr).toContain("HIT: test/fixtures/m.hl7");
      expect(r.stderr).toMatch(/segment=PID-5 line 2 \(person name not declared synthetic/);
      expect(r.stderr).toContain("detector synth-fields");
      expect(r.stderr).toContain("segment=(ssn)");
      expect(r.stderr).toContain("segment=(email)");
    });
  });

  it("exits 0 over clean, declared content", () => {
    withRoot([], (root) => {
      put(root, "test/fixtures/ok.txt", `${addr("hello", "cosyte", "com")} 900-12-3456\n`);
      const r = runScanner(root, ["test/fixtures/ok.txt"]);
      expect(r.code, r.stderr).toBe(0);
    });
  });

  it("flags an issuable dashed SSN an ID line declares, end to end", () => {
    withRoot([`ID ${DASHED_ISSUABLE}`], (root) => {
      put(root, "test/fixtures/n.txt", `a ${DASHED_ISSUABLE}\n`);
      const r = runScanner(root, ["test/fixtures/n.txt"]);
      expect(r.code, r.stderr).toBe(1);
      expect(r.stderr).toMatch(/segment=\(ssn\) line 1 .*detector floor/);
    });
  });

  it("flags an undeclared never-issued dashed SSN, and clears a declared one", () => {
    withRoot([], (root) => {
      put(root, "test/fixtures/n.txt", `a ${DASHED_NEVER_ISSUED}\n`);
      expect(runScanner(root, ["test/fixtures/n.txt"]).code).toBe(1);
    });
    withRoot([`ID ${DASHED_NEVER_ISSUED}`], (root) => {
      put(root, "test/fixtures/n.txt", `a ${DASHED_NEVER_ISSUED}\n`);
      expect(runScanner(root, ["test/fixtures/n.txt"]).code).toBe(0);
    });
  });

  it("clears one declared address and not another at the same domain", () => {
    withRoot([], (root) => {
      put(root, "test/fixtures/a.txt", `${addr("hello", "cosyte", "com")}\n`);
      put(root, "test/fixtures/b.txt", `${addr("someone", "cosyte", "com")}\n`);
      expect(runScanner(root, ["test/fixtures/a.txt"]).code).toBe(0);
      expect(runScanner(root, ["test/fixtures/b.txt"]).code).toBe(1);
    });
  });

  it("exits 2 without an allow-list", () => {
    withRoot([], (root) => {
      rmSync(join(root, "scripts", "phi-allow-list.txt"));
      put(root, "scripts/keep.txt", "x\n");
      const r = runScanner(root, ["test/seed.ts"]);
      expect(r.code, r.stderr).toBe(2);
    });
  });

  it.skipIf(process.platform === "win32")("exits 2 on a path through a symbolic link", () => {
    withRoot([], (root) => {
      put(root, "test/fixtures/m.hl7", HL7_VIOLATOR);
      symlinkSync("fixtures", join(root, "test", "linked"));
      symlinkSync("m.hl7", join(root, "test", "fixtures", "link.hl7"));
      for (const spelling of [
        "test/linked/m.hl7",
        "test/fixtures/link.hl7",
        "./test/linked/m.hl7",
      ]) {
        const r = runScanner(root, [spelling]);
        expect(r.code, `${spelling}: ${r.stderr}`).toBe(2);
        expect(r.stderr).toContain("symbolic link");
      }
    });
  });

  it("sweeps a tracked file outside the scan roots", () => {
    withRoot([], (root) => {
      put(root, "other/m.hl7", HL7_VIOLATOR);
      git(root, ["add", "other/m.hl7"]);
      git(root, ["commit", "-q", "-m", "outside"]);
      const r = runScanner(root, []);
      expect(r.code, r.stderr).toBe(1);
      expect(r.stderr).toContain("HIT: other/m.hl7");
    });
  });

  it("reads staged files under the roots on `--staged`, and not Markdown or other trees", () => {
    withRoot([], (root) => {
      put(root, "test/fixtures/m.hl7", HL7_VIOLATOR);
      put(root, "test/notes.md", HL7_VIOLATOR);
      put(root, "other/m.hl7", HL7_VIOLATOR);
      git(root, ["add", "test/fixtures/m.hl7", "test/notes.md", "other/m.hl7"]);
      const r = runScanner(root, ["--staged"]);
      expect(r.code, r.stderr).toBe(1);
      expect(r.stderr).toContain("HIT: test/fixtures/m.hl7");
      expect(r.stderr).not.toContain("notes.md");
      expect(r.stderr).not.toContain("other/m.hl7");
    });
  });
});

describe("phi-scan: a start that names no script file still scans", { timeout: 60_000 }, () => {
  // The script asks `process.argv[1]` whether it is the command. In each start below that names no
  // file, so the answer has to be yes: a no exits 0 with nothing scanned, which reads as clean.
  const startRoots: string[] = [];

  afterAll(() => {
    for (const root of startRoots) rmSync(root, { recursive: true, force: true });
  });

  /** Start tsx with `args` in a repository that holds this scanner, its engine and one violator. */
  function startOverViolator(
    args: readonly string[],
    input = "",
  ): { code: number | null; stdout: string; stderr: string } {
    const root = mkdtempSync(join(realpathSync(tmpdir()), "phi-scan-start-"));
    startRoots.push(root);
    // A folder with the script's name, which `scripts/phi-scan` then names in place of the script.
    for (const folder of ["scripts/phi-scan", "src", "test/fixtures", "docs-content"]) {
      mkdirSync(join(root, folder), { recursive: true });
    }
    for (const name of ["package.json", "scripts/phi-scan.ts", "scripts/phi-allow-list.txt"]) {
      copyFileSync(join(process.cwd(), name), join(root, name));
    }
    symlinkSync(join(process.cwd(), "node_modules"), join(root, "node_modules"), "junction");
    const files = {
      ".gitignore": "node_modules\n",
      "README.md": "# Placeholder\n",
      "docs-content/page.md": "# Placeholder\n",
      "src/ordinary.ts": "export const answer = 42;\n",
      "test/fixtures/ordinary.txt": "placeholder\n",
      "test/importer.ts": 'import "../scripts/phi-scan.ts";\n',
      "test/violator.ts": `export const id = "${["123", "45", "6789"].join("-")}";\n`,
    };
    for (const [name, text] of Object.entries(files)) writeFileSync(join(root, name), text);
    const identity = ["-c", "user.name=t", "-c", "user.email=t@example.com"];
    for (const step of [
      ["init", "-q"],
      ["add", "."],
      [...identity, "-c", "commit.gpgsign=false", "commit", "-qm", "base"],
    ]) {
      const done = spawnSync("git", step, { cwd: root, encoding: "utf8" });
      expect(done.status, done.stderr).toBe(0);
    }
    const tsx = join(process.cwd(), "node_modules", "tsx", "dist", "cli.mjs");
    const run = spawnSync(process.execPath, [tsx, ...args], {
      cwd: root,
      encoding: "utf8",
      input,
      timeout: 30_000,
    });
    return { code: run.status, stdout: run.stdout, stderr: run.stderr };
  }

  function expectReport(run: { code: number | null; stdout: string; stderr: string }): void {
    expect(run.code, `${run.stdout}${run.stderr}`).toBe(1);
    expect(run.stderr).toContain("HIT: test/violator.ts");
  }

  // Skipped on Deno, which will not start a folder's name.
  it.skipIf("Deno" in globalThis)(
    "by its name without the extension, beside a folder of that name",
    () => {
      expectReport(startOverViolator(["scripts/phi-scan"]));
    },
  );

  // Skipped on Bun and Deno, where tsx given no argument never reads its standard input.
  it.skipIf("Deno" in globalThis || process.versions["bun"] !== undefined)(
    "from standard input, with no argument",
    () => {
      const source = readFileSync(join(process.cwd(), "scripts", "phi-scan.ts"), "utf8");
      expectReport(startOverViolator([], source));
    },
  );

  // Skipped on Deno, which does not load the module: it ignores `--import` beside `-e`, and it has no
  // `import()` in the inline script it runs for tsx.
  it.skipIf("Deno" in globalThis)("by --import, ahead of an inline script", () => {
    expectReport(startOverViolator(["--import", "./scripts/phi-scan.ts", "-e", "0"]));
  });

  it.skipIf("Deno" in globalThis)("by an import() in an inline script", () => {
    expectReport(startOverViolator(["-e", 'import("./scripts/phi-scan.ts")']));
  });

  it("but scans nothing when another script file imports it", () => {
    const run = startOverViolator(["test/importer.ts"]);
    expect(run.code, run.stderr).toBe(0);
    // Node may warn here about tsx itself, so only the scanner's own output is looked for.
    expect(run.stdout + run.stderr).not.toContain("[phi-scan]");
  });
});
