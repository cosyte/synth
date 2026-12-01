/**
 * The **quirk core**. Where the spec-clean generators prove
 * *synthetic-by-construction* through each parser's own builder, the quirk layer proves the mirror
 * property: a **deliberately off-spec** fixture round-trips to **exactly the intended parser warning
 * code(s)**, no more, no fewer. The quirk vocabulary **is the parsers' own profile systems**
 * (`hl7.defineHl7Profile`, `ccda.defineCcdaProfile`, `astm.defineAstmProfile`): a quirk exercises exactly
 * the tolerance the corresponding parser profile encodes, so a quirk fixture is never a fiction, it
 * targets a documented, coded leniency (the **intended-warning contract**).
 *
 * This module is the **format-agnostic** part: the descriptor a quirk carries, the artifact a quirk
 * generator returns, the round-trip verdict shape, and the `SYNTH_UNSUPPORTED_QUIRK` fail-closed. Each
 * format's concrete quirk recipes + transforms live behind its own subpath (`@cosyte/synth/hl7`, …).
 *
 * @module
 */

import type { SynthFormat } from "./corpus.js";
import { SYNTH_FATAL_CODES, SynthError } from "./codes.js";
import type { SynthProfile } from "./profile.js";

/**
 * How the parser's matching profile treats a quirk once it is active: the three shapes the parsers'
 * profile systems actually exhibit (verified firsthand against each parser):
 *
 * - `"suppressed"`, the profile makes the warning **disappear** (HL7 v2: a `defineHl7Profile`
 *   `customSegments` claim suppresses `HL7_UNKNOWN_SEGMENT` for a declared Z-segment).
 * - `"rebadged"`, the profile **downgrades** the warning to the value-free re-badge marker
 *   (`PROFILE_QUIRK_APPLIED`, `CCDA_PROFILE_QUIRK_APPLIED` or `ASTM_PROFILE_QUIRK_APPLIED`) with
 *   `expected: true` (C-CDA `defineCcdaProfile` / ASTM `defineAstmProfile` `profileQuirkApplied`).
 * - `"bare"`, no shipped profile tolerates it; the quirk targets a real coded leniency a consumer can
 *   tolerate via their own `defineHl7Profile`/`defineAstmProfile`, but no built-in re-badges it.
 */
export type QuirkProfileDisposition = "suppressed" | "rebadged" | "bare";

/**
 * The stable, value-free re-badge code the 0.1 and 0.2 lines of the ASTM parser and the 0.1 line of
 * the C-CDA parser emit when a profile tolerates a quirk. The 0.2 line of `@cosyte/ccda` spells it
 * `CCDA_PROFILE_QUIRK_APPLIED` and the 0.3 line of `@cosyte/astm` `ASTM_PROFILE_QUIRK_APPLIED`, and
 * {@link profileTolerated} accepts each of the three. HL7 v2 has no equivalent (it suppresses
 * instead: see {@link QuirkProfileDisposition}).
 */
export const PROFILE_QUIRK_APPLIED = "PROFILE_QUIRK_APPLIED";

/**
 * Every spelling of the re-badge code: {@link PROFILE_QUIRK_APPLIED}, the C-CDA 0.2 one, and the
 * ASTM 0.3 one.
 */
const REBADGE_CODES: readonly string[] = Object.freeze([
  PROFILE_QUIRK_APPLIED,
  "CCDA_PROFILE_QUIRK_APPLIED",
  "ASTM_PROFILE_QUIRK_APPLIED",
]);

/**
 * A parser's codes as the installed release line spells them. The 0.2 lines of `@cosyte/hl7` and
 * `@cosyte/ccda` put the library's prefix on every code; their 0.1 lines spell the same code without
 * it. The registries here hold the prefixed code, so a 0.1 parser's verdict is compared with the
 * code it actually emits.
 *
 * @param codes - The prefixed codes.
 * @param prefix - The library's prefix, e.g. `"HL7_"`.
 * @param prefixed - Whether the installed parser puts the prefix on its codes.
 * @returns `codes` itself when `prefixed`, else a frozen copy with the prefix taken off each code.
 * @example
 * ```ts
 * codesOnLine(["HL7_UNKNOWN_SEGMENT"], "HL7_", false); // ["UNKNOWN_SEGMENT"]
 * ```
 * @internal
 */
export function codesOnLine(
  codes: readonly string[],
  prefix: string,
  prefixed: boolean,
): readonly string[] {
  if (prefixed) return codes;
  return Object.freeze(codes.map((c) => (c.startsWith(prefix) ? c.slice(prefix.length) : c)));
}

/**
 * A public, grounded description of one vendor quirk: the metadata that binds a quirk recipe to a real
 * parser warning code and a **publicly-groundable** deviation (cited-public, never a private
 * vendor corpus).
 */
export interface QuirkDescriptor {
  /** The quirk recipe name (e.g. `"unknown-zsegment"`). Stable; part of the public contract. */
  readonly name: string;
  /** The format this quirk applies to. */
  readonly format: SynthFormat;
  /**
   * The **exact** parser warning code(s) a bare parse (no profile) surfaces for this quirk, the
   * intended-warning contract. A quirk that produces any other code, or none, is a generation bug.
   * The registries spell each code as the current parser line does (`HL7_UNKNOWN_SEGMENT`); an
   * artifact generated on the 0.1 line of `@cosyte/hl7` or `@cosyte/ccda` carries the code without
   * the prefix, as that line emits it.
   */
  readonly intendedWarnings: readonly string[];
  /**
   * The **public** grounding for this quirk, the spec clause or the parser's public profile that
   * documents the tolerance. Never a private vendor-attributed corpus.
   */
  readonly grounding: string;
  /** The parser profile that tolerates this quirk (when a built-in public one exists). */
  readonly toleratingProfile?: string;
  /** How {@link toleratingProfile} treats the quirk. */
  readonly disposition: QuirkProfileDisposition;
}

/** One generated quirk artifact: the off-spec wire text plus the contract it is meant to satisfy. */
export interface QuirkArtifact {
  /** The format this artifact belongs to. */
  readonly format: SynthFormat;
  /** The quirk recipe applied. */
  readonly quirk: string;
  /** The underlying spec-clean message kind the quirk was injected into (e.g. `"ORU^R01"`). */
  readonly kind: string;
  /** The **quirked** wire text (deterministic in the seed + quirk). */
  readonly content: string;
  /** The exact parser warning code(s) this artifact is meant to round-trip to. */
  readonly intendedWarnings: readonly string[];
}

/** The verdict of a bare parse under the tolerating profile, if any. */
export interface QuirkProfiledVerdict {
  /** The profile applied. */
  readonly profileName: string;
  /** How the profile treats the quirk. */
  readonly disposition: QuirkProfileDisposition;
  /** The warning codes the parser emitted with the profile active. */
  readonly warnings: readonly string[];
  /**
   * `true` iff the profile handled the quirk as its disposition declares: `"suppressed"` ⇒ the intended
   * code is gone; `"rebadged"` ⇒ the intended code is gone and the re-badge code is present
   * (`PROFILE_QUIRK_APPLIED`, `CCDA_PROFILE_QUIRK_APPLIED` from `@cosyte/ccda` 0.2, or
   * `ASTM_PROFILE_QUIRK_APPLIED` from `@cosyte/astm` 0.3).
   */
  readonly tolerated: boolean;
}

/** The verdict of round-tripping a quirk artifact through its parser. */
export interface QuirkRoundTripResult {
  /** The quirked wire text that was parsed. */
  readonly content: string;
  /** The warning codes a **bare** parse (no profile) emitted. */
  readonly warnings: readonly string[];
  /** The exact code(s) the quirk is meant to produce. */
  readonly intendedWarnings: readonly string[];
  /**
   * `true` iff the bare parse produced **exactly** the intended code(s), the intended-warning contract.
   */
  readonly intendedWarningHeld: boolean;
  /** The verdict under the tolerating profile, when a built-in public one exists. */
  readonly withProfile?: QuirkProfiledVerdict;
}

/**
 * Exact multiset (order-independent) equality of two code lists: the intended-warning comparison.
 *
 * @param a - The first code list.
 * @param b - The second code list.
 * @returns `true` iff the two lists contain the same codes with the same multiplicities.
 * @example
 * ```ts
 * import { sameCodeSet } from "@cosyte/synth";
 * sameCodeSet(["A", "B"], ["B", "A"]); // true
 * ```
 */
export function sameCodeSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const counts = new Map<string, number>();
  for (const c of a) counts.set(c, (counts.get(c) ?? 0) + 1);
  for (const c of b) {
    const n = counts.get(c);
    if (n === undefined) return false;
    if (n === 1) counts.delete(c);
    else counts.set(c, n - 1);
  }
  return counts.size === 0;
}

/**
 * Resolve a requested quirk name against a format's registry, or **fail closed**. A quirk the format's
 * profile system does not support is a fatal `SYNTH_UNSUPPORTED_QUIRK`, never a silent no-op and never
 * a fabricated quirk with a made-up warning.
 *
 * The refusal names neither the request nor the registry. `registry`, `format` and `name` are all
 * caller-supplied, and a diagnostic that quotes its input is a diagnostic that can be made to carry
 * anything the caller was holding, which for a fixture generator wired into someone else's pipeline
 * is not a hypothetical. Branch on `err.code`; the supported set is the registry you passed
 * (`HL7_QUIRKS`, `CCDA_QUIRKS`, `ASTM_QUIRKS`), which you can enumerate directly.
 *
 * @param registry - The format's quirk descriptors, keyed by name.
 * @param format - The format being generated.
 * @param name - The requested quirk name.
 * @returns The matching {@link QuirkDescriptor}.
 * @throws SynthError with code `SYNTH_UNSUPPORTED_QUIRK` when `name` is not a supported quirk.
 * @example
 * ```ts
 * import { resolveQuirk } from "@cosyte/synth";
 * import { HL7_QUIRKS } from "@cosyte/synth/hl7";
 * resolveQuirk(HL7_QUIRKS, "hl7v2", "unknown-zsegment").intendedWarnings; // ["HL7_UNKNOWN_SEGMENT"]
 * ```
 */
export function resolveQuirk(
  registry: Readonly<Record<string, QuirkDescriptor>>,
  format: SynthFormat,
  name: string,
): QuirkDescriptor {
  const descriptor = registry[name];
  // `format` is compared, never rendered. A descriptor found under the wrong format's registry is a
  // mislabeled fixture waiting to happen, so the mismatch fails closed on the same code.
  if (descriptor === undefined || descriptor.format !== format) {
    throw new SynthError(SYNTH_FATAL_CODES.SYNTH_UNSUPPORTED_QUIRK);
  }
  return descriptor;
}

/**
 * Evaluate whether a profiled parse tolerated a quirk as its disposition declares. Shared across the
 * formats so the "suppressed vs re-badged" logic lives in exactly one place.
 *
 * @param disposition - The quirk's declared profile disposition.
 * @param intendedWarnings - The bare-parse intended code(s).
 * @param warningsUnderProfile - The code(s) the parser emitted with the profile active.
 * @returns `true` iff the profile handled the quirk correctly for its disposition.
 * @example
 * ```ts
 * import { profileTolerated } from "@cosyte/synth";
 * profileTolerated("suppressed", ["HL7_UNKNOWN_SEGMENT"], []); // true: the profile suppressed it
 * ```
 */
export function profileTolerated(
  disposition: QuirkProfileDisposition,
  intendedWarnings: readonly string[],
  warningsUnderProfile: readonly string[],
): boolean {
  const stillHasIntended = intendedWarnings.some((c) => warningsUnderProfile.includes(c));
  switch (disposition) {
    case "suppressed":
      return !stillHasIntended;
    case "rebadged":
      return !stillHasIntended && warningsUnderProfile.some((c) => REBADGE_CODES.includes(c));
    case "bare":
      return false;
  }
}

/**
 * Assert a freshly-generated quirk artifact **actually** round-trips to its intended warning(s), or
 * **fail closed**. This is the generator's self-check on the intended-warning contract: a
 * fixture whose bare parse does not produce exactly the declared code(s) is a *mislabeled* fixture, a
 * golden file that lies about the parser verdict it anchors, and must never be emitted. It is a
 * stronger guard than "the transform changed some bytes": a transform can mutate the wrong element (a
 * template a given document type does not key its warning on) and still change bytes while producing no
 * warning. Every format's `generate*Quirk` calls this after transforming, so the contract is enforced at
 * generation time, not merely at round-trip time.
 *
 * It no longer takes the quirk name. That parameter existed for one reason, to be interpolated into
 * the refusal, and a parameter whose only job is to reach a message is the exact shape this package
 * is removing, so it is gone rather than merely unused. The refusal names neither code list either;
 * both are caller-supplied, and the caller reads the comparison back off the arguments it holds.
 *
 * @param intendedWarnings - The declared intended code(s).
 * @param bareWarnings - The code(s) a bare parse of the generated artifact actually produced.
 * @throws SynthError `SYNTH_INTENDED_WARNING_MISMATCH` when the bare parse did not produce exactly
 *   the intended code(s).
 * @example
 * ```ts
 * import { assertIntendedWarnings } from "@cosyte/synth";
 * assertIntendedWarnings(["HL7_UNKNOWN_SEGMENT"], ["HL7_UNKNOWN_SEGMENT"]); // ok
 * ```
 */
export function assertIntendedWarnings(
  intendedWarnings: readonly string[],
  bareWarnings: readonly string[],
): void {
  if (!sameCodeSet(bareWarnings, intendedWarnings)) {
    throw new SynthError(SYNTH_FATAL_CODES.SYNTH_INTENDED_WARNING_MISMATCH);
  }
}

/**
 * Validate the quirk names carried by a {@link SynthProfile} against a format's registry, failing closed
 * on the first unsupported one. Lets a consumer author a fixture recipe with `defineSynthProfile` and
 * have its quirks checked against the *parser's* real tolerance before any fixture is generated.
 *
 * @param profile - The synth profile whose `quirks` to validate.
 * @param registry - The format's quirk descriptors.
 * @param format - The format being generated.
 * @returns The validated quirk names: the profile's, in order, or every quirk in `registry` when the
 * profile leaves `quirks` out. An empty `quirks` list comes back empty.
 * @throws SynthError `SYNTH_UNSUPPORTED_QUIRK` for the first unsupported quirk.
 * @example
 * ```ts
 * import { validateProfileQuirks, defineSynthProfile } from "@cosyte/synth";
 * import { HL7_QUIRKS } from "@cosyte/synth/hl7";
 * const p = defineSynthProfile({ name: "site", quirks: ["unknown-zsegment"] });
 * validateProfileQuirks(p, HL7_QUIRKS, "hl7v2"); // ["unknown-zsegment"]
 * ```
 */
export function validateProfileQuirks(
  profile: SynthProfile,
  registry: Readonly<Record<string, QuirkDescriptor>>,
  format: SynthFormat,
): readonly string[] {
  if (profile.quirks === undefined) return Object.keys(registry);
  for (const name of profile.quirks) resolveQuirk(registry, format, name);
  return profile.quirks;
}
