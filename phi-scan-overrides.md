# phi-scan bypass log

This file logs every `--allow-fixture <path>` bypass invocation of
`scripts/phi-scan.ts`, which runs the shared PHI scan engine from
`@cosyte/script-utils`. The scan rejects a `--allow-fixture <path>` flag outright
UNLESS this file contains a `### <path>` subsection naming the same path. The
committed log is intentionally annoying: it discourages bypass and creates an
audit trail.

> **A LOGGED BYPASS IS RECORDED AND THEN REFUSED. IT IS NOT A ROUTE TO A CLEAN
> REPORT, IN ANY MODE.** A `--allow-fixture` path is withdrawn from the sweep, so
> the scan does not open it, and it then refuses (exit 2) and names it, because a
> scan that did not open a file has no clean verdict to give about it. What the
> flag buys is a recorded, reviewable statement that a file was withheld, never a
> green gate over one.
>
> **So `scripts/phi-allow-list.txt` is the mechanism, not the preference.** A
> token-level declaration clears the value the scan objects to while leaving the
> file in the sweep. Reach for it whenever a genuinely synthetic value reds the
> gate; there is no whole-file substitute for it. An allow-list entry is global: it
> clears its value on every route, the pre-commit one included.
>
> **What the scan reads.** All-mode walks `src/`, `test/` and `scripts/` and adds
> every other file git tracks, from the bytes git carries. `--staged` reads the
> staged files under those three roots, so a repository-root file is caught by CI
> rather than by the pre-commit hook. Markdown is read by neither, since
> documentation quotes violator values, which is what this log does. A symbolic
> link, a gitlink, an unmerged path, a root that yielded no file, and a file the
> scan listed and could not read each refuse the run.
>
> `pnpm phi-scan` is a **floor, not the whole gate**. The proof that nothing this
> package emits can be real or plausibly real PHI is the property layer
> (`synthetic-safety.property.test.ts` and `test/phi/`). Read a clean scan as "no
> real-looking PHI is committed", never as "the generator is synthetic-safe".

## Format

Each entry is a markdown subsection:

```
### <path>

- **Date:** <YYYY-MM-DD>
- **Reason:** <one-line justification>
- **Approved by:** <committer name>
- **Expires:** <YYYY-MM-DD or "permanent">
```

## Entries

(none yet)
