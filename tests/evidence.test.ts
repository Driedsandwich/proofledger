// End-to-end checks from recorded GitHub answers to the claims and explanations a reader sees.
import { test } from "node:test";
import assert from "node:assert/strict";
import { repoFile } from "./fake_repo";
import { makeWorld, run } from "./harness";
import type { FixtureFile } from "../src/github/fixture";
import { buildView } from "../web/view";
import { explainClaim, renderReport } from "../src/proofledger/render";

const owner = { login: "mia-codes", id: 7001 };
const mine = { ...owner, msg: "Add parser" };
const other = { login: "bob-builds", id: 8001, msg: "Update parser" };
const project = { owner, repo: "parser", commits: [mine, mine], languages: { Python: 500 } };
const full = "mia-codes/parser";
const check = (files: FixtureFile[], target = full, cv_bullets: string[] = []) =>
  run(makeWorld([], false, undefined, files), { action: cv_bullets.length ? "audit" : "scan", target, signed_in_owner: null, cv_bullets, apply: false });

test("bot commits cannot supply co-author credit through their trailers", async () => {
  const msg = "Update dependency\n\nCo-authored-by: Mia <7001+mia-codes@users.noreply.github.com>";
  const bot = { id: 9012, login: "updates[bot]", msg };
  const scan = (...commits: typeof other[]) => check([repoFile({ ...project, commits })]);
  const r = await scan(other, bot, bot);
  assert.equal(r.d1.outcome, "not_author");
  assert.equal(r.claims.length, 0);
  assert.equal(r.scan!.repos[0]!.authorship!.counts.bot, 2);

  const pair = await scan(other, { ...other, msg }, bot);
  assert.equal(pair.d1.outcome, "co_author");
  assert.equal(pair.d1.share, 0.5);
  assert.deepEqual(pair.claims[0]!.evidence.map((e) => e.ref), [pair.scan!.repos[0]!.facts!.commits[1]!.sha]);
});

test("account share excludes fork commits from both counts and keeps their separate claim", async () => {
  const fork = repoFile({ ...project, repo: "fork-kit", fork: { parent: "lib/kit" }, commits: [mine, other, other] });
  const list = [{ full_name: full, fork: false }, { full_name: "mia-codes/fork-kit", fork: true }];
  const r = await check([repoFile(project), fork, { responses: { "GET /users/mia-codes/repos?per_page=100": { status: 200, body: list } } }], owner.login);
  assert.equal(r.d1.share, 1);
  assert.equal(r.claims.find((c) => c.repo === list[1]!.full_name)!.authorship.share, 0.3333);
});

test("the question and the excluded row attribute only the lookalike account's own commits to it", async () => {
  const near = { login: "mia-code", id: 7002, msg: "Start project" };
  const r = await check([repoFile({ ...project, commits: [near, other, other] }), { responses: { "GET /users/mia-code": { status: 200, body: near } } }]);
  assert.equal(r.claims.length, 0);
  assert.match(r.asks.find((x) => x.kind === "lookalike")!.text, /1 of 3 .*mia-code \(id 7002\)/);
  assert.match(buildView(r).excluded[0]!.why, /1 of 3 .*mia-code/);
});

const unavailable = (path: string, status = 503): FixtureFile => ({
  responses: {
    [`GET /repos/${path}`]: {
      status,
      headers: status === 403 ? { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1795168800" } : {},
      body: { message: status === 403 ? "API rate limit exceeded" : "Unavailable" },
    },
  },
});

test("a failed workflow read during CV audit makes the result partial, including the reset time on a limit", async () => {
  const target = "asha-dev/inventory-api";
  const path = `${target}/contents/.github/workflows/ci.yml`;
  for (const status of [503, 403]) {
    const w = makeWorld(["f05_inventory_api.json"], false, undefined, [unavailable(path, status)]);
    const r = await run(w, { action: "audit", target, signed_in_owner: null, cv_bullets: ["Set up GitHub Actions to run the test suite on every push"], apply: false });
    const v = buildView(r);
    assert.equal(r.partial, true, `HTTP ${status}`);
    assert.match(r.partial_reasons.join(" "), /ci\.yml/);
    assert.match(v.partial_headline!, /^PARTIAL/);
    assert.equal(r.bullets[0]!.verdict, "partially_backed");
    if (status === 403) {
      assert.match(v.partial_hint!, /10:00 UTC on 2026-11-20/);
      assert.match(r.partial_reasons.join(" "), /2026-11-20T10:00:00/);
      assert.equal(w.fx.gets.at(-1), `/repos/${path}`);
    } else assert.equal(v.reset_hint, null);
  }
});

test("a failed commit lookup is unknown, distinct from an empty repository", async () => {
  for (const status of [404, 503]) {
    const r = await check([repoFile(project), unavailable(`${full}/commits?per_page=100`, status)]);
    const v = buildView(r);
    assert.equal(r.partial, true, `HTTP ${status}`);
    assert.equal(r.d1.outcome, "unknown");
    assert.equal(r.d1.confidence, 0);
    assert.equal(r.claims.length, 0);
    assert.equal(v.counted, false);
    assert.match(v.excluded[0]!.why, /commit list could not be read/i);
    assert.doesNotMatch(renderReport(r) + JSON.stringify(v.authorship_notes), /0 of 0|repository is empty|no commits\)/i);
  }
  const empty = await check([repoFile({ ...project, commits: [], empty: true })]);
  assert.equal(empty.partial, false);
  assert.equal(buildView(empty).counted, true);
  assert.match(buildView(empty).excluded[0]!.why, /Empty repository/);
});

test("an unread language list does not turn a code repository with a README into a documentation claim", async () => {
  const files = [{ name: "parser.py", type: "file" }, { name: "README.md", type: "file" }] as const;
  const repo = repoFile({ ...project, root: [...files], description: "Simple parser" });
  const r = await check([repo, unavailable(`${full}/languages`)], full, ["Built a Python parser"]);
  const c = r.claims[0]!;
  assert.equal(c.topic, "general");
  assert.equal(c.partial, true);
  assert.doesNotMatch(c.text + c.context.join(" "), /documentation|no programming language|Simple project/);
  assert.deepEqual(c.evidence.map((e) => e.type), ["commit", "commit"]);
  assert.match(r.bullets[0]!.unverifiable.find((u) => u.kind === "language")!.reason, /could not be read/);
});

test("reading the account but no repository shows unknown counts and keeps the unread reason", async () => {
  for (const status of [403, 404]) {
    const r = await check([repoFile(project), unavailable(full, status)]);
    const v = buildView(r);
    assert.equal(v.analysed, 0);
    assert.equal(v.counted, false);
    assert.equal(v.not_analysed[0]!.repo, full);
    assert.match(v.not_analysed[0]!.reason, status === 403 ? /rate limit/ : /404/);
    assert.match(v.partial_headline!, /PARTIAL/);
  }
});

test("failed and skipped evidence reads are not reported as negative findings", async () => {
  const r = await check([repoFile(project), unavailable(`${full}/contents/tests`, 403)], full, [
    "Wrote unit tests for the parser", "Set up CI", "Published a release of the parser",
  ]);
  const c = r.claims[0]!;
  assert.equal(c.strength, "weak");
  assert.equal(c.partial, true);
  assert.deepEqual(c.absent, []);
  assert.doesNotMatch(c.rule.why, /no tests|no green CI|no release/);
  assert.match(c.partial_reasons.join(" "), /contents\/tests.*rate limit/);
  for (const b of r.bullets) assert.match(b.unverifiable[0]!.reason, /could not be read/);

  const target = "asha-dev/inventory-api";
  const w = makeWorld(["f05_inventory_api.json"], false, undefined, [unavailable(`${target}/contents/.github/workflows`, 502)]);
  const scan = await run(w, { action: "scan", target, signed_in_owner: null, cv_bullets: [], apply: false });
  const claim = scan.claims[0]!;
  assert.equal(claim.strength, "supported");
  assert.ok(claim.evidence.some((e) => e.type === "tests"));
  assert.ok(!claim.evidence.some((e) => e.type === "ci_run"));
  assert.doesNotMatch(claim.absent.join(" "), /workflow|CI/);
  assert.match(claim.absent.join(" "), /no published release/);
});

test("an email search cannot supply a missing commit account id or turn a failed lookup into no account", async () => {
  const pair = { ...other, msg: "Update parser\n\nCo-authored-by: mia-codes <mia@example.invalid>" };
  const scan = (status: number, items: unknown[]) => check([
    repoFile({ ...project, commits: [pair] }),
    { responses: { "GET /search/users?q=mia%40example.invalid+in:email": { status, body: { items } } } },
  ]);
  const failed = await scan(503, []);
  assert.equal(failed.partial, true);
  assert.match(failed.partial_reasons.join(" "), /search/);
  const found = await scan(200, [owner]);
  assert.equal(found.partial, false);
  for (const r of [failed, found]) {
    assert.equal(r.d1.outcome, "unknown");
    assert.equal(r.claims.length, 0);
    assert.equal(r.scan!.repos[0]!.authorship!.counts.trailer_verified, 0);
    assert.doesNotMatch(renderReport(r), /links to no account|returned 0 users|embeds account id/);
    assert.ok(r.asks.some((x) => x.kind === "unverified_trailer"));
  }
  assert.match(renderReport(await scan(200, [])), /returned 0 users/);
});

test("explain selects one exact claim id when a second repository starts with the same name", async () => {
  const cli = repoFile({ ...project, repo: "parser-cli", tests: ["tests/test_parser.py"] });
  const list = [full, `${full}-cli`].map((full_name) => ({ full_name, fork: false }));
  const r = await check([repoFile(project), cli, { responses: { "GET /users/mia-codes/repos?per_page=100": { status: 200, body: list } } }], owner.login);
  const text = explainClaim(r, `python@${full}`)!;
  assert.equal(text.match(/D3_strength/g)?.length, 1);
  assert.match(text, /D1_authorship/);
  assert.match(text, /D5_gate/);
  assert.doesNotMatch(text, /parser-cli/);
});
