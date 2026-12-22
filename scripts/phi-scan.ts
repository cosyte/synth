#!/usr/bin/env tsx
/**
 * `pnpm phi-scan`: the PHI commit gate for `@cosyte/synth`, run on every commit (`--staged`, from
 * the hook `pnpm install` sets up) and over the whole corpus in CI.
 *
 * The scan is the shared engine in `@cosyte/script-utils/phi-scan`. It enumerates the files, reads
 * the bytes git carries beside the working tree, refuses what it cannot read or account for (a
 * symbolic link, a gitlink, an unmerged path, a root that yielded nothing, a target it enumerated
 * and never read), holds the cross-cutting floor (dashed SSNs and email addresses, over the raw
 * bytes and, for a JavaScript or TypeScript source, over its escape-decoded literals too), and
 * prints each finding as a place and a rule, never the text that matched. This repository adds two
 * plug-ins, below, and its own scope:
 *
 * - `all` mode walks `src/`, `test/`, and `scripts/`, and the engine adds every other tracked file
 *   from the bytes git carries. Markdown is documentation, not fixture data, and is not swept.
 * - `--staged` reads every staged file under those three roots except Markdown. A tracked file
 *   outside them (a workflow, the manifest) is read by the `all` sweep in CI, not by the hook.
 * - Paths named on the command line are scanned as given.
 *
 * `scripts/phi-allow-list.txt` declares the synthetic tokens a fixture uses (`NAME`, `ID`,
 * `EMAILDOMAIN`, `EMAIL`, and the engine's other tags). `--allow-fixture <path>` withdraws one file
 * and must be logged in `phi-scan-overrides.md`; the engine then refuses the run, since a scan that
 * did not open a file has no clean verdict about it.
 *
 * The scan is a floor, not the whole gate. The proof that nothing this package emits can be real
 * PHI is the property layer (`synthetic-safety.property.test.ts` and `test/phi/`). Read a clean
 * scan as "no real-looking PHI is committed", never as "the generator is synthetic-safe".
 *
 * Exit codes: 0 clean, 1 hits found, 2 the scan was refused or could not run.
 */

import { realpathSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  decodeSourceLiterals,
  isSourceLiteralContainer,
  runPhiScan,
} from "@cosyte/script-utils/phi-scan";
import type {
  AllowList,
  PhiDetector,
  PhiDetectorInput,
  PhiFinding,
  PhiRule,
} from "@cosyte/script-utils/phi-scan";

// ---------------------------------------------------------------------------
// Line numbers
// ---------------------------------------------------------------------------

/**
 * The offset each line of a text starts at. A line ends at LF, at CR, or at CRLF, which counts as
 * one end, so an HL7 message (CR between segments), a Unix file and a CRLF file all number their
 * lines the way an editor does.
 */
export function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if (c === 10) {
      starts.push(i + 1);
    } else if (c === 13) {
      if (text.charCodeAt(i + 1) === 10) i += 1;
      starts.push(i + 1);
    }
  }
  return starts;
}

/** The one-based line an offset is on, by binary search over the line starts. */
export function lineAt(starts: readonly number[], offset: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((starts[mid] ?? 0) <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

/**
 * A recorder of which call to a plug-in is over the escape-decoded view of a JavaScript or
 * TypeScript source. The engine calls a plug-in over the bytes and then, when decoding changes
 * them, over the decoded text. A line counted in the decoded text would count each decoded `\n`
 * escape as a line end, so a finding in that view carries no line rather than a wrong one. Each
 * plug-in keeps its own recorder, since the engine calls each one over both views in turn.
 */
function decodedViewRecorder(): (path: string, text: string) => boolean {
  /** Per path, the decoded view the engine will hand over next. */
  const expected = new Map<string, string>();
  return (path, text) => {
    if (!isSourceLiteralContainer(path)) return false;
    if (expected.get(path) === text) {
      expected.delete(path);
      return true;
    }
    const decoded = decodeSourceLiterals(text);
    if (decoded !== text) expected.set(path, decoded);
    return false;
  };
}

/** Collects findings, numbering each by its offset unless the view has no trustworthy lines. */
class Findings {
  readonly out: PhiFinding[] = [];
  private readonly text: string;
  private readonly numbered: boolean;
  private starts: number[] | undefined;

  constructor(text: string, numbered: boolean) {
    this.text = text;
    this.numbered = numbered;
  }

  add(place: string, rule: PhiRule, offset: number | undefined): void {
    if (!this.numbered || offset === undefined) {
      this.out.push({ place, rule });
      return;
    }
    this.starts ??= lineStarts(this.text);
    this.out.push({ place, rule, line: lineAt(this.starts, offset) });
  }
}

// ---------------------------------------------------------------------------
// Synthetic shapes
// ---------------------------------------------------------------------------

/**
 * Whether a nine-digit SSN (dashes optional) is in a space the SSA never issues: area `000`, `666`,
 * or `900` to `999`. The generator emits never-issued SSNs and a fixed `987-00-432x` display block,
 * and those prove a value synthetic. An issuable SSN (area `001` to `899`, except `666`) is a hit.
 * An IRS ITIN shares the `9xx` space and is not told apart here; the property layer proves that half.
 */
export function isSyntheticSsn(value: string): boolean {
  const digits = value.replace(/\D/g, "");
  if (digits.length !== 9) return false;
  const area = Number(digits.slice(0, 3));
  return area === 0 || area === 666 || area >= 900;
}

/** Whether a phone-shaped value ends in the reserved `555-01xx` fictional block. */
function isSyntheticPhone(value: string): boolean {
  return /^55501\d\d$/.test(value.replace(/\D/g, "").slice(-7));
}

/** Whether a value has the seven or more digits that make it a phone number worth checking. */
function isPhoneShaped(value: string): boolean {
  return /\d{7,}/.test(value.replace(/\D/g, ""));
}

/**
 * Whether a 10-digit NPI fails the CMS Luhn check (with the `80840` prefix), so it can never be an
 * issued NPI. Mirrors `isSyntheticNpi` in `src/safe/reserved.ts`, kept here because a safety gate
 * must not share a bug with the code it guards.
 */
export function isSyntheticNpi(value: string): boolean {
  const digits = value.replace(/\D/g, "");
  if (digits.length !== 10) return false;
  const s = `80840${digits}`;
  let sum = 0;
  let double = false;
  for (let i = s.length - 1; i >= 0; i -= 1) {
    let d = s.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 !== 0;
}

/** Whether a DEA number (`XX` and 7 digits) fails the published checksum, so it was never issued. */
export function isSyntheticDea(value: string): boolean {
  const compact = value.replace(/[\s-]/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{7}$/.test(compact)) return false;
  const d = [...compact.slice(2)].map((c) => c.charCodeAt(0) - 48);
  const odd = (d[0] ?? 0) + (d[2] ?? 0) + (d[4] ?? 0);
  const even = (d[1] ?? 0) + (d[3] ?? 0) + (d[5] ?? 0);
  return (odd + 2 * even) % 10 !== (d[6] ?? -1);
}

/**
 * Whether an id minted under a synthetic assigning authority: the given prefixes, a short run of
 * digits, or a nine-digit SSN shape in the never-issued space.
 */
function isSyntheticPrefixedId(id: string, prefixes: RegExp): boolean {
  const v = id.trim().toUpperCase();
  if (v.length === 0 || prefixes.test(v)) return true;
  const digits = v.replace(/\D/g, "");
  if (digits.length === 9 && v.length === digits.length) return isSyntheticSsn(v);
  return /^[0-9]{1,8}$/.test(v);
}

const ASTM_ID_PREFIXES = /^(PRA|LAB|ACC|MBR)[-_]?[0-9A-Z]*$/;
const NCPDP_ID_PREFIXES = /^MBR[-_]?[0-9A-Z]*$/;

/** Whether an X12 member id is a synthetic shape: `MBR`-prefixed or all digits. */
function isSyntheticMemberId(id: string): boolean {
  const v = id.toUpperCase();
  return /^MBR[-_]?[0-9A-Z]*$/.test(v) || /^[0-9]+$/.test(v);
}

/** Whether a name token is declared synthetic. */
function isDeclaredName(allow: AllowList, token: string): boolean {
  return allow.names.has(token.toUpperCase());
}

// ---------------------------------------------------------------------------
// HL7 v2
// ---------------------------------------------------------------------------

/**
 * PID-5 (name), PID-13 (phone) and PID-19 (SSN), with the delimiters the message's own `MSH`
 * declares. A file with no `MSH` segment is not HL7 and is skipped.
 */
function scanHl7(text: string, allow: AllowList, f: Findings): void {
  const segments = text.split(/\r\n|\r|\n/);
  const msh = segments.find((s) => s.startsWith("MSH"));
  if (msh === undefined || msh.length < 5) return;
  const fieldSep = msh.charAt(3);
  const compSep = msh.charAt(4);
  // Segment i starts line i + 1: both split on LF, CR and CRLF.
  const starts = lineStarts(text);
  segments.forEach((seg, index) => {
    if (!seg.startsWith(`PID${fieldSep}`)) return;
    const offset = starts[index];
    const fields = seg.split(fieldSep);
    const at = (n: number): string => fields[n] ?? "";
    for (const token of at(5).split(compSep)) {
      const t = token.trim();
      if (t.length > 0 && !isDeclaredName(allow, t)) f.add("PID-5", "name", offset);
    }
    const ssn = at(19).trim();
    if (/^\d{9}$/.test(ssn.replace(/\D/g, "")) && !isSyntheticSsn(ssn)) {
      f.add("PID-19", "ssn", offset);
    }
    const phone = at(13).trim();
    if (isPhoneShaped(phone) && !isSyntheticPhone(phone)) f.add("PID-13", "phone", offset);
  });
}

// ---------------------------------------------------------------------------
// FHIR
// ---------------------------------------------------------------------------

/**
 * A whole-file JSON document is walked as an object graph: every `HumanName` (`family`, `given`)
 * and every phone `ContactPoint`, wherever it sits. `JSON.parse` keeps no offsets, so these
 * findings carry no line. A file that is not JSON goes to {@link scanFhirEmbedded}.
 */
function scanFhir(text: string, allow: AllowList, f: Findings): void {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    scanFhirEmbedded(text, allow, f);
    return;
  }
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (node === null || typeof node !== "object") return;
    const obj = node as Record<string, unknown>;
    if ("family" in obj || "given" in obj) {
      const tokens: string[] = [];
      if (typeof obj["family"] === "string") tokens.push(obj["family"]);
      if (Array.isArray(obj["given"])) {
        for (const g of obj["given"]) if (typeof g === "string") tokens.push(g);
      }
      for (const t of tokens) {
        const token = t.trim();
        if (token.length > 0 && !isDeclaredName(allow, token)) {
          f.add("Patient.name", "name", undefined);
        }
      }
    }
    if ("system" in obj && "value" in obj) {
      const value = obj["value"];
      if (
        obj["system"] === "phone" &&
        typeof value === "string" &&
        isPhoneShaped(value) &&
        !isSyntheticPhone(value)
      ) {
        f.add("Patient.telecom", "phone", undefined);
      }
    }
    for (const value of Object.values(obj)) visit(value);
  };
  visit(root);
}

/** FHIR's own discriminator, in a JSON key (`"resourceType"`) or a TypeScript one. */
const FHIR_RESOURCE_MARKER = /(?:^|[{,\s])"?resourceType"?\s*:\s*["'][A-Za-z]/;
const FHIR_NAME_LOCUS = /(?:^|[{,\s])"?(family|given)"?\s*:\s*(\[[^\]]*\]|"[^"]*"|'[^']*')/g;
const FHIR_PHONE_SYSTEM_FIRST =
  /"?system"?\s*:\s*["']phone["']\s*,\s*"?value"?\s*:\s*["']([^"']*)["']/g;
const FHIR_PHONE_VALUE_FIRST =
  /"?value"?\s*:\s*["']([^"']*)["']\s*,\s*"?system"?\s*:\s*["']phone["']/g;

/**
 * A resource written inline in a file that is not JSON, such as a TypeScript test. It runs only
 * when the file states a `resourceType`, and then reads every `family` and `given` key in the file
 * and every phone `ContactPoint` whose `system` and `value` keys are adjacent. A pair with another
 * key between them, and a value in a backtick template, are not read.
 */
function scanFhirEmbedded(text: string, allow: AllowList, f: Findings): void {
  if (!FHIR_RESOURCE_MARKER.test(text)) return;
  for (const m of text.matchAll(FHIR_NAME_LOCUS)) {
    for (const q of (m[2] ?? "").matchAll(/"([^"]*)"|'([^']*)'/g)) {
      const token = (q[1] ?? q[2] ?? "").trim();
      if (token.length > 0 && !isDeclaredName(allow, token)) {
        f.add("Patient.name", "name", m.index + (q.index ?? 0));
      }
    }
  }
  for (const re of [FHIR_PHONE_SYSTEM_FIRST, FHIR_PHONE_VALUE_FIRST]) {
    for (const m of text.matchAll(re)) {
      const value = m[1] ?? "";
      if (isPhoneShaped(value) && !isSyntheticPhone(value)) {
        f.add("Patient.telecom", "phone", m.index);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// C-CDA
// ---------------------------------------------------------------------------

/** A CDA root, a `recordTarget`, or the HL7 v3 namespace, any namespace prefix allowed. */
function hasCdaMarker(text: string): boolean {
  return (
    /<(?:[A-Za-z_][\w.-]*:)?ClinicalDocument\b/.test(text) ||
    /<(?:[A-Za-z_][\w.-]*:)?recordTarget\b/.test(text) ||
    text.includes("urn:hl7-org:v3")
  );
}

/**
 * Document-wide: the text of every `given` and `family` element, and every `telecom` whose value is
 * a `tel:` number. Read in a file named `.xml` (any case) or one that carries a CDA marker. A name
 * element with a namespace prefix is not read.
 */
function scanCcda(path: string, text: string, allow: AllowList, f: Findings): void {
  if (!path.toLowerCase().endsWith(".xml") && !hasCdaMarker(text)) return;
  for (const m of text.matchAll(/<(given|family)(?:\s[^>]*)?>([^<]+)<\/\1>/g)) {
    const token = (m[2] ?? "").trim();
    if (token.length > 0 && !isDeclaredName(allow, token)) {
      f.add(m[1] === "given" ? "name/given" : "name/family", "name", m.index);
    }
  }
  for (const m of text.matchAll(/<telecom\b[^>]*\bvalue="tel:([^"]+)"/g)) {
    const value = m[1] ?? "";
    if (isPhoneShaped(value) && !isSyntheticPhone(value)) f.add("telecom", "phone", m.index);
  }
}

// ---------------------------------------------------------------------------
// X12
// ---------------------------------------------------------------------------

/** One X12 segment's elements (index 0 is the segment id) and the offset it starts at. */
interface X12Segment {
  readonly elems: string[];
  readonly offset: number;
}

/** The segments of an interchange, split with the delimiters its ISA declares (bytes 3 and 105). */
function splitX12Segments(text: string): X12Segment[] {
  const elementSep = text.charAt(3);
  const segmentTerm = text.charAt(105);
  const out: X12Segment[] = [];
  let offset = 0;
  for (const raw of text.split(segmentTerm)) {
    const lead = raw.length - raw.trimStart().length;
    const s = raw.replace(/[\r\n]+/g, "").trim();
    if (s.length > 0) out.push({ elems: s.split(elementSep), offset: offset + lead });
    offset += raw.length + segmentTerm.length;
  }
  return out;
}

/** The word tokens (two or more characters, with a letter) of an X12 name element. */
function x12NameTokens(value: string): string[] {
  return value
    .split(/[\s,.'-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && /[A-Za-z]/.test(t));
}

/**
 * Over an interchange (it starts with `ISA` and holds the whole 106-byte header):
 *
 * - `NM1`: an SSN id (qualifier `34`); for a person (NM1-02 `1`) each name token of NM1-03 to
 *   NM1-05 not declared `NAME`, and a member id (qualifier `MI`) of no synthetic shape; for any
 *   entity, a 10-digit NPI (qualifier `XX`) that passes the Luhn check.
 * - `PER`: each name token of PER-02 not declared `NAME`, and a number in PER-04, 06 or 08 of ten
 *   or more digits with no `555` in it.
 * - `REF`: a nine-digit SSN after `SY` in an issuable area.
 */
function scanX12(text: string, allow: AllowList, f: Findings): void {
  const t = text.replace(/^\uFEFF/, "");
  if (!t.startsWith("ISA") || t.length < 106) return;
  const shift = text.length - t.length;
  for (const { elems, offset: segOffset } of splitX12Segments(t)) {
    const offset = segOffset + shift;
    const id = elems[0] ?? "";
    if (id === "NM1") {
      const qualifier = elems[8] ?? "";
      const idValue = elems[9] ?? "";
      if (qualifier === "34" && idValue.length > 0) f.add("NM1", "ssn", offset);
      if ((elems[2] ?? "") === "1") {
        for (const el of [elems[3], elems[4], elems[5]]) {
          if (el === undefined) continue;
          for (const tok of x12NameTokens(el)) {
            if (!isDeclaredName(allow, tok)) f.add("NM1", "name", offset);
          }
        }
        if (qualifier === "MI" && idValue.length > 0 && !isSyntheticMemberId(idValue)) {
          f.add("NM1", "identifier", offset);
        }
      }
      if (qualifier === "XX" && /^[0-9]{10}$/.test(idValue) && !isSyntheticNpi(idValue)) {
        f.add("NM1", "provider-id", offset);
      }
    } else if (id === "PER") {
      for (const tok of x12NameTokens(elems[2] ?? "")) {
        if (!isDeclaredName(allow, tok)) f.add("PER", "name", offset);
      }
      for (const idx of [4, 6, 8]) {
        const digits = (elems[idx] ?? "").replace(/[^0-9]/g, "");
        if (digits.length >= 10 && !digits.includes("555")) f.add("PER", "phone", offset);
      }
    } else if (id === "REF") {
      const value = elems[2] ?? "";
      if (
        (elems[1] ?? "") === "SY" &&
        /^\d{9}$/.test(value.replace(/\D/g, "")) &&
        !isSyntheticSsn(value)
      ) {
        f.add("REF*SY", "ssn", offset);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// NCPDP
// ---------------------------------------------------------------------------

const SCRIPT_NAME_PLACES: Readonly<Record<string, string>> = {
  LastName: "<LastName>",
  FirstName: "<FirstName>",
  MiddleName: "<MiddleName>",
};

/**
 * SCRIPT (XML), in a file with a `<Message>` element and a SCRIPT transaction or party element:
 * each `<LastName>`, `<FirstName>` and `<MiddleName>` not declared `NAME`, a 10-digit `<NPI>` that
 * passes the Luhn check, and a `<DEANumber>` that passes the DEA checksum.
 */
function scanNcpdpScript(text: string, allow: AllowList, f: Findings): void {
  if (
    !/<Message\b/.test(text) ||
    !/<(NewRx|RxRenewalRequest|RxChangeRequest|Prescriber|Patient)\b/.test(text)
  ) {
    return;
  }
  for (const m of text.matchAll(/<(LastName|FirstName|MiddleName)(?:\s[^>]*)?>([^<]+)<\/\1>/g)) {
    const token = (m[2] ?? "").trim();
    const place = SCRIPT_NAME_PLACES[m[1] ?? ""];
    if (token.length > 0 && place !== undefined && !isDeclaredName(allow, token)) {
      f.add(place, "name", m.index);
    }
  }
  for (const m of text.matchAll(/<NPI(?:\s[^>]*)?>([^<]+)<\/NPI>/g)) {
    const value = (m[1] ?? "").trim();
    if (/^\d{10}$/.test(value) && !isSyntheticNpi(value)) f.add("<NPI>", "provider-id", m.index);
  }
  for (const m of text.matchAll(/<DEANumber(?:\s[^>]*)?>([^<]+)<\/DEANumber>/g)) {
    const value = (m[1] ?? "").trim();
    if (/^[A-Za-z]{2}\d{7}$/.test(value) && !isSyntheticDea(value)) {
      f.add("<DEANumber>", "provider-id", m.index);
    }
  }
}

/** Telecom field ids that carry a person, keyed to the check their value gets. */
const TELECOM_PHI_FIELDS: Readonly<Record<string, "name" | "phone" | "id">> = {
  CA: "name", // patient first name
  CB: "name", // patient last name
  CC: "name", // cardholder first name
  CD: "name", // cardholder last name
  CQ: "phone", // patient phone
  CY: "id", // patient id
  C2: "id", // cardholder id
};

/**
 * Telecom, in a file holding an FS, GS or RS separator: each token is a two-character field id and
 * a value. Names not declared `NAME`, a phone outside the fictional block, an id of no synthetic
 * shape, and a 10-digit prescriber id (`DB`) that passes the NPI Luhn check.
 */
function scanNcpdpTelecom(text: string, allow: AllowList, f: Findings): void {
  if (!/[\x1c\x1d\x1e]/.test(text)) return;
  let offset = 0;
  for (const token of text.split(/[\x1c\x1d\x1e]/)) {
    const at = offset;
    offset += token.length + 1;
    if (token.length < 2) continue;
    const id = token.slice(0, 2);
    const value = token.slice(2);
    if (id === "DB") {
      if (/^\d{10}$/.test(value) && !isSyntheticNpi(value)) f.add("DB", "provider-id", at);
      continue;
    }
    const category = TELECOM_PHI_FIELDS[id];
    if (category === undefined) continue;
    const v = value.trim();
    if (category === "name") {
      if (v.length > 0 && !isDeclaredName(allow, v)) f.add(id, "name", at);
    } else if (category === "phone") {
      if (isPhoneShaped(value) && !isSyntheticPhone(value)) f.add(id, "phone", at);
    } else if (v.length > 0 && !isSyntheticPrefixedId(v, NCPDP_ID_PREFIXES)) {
      f.add(id, "identifier", at);
    }
  }
}

// ---------------------------------------------------------------------------
// ASTM
// ---------------------------------------------------------------------------

/**
 * In a file carrying the ASTM header delimiters (`H|\^&`), each `P` record, bare or after an
 * E1381 frame prefix: each component of P-6 (two or more characters) not declared `NAME`, and a
 * P-3 practice id or P-4 laboratory id of no synthetic shape.
 */
function scanAstm(text: string, allow: AllowList, f: Findings): void {
  if (!text.includes("H|\\^&")) return;
  for (const m of text.matchAll(/(?:[\r\n]|^|\x02[0-7])P\|([^\r\n\x03\x17]*)/g)) {
    const body = m[1] ?? "";
    const offset = m.index + m[0].length - body.length - 2;
    const fields = `P|${body}`.split("|");
    const field = (n: number): string => fields[n - 1] ?? "";
    for (const token of field(6).split("^")) {
      const t = token.trim();
      if (t.length >= 2 && !isDeclaredName(allow, t)) f.add("P-6", "name", offset);
    }
    for (const [n, place] of [
      [3, "P-3"],
      [4, "P-4"],
    ] as const) {
      const v = field(n).trim();
      if (v.length > 0 && !isSyntheticPrefixedId(v, ASTM_ID_PREFIXES)) {
        f.add(place, "identifier", offset);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// The plug-ins
// ---------------------------------------------------------------------------

/** Every place the field detector may name. */
const FIELD_PLACES: readonly string[] = [
  "PID-5",
  "PID-13",
  "PID-19",
  "Patient.name",
  "Patient.telecom",
  "name/given",
  "name/family",
  "telecom",
  "NM1",
  "PER",
  "REF*SY",
  ...Object.values(SCRIPT_NAME_PLACES),
  "<NPI>",
  "<DEANumber>",
  ...Object.keys(TELECOM_PHI_FIELDS),
  "DB",
  "P-6",
  "P-3",
  "P-4",
];

const isFieldDecodedView = decodedViewRecorder();

/**
 * The field detector for every format this package generates: HL7 v2, FHIR, C-CDA, X12, NCPDP
 * SCRIPT and Telecom, and ASTM. Each arm decides from the bytes (and, for C-CDA, an `.xml` name)
 * whether the file is its format, and a file may be read by several. Dates of birth are not
 * checked: a seeded synthetic date is indistinguishable from a real one, and there is no reserved
 * range to check against.
 */
export const synthFieldDetector: PhiDetector = {
  name: "synth-fields",
  places: FIELD_PLACES,
  detect({ path, text, allow }: PhiDetectorInput): readonly PhiFinding[] {
    const f = new Findings(text, !isFieldDecodedView(path, text));
    scanHl7(text, allow, f);
    scanFhir(text, allow, f);
    scanCcda(path, text, allow, f);
    scanX12(text, allow, f);
    scanNcpdpScript(text, allow, f);
    scanNcpdpTelecom(text, allow, f);
    scanAstm(text, allow, f);
    return f.out;
  },
};

const DASHED_SSN = /\b\d{3}-\d{2}-\d{4}\b/g;
const EMAIL_SHAPE = /\b[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g;

/** The match extended back over the run of word characters and `.%+-` before it, as the engine does. */
function withRunBefore(text: string, index: number, matched: string): string {
  let start = index;
  while (start > 0 && /[\w.%+-]/.test(text.charAt(start - 1))) start -= 1;
  return text.slice(start, index) + matched;
}

const isFloorDecodedView = decodedViewRecorder();

/**
 * What the engine's floor clears and this repository's reading never did, so the two together
 * report what this repository always reported:
 *
 * - a dashed SSN in an issuable area whose value an `ID` line declares. An `ID` line declares a
 *   never-issued value synthetic; it never cleared an issuable one here.
 * - an email address the engine clears and the match itself is not declared: one a path-scoped
 *   `EMAIL <path> <address>` line names, or one an `EMAIL` line names with leading `.`, `%`, `+`
 *   or `-` characters the match starts after. Here an `EMAIL` line clears exactly the address
 *   the match spells, wherever it appears, and an `EMAILDOMAIN` line its whole domain.
 *
 * Neither reports what the engine already reports, so no finding is counted twice.
 */
export const synthFloorDetector: PhiDetector = {
  name: "floor",
  places: ["(ssn)", "(email)"],
  detect({ path, text, allow }: PhiDetectorInput): readonly PhiFinding[] {
    const f = new Findings(text, !isFloorDecodedView(path, text));
    for (const m of text.matchAll(DASHED_SSN)) {
      const v = m[0];
      if (isSyntheticSsn(v)) continue;
      if (allow.ids.has(v.toUpperCase()) || allow.ids.has(v.replace(/\D/g, ""))) {
        f.add("(ssn)", "ssn", m.index);
      }
    }
    for (const m of text.matchAll(EMAIL_SHAPE)) {
      if (allow.emailDomains.has((m[1] ?? "").toLowerCase())) continue;
      if (allow.emails.has(m[0].toLowerCase())) continue;
      const address = withRunBefore(text, m.index, m[0]).toLowerCase();
      if (allow.emails.has(address) || allow.fileEmails.get(path)?.has(address) === true) {
        f.add("(email)", "email", m.index);
      }
    }
    return f.out;
  },
};

// ---------------------------------------------------------------------------
// The scan
// ---------------------------------------------------------------------------

/** `src/`, `test/` and `scripts/`: every tree that holds code or fixtures. */
const SCAN_ROOTS: readonly string[] = ["src", "test", "scripts"];

/** Whether a staged path is one a commit is blocked on: under a root, and not Markdown. */
function isStagedReadable(relPath: string): boolean {
  return (
    !relPath.toLowerCase().endsWith(".md") &&
    SCAN_ROOTS.some((root) => relPath === root || relPath.startsWith(`${root}/`))
  );
}

/**
 * Whether this script is the command, rather than a module that a test or another script imports.
 * The answer is no only when `process.argv[1]` is a file other than this one, as it is in a test
 * runner's worker. A start that names no file, such as standard input or `node --import`, runs it:
 * a scan nobody asked for is seen, and one that did not run would exit 0, which reads as clean.
 */
function invokedAsCommand(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return true;
  try {
    if (!statSync(entry).isFile()) return true;
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return true;
  }
}

if (invokedAsCommand()) {
  let code: number;
  try {
    code = runPhiScan({
      exitCodes: { clean: 0, hits: 1, refuse: 2 },
      scanRoots: SCAN_ROOTS,
      isStagedReadable,
      detectors: [synthFieldDetector, synthFloorDetector],
    });
  } catch {
    // A misconfigured scanner, never a scan result: exit 1 is reserved for hits.
    process.stderr.write("[phi-scan] refusing: the scan could not be configured.\n");
    code = 2;
  }
  process.exitCode = code;
}
