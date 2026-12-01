/**
 * Unit tests for the **quirk core** (`src/quirk.ts`), the format-agnostic contract machinery: exact
 * intended-warning comparison, fail-closed quirk resolution (`SYNTH_UNSUPPORTED_QUIRK`), the
 * suppressed-vs-rebadged profile disposition logic, and `defineSynthProfile` quirk validation.
 */

import { describe, it, expect, vi } from "vitest";

import {
  resolveQuirk,
  sameCodeSet,
  profileTolerated,
  validateProfileQuirks,
  assertIntendedWarnings,
  PROFILE_QUIRK_APPLIED,
  defineSynthProfile,
  SynthError,
  SYNTH_FATAL_CODES,
  SYNTH_FATAL_MESSAGES,
  type QuirkDescriptor,
} from "../src/index.js";
import { codesOnLine } from "../src/quirk.js";

const REGISTRY: Readonly<Record<string, QuirkDescriptor>> = Object.freeze({
  "demo-quirk": Object.freeze({
    name: "demo-quirk",
    format: "hl7v2",
    intendedWarnings: Object.freeze(["DEMO_CODE"]),
    grounding: "a public spec clause",
    toleratingProfile: "demo",
    disposition: "rebadged",
  }),
});

describe("sameCodeSet: exact multiset equality", () => {
  it("is order-independent", () => {
    expect(sameCodeSet(["A", "B"], ["B", "A"])).toBe(true);
  });
  it("respects multiplicity", () => {
    expect(sameCodeSet(["A", "A"], ["A"])).toBe(false);
    expect(sameCodeSet(["A"], ["A", "A"])).toBe(false);
    expect(sameCodeSet(["A", "A"], ["A", "A"])).toBe(true);
  });
  it("rejects a superset, a subset, and a disjoint set", () => {
    expect(sameCodeSet(["A"], ["A", "B"])).toBe(false);
    expect(sameCodeSet(["A", "B"], ["A"])).toBe(false);
    expect(sameCodeSet(["A"], ["B"])).toBe(false);
  });
  it("treats two empty sets as equal", () => {
    expect(sameCodeSet([], [])).toBe(true);
  });
});

describe("resolveQuirk: fail-closed on an unsupported quirk", () => {
  it("returns the descriptor for a known quirk", () => {
    expect(resolveQuirk(REGISTRY, "hl7v2", "demo-quirk").name).toBe("demo-quirk");
  });
  it("throws SYNTH_UNSUPPORTED_QUIRK for an unknown quirk, naming nothing it was passed", () => {
    try {
      resolveQuirk(REGISTRY, "hl7v2", "no-such");
      expect.unreachable("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(SynthError);
      expect((err as SynthError).code).toBe(SYNTH_FATAL_CODES.SYNTH_UNSUPPORTED_QUIRK);
      // The message is the registry entry, character for character. It quotes neither the requested
      // name nor the registry's own keys, both of which are caller-supplied.
      expect((err as SynthError).message).toBe(SYNTH_FATAL_MESSAGES.SYNTH_UNSUPPORTED_QUIRK);
      expect((err as SynthError).message).not.toContain("demo-quirk");
      expect((err as SynthError).message).not.toContain("no-such");
    }
  });

  it("refuses a descriptor found under a different format's registry", () => {
    expect(() => resolveQuirk(REGISTRY, "ccda", "demo-quirk")).toThrow(SynthError);
  });
});

describe("profileTolerated: suppressed vs rebadged vs bare", () => {
  it("suppressed ⇒ tolerated iff the intended code is gone", () => {
    expect(profileTolerated("suppressed", ["X"], [])).toBe(true);
    expect(profileTolerated("suppressed", ["X"], ["X"])).toBe(false);
  });
  it("rebadged ⇒ tolerated iff the intended code is gone AND PROFILE_QUIRK_APPLIED is present", () => {
    expect(profileTolerated("rebadged", ["X"], [PROFILE_QUIRK_APPLIED])).toBe(true);
    expect(profileTolerated("rebadged", ["X"], ["X", PROFILE_QUIRK_APPLIED])).toBe(false);
    expect(profileTolerated("rebadged", ["X"], [])).toBe(false);
  });
  it("rebadged ⇒ takes every spelling of the re-badge code as the module loads them", async () => {
    vi.resetModules();
    const fresh = await import("../src/quirk.js");
    expect(fresh.profileTolerated("rebadged", ["X"], ["PROFILE_QUIRK_APPLIED"])).toBe(true);
    expect(fresh.profileTolerated("rebadged", ["X"], ["CCDA_PROFILE_QUIRK_APPLIED"])).toBe(true);
    expect(fresh.profileTolerated("rebadged", ["X"], ["ASTM_PROFILE_QUIRK_APPLIED"])).toBe(true);
    expect(fresh.profileTolerated("rebadged", ["X"], [""])).toBe(false);
  });
  it("rebadged ⇒ takes the C-CDA 0.2 spelling of the re-badge code as well", () => {
    expect(profileTolerated("rebadged", ["X"], ["CCDA_PROFILE_QUIRK_APPLIED"])).toBe(true);
    expect(profileTolerated("rebadged", ["X"], ["X", "CCDA_PROFILE_QUIRK_APPLIED"])).toBe(false);
    expect(profileTolerated("rebadged", ["X"], ["OTHER_PROFILE_QUIRK_APPLIED"])).toBe(false);
  });
  it("rebadged ⇒ takes the ASTM 0.3 spelling of the re-badge code as well", () => {
    expect(profileTolerated("rebadged", ["X"], ["ASTM_PROFILE_QUIRK_APPLIED"])).toBe(true);
    expect(profileTolerated("rebadged", ["X"], ["X", "ASTM_PROFILE_QUIRK_APPLIED"])).toBe(false);
  });
  it("bare ⇒ never tolerated by a built-in", () => {
    expect(profileTolerated("bare", ["X"], [])).toBe(false);
    expect(profileTolerated("bare", ["X"], [PROFILE_QUIRK_APPLIED])).toBe(false);
  });
});

describe("codesOnLine: a registry code as the installed parser line spells it", () => {
  it("keeps the prefixed codes on a line that prefixes them", () => {
    const codes = Object.freeze(["HL7_UNKNOWN_SEGMENT"]);
    expect(codesOnLine(codes, "HL7_", true)).toBe(codes);
  });
  it("takes the prefix off each code on a line that does not, and freezes the copy", () => {
    const onLine = codesOnLine(["CCDA_DEPRECATED_LOINC", "OTHER"], "CCDA_", false);
    expect(onLine).toEqual(["DEPRECATED_LOINC", "OTHER"]);
    expect(Object.isFrozen(onLine)).toBe(true);
  });
});

describe("assertIntendedWarnings: the generation-time contract self-check", () => {
  it("passes when the bare parse produced exactly the intended code(s)", () => {
    expect(() => assertIntendedWarnings(["A"], ["A"])).not.toThrow();
  });
  it("throws when the bare parse produced no warning (a mislabeled fixture)", () => {
    expect(() => assertIntendedWarnings(["A"], [])).toThrow(SynthError);
    expect(() => assertIntendedWarnings(["A"], [])).toThrow(
      SYNTH_FATAL_MESSAGES.SYNTH_INTENDED_WARNING_MISMATCH,
    );
  });
  it("throws when the bare parse produced a different or additional code", () => {
    expect(() => assertIntendedWarnings(["A"], ["B"])).toThrow();
    expect(() => assertIntendedWarnings(["A"], ["A", "B"])).toThrow();
  });
});

describe("validateProfileQuirks: a SynthProfile's quirks are checked against the registry", () => {
  it("returns the quirk names when all are supported", () => {
    const profile = defineSynthProfile({ name: "ok", quirks: ["demo-quirk"] });
    expect(validateProfileQuirks(profile, REGISTRY, "hl7v2")).toEqual(["demo-quirk"]);
  });
  it("throws SYNTH_UNSUPPORTED_QUIRK on the first unsupported quirk", () => {
    const profile = defineSynthProfile({ name: "bad", quirks: ["demo-quirk", "nope"] });
    expect(() => validateProfileQuirks(profile, REGISTRY, "hl7v2")).toThrowError(SynthError);
  });
  it("returns every registry quirk for a profile that leaves quirks out (the default)", () => {
    const profile = defineSynthProfile({ name: "names-only", givenNames: ["Testina"] });
    expect(validateProfileQuirks(profile, REGISTRY, "hl7v2")).toEqual(["demo-quirk"]);
  });
  it("returns an empty list for a profile whose quirks list is empty", () => {
    const profile = defineSynthProfile({ name: "empty", quirks: [] });
    expect(validateProfileQuirks(profile, REGISTRY, "hl7v2")).toEqual([]);
  });
});
