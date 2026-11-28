# Build trail

Decisions, dead ends and reversals, written when they happen (newest last).

## 2026-11-28
- Chose the problem from the hackathon tracks and wrote the spec before code (docs/SPEC.md).
- Fixed the test inputs before writing code, produced by a separate worker from the spec only; spec gaps found by that worker were closed by the project owner before implementation.
- Decided to run with rules and structured scoring alone; an LLM worker is optional and off by default, so judges can run it on their own input without keys.
- Copied src/core/ from the sibling project LendLedger (read-only copy, source commit c87129f7ff42 of ~/dev/lendledger). Core is used as is except src/core/util.ts: node:crypto replaced by a pure TypeScript SHA-256 (checked equal to node:crypto on 6 inputs) so the same core bundles for the browser page. backend.ts still carries A's LENDLEDGER_GH_* variable names in GitHubBackend.fromEnv; D does not call fromEnv.
- Dependencies are only typescript, esbuild, @types/node (package-lock copied from LendLedger and installed with npm ci; esbuild's own install script is the only one in the tree).
