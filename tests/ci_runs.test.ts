// CI runs: a run counts as CI evidence only when it belongs to a workflow file that exists in the repository.
// Origin: a real public account (octocat/Spoon-Knife, 2026-11-28) gave a claim that listed five CI runs as evidence
// and, in the same claim, "not found: no CI runs found (looked up actions/runs -> 200, 22 runs)". The runs were GitHub
// Pages builds: they have no workflow file in the repository. The records below are fictional, in the real API's shape.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { RunResult } from "../src/proofledger/run";
import { portfolioFile, repoFile, type FakeRun } from "./fake_repo";
import { makeWorld, run } from "./harness";

const owner = { login: "mia-codes", id: 7001 };
const mine = (n: number) => Array.from({ length: n }, (_, i) => ({ id: owner.id, login: owner.login, msg: `change ${i + 1}` }));
const pages = (n: number, conclusion = "success"): FakeRun[] =>
  Array.from({ length: n }, (_, i) => ({ id: 9000 + i, name: "pages build and deployment", conclusion, created_at: `2026-10-${String(10 + (i % 18)).padStart(2, "0")}T10:00:00Z`, path: "dynamic/pages/pages-build-deployment", event: "dynamic" }));

async function scan(repo: Parameters<typeof repoFile>[0]): Promise<RunResult> {
  const w = makeWorld([], true, undefined, [repoFile(repo), portfolioFile(owner.login)]);
  return run(w, { action: "scan", target: `${owner.login}/${repo.repo}`, signed_in_owner: null, cv_bullets: [], apply: false });
}

/** A claim must never list CI runs as evidence and also say none were found. */
function noContradiction(r: RunResult): void {
  for (const c of r.claims) {
    const lists = c.evidence.some((e) => e.type === "ci_run");
    const denies = c.absent.some((a) => /no CI runs found/.test(a));
    assert.ok(!(lists && denies), `${c.id} lists CI runs as evidence and says "no CI runs found"`);
  }
}

test("runs of GitHub Pages builds (no workflow file) are not CI evidence, and the claim says so in one consistent sentence", async () => {
  const r = await scan({ owner, repo: "spoon", commits: mine(3), languages: { HTML: 800 }, root: [{ name: "index.html", type: "file" }], runs: pages(22) });
  const c = r.claims[0]!;
  assert.equal(c.evidence.filter((e) => e.type === "ci_run").length, 0, "Pages builds must not be listed as CI runs");
  assert.equal(c.strength, "weak");
  noContradiction(r);
  const line = c.absent.find((a) => /22/.test(a));
  assert.ok(line, `no absent line names the 22 runs: ${JSON.stringify(c.absent)}`);
  assert.match(line!, /no workflow file/i);
  assert.match(line!, /pages build and deployment/);
  assert.match(line!, /not counted/i);
});

test("the newest run is the Pages build, the newest run of the repository's own workflow is the one that counts", async () => {
  const runs: FakeRun[] = [
    { id: 1, name: "ci", conclusion: "success", created_at: "2026-10-01T10:00:00Z", path: ".github/workflows/ci.yml", event: "push" },
    { id: 2, name: "pages build and deployment", conclusion: "failure", created_at: "2026-10-20T10:00:00Z", path: "dynamic/pages/pages-build-deployment", event: "dynamic" },
  ];
  const r = await scan({ owner, repo: "site", commits: mine(4), languages: { Python: 900 }, root: [{ name: "tests", type: "dir" }, { name: ".github", type: "dir" }], tests: ["tests/test_a.py"], workflows: [".github/workflows/ci.yml"], runs });
  const c = r.claims[0]!;
  assert.equal(c.strength, "proven", "the Pages failure is not a CI failure");
  assert.deepEqual(c.evidence.filter((e) => e.type === "ci_run").map((e) => e.ref), ["1"]);
  assert.ok(c.absent.some((a) => /1 run/.test(a) && /no workflow file/.test(a)), `the uncounted run is named: ${JSON.stringify(c.absent)}`);
  noContradiction(r);
});

test("a run whose workflow file was deleted is not counted either", async () => {
  const runs: FakeRun[] = [
    { id: 1, name: "ci", conclusion: "success", created_at: "2026-10-01T10:00:00Z", path: ".github/workflows/old-ci.yml", event: "push" },
  ];
  const r = await scan({ owner, repo: "old", commits: mine(2), languages: { Go: 900 }, workflows: [".github/workflows/new.yml"], runs });
  const c = r.claims[0]!;
  assert.equal(c.evidence.filter((e) => e.type === "ci_run").length, 0);
  noContradiction(r);
});

test("old recordings without a path field keep working: every run belongs to the workflow that exists", async () => {
  const runs: FakeRun[] = [{ id: 5, name: "ci", conclusion: "success", created_at: "2026-10-01T10:00:00Z" }];
  const r = await scan({ owner, repo: "plain", commits: mine(2), languages: { Go: 900 }, root: [{ name: "tests", type: "dir" }], tests: ["tests/a_test.go"], workflows: [".github/workflows/ci.yml"], runs });
  const c = r.claims[0]!;
  assert.equal(c.strength, "proven");
  assert.equal(c.evidence.filter((e) => e.type === "ci_run").length, 1);
});

test("no workflow file and no run at all still says both, as before", async () => {
  const r = await scan({ owner, repo: "bare", commits: mine(2), languages: { Go: 900 } });
  const c = r.claims[0]!;
  assert.ok(c.absent.some((a) => /no CI workflow found/.test(a)));
  assert.ok(c.absent.some((a) => /no CI runs found/.test(a)));
  noContradiction(r);
});
