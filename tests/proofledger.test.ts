// Tests beyond the fixed cases: input forms, real-API-shaped answers (base64 content, unlinked authors, runs in the
// opposite order), rate limits, writes without a token, update in place, and the page bundle.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { MemoryBackend } from "../src/core/backend";
import { sha256 } from "../src/core/util";
import { validatePolicy } from "../src/core/policy";
import { GitHubClient, NoTokenError, decodeBase64Utf8, encodeBase64Utf8, lastPageFromLink, type ApiResponse, type Transport } from "../src/github/client";
import { blobSha } from "../src/github/gitsha";
import { POLICY } from "../src/proofledger/gate";
import { mergeReadme, START, END } from "../src/proofledger/portfolio";
import { parseBullet } from "../src/proofledger/audit";
import { parseTrailers } from "../src/proofledger/repo";
import { parseTarget, scanTarget } from "../src/proofledger/scan";
import { runAction } from "../src/proofledger/run";
import type { FixtureFile } from "../src/github/fixture";
import { makeWorld, root, run } from "./harness";

test("sha256 equals node:crypto (the page uses the pure TypeScript one)", () => {
  for (const t of ["", "abc", "x".repeat(55), "x".repeat(56), "x".repeat(64), "日本語 ü".repeat(40)]) assert.equal(sha256(t), createHash("sha256").update(t, "utf8").digest("hex"));
});

test("git blob id equals `git hash-object`", () => {
  assert.equal(blobSha("hello\n"), "ce013625030ba8dba906f756967f9e9ca394464a");
  assert.equal(blobSha(""), "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391");
});

test("target forms: user, owner/repo, URL, .git, @name; bad input is rejected", () => {
  assert.deepEqual(parseTarget("asha-dev"), { kind: "user", owner: "asha-dev", repo: null, full: "asha-dev" });
  assert.deepEqual(parseTarget("@asha-dev"), { kind: "user", owner: "asha-dev", repo: null, full: "asha-dev" });
  assert.deepEqual(parseTarget("https://github.com/asha-dev/tiny-parser.git"), { kind: "repo", owner: "asha-dev", repo: "tiny-parser", full: "asha-dev/tiny-parser" });
  assert.deepEqual(parseTarget("github.com/asha-dev/tiny-parser/tree/main/src"), { kind: "repo", owner: "asha-dev", repo: "tiny-parser", full: "asha-dev/tiny-parser" });
  for (const bad of ["", "a b", "-x", "../etc/passwd", "a/b/c/d", "https://example.com/x"]) assert.ok("error" in parseTarget(bad), bad);
});

test("trailers: only a noreply address with an id carries an account id", () => {
  const t = parseTrailers("msg\n\nCo-authored-by: A <12+a@users.noreply.github.com>\nCo-authored-by: B <b@example.invalid>\nco-authored-by: C <c@users.noreply.github.com>");
  assert.deepEqual(t.map((x) => x.noreply_id), [12, null, null]);
});

test("policy table has no duplicate ids and a fallback", () => {
  assert.deepEqual(validatePolicy(POLICY), []);
});

// ---- a small hand-made GitHub in the REAL API's shape: base64 contents, null commit authors, runs newest-last ----
function api(routes: Record<string, { status?: number; body: unknown; headers?: Record<string, string> }>): { transport: Transport; log: string[] } {
  const log: string[] = [];
  const transport: Transport = async (req) => {
    log.push(`${req.method} ${req.path}`);
    const hit = routes[`${req.method} ${req.path}`];
    if (!hit) return { status: 404, headers: {}, body: { message: "Not Found" } } as ApiResponse;
    return { status: hit.status ?? 200, headers: { "x-ratelimit-remaining": "50", "x-ratelimit-limit": "60", "x-ratelimit-reset": "1795168800", ...(hit.headers ?? {}) }, body: hit.body };
  };
  return { transport, log };
}
const commit = (sha: string, id: number | null, login: string | null, name: string, msg = "work") => ({
  sha,
  html_url: `https://github.example/c/${sha}`,
  commit: { author: { name, email: id ? `${id}+${login}@users.noreply.github.com` : "x@example.invalid", date: "2026-01-01T00:00:00Z" }, message: msg },
  author: id && login ? { login, id, type: "User" } : null,
});

test("real-shaped answers: base64 readme, runs in either order, unlinked commits lower the confidence", async () => {
  const b64 = (s: string) => encodeBase64Utf8(s);
  const runs = [
    { id: 2, name: "ci", status: "completed", conclusion: "failure", created_at: "2026-02-02T00:00:00Z", html_url: "https://github.example/run/2" },
    { id: 1, name: "ci", status: "completed", conclusion: "success", created_at: "2026-01-01T00:00:00Z", html_url: "https://github.example/run/1" },
  ];
  const { transport } = api({
    "GET /users/zoe": { body: { login: "zoe", id: 7, name: "Zoe", type: "User", created_at: "2020-01-01T00:00:00Z" } },
    "GET /repos/zoe/app": { body: { full_name: "zoe/app", html_url: "https://github.example/zoe/app", default_branch: "main", owner: { login: "zoe", id: 7, type: "User" }, fork: false } },
    "GET /repos/zoe/app/languages": { body: { Go: 900 } },
    "GET /repos/zoe/app/commits?per_page=100": { body: [commit("a".repeat(40), 7, "zoe", "Zoe"), commit("b".repeat(40), 7, "zoe", "Zoe"), commit("c".repeat(40), null, null, "Zoe"), commit("d".repeat(40), null, null, "Someone")] },
    "GET /repos/zoe/app/contents/": { body: [{ name: "app_test.go", path: "app_test.go", type: "file" }, { name: "README.md", path: "README.md", type: "file" }] },
    "GET /repos/zoe/app/contents/.github/workflows": { body: [{ name: "ci.yml", path: ".github/workflows/ci.yml", type: "file" }] },
    "GET /repos/zoe/app/actions/runs": { body: { workflow_runs: runs } },
    "GET /repos/zoe/app/releases": { body: [] },
    "GET /repos/zoe/app/readme": { body: { content: b64("# app\nzoe built this"), encoding: "base64" } },
  });
  const gh = new GitHubClient({ transport });
  const r = await scanTarget(gh, "zoe/app", "2026-03-01T00:00:00Z");
  const a = r.repos[0]!.authorship!;
  assert.equal(a.outcome, "author");
  assert.equal(a.counts.unlinked, 2);
  assert.ok(a.confidence < 1, "unlinked commits must lower the confidence");
  const c = r.claims[0]!;
  // runs come oldest-last here and the newest one failed: CI must not count as green, and a test file in the root counts as tests
  assert.equal(c.strength, "supported");
  assert.ok(c.absent.some((x) => /latest completed CI run did not pass/.test(x)));
  assert.equal(decodeBase64Utf8(b64("日本語 ok")), "日本語 ok");
  assert.equal(lastPageFromLink('<https://x/y?per_page=1&page=48712>; rel="last", <https://x/y?per_page=1&page=2>; rel="next"'), 48712);
});

test("a rate-limit answer stops the run: one attempt, later requests are not sent", async () => {
  const { transport, log } = api({
    "GET /users/zoe": { body: { login: "zoe", id: 7, type: "User" } },
    "GET /users/zoe/repos?per_page=100": { body: [{ full_name: "zoe/a", pushed_at: "2026-02-01" }, { full_name: "zoe/b", pushed_at: "2026-01-01" }] },
    "GET /repos/zoe/a": { status: 403, body: { message: "API rate limit exceeded" }, headers: { "x-ratelimit-remaining": "0" } },
  });
  const gh = new GitHubClient({ transport });
  const r = await scanTarget(gh, "zoe", "2026-03-01T00:00:00Z");
  assert.equal(r.partial, true);
  assert.equal(r.not_analysed.length, 2);
  assert.equal(r.d1.outcome, "unknown");
  assert.equal(log.filter((l) => l === "GET /repos/zoe/a").length, 1, "exactly one attempt");
  assert.ok(!log.some((l) => l.includes("zoe/b")), "no request after the limit");
});

test("a write without a token is refused by the client and nothing is sent", async () => {
  const { transport, log } = api({});
  const gh = new GitHubClient({ transport });
  await assert.rejects(() => gh.send("POST", "/repos/x/y/pulls", {}), NoTokenError);
  assert.equal(log.length, 0);
});

test("pr --apply without a token writes nothing and says why; dry run plans without writing", async () => {
  const noToken = makeWorld(["f05_inventory_api.json", "f10_portfolio_clean.json"], false);
  const r = await run(noToken, { action: "pr", target: "asha-dev/inventory-api", signed_in_owner: "asha-dev", cv_bullets: [], apply: true });
  assert.equal(noToken.fx.writes.length, 0);
  assert.match(r.writes.skipped_reason ?? "", /GITHUB_TOKEN/);
  const dry = makeWorld(["f05_inventory_api.json", "f10_portfolio_clean.json"]);
  const d = await run(dry, { action: "pr", target: "asha-dev/inventory-api", signed_in_owner: "asha-dev", cv_bullets: [], apply: false });
  assert.equal(dry.fx.writes.length, 0);
  assert.ok(d.writes.planned.length >= 5);
  assert.equal(d.writes.planned.filter((p) => /merge/i.test(p.what) && !/never/.test(p.what)).length, 0);
});

test("pr with nobody signed in is refused before any request", async () => {
  const w = makeWorld(["f05_inventory_api.json", "f10_portfolio_clean.json"]);
  const r = await run(w, { action: "pr", target: "asha-dev/inventory-api", signed_in_owner: null, cv_bullets: [], apply: true });
  assert.equal(r.gate.gate, "refuse");
  assert.equal(r.calls.length, 0);
});

test("a partial result written to a PR carries the partial marker in the body, claims.json and README", async () => {
  // one repository answers 500 (not a rate limit, so writing is still possible): that repository is not analysed
  const flaky = { responses: {
    "GET /users/asha-dev/repos?per_page=100": { status: 200, body: [{ full_name: "asha-dev/inventory-api", fork: false, pushed_at: "2026-10-30" }, { full_name: "asha-dev/flaky", fork: false, pushed_at: "2026-01-01" }] },
    "GET /repos/asha-dev/flaky": { status: 500, body: { message: "Server Error" } },
  } };
  const w = makeWorld(["f05_inventory_api.json", "f10_portfolio_clean.json"], true, undefined, [flaky]);
  const r = await run(w, { action: "pr", target: "asha-dev", signed_in_owner: "asha-dev", cv_bullets: [], apply: true });
  assert.equal(r.partial, true);
  assert.deepEqual(r.scan!.not_analysed.map((n) => n.repo), ["asha-dev/flaky"]);
  const pr = w.fx.writes.find((x) => x.method === "POST" && x.path.endsWith("/pulls"))!;
  assert.match((pr.body as any).body, /PARTIAL RESULT/);
  assert.match((pr.body as any).title, /PARTIAL/);
  const files = w.fx.writes.filter((x) => x.method === "PUT").map((x) => decodeBase64Utf8((x.body as any).content));
  assert.ok(files.some((f) => /"partial": true/.test(f)));
  assert.ok(files.some((f) => /PARTIAL RESULT/.test(f)));
});

test("when the rate limit is reached nothing is written and the output says to run again after the reset", async () => {
  const w = makeWorld(["f07_rate_limited.json", "f10_portfolio_clean.json"]);
  const r = await run(w, { action: "pr", target: "asha-dev", signed_in_owner: "asha-dev", cv_bullets: [], apply: true });
  assert.equal(r.partial, true);
  assert.equal(w.fx.writes.length, 0);
  assert.match(r.writes.skipped_reason ?? "", /rate limit was reached/);
});

test("a changed claim set updates the same pull request in place (no second PR)", async () => {
  const w = makeWorld(["f05_inventory_api.json", "f10_portfolio_clean.json"]);
  const input = { action: "pr" as const, target: "asha-dev/inventory-api", signed_in_owner: "asha-dev", cv_bullets: [], apply: true };
  await run(w, input);
  w.fx.openPrs("asha-dev/portfolio")[0].body = "proofledger-key: asha-dev:000000000000\n(an older claim set)";
  const r2 = await runAction(input, { gh: makeWorld([], true, w.fx).gh, now: w.fx.now, backend: new MemoryBackend() });
  assert.equal(r2.plan?.mode, "update_existing");
  assert.equal(w.fx.writes.filter((x) => x.method === "POST" && x.path.endsWith("/pulls")).length, 1);
  assert.ok(w.fx.writes.some((x) => x.method === "PATCH" && /pulls\/1$/.test(x.path)));
});


const PORTFOLIO_INPUT = { action: "pr" as const, signed_in_owner: "asha-dev", cv_bullets: [], apply: true };

/** What the portfolio looks like after the owner merged the pull request of `first`: its files are on the default branch. */
function mergedPortfolio(writes: { method: string; path: string; body: any }[]): FixtureFile {
  const text = (name: string) => decodeBase64Utf8(writes.find((w) => w.method === "PUT" && w.path.endsWith(`/contents/${name}`))!.body.content);
  const readme = text("README.md");
  const claims = text("claims.json");
  const lw = JSON.parse(text(".proofledger/last_written.json"));
  const h = { "x-ratelimit-remaining": "50", "x-ratelimit-limit": "60", "x-ratelimit-reset": "1795168800" };
  return {
    responses: {
      "GET /repos/asha-dev/portfolio/pulls?state=open": { status: 200, headers: h, body: [] },
      "GET /repos/asha-dev/portfolio/contents/README.md": { status: 200, headers: h, body: { name: "README.md", path: "README.md", sha: blobSha(readme), text: readme } },
      "GET /repos/asha-dev/portfolio/contents/claims.json": { status: 200, headers: h, body: { name: "claims.json", path: "claims.json", sha: blobSha(claims), json: JSON.parse(claims) } },
      "GET /repos/asha-dev/portfolio/contents/.proofledger/last_written.json": { status: 200, headers: h, body: { name: "last_written.json", path: ".proofledger/last_written.json", sha: "1".repeat(40), encoding: "base64", content: encodeBase64Utf8(JSON.stringify(lw)) } },
    },
  };
}

test("after the pull request is merged, the same claim set is not proposed again (the key is in last_written.json)", async () => {
  const w1 = makeWorld(["f05_inventory_api.json", "f10_portfolio_clean.json"]);
  const input = { ...PORTFOLIO_INPUT, target: "asha-dev/inventory-api" };
  await run(w1, input);
  const w2 = makeWorld(["f05_inventory_api.json", "f10_portfolio_clean.json"], true, undefined, [mergedPortfolio(w1.fx.writes)]);
  const r2 = await run(w2, input);
  assert.equal(r2.plan?.mode, "no_change");
  assert.equal(r2.plan?.already_merged, true);
  assert.equal(w2.fx.writes.length, 0);
  assert.equal(r2.portfolio?.edited_by_hand, false, "the merged file equals what the bot wrote: not a hand edit");
});

test("after a merge a different claim set updates the files that already exist (with their blob ids) and keeps the earlier claims", async () => {
  const w1 = makeWorld(["f05_inventory_api.json", "f10_portfolio_clean.json"]);
  await run(w1, { ...PORTFOLIO_INPUT, target: "asha-dev/inventory-api" });
  const w2 = makeWorld(["f05_inventory_api.json", "f01_tested_ci_repo.json", "f10_portfolio_clean.json"], true, undefined, [mergedPortfolio(w1.fx.writes)]);
  const r2 = await run(w2, { ...PORTFOLIO_INPUT, target: "asha-dev/tiny-parser" });
  assert.equal(r2.plan?.mode, "create");
  const puts = w2.fx.writes.filter((x) => x.method === "PUT");
  assert.equal(puts.length, 3);
  assert.ok(puts.every((x) => !!x.body.sha), "an existing file must be updated with its blob id (the fake answers 422 otherwise)");
  const claims = JSON.parse(decodeBase64Utf8(puts.find((x) => x.path.endsWith("claims.json"))!.body.content));
  assert.deepEqual(claims.claims.map((c: any) => c.id).sort(), ["go@asha-dev/inventory-api", "python@asha-dev/tiny-parser"]);
  const readme = decodeBase64Utf8(puts.find((x) => x.path.endsWith("README.md"))!.body.content);
  assert.match(readme, /go\*\* \(proven\)/);
  assert.match(readme, /python\*\* \(proven\)/);
});

test("a second target while a pull request is open updates that pull request and drops nothing of the first", async () => {
  const w = makeWorld(["f05_inventory_api.json", "f01_tested_ci_repo.json", "f10_portfolio_clean.json"]);
  await run(w, { ...PORTFOLIO_INPUT, target: "asha-dev/inventory-api" });
  const r2 = await run(makeWorld([], true, w.fx), { ...PORTFOLIO_INPUT, target: "asha-dev/tiny-parser" });
  assert.equal(r2.plan?.mode, "update_existing");
  assert.equal(r2.gate.gate, "publish_to_draft", "a claim of another repository in the open pull request is not 'contradicted'");
  assert.equal(w.fx.writes.filter((x) => x.method === "POST" && x.path.endsWith("/pulls")).length, 1);
  const lastClaims = [...w.fx.writes].reverse().find((x) => x.method === "PUT" && x.path.endsWith("/claims.json"))!;
  assert.deepEqual(JSON.parse(decodeBase64Utf8((lastClaims.body as any).content)).claims.map((c: any) => c.id).sort(), ["go@asha-dev/inventory-api", "python@asha-dev/tiny-parser"]);
  const lastReadme = [...w.fx.writes].reverse().find((x) => x.method === "PUT" && x.path.endsWith("/README.md"))!;
  assert.match(decodeBase64Utf8((lastReadme.body as any).content), /inventory-api/);
});

test("a withdrawal pull request keeps the live claims of the owner in the README section", async () => {
  const w = makeWorld(["f11_readme_claim_not_author.json"]);
  const r = await run(w, { ...PORTFOLIO_INPUT, target: "asha-dev/task-scheduler" });
  assert.equal(r.gate.gate, "withdraw_claim");
  const readme = decodeBase64Utf8(w.fx.writes.find((x) => x.method === "PUT" && x.path.endsWith("/README.md"))!.body.content);
  assert.match(readme, /~~c-1~~/);
});

test("the fake GitHub rejects what the real one rejects: update without a blob id (422) and a stale one (409)", async () => {
  const w = makeWorld(["f10_portfolio_clean.json"]);
  const put = (sha?: string) => w.fx.transport({ method: "PUT", path: "/repos/asha-dev/portfolio/contents/README.md", body: { message: "m", content: encodeBase64Utf8("x"), branch: "b", ...(sha ? { sha } : {}) }, token: "t" });
  assert.equal((await put()).status, 422);
  assert.equal((await put("0".repeat(40))).status, 409);
  assert.equal((await put("56042c0c9de605f7987b7cb28d31bb5562bca324")).status, 201);
});

test("audit: a bullet whose repo is not authored by the account is unbacked even if every word matches", async () => {
  const w = makeWorld(["f11_readme_claim_not_author.json"]);
  const r = await run(w, { action: "audit", target: "asha-dev/task-scheduler", signed_in_owner: "asha-dev", cv_bullets: ["Built a task scheduler in Python with tests"], apply: false });
  assert.equal(r.bullets[0]!.verdict, "unbacked");
});

test("bullets split into checkable parts", () => {
  const p = parseBullet("- Implemented a Go rate limiter handling 10k requests per second");
  assert.deepEqual(p.parts.map((x) => x.kind).sort(), ["authorship", "language", "metric", "term"]);
  assert.equal(p.parts.find((x) => x.kind === "term")!.text, "rate limiter");
});

test("README merge keeps the text outside the markers", () => {
  const section = `${START}\nnew\n${END}\n`;
  assert.equal(mergeReadme(`# Hi\n\nmine\n\n${START}\nold\n${END}\n\ntail\n`, section), `# Hi\n\nmine\n\n${START}\nnew\n${END}\n\ntail\n`);
  assert.match(mergeReadme("# Hi\n", section), /# Hi\n\n<!-- proofledger:start -->/);
});

test("the page bundle exists, runs in a browser (no node: modules) and says what is safe", () => {
  const js = join(root, "web/app.js");
  const html = join(root, "web/index.html");
  assert.ok(existsSync(js) && existsSync(html), "run npm run build first");
  const bundle = readFileSync(js, "utf8");
  assert.ok(!/from "node:|require\("node:/.test(bundle), "node built-ins in the page bundle");
  const page = readFileSync(html, "utf8");
  assert.match(page, /Nothing is written to GitHub/);
  assert.match(page, /Start here/);
});
