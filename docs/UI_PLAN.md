# Page plan: the static page (web/)

Note: this plan was written after the first build and corrected against it, not before; the brief asked for it first. The sections table is what the page now does.

Chosen mock: `web/reference/D1_desktop.png` and `D1_mobile.png` (a claim report: counts, banner, claim cards, CV check on the right). Judging: works on input nobody prepared 30%, real work 25%, fails honestly 25%, work shown 20%. English only. Colours: `web/palette.css` variables only (values are provisional and will be replaced).

## What the page decides and what it only words
Nothing is decided in the page. `web/page.ts` calls the same `runAction` as the CLI; `web/view.ts` turns the result into display data. Strength, rule text, share, verdict, gate and the PARTIAL flag are src values shown as they are (`rule.why`, `claim.text`, `BulletVerdict.verdict`, `gate.gate`). The page adds wording only: the legend, the counts line, the author line built from `authorship.counts`, the "no measurement in the records we read" note.

## Sections of the mock D1
| Section | Content | src field it uses | What can be pressed | Owner vs anyone else | Narrow screen (390) |
|---|---|---|---|---|---|
| Top bar | Name (one constant, `PRODUCT` in view.ts), input "GitHub username or repository", Scan | `parseTarget` accepts name, owner/repo, URL | Scan (also Enter) | same | name, then input and Scan side by side |
| First screen | "Type a GitHub username or owner/repo and press Scan"; "Nothing is written anywhere. Reads public GitHub data without a key (60 requests an hour); a draft pull request needs your own token and your merge." | none | none | same | same, one column |
| Errors | Could not read this input; refused | `scan.error`, `refused.reason` | none | same | same |
| Strength counts | Three tiles: n + mark + word (● Proven, ◐ Supported, ○ Weak). Under them "of N repositories analysed" (N = repositories with status not "not_analysed"), plus "M not read (unknown, not empty)". When nothing could be read the tiles show a dash and the line says so | `claims[].strength`, `scan.repos[].status` | none | same | three small tiles, number above the word |
| Coverage band | COMPLETE (all read) or PARTIAL: "k of n repositories analysed (rate limit or read limit without a key); the rest are unknown, not empty." + when it resets (UTC and "in about N minutes") or what to type to read the rest; "Why it is partial" lists src's `partial_reasons` | `partial`, `partial_reasons`, `not_analysed[].reset_at`, `rate.reset_at` | details toggle | same | full width |
| Legend (fix a) | One line per strength, same thresholds as `strengthFor` | none (text checked against claims.ts by a test) | toggle (open by default) | same | pill and text wrap |
| Questions | The gate's questions to the owner, as src words them | `asks[]` | none | same | after the legend |
| Tabs | Claims, CV audit (n) | | switch | same | two equal tabs |
| Claim card | Strength pill, "Rule: ..." (src), claim text, repo, author line ("Author · 12 of 12 human commits"; fork and trailer-only co-author use their own wording), held note when the gate asks first, evidence chips (one per kind: Commit, Tests, CI workflow, CI run · passing, Release v1.2 ... with "+n"), details with every evidence link, what was looked up and not found, context, rule id, confidence | `claim.*`, `authorship.counts`, `fork` | links (https only), details | same | cards stack; evidence chips wrap |
| Excluded rows | Analysed repositories with no claim: fork with only upstream commits, empty repository, not the author (by account id, never by name; near-duplicate account named) | `repos[].authorship` | none | same | same |
| Not read | Repositories not analysed and why (unknown, not empty) | `scan.not_analysed` | none | same | same |
| How authorship was decided | Per repository: outcome, rule, counts, notes, near-duplicate accounts | `authorship.*` | toggle | same | same |
| CV side box | Textarea, "Audit CV bullets", one row per bullet: bullet, verdict (✓ Backed / ± Partly backed / ✕ Unbacked: a mark and a word), one-line note ("No measurement in the records we read" for a figure or an outcome with no benchmark; "A role among people: commit records cannot show it"), "Open the full audit" | `bullets[]`, `unverifiable[].kind` | Audit (runs the same code; reads are answered from this tab's memory so nothing is read twice), link to tab 2 | same | after the first claim card (CSS order), then the other cards |
| CV audit tab | Every bullet: verdict, repo checked, src's reason, each backed part with its evidence links, each part that could not be checked with the reason | `bullets[]` | links | same | cards |
| Work shown | Reads asked / sent / from memory, writes (0 unless the owner opened a pull request), rate left and reset, every request with status, every decision with rule and confidence | `calls`, `rate`, `decisions` | toggle | same | scrolls inside the box |
| Owner only: draft pull request (fix b) | Button "Open draft pull request" with the line "Opens a draft pull request on your own portfolio repo. Nothing changes until you merge it." and the reason line. Sign-in is by the owner's own token in a closed section (kept in memory only; sent only to api.github.com; GET /user decides whose it is) | `runAction` with `action: "pr"`, `refused.reason`, `writes.planned` | Check token; the button; a second explicit button "Yes, open this draft pull request" after a preview that wrote nothing | Not the owner: the button is disabled and the line says why (no token / token not accepted / the token belongs to X but the page shows Y). Owner: unlocked; first press only plans (dry run), second press writes a draft pull request; the owner merges | full width |
| Footer | "Portfolio changes require the owner to merge a draft pull request." Authorship statement | none | none | same | same |

## Rules for the build
- Every string from GitHub is put in with `textContent`; a link is made only for an https address; no `innerHTML`. A test and a browser check cover it.
- No colour value outside `palette.css`. Meaning is never colour alone: strengths have a mark and a word, verdicts have a mark and a word, a partial band says PARTIAL.
- No overflow sideways at 1440 and 390 (browser check). Long words wrap anywhere; evidence is folded into a details element.
- A page run is the CLI's run: tests compare claim ids, strengths, rule ids, shares, evidence links, bullets and the gate for six fixed scenarios.
