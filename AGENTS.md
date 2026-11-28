# AGENTS.md

`@cosyte/synth` generates deterministic, seedable synthetic healthcare fixtures (HL7 v2, FHIR R4 and
US Core, C-CDA, X12, NCPDP, and ASTM) for Node.js and TypeScript, published to npm under MIT. It is
tooling, not a parser: each format is built through its sibling `@cosyte/*` parser's builder, so a
seed gives the same bytes on the same parser versions. It has zero runtime dependencies.

## Build and test

Use Node.js 22.22.2 or later (the floor `@cosyte/process` sets for the dev tools; the package itself
runs on Node 22.12 or later) and the pnpm version that `packageManager` in `package.json` pins: run
`corepack enable pnpm --install-directory <dir>` and put `<dir>` first on `PATH`.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm test
```

## The gate

Run these from the repository root before you push, in this order. It is what CI runs: the shared
`verify` job first, then this repository's jobs in `ci.yml` (`examples`, `documents`, the
determinism digests, and the oracle), then the dash, internal-reference, test-selection, and
install workflows.

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm format:check
pnpm phi-scan
pnpm test
pnpm test:coverage
pnpm build
pnpm attw
pnpm smoke
pnpm examples
pnpm check:readme
pnpm check:claude-card
pnpm check:catalog
pnpm check:process
pnpm check:docs-reference
pnpm check:docs-content
pnpm run determinism:digest
pnpm run check:determinism-window
pnpm run acquire:oracle && pnpm run conformance   # needs java and the network
pnpm check:no-emdash
pnpm check:no-internal-refs
pnpm check:test-selection                    # reads tracked files only: stage a new test first
pnpm check:install                           # needs the network
```

CI runs these beside `verify`, in jobs of their own:

```sh
pnpm quality:check --base origin/main        # after test:coverage
pnpm mutate changed --base origin/main && pnpm quality:mutation --base origin/main
pnpm test:perf
```

Only CI runs the rest: the suite under Bun, on Windows, and with the lowest and latest
`@cosyte/deid` (`peers.yml`), the digest comparison across Node 22, 24, and 26
(`determinism:verify` reads the three engines' reports), the shared prepublish checks, actionlint,
CodeQL, and the pending-changeset notes check (`changeset-notes.yml`). On a pull request it also
reads the title, body, and commit messages for dashes: check yours first with
`pnpm check:no-emdash --stdin pr < body.md`. `docs-content/testing-and-quality.md` and
`docs-content/performance.md` say what each check catches and how the scheduled runs work.

## Rules

- Synthetic data only, and that is this package's whole purpose: every identifier comes from a
  reserved range or the shipped name pool, and nothing it emits may be valid for a real person (no
  Luhn-valid NPI, no checksum-valid DEA). Real patient data never enters this repository: not in a
  fixture, a test, an example, an issue, or a log. `pnpm phi-scan` runs on every commit.
- A change to the bytes a seed produces is a breaking change. Run `pnpm run determinism:digest`
  after any change to `src/` or to a sibling parser's version.
- A change to anything in the npm tarball (`src/`, `README.md`, or a `package.json` field npm shows)
  carries a patch changeset (`pnpm changeset`). A change to an export regenerates the API reference
  in `docs-content/api/` with `pnpm docs:reference`, and the export-surface records under
  `release/` with `pnpm build && pnpm api-surface --all --write`; review both diffs. Every export
  needs a TSDoc summary.
- Every property test runs through `test/_helpers/property.ts`, never `fc.assert` directly.
- No em or en dashes anywhere, commit messages included.
- Explanation of how something works belongs in `docs-content/`, not in this file or in `CLAUDE.md`.

`CLAUDE.md` holds the rules that bind changes here and the failure behind each.

## Contributing

Contributions follow the organization's
[contributing guide](https://github.com/cosyte/.github/blob/main/CONTRIBUTING.md).
