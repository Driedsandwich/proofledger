// "CI runs on every push / every pull request": the workflow's trigger section is what proves it, and only as far as
// it says. The words "push" or "pull_request" elsewhere in the file prove nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { FixtureFile } from "../src/github/fixture";
import type { BulletVerdict } from "../src/proofledger/types";
import { repoFile } from "./fake_repo";
import { makeWorld, run } from "./harness";

const owner = { login: "mia-codes", id: 7001 };
const path = ".github/workflows/ci.yml";
const PUSH = "Set up GitHub Actions on every push";
const PR = "Set up GitHub Actions on every pull request";

async function audit(yaml: string, bullet: string, workflows = [path]): Promise<BulletVerdict> {
  const repo = repoFile({ owner, repo: "parser", commits: [{ ...owner, msg: "Add workflow" }], workflows });
  const file: FixtureFile = { responses: { [`GET /repos/mia-codes/parser/contents/${path}`]: { status: 200, body: { text: yaml } } } };
  const w = makeWorld([], true, undefined, [repo, file]);
  const r = await run(w, { action: "audit", target: "mia-codes/parser", signed_in_owner: null, cv_bullets: [bullet], apply: false });
  return r.bullets[0]!;
}

const steps = "jobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n";
const wf = (on: string) => `name: ci\n${on}\n${steps}`;

async function backs(yaml: string, bullet: string) {
  const v = await audit(yaml, bullet);
  assert.ok(v.matched.some((m) => m.kind === "ci_trigger"), `${bullet}\n${yaml}\n${JSON.stringify(v.unverifiable)}`);
  assert.ok(!v.unverifiable.some((u) => u.kind === "ci_trigger"));
}
async function refuses(yaml: string, bullet: string, reason?: RegExp) {
  const v = await audit(yaml, bullet);
  assert.ok(!v.matched.some((m) => m.kind === "ci_trigger"), `${bullet}\n${yaml}`);
  const u = v.unverifiable.find((x) => x.kind === "ci_trigger");
  assert.ok(u, `${bullet}: ${JSON.stringify(v)}`);
  assert.notEqual(v.verdict, "backed");
  if (reason) assert.match(u!.reason, reason);
}

// ---- the rows of the table ----
test("push with no conditions backs 'every push' only", async () => {
  await backs(wf("on:\n  push:"), PUSH);
  await refuses(wf("on:\n  push:"), PR);
});

test("pull_request with no conditions backs 'every pull request' only", async () => {
  await backs(wf("on:\n  pull_request:"), PR);
  await refuses(wf("on:\n  pull_request:"), PUSH);
});

test("both push and pull_request back both", async () => {
  const yaml = wf("on: [push, pull_request]");
  await backs(yaml, PUSH);
  await backs(yaml, PR);
});

test("only push does not back 'every pull request'", async () => {
  await refuses(wf("on: push"), PR, /pull_request/);
});

test("push limited to main does not back 'every push'", async () => {
  await refuses(wf("on:\n  push:\n    branches: [main]"), PUSH, /branches/);
});

test("only workflow_dispatch backs neither", async () => {
  await refuses(wf("on: workflow_dispatch"), PUSH);
  await refuses(wf("on: workflow_dispatch"), PR);
});

test("a workflow_dispatch input named pull_request backs neither", async () => {
  const yaml = wf("on:\n  workflow_dispatch:\n    inputs:\n      pull_request:\n        description: number to build\n      push:\n        type: boolean");
  await refuses(yaml, PUSH);
  await refuses(yaml, PR);
});

// ---- ordinary variants ----
test("other ways of writing an unconditional trigger are read", async () => {
  for (const on of [
    "on:\n  - push\n  - pull_request",
    "on:\n- push\n- pull_request",
    '"on":\n  push: {}\n  pull_request: null',
    "'on': [ 'push', \"pull_request\" ] # both",
    "on: [\n  push,\n  pull_request,\n]",
    "on:\n  schedule:\n  - cron: '0 0 * * *'\n  push:\n  pull_request:",
    "on:\r\n  # comment\r\n  push: # all\r\n\r\n  pull_request: ~\r",
  ]) {
    await backs(wf(on), PUSH);
    await backs(wf(on), PR);
  }
  await backs(`jobs:\n  a:\n    runs-on: x\non:\n  push:\n`, PUSH);
});

test("every kind of filter keeps 'every' from being backed", async () => {
  for (const on of [
    "on:\n  push:\n    branches:\n      - main",
    "on:\n  push:\n    branches:\n    - main",
    "on:\n  push:\n    branches-ignore: [wip]",
    "on:\n  push:\n    paths: ['src/**']",
    "on:\n  push:\n    paths-ignore:\n      - docs/**",
    "on:\n  push:\n    tags: ['v*']",
    "on:\n  push: { branches: [main] }",
    'on:\n  push: { "branches": [main] }',
    'on:\n  push:\n    "branches": [main]',
    "on:\n  push:\n    <<: *filters",
    "on: { push: { branches: [main] } }",
  ])
    await refuses(wf(on), PUSH);
  for (const on of ["on:\n  pull_request:\n    branches: [main]", "on:\n  pull_request:\n    types: [opened]", "on:\n  pull_request:\n    types:\n      - closed"])
    await refuses(wf(on), PR);
});

test("pull_request types that keep the three default activities still run on every pull request", async () => {
  await backs(wf("on:\n  pull_request:\n    types: [opened, synchronize, reopened, ready_for_review]"), PR);
  await backs(wf("on:\n  pull_request:\n    types:\n    - opened\n    - synchronize\n    - reopened"), PR);
});

test("pull_request_target and the word push in steps or names are not the trigger", async () => {
  await refuses(wf("on: pull_request_target"), PR);
  await refuses(`name: push image\non: workflow_dispatch\njobs:\n  a:\n    steps:\n      - run: git push\n`, PUSH);
});

test("'on push' without 'every' is backed by a branch filter, not by a tag-only push", async () => {
  const bullet = "Set up GitHub Actions on push";
  await backs(wf("on:\n  push:\n    branches: [main]"), bullet);
  await refuses(wf("on:\n  push:\n    tags: ['v*']"), bullet, /tags/);
});

test("a claim of both needs both, and plain 'on pull requests' is a pull request claim", async () => {
  for (const b of ["Set up GitHub Actions on every push and pull request", "Set up GitHub Actions on push and pull requests"]) {
    await backs(wf("on: [push, pull_request]"), b);
    await refuses(wf("on: push"), b, /pull_request/);
    await refuses(wf("on: pull_request"), b, /push/);
  }
  await refuses(wf("on: push"), "Set up GitHub Actions on pull requests", /pull_request/);
});

test("'on pushes' is read like 'on push', and a merge request is not a push", async () => {
  await backs(wf("on: [push, pull_request]"), "Set up GitHub Actions on pushes and pull requests");
  await refuses(wf("on: push"), "Set up GitHub Actions on pushes and pull requests");
  const v = await audit(wf("on: push"), "Set up GitHub Actions on every merge request");
  assert.ok(!v.matched.some((m) => m.kind === "ci_trigger"), JSON.stringify(v.matched));
});

test("'every commit' is not shown by a push trigger; 'every merge' is, when push has no filter", async () => {
  await refuses(wf("on: push"), "Set up GitHub Actions on every commit", /once per push/);
  await backs(wf("on: push"), "Set up GitHub Actions on every merge");
  await refuses(wf("on:\n  push:\n    branches: [main]"), "Set up GitHub Actions on every merge");
});

test("when every job has an if: condition the trigger alone proves nothing", async () => {
  const guarded = "on: push\njobs:\n  test:\n    if: github.ref == 'refs/heads/main'\n    runs-on: x\n";
  await refuses(guarded, PUSH, /if:/);
  await backs(`${guarded}  lint:\n    runs-on: x\n    steps:\n      - if: always()\n        run: lint\n`, PUSH);
});

test("a trigger section that cannot be read is not backed", async () => {
  await refuses(`name: ci\n${steps}`, PUSH, /could not/);
  await refuses(wf("on: *triggers"), PUSH, /could not/);
});

test("the reason says when other workflow files were not checked", async () => {
  const v = await audit(wf("on: workflow_dispatch"), PUSH, [path, ".github/workflows/release.yml"]);
  assert.match(v.unverifiable.find((u) => u.kind === "ci_trigger")!.reason, /1 other workflow file\(s\) were not checked/);
});
