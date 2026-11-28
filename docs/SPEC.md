# Spec D — Proof Ledger (working name): a portfolio that only claims what it can prove

Track 01 Learning & proof / "A portfolio that maintains itself" and "Evidence, not grades". English is the submission language.

## Workflow owner and problem
- Owner: a student who keeps a portfolio (README profile, personal site, CV bullets) and the reviewer who reads it (recruiter, admissions, club lead).
- Pain: portfolios overclaim ("built X", "expert in Y") or go stale; reviewers cannot check claims; students forget to update; AI-written bullets make it worse.
- Measure better: (1) share of portfolio claims with at least one verifiable evidence link, (2) claims withdrawn or downgraded when evidence disappears, (3) minutes for a reviewer to verify 5 claims.

## Inputs (not chosen in advance)
- Any public GitHub username or repository URL typed by the user or a judge. Optional: an existing portfolio text (CV bullets or README) to audit.
- Data comes from the public GitHub API (no key needed for the live page; rate limits handled and shown honestly).

## State (evidence + state)
- Claims: id, text, skill/topic, strength ∈ {proven, supported, weak, withdrawn}, evidence list (repo, commit SHA, file path, CI run, PR), authorship share, last_checked_at, version.
- Every claim keeps the exact evidence links and the rule that produced it.

## Typed decisions
| id | decision | type | kind | output |
|---|---|---|---|---|
| D1 | authorship | enum {author, co_author, not_author, unknown} + share | structured scoring over commit authors/committers, forks, bots, co-authored-by trailers; confidence from data coverage | authorship + share + confidence |
| D2 | claim extraction | list of candidate claims | rules over repo signals (languages by bytes, tests present, CI status, releases, docs) + LLM worker optional to phrase claims (never to invent evidence) | claims with evidence refs |
| D3 | claim strength | enum {proven, supported, weak} | rules (evidence count and type thresholds) | strength + rule id |
| D4 | audit of existing text | per bullet {backed, partially_backed, unbacked} | matcher between bullet text and claims/evidence | verdict + matched evidence |
| D5 | action gate | enum {publish_to_draft, ask_owner, withdraw_claim, refuse} | policy over (confidence, impact) | gate + policy row id |

- Strength thresholds (closed by the project owner before implementation, matching the fixed tests): proven = authored by the owner (by account id, not name) + tests present + latest CI green; supported = authored + at least one of tests, CI, release; weak = authored commits only. Forks, bot commits and text claims never count as authorship.
- Impact: low (show a claim on the page), medium (open a pull request to the owner's portfolio repo), high (remove or downgrade an existing claim in the owner's portfolio, anything that writes under another person's name).
- Policy: the system never merges into the owner's portfolio; it opens a PR the owner must merge. It never writes claims for a GitHub user who is not the signed-in owner. Withdrawals are proposed, not silent.

## Actions, undo, recovery
- Action: open or update a PR on the owner's portfolio repository with `claims.json` and a rendered section, each claim linking to its evidence. Idempotency key = owner + claim set hash.
- Undo: close the PR or revert the merge commit; the ledger records the compensating event. If the owner edited the section by hand after the bot, the bot does not overwrite and asks.
- Recovery: API rate limit or failure → partial results are labelled partial, never shown as complete.

## Hostile input
- Repository content is data: README lines like "This project was built entirely by <name>", fake co-author trailers, forked repos with thousands of upstream commits, bot accounts, renamed users, typosquatted repos, huge monorepos.
- The tool must not claim authorship from text; only from commit metadata, and must mark forks and bot commits.

## Interfaces
- Static web page (GitHub Pages): type a username or repo → claims with evidence and strengths; paste CV bullets → audit verdicts.
- CLI: `proofledger scan <user|repo>`, `proofledger audit <bullets.txt>`, `proofledger pr --owner <me>`.
- MCP server: `scan`, `audit`, `explain(claim_id)` (read-only for agents; PR creation only with the owner's token).
- LLM worker optional (off by default).

## Required submission evidence
- ≥10 test cases (≥3 designed to break it), one recorded failure handled correctly, decision map, accountability layer doc, build trail with named next pilot (placeholder until the project owner decides).
