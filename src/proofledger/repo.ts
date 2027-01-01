// Reads one repository from the public API into plain facts. One attempt per endpoint, no retry.
// What cannot be read is recorded as a gap (never guessed): the caller turns gaps into "partial".
import { fileText, lastPageFromLink, type ApiResponse, type GitHubClient } from "../github/client";
import type { CommitInfo, Gap, ReleaseInfo, RepoFacts, Trailer, WorkflowRun } from "./types";

const NOREPLY = /^(\d+)\+[^@\s]+@users\.noreply\.github\.com$/i;

export function parseTrailers(message: string): Trailer[] {
  const out: Trailer[] = [];
  for (const line of message.split(/\r?\n/)) {
    const m = /^\s*co-authored-by:\s*(.*?)\s*<([^>\s]+)>\s*$/i.exec(line);
    if (!m) continue;
    const id = NOREPLY.exec(m[2]!);
    out.push({ name: m[1]!, email: m[2]!, noreply_id: id ? Number(id[1]) : null });
  }
  return out;
}

export function normCommit(c: any): CommitInfo {
  const a = c?.author ?? null;
  const login: string | null = a?.login ?? null;
  const type: string | null = a?.type ?? null;
  const message: string = c?.commit?.message ?? "";
  return {
    sha: String(c?.sha ?? ""),
    url: String(c?.html_url ?? ""),
    message,
    date: c?.commit?.author?.date ?? null,
    account_id: typeof a?.id === "number" ? a.id : null,
    account_login: login,
    account_type: type,
    is_bot: type === "Bot" || (login !== null && /\[bot\]$/i.test(login)),
    git_name: c?.commit?.author?.name ?? null,
    git_email: c?.commit?.author?.email ?? null,
    trailers: parseTrailers(message),
  };
}

const TEST_DIRS = new Set(["tests", "test", "__tests__", "spec", "specs"]);
const TEST_FILE = /(^test_.*\.py$|_test\.(go|py|rb|rs)$|\.(test|spec)\.(js|jsx|ts|tsx|mjs)$|Test\.java$)/;

export async function fetchRepoFacts(
  gh: GitHubClient,
  fullName: string,
  subjectLogin: string,
): Promise<{ facts: RepoFacts | null; failure: Gap | null }> {
  const lookups: { endpoint: string; status: number }[] = [];
  const gaps: Gap[] = [];
  const call = async (suffix: string, required = false): Promise<ApiResponse> => {
    const path = `/repos/${fullName}${suffix}`;
    const res = await gh.get(path);
    lookups.push({ endpoint: suffix || "(repository)", status: res.status });
    const ok = res.status === 200 || (res.status === 404 && !required);
    if (!ok) {
      gaps.push({
        endpoint: suffix || "(repository)",
        status: res.status,
        reason: res.rateLimited ? "API rate limit reached" : res.error ?? `HTTP ${res.status}`,
        reset_at: res.rateLimited ? gh.rate.reset_at : undefined,
      });
    }
    return res;
  };

  const meta = await call("", true);
  if (meta.status !== 200 || !meta.body) return { facts: null, failure: gaps[0] ?? { endpoint: "(repository)", status: meta.status, reason: "not readable" } };
  const m = meta.body;

  const langRes = await call("/languages", true);
  const languages: Record<string, number> = langRes.status === 200 && langRes.body && typeof langRes.body === "object" ? langRes.body : {};

  const commitsRes = await call("/commits?per_page=100", true);
  let commits: CommitInfo[] = [];
  if (commitsRes.status === 200 && Array.isArray(commitsRes.body)) commits = commitsRes.body.map(normCommit);
  else if (commitsRes.status === 409) {
    // an empty repository has no commits; not a failure
    gaps.pop();
  }
  const commitsOk = commitsRes.status === 200 || commitsRes.status === 409;
  const isFork = !!m.fork;
  const full = commits.length >= 100;
  let total: number | null = commitsOk ? commits.length : null;
  if (commitsOk && (full || isFork)) {
    const one = await call("/commits?per_page=1");
    const last = one.status === 200 ? lastPageFromLink(one.headers["link"]) : null;
    if (last !== null) total = last;
    else if (one.status === 200 && Array.isArray(one.body) && !full) total = commits.length;
    else if (full) total = null; // history is longer than the page we saw and the total is unknown
  }
  let authorQuery: CommitInfo[] | null = null;
  let authorTotal: number | null = null;
  if (commitsOk && (isFork || (full && (total === null || total > commits.length)))) {
    const q = await call(`/commits?author=${encodeURIComponent(subjectLogin)}&per_page=100`);
    if (q.status === 200 && Array.isArray(q.body)) authorQuery = q.body.map(normCommit);
    if (authorQuery && authorQuery.length >= 100) {
      // the page is full, so 100 is only a lower bound: learn the real number the same way as the total
      const one = await call(`/commits?author=${encodeURIComponent(subjectLogin)}&per_page=1`);
      authorTotal = one.status === 200 ? lastPageFromLink(one.headers["link"]) : null;
      if (authorTotal === null && total !== null && total > authorQuery.length && !gaps.some((g) => g.endpoint.startsWith("/commits?author="))) {
        gaps.push({ endpoint: `/commits?author=${encodeURIComponent(subjectLogin)}&per_page=1`, status: one.status, reason: "only the first 100 commits by the account were read and their total is unknown" });
      }
    }
  }
  let contributors: RepoFacts["contributors"] = null;
  if (isFork) {
    const cr = await call("/contributors");
    if (cr.status === 200 && Array.isArray(cr.body)) contributors = cr.body.map((x: any) => ({ login: String(x.login), contributions: Number(x.contributions) }));
  }

  // tests: look in tests/ and in any other conventional test folder or root test file
  const root = await call("/contents/");
  const rootEntries: any[] = root.status === 200 && Array.isArray(root.body) ? root.body : [];
  const testPaths: string[] = [];
  const dirsChecked: { path: string; status: number }[] = [];
  const testsRes = await call("/contents/tests");
  dirsChecked.push({ path: "tests", status: testsRes.status });
  if (testsRes.status === 200 && Array.isArray(testsRes.body)) for (const e of testsRes.body) if (e.type === "file") testPaths.push(String(e.path));
  for (const e of rootEntries) {
    if (e.type === "dir" && TEST_DIRS.has(String(e.name).toLowerCase()) && e.name !== "tests") {
      const r = await call(`/contents/${e.path}`);
      dirsChecked.push({ path: String(e.path), status: r.status });
      if (r.status === 200 && Array.isArray(r.body)) for (const f of r.body) if (f.type === "file") testPaths.push(String(f.path));
    }
    if (e.type === "file" && TEST_FILE.test(String(e.name))) testPaths.push(String(e.path));
  }

  // no code language at all: look for prose files (a notes or documentation repository), root plus up to 3 directories
  const prose: string[] = [];
  if (langRes.status === 200 && !Object.values(languages).some((n) => Number(n) > 0)) {
    const PROSE = /\.(md|markdown|mdx|rst|txt|adoc|org)$/i;
    for (const e of rootEntries) if (e.type === "file" && PROSE.test(String(e.name))) prose.push(String(e.path));
    for (const d of rootEntries.filter((e) => e.type === "dir" && !String(e.name).startsWith(".")).slice(0, 3)) {
      const r = await call(`/contents/${d.path}`);
      if (r.status === 200 && Array.isArray(r.body)) for (const f of r.body) if (f.type === "file" && PROSE.test(String(f.name))) prose.push(String(f.path));
    }
  }

  const wf = await call("/contents/.github/workflows");
  const workflows: string[] =
    wf.status === 200 && Array.isArray(wf.body) ? wf.body.filter((e: any) => e.type === "file" && /\.ya?ml$/i.test(e.name)).map((e: any) => String(e.path)) : [];
  const runsRes = await call("/actions/runs");
  const allRuns: WorkflowRun[] =
    runsRes.status === 200 && Array.isArray(runsRes.body?.workflow_runs)
      ? runsRes.body.workflow_runs.map((r: any) => ({
          id: Number(r.id),
          name: String(r.name ?? ""),
          status: String(r.status ?? ""),
          conclusion: r.conclusion ?? null,
          created_at: String(r.created_at ?? ""),
          url: String(r.html_url ?? ""),
          path: typeof r.path === "string" ? r.path.replace(/@.*$/, "") : null,
          event: typeof r.event === "string" ? r.event : null,
        }))
      : [];
  // only a run of a workflow file that exists in the repository is CI evidence of this repository; a run without a path
  // (an old recording) is taken to belong to the workflow that exists
  const known = new Set(workflows);
  const belongs = (r: WorkflowRun) => (r.path !== null ? known.has(r.path) : workflows.length > 0);
  const otherRuns = allRuns.filter((r) => !belongs(r));
  const runs = allRuns.filter(belongs);
  runs.sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0)); // newest first (the API order is not trusted)
  const latest = runs.find((r) => r.status === "completed") ?? null;

  const relRes = await call("/releases");
  const releases: ReleaseInfo[] =
    relRes.status === 200 && Array.isArray(relRes.body)
      ? relRes.body.map((r: any) => ({
          tag: String(r.tag_name ?? r.name ?? ""),
          url: String(r.html_url ?? ""),
          published_at: r.published_at ?? null,
          author_id: typeof r.author?.id === "number" ? r.author.id : null,
          draft: !!r.draft,
          prerelease: !!r.prerelease,
        }))
      : [];

  const readmeRes = await call("/readme");
  const readmeText = readmeRes.status === 200 ? fileText(readmeRes) : null;

  const facts: RepoFacts = {
    full_name: String(m.full_name ?? fullName),
    html_url: String(m.html_url ?? `https://github.com/${fullName}`),
    default_branch: String(m.default_branch ?? "main"),
    owner: { login: String(m.owner?.login ?? fullName.split("/")[0]), id: Number(m.owner?.id ?? 0), type: String(m.owner?.type ?? "User") },
    fork: isFork,
    parent: m.parent ? { full_name: String(m.parent.full_name), html_url: String(m.parent.html_url ?? "") } : null,
    created_at: m.created_at ?? null,
    pushed_at: m.pushed_at ?? null,
    description: String(m.description ?? ""),
    languages,
    commits,
    commits_total: total,
    commits_truncated: full && (total === null || total > commits.length),
    author_query: authorQuery,
    author_total: authorTotal,
    contributors,
    root: rootEntries.map((e) => ({ name: String(e.name), type: String(e.type), path: String(e.path) })),
    prose: prose.slice(0, 40),
    tests: { present: testPaths.length > 0, paths: testPaths, dirs_checked: dirsChecked },
    ci: {
      workflows,
      runs,
      other_runs: otherRuns,
      latest,
      green: latest?.conclusion === "success",
      workflow_lookup: wf.status,
      runs_lookup: runsRes.status,
    },
    releases,
    readme: { text: readmeText, url: `${String(m.html_url ?? "")}#readme` },
    lookups,
    gaps,
  };
  return { facts, failure: null };
}
