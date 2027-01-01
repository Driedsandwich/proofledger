// D2 claim extraction and D3 claim strength. Rules only (no model): every claim carries the exact evidence links and
// the id of the rule that produced its strength.
//
// Strength (thresholds closed by the project owner, see docs/SPEC.md):
//   S1 proven    = authored by the owner (account id) + tests present + latest CI run green
//   S2 supported = authored + at least one of: tests present, latest CI run green, a published release by the owner
//   S3 weak      = authored commits only
//   S4 weak      = co-author (not the main author): the repo's tests, CI and releases are not the owner's own work
//   S5 weak      = a contribution to a fork: only the owner's own commits count, never the upstream tests or CI
import { unreadSignals } from "./signals";
import type { Account, Authorship, Claim, Evidence, RepoFacts, Strength } from "./types";

const NOISE_LANGUAGES = new Set(["Shell", "Dockerfile", "Makefile", "CMake", "Batchfile", "PowerShell", "Procfile"]);

export function slugTopic(lang: string): string {
  return lang.trim().toLowerCase().replace(/\s+/g, "-");
}

export function primaryLanguage(languages: Record<string, number>, fallback: string | null): string | null {
  const entries = Object.entries(languages).filter(([, n]) => n > 0);
  const real = entries.filter(([k]) => !NOISE_LANGUAGES.has(k));
  const pool = real.length > 0 ? real : entries;
  if (pool.length === 0) return fallback;
  pool.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return pool[0]![0];
}

const first = (s: string) => s.split("\n")[0]!.slice(0, 80);
const fmt = (n: number) => n.toLocaleString("en-US");

function blob(f: RepoFacts, path: string): string {
  return `${f.html_url}/blob/${f.default_branch}/${path}`;
}

export function releasesByOwner(facts: RepoFacts, subject: Account) {
  return facts.releases.filter((r) => !r.draft && r.author_id === subject.id);
}

export function strengthFor(facts: RepoFacts, authorship: Authorship, subject: Account): { strength: Strength; rule: { id: string; why: string }; signals: { tests: boolean; ci_green: boolean; release: boolean } } {
  const tests = facts.tests.present;
  const ciGreen = facts.ci.workflows.length > 0 && facts.ci.green;
  const release = releasesByOwner(facts, subject).length > 0;
  const signals = { tests, ci_green: ciGreen, release };
  if (authorship.outcome === "author") {
    if (tests && ciGreen) return { strength: "proven", rule: { id: "S1-author-tests-green-ci", why: "authored by the owner (account id) + tests present + latest CI run green" }, signals };
    const unread = unreadSignals(facts);
    if (tests || ciGreen || release) {
      const have = [tests ? "tests" : "", ciGreen ? "green CI" : "", release ? "a release" : ""].filter(Boolean).join(" + ");
      const missing = (!tests && unread.tests) || (!ciGreen && (unread.workflows || unread.runs));
      const why = `authored by the owner + ${have}, but ${missing ? "tests and green CI together could not be verified" : "not tests and green CI together"}`;
      return { strength: "supported", rule: { id: "S2-author-one-signal", why }, signals };
    }
    const why = Object.values(unread).some(Boolean) ? "authored commits only: no additional evidence verified; some lookups failed" : "authored commits only: no tests, no green CI, no release by the owner";
    return { strength: "weak", rule: { id: "S3-authored-commits-only", why }, signals };
  }
  if (authorship.flags.includes("fork_contribution")) {
    return { strength: "weak", rule: { id: "S5-fork-contribution-weak", why: "a contribution to a fork: only the owner's own commits count; upstream tests, CI and history are not the owner's evidence" }, signals };
  }
  return { strength: "weak", rule: { id: "S4-not-sole-author-capped-weak", why: "the owner is a co-author, not the main author: repository tests, CI and releases are not credited to the owner" }, signals };
}

function absentLines(f: RepoFacts, subject: Account): string[] {
  const out: string[] = [];
  const unread = unreadSignals(f);
  if (!unread.tests && !f.tests.present) out.push(`no tests found (looked up ${f.tests.dirs_checked.map((d) => `contents/${d.path} -> ${d.status}`).join(", ")}; no test files in the root listing)`);
  if (!unread.workflows && f.ci.workflows.length === 0) out.push(`no CI workflow found (looked up contents/.github/workflows -> ${f.ci.workflow_lookup})`);
  else if (!unread.workflows && !unread.runs && !f.ci.latest) out.push(`a CI workflow exists but no completed run of it was found (actions/runs -> ${f.ci.runs_lookup})`);
  else if (f.ci.latest && !f.ci.green) out.push(`the latest completed CI run did not pass (conclusion: ${f.ci.latest.conclusion})`);
  const other = f.ci.other_runs;
  if (!unread.workflows && other.length > 0) {
    const names = [...new Set(other.map((r) => r.name).filter(Boolean))].slice(0, 2).map((n) => `"${n}"`).join(", ");
    out.push(`actions/runs lists ${other.length} run(s) of workflows that have no workflow file in the repository${names ? ` (for example ${names})` : ""}; they are not counted as CI`);
  } else if (!unread.workflows && !unread.runs && f.ci.workflows.length === 0) out.push(`no CI runs found (looked up actions/runs -> ${f.ci.runs_lookup}, 0 runs)`);
  if (!unread.releases && releasesByOwner(f, subject).length === 0) out.push(`no published release by the owner (releases: ${f.releases.length} listed)`);
  return out;
}

function partialReasons(f: RepoFacts): string[] {
  return f.gaps.map((g) => `${g.endpoint}: ${g.reason}${g.reset_at ? ` (resets ${g.reset_at})` : ""}`);
}

export function extractClaims(facts: RepoFacts, authorship: Authorship, subject: Account): Claim[] {
  const partialR = partialReasons(facts);
  const partial = partialR.length > 0;
  const lang = primaryLanguage(facts.languages, facts.parent ? null : null);
  const A = authorship.counts.subject;
  const mineLinks = authorship.subject_commits;

  const commitEvidence = (): Evidence[] =>
    mineLinks.slice(0, 12).map((c) => ({ type: "commit", label: `commit ${c.sha.slice(0, 7)}`, url: c.url, ref: c.sha }));

  // ---- a contribution to a fork or any repository the owner did not write: only the owner's own commits ----
  if (authorship.outcome === "not_author" && authorship.flags.includes("fork_contribution")) {
    const mine = facts.author_query?.filter((c) => c.account_id === subject.id) ?? facts.commits.filter((c) => c.account_id === subject.id);
    const docs = mine.length > 0 && mine.every((c) => /\b(docs?|documentation|readme|typos?|spelling|comment)\b/i.test(c.message));
    const topic = docs ? "docs-contribution" : "code-contribution";
    const parent = authorship.fork.parent ?? "the upstream project";
    const rule = { id: "S5-fork-contribution-weak", why: "a contribution to a fork: only the owner's own commits count; upstream tests, CI and history are not the owner's evidence" };
    return [
      {
        id: `${topic}@${facts.full_name}`,
        topic,
        repo: facts.full_name,
        text: `Contributed ${A} ${docs ? "documentation " : ""}commit${A === 1 ? "" : "s"} (${mine.map((c) => `"${first(c.message)}"`).join(", ")}) to ${parent} through the fork ${facts.full_name}`,
        strength: "weak",
        rule,
        authorship: { outcome: authorship.outcome, share: authorship.share, share_of: authorship.share_of, confidence: authorship.confidence },
        confidence: Math.round(authorship.confidence * (partial ? 0.8 : 1) * 100) / 100,
        evidence: [
          ...mine.slice(0, 12).map((c): Evidence => ({ type: "commit", label: `commit ${c.sha.slice(0, 7)}`, url: c.url, ref: c.sha })),
          ...(facts.contributors ? [{ type: "contributors" as const, label: `contributors list of the fork (${facts.contributors.length} accounts)`, url: `${facts.html_url}/graphs/contributors` }] : []),
        ],
        absent: [],
        context: [
          `${facts.full_name} is a fork of ${parent}; its history, tests, CI runs and languages belong to the upstream project and are not counted as this account's evidence.`,
          `Share of the fork's history by this account: ${A} of ${fmt(authorship.counts.total ?? authorship.counts.seen)} commits.`,
        ],
        partial,
        partial_reasons: partialR,
        flags: ["fork_contribution"],
      },
    ];
  }

  if (authorship.outcome !== "author" && authorship.outcome !== "co_author") return [];

  const topicLang = lang ?? facts.description.split(/\s+/)[0] ?? "general";
  const project = facts.gaps.some((g) => g.endpoint === "/languages") ? "project" : `${topicLang} project`;
  const docsOnly = !lang && facts.prose.length > 0;
  const topic = lang ? slugTopic(lang) : docsOnly ? "documentation" : "general";
  const s = strengthFor(facts, authorship, subject);
  const ev: Evidence[] = [];
  if (authorship.outcome === "co_author" && authorship.counts.subject === 0) {
    for (const c of authorship.trailer_commits) ev.push({ type: "trailer_commit", label: `co-authored commit ${c.sha.slice(0, 7)}`, url: c.url, ref: c.sha });
  } else ev.push(...commitEvidence());
  if (authorship.outcome === "author") {
    if (facts.tests.present) for (const p of facts.tests.paths.slice(0, 8)) ev.push({ type: "tests", label: p, url: blob(facts, p), ref: p });
    if (docsOnly) for (const p of facts.prose.slice(0, 12)) ev.push({ type: "docs", label: p, url: blob(facts, p), ref: p });
    for (const w of facts.ci.workflows.slice(0, 3)) ev.push({ type: "workflow", label: w, url: blob(facts, w), ref: w });
    if (facts.ci.green) {
      const greens = facts.ci.runs.filter((r) => r.status === "completed" && r.conclusion === "success").slice(0, 5);
      for (const r of greens) ev.push({ type: "ci_run", label: `CI run ${r.id} (${r.conclusion}, ${r.created_at.slice(0, 10)})`, url: r.url, ref: String(r.id) });
    }
    for (const r of releasesByOwner(facts, subject).slice(0, 5)) ev.push({ type: "release", label: `release ${r.tag}`, url: r.url, ref: r.tag });
  }

  const langBytes = facts.languages;
  const totalBytes = Object.values(langBytes).reduce((a, b) => a + b, 0);
  const context: string[] = [];
  if (lang && totalBytes > 0) context.push(`${lang}: ${fmt(langBytes[lang]!)} of ${fmt(totalBytes)} bytes in this repository (context only, not proof)`);
  const H = authorship.counts.human;
  if (docsOnly) context.push(`GitHub reports no programming language for this repository; ${facts.prose.length} prose file(s) (Markdown or text) were found (context only, not proof)`);

  let text: string;
  if (authorship.outcome === "author") {
    text = docsOnly ? `Wrote documentation in ${facts.full_name}: ${A} of ${H} human commits are by this account (${facts.prose.length} Markdown or text file${facts.prose.length === 1 ? "" : "s"})` : `Authored the ${project} ${facts.full_name}: ${A} of ${H} human commits are by this account`;
    const have = [s.signals.tests ? "tests" : "", s.signals.ci_green ? "a passing CI run" : "", s.signals.release ? "a published release" : ""].filter(Boolean);
    if (have.length > 0) text += `, with ${have.join(" and ")}`;
  } else {
    text = `Contributed to the ${docsOnly ? "documentation in" : project} ${facts.full_name} (co-authored ${authorship.counts.trailer_verified || A} commit${(authorship.counts.trailer_verified || A) === 1 ? "" : "s"})`;
    context.push(`This account authored ${A} commit${A === 1 ? "" : "s"} in ${facts.full_name}; the repository belongs to ${facts.owner.login}.`);
  }

  return [
    {
      id: `${topic}@${facts.full_name}`,
      topic,
      repo: facts.full_name,
      text,
      strength: s.strength,
      rule: s.rule,
      authorship: { outcome: authorship.outcome, share: authorship.share, share_of: authorship.share_of, confidence: authorship.confidence },
      confidence: Math.round(authorship.confidence * (partial ? 0.8 : 1) * 100) / 100,
      evidence: ev,
      absent: authorship.outcome === "author" ? absentLines(facts, subject) : [],
      context,
      partial,
      partial_reasons: partialR,
      flags: authorship.flags.includes("bot_commits") ? ["bot_commits"] : [],
    },
  ];
}

const RANK: Record<Strength, number> = { weak: 1, supported: 2, proven: 3 };
export const strengthRank = (s: string): number => (RANK as Record<string, number>)[s] ?? 0;
