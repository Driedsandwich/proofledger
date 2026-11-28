# Accountability layer

Who the system acts for, what it may touch, what it remembers, how sure it is, who takes over, and how every action is taken back. Written for a reviewer who has 10 minutes.

## State: what is kept and where

| What | Where | Notes |
|---|---|---|
| Claims (id, text, strength, rule, evidence links, authorship share, confidence, last_checked_at, version) | the owner's portfolio repository: `claims.json` and the section between `<!-- proofledger:start -->` and `<!-- proofledger:end -->` in `README.md`, both only through a draft pull request | The files belong to the owner. Nothing else is stored about the owner. |
| What the bot last wrote | `.proofledger/last_written.json` in the same pull request: blob ids of README.md and claims.json, time, idempotency key | Used to notice a hand edit (a changed blob id). |
| Action ledger | `.state/proofledger/ledger.jsonl` (CLI, append-only) | One line per write: who, why (decision ids), before and after of the entity (`pr:<repo>#<n>`), version. An undo is a new compensating line; nothing is edited or deleted. Same code as LendLedger (`src/core/ledger.ts`). |
| Decision log | `.state/proofledger/decisions.jsonl` | One line per D1-D5 decision with inputs, output, confidence, policy row. |
| Last run | `.state/proofledger/last_run.json` | A summary kept for inspection. `proofledger explain` does not read it: it scans again, so the answer is always fresh. |
| The page | nothing persistent | The static page keeps no storage of its own. Since 2026-11-28 it can open a draft pull request for the signed-in owner (token pasted by the owner, kept in memory for the tab, checked against the name shown, two presses). That event is not written to `ledger.jsonl` (only the CLI keeps the ledger); the pull request itself on GitHub is the record. |

No secret is stored. The token is read from `GITHUB_TOKEN`, sent only as a header to the GitHub API and never printed or written to a file.

## Provenance: where every number comes from

- Every claim carries the exact links it rests on (commit, test file, workflow file, CI run, release) and the **rule id** that produced its strength. `proofledger explain <claim-id>` prints them.
- Every claim also carries what was **looked up and not found** ("no tests found: contents/tests -> 404"), so absence is a recorded answer, not silence.
- Authorship comes from commit metadata (account ids) only. README sentences, CV text and repository names are data and are never evidence; when a README contradicts the commits that is recorded and flagged.
- Everything is read from the public GitHub API; an answer the API did not give is shown as **not analysed / unknown**, and the whole result is labelled **PARTIAL** (page, pull request title and body, `claims.json`, README section).

## Authority: what the system may and may not do

| Action | Allowed | How it is enforced |
|---|---|---|
| Read public data | yes, no key needed | `GitHubClient.get`; one attempt per request; stops at the first rate-limit answer |
| Show claims on the page or in the terminal | yes | gate `publish_to_draft` (low impact) |
| Open a **draft** pull request on the signed-in owner's portfolio | only with the owner's token and `--apply` | `GitHubClient.send` throws without a token; the signed-in owner is the account of the token (`GET /user`) |
| Update its own open pull request in place | yes, same conditions; visible in the pull request | key comparison |
| Comment on its own earlier pull request to correct it | yes, same conditions; the old text is never edited | gate `ask_owner` with a stale-pull-request flag |
| Merge, push to the default branch, close or delete anything | **never** | no such code path; `git/refs` and `contents` writes always target a new branch; the test suite checks that no write merges or targets the default branch |
| Write for an account that is not the signed-in owner, or when nobody is signed in | **refused before any request** | policy row G01 |
| Overwrite a section the owner edited by hand | **never**; asks instead | policy row G02 |
| Remove or downgrade an existing claim | only as a proposal inside a pull request the owner merges | policy row G03 |
| Write into somebody else's repository | never | writes go to `<owner>/portfolio` only |
| Create a repository (a missing portfolio) | **never**; proposes it | policy row G06; the only writes in the code are on an existing `<owner>/portfolio`: a new branch, its three files, a draft pull request, an in-place update of its own open pull request, and a correction comment on its own earlier pull request (`src/proofledger/portfolio.ts`, `run.ts`) |

## Confidence policy

- Confidence is **built from data coverage**, never taken from a model: how much of the history was read, how many commits are linked to no account, whether credit rests on trailers only. The formula is in `docs/DECISION_MAP.md` (D1).
- Under 0.5 the system does not write (it asks). A partial lookup multiplies a claim's confidence by 0.8.
- Strength does not decide whether the system asks: proven, supported and weak claims all go to a draft pull request that the owner merges or closes. What makes it ask is the list below.
- An LLM, if ever plugged in, is capped below the writing line and can only reword.

## Hand-over to a person

The system stops and asks, in the terminal output and in the pull-request comment where one exists, when:

1. the owner edited the generated section by hand (asks: keep my wording / regenerate);
2. a name that is not the owner's, or no account's, sits where the owner's would: an earlier pull request credited another account's commits (asks: did your account name change?), a near-duplicate account holds the commits (asks: did you mean another repository?), or a trailer names the owner but links to no account (asks: is this contribution yours?);
3. a CV line has no evidence in the commit records, or its figure, outcome or role cannot be shown by them (asks: drop it or soften it; the CV text is never rewritten);
4. the owner has no portfolio repository (proposes creating one; the system never creates it) or it could not be read (asks to run again after the limit resets);
5. the data is too thin to write (confidence under 0.5);
6. nothing evidence-backed was found, for example an empty repository.

A claim is not asked about because of its strength or because it is a fork contribution: it goes to a draft pull request that the owner merges or closes.

Each question names the repository, the numbers and the two or three answers that are possible. Nothing is published while a question is open. A person can also read every decision (`decisions.jsonl`) and every evidence link.

## Undo and recovery

| Situation | What to do | What the system records |
|---|---|---|
| A pull request should not be merged | Close it. Nothing in the portfolio changed. | Nothing to take back. |
| It was merged by mistake | Revert the merge commit on GitHub. `claims.json` and the README section return to their earlier text; `.proofledger/last_written.json` goes with them. | The core ledger has `undo` (a compensating event that refuses, with a diff, if the entity changed after the action) but **this build has no `undo` command**: the compensating event is written only when the bot corrects its own earlier pull request. Recording a manual revert is future work. |
| An earlier pull request was wrong (renamed account) | The bot comments with the corrected share and asks; the pull request stays open and closable. | A `compensation` event for that pull request with the stale and corrected values. |
| The API stops answering or the limit is reached | The result is labelled PARTIAL with what was not read and the reset time; nothing is guessed; no retry loop. A write that could not start says so and writes nothing. | An action whose backend write is not confirmed stays pending in the core ledger (`recover()` asks the backend before writing again; this build does not call `recover()` by itself yet). |
| A write fails halfway (the branch exists, the pull request does not) | The output says which step stopped. Run again: an existing branch (HTTP 422) is reused, and the key prevents a second pull request. | The ledger event is written only after the pull request exists. |
| A run is repeated with the same claims | No second pull request, no second branch, no duplicate comment: while the pull request is open (its body carries the key) and after it was merged (the key is in `.proofledger/last_written.json` on the default branch). | Same idempotency key = owner + claim set hash. |

## Known limits (not hidden)

- Not built although the spec lists them: the MCP server (`scan`, `audit`, `explain` for agents), an `undo` command, the optional LLM worker. The rules and the gate work without them.
- A hand edit is noticed by the blob id of the whole README.md, so an edit outside the generated section also counts: the bot then asks every time. A person has to answer once ("keep my wording"); remembering the answer is not built.
- The "earlier pull request credits a different share" flag fires when a share moves by more than 0.005, so ordinary new commits can also make the bot ask "did your account name change?". The question is cautious, not wrong, but noisy.
- The near-duplicate account test (git name equal to the owner's name, login equal to a name the owner uses, or login within 2 edits) can match unrelated people with short logins; it only ever asks, it never decides.
- With a pull request already open, a run for a second repository is merged into that pull request's `claims.json` (one open pull request, earlier claims kept); the idempotency key still covers the claim set of the run, not the union.
- Two of the 16 fixed cases differ from the code on purpose and stay FAIL in `docs/TEST_RESULTS.md` (the fixed files are untouched): D06 and D12 expect a question for a `supported` claim and for a weak fork contribution; the general gate sends both to a draft pull request. The reasons are in `docs/BUILD_TRAIL.md`.
- All 16 fixed cases and the extra tests run against recorded fictional answers. **Live GitHub was not called in this build**; the first real run may show differences in answers (for example a larger `actions/runs` list or private repositories that return 404).
- The tool reads public data only. Private repositories, organisation-only repositories and contributions to other people's repositories are invisible unless they are the target.
- Heuristics (test folders, noun-phrase matching) can miss a true match; they are written to fail on the side of "not verifiable".
