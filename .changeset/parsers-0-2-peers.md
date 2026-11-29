---
"@cosyte/synth": patch
---

The optional peers `@cosyte/x12`, `@cosyte/ncpdp`, and `@cosyte/astm` now accept their 0.2 release line as well as 0.1 (`^0.1.10 || ^0.2.0` for x12, `^0.1.6 || ^0.2.0` for the other two), so either line installs beside this package.

From 0.2, `@cosyte/ncpdp` and `@cosyte/astm` write a parsed message back as it was read unless asked for the canonical form. `scriptRoundTrip`, `telecomRoundTrip`, `astmRoundTrip`, and `astmFramedRoundTrip` now ask for the canonical form, so `byteStable` still says whether the input is exactly what the serializer writes, on either line. Without that, on 0.2 every input that parsed would have been reported byte-stable.

The bytes a seed produces are unchanged.
