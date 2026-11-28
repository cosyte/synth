---
"@cosyte/synth": patch
---

The seven subpaths (`@cosyte/synth/hl7`, `/fhir`, `/ccda`, `/x12`, `/ncpdp`, `/astm`, and `/deid`) now have types for a TypeScript project whose `moduleResolution` is `node10` (the classic `node` setting), through a `typesVersions` map in `package.json`; before, such a project found no types for them.

The tarball now also carries `TRADEMARKS.md`, the notice the README points to.
