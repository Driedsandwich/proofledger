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
| D1-empty-repository | the repository has no commits at all (HTTP 409 or an empty list): `unknown`; nobody is blamed or credited, the scan is not partial, and the owner is told the repository is empty |
| D1-no-commits-by-account-id | commits exist but none is by the account and there is no trailer: `not_author` |
| D1-no-commit-data | the commit list could not be read: `unknown` |

- **Bots** (account type Bot or a login ending in `[bot]`) are counted apart and shown separately; the share is over human commits and also given over all commits.
- **Renamed users:** credit follows the id, so commits under an old git name but the same id are counted, and commits by a different account that now holds the old handle are excluded and listed.
- **User-level D1** (scanning a user name): `unknown` whenever any repository was not analysed (coverage incomplete); otherwise `author` if at least one analysed repository is authored by the account. Per-repository results are always shown.
- **Confidence (data coverage, never self-reported):** starts at 1; x(read/total) when only part of a long history was read and no `author=` query could be used; x0.9 when the total comes from the Link header and the subject's commits from the `author=` query; x(1 - 0.5 x share of human commits linked to no account); x0.9 when credit rests on trailers only; capped at 0.3 for `unknown` (not for an empty repository: its commit list was read completely and is empty); 0 when the commit list is missing.
- **Weak spots:** commits made with an e-mail that is not linked to the account are not credited (safe side, lowers confidence). A user scan lists only repositories the user owns, so contributions to other people's repositories show up only when that repository is the target. A very long history (over 100 commits) relies on the Link-header total and the `author=` query.

## D2 - claim extraction

- **Kind:** rule over repository signals. Code: `src/proofledger/repo.ts`, `claims.ts`.
- **Signals read:** languages by bytes, commits, tests (a `tests/` folder, other conventional test folders, root test files), CI workflow files and runs, releases, the README (as data only), contributors (forks).
- **Output:** one claim per repository the subject authored or co-authored: id `<topic>@<owner/repo>` (the topic is the main language by bytes, ignoring Shell/Dockerfile/Makefile-type files when something else exists), text from a template, the evidence links, what was looked up and not found, and context lines (language share, shown as context, never as proof). For a fork where only the owner's own commits count: `docs-contribution` or `code-contribution`.
- **No code language, only prose files:** when GitHub reports no code language bytes at all and the root (or up to three directories, one level) holds Markdown or text files, the topic is `documentation`; the claim says "Wrote documentation" and cites the commits and the file paths, never code or engineering. With neither a language nor prose files the topic stays `general`. The label is a choice of this build (SPEC.md lists docs as a signal and gives no label).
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

- **"Latest CI"** is the newest completed run by `created_at` (the API order is not trusted) among the runs that belong to a workflow file that exists in the repository (the run's `path`); green means conclusion `success`. Runs of GitHub Pages builds (`dynamic/...`) and of deleted workflow files are listed in the claim with their number and a name ("actions/runs lists 22 run(s) of workflows that have no workflow file in the repository ... not counted as CI") and are never evidence. A run without a `path` (an old recording) is taken to belong to the workflow that exists.
- **Confidence of a claim** = the D1 confidence x 0.8 when some lookup failed (partial).
- **Weak spots:** "tests present" means files exist in conventional places, not that they test anything. Tests colocated in sub-folders (a Go repository without `tests/`) are not found unless a root test file exists. A green run may belong to any workflow, not necessarily the default branch. The middle bucket (`supported`) is the owner's threshold; it does not change what the gate does: a supported claim goes to a draft pull request like any other claim the evidence backs.

## D4 - audit of existing text

- **Kind:** matcher (structured, not a model). Code: `src/proofledger/audit.ts`.
- **Input:** one bullet per line and the analysed repositories. **Output:** `backed | partially_backed | unbacked`, the matched evidence per part, and the parts that could not be checked with the reason. The text is never rewritten.
- **Parts:** an authorship verb (built, implemented, added ... needs D1 = author); languages (must be among the repository's languages); tests; CI; "runs the tests" and trigger phrases such as "on every push" or "on every pull request" (read from the first workflow file, one extra request; "every" needs that event in the `on:` section with nothing narrowing it, and every job having an `if:` leaves it unverified); releases; a figure (a number with a unit, a multiplier such as "10x", "80%", number words such as "five engineers"; needs a benchmark or load-test path in the repository, matched by whole words, so `loader.py` or `profile.py` is not one; a count of people or adoption, such as "400 users", is never backed by it; a commit message that repeats the figure is the owner's own text and does not count, the report says so); the remaining noun phrases (every word must occur in the owner's commit messages, the repository name or description, or file paths).
- **Main verb:** the first word is the claim. An authorship verb (built, wrote, rewrote, ported, set up ...) is backed by D1 = author. An outcome verb (reduced, improved, increased ...) or a role verb (led, managed, mentored ...) is not something commit records show, with two exceptions that are read as an act of the author like "built": an outcome verb with no figure whose object the owner's own commits mention ("improved error handling" after a commit "Improve error handling"), and a role verb with no people in the bullet ("led development of the parser"). Otherwise the bullet is `unbacked` however many of the nouns it names exist in the repository: an outcome with a figure needs a measurement of that figure (a benchmark path; the number itself is still not checked), an outcome whose object no commit mentions ("improved retention") and a role among people ("led a team of five") have nothing to rest on. Words with no content of their own (up, library, package, module, framework) are not looked up.
- **Verdict:** `unbacked` if the account is not the author of what is described, or its main verb is an outcome or a role without evidence, or no part has evidence, or nothing in the bullet is checkable; `backed` if every part has evidence; otherwise `partially_backed` with the unmatched parts named.
- **A README or CV sentence is never evidence.**
- **Confidence** = matched parts / checked parts.
- **Weak spots:** noun-phrase matching uses word stems and can both miss a true match (reported as not verifiable, the safe side) and accept a loose one (a word that appears in a repository name). English only. A descriptive word that only the README mentions ("offline") stays unverified because a README sentence is data. A workflow file that cannot be read leaves "runs the tests" and "on every push" unverified. A bare number with no unit, multiplier or percent sign is not recognised as a figure.

## D5 - action gate

- **Kind:** rule table (`policy.json`), evaluated by the shared core (`evaluatePolicy`); first matching row wins; the row id is stored. Code: `src/proofledger/gate.ts`, flags built in `run.ts`.
- **Impact:** low = show a claim; medium = open a pull request on the owner's portfolio; high = remove or downgrade an existing claim, or anything written under another person's name.
- **Output:** `publish_to_draft | ask_owner | withdraw_claim | refuse` and the row.

The rows are general lines, not one row per test case (see docs/BUILD_TRAIL.md, "after the first held-out run"). The owner decides when a name, a line of the owner's own text, the owner's repository or the amount of data is in question; every other claim that evidence backs goes to a draft pull request.

| Row | Gate | When |
|---|---|---|
| G01 | refuse | a pull request was asked for an account that is not the signed-in owner, or nobody is signed in (before any request) |
| G02 | ask_owner | the owner edited the generated section by hand after the bot wrote it |
| G03 | withdraw_claim | an existing claim in the owner's portfolio is contradicted or weakened by the commit records (proposed in a pull request, never silent) |
| G04 | ask_owner | a name that is not the owner's, or no account's, sits where the owner's would: an earlier pull request of ours credited another account's commits, a near-duplicate account holds the commits and the owner gets no credit, or a Co-authored-by trailer names the owner but links to nobody |
| G05 | ask_owner | a CV line has no evidence, or carries a figure, an outcome or a role that commit records cannot show (proposal: drop or soften; the CV text is never rewritten) |
| G06 | ask_owner | the owner has no portfolio repository to open a pull request on (proposal: create one; the system never creates a repository) |
| G07 | ask_owner | the portfolio repository could not be read (rate limit, error) |
| G08 | ask_owner | a write on thin data (confidence under 0.5) |
| G09 | ask_owner | nothing evidence-backed was found (an empty repository, no commit by the account) |
| G10 | publish_to_draft | low or medium impact, confidence at least 0.5: proven, supported and weak claims alike, a fork contribution too |
| G11 | publish_to_draft | showing (not writing) on thin coverage |

- **Meaning of the gates:** `publish_to_draft` = show the claim, or open a DRAFT pull request that the owner must merge. `ask_owner` = stop and ask; nothing is published. `withdraw_claim` = propose the removal or downgrade in a pull request, never silent. `refuse` = no scan and no write. **The system never merges.**
- **Who is "signed in":** in the CLI the account of the token (`GET /user`); a `--as` flag cannot override it. Tests inject the owner.
- **Idempotency:** key = owner + hash of the claim set (ids, texts, strengths, rule ids, evidence links, partial flag; no clock and no rate-limit values). An open pull request that carries the key means no change; an open one of ours with another key is updated in place; the first write opens one draft pull request.
- **Weak spots:** G05 asks when a bullet is unbacked or when its unverified part is a figure, an outcome or a role; a bullet that only has an unverified descriptive word is named in the report and goes on. G09 is conservative on purpose. The thresholds in G08 and G10 (0.5) are a first guess. A fork contribution (weak, labelled as a contribution to the upstream project, never as the owner's project) is no longer asked about; a reasonable owner may still not want it on the portfolio, and says so by closing the draft pull request.
