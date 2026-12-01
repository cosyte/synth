---
"@cosyte/synth": patch
---

`@cosyte/synth/astm` now works with `@cosyte/astm` 0.3: the peer range widens to `^0.1.6 || ^0.2.0 || ^0.3.0`, and `profileTolerated` and `astmQuirkRoundTrip` now recognise the re-badge code `ASTM_PROFILE_QUIRK_APPLIED` that 0.3 emits, where before they reported a quirk the `referenceCorpus` profile re-badges on 0.3 as not tolerated.

The earlier spellings `PROFILE_QUIRK_APPLIED` and `CCDA_PROFILE_QUIRK_APPLIED` are still recognised, so `@cosyte/astm` 0.1 and 0.2 work as before, and the exported `PROFILE_QUIRK_APPLIED` constant keeps its value. On 0.3, `withProfile.warnings` of an ASTM quirk round trip holds `ASTM_PROFILE_QUIRK_APPLIED`, the code the parser now emits; nothing else in the output changes.
