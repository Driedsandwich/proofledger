// Scan: a user name, an owner/repo or a GitHub URL -> repositories -> D1 authorship -> D2/D3 claims.
// The D1 subject is the signed-in owner if there is one, else the owner of the target.
// Rate limits: at most 6 repositories per scan without a token (about 9 requests each, 60 an hour); at the first
// rate-limit answer nothing more is sent. What was not read is listed with the reset time and the whole result
// is marked partial. A partial result is never presented as complete.
import type { GitHubClient } from "../github/client";
import { decideAuthorship } from "./authorship";
import { extractClaims } from "./claims";
import { fetchRepoFacts } from "./repo";
import type { Account, AuthorshipOutcome, Claim, RepoReport, ScanResult } from "./types";

export interface Target {
  kind: "user" | "repo";
  owner: string;
  repo: string | null;
  full: string;
}

const USER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;

export function parseTarget(raw: string): Target | { error: string } {
  let t = raw.trim();
  t = t.replace(/^https?:\/\/(www\.)?github\.com\//i, "").replace(/^github\.com\//i, "").replace(/^@/, "");
  t = t.replace(/[?#].*$/, "").replace(/\/+$/, "").replace(/\.git$/i, "");
  const parts = t.split("/").filter(Boolean);
  if (parts.length === 0 || parts.length > 2 && !/^(tree|blob|commits?|pulls?|issues)$/.test(parts[2]!)) return { error: `not a GitHub user name, owner/repo or URL: "${raw.trim().slice(0, 80)}"` };
  const owner = parts[0]!;
  if (!USER_RE.test(owner)) return { error: `not a valid GitHub user name: "${owner.slice(0, 60)}"` };
  if (parts.length === 1) return { kind: "user", owner, repo: null, full: owner };
  const repo = parts[1]!;
  if (!REPO_RE.test(repo)) return { error: `not a valid repository name: "${repo.slice(0, 60)}"` };
  return { kind: "repo", owner, repo, full: `${owner}/${repo}` };
}

export async function fetchAccount(gh: GitHubClient, login: string): Promise<{ account: Account | null; status: number; rateLimited: boolean; error?: string }> {
  const r = await gh.get(`/users/${login}`);
  if (r.status === 200 && r.body && typeof r.body.id === "number") {
    return { account: { login: String(r.body.login), id: r.body.id, name: r.body.name ?? null, created_at: r.body.created_at ?? null, type: r.body.type ?? null }, status: 200, rateLimited: false };
  }
  return { account: null, status: r.status, rateLimited: !!r.rateLimited, error: r.rateLimited ? "API rate limit reached" : r.status === 404 ? "no such GitHub account" : r.error ?? `HTTP ${r.status}` };
}

export interface ScanOptions {
  signedIn?: string | null;
  maxRepos?: number;
}

function emptyResult(gh: GitHubClient, target: string, kind: "user" | "repo", at: string, error: string, resetAt: string | null, partial: boolean): ScanResult {
  return {
    target,
    kind,
    error,
    subject: null,
    subject_source: "target_owner",
    repos: [],
    not_analysed: [],
    partial,
    partial_reasons: partial ? [`${error}${resetAt ? ` (resets ${resetAt})` : ""}`] : [],
    d1: { outcome: "unknown", share: null, confidence: 0, reason: error },
    claims: [],
    language_context: null,
    rate: { ...gh.rate },
    calls: [...gh.calls],
    at,
  };
}

export async function scanTarget(gh: GitHubClient, targetRaw: string, now: string, opts: ScanOptions = {}): Promise<ScanResult> {
  const parsed = parseTarget(targetRaw);
  if ("error" in parsed) return emptyResult(gh, targetRaw, "user", now, parsed.error, null, false);
  const subjectLogin = opts.signedIn ?? parsed.owner;
  const subjectSource = opts.signedIn ? "signed_in" : "target_owner";
  const acc = await fetchAccount(gh, subjectLogin);
  if (!acc.account) {
    const r = emptyResult(gh, parsed.full, parsed.kind, now, `account ${subjectLogin}: ${acc.error}`, gh.rate.reset_at, acc.rateLimited);
    r.subject_source = subjectSource;
    return r;
  }
  const subject = acc.account;

  const reports: RepoReport[] = [];
  const notAnalysed: ScanResult["not_analysed"] = [];
  let names: { full: string; fork: boolean; pushed: string }[];
  let listPartial: string | null = null;
  if (parsed.kind === "repo") names = [{ full: parsed.full, fork: false, pushed: "" }];
  else {
    const list = await gh.get(`/users/${parsed.owner}/repos?per_page=100`);
    if (list.status !== 200 || !Array.isArray(list.body)) {
      const r = emptyResult(gh, parsed.full, "user", now, `repository list of ${parsed.owner}: ${list.rateLimited ? "API rate limit reached" : list.status === 404 ? "no such GitHub user" : list.error ?? `HTTP ${list.status}`}`, gh.rate.reset_at, !!list.rateLimited);
      r.subject = subject;
      r.subject_source = subjectSource;
      return r;
    }
    names = list.body
      .map((x: any) => ({ full: String(x.full_name), fork: !!x.fork, pushed: String(x.pushed_at ?? "") }))
      .sort((a: any, b: any) => Number(a.fork) - Number(b.fork) || (a.pushed < b.pushed ? 1 : a.pushed > b.pushed ? -1 : 0));
    if (list.body.length >= 100) listPartial = `only the first 100 repositories of ${parsed.owner} were listed`;
  }

  // Without a token GitHub allows 60 requests an hour and one repository costs about 9, so a scan reads 6
  // repositories (own ones before forks, the most recently pushed first) and says so; with a token the limit is 30. The rate-limit answer itself is the stop.
  const limit = opts.maxRepos ?? (gh.hasToken ? 30 : 6);
  let attempted = 0;
  for (const n of names) {
    if (gh.exhausted) {
      notAnalysed.push({ repo: n.full, reason: "not analysed: the API rate limit was reached before this repository", reset_at: gh.exhausted.reset_at });
      reports.push({ repo: n.full, status: "not_analysed", reason: "API rate limit reached", reset_at: gh.exhausted.reset_at, claims: [] });
      continue;
    }
    if (attempted >= limit) {
      const why = `not analysed: this scan reads ${limit} repositories at most${gh.hasToken ? "" : " without a GITHUB_TOKEN (60 requests an hour, about 9 per repository)"}; its own repositories come before forks, the most recently pushed first`;
      notAnalysed.push({ repo: n.full, reason: why, reset_at: gh.rate.reset_at });
      reports.push({ repo: n.full, status: "not_analysed", reason: why, reset_at: gh.rate.reset_at, claims: [] });
      continue;
    }
    attempted++;
    const { facts, failure } = await fetchRepoFacts(gh, n.full, subject.login);
    if (!facts) {
      const reason = failure ? `${failure.endpoint}: ${failure.reason}` : "not readable";
      notAnalysed.push({ repo: n.full, reason: `not analysed: ${reason}`, reset_at: failure?.reset_at ?? null });
      reports.push({ repo: n.full, status: "not_analysed", reason, reset_at: failure?.reset_at ?? null, claims: [] });
      continue;
    }
    const authorship = await decideAuthorship(gh, facts, subject);
    const claims = extractClaims(facts, authorship, subject);
    reports.push({ repo: n.full, status: facts.gaps.length > 0 ? "partial" : "analysed", facts, authorship, claims });
  }

  // language share across the analysed repositories the owner authored: supporting context only
  const counted = reports.filter((r) => r.authorship?.outcome === "author" && r.facts && !r.facts.fork);
  let languageContext: ScanResult["language_context"] = null;
  if (counted.length > 0) {
    const by: Record<string, number> = {};
    for (const r of counted) for (const [k, v] of Object.entries(r.facts!.languages)) by[k] = (by[k] ?? 0) + v;
    const total = Object.values(by).reduce((a, b) => a + b, 0);
    languageContext = { repos_counted: counted.length, total_bytes: total, by_language: by };
    if (counted.length >= 2) {
      for (const r of counted) {
        for (const c of r.claims) {
          const lang = Object.keys(by).find((k) => k.toLowerCase().replace(/\s+/g, "-") === c.topic);
          if (lang && total > 0) {
            const pct = Math.round((by[lang]! / total) * 1000) / 10;
            c.context.push(`${lang} is ${by[lang]!.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} bytes (${pct}%) across the ${counted.length} repositories analysed; context for the claim, not a measure of ability`);
          }
        }
      }
    }
  }

  const partialReasons: string[] = [];
  if (notAnalysed.length > 0) {
    const resets = [...new Set(notAnalysed.map((n) => n.reset_at).filter(Boolean))];
    partialReasons.push(
      `${reports.filter((r) => r.status !== "not_analysed").length} of ${reports.length} repositories were analysed; not analysed: ${notAnalysed.map((n) => n.repo.split("/")[1] ?? n.repo).join(", ")}${resets.length ? `; the rate limit resets at ${resets[0]}` : ""}`,
    );
  }
  for (const r of reports) if (r.status === "partial") partialReasons.push(`${r.repo}: some lookups failed (${r.facts!.gaps.map((g) => g.endpoint).join(", ")})`);
  if (listPartial) partialReasons.push(listPartial);
  // the limit can also be reached inside the last repository or while an account name is checked: say so, with the reset time
  if (gh.exhausted && !partialReasons.some((p) => /the rate limit resets at/.test(p))) {
    partialReasons.push(`the API rate limit was reached, so some records were not looked up${gh.exhausted.reset_at ? `; the rate limit resets at ${gh.exhausted.reset_at}` : ""}`);
  }
  const partial = partialReasons.length > 0;

  // user-level D1
  const done = reports.filter((r) => r.authorship);
  let d1: ScanResult["d1"];
  if (parsed.kind === "repo") {
    const a = reports[0]?.authorship;
    d1 = a
      ? { outcome: a.outcome, share: a.share, confidence: a.confidence, reason: `${a.rule}: ${a.share_of}` }
      : { outcome: "unknown", share: null, confidence: 0, reason: `the repository could not be read (${reports[0]?.reason ?? "unknown reason"})` };
  } else if (partial) {
    d1 = { outcome: "unknown", share: null, confidence: 0, reason: `incomplete coverage: ${partialReasons[0] ?? "partial"}; per-repository results are shown but no account-level authorship is claimed` };
  } else {
    const outs = done.map((r) => r.authorship!.outcome);
    const pick: AuthorshipOutcome = outs.includes("author") ? "author" : outs.includes("co_author") ? "co_author" : outs.length > 0 && outs.every((o) => o === "not_author") ? "not_author" : "unknown";
    const conf = done.length > 0 ? Math.min(...done.map((r) => r.authorship!.confidence)) : 0;
    const originals = done.filter((r) => !r.authorship!.fork.is_fork);
    const A = originals.reduce((s, r) => s + r.authorship!.counts.subject, 0);
    const H = originals.reduce((s, r) => s + r.authorship!.counts.human, 0);
    d1 = {
      outcome: pick,
      share: H > 0 ? Math.round((A / H) * 1000) / 1000 : null,
      confidence: conf,
      reason: `account-level: ${outs.filter((o) => o === "author").length} of ${outs.length} analysed repositories are authored by this account (by account id); per-repository results below`,
    };
  }

  const claims: Claim[] = reports.flatMap((r) => r.claims);
  return {
    target: parsed.full,
    kind: parsed.kind,
    error: null,
    subject,
    subject_source: subjectSource,
    repos: reports,
    not_analysed: notAnalysed,
    partial,
    partial_reasons: partialReasons,
    d1,
    claims,
    language_context: languageContext,
    rate: { ...gh.rate },
    calls: [...gh.calls],
    at: now,
  };
}
