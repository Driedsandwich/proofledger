// The page: reads public GitHub data from the browser, shows claims, evidence links and verdicts, and (owner only,
// with the owner's own token) opens a draft pull request. Repository text is hostile data: every string is put in
// with textContent, never as HTML, and a link is only made for an https address.
import type { LedgerBackend } from "../src/core/backend";
import { GitHubClient, type ApiResponse, type Transport } from "../src/github/client";
import { runAction, type RunResult } from "../src/proofledger/run";
import { buildView, LEGEND, PRODUCT, STRENGTH_MARK, STRENGTH_WORD, type ClaimView, type CvRowView, type EvidenceLink } from "./view";
import type { Strength } from "../src/proofledger/types";

class PageBackend implements LedgerBackend {
  readonly name = "page";
  async readLog() { return ""; }
  async appendEvent() {}
  async hasAction() { return false; }
}

/** Remembers answers to reads for this tab (200 and 404 only), so Scan then Audit does not read GitHub twice. Requests that carry a token (the owner's pull request path) are never remembered: that path must see GitHub's state as it is now, so a second press finds the pull request the first one opened. */
export function cachingTransport(base: Transport): Transport & { sent: () => number } {
  const memo = new Map<string, ApiResponse>();
  let sent = 0;
  const t = (async (req) => {
    const key = `${req.token ? "t" : "n"}:${req.path}`;
    const cacheable = req.method === "GET" && req.path !== "/user" && !req.token;
    if (cacheable) {
      const hit = memo.get(key);
      if (hit) {
        const headers = { ...hit.headers };
        for (const k of Object.keys(headers)) if (k.startsWith("x-ratelimit-")) delete headers[k];
        return { ...hit, headers, body: JSON.parse(JSON.stringify(hit.body)) };
      }
    }
    sent++;
    const res = await base(req);
    if (cacheable && (res.status === 200 || res.status === 404) && !res.rateLimited) memo.set(key, { ...res, body: JSON.parse(JSON.stringify(res.body ?? null)) });
    return res;
  }) as Transport & { sent: () => number };
  t.sent = () => sent;
  return t;
}

export interface MountDeps {
  doc: Document;
  makeTransport: () => Transport;
  now: () => string;
}

type Owner = { state: "none" } | { state: "checking" } | { state: "bad"; status: number } | { state: "ok"; login: string; id: number };

export function mount(deps: MountDeps): { run: (action: "scan" | "audit") => Promise<void>; owner: () => Owner } {
  const doc = deps.doc;
  const $ = <T extends HTMLElement>(id: string) => doc.getElementById(id) as T;
  const transport = cachingTransport(deps.makeTransport());
  let token: string | null = null;
  let owner: Owner = { state: "none" };
  let lastRun: RunResult | null = null;
  let lastTarget = "";

  function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, cls?: string): HTMLElementTagNameMap[K] {
    const e = doc.createElement(tag);
    if (text !== undefined) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  }
  function link(label: string, url: string, cls?: string): Node {
    if (!/^https:\/\//.test(url)) return doc.createTextNode(`${label} (${url})`);
    const a = el("a", label, cls);
    a.href = url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    return a;
  }
  const clear = (n: Element) => n.replaceChildren();

  // ---- small pieces ----
  function pill(strength: Strength): HTMLElement {
    const p = el("span", undefined, `pill pill-${strength}`);
    p.append(el("span", STRENGTH_MARK[strength], "mark"), el("span", STRENGTH_WORD[strength]));
    return p;
  }
  function evidenceItems(evs: EvidenceLink[]): HTMLElement {
    const ul = el("ul", undefined, "ev-list");
    for (const e of evs) {
      const li = el("li");
      li.append(el("span", e.type.replace("_", " "), "ev-type"), " ", link(e.label, e.url));
      ul.append(li);
    }
    return ul;
  }

  function claimCard(c: ClaimView): HTMLElement {
    const card = el("article", undefined, `card card-${c.strength}${c.held ? " held" : ""}`);
    const head = el("div", undefined, "card-head");
    head.append(pill(c.strength), el("span", `Rule: ${c.rule_why}`, "rule"));
    card.append(head);
    card.append(el("h3", c.text, "claim-text"));
    card.append(el("p", c.repo, "repo"));
    card.append(el("p", c.author_line, "author"));
    if (c.held) card.append(el("p", "Held: the gate asks the owner before this is published (see the questions above).", "held-note"));
    if (c.partial_reasons.length > 0) card.append(el("p", `Partial: ${c.partial_reasons.join("; ")}`, "held-note"));
    const chips = el("div", undefined, "chips");
    for (const ch of c.chips) {
      const wrap = el("span", undefined, "chip");
      wrap.append(link(`${ch.text} →`, ch.url));
      if (ch.more > 0) wrap.append(el("span", `+${ch.more}`, "more"));
      chips.append(wrap);
    }
    if (c.chips.length === 0) chips.append(el("span", "No evidence link", "muted"));
    card.append(chips);
    const d = el("details", undefined, "more-details");
    d.append(el("summary", `All ${c.evidence.length} evidence links, what was looked up and not found`));
    d.append(evidenceItems(c.evidence));
    if (c.absent.length > 0) {
      d.append(el("p", "Looked up and not found:", "sub"));
      const ul = el("ul");
      for (const a of c.absent) ul.append(el("li", a));
      d.append(ul);
    }
    for (const x of c.context) d.append(el("p", `Context: ${x}`, "muted"));
    d.append(el("p", `Rule id ${c.rule_id} · confidence ${c.confidence} · claim id ${c.id}`, "muted"));
    card.append(d);
    return card;
  }

  function cvMini(rows: CvRowView[]): HTMLElement {
    const ul = el("ul", undefined, "cv-mini");
    for (const r of rows) {
      const li = el("li");
      li.append(el("span", r.bullet, "cv-bullet"));
      const v = el("span", undefined, `verdict verdict-${r.verdict}`);
      v.append(el("span", r.mark, "mark"), el("span", r.word, "vword"));
      li.append(v, el("span", r.note, "cv-note"));
      ul.append(li);
    }
    return ul;
  }

  function cvFull(rows: CvRowView[]): HTMLElement {
    const root = el("div", undefined, "cv-full");
    if (rows.length === 0) {
      root.append(el("p", "No CV bullets have been checked yet. Paste them in the box on the Claims tab and press Audit CV bullets.", "muted"));
      return root;
    }
    for (const r of rows) {
      const item = el("article", undefined, "card");
      const head = el("div", undefined, "card-head");
      const v = el("span", undefined, `verdict verdict-${r.verdict}`);
      v.append(el("span", r.mark, "mark"), el("span", r.word, "vword"));
      head.append(v, el("span", r.note, "rule"));
      item.append(head, el("h3", r.bullet, "claim-text"));
      if (r.repo) item.append(el("p", `Checked against ${r.repo}`, "repo"));
      item.append(el("p", r.reason, "author"));
      for (const m of r.matched) {
        const p = el("div", undefined, "backed-row");
        p.append(el("b", "✓ Backed: "), `${m.part}: `);
        m.evidence.forEach((e, i) => {
          if (i > 0) p.append(", ");
          p.append(link(e.label, e.url));
        });
        if (m.note) p.append(el("div", m.note, "muted"));
        item.append(p);
      }
      for (const u of r.unverifiable) {
        const p = el("div", undefined, "unv-row");
        p.append(el("b", "✕ Cannot verify "), `“${u.part}”: ${u.reason}`);
        item.append(p);
      }
      root.append(item);
    }
    return root;
  }

  // ---- owner-only draft pull request ----
  function ownerStatus(): { enabled: boolean; reason: string } {
    const s = lastRun?.scan;
    if (!lastRun || !s || !s.subject) return { enabled: false, reason: "Disabled: scan an account first; the button is for the account that is signed in." };
    const who = s.subject.login;
    if (owner.state === "checking") return { enabled: false, reason: "Disabled: checking the token with GitHub..." };
    if (owner.state === "none") return { enabled: false, reason: `Disabled: only the owner of ${who} can open it. Paste your own GitHub token below and press Check token; it unlocks only if the token belongs to ${who}.` };
    if (owner.state === "bad") return { enabled: false, reason: `Disabled: GitHub did not accept the token (HTTP ${owner.status || "no answer"}); nothing was sent anywhere else.` };
    if (owner.login.toLowerCase() !== who.toLowerCase() || owner.id !== s.subject.id) return { enabled: false, reason: `Disabled: this token belongs to ${owner.login}, but this page shows ${who}. A draft pull request is only opened for the signed-in owner, never under another person's name.` };
    return { enabled: true, reason: `Signed in as ${owner.login} (token kept in this tab only).` };
  }

  function refreshOwner(): void {
    const st = ownerStatus();
    const btn = $("pr-preview") as HTMLButtonElement;
    btn.disabled = !st.enabled;
    $("pr-reason").textContent = st.reason;
    $("pr-reason").className = st.enabled ? "reason ok" : "reason";
    $("forget-token").hidden = owner.state !== "ok";
    if (!st.enabled) {
      clear($("pr-out"));
    }
  }

  async function checkToken(): Promise<void> {
    const input = $("token") as HTMLInputElement;
    const t = input.value.trim();
    if (!t) {
      owner = { state: "none" };
      token = null;
      refreshOwner();
      return;
    }
    owner = { state: "checking" };
    refreshOwner();
    const gh = new GitHubClient({ transport, token: t });
    const me = await gh.get("/user");
    if (me.status === 200 && me.body && typeof me.body.id === "number" && me.body.login) {
      token = t;
      owner = { state: "ok", login: String(me.body.login), id: me.body.id };
      input.value = "";
    } else {
      token = null;
      owner = { state: "bad", status: me.status };
    }
    refreshOwner();
  }

  function forgetToken(): void {
    token = null;
    owner = { state: "none" };
    ($("token") as HTMLInputElement).value = "";
    refreshOwner();
  }

  function prResultView(r: RunResult, applied: boolean): HTMLElement {
    const box = el("div", undefined, "pr-box");
    if (r.refused) {
      box.append(el("p", `Refused: ${r.refused.reason}.`, "notice notice-danger"));
      return box;
    }
    box.append(el("p", `Gate: ${r.gate.gate} (policy row ${r.gate.policy_row}). ${r.gate.description}`));
    for (const a of r.asks) box.append(el("p", `Question for the owner: ${a.text}`, "muted"));
    if (r.writes.planned.length > 0) {
      box.append(el("p", applied ? "Writes made or tried:" : "What opening it would do (nothing has been sent yet):", "sub"));
      const ul = el("ul");
      for (const w of r.writes.planned) ul.append(el("li", `${w.method} ${w.what}`));
      box.append(ul);
    }
    if (r.writes.skipped_reason) box.append(el("p", r.writes.skipped_reason, "muted"));
    if (r.writes.outcome) {
      const o = r.writes.outcome;
      const p = el("p", undefined, o.ok ? "notice notice-ok" : "notice notice-danger");
      p.append(o.ok ? "Draft pull request opened: " : `Stopped: ${o.error ?? "unknown error"} `);
      if (o.ok && o.pr_url) p.append(link(o.pr_url, o.pr_url));
      p.append(" Nothing changes until you merge it.");
      box.append(p);
    }
    return box;
  }

  async function prRun(shown?: { target: string; bullets: string[]; fingerprint: string }): Promise<void> {
    const apply = shown !== undefined;
    const st = ownerStatus();
    const s = lastRun?.scan;
    if (!st.enabled || !s || !s.subject || owner.state !== "ok" || !token) return;
    const out = $("pr-out");
    const bullets = shown?.bullets ?? readBullets();
    const target = shown?.target ?? lastTarget;
    clear(out);
    out.append(el("p", apply ? "Opening the draft pull request..." : "Planning the draft pull request (nothing is sent)..."));
    const gh = new GitHubClient({ transport, token });
    try {
      const r = await runAction({ action: "pr", target, signed_in_owner: owner.login, cv_bullets: bullets, apply, ...(shown ? { shown_plan: shown.fingerprint } : {}) }, { gh, now: deps.now(), backend: new PageBackend() });
      clear(out);
      out.append(prResultView(r, apply));
      if (!apply && r.plan && !r.refused && r.writes.planned.length > 0 && r.writes.planned.some((w) => w.method !== "-") && r.gate.gate !== "ask_owner") {
        const go = el("button", "Yes, open this draft pull request", "primary");
        go.type = "button";
        const confirmed = { target, bullets, fingerprint: r.plan.fingerprint };
        go.addEventListener("click", () => void prRun(confirmed));
        out.append(go, el("span", " Opens a draft pull request on your own portfolio repo. Nothing changes until you merge it.", "hint"));
      }
    } catch (err) {
      clear(out);
      out.append(el("p", `Something went wrong and nothing was concluded: ${err instanceof Error ? err.message : String(err)}`, "notice notice-danger"));
    }
  }

  // ---- the whole result ----
  const readBullets = () => (($("bullets") as HTMLTextAreaElement).value.split(/\r?\n/).filter((l) => l.trim()));

  function showTab(which: "claims" | "cv"): void {
    for (const name of ["claims", "cv"] as const) {
      const tab = $(`tab-${name}`);
      const on = name === which;
      tab.setAttribute("aria-selected", String(on));
      tab.className = on ? "tab on" : "tab";
      $(`panel-${name}`).hidden = !on;
    }
  }

  function render(r: RunResult, netSent: number): void {
    const v = buildView(r);
    lastRun = r;
    $("intro").hidden = true;
    $("result").hidden = false;
    // notice: errors, refusals, questions
    const notice = $("notice");
    clear(notice);
    if (v.error) notice.append(el("p", `Could not read this input: ${v.error}`, "notice notice-danger"));
    if (v.refused) notice.append(el("p", `Refused: ${v.refused}`, "notice notice-danger"));
    const asks = $("asks");
    clear(asks);
    if (v.counted) for (const a of v.asks) asks.append(el("p", `Question for the owner: ${a}`, "notice notice-ask"));
    // tiles
    for (const s of ["proven", "supported", "weak"] as Strength[]) {
      const t = $(`count-${s}`);
      t.textContent = v.counted ? String(v.counts[s]) : "–";
    }
    $("coverage").textContent = v.coverage_line;
    const banner = $("banner");
    clear(banner);
    if (v.partial && v.partial_headline) {
      banner.className = "banner banner-partial";
      banner.append(el("strong", v.partial_headline));
      if (v.partial_hint) banner.append(el("div", v.partial_hint));
      if (v.partial_reasons.length > 1 || (v.partial_reasons.length === 1 && v.partial_reasons[0] !== v.partial_headline)) {
        const d = el("details");
        d.append(el("summary", "Why it is partial"));
        const ul = el("ul");
        for (const p of v.partial_reasons) ul.append(el("li", p));
        d.append(ul);
        banner.append(d);
      }
    } else if (!v.error && v.counted) {
      banner.className = "banner banner-complete";
      banner.append(el("strong", v.analysed === 1 ? "COMPLETE: the 1 repository in scope was read." : `COMPLETE: all ${v.analysed} repositories in scope were read.`));
    } else banner.className = "banner";
    // claims panel
    const col = $("claims-col");
    clear(col);
    col.append(el("h2", "Claim report"));
    if (!v.counted) col.append(el("p", v.analysed ? "No commit list could be read, so claim counts are unknown." : "Nothing was read, so there is no report for this input. Read the message above and try again.", "notice"));
    else col.append(el("p", `${v.claims.length} ${v.claims.length === 1 ? "claim" : "claims"} analysed · ${v.excluded.length} excluded${v.not_analysed.length ? ` · ${v.not_analysed.length} not read` : ""}`, "muted"));
    if (v.claims.length === 0 && v.counted) col.append(el("p", "No claim in what was read is backed by public evidence for this account.", "notice"));
    for (const c of v.claims) col.append(claimCard(c));
    for (const x of v.excluded) {
      const row = el("div", undefined, "excluded");
      row.append(el("strong", "Excluded"), el("span", x.repo, "repo"), el("span", `${x.verdict} · ${x.why}`, "muted"));
      col.append(row);
    }
    if (v.not_analysed.length > 0) {
      const box = el("div", undefined, "excluded unknown");
      box.append(el("strong", "Not read (unknown, not empty)"));
      const ul = el("ul");
      for (const n of v.not_analysed) ul.append(el("li", `${n.repo}: ${n.reason}`));
      box.append(ul);
      col.append(box);
    }
    const how = el("details", undefined, "more-details");
    how.append(el("summary", "How authorship was decided, repository by repository"));
    for (const n of v.authorship_notes) {
      how.append(el("p", n.repo, "sub"));
      for (const l of n.lines) how.append(el("p", l, "muted"));
    }
    if (v.authorship_notes.length === 0) how.append(el("p", "No repository was analysed.", "muted"));
    col.append(how);
    // CV side + tab
    const mini = $("cv-mini");
    clear(mini);
    if (v.cv.length > 0) mini.append(cvMini(v.cv));
    else mini.append(el("p", "Verdicts appear here: backed, partly backed or unbacked, each with the reason.", "muted"));
    const full = $("panel-cv");
    clear(full);
    full.append(el("h2", "CV audit"), el("p", "Each line is split into parts that the public records can check. A line is only backed when every checkable part has evidence; the text is never rewritten.", "muted"), cvFull(v.cv));
    $("tab-cv").textContent = v.cv.length > 0 ? `CV audit (${v.cv.length})` : "CV audit";
    // work shown
    const work = $("work-body");
    clear(work);
    const ok = v.work.requests.filter((q) => q.status === 200).length;
    work.append(el("p", `${v.work.requests.length} reads asked of the public API, ${netSent} sent to GitHub in this run (the rest were answered from this tab's memory), ${v.work.writes} writes${v.work.remaining ? `; ${v.work.remaining}` : ""}. ${ok} answered 200.`));
    work.append(el("p", `Gate: ${v.gate.gate} (policy row ${v.gate.policy_row}; flags: ${v.gate.flags.join(", ") || "none"}). ${v.gate.description}`, "muted"));
    const ul = el("ul", undefined, "calls");
    for (const q of v.work.requests) ul.append(el("li", `${q.method} ${q.path} → ${q.status || "not sent"}${q.note ? ` (${q.note})` : ""}`));
    work.append(el("p", "Every request:", "sub"), ul);
    const dl = el("ul", undefined, "calls");
    for (const d of v.work.decisions) dl.append(el("li", `${d.type} (${d.kind}) \u2192 ${d.output}; confidence ${d.confidence}${d.policy_row ? `; policy row ${d.policy_row}` : ""}`));
    work.append(el("p", "Every decision and the rule that made it:", "sub"), dl);
    showTab("claims");
    refreshOwner();
  }

  async function go(action: "scan" | "audit"): Promise<void> {
    const status = $("status");
    const target = ($("target") as HTMLInputElement).value.trim();
    const bullets = readBullets();
    const fail = (m: string) => {
      status.textContent = "";
      const n = $("notice");
      clear(n);
      n.append(el("p", m, "notice notice-danger"));
    };
    if (!target) return fail("Type a GitHub username or owner/repo first.");
    if (action === "audit" && bullets.length === 0) return fail("Paste at least one CV bullet to check.");
    clear($("notice"));
    const buttons = [$("scan"), $("audit")] as HTMLButtonElement[];
    buttons.forEach((b) => (b.disabled = true));
    status.textContent = "Reading public GitHub records...";
    try {
      const gh = new GitHubClient({ transport });
      const before = transport.sent();
      const r = await runAction({ action: action === "audit" ? "audit" : "scan", target, signed_in_owner: null, cv_bullets: action === "audit" || bullets.length > 0 ? bullets : [], apply: false }, { gh, now: deps.now(), backend: new PageBackend() });
      lastTarget = target;
      clear($("pr-out")); // a plan for the previous target must not stay next to the new result
      render(r, transport.sent() - before);
      status.textContent = "";
    } catch (err) {
      status.textContent = "";
      // nothing was concluded, so no earlier result may stay on screen under the new input
      lastRun = null;
      $("result").hidden = true;
      refreshOwner();
      const n = $("notice");
      clear(n);
      n.append(el("p", `Something went wrong and nothing was concluded: ${err instanceof Error ? err.message : String(err)}`, "notice notice-danger"));
    } finally {
      buttons.forEach((b) => (b.disabled = false));
    }
  }

  // ---- static parts ----
  doc.title = `${PRODUCT.name}: a portfolio that only claims what it can prove`;
  $("brand").textContent = PRODUCT.name;
  for (const k of ["proven", "supported", "weak"] as Strength[]) $(`label-${k}`).append(el("span", STRENGTH_MARK[k], "mark"), " ", STRENGTH_WORD[k]);
  const legend = $("legend");
  for (const l of LEGEND) {
    const li = el("li");
    li.append(pill(l.strength), ` = ${l.text}`);
    legend.append(li);
  }
  $("scan-form").addEventListener("submit", (e) => {
    e.preventDefault();
    void go("scan");
  });
  $("audit").addEventListener("click", () => void go("audit"));
  $("tab-claims").addEventListener("click", () => showTab("claims"));
  $("tab-cv").addEventListener("click", () => showTab("cv"));
  $("open-full-cv").addEventListener("click", () => showTab("cv"));
  $("check-token").addEventListener("click", () => void checkToken());
  $("forget-token").addEventListener("click", forgetToken);
  $("pr-preview").addEventListener("click", () => void prRun());
  refreshOwner();

  return { run: go, owner: () => owner };
}
