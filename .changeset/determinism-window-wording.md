---
"@cosyte/synth": patch
---

The README's HL7 v2 sample no longer says a seed gives the same message "on any machine, any run": it says the same seed gives the same bytes on the same versions of `@cosyte/synth` and the parser, which is the promise the README's determinism section makes.

A parser release can change the bytes a seed produces with `@cosyte/synth` unchanged, so the earlier wording promised more than we hold.
