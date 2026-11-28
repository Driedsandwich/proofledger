// D4 audit of CV bullets, beyond the fixed cases: a figure needs a measurement (a commit message that repeats it is
// the owner's own text, not a measurement), and a bullet whose main verb is an outcome ("reduced", "improved") or a
// role ("led", "managed") is not backed by the fact that the things it names exist in the repository.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { BulletVerdict } from "../src/proofledger/types";
import { repoFile, type FakeRepo } from "./fake_repo";
import { makeWorld, run } from "./harness";

const owner = { login: "mia-codes", id: 7001 };
const shards = Array.from({ length: 14 }, (_, i) => ({ id: owner.id, login: owner.login, msg: `Index shard ${i + 1}` }));
const base = (over: Partial<FakeRepo> = {}): FakeRepo => ({
  owner,
  repo: "index-forge",
  commits: [...shards, { id: owner.id, login: owner.login, msg: "Port indexer to Rust, ~10x faster on my laptop" }],
  languages: { Rust: 52100 },
  root: [{ name: "src", type: "dir" }, { name: "tests", type: "dir" }, { name: ".github", type: "dir" }],
  tests: ["tests/query_test.rs"],
  workflows: [".github/workflows/ci.yml"],
  runs: [{ id: 1, name: "ci", conclusion: "success", created_at: "2026-10-06T12:00:00Z", path: ".github/workflows/ci.yml", event: "push" }],
  ...over,
});

async function audit(bullets: string[], repo: FakeRepo = base()): Promise<BulletVerdict[]> {
  const w = makeWorld([], true, undefined, [repoFile(repo)]);
  const r = await run(w, { action: "audit", target: `${owner.login}/${repo.repo}`, signed_in_owner: null, cv_bullets: bullets, apply: false });
  return r.bullets;
}
const byVerb = (vs: BulletVerdict[], verb: string) => vs.find((v) => v.verb === verb)!;
const unverifiedParts = (v: BulletVerdict) => v.unverifiable.map((u) => u.part).join(" | ");

test("a figure is not backed because a commit message repeats it: that message is the owner's own text", async () => {
  const [v] = await audit(["Rewrote the search indexer in Rust, making queries 10x faster"]);
  assert.equal(v!.verdict, "partially_backed");
  assert.match(unverifiedParts(v!), /10x/);
  assert.ok(!v!.matched.some((m) => m.kind === "metric"), "10x must not be matched");
  assert.ok(v!.matched.some((m) => m.kind === "authorship"), "rewrote is an authorship verb");
  assert.ok(v!.unverifiable.some((u) => /commit message/.test(u.reason) && /not a measurement/.test(u.reason)), "the reason says why the commit message is not enough");
});

test("a rate figure with a unit is not backed by a commit message that repeats it", async () => {
  const repo = base({ repo: "limiter", languages: { Go: 9000 }, commits: [{ id: owner.id, login: owner.login, msg: "tune limiter for 10k requests per second" }, { id: owner.id, login: owner.login, msg: "limiter tests" }] });
  const [v] = await audit(["Implemented a Go rate limiter handling 10k requests per second"], repo);
  assert.equal(v!.verdict, "partially_backed");
  assert.match(unverifiedParts(v!), /10k requests per second/);
});

test("a benchmark folder is still taken as measurement evidence, and the report says the number itself is not checked", async () => {
  const repo = base({ root: [{ name: "src", type: "dir" }, { name: "bench", type: "dir" }, { name: "tests", type: "dir" }] });
  const [v] = await audit(["Rewrote the search indexer in Rust, making queries 10x faster"], repo);
  const m = v!.matched.find((x) => x.kind === "metric");
  assert.ok(m, "10x matched through the benchmark folder");
  assert.match(m!.note ?? "", /not checked/);
});

test("an outcome verb with a figure and no measurement is unbacked, whatever nouns the repository contains", async () => {
  const [v] = await audit(["Reduced CI time by 80% through caching"]);
  assert.equal(v!.verdict, "unbacked");
  assert.match(unverifiedParts(v!), /80%/);
  assert.ok(v!.unverifiable.some((u) => /Reduced/.test(u.part) && /outcome/.test(u.reason)));
  assert.match(v!.reason, /main claim/);
});

test("an outcome without any figure (improved retention) is unbacked", async () => {
  const [v] = await audit(["Improved user retention"]);
  assert.equal(v!.verdict, "unbacked");
});

test("an outcome verb with a measurement folder is not unbacked just for the verb", async () => {
  const repo = base({ root: [{ name: "src", type: "dir" }, { name: "benchmarks", type: "dir" }] });
  const [v] = await audit(["Reduced query latency by 40%"], repo);
  assert.notEqual(v!.verdict, "unbacked");
  assert.ok(v!.matched.some((m) => m.kind === "outcome"));
});

test("a role (led a team) is unbacked and the reason says what the commit records do show", async () => {
  for (const b of ["Led a team of five contributors on the project", "Led a team of 5 engineers", "Managed a group of developers"]) {
    const [v] = await audit([b]);
    assert.equal(v!.verdict, "unbacked", b);
    assert.ok(v!.unverifiable.some((u) => /commit records/.test(u.reason) && /1 account/.test(u.reason)), `${b}: ${JSON.stringify(v!.unverifiable)}`);
  }
});

test("a bullet the commits do back is still backed", async () => {
  const vs = await audit(["Wrote unit tests for the indexer", "Built a Rust indexer with unit tests"]);
  assert.equal(vs[0]!.verdict, "backed");
  assert.equal(vs[1]!.verdict, "backed");
});

test("'set up', 'rewrote' and 'ported' are authorship verbs; the particle 'up' is not a thing to look up", async () => {
  const [v] = await audit(["Set up GitHub Actions to run the test suite on every push"]);
  assert.ok(v!.matched.some((m) => m.kind === "authorship"), JSON.stringify(v!.matched.map((m) => m.kind)));
  assert.doesNotMatch(unverifiedParts(v!), /\bup\b/);
  for (const b of ["Ported the indexer to Rust", "Refactored the indexer"]) {
    const [x] = await audit([b]);
    assert.ok(x!.matched.some((m) => m.kind === "authorship"), b);
  }
});

test("a generic category word (library, package, module) is not something the commits must mention", async () => {
  const repo = base({ repo: "geo-lookup", languages: { Python: 33000 }, commits: [{ id: owner.id, login: owner.login, msg: "Geocoder module 1" }, { id: owner.id, login: owner.login, msg: "Geocoder module 2" }] });
  const [v] = await audit(["Built a geocoding library in Python"], repo);
  assert.equal(v!.verdict, "backed", JSON.stringify(v!.unverifiable));
});

test("a descriptive word with no support (offline) is still named as not verified", async () => {
  const repo = base({ repo: "geo-lookup", languages: { Python: 33000 }, commits: [{ id: owner.id, login: owner.login, msg: "Geocoder module 1" }] });
  const [v] = await audit(["Built an offline geocoding library in Python"], repo);
  assert.equal(v!.verdict, "partially_backed");
  assert.match(unverifiedParts(v!), /offline/);
});

test("a bullet about a repository the account did not author is unbacked even when every word matches", async () => {
  const repo = base({ repo: "theirs", commits: [{ id: 9001, login: "other-dev", msg: "Index shard 1" }, { id: 9001, login: "other-dev", msg: "Index shard 2" }] });
  const [v] = await audit(["Wrote unit tests for the indexer"], repo);
  assert.equal(byVerb([v!], "Wrote").verdict, "unbacked");
});

// ---- an outcome or role verb is only unbacked when what it claims is out of the records' reach ----
const withCommits = (...msgs: string[]) => base({ commits: msgs.map((m) => ({ id: owner.id, login: owner.login, msg: m })) });

test("an outcome verb whose object the owner's commits changed is an act the commits show (no figure, no question)", async () => {
  const repo = withCommits("Improve error handling in the query path", "Index shard 1");
  const [v] = await audit(["Improved error handling in the indexer"], repo);
  assert.notEqual(v!.verdict, "unbacked", JSON.stringify(v!.unverifiable));
  assert.ok(v!.matched.some((m) => m.kind === "authorship"));
  assert.ok(!v!.unverifiable.some((u) => u.kind === "outcome"));
});

test("an outcome verb whose object appears in no commit of the owner stays unbacked", async () => {
  const repo = withCommits("Improve error handling in the query path", "Index shard 1");
  const [v] = await audit(["Improved user retention"], repo);
  assert.equal(v!.verdict, "unbacked");
});

test("an outcome verb with a figure is unbacked even when a commit mentions the object", async () => {
  const repo = withCommits("Improve query latency", "Index shard 1");
  const [v] = await audit(["Improved query latency by 40%"], repo);
  assert.equal(v!.verdict, "unbacked");
});

test("a role verb with no people in the bullet (led development of ...) is an act of the author, not a team claim", async () => {
  const [v] = await audit(["Led development of the indexer"]);
  assert.notEqual(v!.verdict, "unbacked", JSON.stringify(v!.unverifiable));
  assert.ok(!v!.unverifiable.some((u) => u.kind === "role"));
});

test("a role verb with people in the bullet is unbacked", async () => {
  for (const b of ["Led a team on the indexer", "Mentored two interns on the indexer", "Led a group of developers"]) {
    const [v] = await audit([b]);
    assert.equal(v!.verdict, "unbacked", b);
  }
});
