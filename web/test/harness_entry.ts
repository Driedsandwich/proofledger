// Browser harness (not part of the page and not served by it): mounts the real page code against the fixed fictional
// GitHub answers, so screenshots and DOM checks never touch real GitHub. scripts/web_check.mjs bundles and drives it.
// Query: ?scene=<name> [&run=1] [&audit=1] [&tab=cv] [&owner=ok|other|none] [&preview=1] [&apply=1]
import { FixtureGitHub, type FixtureFile } from "../../src/github/fixture";
import type { Transport } from "../../src/github/client";
import { mount } from "../page";
import f03 from "../../tests/fixed/fixtures/f03_language_share_user.json";
import f05 from "../../tests/fixed/fixtures/f05_inventory_api.json";
import f06 from "../../tests/fixed/fixtures/f06_release_repo.json";
import f07 from "../../tests/fixed/fixtures/f07_rate_limited.json";
import f10 from "../../tests/fixed/fixtures/f10_portfolio_clean.json";
import f11 from "../../tests/fixed/fixtures/f11_readme_claim_not_author.json";
import f12 from "../../tests/fixed/fixtures/f12_big_fork.json";
import f13 from "../../tests/fixed/fixtures/f13_bot_commits.json";

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const files = (...f: unknown[]) => f.map((x) => clone(x) as FixtureFile);

interface Scene {
  fixtures: FixtureFile[];
  target: string;
  bullets: string[];
  now?: string;
}

const HOSTILE = '<img src=x onerror="window.__pwned=1">';

function mixScene(): FixtureFile[] {
  const base = files(f03, f06, f11, f12, f13);
  const repo = (name: string, fork: boolean, pushed: string) => {
    const e = clone((f03 as any).responses["GET /users/asha-dev/repos?per_page=100"].body[0]);
    return { ...e, name, full_name: `asha-dev/${name}`, fork, pushed_at: pushed, html_url: `https://github.invalid/asha-dev/${name}` };
  };
  const list: FixtureFile = {
    responses: {
      "GET /users/asha-dev/repos?per_page=100": {
        status: 200,
        body: [
          repo("csv-toolkit", false, "2026-10-01T10:00:00Z"),
          repo("logtail-cli", false, "2026-09-20T10:00:00Z"),
          repo("task-scheduler", false, "2026-09-10T10:00:00Z"),
          repo("plot-helpers", false, "2026-08-20T10:00:00Z"),
          repo("dep-hygiene", false, "2026-08-10T10:00:00Z"),
          repo("gridkit", true, "2026-07-01T10:00:00Z"),
          repo("old-fork-demo", true, "2025-01-01T10:00:00Z"),
        ],
      },
    },
  };
  return [...base, list];
}

function hostileFork(): FixtureFile[] {
  const fx = files(f12);
  // every commit message and description of the repository is an HTML payload
  const walk = (x: any): void => {
    if (Array.isArray(x)) return x.forEach(walk);
    if (x && typeof x === "object") {
      for (const k of Object.keys(x)) {
        if ((k === "message" || k === "description") && typeof x[k] === "string") x[k] = `${HOSTILE}${x[k]}`;
        else walk(x[k]);
      }
    }
  };
  for (const f of fx) walk(f.responses);
  return fx;
}

const SCENES: Record<string, Scene> = {
  start: { fixtures: files(f03), target: "asha-dev", bullets: [] },
  mix: { fixtures: mixScene(), target: "asha-dev", bullets: ["Authored a Python CSV toolkit with tests and continuous integration", "Led a team of 5 developers", "Made the CSV parser 10x faster"] },
  partial: { fixtures: files(f07), target: "asha-dev", bullets: [] },
  single: { fixtures: files(f05), target: "asha-dev/inventory-api", bullets: ["Built a REST inventory API in Go with automated tests and continuous integration", "Led a team of 5 developers", "Made the API 10x faster"] },
  hostile: { fixtures: hostileFork(), target: "asha-dev/gridkit", bullets: [`${HOSTILE}<script>window.__pwned=2</script> Built a thing`, '"><svg onload="window.__pwned=3">'] },
  owner: { fixtures: files(f05, f10), target: "asha-dev/inventory-api", bullets: [] },
};

const q = new URLSearchParams(location.search);
const scene = SCENES[q.get("scene") ?? "start"] ?? SCENES.start!;
const fx = new FixtureGitHub(scene.fixtures);
const me = q.get("owner") === "other" ? { login: "kiran-writes", id: 730002 } : { login: "asha-dev", id: 480001 };
let sent = 0;
// ?fail=notfound|limited|netfail|throw: every read of the account "ghost-user" fails that way (after an earlier good scan when &prior=1)
const failMode = q.get("fail");
// like the real API: the rate-limit headers count down, and GET /user answers for the token (any text is accepted by the fake)
const transport: Transport = async (req) => {
  if (failMode && req.path.includes("ghost-user")) {
    if (failMode === "notfound") return { status: 404, headers: {}, body: { message: "Not Found" } };
    if (failMode === "limited") return { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-limit": "60", "x-ratelimit-reset": String(Math.floor(Date.parse(fx.now) / 1000) + 25 * 60) }, body: { message: "API rate limit exceeded for 203.0.113.9" } };
    if (failMode === "netfail") return { status: 0, headers: {}, body: null, error: "Failed to fetch" };
    throw new Error("transport blew up");
  }
  if (req.method === "GET" && req.path === "/user") return req.token ? { status: 200, headers: {}, body: { ...me, type: "User" } } : { status: 401, headers: {}, body: { message: "Requires authentication" } };
  const res = await fx.transport(req);
  if (res.headers["x-ratelimit-limit"] === undefined && res.status !== 0) {
    sent++;
    res.headers = { ...res.headers, "x-ratelimit-limit": "60", "x-ratelimit-remaining": String(Math.max(0, 60 - sent)), "x-ratelimit-reset": String(Math.floor(Date.parse(fx.now) / 1000) + 40 * 60) };
  }
  return res;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(f: () => boolean, ms = 4000): Promise<boolean> {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if (f()) return true;
    await sleep(20);
  }
  return f();
}
const $ = (id: string) => document.getElementById(id)!;

const app = mount({ doc: document, makeTransport: () => transport, now: () => fx.now });

async function drive(): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = { scene: q.get("scene") ?? "start" };
  if (q.get("run") === "1") {
    ($("target") as HTMLInputElement).value = scene.target;
    if (scene.bullets.length > 0 && q.get("audit") !== "1") ($("bullets") as HTMLTextAreaElement).value = scene.bullets.join("\n");
    await app.run("scan");
    if (q.get("audit") === "1") {
      ($("bullets") as HTMLTextAreaElement).value = scene.bullets.join("\n");
      await app.run("audit");
    }
    if (q.get("tab") === "cv") $("tab-cv").click();
  }
  if (failMode) {
    if (q.get("prior") !== "1") ($("target") as HTMLInputElement).value = "ghost-user";
    if (q.get("prior") === "1") {
      ($("target") as HTMLInputElement).value = scene.target;
      await app.run("scan");
      out.before_fail = { counts: ["proven", "supported", "weak"].map((x) => $(`count-${x}`).textContent), cards: document.querySelectorAll("#claims-col .card").length };
      ($("target") as HTMLInputElement).value = "ghost-user";
    }
    await app.run("scan");
  }
  if (q.get("owner")) {
    ($("token") as HTMLInputElement).value = q.get("owner") === "none" ? "" : "fixture-token-not-a-secret";
    $("check-token").click();
    await until(() => ($("pr-reason").textContent ?? "").length > 0 && !/checking/i.test($("pr-reason").textContent ?? ""));
    out.owner_after_check = { reason: $("pr-reason").textContent, disabled: ($("pr-preview") as HTMLButtonElement).disabled, token_field_cleared: ($("token") as HTMLInputElement).value === "" };
    if (q.get("preview") === "1" && !($("pr-preview") as HTMLButtonElement).disabled) {
      $("pr-preview").click();
      await until(() => /nothing has been sent yet|Refused|Gate:/.test($("pr-out").textContent ?? ""));
      out.preview = { text: $("pr-out").textContent, writes_so_far: fx.writes.length };
      if (q.get("apply") === "1") {
        const go = Array.from($("pr-out").querySelectorAll("button")).find((b) => /open this draft/i.test(b.textContent ?? ""));
        out.apply_button_present = !!go;
        go?.click();
        await until(() => /Draft pull request opened|Stopped/.test($("pr-out").textContent ?? ""));
        const posts = () => fx.writes.filter((w) => w.method === "POST" && /\/pulls$/.test(w.path)).length;
        out.applied = { text: $("pr-out").textContent, writes: fx.writes.map((w) => `${w.method} ${w.path}`), links: Array.from($("pr-out").querySelectorAll("a")).map((a) => (a as HTMLAnchorElement).href) };
        out.pulls_after_first = posts();
        // the owner presses again: GitHub now shows the pull request, so the plan must say "no change" and no second one is opened
        $("pr-preview").click();
        await until(() => /nothing has been sent yet|no change|Refused|Gate:/.test($("pr-out").textContent ?? ""));
        out.second_press = { text: $("pr-out").textContent, yes_button: !!Array.from($("pr-out").querySelectorAll("button")).find((b) => /open this draft/i.test(b.textContent ?? "")), pulls: posts() };
      }
    }
  }
  const root = document.body;
  const scope = [$("result"), $("notice"), $("intro")];
  const tagCount = (sel: string) => scope.reduce((n, e) => n + e.querySelectorAll(sel).length, 0);
  out.dom = {
    img: tagCount("img"),
    script_in_page: tagCount("script"),
    iframe: tagCount("iframe"),
    svg: tagCount("svg"),
    with_on_attr: Array.from(root.querySelectorAll("*")).filter((e) => Array.from(e.attributes).some((a) => /^on/i.test(a.name))).length,
    pwned: (window as any).__pwned ?? null,
    literal_payload_visible: (root.textContent ?? "").includes("<img src=x"),
    non_https_links: Array.from(root.querySelectorAll("a[href]")).filter((a) => !/^https:/.test((a as HTMLAnchorElement).href) && !(a as HTMLAnchorElement).href.startsWith("about:")).length,
  };
  out.layout = { innerWidth: window.innerWidth, scrollWidth: document.documentElement.scrollWidth, scrollHeight: document.documentElement.scrollHeight };
  out.shown = {
    result_hidden: $("result").hidden,
    intro_hidden: $("intro").hidden,
    counts: ["proven", "supported", "weak"].map((s) => $(`count-${s}`).textContent),
    coverage: $("coverage").textContent,
    banner: $("banner").textContent,
    cards: document.querySelectorAll("#claims-col .card").length,
    excluded: document.querySelectorAll("#claims-col .excluded").length,
    cv_rows: document.querySelectorAll("#cv-mini li").length,
    cv_rows_full: document.querySelectorAll("#panel-cv .card").length,
    pr_button_disabled: ($("pr-preview") as HTMLButtonElement).disabled,
    pr_reason: $("pr-reason").textContent,
    notice: $("notice").textContent,
    gets_to_fixture: fx.gets.length,
    writes_to_fixture: fx.writes.length,
  };
  return out;
}

drive()
  .then((r) => ((window as any).__report = r))
  .catch((e) => ((window as any).__report = { error: String(e?.stack ?? e) }))
  .finally(() => ((window as any).__done = true));
