// Repository shapes the fixed cases do not have: an empty repository and a repository with no code language.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { RunResult } from "../src/proofledger/run";
import { portfolioFile, repoFile } from "./fake_repo";
import { makeWorld, run } from "./harness";

const owner = { login: "mia-codes", id: 7001 };
const mine = (n: number, msg = "change") => Array.from({ length: n }, (_, i) => ({ id: owner.id, login: owner.login, msg: `${msg} ${i + 1}` }));

async function scan(repo: Parameters<typeof repoFile>[0]): Promise<RunResult> {
  const w = makeWorld([], true, undefined, [repoFile(repo), portfolioFile(owner.login)]);
  return run(w, { action: "scan", target: `${owner.login}/${repo.repo}`, signed_in_owner: null, cv_bullets: [], apply: false });
}

test("an empty repository (409) is unknown, not not_author: there are no commits to attribute or to blame", async () => {
  const r = await scan({ owner, repo: "fresh", commits: [], empty: true });
  const a = r.scan!.repos[0]!.authorship!;
  assert.equal(r.d1.outcome, "unknown");
  assert.equal(a.rule, "D1-empty-repository");
  assert.equal(a.counts.seen, 0);
  assert.equal(r.claims.length, 0);
  assert.equal(r.partial, false, "a 409 on an empty repository is an answer, not a failure");
  assert.equal(r.gate.gate, "ask_owner");
  assert.ok(r.asks.some((x) => /empty/i.test(x.text)), "the owner is told the repository is empty");
  assert.ok(!r.asks.some((x) => /lookalike|unverified_trailer|stale_pr/.test(x.kind)), "no authorship question is raised");
  assert.equal(r.writes.planned.length, 0);
});

test("a repository with commits by other accounts only is still not_author (the empty rule does not leak)", async () => {
  const r = await scan({ owner, repo: "theirs", commits: [{ id: 9001, login: "other-dev", msg: "x" }, { id: 9001, login: "other-dev", msg: "y" }], languages: { Go: 100 } });
  assert.equal(r.d1.outcome, "not_author");
});

test("a repository with no code language and only prose files becomes a documentation claim, weak, with the file paths", async () => {
  const r = await scan({
    owner,
    repo: "study-notes",
    commits: mine(11, "Chapter notes"),
    languages: {},
    root: [{ name: "README.md", type: "file" }, { name: "LICENSE", type: "file" }, { name: "notes", type: "dir" }, { name: "chapters", type: "dir" }],
    dirs: { notes: ["week1.md", "week2.md"], chapters: ["ch1.md", "diagram.png"] },
  });
  assert.equal(r.claims.length, 1, "the repository is not skipped because the language list is empty");
  const c = r.claims[0]!;
  assert.equal(c.id, "documentation@mia-codes/study-notes");
  assert.equal(c.strength, "weak");
  assert.equal(c.rule.id, "S3-authored-commits-only");
  const docs = c.evidence.filter((e) => (e.type as string) === "docs").map((e) => e.label);
  assert.deepEqual(docs.sort(), ["README.md", "chapters/ch1.md", "notes/week1.md", "notes/week2.md"]);
  assert.equal(c.evidence.filter((e) => e.type === "commit").length, 11);
  assert.match(c.text, /documentation/i);
  assert.doesNotMatch(c.text, /\b(code|software|engineering|system|project)\b/i, "a notes repository is not a claim of code or engineering");
  assert.equal(r.gate.gate, "publish_to_draft");
});

test("no language and no prose file (only a licence): the claim keeps the general topic and lists no documents", async () => {
  const r = await scan({ owner, repo: "blank", commits: mine(2), languages: {}, root: [{ name: "LICENSE", type: "file" }, { name: "logo.png", type: "file" }] });
  const c = r.claims[0]!;
  assert.equal(c.topic, "general");
  assert.equal(c.evidence.filter((e) => (e.type as string) === "docs").length, 0);
});

test("a repository with a code language is never a documentation claim, even if it has Markdown files", async () => {
  const r = await scan({ owner, repo: "tool", commits: mine(3), languages: { Python: 900 }, root: [{ name: "README.md", type: "file" }, { name: "main.py", type: "file" }] });
  assert.equal(r.claims[0]!.topic, "python");
});
