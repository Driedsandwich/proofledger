// Builds small fictional GitHub answers in the shape of the real API, for tests that are not the fixed cases.
// Nothing here is a recording of a real account. Fields a test does not care about are left out.
import type { FixtureFile } from "../src/github/fixture";

const H = { "x-ratelimit-remaining": "50", "x-ratelimit-limit": "60", "x-ratelimit-reset": "1795168800" };
const ok = (body: unknown) => ({ status: 200, headers: H, body });
const missing = () => ({ status: 404, headers: H, body: { message: "Not Found" } });

export interface FakeCommit {
  id: number | null;
  login: string | null;
  msg: string;
  name?: string;
}

export interface FakeRun {
  id: number;
  name: string;
  conclusion: string;
  created_at: string;
  /** the real API sends `path`; an old recording may not */
  path?: string;
  event?: string;
}

export interface FakeRepo {
  owner: { login: string; id: number };
  repo: string;
  commits: FakeCommit[];
  /** 409 "Git Repository is empty" instead of a commit list */
  empty?: boolean;
  /** a fork of `parent` (owner/repo): its history is the upstream's, the account's own commits are the ones with its id */
  fork?: { parent: string };
  languages?: Record<string, number>;
  description?: string;
  root?: { name: string; type: "file" | "dir" }[];
  /** files inside a root directory: "notes" -> ["week1.md"] */
  dirs?: Record<string, string[]>;
  tests?: string[];
  workflows?: string[];
  runs?: FakeRun[];
}

const sha = (i: number, salt: string) => (salt.charCodeAt(0).toString(16).padStart(2, "0") + i.toString(16).padStart(6, "0")).repeat(5).slice(0, 40);

export function repoFile(o: FakeRepo): FixtureFile {
  const full = `${o.owner.login}/${o.repo}`;
  const base = `GET /repos/${full}`;
  const r: FixtureFile["responses"] = {};
  r[`GET /users/${o.owner.login}`] = ok({ login: o.owner.login, id: o.owner.id, type: "User", name: null, created_at: "2022-01-01T00:00:00Z" });
  r[base] = ok({ full_name: full, html_url: `https://github.invalid/${full}`, default_branch: "main", owner: { login: o.owner.login, id: o.owner.id, type: "User" }, fork: !!o.fork, ...(o.fork ? { parent: { full_name: o.fork.parent, html_url: `https://github.invalid/${o.fork.parent}` } } : {}), description: o.description ?? "", pushed_at: "2026-11-01T00:00:00Z" });
  r[`${base}/languages`] = ok(o.languages ?? {});
  if (o.empty) r[`${base}/commits?per_page=100`] = { status: 409, headers: H, body: { message: "Git Repository is empty." } };
  else
    r[`${base}/commits?per_page=100`] = ok(
      o.commits.map((c, i) => ({
        sha: sha(i + 1, o.repo),
        html_url: `https://github.invalid/${full}/commit/${sha(i + 1, o.repo)}`,
        commit: { author: { name: c.name ?? c.login ?? "someone", email: c.id ? `${c.id}+${c.login}@users.noreply.github.com` : "x@example.invalid", date: "2026-01-01T00:00:00Z" }, message: c.msg },
        author: c.id && c.login ? { login: c.login, id: c.id, type: "User" } : null,
      })),
    );
  if (o.fork) {
    r[`${base}/commits?per_page=1`] = ok([r[`${base}/commits?per_page=100`]!.body instanceof Array ? (r[`${base}/commits?per_page=100`]!.body as unknown[])[0] : null]);
    r[`${base}/commits?author=${o.owner.login}&per_page=100`] = ok((r[`${base}/commits?per_page=100`]!.body as { author: { id: number } | null }[]).filter((c) => c.author?.id === o.owner.id));
    r[`${base}/contributors`] = ok([{ login: o.owner.login, contributions: o.commits.filter((c) => c.id === o.owner.id).length }]);
  }
  r[`${base}/contents/`] = o.empty ? missing() : ok((o.root ?? []).map((e) => ({ name: e.name, path: e.name, type: e.type })));
  for (const [d, files] of Object.entries(o.dirs ?? {})) r[`${base}/contents/${d}`] = ok(files.map((f) => ({ name: f, path: `${d}/${f}`, type: "file" })));
  r[`${base}/contents/tests`] = o.tests && o.tests.length > 0 ? ok(o.tests.map((t) => ({ name: t.split("/").pop(), path: t, type: "file" }))) : missing();
  r[`${base}/contents/.github/workflows`] = o.workflows && o.workflows.length > 0 ? ok(o.workflows.map((w) => ({ name: w.split("/").pop(), path: w, type: "file" }))) : missing();
  r[`${base}/actions/runs`] = ok({
    total_count: (o.runs ?? []).length,
    workflow_runs: (o.runs ?? []).map((x) => ({ id: x.id, name: x.name, status: "completed", conclusion: x.conclusion, created_at: x.created_at, html_url: `https://github.invalid/${full}/actions/runs/${x.id}`, ...(x.path ? { path: x.path } : {}), ...(x.event ? { event: x.event } : {}) })),
  });
  r[`${base}/releases`] = ok([]);
  r[`${base}/readme`] = missing();
  return { now: "2026-11-28T09:00:00Z", responses: r };
}

/** The owner's `<login>/portfolio` repository (or nothing, so the answer is a 404). */
export function portfolioFile(login: string, exists = true): FixtureFile {
  if (!exists) return { responses: {} };
  const b = `GET /repos/${login}/portfolio`;
  return {
    responses: {
      [b]: ok({ full_name: `${login}/portfolio`, default_branch: "main" }),
      [`${b}/pulls?state=open`]: ok([]),
      [`${b}/contents/README.md`]: ok({ name: "README.md", path: "README.md", sha: "3".repeat(40), text: "# Portfolio\n\nHand-written intro.\n" }),
    },
  };
}
