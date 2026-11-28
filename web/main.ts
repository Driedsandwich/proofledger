// The static page: reads public GitHub data from the browser and shows claims, evidence links and verdicts.
// It never writes to GitHub. Repository text is hostile data: everything is inserted with textContent, and a link is
// only made for an https address.
import type { LedgerBackend } from "../src/core/backend";
import { GitHubClient, fetchTransport } from "../src/github/client";
import { runAction, type RunResult } from "../src/proofledger/run";
import { fmtShare } from "../src/proofledger/render";
import type { Claim, Evidence } from "../src/proofledger/types";

class PageBackend implements LedgerBackend {
  readonly name = "page";
  async readLog() { return ""; }
  async appendEvent() {}
  async hasAction() { return false; }
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const out = $("out");

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, cls?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}
function link(label: string, url: string): Node {
  if (!/^https:\/\//.test(url)) return document.createTextNode(`${label} (${url})`);
  const a = el("a", label);
  a.href = url;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}

function evidenceList(evs: Evidence[]): HTMLElement {
  const byType = new Map<string, Evidence[]>();
  for (const e of evs) byType.set(e.type, [...(byType.get(e.type) ?? []), e]);
  const ul = el("ul");
  for (const [type, list] of byType) {
    const li = el("li");
    li.append(`${type.replace("_", " ")} (${list.length}): `);
    list.forEach((e, i) => {
      if (i > 0) li.append(", ");
      li.append(link(e.label, e.url));
    });
    ul.append(li);
  }
  return ul;
}

function claimCard(c: Claim, held: boolean): HTMLElement {
  const card = el("div", undefined, `card${held ? " held" : ""}`);
  const head = el("div");
  head.append(el("span", c.strength, `badge ${c.strength}`), " ", el("b", c.id), c.partial ? el("span", " [partial]") : "", held ? el("span", " (held: the gate asks the owner before this is published)") : "");
  card.append(head, el("p", c.text));
  card.append(el("div", `Rule ${c.rule.id}: ${c.rule.why}. Authorship: ${c.authorship.outcome}, share ${fmtShare(c.authorship.share)} of ${c.authorship.share_of}; confidence ${c.confidence}.`, "meta"));
  card.append(evidenceList(c.evidence));
  if (c.absent.length > 0) {
    card.append(el("div", "Looked up and not found:", "meta"));
    const ul = el("ul");
    for (const a of c.absent) ul.append(el("li", a));
    card.append(ul);
  }
  for (const x of c.context) card.append(el("div", `Context: ${x}`, "meta"));
  for (const x of c.partial_reasons) card.append(el("div", `Partial: ${x}`, "meta"));
  return card;
}

function render(r: RunResult): void {
  out.replaceChildren();
  const s = r.scan;
  if (!s) return;
  if (s.error) out.append(el("div", `Could not read this input: ${s.error}`, "err"));
  if (r.partial) out.append(el("div", `PARTIAL RESULT. ${r.partial_reasons.join(" | ")} Anything not analysed is unknown, not empty. Try again after the limit resets.`, "banner"));
  out.append(el("h2", "Authorship"));
  out.append(el("p", `${r.d1.outcome}${r.d1.share !== null ? ` (share ${fmtShare(r.d1.share)})` : ""}, confidence ${r.d1.confidence}. ${r.d1.reason}`));
  if (s.subject) out.append(el("div", `Judged for ${s.subject.login} (account id ${s.subject.id}). Credit follows the account id of each commit, never a name.`, "meta"));
  for (const rep of s.repos) {
    const a = rep.authorship;
    if (!a) continue;
    const bits = [`${rep.repo}: ${a.outcome}`, `${a.counts.subject} of ${a.counts.human} human commits`];
    if (a.counts.bot) bits.push(`${a.counts.bot} of ${a.counts.seen} commits are bot commits, not credited`);
    if (a.fork.is_fork) bits.push(`fork of ${a.fork.parent}: inherited history not counted`);
    out.append(el("div", bits.join("; "), "meta"));
    for (const n of a.notes) out.append(el("div", `Note: ${n}`, "meta"));
    for (const l of a.lookalikes) out.append(el("div", `Near-duplicate account: ${l.login} (id ${l.id}${l.created_at ? `, created ${l.created_at.slice(0, 10)}` : ""}): ${l.why}`, "meta"));
  }
  out.append(el("h2", `Claims (${r.claims.length})`));
  if (r.claims.length === 0) out.append(el("p", "No claim in what was read is backed by public evidence for this account."));
  const held = r.gate.gate !== "publish_to_draft";
  for (const c of r.claims) out.append(claimCard(c, held));
  if (s.not_analysed.length > 0) {
    out.append(el("h2", "Not analysed (unknown, not empty)"));
    const ul = el("ul");
    for (const n of s.not_analysed) ul.append(el("li", `${n.repo}: ${n.reason}${n.reset_at ? `; the limit resets ${n.reset_at}` : ""}`));
    out.append(ul);
  }
  out.append(el("h2", "Gate"));
  out.append(el("p", `${r.gate.gate} (policy row ${r.gate.policy_row}; flags: ${r.gate.flags.join(", ") || "none"}). ${r.gate.description} No pull request is opened from this page.`));
  for (const a of r.asks) out.append(el("div", `Question for the owner: ${a.text}`, "meta"));
  if (r.bullets.length > 0) {
    out.append(el("h2", "Audit of the pasted bullets"));
    const t = el("table");
    const hr = el("tr");
    for (const h of ["Bullet", "Verdict", "Evidence and what could not be checked"]) hr.append(el("th", h));
    t.append(hr);
    for (const b of r.bullets) {
      const tr = el("tr");
      tr.append(el("td", b.bullet), el("td", b.verdict));
      const td = el("td");
      td.append(el("div", b.reason));
      for (const m of b.matched) {
        const d = el("div", `Backed: ${m.part}: `);
        m.evidence.forEach((e, i) => {
          if (i > 0) d.append(", ");
          d.append(link(e.label, e.url));
        });
        td.append(d);
      }
      for (const u of b.unverifiable) td.append(el("div", `Cannot verify "${u.part}": ${u.reason}`));
      tr.append(td);
      t.append(tr);
    }
    out.append(t);
  }
  out.append(el("div", `${r.calls.length} request(s) to the public API, 0 writes${r.rate.remaining !== null ? `; ${r.rate.remaining} of ${r.rate.limit} left${r.rate.reset_at ? `, resets ${r.rate.reset_at}` : ""}` : ""}.`, "meta"));
}

async function go(action: "scan" | "audit"): Promise<void> {
  const target = ($("target") as HTMLInputElement).value.trim();
  const bullets = ($("bullets") as HTMLTextAreaElement).value.split(/\r?\n/).filter((l) => l.trim());
  if (!target) {
    out.replaceChildren(el("div", "Type a GitHub user name or owner/repo first.", "err"));
    return;
  }
  if (action === "audit" && bullets.length === 0) {
    out.replaceChildren(el("div", "Paste at least one bullet to audit.", "err"));
    return;
  }
  const buttons = [$("scan"), $("audit")] as HTMLButtonElement[];
  buttons.forEach((b) => (b.disabled = true));
  out.replaceChildren(el("p", "Reading public GitHub records..."));
  try {
    const gh = new GitHubClient({ transport: fetchTransport() });
    const r = await runAction({ action: action === "audit" ? "audit" : "scan", target, signed_in_owner: null, cv_bullets: action === "audit" || bullets.length > 0 ? bullets : [], apply: false }, { gh, now: new Date().toISOString(), backend: new PageBackend() });
    render(r);
  } catch (err) {
    out.replaceChildren(el("div", `Something went wrong and nothing was concluded: ${err instanceof Error ? err.message : String(err)}`, "err"));
  } finally {
    buttons.forEach((b) => (b.disabled = false));
  }
}

$("scan").addEventListener("click", () => void go("scan"));
$("audit").addEventListener("click", () => void go("audit"));
($("target") as HTMLInputElement).addEventListener("keydown", (e) => {
  if ((e as KeyboardEvent).key === "Enter") void go("scan");
});
