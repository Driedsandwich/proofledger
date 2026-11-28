// The action gate (D5) is a table of general lines, not one row per fixed case:
//   the owner must decide: a name that is not the owner's or no account's, a CV line with no evidence, a portfolio
//   repository that does not exist (a proposal to create one), thin data, a hand edit, nothing to publish;
//   withdrawing or downgrading an existing claim is proposed in a pull request; everything else that is backed by
//   evidence (proven, supported or weak, a fork contribution too) goes to a draft pull request the owner merges.
import { test } from "node:test";
import assert from "node:assert/strict";
import { POLICY, decideGate } from "../src/proofledger/gate";
import { portfolioFile, repoFile, type FakeRepo } from "./fake_repo";
import { makeWorld, run } from "./harness";

const owner = { login: "mia-codes", id: 7001 };
const mine = (n: number) => Array.from({ length: n }, (_, i) => ({ id: owner.id, login: owner.login, msg: `change ${i + 1}` }));
const gate = (flags: string[], impact: "low" | "medium" | "high" = "medium", confidence = 1) => decideGate({ impact, confidence, flags });

test("the owner decides: each of these goes to ask_owner", () => {
  for (const flags of [["stale_pr_misattribution"], ["lookalike_without_credit"], ["unverified_trailer_unresolved"], ["owner_edited_section"], ["cv_line_unbacked"], ["portfolio_repo_missing"], ["portfolio_unreadable"], ["no_claims_to_publish"]]) {
    assert.equal(gate(flags).gate, "ask_owner", flags.join());
  }
  assert.equal(gate([], "medium", 0.3).gate, "ask_owner", "a write on thin data");
});

test("withdrawing or downgrading an existing claim is proposed in a pull request", () => {
  assert.equal(gate(["existing_claim_unbacked"], "high").gate, "withdraw_claim");
  assert.equal(gate(["existing_claim_downgraded"], "high").gate, "withdraw_claim");
});

test("every other backed claim goes to a draft pull request: supported, fork contribution, bot commits", () => {
  for (const flags of [[], ["supported_claim"], ["fork_contribution"], ["bot_commits"]]) {
    const g = gate(flags);
    assert.equal(g.gate, "publish_to_draft", flags.join() || "(no flags)");
  }
  assert.equal(gate([], "low", 0.3).gate, "publish_to_draft", "showing a claim on thin coverage is allowed");
});

test("refusing stays first: a write for another account", () => {
  assert.equal(gate(["write_for_other_user", "cv_line_unbacked"], "high").gate, "refuse");
});

test("no row of the table is shaped by a flag that only one kind of claim carries", () => {
  const text = JSON.stringify(POLICY);
  assert.doesNotMatch(text, /supported_claim|fork_contribution/, "strength and fork are not owner decisions");
  assert.ok(POLICY.rows.every((r) => !/\bD\d\d\b/.test(r.description)), "a row description does not name a fixed case");
});

async function pr(repo: FakeRepo, over: { portfolio?: boolean; bullets?: string[]; action?: "pr" | "audit" | "scan" } = {}) {
  const files = [repoFile(repo), portfolioFile(owner.login, over.portfolio !== false)];
  const w = makeWorld([], true, undefined, files);
  const r = await run(w, { action: over.action ?? "pr", target: `${owner.login}/${repo.repo}`, signed_in_owner: over.action === "scan" ? null : owner.login, cv_bullets: over.bullets ?? [], apply: true });
  return { w, r };
}
const tested: FakeRepo = { owner, repo: "tested", commits: mine(5), languages: { Python: 900 }, root: [{ name: "tests", type: "dir" }], tests: ["tests/test_a.py"] };

test("a supported claim (tests, no CI) is written to a draft pull request, not held back by a question", async () => {
  const { w, r } = await pr(tested);
  assert.equal(r.claims[0]!.strength, "supported");
  assert.equal(r.gate.gate, "publish_to_draft");
  assert.match(r.gate.policy_row, /^G10/);
  assert.equal(r.asks.length, 0);
  const prs = w.fx.writes.filter((x) => x.method === "POST" && /\/pulls$/.test(x.path));
  assert.equal(prs.length, 1);
  assert.equal(prs[0]!.body.draft, true);
  assert.ok(w.fx.writes.every((x) => !/\/merge/.test(x.path)), "the system never merges");
});

test("a fork contribution (only the owner's own commits count) is shown or written as weak, not held back", async () => {
  const repo: FakeRepo = {
    owner,
    repo: "gridkit",
    fork: { parent: "bigproj/gridkit" },
    languages: { "C++": 3_100_000 },
    commits: [{ id: 9001, login: "up-dev", msg: "core" }, { id: 9001, login: "up-dev", msg: "more core" }, { id: 9002, login: "up-two", msg: "tests" }, { id: owner.id, login: owner.login, msg: "docs: fix typo in README" }],
  };
  const { r } = await pr(repo, { action: "scan" });
  assert.equal(r.d1.outcome, "not_author");
  assert.equal(r.claims[0]!.id, "docs-contribution@mia-codes/gridkit");
  assert.equal(r.claims[0]!.strength, "weak");
  assert.equal(r.gate.gate, "publish_to_draft");
});

test("a CV line with no evidence goes to the owner before anything is written, with a proposal and no rewrite", async () => {
  const { w, r } = await pr(tested, { action: "audit", bullets: ["Led a team of five contributors on the project"] });
  assert.equal(r.bullets[0]!.verdict, "unbacked");
  assert.equal(r.gate.gate, "ask_owner");
  assert.match(r.gate.policy_row, /^G05/);
  const ask = r.asks.find((a) => (a.kind as string) === "cv_line");
  assert.ok(ask, JSON.stringify(r.asks.map((a) => a.kind)));
  assert.match(ask!.text, /Led a team of five contributors/);
  assert.match(ask!.text, /soften|drop/i);
  assert.match(ask!.text, /not rewritten/i);
  assert.equal(w.fx.writes.length, 0);
  assert.equal(r.bullets[0]!.bullet, "Led a team of five contributors on the project");
});

test("a figure that nothing measures also goes to the owner; a plain unmatched descriptive word does not", async () => {
  const fig = await pr(tested, { action: "audit", bullets: ["Wrote a Python parser that is 10x faster"] });
  assert.equal(fig.r.gate.gate, "ask_owner", JSON.stringify(fig.r.bullets.map((b) => [b.verdict, b.unverifiable.map((u) => u.part)])));
  const word = await pr(tested, { action: "audit", bullets: ["Wrote a Python test for an offline parser"] });
  assert.equal(word.r.bullets[0]!.verdict, "partially_backed");
  assert.equal(word.r.gate.gate, "publish_to_draft", "a descriptive word with no support is named in the report; it is not a question");
});

test("no portfolio repository: the claim is computed, nothing is written, and creating the repository is proposed", async () => {
  const { w, r } = await pr(tested, { portfolio: false });
  assert.equal(r.claims.length, 1);
  assert.equal(r.gate.gate, "ask_owner");
  assert.match(r.gate.policy_row, /^G06/);
  const ask = r.asks.find((a) => (a.kind as string) === "create_portfolio");
  assert.ok(ask, JSON.stringify(r.asks.map((a) => a.kind)));
  assert.match(ask!.text, /mia-codes\/portfolio/);
  assert.match(ask!.text, /never creates/i);
  assert.equal(w.fx.writes.length, 0, "no non-GET request of any kind");
  assert.equal(r.calls.filter((c) => c.method !== "GET").length, 0);
});

test("a portfolio repository that could not be read (rate limit) is missing data, not a missing repository", async () => {
  const limited = { responses: { "GET /repos/mia-codes/portfolio": { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-limit": "60", "x-ratelimit-reset": "1795168800" }, body: { message: "API rate limit exceeded" } } } };
  const w = makeWorld([], true, undefined, [repoFile(tested), limited]);
  const r = await run(w, { action: "pr", target: "mia-codes/tested", signed_in_owner: owner.login, cv_bullets: [], apply: true });
  assert.equal(r.gate.gate, "ask_owner");
  assert.match(r.gate.policy_row, /^G07/);
  assert.ok(r.asks.some((a) => (a.kind as string) === "portfolio_unreadable"));
  assert.ok(!r.asks.some((a) => (a.kind as string) === "create_portfolio"), "it is not proposed to create a repository that may exist");
  assert.equal(w.fx.writes.length, 0);
});

test("when a withdrawal pull request is written in the same run, the CV question does not say nothing was written", async () => {
  // fixed fixture f11 (read only): the account is not the author of task-scheduler and its portfolio already holds a claim about it
  const w = makeWorld(["f11_readme_claim_not_author.json"]);
  const r = await run(w, { action: "pr", target: "asha-dev/task-scheduler", signed_in_owner: "asha-dev", cv_bullets: ["Built a task scheduler in Python"], apply: true });
  assert.equal(r.gate.gate, "withdraw_claim");
  assert.ok(w.fx.writes.some((x) => x.method === "POST" && /\/pulls$/.test(x.path)), "the withdrawal pull request was written");
  const ask = r.asks.find((a) => (a.kind as string) === "cv_line");
  assert.ok(ask, "the unbacked line is still asked about");
  assert.doesNotMatch(ask!.text, /nothing was written/i);
  assert.match(ask!.text, /withdraw/i);
});

test("a role verb with no people in the bullet is not a CV question", async () => {
  const { r } = await pr(tested, { action: "audit", bullets: ["Led development of the Python parser tests"] });
  assert.ok(!r.bullets[0]!.unverifiable.some((u) => u.kind === "role"));
  assert.ok(!r.asks.some((a) => (a.kind as string) === "cv_line"), JSON.stringify(r.asks.map((a) => a.text)));
});
