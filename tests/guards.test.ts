// Guards that had no test: what may be written while a question is open, a hand edit is never overwritten,
// what is said when a write stops, and which records may back a claim. All accounts and repositories are invented.
import { test } from "node:test";
import assert from "node:assert/strict";
import { GitHubClient } from "../src/github/client";
import type { FixtureFile } from "../src/github/fixture";
import { decideGate } from "../src/proofledger/gate";
import { primaryLanguage } from "../src/proofledger/claims";
import { END, START } from "../src/proofledger/portfolio";
import { fetchAccount } from "../src/proofledger/scan";
import type { RunInput } from "../src/proofledger/run";
import { portfolioFile, repoFile, type FakeCommit, type FakeRepo } from "./fake_repo";
import { makeWorld, run } from "./harness";

const owner = { login: "mia-codes", id: 7001 };
const mine = (n: number, msg = "change"): FakeCommit[] => Array.from({ length: n }, (_, i) => ({ id: owner.id, login: owner.login, msg: `${msg} ${i + 1}` }));
const other = (msg: string, login = "other-dev"): FakeCommit => ({ id: 9001, login, msg });
const tested: FakeRepo = { owner, repo: "tested", commits: mine(5), languages: { Python: 900 }, root: [{ name: "tests", type: "dir" }], tests: ["tests/test_a.py"] };
const target = `${owner.login}/tested`;
const world = (repo: FakeRepo, edit: (r: FixtureFile["responses"]) => void = () => {}) => {
  const files = [repoFile(repo), portfolioFile(owner.login)];
  edit(files[0]!.responses); edit(files[1]!.responses);
  return makeWorld([], true, undefined, files);
};
const write = (over: Partial<RunInput> = {}): RunInput => ({ action: "pr", target, signed_in_owner: owner.login, cv_bullets: [], apply: true, ...over });
const scan = (repo: string): RunInput => ({ action: "scan", target: repo, signed_in_owner: null, cv_bullets: [], apply: false });
const authorship = async (repo: FakeRepo) => (await run(world(repo), scan(`${owner.login}/${repo.repo}`))).scan!.repos[0]!.authorship!;

test("while a question to the owner is open nothing is planned, written or called published, even with apply on", async () => {
  const w = world(tested);
  const r = await run(w, write({ cv_bullets: ["Led a team of five contributors on the project"] }));
  assert.equal(r.gate.gate, "ask_owner");
  assert.equal(r.claims.length, 1, "there is a claim that could have been written");
  assert.equal(w.fx.writes.length, 0);
  assert.equal(r.plan, null);
  assert.deepEqual(r.published, []);
});

test("a gate that no row matches falls back to asking the owner", () => {
  const g = decideGate({ impact: "high", confidence: 1, flags: [] });
  assert.equal(g.gate, "ask_owner");
  assert.equal(g.policy_row, "G99-ask-owner-default");
});

test("without the bot's marker file, a person's commit after a bot commit on README.md is a hand edit and is not overwritten", async () => {
  const commit = (login: string, type: string) => ({ sha: "a".repeat(40), commit: { message: "Reword the intro" }, author: { login, id: 1, type } });
  const history = (body: unknown) => (r: FixtureFile["responses"]) => {
    const b = `GET /repos/${owner.login}/portfolio`;
    if (!r[b]) return;
    r[`${b}/contents/README.md`] = { status: 200, body: { name: "README.md", path: "README.md", sha: "3".repeat(40), text: `# Portfolio\n${START}\nmy own words\n${END}\n` } };
    r[`${b}/commits?path=README.md`] = { status: 200, body };
  };
  for (const bot of [commit("proofledger-app[bot]", "Bot"), commit("proofledger-app[bot]", "User")]) {
    const w = world(tested, history([commit(owner.login, "User"), bot]));
    const r = await run(w, write());
    assert.equal(r.portfolio!.edited_by_hand, true);
    assert.equal(r.gate.gate, "ask_owner");
    assert.equal(w.fx.writes.length, 0);
  }
  const untouched = await run(world(tested, history([commit("proofledger-app[bot]", "Bot"), commit(owner.login, "User")])), write());
  assert.equal(untouched.portfolio!.edited_by_hand, false, "the bot wrote last");
});

test("a branch left by a run that stopped halfway (422) is reused; any other refusal stops the run", async () => {
  const w = world(tested);
  const planned = await run(w, write({ apply: false }));
  await w.fx.transport({ method: "POST", path: `/repos/${owner.login}/portfolio/git/refs`, body: { ref: `refs/heads/${planned.plan!.branch}` } } as never);
  const r = await run(w, write());
  assert.equal(r.writes.outcome?.steps.find((s) => s.step === "create branch")?.status, 422);
  assert.equal(r.writes.outcome?.ok, true);
  assert.equal(w.fx.openPrs(`${owner.login}/portfolio`).length, 1);
});

/** the same world, with one kind of request refused by GitHub */
function refusing(w: ReturnType<typeof world>, method: string, path: RegExp, status: number) {
  const gh = new GitHubClient({ token: "test-token-not-a-secret", transport: async (q) => (q.method === method && path.test(q.path) ? { status, headers: {}, body: { message: "refused" } } : w.fx.transport(q)) });
  return { ...w, gh };
}

test("a refused branch or pull request is reported as a stopped write and is not entered in the ledger", async () => {
  for (const path of [/\/git\/refs$/, /\/pulls$/]) {
    const r = await run(refusing(world(tested), "POST", path, 403), write());
    assert.equal(r.writes.outcome?.ok, false);
    assert.match(r.writes.skipped_reason ?? "", /^write stopped: .*HTTP 403/);
    assert.equal(r.writes.ledger.length, 0);
  }
});

test("opening a pull request enters one line in the ledger; updating it in place reports its number and enters none", async () => {
  const w = world(tested);
  const first = await run(w, write());
  assert.deepEqual(first.published, [first.claims[0]!.id]);
  assert.deepEqual(first.writes.ledger.map((l) => l.status), ["committed"]);
  const number = first.writes.outcome!.pr_number;
  const open = w.fx.openPrs(`${owner.login}/portfolio`);
  const w2 = makeWorld([], true, undefined, [repoFile({ ...tested, commits: mine(6), tests: [], root: [] }), portfolioFile(owner.login), { responses: { [`GET /repos/${owner.login}/portfolio/pulls?state=open`]: { status: 200, body: open } } }]);
  const again = await run(w2, write());
  assert.equal(again.plan!.mode, "update_existing");
  assert.equal(again.writes.outcome?.ok, true);
  assert.equal(again.writes.outcome?.pr_number, number);
  assert.deepEqual(again.writes.ledger, []);
});

test("only a trailer that names the owner raises the unverified-trailer flag", async () => {
  const named = (trailer: string) => authorship({ owner, repo: "pair", languages: { Go: 9 }, commits: [other(`x\n\nCo-authored-by: ${trailer}`)] });
  assert.deepEqual((await named("Bob <bob@example.invalid>")).unverified_trailers, []);
  const byAddress = await named("M <mia.codes@example.invalid>");
  assert.equal(byAddress.unverified_trailers.length, 1);
  assert.equal(byAddress.outcome, "unknown");
  assert.equal(byAddress.confidence, 0.3, "the list was read, so this is low confidence and not zero");
});

test("a commit that only carries the owner's name is reported as a name, not as a trailer", async () => {
  const a = await authorship({ owner, repo: "nameonly", languages: { Go: 9 }, commits: [{ id: null, login: null, name: "mia-codes", msg: "x" }] });
  assert.equal(a.outcome, "unknown");
  assert.ok(a.notes.some((n) => /a name is not proof/.test(n)));
  assert.ok(!a.notes.some((n) => /A trailer names the owner/.test(n)));
});

test("confidence: a fully read list says so, and an empty repository is certain to be empty", async () => {
  const full = await authorship(tested);
  assert.deepEqual(full.confidence_reasons, ["the full commit list was read and every commit is linked to an account"]);
  assert.equal((await authorship({ owner, repo: "fresh", commits: [], empty: true })).confidence, 1);
});

test("a login two letters away from the owner's is raised as a lookalike; three letters away is not", async () => {
  const seen = async (login: string) => (await authorship({ owner, repo: "near", languages: { Go: 9 }, commits: [other("x", login)] })).lookalikes.length;
  assert.equal(await seen("mia-c0d3s"), 1);
  assert.equal(await seen("m1a-c0d3s"), 0);
});

test("an account that does not exist is told apart from a server error", async () => {
  const account = (status: number) => fetchAccount(new GitHubClient({ transport: async () => ({ status, headers: {}, body: {} }) }), "nobody");
  assert.equal((await account(404)).error, "no such GitHub account");
  assert.doesNotMatch((await account(500)).error ?? "", /no such/);
});

test("a scan without a sign-in is about the owner of the target", async () => {
  assert.equal((await run(world(tested), scan(target))).scan!.subject_source, "target_owner");
  assert.equal((await run(world(tested), write({ apply: false }))).scan!.subject_source, "signed_in");
});

test("with two repositories the language share is worked out for the claim's own language", async () => {
  const files = [repoFile(tested), repoFile({ owner, repo: "server", commits: mine(2), languages: { Go: 100 } }), portfolioFile(owner.login)];
  const list = ["tested", "server"].map((n) => ({ full_name: `${owner.login}/${n}`, fork: false, pushed_at: "2026-11-01T00:00:00Z" }));
  files.push({ responses: { [`GET /users/${owner.login}/repos?per_page=100`]: { status: 200, body: list } } });
  const r = await run(makeWorld([], true, undefined, files), scan(owner.login));
  const share = (id: string) => r.claims.find((c) => c.id === id)!.context.find((x) => /across the 2 repositories/.test(x)) ?? "";
  assert.match(share(`python@${target}`), /^Python is 900 of 1,000 bytes \(90%\)/);
  assert.match(share(`go@${owner.login}/server`), /^Go is 100 of 1,000 bytes \(10%\)/);
});

async function line(repo: FakeRepo, text: string, edit?: (r: FixtureFile["responses"]) => void) {
  const w = world(repo, edit);
  const r = await run(w, write({ action: "audit", target: `${owner.login}/${repo.repo}`, cv_bullets: [text], apply: false }));
  return { w, b: r.bullets[0]! };
}

test("a release published by someone else does not back the owner's release line", async () => {
  const release = (id: number) => (r: FixtureFile["responses"]) => {
    const k = `GET /repos/${target}/releases`;
    if (r[k]) r[k]!.body = [{ tag_name: "v1.0.0", html_url: "https://github.invalid/r", draft: false, author: { login: "someone", id }, published_at: "2026-10-01T00:00:00Z" }];
  };
  const parts = async (id: number) => (await line(tested, "Published a release of the Python tool", release(id))).b.matched.map((m) => m.kind);
  assert.ok((await parts(owner.id)).includes("release"));
  assert.ok(!(await parts(9001)).includes("release"));
});

test("a word is backed by up to three commits, and at most two folders are opened to look for files", async () => {
  const repo: FakeRepo = {
    owner, repo: "engine", languages: { Python: 900 }, commits: mine(5, "Rework tokenizer, scheduler and exporter"),
    root: ["tokenizer", "scheduler", "exporter"].map((name) => ({ name, type: "dir" as const })),
    dirs: { tokenizer: ["a.py"], scheduler: ["b.py"], exporter: ["c.py"] },
  };
  const one = await line(repo, "Wrote a tokenizer in Python");
  const term = one.b.matched.find((m) => m.kind === "term" && /tokenizer/i.test(m.part))!;
  assert.equal(term.evidence.filter((e) => e.type === "commit").length, 3);
  const three = await line(repo, "Wrote a tokenizer, a scheduler and an exporter in Python");
  const opened = three.w.fx.gets.filter((g) => /\/contents\/(tokenizer|scheduler|exporter)$/.test(g));
  assert.equal(opened.length, 2, JSON.stringify(three.w.fx.gets));
});

test("code sent through a fork is a code contribution; documentation is a documentation contribution", async () => {
  const id = async (msg: string) => (await run(world({ owner, repo: "gridkit", fork: { parent: "bigproj/gridkit" }, languages: { "C++": 9 }, commits: [other("core"), other("more"), other("tests"), { ...mine(1)[0]!, msg }] }), scan(`${owner.login}/gridkit`))).claims[0]!.id;
  assert.equal(await id("Speed up the grid solver"), "code-contribution@mia-codes/gridkit");
  assert.equal(await id("docs: fix typo in README"), "docs-contribution@mia-codes/gridkit");
});

test("one co-authored commit is written in the singular", async () => {
  const claim = async (n: number) => (await run(world({ owner, repo: "duo", languages: { Go: 9 }, commits: [other("a"), other("b"), other("c"), ...mine(n)] }), scan(`${owner.login}/duo`))).claims[0]!;
  const one = await claim(1);
  assert.match(one.text, /co-authored 1 commit\)/);
  assert.match(one.context.join("\n"), /authored 1 commit in /);
  assert.match((await claim(2)).context.join("\n"), /authored 2 commits in /);
});

test("primaryLanguage uses the fallback only when no language is reported", () => {
  assert.equal(primaryLanguage({}, "Go"), "Go");
  assert.equal(primaryLanguage({ Python: 1 }, "Go"), "Python");
});
