/**
 * C-CDA **quirk generation** tests. The intended-warning contract: every quirk
 * fixture bare-parses to **exactly** the intended `@cosyte/ccda` warning code, and the matching public
 * profile **re-badges** it to `CCDA_PROFILE_QUIRK_APPLIED`. Plus seed-determinism, the fail-closed
 * `SYNTH_UNSUPPORTED_QUIRK`, and that a quirk never disturbs the synthetic identity.
 */

import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import fc from "fast-check";
import * as ccda from "@cosyte/ccda";

import {
  generateCcdaQuirk,
  injectCcdaQuirk,
  ccdaQuirkRoundTrip,
  ccdaQuirkCorpus,
  ccdaQuirkProfile,
  CCDA_QUIRKS,
  type CcdaQuirkName,
  type CcdaDocumentType,
} from "../../src/ccda/index.js";
import { intendedOnLine } from "../../src/ccda/quirk.js";
import { SynthError, SYNTH_FATAL_CODES } from "../../src/index.js";
import { checkProperty, propertyTimeout } from "../_helpers/property.js";

const QUIRKS = Object.keys(CCDA_QUIRKS) as CcdaQuirkName[];
const DOC_TYPES: readonly CcdaDocumentType[] = ["ccd", "referralNote"];
const seed = (): fc.Arbitrary<number> => fc.integer({ min: 0, max: 2 ** 31 - 1 });
const FIXTURES = join(__dirname, "..", "fixtures", "ccda", "quirk");

describe("intendedOnLine on either @cosyte/ccda release line", () => {
  const loinc = CCDA_QUIRKS["deprecated-loinc"];

  it("keeps the CCDA_ prefix for a 0.2 module", () => {
    expect(intendedOnLine(ccda, loinc)).toEqual(["CCDA_DEPRECATED_LOINC"]);
  });

  it("takes the CCDA_ prefix off for a 0.1 module, which has no CCDA_WARNING_CODES", () => {
    expect(intendedOnLine({}, loinc)).toEqual(["DEPRECATED_LOINC"]);
  });
});

describe("the C-CDA quirk registry as the module loads it", () => {
  it("names each quirk's prefixed code, profile, and disposition", async () => {
    vi.resetModules();
    const fresh = await import("../../src/ccda/quirk.js");
    expect(fresh.CCDA_QUIRKS["template-extension-absent"]).toMatchObject({
      name: "template-extension-absent",
      format: "ccda",
      intendedWarnings: ["CCDA_TEMPLATE_EXTENSION_ABSENT"],
      toleratingProfile: "legacyR11",
      disposition: "rebadged",
    });
    expect(fresh.CCDA_QUIRKS["deprecated-loinc"]).toMatchObject({
      name: "deprecated-loinc",
      format: "ccda",
      intendedWarnings: ["CCDA_DEPRECATED_LOINC"],
      toleratingProfile: "smartScorecard",
      disposition: "rebadged",
    });
    expect(fresh.CCDA_QUIRKS["deprecated-code-system"]).toMatchObject({
      name: "deprecated-code-system",
      format: "ccda",
      intendedWarnings: ["CCDA_DEPRECATED_CODE_SYSTEM"],
      toleratingProfile: "smartScorecard",
      disposition: "rebadged",
    });
  });
});

describe("C-CDA quirk registry", () => {
  it("targets the expected codes", () => {
    expect(CCDA_QUIRKS["template-extension-absent"].intendedWarnings).toEqual([
      "CCDA_TEMPLATE_EXTENSION_ABSENT",
    ]);
    expect(CCDA_QUIRKS["deprecated-loinc"].intendedWarnings).toEqual(["CCDA_DEPRECATED_LOINC"]);
    expect(CCDA_QUIRKS["deprecated-code-system"].intendedWarnings).toEqual([
      "CCDA_DEPRECATED_CODE_SYSTEM",
    ]);
  });
  it("each quirk names a tolerating public profile", () => {
    for (const q of QUIRKS) {
      expect(CCDA_QUIRKS[q].disposition).toBe("rebadged");
      expect(CCDA_QUIRKS[q].toleratingProfile).toBeTruthy();
    }
  });
});

// EXPLICIT 60 s CEILINGS ON THE THREE fast-check SWEEPS IN THIS FILE, not a change to the global
// `testTimeout`. The three are the two in the block directly below and the seed-determinism one
// further down, each at the shared depth (100 cases on a pull request, `test/_helpers/property.ts`),
// with the ceiling scaled by `propertyTimeout` when a run asks for more; every other test here is a
// single generate or a small loop, and stays on the 10 s global.
//
// `buildCcda` parses XML through @xmldom/xmldom on every build, and a quirk case builds a document,
// re-parses it bare, and parses it AGAIN under a profile, so these are the heaviest cases in the
// package. Measured with a core to itself under v8 coverage, the two at 90 runs took 5.07 s and 4.93 s
// against the 10 s global, i.e. barely 2x headroom; sharing a core they took 10.58 s and 8.20 s, so the
// first is already over. The 10 s global is a wall-clock assertion about the MACHINE, and these suites
// are CPU-bound, so it reds correct code on a busy box.
//
// The third sweep is bounded for consistency rather than because it is near the wall: it measured
// 1.61 s, about 6x headroom. It is the same shape as the other two and its siblings at lower case
// counts (`determinism.property.test.ts`) already carry this exact ceiling, so
// leaving one of three unbounded would be the odd case a later reader has to re-derive.
//
// The sibling C-CDA suites (`determinism.property.test.ts`, `synthetic-safety.property.test.ts`) already
// carry exactly this 60 s ceiling for exactly this reason. These sweeps are heavier than either and were
// simply missed. Raising the global instead would trade a false red for a false green: it would let a
// genuine hang anywhere else in the package sleep for a minute, so the ceiling stays local.
//
// A ceiling and not a smaller `numRuns`: this is the mandatory intended-warning conformance contract,
// and cutting cases to fit a clock weakens a correctness gate to fix a scheduling problem.
describe("C-CDA intended-warning contract (mandatory)", () => {
  it(
    "every quirk, every seed → exactly the intended warning (bare) and CCDA_PROFILE_QUIRK_APPLIED (profiled)",
    () => {
      checkProperty(
        fc.property(seed(), fc.constantFrom(...QUIRKS), (s, quirk) => {
          const rt = ccdaQuirkRoundTrip(generateCcdaQuirk({ seed: s, quirk }));
          expect(rt.intendedWarningHeld, `${quirk}@${s}: bare=${JSON.stringify(rt.warnings)}`).toBe(
            true,
          );
          expect(rt.withProfile?.tolerated, `${quirk}@${s}: profiled`).toBe(true);
          expect(rt.withProfile?.warnings).toContain("CCDA_PROFILE_QUIRK_APPLIED");
        }),
      );
    },
    propertyTimeout(60_000),
  );
  it(
    "holds for EVERY document type, ccd AND referralNote (regression: a doc-type-specific anchor)",
    () => {
      checkProperty(
        fc.property(
          seed(),
          fc.constantFrom(...QUIRKS),
          fc.constantFrom(...DOC_TYPES),
          (s, quirk, documentType) => {
            const rt = ccdaQuirkRoundTrip(generateCcdaQuirk({ seed: s, quirk, documentType }));
            expect(
              rt.intendedWarningHeld,
              `${quirk}/${documentType}@${s}: bare=${JSON.stringify(rt.warnings)}`,
            ).toBe(true);
            expect(rt.withProfile?.tolerated).toBe(true);
          },
        ),
      );
    },
    propertyTimeout(60_000),
  );
  it("the re-badge names the right built-in profile", () => {
    expect(
      ccdaQuirkRoundTrip(generateCcdaQuirk({ seed: 1, quirk: "template-extension-absent" }))
        .withProfile?.profileName,
    ).toBe("legacyR11");
    expect(
      ccdaQuirkRoundTrip(generateCcdaQuirk({ seed: 1, quirk: "deprecated-loinc" })).withProfile
        ?.profileName,
    ).toBe("smartScorecard");
  });
});

describe("C-CDA quirk seed-determinism (mandatory)", () => {
  it(
    "same seed + quirk ⇒ byte-identical",
    () => {
      checkProperty(
        fc.property(seed(), fc.constantFrom(...QUIRKS), (s, quirk) => {
          expect(generateCcdaQuirk({ seed: s, quirk }).content).toBe(
            generateCcdaQuirk({ seed: s, quirk }).content,
          );
        }),
      );
    },
    propertyTimeout(60_000),
  );
});

describe("C-CDA quirk synthetic-safety: the deviation is a template/code, never a value", () => {
  it("the deprecated-loinc quirk introduces the deprecated code but no PHI locus changes", () => {
    const artifact = generateCcdaQuirk({ seed: 1, quirk: "deprecated-loinc" });
    expect(artifact.content).toContain('code="41909-3"');
    // The recordTarget identity is still synthetic-AA-scoped (untouched by the quirk).
    expect(artifact.content).toContain('assigningAuthorityName="COSYTE-SYNTH"');
  });
  it("the template-extension-absent quirk drops the R2.1 stamp on the document templateId", () => {
    const artifact = generateCcdaQuirk({ seed: 1, quirk: "template-extension-absent" });
    expect(artifact.content).toContain('<templateId root="2.16.840.1.113883.10.20.22.1.1"/>');
  });
});

describe("C-CDA quirk fail-closed + anchor guard", () => {
  it("an unsupported quirk throws SYNTH_UNSUPPORTED_QUIRK", () => {
    try {
      // @ts-expect-error, deliberately unsupported name
      generateCcdaQuirk({ seed: 1, quirk: "made-up" });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(SynthError);
      expect((err as SynthError).code).toBe(SYNTH_FATAL_CODES.SYNTH_UNSUPPORTED_QUIRK);
    }
  });
  it("injectCcdaQuirk fails closed when the structural anchor is absent", () => {
    // A minimal document that carries none of the quirks' anchors.
    expect(() => injectCcdaQuirk("deprecated-loinc", "<ClinicalDocument/>")).toThrow(
      /no structural anchor/,
    );
  });
});

describe("C-CDA quirk corpus", () => {
  it("cycles every quirk and lists them in the manifest", () => {
    const corpus = ccdaQuirkCorpus({ seed: 42 });
    expect([...corpus.manifest.quirks].sort()).toEqual([...QUIRKS].sort());
    for (const a of corpus.artifacts) expect(a.warnings.length).toBeGreaterThan(0);
  });
  it("is byte-identical for the same seed", () => {
    const a = ccdaQuirkCorpus({ seed: 7, count: 4 }).artifacts.map((x) => x.content);
    const b = ccdaQuirkCorpus({ seed: 7, count: 4 }).artifacts.map((x) => x.content);
    expect(a).toEqual(b);
  });
  it("accepts a SynthProfile whose quirks drive the corpus", () => {
    const corpus = ccdaQuirkCorpus({ seed: 7, profile: ccdaQuirkProfile });
    expect([...corpus.manifest.quirks].sort()).toEqual([...QUIRKS].sort());
  });
  it("respects an explicit quirk subset", () => {
    const corpus = ccdaQuirkCorpus({ seed: 7, quirks: ["deprecated-loinc"], count: 2 });
    expect(corpus.manifest.quirks).toEqual(["deprecated-loinc"]);
    expect(corpus.artifacts).toHaveLength(2);
  });
});

describe("C-CDA committed quirk fixtures round-trip to their intended warning", () => {
  const cases: ReadonlyArray<[string, CcdaQuirkName, number]> = [
    ["quirk-template-extension-absent-seed9201.xml", "template-extension-absent", 9201],
    ["quirk-deprecated-loinc-seed9202.xml", "deprecated-loinc", 9202],
    ["quirk-deprecated-code-system-seed9203.xml", "deprecated-code-system", 9203],
  ];
  for (const [file, quirk, s] of cases) {
    it(`${file} regenerates byte-identically and holds the intended warning`, () => {
      const fixture = readFileSync(join(FIXTURES, file), "utf8");
      const artifact = generateCcdaQuirk({ seed: s, quirk });
      expect(artifact.content).toBe(fixture);
      const rt = ccdaQuirkRoundTrip(artifact);
      expect(rt.intendedWarningHeld).toBe(true);
      expect(rt.withProfile?.tolerated).toBe(true);
    });
  }
});
