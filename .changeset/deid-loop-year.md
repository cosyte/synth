---
"@cosyte/synth": patch
---

The README and the doc comments of `@cosyte/synth/deid` now say that a pairing loop's de-identified output depends on the installed `@cosyte/deid` version and on the calendar year of the run, as well as on the seed; they used to say the seed alone fixed the result.

From 0.2.5, `@cosyte/deid` removes a birth year that shows an age over 89, counted from the current year, so `deidentified` can differ between two years for the same seed. The generated artifact (`original`) still depends only on the seed, on the same versions of `@cosyte/synth` and the parser that builds it. No code changes. To compare `deidentified` with a stored copy, pin the exact `@cosyte/deid` version and hold the clock at a fixed date while the loop runs.
