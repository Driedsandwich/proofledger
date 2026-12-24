// What may be written to the portfolio, and what is said when the API limit is reached. All accounts are invented.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryBackend } from "../src/core/backend";
import { GitHubClient, type Transport } from "../src/github/client";
import { FixtureGitHub, type FixtureFile } from "../src/github/fixture";
import { runAction } from "../src/proofledger/run";
import { portfolioFile, repoFile, type FakeRepo } from "./fake_repo";

const ME = { login: "asha-dev", id: 1001 }, NOW = "2026-11-28T09:00:00Z", RESET = "1795168800", RESET_ISO = new Date(Number(RESET) * 1000).toISOString();
const H = { "x-ratelimit-remaining": "50", "x-ratelimit-limit": "60", "x-ratelimit-reset": RESET };
const ok = (body: unknown) => ({ status: 200, headers: H, body });
const mine = (n: number) => Array.from({ length: n }, (_, i) => ({ ...ME, msg: `work ${i}` }));
const repo = (name: string, over: Partial<FakeRepo> = {}): FakeRepo => ({ owner: ME, repo: name, commits: mine(2), languages: { TypeScript: 5 }, ...over });
const list = (rs: { name: string; fork?: boolean; pushed: string }[]): FixtureFile => ({ responses: { [`GET /users/${ME.login}/repos?per_page=100`]: ok(rs.map((r) => ({ name: r.name, full_name: `${ME.login}/${r.name}`, fork: !!r.fork, pushed_at: r.pushed }))) } }) as FixtureFile;
const scan = (t: Transport, target = ME.login) => runAction({ action: "scan", target, signed_in_owner: null, cv_bullets: [], apply: false }, { gh: new GitHubClient({ transport: t }), now: NOW, backend: new MemoryBackend() });
const pr = (t: Transport, target: string, over: { apply: boolean; shown_plan?: string }) => runAction({ action: "pr", target, signed_in_owner: ME.login, cv_bullets: [], ...over }, { gh: new GitHubClient({ transport: t, token: "tok" }), now: NOW, backend: new MemoryBackend() });
const openPr = (t: Transport) => pr(t, `${ME.login}/r0`, { apply: true });
function portfolioWithPr(user: string, head: string): FixtureFile {
  const p = portfolioFile(ME.login);
  p.responses[`GET /repos/${ME.login}/portfolio/pulls?state=open`] = ok([{ number: 1, title: "my notes", state: "open", user: { login: user, type: "User" }, head: { ref: head }, base: { ref: "main" }, body: "written by a person", draft: false, html_url: `https://github.invalid/${ME.login}/portfolio/pull/1` }]);
  return p;
}

test("only the plan the person confirmed is written; a different one writes nothing", async () => {
  const world = () => new FixtureGitHub([repoFile(repo("r0")), repoFile(repo("r1", { commits: mine(3), tests: ["tests/a.test.ts"] })), portfolioFile(ME.login)]);
  const shown = (await pr(world().transport, "asha-dev/r0", { apply: false })).plan!.fingerprint;
  const other = world();
  const r = await pr(other.transport, "asha-dev/r1", { apply: true, shown_plan: shown });
  assert.equal(other.writes.length, 0);
  assert.match(r.writes.skipped_reason ?? "", /changed since the plan was shown/);
  const lost = world(); // the same target, but one lookup fails between the plan and the click
  await pr(async (q) => (/\/languages$/.test(q.path) ? { status: 502, headers: {}, body: null, error: "bad gateway" } : lost.transport(q)), "asha-dev/r0", { apply: true, shown_plan: shown });
  assert.equal(lost.writes.length, 0);
  const same = world();
  assert.equal((await pr(same.transport, "asha-dev/r0", { apply: true, shown_plan: shown })).writes.outcome?.ok, true);
  assert.equal(same.openPrs(`${ME.login}/portfolio`).length, 1);
});

test("a pull request opened by another person is not rewritten", async () => {
  const fx = new FixtureGitHub([repoFile(repo("r0")), portfolioWithPr("mallory", "proofledger/my-notes")]);
  await openPr(fx.transport);
  assert.deepEqual(fx.writes.filter((w) => /\/pulls\/1$/.test(w.path)).map((w) => `${w.method} ${w.path}`), []);
});

test("when the list of pull requests could not be read, no second one is opened", async () => {
  const fx = new FixtureGitHub([repoFile(repo("r0")), portfolioWithPr(ME.login, "proofledger/claims-aaaa")]);
  await openPr(async (q) => (q.path.includes("/pulls?state=open") ? { status: 502, headers: {}, body: null, error: "bad gateway" } : fx.transport(q)));
  assert.equal(fx.openPrs(`${ME.login}/portfolio`).length, 1);
});

test("when a file of the portfolio could not be read, nothing is written over it", async () => {
  for (const file of ["README.md", "claims.json"]) {
    const fx = new FixtureGitHub([repoFile(repo("r0")), portfolioFile(ME.login)]);
    const r = await openPr(async (q) => (q.method === "GET" && q.path.endsWith(`/contents/${file}`) ? { status: 502, headers: {}, body: null, error: "bad gateway" } : fx.transport(q)));
    assert.equal(fx.writes.length, 0, file);
    assert.match(r.portfolio!.unreadable ?? "", new RegExp(file.replace(".", "\\.")));
  }
});

test("own repositories are read before forks, the most recently pushed first", async () => {
  const rs = Array.from({ length: 7 }, (_, i) => ({ name: `r${i}`, fork: i === 6, pushed: `2026-0${i + 1}-01T00:00:00Z` })); // r6 (a fork) is the newest, r0 the oldest
  const fx = new FixtureGitHub([...rs.map((r) => repoFile(repo(r.name, r.fork ? { fork: { parent: "up/stream" } } : {}))), list(rs)]);
  const x = await scan(fx.transport);
  assert.deepEqual(x.scan!.not_analysed.map((n) => n.repo), ["asha-dev/r6"]);
});

test("a limit hit inside the last repository still gives the reset time", async () => {
  const fx = new FixtureGitHub([repoFile(repo("r0")), list([{ name: "r0", pushed: "2026-01-01T00:00:00Z" }])]);
  const x = await scan(async (q) => (/\/releases/.test(q.path) ? { status: 403, headers: { ...H, "x-ratelimit-remaining": "0" }, body: { message: "API rate limit exceeded" } } : fx.transport(q)));
  assert.ok(x.partial);
  assert.ok(x.partial_reasons.join(" ").includes(RESET_ISO), x.partial_reasons.join(" | "));
});

test("a limit hit while checking a look-alike name is PARTIAL too", async () => {
  const fx = new FixtureGitHub([repoFile(repo("r0", { commits: [...mine(2), { id: 3002, login: "asha-dev1", msg: "x" }] }))]);
  let hit = false;
  const x = await scan(async (q) => (q.path === "/users/asha-dev1" ? ((hit = true), { status: 403, headers: { ...H, "x-ratelimit-remaining": "0" }, body: { message: "API rate limit exceeded" } }) : fx.transport(q)), "asha-dev/r0");
  assert.ok(hit, "the limit was reached");
  assert.ok(x.partial, "labelled complete");
});
