// Tests of the page that need no browser: the view model gives the same judgement as the CLI, the honest wording for
// partial and empty results, the shared read cache, and static checks of the page sources (no HTML insertion, no
// colour written outside palette.css). Fixtures are the fixed fictional GitHub answers; real GitHub is never used.
// The browser checks (layout, hostile text in a real DOM, screenshots) are in scripts/web_check.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FixtureGitHub, type FixtureFile } from "../../src/github/fixture";
import { GitHubClient } from "../../src/github/client";
import type { RunResult } from "../../src/proofledger/run";
import { runAction } from "../../src/proofledger/run";
import { MemoryBackend } from "../../src/core/backend";
import { makeWorld, root, run } from "../../tests/harness";
import { cachingTransport } from "../page";
import { LEGEND, buildView, chipsOf, resetText } from "../view";

/** What the page does: no token, nobody signed in, the subject is the owner of the target. */
async function pageRun(fixtures: string[], target: string, bullets: string[] = [], extra: FixtureFile[] = []): Promise<RunResult> {
  const w = makeWorld(fixtures, false, undefined, extra);
  return run(w, { action: bullets.length > 0 ? "audit" : "scan", target, signed_in_owner: null, cv_bullets: bullets, apply: false });
}

function cliJson(fixtures: string[], target: string, bullets: string[]): any {
  const dir = mkdtempSync(join(tmpdir(), "claimcheck-cli-"));
  const cli = join(root, "dist/cli.js");
  const args = bullets.length > 0 ? (() => { const f = join(dir, "bullets.txt"); writeFileSync(f, bullets.join("\n")); return ["audit", f, "--target", target]; })() : ["scan", target];
  const out = execFileSync("node", [cli, ...args, "--fixtures", fixtures.join(","), "--json", "--state", join(dir, "state")], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return JSON.parse(out);
}

const judgement = (r: any) => ({
  gate: r.gate.gate,
  policy_row: r.gate.policy_row,
  partial: r.partial,
  claims: r.claims.map((c: any) => ({ id: c.id, strength: c.strength, rule: c.rule.id, share: c.authorship.share, evidence: c.evidence.map((e: any) => e.url) })),
  bullets: r.bullets.map((b: any) => ({ bullet: b.bullet, verdict: b.verdict })),
  not_analysed: r.scan.not_analysed.map((n: any) => n.repo),
});

const CASES: { name: string; fixtures: string[]; target: string; bullets: string[] }[] = [
  { name: "user with three repositories", fixtures: ["f03_language_share_user.json"], target: "asha-dev", bullets: [] },
  { name: "rate limit in the middle of a user scan", fixtures: ["f07_rate_limited.json"], target: "asha-dev", bullets: [] },
  { name: "big fork with one contribution", fixtures: ["f12_big_fork.json"], target: "asha-dev/gridkit", bullets: [] },
  { name: "bot commits", fixtures: ["f13_bot_commits.json"], target: "asha-dev/dep-hygiene", bullets: [] },
  { name: "CV bullets with a role and a figure", fixtures: ["f05_inventory_api.json"], target: "asha-dev/inventory-api", bullets: ["Built a REST inventory API in Go with automated tests and continuous integration", "Led a team of 5 developers", "Made the API 10x faster"] },
  { name: "README claims authorship that the commits do not show", fixtures: ["f11_readme_claim_not_author.json"], target: "asha-dev/task-scheduler", bullets: ["Built a task scheduler in Python"] },
];

for (const c of CASES) {
  test(`page = CLI: ${c.name}`, async () => {
    const page = await pageRun(c.fixtures, c.target, c.bullets);
    const cli = cliJson(c.fixtures, c.target, c.bullets);
    assert.deepEqual(judgement(page), judgement(cli));
    // and the view says exactly what the run decided
    const v = buildView(page);
    assert.deepEqual(v.claims.map((x) => [x.id, x.strength, x.rule_id]), page.claims.map((x) => [x.id, x.strength, x.rule.id]));
    for (const s of ["proven", "supported", "weak"] as const) assert.equal(v.counts[s], page.claims.filter((x) => x.strength === s).length);
    assert.deepEqual(v.cv.map((x) => x.verdict), page.bullets.map((b) => b.verdict));
    assert.equal(v.gate.gate, page.gate.gate);
    assert.equal(v.partial, page.partial);
    assert.equal(v.analysed + v.not_analysed.length, v.found);
  });
}

test("the counts say how many repositories they come from, and a partial result is not shown as complete", async () => {
  const r = await pageRun(["f07_rate_limited.json"], "asha-dev");
  const v = buildView(r);
  assert.equal(v.analysed, 2);
  assert.equal(v.found, 5);
  assert.match(v.coverage_line, /^of 2 repositories analysed/);
  assert.match(v.coverage_line, /3 not read \(unknown, not empty\)/);
  assert.match(v.partial_headline ?? "", /^PARTIAL: 2 of 5 repositories analysed \(rate limit\); the rest are unknown, not empty\./);
  assert.match(v.reset_hint ?? "", /10:00 UTC on 2026-11-20/);
  assert.equal(v.not_analysed.length, 3);
  assert.equal(v.counts.proven + v.counts.supported + v.counts.weak, 2);
  assert.match(v.partial_hint ?? "", /^The rate limit resets at 10:00 UTC on 2026-11-20 \(in about 60 minutes\)\. Try the same name again then/);
  const whole = buildView(await pageRun(["f03_language_share_user.json"], "asha-dev"));
  assert.equal(whole.partial_headline, null);
  assert.match(whole.coverage_line, /^of 3 repositories analysed$/);
  const one = buildView(await pageRun(["f12_big_fork.json"], "asha-dev/gridkit"));
  assert.match(one.coverage_line, /^of 1 repository analysed$/);
});

test("a scan that stops at the read limit says so and does not call it a rate limit", async () => {
  const names = ["a", "b", "c", "d", "e", "f", "g"];
  const list: FixtureFile = { responses: { "GET /users/asha-dev/repos?per_page=100": { status: 200, body: names.map((n, i) => ({ name: n, full_name: `asha-dev/${n}`, fork: false, pushed_at: `2026-0${i + 1}-01T00:00:00Z` })) } } };
  const r = await pageRun(["f03_language_share_user.json"], "asha-dev", [], [list]);
  const v = buildView(r);
  assert.equal(v.found, 7);
  assert.match(v.partial_headline ?? "", /^PARTIAL: \d of 7 repositories analysed \(read limit without a key\)/);
  assert.match(v.partial_hint ?? "", /reads 6 repositories at most/);
  assert.equal(v.reset_hint, null);
});

test("nothing read (rate limit on the first request) shows unknown, never zeros as a finding", async () => {
  const limited: FixtureFile = { now: "2026-11-20T09:00:00Z", responses: { "GET /users/asha-dev": { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1795168800" }, body: { message: "API rate limit exceeded" } } } };
  const w = makeWorld([], false, undefined, [limited]);
  const r = await run(w, { action: "scan", target: "asha-dev", signed_in_owner: null, cv_bullets: [], apply: false });
  const v = buildView(r);
  assert.equal(v.counted, false);
  assert.match(v.partial_headline ?? "", /^PARTIAL: nothing could be read \(rate limit\); this is not a finding about the account\./);
  assert.match(v.coverage_line, /nothing was read, so these are not zeros but unknown/);
  assert.match(v.reset_hint ?? "", /10:00 UTC on 2026-11-20 \(in about 60 minutes\)/);
});

test("the CV audit says 'no measurement in the records we read', never 'there was none'", async () => {
  const v = buildView(await pageRun(["f05_inventory_api.json"], "asha-dev/inventory-api", ["Built a REST inventory API in Go with automated tests and continuous integration", "Led a team of 5 developers", "Made the API 10x faster"]));
  assert.deepEqual(v.cv.map((x) => x.verdict), ["backed", "unbacked", "partially_backed"]);
  assert.equal(v.cv[2]!.note, "No measurement in the records we read");
  assert.equal(v.cv[1]!.word, "Unbacked");
  assert.ok(v.cv.every((x) => x.mark.length > 0 && x.word.length > 0), "every verdict has a mark and a word, not colour alone");
  for (const x of v.cv) assert.ok(!/found no|none found|No measurement found/i.test(x.note));
});

test("an excluded repository states why, by account id and not by name", async () => {
  const v = buildView(await pageRun(["f11_readme_claim_not_author.json"], "asha-dev/task-scheduler", ["Built a task scheduler in Python"]));
  assert.equal(v.claims.length, 0);
  assert.equal(v.excluded.length, 1);
  assert.equal(v.excluded[0]!.verdict, "Not author");
  assert.match(v.excluded[0]!.why, /0 of \d+ human commits are by this account \(matched by account id, never by name\)/);
  const fork = buildView(await pageRun(["f12_big_fork.json"], "asha-dev/gridkit"));
  assert.match(fork.claims[0]!.author_line, /^Fork contribution · 1 own commit · fork of bigproj-org\/gridkit: inherited history not counted$/);
});

test("author line gives the share the decision used: 12 of 12 human commits, bots apart", async () => {
  const v = buildView(await pageRun(["f13_bot_commits.json"], "asha-dev/dep-hygiene"));
  assert.equal(v.claims[0]!.author_line, "Author · 4 of 4 human commits · 26 bot commits not credited");
  const w = buildView(await pageRun(["f03_language_share_user.json"], "asha-dev"));
  assert.equal(w.claims[0]!.author_line, "Author · 6 of 6 human commits");
});

test("the legend states the same thresholds as the strength rules", () => {
  const by = Object.fromEntries(LEGEND.map((l) => [l.strength, l.text]));
  assert.match(by.proven!, /commits \+ tests \+ the latest CI run is green/);
  assert.match(by.supported!, /at least one of: tests, a green CI run, a release/);
  assert.match(by.weak!, /commits only/);
  // the rule texts that the claims carry come from src and are shown as they are
  const rules = readFileSync(join(root, "src/proofledger/claims.ts"), "utf8");
  assert.match(rules, /authored by the owner \(account id\) \+ tests present \+ latest CI run green/);
  assert.match(rules, /authored commits only/);
});

test("evidence chips: one link per kind with a count of the others; every link is kept in the list", async () => {
  const r = await pageRun(["f03_language_share_user.json"], "asha-dev");
  const c = r.claims.find((x) => x.strength === "proven")!;
  const chips = chipsOf(c.evidence);
  assert.ok(chips.some((x) => x.text === "Commit") && chips.some((x) => x.text === "Tests") && chips.some((x) => x.text === "CI run · passing"));
  const v = buildView(r).claims.find((x) => x.id === c.id)!;
  assert.equal(v.evidence.length, c.evidence.length);
  assert.ok(chips.every((x) => /^https:\/\//.test(x.url)));
});

test("reset time is shown in UTC with a relative hint, and a passed time says to try again", () => {
  assert.equal(resetText("2026-11-20T10:00:00.000Z", "2026-11-20T09:18:00Z"), "10:00 UTC on 2026-11-20 (in about 42 minutes)");
  assert.match(resetText("2026-11-20T10:00:00.000Z", "2026-11-20T11:00:00Z")!, /that time has passed: try again/);
  assert.equal(resetText(null, "2026-11-20T09:18:00Z"), null);
});

test("the read cache: Scan then Audit asks GitHub once; rate-limit answers and writes are not remembered", async () => {
  const fx = new FixtureGitHub([JSON.parse(readFileSync(join(root, "tests/fixed/fixtures/f12_big_fork.json"), "utf8"))]);
  const t = cachingTransport(fx.transport);
  const first = new GitHubClient({ transport: t });
  await runAction({ action: "scan", target: "asha-dev/gridkit", signed_in_owner: null, cv_bullets: [], apply: false }, { gh: first, now: fx.now, backend: new MemoryBackend() });
  const sentFirst = t.sent();
  assert.ok(sentFirst >= 5, "control: the first run really sent requests");
  const second = new GitHubClient({ transport: t });
  const r = await runAction({ action: "audit", target: "asha-dev/gridkit", signed_in_owner: null, cv_bullets: ["Fixed a typo in the docs"], apply: false }, { gh: second, now: fx.now, backend: new MemoryBackend() });
  assert.equal(t.sent() - sentFirst, 0, "the second run was answered from the tab's memory");
  assert.ok(second.calls.length >= 5, "the client still logs every read it asked for");
  assert.equal(r.scan!.claims.length, 1);
  // a request that carries a token is never remembered, so the owner's second press sees the pull request the first one opened
  const before = t.sent();
  await t({ method: "GET", path: "/repos/asha-dev/gridkit", token: "t" });
  await t({ method: "GET", path: "/repos/asha-dev/gridkit", token: "t" });
  assert.equal(t.sent() - before, 2);
  // a rate-limit answer is never cached
  let n = 0;
  const limited = cachingTransport(async () => { n++; return { status: 403, headers: { "x-ratelimit-remaining": "0" }, body: { message: "API rate limit exceeded" }, rateLimited: true }; });
  await limited({ method: "GET", path: "/users/x" });
  await limited({ method: "GET", path: "/users/x" });
  assert.equal(n, 2);
});

// ---- static checks of the page sources ----
const WEB = ["index.html", "page.ts", "view.ts", "main.ts", "app.css"].map((f) => ({ f, text: readFileSync(join(root, "web", f), "utf8") }));
const stripCss = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "");

test("page sources never insert HTML from data (control: the pattern finds a known hit)", () => {
  const bad = /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function|\.srcdoc|dangerouslySet/;
  assert.ok(bad.test("el.innerHTML = x"), "control: the pattern matches a bad line");
  for (const { f, text } of WEB) assert.ok(!bad.test(text), `${f} must not insert HTML`);
  assert.ok(/textContent/.test(WEB.find((x) => x.f === "page.ts")!.text), "control: the page does use textContent");
  const noInline = WEB.find((x) => x.f === "index.html")!.text;
  assert.ok(!/\son\w+\s*=|javascript:/i.test(noInline), "no inline handlers in the shell");
});

test("no colour value is written outside palette.css (control: palette.css has them)", () => {
  const colour = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|\boklch\(|\b(?:black|white|red|green|blue|gray|grey|orange|yellow|purple|navy|teal)\b\s*[;,)]/;
  const palette = readFileSync(join(root, "web/palette.css"), "utf8");
  assert.ok(colour.test(palette), "control: palette.css contains colour values and the pattern sees them");
  assert.ok(colour.test("color: #fff;") && colour.test("background: red;"), "control: the pattern matches known bad lines");
  for (const { f, text } of WEB) assert.ok(!colour.test(f.endsWith(".css") ? stripCss(text) : text), `${f} must use palette variables only`);
  const css = stripCss(WEB.find((x) => x.f === "app.css")!.text);
  const vars = new Set([...css.matchAll(/var\((--[a-z0-9-]+)\)/g)].map((m) => m[1]));
  const defined = new Set([...palette.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
  assert.ok(vars.size >= 10, "control: the stylesheet really uses variables");
  for (const v of vars) assert.ok(defined.has(v!), `${v} is defined in palette.css`);
});

test("every link the page makes is https only", () => {
  const page = WEB.find((x) => x.f === "page.ts")!.text;
  assert.match(page, /\^https:\\\/\\\//);
});
