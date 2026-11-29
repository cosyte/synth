import { describe, expect, it } from "vitest";
import type { Hl7Message } from "@cosyte/hl7";

import {
  generateAdt,
  generateHl7,
  roundTrip,
  hl7Corpus,
  componentsField,
  type AdtTrigger,
  type Hl7MessageKind,
} from "../../src/hl7/index.js";
import { appendSegment } from "../../src/hl7/common.js";
import { isSyntheticSsn, isItinFormatted, isSyntheticPhone } from "../../src/index.js";

const TRIGGERS: readonly AdtTrigger[] = ["A01", "A04", "A08"];

const ALL_KINDS: readonly Hl7MessageKind[] = [
  "ADT^A01",
  "ADT^A04",
  "ADT^A08",
  "ORU^R01",
  "ORM^O01",
  "SIU^S12",
  "VXU^V04",
];

describe("HL7 v2 ADT generation: the round-trip harness proof", () => {
  it("every trigger round-trips through @cosyte/hl7 with zero warnings", () => {
    for (const trigger of TRIGGERS) {
      for (let seed = 0; seed < 200; seed += 1) {
        const result = roundTrip(generateAdt({ seed, trigger }));
        expect(result.warnings, `${trigger} seed=${String(seed)}`).toEqual([]);
        expect(result.byteStable).toBe(true);
        expect(result.specClean).toBe(true);
      }
    }
  });

  it("the generated message actually carries the intended structure", () => {
    const result = roundTrip(generateAdt({ seed: 7, trigger: "A01" }));
    expect(result.content).toContain("MSH|^~\\&|COSYTE-SYNTH|");
    expect(result.content).toContain("\rEVN|A01|");
    expect(result.content).toContain("\rPID|1||");
    expect(result.content).toContain("\rPV1|1|");
    expect(result.content).toContain("ADT^A01");
  });

  it("PHI-bearing fields are drawn from synthetic sources (structured sweep)", async () => {
    const { parseHL7 } = await import("@cosyte/hl7");
    for (let seed = 0; seed < 200; seed += 1) {
      const msg = parseHL7(generateAdt({ seed }).toString());
      const ssnField = msg.get("PID.19");
      const phoneField = msg.get("PID.13");
      const aa = msg.get("PID.3.4");
      expect(ssnField).toBeDefined();
      expect(isSyntheticSsn(ssnField ?? "")).toBe(true);
      // The other authority in the same number space: never a validly formatted IRS ITIN either.
      expect(isItinFormatted(ssnField ?? ""), `PID-19 ${ssnField ?? ""}`).toBe(false);
      expect(phoneField).toBeDefined();
      expect(isSyntheticPhone(phoneField ?? "")).toBe(true);
      expect(aa).toBe("COSYTE-SYNTH");
    }
  });

  it("is deterministic: same seed yields byte-identical output", () => {
    const a = generateAdt({ seed: 999, trigger: "A08" }).toString();
    const b = generateAdt({ seed: 999, trigger: "A08" }).toString();
    expect(a).toBe(b);
  });

  it("hl7Corpus builds a reproducible, spec-clean corpus across every family", () => {
    const c1 = hl7Corpus({ seed: 42, count: 14 });
    const c2 = hl7Corpus({ seed: 42, count: 14 });
    expect(c1.artifacts.map((a) => a.content)).toEqual(c2.artifacts.map((a) => a.content));
    expect(c1.artifacts).toHaveLength(14);
    for (const artifact of c1.artifacts) {
      expect(artifact.warnings).toEqual([]);
      expect(artifact.format).toBe("hl7v2");
    }
    // The default mix is one of every message family, cycled, 14 messages = 2 of each.
    expect(c1.manifest.counts).toEqual({
      "ADT^A01": 2,
      "ADT^A04": 2,
      "ADT^A08": 2,
      "ORU^R01": 2,
      "ORM^O01": 2,
      "SIU^S12": 2,
      "VXU^V04": 2,
    });
    expect(hl7Corpus({ seed: 1 }).artifacts).toHaveLength(1);
  });

  it("the ADT-only triggers knob still restricts the corpus (kept for backward compatibility)", () => {
    const c = hl7Corpus({ seed: 42, count: 9, triggers: ["A01", "A04", "A08"] });
    expect(c.manifest.counts).toEqual({ "ADT^A01": 3, "ADT^A04": 3, "ADT^A08": 3 });
  });

  it("an explicit mix cycles exactly the requested kinds", () => {
    const c = hl7Corpus({ seed: 7, count: 4, mix: ["ORU^R01", "VXU^V04"] });
    expect(c.manifest.counts).toEqual({ "ORU^R01": 2, "VXU^V04": 2 });
  });

  it("componentsField lays out HL7 components without escaping", () => {
    const field = componentsField(["Family", "Given"]);
    expect(field.repetitions[0]?.components).toHaveLength(2);
  });

  it("defaults seed to 0 and trigger to A01 when options are omitted", () => {
    const a = generateAdt().toString();
    const b = generateAdt({ seed: 0, trigger: "A01" }).toString();
    expect(a).toBe(b);
    expect(a).toContain("ADT^A01");
  });

  it("every message family round-trips with zero warnings across many seeds", () => {
    for (const kind of ALL_KINDS) {
      for (let seed = 0; seed < 120; seed += 1) {
        const result = roundTrip(generateHl7(kind, seed));
        expect(result.warnings, `${kind} seed=${String(seed)}`).toEqual([]);
        expect(result.byteStable, `${kind} seed=${String(seed)}`).toBe(true);
        expect(result.specClean).toBe(true);
      }
    }
  });

  it("each family carries the segments its trigger structure requires", () => {
    const oru = generateHl7("ORU^R01", 3).toString();
    expect(oru).toContain("ORU^R01");
    expect(oru).toContain("\rOBR|");
    expect(oru).toContain("\rOBX|");

    const orm = generateHl7("ORM^O01", 3).toString();
    expect(orm).toContain("ORM^O01");
    expect(orm).toContain("\rORC|NW|");

    const siu = generateHl7("SIU^S12", 3).toString();
    expect(siu).toContain("SIU^S12");
    expect(siu).toContain("\rSCH|");

    const vxu = generateHl7("VXU^V04", 3).toString();
    expect(vxu).toContain("VXU^V04");
    expect(vxu).toContain("\rRXA|");
    expect(vxu).toContain("\rPID|1||");
  });

  it("every family is deterministic: same seed yields byte-identical output", () => {
    for (const kind of ALL_KINDS) {
      expect(generateHl7(kind, 555).toString()).toBe(generateHl7(kind, 555).toString());
    }
  });

  it("each family defaults its seed to 0 when options are omitted", async () => {
    const { generateOru, generateOrm, generateSiu, generateVxu } =
      await import("../../src/hl7/index.js");
    expect(generateOru().toString()).toBe(generateHl7("ORU^R01", 0).toString());
    expect(generateOrm().toString()).toBe(generateHl7("ORM^O01", 0).toString());
    expect(generateSiu().toString()).toBe(generateHl7("SIU^S12", 0).toString());
    expect(generateVxu().toString()).toBe(generateHl7("VXU^V04", 0).toString());
  });

  it("roundTrip surfaces the parser's warning codes on a non-spec-clean message", async () => {
    // An ADT with no PV1 (visit group) is a deliberately-incomplete message: the parser reports the
    // missing group. This exercises the harness's warning-mapping path: the first head of the
    // two-headed hazard (a false spec-clean claim would be caught here).
    const { buildMessage } = await import("@cosyte/hl7");
    const incomplete = buildMessage({
      type: "ADT^A01",
      controlId: "CID0000000001",
      timestamp: "20250101000000",
    }).withSegment("PID", ["1"]);
    const result = roundTrip(incomplete);
    expect(result.warnings.length).toBeGreaterThan(0);
    expect(result.specClean).toBe(false);
  });
});

describe("appendSegment on either @cosyte/hl7 release line", () => {
  it("keeps the new message a 0.2 withSegment returns and leaves the original as it was", async () => {
    const { buildMessage } = await import("@cosyte/hl7");
    const before = buildMessage({
      type: "ADT^A01",
      controlId: "CID1",
      timestamp: "20250101000000",
    });
    const after = appendSegment(before, "NTE", ["1"]);
    expect(after).not.toBe(before);
    expect(after.toString()).toBe(`${before.toString()}NTE|1\r`);
  });

  it("appends in place on a 0.1 message, which has no withSegment", () => {
    const calls: unknown[][] = [];
    const v01 = {
      addSegment(...args: unknown[]): unknown {
        calls.push(args);
        return this;
      },
    } as unknown as Hl7Message;
    expect(appendSegment(v01, "NTE", ["1"])).toBe(v01);
    expect(calls).toEqual([["NTE", ["1"]]]);
  });
});
