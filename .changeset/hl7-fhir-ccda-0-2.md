---
"@cosyte/synth": patch
---

The optional peers `@cosyte/hl7`, `@cosyte/fhir`, and `@cosyte/ccda` now accept their 0.2 release line as well as 0.1 (`^0.1.8 || ^0.2.0` for hl7 and fhir, `^0.1.6 || ^0.2.0` for ccda), so either line installs beside this package.

On the 0.2 line, every `@cosyte/hl7` code starts with `HL7_` and every `@cosyte/ccda` code with `CCDA_`. `HL7_QUIRKS` and `CCDA_QUIRKS` now list each quirk's intended warning under that name (`HL7_UNKNOWN_SEGMENT`, `CCDA_DEPRECATED_LOINC`). A quirk artifact's `intendedWarnings`, the `warnings` of a quirk corpus, and a quirk round trip report the code as the installed parser spells it, so on 0.1 they are what they were. `profileTolerated` accepts `CCDA_PROFILE_QUIRK_APPLIED`, the 0.2 spelling of the C-CDA re-badge code, as well as `PROFILE_QUIRK_APPLIED`.

The HL7 v2 generators build each message with `withSegment` on hl7 0.2 and `addSegment` on 0.1, and the FHIR round trip reads a resource back in the shape each fhir line returns. The bytes a seed produces are unchanged on either line.

What a caller must change: code that compares a parser's warning with `HL7_QUIRKS[...].intendedWarnings` or `CCDA_QUIRKS[...].intendedWarnings` while running `@cosyte/hl7` or `@cosyte/ccda` 0.1 should compare with the `intendedWarnings` of a generated artifact instead, which matches the installed line.
