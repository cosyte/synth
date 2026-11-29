# @cosyte/synth

A deterministic, seedable generator of synthetic healthcare fixtures (HL7 v2, FHIR R4 / US Core,
C-CDA, X12, NCPDP, and ASTM) for Node.js. Tooling, not a parser: each format is built through its
sibling `@cosyte/*` parser's builder (optional peers: x12, ncpdp, astm and deid take 0.1 or 0.2,
the rest `^0.1`; installed from npm for the tests), so a seed gives the same bytes on the same
parser versions. Public, MIT, on npm, no runtime deps.

@AGENTS.md

## Gate

The gate is written once, in AGENTS.md under `## The gate`, in the order CI runs it. pnpm 10
(`packageManager`) must be first on PATH: tests call `pnpm build`, and pnpm 12 refuses this repo.

## Hazard

Everything here is synthetic, so the risk is a value realistic enough to pass for real, or one a
real person holds. Identifiers come only from reserved ranges or the shipped name pool: NPIs failing
Luhn, DEAs failing their checksum, SSNs outside SSA and ITIN ranges (#52), `555-01xx` phones,
`example.*` domains, TEST-NET addresses. A Luhn-valid NPI or a valid DEA is a `pnpm phi-scan` hit.

## Rules (each cites the cosyte/synth PR that paid for it)

- A fatal is `SynthError(code)` with its text in `SYNTH_FATAL_MESSAGES`, never built from a value;
  resolve caller selectors with `resolveKind` / `resolveMix` first: one reached `err.message` (#29).
- A package change adds `.changeset/<slug>.md`. The release writes `CHANGELOG.md` and `VERSION` in
  `src/index.ts`: never edit either or add `[Unreleased]` (0.0.1 to 0.0.7 shipped one, #45, #39).
- `pnpm attw` is script-utils' `cosyte-attw`, its profile set by `scripts/attw.exclude`. Never use
  bare `attw`, which exits 0 on a pack with no types (#36).
- Never narrow `include` in `vitest.config.ts` or edit the `test` / `test:coverage` scripts: #25
  showed that drops the synthetic-safety suites with CI green. Stage a new test file before
  `pnpm check:test-selection`: it reads only tracked files.
- Clear a flagged synthetic name or address with one exact `scripts/phi-allow-list.txt` entry
  (`NAME`, `EMAIL`; `EMAILDOMAIN` only for a reserved domain, #49). `--allow-fixture` exits 2 (#61).
- A sibling bump can move bytes with this package unchanged (#67): run `determinism:digest`. A moved
  baseline needs a patch changeset with a section per change (`Output change:`, `Corpus narrowed:`,
  `Window change:`, `Digest algorithm change:`, `Artifact count change:`; a re-digest lands alone).
- No item ids, phase names or internal paths in what a consumer reads: `README.md`, `docs-content/`,
  the npm `description`, `src/` doc comments and strings. Its gate sees ids, not prose (#18).
- Say a thing works or is covered only after running it or reading the workflow's steps, and
  re-measure claims ported from sibling repos: #25, #55 and #67 each corrected a reasoned claim.
