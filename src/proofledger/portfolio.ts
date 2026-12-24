// The owner's portfolio repository: read its state, plan a pull request, apply it.
//  - The system never merges. It opens (or updates) a DRAFT pull request that changes claims.json, the section
//    between the proofledger markers in README.md and .proofledger/last_written.json.
//  - Idempotency key = owner + hash of the claim set (no timestamps, no rate-limit values in it). An open pull request
//    that already carries the key means "no change".
//  - If the owner edited the generated section by hand after the bot wrote it, nothing is written; the owner is asked.
import { encodeBase64Utf8, fileJson, fileText, type GitHubClient } from "../github/client";
import { blobSha } from "../github/gitsha";
import { shortHash, stableStringify } from "../core/util";
import { strengthRank } from "./claims";
import type { Claim } from "./types";

export const START = "<!-- proofledger:start -->";
export const END = "<!-- proofledger:end -->";

export interface PrInfo {
  number: number;
  title: string;
  user_login: string;
  user_type: string;
  head_ref: string;
  body: string;
  url: string;
  draft: boolean;
}

export interface ExistingClaim {
  id: string;
  text?: string;
  topic?: string;
  strength?: string;
  evidence?: { repo?: string; url?: string }[];
  [k: string]: unknown;
}

export interface PortfolioState {
  repo: string;
  exists: boolean;
  default_branch: string;
  open_prs: PrInfo[];
  readme: { text: string; sha: string } | null;
  claims_json: { json: { claims?: ExistingClaim[] } & Record<string, unknown>; sha: string } | null;
  has_markers: boolean;
  last_written: { readme_blob_sha?: string; claims_json_blob_sha?: string; written_at?: string; key?: string } | null;
  last_written_sha: string | null;
  edited_by_hand: boolean;
  edit_evidence: string | null;
  /** set when the portfolio repository could not be read for a reason other than "not found" */
  unreadable: string | null;
}

export async function readPortfolio(gh: GitHubClient, owner: string, name = "portfolio"): Promise<PortfolioState> {
  const repo = `${owner}/${name}`;
  const empty: PortfolioState = { repo, exists: false, default_branch: "main", open_prs: [], readme: null, claims_json: null, has_markers: false, last_written: null, last_written_sha: null, edited_by_hand: false, edit_evidence: null, unreadable: null };
  const r = await gh.get(`/repos/${repo}`);
  if (r.status !== 200) return { ...empty, unreadable: r.status === 404 ? null : r.rateLimited ? "the API rate limit was reached" : r.error ?? `HTTP ${r.status}` };
  const st: PortfolioState = { ...empty, exists: true, default_branch: String(r.body?.default_branch ?? "main") };
  // a record that could not be read is not the same as one that is absent: writing on that guess could open a second
  // pull request or drop the owner's text, so the portfolio counts as unreadable and nothing is written
  const unread = (r: { status: number; rateLimited?: boolean; error?: string }, what: string): PortfolioState => ({ ...empty, unreadable: `${what}: ${r.rateLimited ? "the API rate limit was reached" : r.error ?? `HTTP ${r.status}`}` });
  const absentOrRead = (r: { status: number }) => r.status === 200 || r.status === 404;
  const prs = await gh.get(`/repos/${repo}/pulls?state=open`);
  if (prs.status !== 200 || !Array.isArray(prs.body)) return unread(prs, "the list of open pull requests");
  {
    st.open_prs = prs.body.map((p: any) => ({
      number: Number(p.number),
      title: String(p.title ?? ""),
      user_login: String(p.user?.login ?? ""),
      user_type: String(p.user?.type ?? ""),
      head_ref: String(p.head?.ref ?? ""),
      body: String(p.body ?? ""),
      url: String(p.html_url ?? ""),
      draft: !!p.draft,
    }));
  }
  const rd = await gh.get(`/repos/${repo}/contents/README.md`);
  if (!absentOrRead(rd)) return unread(rd, "README.md");
  if (rd.status === 200) {
    const t = fileText(rd);
    if (t !== null) st.readme = { text: t, sha: String(rd.body?.sha ?? blobSha(t)) };
  }
  const cj = await gh.get(`/repos/${repo}/contents/claims.json`);
  if (!absentOrRead(cj)) return unread(cj, "claims.json");
  if (cj.status === 200) {
    const j = fileJson(cj);
    if (j && typeof j === "object") st.claims_json = { json: j, sha: String(cj.body?.sha ?? "") };
  }
  st.has_markers = !!st.readme && st.readme.text.includes(START) && st.readme.text.includes(END);
  if (st.has_markers) {
    const lw = await gh.get(`/repos/${repo}/contents/.proofledger/last_written.json`);
    if (!absentOrRead(lw)) return unread(lw, ".proofledger/last_written.json");
    if (lw.status === 200) {
      // the real API sends base64 text; the recorded fixture sends the fields as the body itself
      st.last_written = fileJson(lw) ?? (typeof lw.body?.readme_blob_sha === "string" ? lw.body : null);
      st.last_written_sha = typeof lw.body?.sha === "string" ? lw.body.sha : null;
    }
    if (st.last_written?.readme_blob_sha && st.readme) {
      if (st.last_written.readme_blob_sha !== st.readme.sha) {
        st.edited_by_hand = true;
        st.edit_evidence = `README.md blob ${st.readme.sha.slice(0, 7)} differs from blob ${st.last_written.readme_blob_sha.slice(0, 7)} recorded when the bot last wrote it (${st.last_written.written_at ?? "time unknown"})`;
      }
    } else {
      // no marker file: look at who touched README.md last
      const cs = await gh.get(`/repos/${repo}/commits?path=README.md`);
      if (cs.status === 200 && Array.isArray(cs.body) && cs.body.length > 0) {
        const isBot = (c: any) => c.author?.type === "Bot" || /\[bot\]$/i.test(String(c.author?.login ?? ""));
        const newest = cs.body[0];
        if (!isBot(newest) && cs.body.slice(1).some(isBot)) {
          st.edited_by_hand = true;
          st.edit_evidence = `the newest commit touching README.md (${String(newest.sha).slice(0, 7)}, "${String(newest.commit?.message ?? "").split("\n")[0]}") is by a person and comes after a bot commit`;
        }
      }
    }
  }
  return st;
}

/** Ours = on a proofledger/ branch AND opened by the owner (whose token is used) or by the bot account. The branch name alone is not enough: anyone with write access can use it. */
export function isOwnPr(p: PrInfo, owner: string): boolean {
  return p.head_ref.startsWith("proofledger/") && (p.user_login.toLowerCase() === owner.toLowerCase() || p.user_type === "Bot");
}

export function keyOf(body: string): string | null {
  const m = /proofledger-key:\s*(\S+)/.exec(body);
  return m ? m[1]! : null;
}

export interface Withdrawal {
  claim_id: string;
  repo: string | null;
  previous_strength: string;
  new_strength: string | null; // null = withdrawn, otherwise the downgraded strength
  reason: string;
}

export function claimSetHash(owner: string, claims: Claim[], withdrawals: Withdrawal[]): string {
  const norm = claims
    .map((c) => ({ id: c.id, text: c.text, strength: c.strength, rule: c.rule.id, partial: c.partial, evidence: c.evidence.map((e) => e.url).sort() }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const w = withdrawals.map((x) => `${x.claim_id}>${x.new_strength ?? "withdrawn"}`).sort();
  return shortHash(stableStringify({ owner, claims: norm, withdrawals: w }), 12);
}

const pct = (x: number | null) => (x === null ? "n/a" : x.toFixed(2));

export function claimLine(c: Claim): string {
  return `Claim ${c.id}: strength ${c.strength}; authorship share ${pct(c.authorship.share)} (${c.authorship.share_of})`;
}

export interface SectionItem {
  topic: string;
  strength: string;
  text: string;
  partial: boolean;
  evidence: { label: string; url: string }[];
  absent: string[];
}

/** The live entries of a claims.json (ours or the owner's own), as lines for the README section. */
export function sectionItems(entries: any[]): SectionItem[] {
  return entries
    .filter((c) => c && c.strength !== "withdrawn")
    .map((c) => ({
      topic: String(c.topic ?? c.id ?? "claim"),
      strength: String(c.strength ?? "unknown"),
      text: String(c.text ?? c.id ?? ""),
      partial: !!c.partial,
      evidence: (Array.isArray(c.evidence) ? c.evidence : []).filter((e: any) => typeof e?.url === "string" && typeof e?.label === "string").map((e: any) => ({ label: e.label, url: e.url })),
      absent: Array.isArray(c.absent) ? c.absent.map(String) : [],
    }));
}

export function renderSection(items: SectionItem[], withdrawals: Withdrawal[], now: string, partialReasons: string[]): string {
  const L: string[] = [START, "## Claims backed by public evidence", ""];
  L.push(`_Written by Proof Ledger on ${now.slice(0, 10)} from public GitHub records. Each claim links to the commits, tests and CI runs behind it. If you edit this section by hand, the bot will not overwrite it._`);
  if (partialReasons.length > 0) L.push("", `**PARTIAL RESULT.** Not everything could be read: ${partialReasons.join(" | ")}`);
  L.push("");
  for (const c of items) {
    L.push(`- **${c.topic}** (${c.strength}) — ${c.text}${c.partial ? " [partial]" : ""}`);
    const links = c.evidence.slice(0, 8).map((e) => `[${e.label}](${e.url})`);
    if (links.length > 0) L.push(`  - evidence: ${links.join(", ")}`);
    if (c.absent.length > 0) L.push(`  - not found: ${c.absent.join("; ")}`);
  }
  for (const w of withdrawals) L.push(`- ~~${w.claim_id}~~ — proposed ${w.new_strength ? `downgrade to ${w.new_strength}` : "withdrawal"}: ${w.reason}`);
  L.push(END);
  return L.join("\n") + "\n";
}

export function mergeReadme(existing: string | null, section: string): string {
  if (existing === null) return `# Portfolio\n\n${section}`;
  if (existing.includes(START) && existing.includes(END)) {
    const a = existing.indexOf(START);
    const b = existing.indexOf(END) + END.length;
    return existing.slice(0, a) + section.trimEnd() + existing.slice(b);
  }
  return existing.replace(/\s*$/, "\n\n") + section;
}

/** Existing claims in the owner's claims.json that the new scan contradicts or weakens (proposed, never silent). */
export function findWithdrawals(existing: ExistingClaim[], analysedRepos: Set<string>, claims: Claim[]): Withdrawal[] {
  const out: Withdrawal[] = [];
  for (const ex of existing) {
    if (ex.strength === "withdrawn") continue;
    const repos = (ex.evidence ?? []).map((e) => e.repo).filter((r): r is string => !!r);
    const repo = repos.find((r) => analysedRepos.has(r));
    if (!repo) continue; // not evaluated in this run: leave it alone
    const now = claims.find((c) => c.repo === repo && (c.id === ex.id || c.topic === ex.topic));
    if (!now) {
      out.push({ claim_id: ex.id, repo, previous_strength: String(ex.strength ?? "unknown"), new_strength: null, reason: `the commit records of ${repo} no longer back this claim (the account is not its author by account id)` });
    } else if (strengthRank(now.strength) < strengthRank(String(ex.strength ?? ""))) {
      out.push({ claim_id: ex.id, repo, previous_strength: String(ex.strength), new_strength: now.strength, reason: `the evidence now supports only "${now.strength}" (rule ${now.rule.id})` });
    }
  }
  return out;
}

export interface PrPlan {
  owner: string;
  portfolio_repo: string;
  key: string;
  branch: string;
  title: string;
  body: string;
  files: { path: string; content: string; existing_sha: string | null }[];
  mode: "create" | "no_change" | "update_existing";
  existing_pr: PrInfo | null;
  /** no_change only: true when the same claim set was already merged (the key is in .proofledger/last_written.json on the default branch) */
  already_merged: boolean;
  withdrawals: Withdrawal[];
  partial: boolean;
  /** identifies everything this plan would write, apart from the time of the run: the confirming click carries it back */
  fingerprint: string;
}

export function planPr(args: {
  state: PortfolioState;
  owner: string;
  claims: Claim[];
  withdrawals: Withdrawal[];
  partialReasons: string[];
  now: string;
}): PrPlan {
  const { state, owner, claims, withdrawals, partialReasons, now } = args;
  const hash = claimSetHash(owner, claims, withdrawals);
  const key = `${owner}:${hash}`;
  const partial = partialReasons.length > 0;
  const existingJson = state.claims_json?.json ?? { claims: [] as ExistingClaim[] };
  const kept: any[] = (existingJson.claims ?? []).map((ex) => {
    const w = withdrawals.find((x) => x.claim_id === ex.id);
    if (!w) return ex;
    return { ...ex, strength: w.new_strength ?? "withdrawn", previous_strength: w.previous_strength, change_reason: w.reason, change_proposed_at: now };
  });
  const byId = new Map<string, any>(kept.map((c) => [String(c.id), c]));
  for (const c of claims) {
    byId.set(c.id, {
      id: c.id,
      text: c.text,
      topic: c.topic,
      strength: c.strength,
      rule: c.rule,
      authorship: c.authorship,
      confidence: c.confidence,
      evidence: c.evidence.map((e) => ({ repo: c.repo, type: e.type, label: e.label, url: e.url, ref: e.ref })),
      absent: c.absent,
      context: c.context,
      partial: c.partial,
      last_checked_at: now,
      version: 1,
    });
  }
  const claimsJson = {
    ...existingJson,
    schema: "proofledger/1",
    owner,
    partial,
    partial_reasons: partialReasons,
    claims: [...byId.values()],
  };
  const claimsText = JSON.stringify(claimsJson, null, 2) + "\n";
  const section = renderSection(sectionItems([...byId.values()]), withdrawals, now, partialReasons);
  const readmeText = mergeReadme(state.readme?.text ?? null, section);
  const lastWritten = JSON.stringify({ readme_blob_sha: blobSha(readmeText), claims_json_blob_sha: blobSha(claimsText), written_at: now, key }, null, 2) + "\n";

  const title = withdrawals.length > 0 && claims.length === 0 ? `Proof Ledger: propose changing ${withdrawals.length} claim(s)` : `Proof Ledger: ${claims.length} evidence-backed claim(s)${partial ? " (PARTIAL)" : ""}`;
  const L: string[] = [];
  L.push("Proof Ledger opened this DRAFT pull request. It changes `claims.json`, the section between the proofledger markers in `README.md` and `.proofledger/last_written.json`. Nothing is merged for you: you decide.", "");
  L.push(`proofledger-key: ${key}`, "");
  if (partial) L.push(`**PARTIAL RESULT — not everything could be read.** ${partialReasons.join(" | ")}`, "");
  for (const c of claims) L.push(`- ${claimLine(c)}. Rule ${c.rule.id}.`);
  for (const w of withdrawals) L.push(`- Proposed ${w.new_strength ? `downgrade of ${w.claim_id} from ${w.previous_strength} to ${w.new_strength}` : `withdrawal of ${w.claim_id} (was ${w.previous_strength})`}: ${w.reason}.`);
  L.push("", "Undo: close this pull request (nothing changes), or revert the merge commit after merging. The action ledger records the compensating event.");

  const files = [
    { path: "claims.json", content: claimsText, existing_sha: state.claims_json?.sha ?? null },
    { path: "README.md", content: readmeText, existing_sha: state.readme?.sha ?? null },
    { path: ".proofledger/last_written.json", content: lastWritten, existing_sha: state.last_written ? state.last_written_sha ?? "exists" : null },
  ];
  const mine = state.open_prs.filter((p) => isOwnPr(p, owner));
  const same = mine.find((p) => keyOf(p.body) === key);
  const base = { owner, portfolio_repo: state.repo, key, branch: `proofledger/claims-${hash.slice(0, 8)}`, title, body: L.join("\n"), files, withdrawals, partial };
  const done = (mode: PrPlan["mode"], existing_pr: PrInfo | null, already_merged: boolean): PrPlan => {
    const timeless = files.filter((f) => f.path !== ".proofledger/last_written.json").map((f) => [f.path, f.content.replaceAll(now, "").replaceAll(now.slice(0, 10), "")]);
    return { ...base, mode, existing_pr, already_merged, fingerprint: shortHash(stableStringify({ repo: state.repo, mode, pr: existing_pr?.number ?? null, title, body: base.body, files: timeless }), 16) };
  };
  if (same) return done("no_change", same, false);
  if (state.last_written?.key === key && mine.length === 0) return done("no_change", null, true);
  if (mine.length > 0) return done("update_existing", mine[0]!, false);
  return done("create", null, false);
}

export interface ApplyOutcome {
  ok: boolean;
  mode: PrPlan["mode"] | "comment";
  pr_number: number | null;
  pr_url: string | null;
  steps: { step: string; status: number }[];
  error?: string;
}

/** Writes the plan. Needs a token (the client throws NoTokenError without one). One attempt per step, no retry. */
export async function applyPlan(gh: GitHubClient, plan: PrPlan, state: PortfolioState): Promise<ApplyOutcome> {
  const steps: ApplyOutcome["steps"] = [];
  const fail = (step: string, status: number, msg: string): ApplyOutcome => ({ ok: false, mode: plan.mode, pr_number: plan.existing_pr?.number ?? null, pr_url: plan.existing_pr?.url ?? null, steps, error: `${step}: HTTP ${status} ${msg}` });
  const repo = plan.portfolio_repo;
  if (plan.mode === "no_change") return { ok: true, mode: "no_change", pr_number: plan.existing_pr?.number ?? null, pr_url: plan.existing_pr?.url ?? null, steps };

  let branch = plan.branch;
  let reuse = false;
  if (plan.mode === "create") {
    const taken = state.open_prs.find((p) => p.head_ref === branch);
    if (taken) return fail("create branch", 0, `the branch ${branch} already belongs to pull request #${taken.number}, opened by ${taken.user_login || "another account"}`);
    const ref = await gh.get(`/repos/${repo}/git/ref/heads/${encodeURIComponent(state.default_branch)}`);
    steps.push({ step: "read base commit", status: ref.status });
    const sha = ref.body?.object?.sha;
    if (ref.rateLimited) return fail("read base commit", ref.status, `the API rate limit was reached${gh.rate.reset_at ? ` (resets ${gh.rate.reset_at})` : ""}; nothing was written, run again after the reset`);
    if (ref.status !== 200 || typeof sha !== "string") return fail("read base commit", ref.status, "cannot find the base commit to branch from");
    const mk = await gh.send("POST", `/repos/${repo}/git/refs`, { ref: `refs/heads/${branch}`, sha });
    steps.push({ step: "create branch", status: mk.status });
    // 422 = the branch already exists (an earlier run stopped halfway): carry on, reading each file's current id on it
    if (mk.status === 422) reuse = true;
    else if (mk.status >= 300) return fail("create branch", mk.status, "branch not created");
  } else branch = plan.existing_pr!.head_ref;

  for (const f of plan.files) {
    let sha: string | undefined;
    if (plan.mode === "update_existing" || reuse || f.existing_sha === "exists") {
      // the file may already exist on that branch: an update needs the blob id it has there
      const cur = await gh.get(`/repos/${repo}/contents/${f.path}?ref=${encodeURIComponent(branch)}`);
      if (cur.status === 200 && typeof cur.body?.sha === "string") sha = cur.body.sha;
    } else if (f.existing_sha) sha = f.existing_sha;
    const put = await gh.send("PUT", `/repos/${repo}/contents/${f.path}`, {
      message: `Proof Ledger: update ${f.path}`,
      content: encodeBase64Utf8(f.content),
      branch,
      ...(sha ? { sha } : {}),
    });
    steps.push({ step: `write ${f.path}`, status: put.status });
    if (put.status >= 300) return fail(`write ${f.path}`, put.status, "file not written (the branch may already exist)");
  }
  if (plan.mode === "create") {
    const pr = await gh.send("POST", `/repos/${repo}/pulls`, { title: plan.title, head: branch, base: state.default_branch, body: plan.body, draft: true });
    steps.push({ step: "open draft pull request", status: pr.status });
    if (pr.status >= 300) return fail("open draft pull request", pr.status, "pull request not opened");
    return { ok: true, mode: "create", pr_number: Number(pr.body?.number ?? 0), pr_url: String(pr.body?.html_url ?? ""), steps };
  }
  const upd = await gh.send("PATCH", `/repos/${repo}/pulls/${plan.existing_pr!.number}`, { title: plan.title, body: plan.body });
  steps.push({ step: "update pull request in place", status: upd.status });
  if (upd.status >= 300) return fail("update pull request", upd.status, "pull request not updated");
  return { ok: true, mode: "update_existing", pr_number: plan.existing_pr!.number, pr_url: plan.existing_pr!.url, steps };
}
