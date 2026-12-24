// Shapes shared by the Proof Ledger modules. Everything here is plain data (JSON-serialisable).
import type { CallRecord, RateState } from "../github/client";

export type AuthorshipOutcome = "author" | "co_author" | "not_author" | "unknown";
export type Strength = "proven" | "supported" | "weak";
export type Gate = "publish_to_draft" | "ask_owner" | "withdraw_claim" | "refuse";
export type Verdict = "backed" | "partially_backed" | "unbacked";

export interface Account {
  login: string;
  id: number;
  name: string | null;
  created_at: string | null;
  type: string | null;
}

export interface Trailer {
  name: string;
  email: string;
  /** account id embedded in an `<id>+<login>@users.noreply.github.com` address; null for any other address */
  noreply_id: number | null;
}

export interface CommitInfo {
  sha: string;
  url: string;
  message: string;
  date: string | null;
  /** the account GitHub linked to the commit author address; null when the address links to no account */
  account_id: number | null;
  account_login: string | null;
  account_type: string | null;
  is_bot: boolean;
  git_name: string | null;
  git_email: string | null;
  trailers: Trailer[];
}

export interface WorkflowRun {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  created_at: string;
  url: string;
  /** workflow file the run belongs to (`.github/workflows/ci.yml`), or `dynamic/...` for runs GitHub itself starts (Pages builds); null when the answer has no path */
  path: string | null;
  event: string | null;
}

export interface ReleaseInfo {
  tag: string;
  url: string;
  published_at: string | null;
  author_id: number | null;
  draft: boolean;
  prerelease: boolean;
}

/** One request that failed in a way that is not a plain "not found". */
export interface Gap {
  endpoint: string;
  status: number;
  reason: string;
  reset_at?: string | null;
}

export interface RepoFacts {
  full_name: string;
  html_url: string;
  default_branch: string;
  owner: { login: string; id: number; type: string };
  fork: boolean;
  parent: { full_name: string; html_url: string } | null;
  created_at: string | null;
  pushed_at: string | null;
  description: string;
  languages: Record<string, number>;
  commits: CommitInfo[];
  /** total number of commits on the default branch when known (Link header), else the number seen */
  commits_total: number | null;
  commits_truncated: boolean;
  /** commits by the subject found with the author= query (fork or truncated history), verified by account id */
  author_query: CommitInfo[] | null;
  /** how many commits the subject has when the author= query filled its page of 100 (Link header of a per_page=1 query); null = not needed or not known */
  author_total?: number | null;
  contributors: { login: string; contributions: number }[] | null;
  root: { name: string; type: string; path: string }[];
  /** prose files (Markdown, text) in the root and one directory level; only looked for when GitHub reports no code language at all */
  prose: string[];
  tests: { present: boolean; paths: string[]; dirs_checked: { path: string; status: number }[] };
  ci: { workflows: string[]; /** runs of a workflow file that exists in the repository: the only runs counted as CI */ runs: WorkflowRun[]; /** runs that belong to no workflow file in the repository (Pages builds, deleted workflows): listed, never counted */ other_runs: WorkflowRun[]; latest: WorkflowRun | null; green: boolean; workflow_lookup: number; runs_lookup: number };
  releases: ReleaseInfo[];
  readme: { text: string | null; url: string };
  /** every endpoint asked for and the status it gave (so "no tests" can say it was looked up) */
  lookups: { endpoint: string; status: number }[];
  gaps: Gap[];
}

export interface Authorship {
  repo: string;
  subject: { login: string; id: number };
  outcome: AuthorshipOutcome;
  rule: string;
  /** the share used for the decision, with what it is a share of */
  share: number | null;
  share_of: string;
  confidence: number;
  confidence_reasons: string[];
  counts: {
    total: number | null;
    seen: number;
    human: number;
    bot: number;
    subject: number;
    other_accounts: number;
    unlinked: number;
    trailer_verified: number;
    trailer_unverified: number;
  };
  subject_commits: { sha: string; url: string }[];
  trailer_commits: { sha: string; url: string }[];
  bot_accounts: { login: string; commits: number }[];
  by_account: { login: string | null; id: number | null; commits: number; bot: boolean }[];
  excluded: { sha: string; url: string; account_login: string | null; account_id: number | null; reason: string }[];
  unverified_trailers: { sha: string; name: string; email: string; account_lookup: "no_account" | "not_checked" | "found" }[];
  lookalikes: { login: string; id: number; created_at: string | null; why: string }[];
  fork: { is_fork: boolean; parent: string | null };
  flags: string[];
  notes: string[];
}

export interface Evidence {
  type: "commit" | "trailer_commit" | "tests" | "docs" | "workflow" | "ci_run" | "release" | "language" | "contributors" | "repo";
  label: string;
  url: string;
  ref?: string;
}

export interface Claim {
  id: string; // "<topic>@<owner/repo>"
  topic: string;
  repo: string;
  text: string;
  strength: Strength;
  rule: { id: string; why: string };
  authorship: { outcome: AuthorshipOutcome; share: number | null; share_of: string; confidence: number };
  confidence: number;
  evidence: Evidence[];
  absent: string[]; // signals that were looked up and not found
  context: string[]; // supporting context (e.g. language bytes); never the proof itself
  partial: boolean;
  partial_reasons: string[];
  flags: string[];
}

export interface RepoReport {
  repo: string;
  status: "analysed" | "partial" | "not_analysed";
  reason?: string;
  reset_at?: string | null;
  facts?: RepoFacts;
  authorship?: Authorship;
  claims: Claim[];
}

export interface ScanResult {
  target: string;
  kind: "user" | "repo";
  error: string | null;
  subject: Account | null;
  subject_source: "signed_in" | "target_owner";
  repos: RepoReport[];
  not_analysed: { repo: string; reason: string; reset_at: string | null }[];
  partial: boolean;
  partial_reasons: string[];
  d1: { outcome: AuthorshipOutcome; share: number | null; confidence: number; reason: string };
  claims: Claim[];
  language_context: { repos_counted: number; total_bytes: number; by_language: Record<string, number> } | null;
  rate: RateState;
  calls: CallRecord[];
  at: string;
}

export interface BulletVerdict {
  bullet: string;
  verb: string; // first word
  verdict: Verdict;
  matched: { part: string; kind: string; evidence: Evidence[]; note?: string }[];
  unverifiable: { part: string; reason: string; /** what kind of part it was: authorship, language, tests, ci, metric, outcome, role, term ... */ kind?: string }[];
  repo: string | null;
  reason: string;
}

export interface Decision5 {
  gate: Gate;
  policy_row: string;
  description: string;
  impact: "low" | "medium" | "high";
  confidence: number;
  flags: string[];
}
