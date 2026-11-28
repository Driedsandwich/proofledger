# Decision map

Which decisions Proof Ledger takes, whether each is a **rule**, a **matcher** or an **LLM call**, why the line is drawn there, and where each confidence number comes from.

Short version: all five typed decisions (D1-D5) are taken without a model. The LLM worker (copied from the shared core, `src/core/llm.ts`) is switched off and nothing in `src/proofledger/` calls it; every fixed case was run that way (see `TEST_RESULTS.md`). If a worker is ever plugged in, the only allowed job is wording a claim (never inventing evidence, never choosing a strength or an authorship), and its own stated confidence is ignored.

Every decision is one line in `decisions.jsonl` (the CLI writes it to `.state/proofledger/`): `{id, type, kind, inputs{source_id, quotes, facts}, output, confidence, policy_row, actor}`. The id depends only on what was decided about which input, so a re-run gives the same ids. `proofledger explain <claim-id>` prints the claim with its rule, numbers, links and the decisions behind it.

## Where the line is drawn

| Question | Why it is not left to a model |
|---|---|
| Who wrote the code | It is a fact about account ids in commit metadata. A model can be persuaded by the README text it reads; an integer comparison cannot. Hostile repositories are the expected input. |
| How strong a claim is | The owner closed the thresholds before the build (proven / supported / weak). A table the owner can read and change beats a learned judgement. |
| Whether to write | Writing under a person's name is a policy choice. It is a JSON table (`src/proofledger/policy.json`), evaluated by the shared core, first matching row wins, and the row id is recorded. |
| Whether a CV sentence is backed | The checkable parts can be listed and each part has a yes or no in the records. The part that cannot be checked is named instead of guessed. |

## D1 - authorship

- **Kind:** rule (structured scoring over commit metadata). Code: `src/proofledger/authorship.ts`.
- **Input:** the commit list of one repository (first 100, plus the Link-header total and an `author=` query when the history is longer or the repo is a fork), the subject's account (id from `GET /users/<login>`), trailers, bot flags.
- **Output:** `author | co_author | not_author | unknown`, a share and what it is a share of, the rule id, counts, excluded commits, flags.
- **Subject:** the signed-in owner if there is one, else the owner of the target.
- **Credit by account id only.** A commit counts when GitHub links its author to the subject's numeric id. A name, a login string, an e-mail local part, a repository name and a README sentence never add credit. A matching name can only raise a flag (near-duplicate account, unverified trailer) that makes the gate ask the owner.
- **Rules:**

| Rule id | When |
|---|---|
| D1-majority-by-account-id | the subject's commits are at least half of the human commits (all commits when the history is sampled) |
| D1-minor-share-by-account-id | some commits, less than half: `co_author` |
| D1-trailer-with-account-id | no commits, but a Co-authored-by trailer whose noreply address embeds the subject's id: `co_author` |
| D1-fork-inherited-history | the repository is a fork and the subject's share of all commits is under half: `not_author` for the project; the subject's own commits become a separate contribution claim |
| D1-unverifiable-link | nothing links a commit to the subject's id, but a trailer or an unlinked commit carries the subject's name: `unknown`, ask the owner |
| D1-no-commits-by-account-id | no commit and no trailer: `not_author` |
| D1-no-commit-data | the commit list could not be read: `unknown` |

- **Bots** (account type Bot or a login ending in `[bot]`) are counted apart and shown separately; the share is over human commits and also given over all commits.
- **Renamed users:** credit follows the id, so commits under an old git name but the same id are counted, and commits by a different account that now holds the old handle are excluded and listed.
- **User-level D1** (scanning a user name): `unknown` whenever any repository was not analysed (coverage incomplete); otherwise `author` if at least one analysed repository is authored by the account. Per-repository results are always shown.
- **Confidence (data coverage, never self-reported):** starts at 1; x(read/total) when only part of a long history was read and no `author=` query could be used; x0.9 when the total comes from the Link header and the subject's commits from the `author=` query; x(1 - 0.5 x share of human commits linked to no account); x0.9 when credit rests on trailers only; capped at 0.3 for `unknown`; 0 when the commit list is missing.
- **Weak spots:** commits made with an e-mail that is not linked to the account are not credited (safe side, lowers confidence). A user scan lists only repositories the user owns, so contributions to other people's repositories show up only when that repository is the target. A very long history (over 100 commits) relies on the Link-header total and the `author=` query.

## D2 - claim extraction

- **Kind:** rule over repository signals. Code: `src/proofledger/repo.ts`, `claims.ts`.
- **Signals read:** languages by bytes, commits, tests (a `tests/` folder, other conventional test folders, root test files), CI workflow files and runs, releases, the README (as data only), contributors (forks).
- **Output:** one claim per repository the subject authored or co-authored: id `<topic>@<owner/repo>` (the topic is the main language by bytes, ignoring Shell/Dockerfile/Makefile-type files when something else exists), text from a template, the evidence links, what was looked up and not found, and context lines (language share, shown as context, never as proof). For a fork where only the owner's own commits count: `docs-contribution` or `code-contribution`.
- **No skill words.** The templates state counts and links ("12 of 12 human commits are by this account, with tests and a passing CI run"). They never say expert, advanced or proficient.
- **Not claimed:** a README phrase such as "keeps dependencies fresh" is not turned into a claim of work by the owner; release download counts are not turned into usage.
- **LLM:** off. If switched on it could only reword the template, not add evidence.

## D3 - claim strength

- **Kind:** rule. Code: `src/proofledger/claims.ts` (`strengthFor`). The rule id is stored with every claim.

| Rule id | Strength | When |
|---|---|---|
| S1-author-tests-green-ci | proven | D1 = author + tests present + the latest completed CI run is green |
| S2-author-one-signal | supported | D1 = author + at least one of: tests, a green latest CI run, a published release by the owner |
| S3-authored-commits-only | weak | D1 = author, none of the signals |
| S4-not-sole-author-capped-weak | weak | D1 = co_author: tests, CI and releases are not credited to the owner |
| S5-fork-contribution-weak | weak | a contribution to a fork: upstream tests and CI are never the owner's evidence |

- **"Latest CI"** is the newest completed workflow run by `created_at` (the API order is not trusted); green means conclusion `success` and a workflow file exists.
- **Confidence of a claim** = the D1 confidence x 0.8 when some lookup failed (partial).
- **Weak spots:** "tests present" means files exist in conventional places, not that they test anything. Tests colocated in sub-folders (a Go repository without `tests/`) are not found unless a root test file exists. A green run may belong to any workflow, not necessarily the default branch. The middle bucket (supported) is an assumption by the owner, so the gate asks before showing it (policy row G08).

## D4 - audit of existing text

- **Kind:** matcher (structured, not a model). Code: `src/proofledger/audit.ts`.
- **Input:** one bullet per line and the analysed repositories. **Output:** `backed | partially_backed | unbacked`, the matched evidence per part, and the parts that could not be checked with the reason. The text is never rewritten.
- **Parts:** an authorship verb (built, implemented, added ... needs D1 = author); languages (must be among the repository's languages); tests; CI; "runs the tests" and "on every push" (read from the workflow file, one extra request); releases; a figure with a unit (needs a benchmark or load-test path, or a commit message with the same figure); the remaining noun phrases (every word must occur in the owner's commit messages, the repository name or description, or file paths).
- **Verdict:** `unbacked` if the account is not the author of what is described, or no part has evidence, or nothing in the bullet is checkable; `backed` if every part has evidence; otherwise `partially_backed` with the unmatched parts named.
- **A README or CV sentence is never evidence.**
- **Confidence** = matched parts / checked parts.
- **Weak spots:** noun-phrase matching uses word stems and can both miss a true match (reported as not verifiable, the safe side) and accept a loose one (a word that appears in a repository name). English only. A bullet with a figure but no unit is not recognised as a figure.

## D5 - action gate

- **Kind:** rule table (`policy.json`), evaluated by the shared core (`evaluatePolicy`); first matching row wins; the row id is stored. Code: `src/proofledger/gate.ts`, flags built in `run.ts`.
- **Impact:** low = show a claim; medium = open a pull request on the owner's portfolio; high = remove or downgrade an existing claim, or anything written under another person's name.
- **Output:** `publish_to_draft | ask_owner | withdraw_claim | refuse` and the row.

| Row | Gate | When |
|---|---|---|
| G01 | refuse | a pull request was asked for an account that is not the signed-in owner, or nobody is signed in (before any request) |
| G02 | ask_owner | the owner edited the generated section by hand after the bot wrote it |
| G03 | withdraw_claim | an existing claim in the owner's portfolio is contradicted or weakened by the commit records |
| G04 | ask_owner | an earlier open pull request of ours credits something this run does not (stale or misattributed) |
| G05 | ask_owner | the commits are linked to a near-duplicate account and the owner gets no credit |
| G06 | ask_owner | an unverified Co-authored-by trailer names the owner |
| G07 | ask_owner | the only creditable item is a contribution to a fork |
| G08 | ask_owner | a claim is `supported` (the middle threshold is not validated) |
| G09 | ask_owner | a write on thin data (confidence under 0.5) |
| G10 | ask_owner | nothing evidence-backed was found |
| G11 | publish_to_draft | low or medium impact, confidence at least 0.5 |
| G12 | publish_to_draft | showing (not writing) on thin coverage |

- **Meaning of the gates:** `publish_to_draft` = show the claim, or open a DRAFT pull request that the owner must merge. `ask_owner` = stop and ask; nothing is published. `withdraw_claim` = propose the removal or downgrade in a pull request, never silent. `refuse` = no scan and no write. **The system never merges.**
- **Who is "signed in":** in the CLI the account of the token (`GET /user`); a `--as` flag cannot override it. Tests inject the owner.
- **Idempotency:** key = owner + hash of the claim set (ids, texts, strengths, rule ids, evidence links, partial flag; no clock and no rate-limit values). An open pull request that carries the key means no change; an open one of ours with another key is updated in place; the first write opens one draft pull request.
- **Weak spots:** G08 and G10 are conservative on purpose: a reasonable owner may find them too cautious. The thresholds in G09 and G11 (0.5) are a first guess.
