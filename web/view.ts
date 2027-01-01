// The view model of the page: a RunResult turned into plain data for display. No DOM here, so a test can run it in
// Node and compare it with the CLI. It never decides anything: strengths, rules, shares, verdicts and the gate are
// the values src/ produced, only worded for a reader.
import { fmtShare } from "../src/proofledger/render";
import type { RunResult } from "../src/proofledger/run";
import type { BulletVerdict, Claim, Evidence, RepoReport, Strength } from "../src/proofledger/types";

/** The product name is set in one place (the name is not decided: "Proof Ledger" is the working name). */
export const PRODUCT = { name: "Claimcheck", working_name: "Proof Ledger" };

export const STRENGTH_MARK: Record<Strength, string> = { proven: "●", supported: "◐", weak: "○" };
export const STRENGTH_WORD: Record<Strength, string> = { proven: "Proven", supported: "Supported", weak: "Weak" };

/** What each strength means, in the words of the rules in src/proofledger/claims.ts (S1 to S5). */
export const LEGEND: { strength: Strength; text: string }[] = [
  { strength: "proven", text: "your commits + tests + the latest CI run is green" },
  { strength: "supported", text: "your commits + at least one of: tests, a green CI run, a release" },
  { strength: "weak", text: "your commits only (co-authored work and fork contributions stay weak)" },
];

export interface EvidenceLink {
  type: Evidence["type"];
  label: string;
  url: string;
}
export interface ChipView {
  text: string;
  url: string;
  more: number;
}
export interface ClaimView {
  id: string;
  repo: string;
  strength: Strength;
  mark: string;
  word: string;
  text: string;
  rule_id: string;
  rule_why: string;
  author_line: string;
  confidence: number;
  chips: ChipView[];
  evidence: EvidenceLink[];
  absent: string[];
  context: string[];
  partial_reasons: string[];
  held: boolean;
}
export interface ExcludedView {
  repo: string;
  verdict: string;
  why: string;
}
export interface NotAnalysedView {
  repo: string;
  reason: string;
}
export interface CvRowView {
  bullet: string;
  verdict: BulletVerdict["verdict"];
  mark: string;
  word: string;
  note: string;
  reason: string;
  repo: string | null;
  matched: { part: string; evidence: EvidenceLink[]; note: string | null }[];
  unverifiable: { part: string; reason: string }[];
}
export interface View {
  error: string | null;
  refused: string | null;
  counts: Record<Strength, number>;
  counted: boolean; // false when nothing was read: the numbers are then not zeros but unknown
  analysed: number;
  found: number;
  partial: boolean;
  partial_headline: string | null;
  partial_reasons: string[];
  reset_hint: string | null;
  partial_hint: string | null;
  coverage_line: string;
  claims: ClaimView[];
  excluded: ExcludedView[];
  not_analysed: NotAnalysedView[];
  cv: CvRowView[];
  gate: { gate: string; policy_row: string; description: string; flags: string[] };
  asks: string[];
  authorship_notes: { repo: string; lines: string[] }[];
  work: { requests: { method: string; path: string; status: number; note: string }[]; writes: number; remaining: string | null; decisions: { type: string; kind: string; output: string; confidence: number; policy_row: string | null }[] };
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** "2026-11-20T10:00:00Z" -> "10:00 UTC on 2026-11-20 (in about 42 minutes)" */
export function resetText(iso: string | null, nowIso: string): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  const d = new Date(t).toISOString();
  const base = `${d.slice(11, 16)} UTC on ${d.slice(0, 10)}`;
  const ms = t - Date.parse(nowIso);
  if (Number.isNaN(ms)) return base;
  if (ms <= 0) return `${base} (that time has passed: try again)`;
  const min = Math.max(1, Math.round(ms / 60000));
  return `${base} (in about ${min} ${plural(min, "minute", "minutes")})`;
}

const TYPE_WORD: Record<Evidence["type"], string> = {
  commit: "Commit",
  trailer_commit: "Co-authored commit",
  tests: "Tests",
  docs: "Docs",
  workflow: "CI workflow",
  ci_run: "CI run · passing",
  release: "Release",
  language: "Language",
  contributors: "Contributors",
  repo: "Repository",
};

export function chipsOf(evs: Evidence[]): ChipView[] {
  const order: Evidence["type"][] = ["commit", "trailer_commit", "tests", "docs", "workflow", "ci_run", "release", "contributors", "language", "repo"];
  const out: ChipView[] = [];
  for (const type of order) {
    const list = evs.filter((e) => e.type === type);
    if (list.length === 0) continue;
    const first = list[0]!;
    const detail = type === "release" ? first.label.replace(/^release\s+/, "") : type === "tests" ? "" : "";
    out.push({ text: `${TYPE_WORD[type]}${detail ? " " + detail : ""}`, url: first.url, more: list.length - 1 });
  }
  return out;
}

function authorLineFor(c: Claim, rep: RepoReport | undefined): string {
  const fork = c.flags.includes("fork_contribution");
  const a = rep?.authorship;
  const role = fork ? "Fork contribution" : c.authorship.outcome === "author" ? "Author" : "Co-author";
  if (!a) return role;
  let detail: string;
  if (fork) detail = `${a.counts.subject} own ${plural(a.counts.subject, "commit", "commits")} · fork of ${a.fork.parent ?? "an upstream project"}: inherited history not counted`;
  else if (c.authorship.outcome === "co_author" && a.counts.subject === 0) detail = `${a.counts.trailer_verified} ${plural(a.counts.trailer_verified, "commit", "commits")} co-authored (trailer checked against the account id)`;
  else detail = `${a.counts.subject} of ${a.counts.human} human commits`;
  if (a.counts.bot > 0) detail += ` · ${a.counts.bot} bot ${plural(a.counts.bot, "commit", "commits")} not credited`;
  return `${role} · ${detail}`;
}

function excludedFor(rep: RepoReport): ExcludedView {
  const a = rep.authorship!;
  const verdict = a.outcome === "not_author" ? "Not author" : a.outcome === "unknown" ? "Authorship unknown" : a.outcome === "co_author" ? "Co-author" : "Author";
  let why: string;
  if (a.rule === "D1-no-commit-data") why = a.share_of;
  else if (a.fork.is_fork) why = `Fork of ${a.fork.parent ?? "an upstream project"} with no commit of this account to credit; inherited history is not counted`;
  else if (a.rule === "D1-empty-repository") why = "Empty repository: no commits, nothing to attribute";
  else {
    why = `${a.counts.subject} of ${a.counts.human} human commits are by this account (matched by account id, never by name)`;
    const near = a.lookalikes[0];
    if (near) {
      const count = a.by_account.find((x) => x.id === near.id)!.commits;
      const which = count === a.counts.human ? "the rest belong" : `${count} of ${a.counts.human} ${count === 1 ? "belongs" : "belong"}`;
      why += `; ${which} to ${near.login}, a near-duplicate name, and nothing is credited on a name`;
    }
  }
  return { repo: rep.repo, verdict, why };
}

const NO_MEASUREMENT = "No measurement in the records we read";

export function cvRowOf(b: BulletVerdict): CvRowView {
  const mark = b.verdict === "backed" ? "✓" : b.verdict === "partially_backed" ? "±" : "✕";
  const word = b.verdict === "backed" ? "Backed" : b.verdict === "partially_backed" ? "Partly backed" : "Unbacked";
  const noMeasure = b.unverifiable.find((u) => (u.kind === "metric" || u.kind === "outcome") && /no benchmark|recorded measurement|not a measurement/i.test(u.reason));
  const role = b.unverifiable.find((u) => u.kind === "role");
  const note = noMeasure ? NO_MEASUREMENT : role ? "A role among people: commit records cannot show it" : b.verdict === "unbacked" ? "Nothing in the records we read backs it" : b.verdict === "partially_backed" ? "Some parts are backed, some are not" : "Every checkable part has evidence";
  return {
    bullet: b.bullet,
    verdict: b.verdict,
    mark,
    word,
    note,
    reason: b.reason,
    repo: b.repo,
    matched: b.matched.map((m) => ({ part: m.part, evidence: m.evidence.map((e) => ({ type: e.type, label: e.label, url: e.url })), note: m.note ?? null })),
    unverifiable: b.unverifiable.map((u) => ({ part: u.part, reason: u.reason })),
  };
}

export function buildView(r: RunResult): View {
  const s = r.scan;
  const counts: Record<Strength, number> = { proven: 0, supported: 0, weak: 0 };
  for (const c of r.claims) counts[c.strength]++;
  const repos = s?.repos ?? [];
  const analysed = repos.filter((x) => x.status !== "not_analysed").length;
  const found = repos.length;
  const nowIso = r.at;
  const held = r.gate.gate !== "publish_to_draft";

  const claims: ClaimView[] = r.claims.map((c) => ({
    id: c.id,
    repo: c.repo,
    strength: c.strength,
    mark: STRENGTH_MARK[c.strength],
    word: STRENGTH_WORD[c.strength],
    text: c.text,
    rule_id: c.rule.id,
    rule_why: c.rule.why,
    author_line: authorLineFor(c, repos.find((x) => x.repo === c.repo)),
    confidence: c.confidence,
    chips: chipsOf(c.evidence),
    evidence: c.evidence.map((e) => ({ type: e.type, label: e.label, url: e.url })),
    absent: [...c.absent],
    context: [...c.context],
    partial_reasons: [...c.partial_reasons],
    held,
  }));

  const excluded = repos.filter((x) => x.status !== "not_analysed" && x.authorship && x.claims.length === 0).map(excludedFor);
  const notAnalysed: NotAnalysedView[] = (s?.not_analysed ?? []).map((n) => ({ repo: n.repo, reason: n.reason.replace(/^not analysed:\s*/, "") }));

  // why a result is partial, in one line: the cause that applies to the repositories that were not read
  const limitHit = r.calls.some((c) => c.rate_limited) || notAnalysed.some((n) => /rate limit/i.test(n.reason)) || (!!s?.error && /rate limit/i.test(s.error));
  const atMost = notAnalysed.some((n) => /reads \d+ repositories at most/i.test(n.reason));
  const resets = [...new Set((s?.not_analysed ?? []).map((n) => n.reset_at).filter(Boolean) as string[])];
  const resetHint = resetText(limitHit ? resets[0] ?? r.rate.reset_at : null, nowIso);
  const nothingRead = !!s?.error || (found === 0 && !r.refused);
  let headline: string | null = null;
  if (r.partial) {
    const cause = limitHit || /rate limit/i.test(s?.error ?? "") ? "rate limit" : atMost ? "read limit without a key" : s?.error ? "could not be read" : "some lookups failed";
    headline = nothingRead
      ? `PARTIAL: nothing could be read (${cause}); this is not a finding about the account.`
      : `PARTIAL: ${analysed} of ${found} repositories analysed (${cause}); the rest are unknown, not empty.`;
  }

  const atMostN = /reads (\d+) repositories at most/.exec(notAnalysed.map((n) => n.reason).join(" "))?.[1];
  const partialHint = !r.partial
    ? null
    : limitHit
      ? resetHint
        ? `The rate limit resets at ${resetHint}. Try the same name again then; what was read is kept in this tab.`
        : "Try the same name again later; what was read is kept in this tab."
      : atMost
        ? `Without a key this scan reads ${atMostN ?? "a few"} repositories at most (60 requests an hour, about 9 for each repository). Type an unread repository as owner/repo to read it.`
        : null;

  const coverageLine = nothingRead
    ? "of 0 repositories analysed: nothing was read, so these are not zeros but unknown"
    : `of ${analysed} ${plural(analysed, "repository", "repositories")} analysed${found > analysed ? ` · ${found - analysed} not read (unknown, not empty)` : ""}`;

  const notes = repos
    .filter((x) => x.authorship)
    .map((x) => {
      const a = x.authorship!;
      if (a.rule === "D1-no-commit-data") return { repo: x.repo, lines: [`unknown by ${a.rule}: ${a.share_of}`] };
      const lines = [`${a.outcome}${a.share !== null ? ` (share ${fmtShare(a.share)})` : ""} by ${a.rule}: ${a.counts.subject} of ${a.counts.human} human commits by account id ${a.subject.id}; confidence ${a.confidence}`];
      for (const n of a.notes) lines.push(`Note: ${n}`);
      for (const l of a.lookalikes) lines.push(`Near-duplicate account: ${l.login} (id ${l.id}${l.created_at ? `, created ${l.created_at.slice(0, 10)}` : ""}): ${l.why}`);
      return { repo: x.repo, lines };
    });

  return {
    error: s?.error ?? null,
    refused: r.refused?.reason ?? null,
    counts,
    counted: repos.some((r) => r.authorship && r.authorship.rule !== "D1-no-commit-data"),
    analysed,
    found,
    partial: r.partial,
    partial_headline: headline,
    partial_reasons: [...r.partial_reasons],
    reset_hint: resetHint,
    partial_hint: partialHint,
    coverage_line: coverageLine,
    claims,
    excluded,
    not_analysed: notAnalysed,
    cv: r.bullets.map(cvRowOf),
    gate: { gate: r.gate.gate, policy_row: r.gate.policy_row, description: r.gate.description, flags: [...r.gate.flags] },
    asks: r.asks.map((a) => a.text),
    authorship_notes: notes,
    work: {
      requests: r.calls.map((c) => ({ method: c.method, path: c.path, status: c.status, note: c.skipped ? "not sent: the rate limit was already reached" : c.rate_limited ? "rate limit answer" : "" })),
      writes: r.calls.filter((c) => c.method !== "GET").length,
      remaining: r.rate.remaining !== null ? `${r.rate.remaining} of ${r.rate.limit}${r.rate.reset_at ? ` left, resets ${r.rate.reset_at}` : " left"}` : null,
      decisions: r.decisions.map((d) => ({ type: d.type, kind: d.kind, output: JSON.stringify(d.output), confidence: d.confidence, policy_row: d.policy_row })),
    },
  };
}
