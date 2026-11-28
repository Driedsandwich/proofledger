# Build trail

Decisions, dead ends and reversals, written when they happen (newest last).

## 2026-11-28
- Chose the problem from the hackathon tracks and wrote the spec before code (docs/SPEC.md).
- Fixed the test inputs before writing code, produced by a separate worker from the spec only; spec gaps found by that worker were closed by the project owner before implementation.
- Decided to run with rules and structured scoring alone; an LLM worker is optional and off by default, so judges can run it on their own input without keys.
- Copied src/core/ from the sibling project LendLedger (read-only copy, source commit c87129f7ff42 of ~/dev/lendledger). Core is used as is except src/core/util.ts: node:crypto replaced by a pure TypeScript SHA-256 (checked equal to node:crypto on 6 inputs) so the same core bundles for the browser page. backend.ts still carries A's LENDLEDGER_GH_* variable names in GitHubBackend.fromEnv; D does not call fromEnv.
- Dependencies are only typescript, esbuild, @types/node (package-lock copied from LendLedger and installed with npm ci; esbuild's own install script is the only one in the tree).
- Decided: authorship (D1) is decided by numeric account id only. A name, a login string, an e-mail local part or a README sentence never adds credit; a matching name can only raise a flag that makes the gate ask the owner. Commits are read from the first page (100) plus a Link-header total and an `author=` query when the history is longer or the repo is a fork.
- Decided: an unauthenticated scan reads at most 6 repositories (60 requests an hour, about 9 per repository) and stops at the first rate-limit answer. Dead end: a first version computed a request budget from the `x-ratelimit-remaining` header and skipped repositories in advance; fixture f07 has a header that drops 57 -> 13 -> 57, so the budget was unreliable and it hid a repository that could have been read. Replaced by the fixed cap of 6 plus "stop at the first 403".
- Decided: user-level D1 = unknown whenever any repository was not analysed (coverage incomplete); otherwise author if at least one analysed repo is authored by the account, per-repository results always shown.
