# Proof Ledger (working name)

a portfolio that only claims what it can prove: every claim links to commits, tests and CI runs from public GitHub records, authorship is decided by commit account ids only, and weak claims are said to be weak (or proposed for withdrawal).

Built for the StudentChakra hackathon "Agents that act. Systems that answer." (Track 01 · Learning & proof · A portfolio that maintains itself).

Status: stage 1 built (Hack Days, 28-30 Nov 2026). The code is checked against recorded fictional GitHub answers; **it has not yet been run against live GitHub** (see `docs/ACCOUNTABILITY.md`, "Known limits").

## Try it

- **Page** (`web/index.html`, static, no key): type a GitHub user name or `owner/repo` and press Scan; paste CV bullets and press Audit. It reads public data without a key. The only write it can make is a draft pull request on the owner's own portfolio repository, and only after the owner pastes their own GitHub token, the page checks that the token belongs to the name shown, and the owner presses the button twice; the token is kept in memory for that tab only and sent only to api.github.com. Nothing changes until the owner merges. The bundle `web/app.js` is committed (built by `npm run build`), so GitHub Pages can serve the `web/` folder as it is; rebuild and commit it after changing `src/`.
- **CLI** (Node 22): `npm ci && npm run build`, then
  - `node dist/cli.js scan <user|owner/repo|url>`
  - `node dist/cli.js audit bullets.txt --target <user|owner/repo>`
  - `node dist/cli.js pr --owner <me> --dry-run` (or `--apply` with `GITHUB_TOKEN` set: opens a DRAFT pull request on `<me>/portfolio`; the owner merges, the system never does)
  - `node dist/cli.js explain <claim-id> --target <user|owner/repo>`
  - add `--fixtures f01_tested_ci_repo.json,f10_portfolio_clean.json --as asha-dev` to run offline against the recorded fictional answers in `tests/fixed/fixtures/`.
- Without a token GitHub allows 60 requests an hour (about 9 per repository), so a scan reads at most 6 repositories (the account's own before its forks, the most recently pushed first) and stops at the first rate-limit answer; the result is then labelled PARTIAL with the reset time.

## Not built (listed in the spec)

The MCP server for agents, an `undo` command and the optional LLM worker. See `docs/ACCOUNTABILITY.md`, "Known limits".

## Tests

`npm test` = type check, build, then `node --test`. `tests/run_fixed.test.ts` runs the 16 fixed cases (`tests/fixed/`, not edited) and writes `docs/TEST_RESULTS.md`; `tests/proofledger.test.ts` holds the other tests. A fixed case that FAILs is marked TODO by node:test (it does not stop the run) unless `PL_STRICT=1`.

## Docs

- `docs/SPEC.md` the spec (fixed before the build) · `docs/DECISION_MAP.md` D1-D5, rule vs matcher vs model, confidence · `docs/ACCOUNTABILITY.md` state, provenance, authority, hand-over, undo · `docs/TEST_RESULTS.md` · `docs/BUILD_TRAIL.md` decisions, dead ends, rules shaped by a test.
- `src/core/` is the shared core copied from the sibling project LendLedger (ledger, decision log, policy table, hand-off queue); `src/proofledger/` and `src/github/` are specific to this project.

## License

[MIT License](LICENSE).
