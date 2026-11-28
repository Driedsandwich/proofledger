// A fake GitHub for tests and demos: answers from recorded (fictional) responses, records every write.
//  - Lookup: exact "METHOD /path?query" first, then the same without per_page (the fixture README says per_page is
//    ignored where the query carries no meaning; f12/f13 do have two keys that differ only by per_page, so exact wins).
//  - A GET with no recorded answer is a 404 and is listed in `misses`.
//  - Every non-GET is a recorded write. Writes change the mock's own state where the next run must see it
//    (an opened PR shows up in the open-PR list), so a repeated run can be tested for idempotency.
//  - Not in the fixtures, added here and listed in `synthesized`: GET /repos/{o}/{r}/git/ref/heads/{branch}
//    (the base commit for a new branch) and the answers to writes (201 with a number / blob id).
import type { ApiResponse, Transport, TransportRequest } from "./client";
import { blobSha } from "./gitsha";
import { decodeBase64Utf8 } from "./client";

export interface FixtureFile {
  scenario?: string;
  now?: string;
  responses: Record<string, { status: number; headers?: Record<string, string>; body: unknown }>;
}

export interface WriteRecord {
  method: string;
  path: string;
  body: any;
}

function stripPerPage(key: string): string {
  const [m, rest] = [key.slice(0, key.indexOf(" ")), key.slice(key.indexOf(" ") + 1)];
  const q = rest.indexOf("?");
  if (q < 0) return key;
  const parts = rest
    .slice(q + 1)
    .split("&")
    .filter((p) => !p.startsWith("per_page="));
  return `${m} ${rest.slice(0, q)}${parts.length ? "?" + parts.join("&") : ""}`;
}

export class FixtureGitHub {
  /** every GET that reached the fake (what the transport saw, not what the client logged) */
  readonly gets: string[] = [];
  readonly writes: WriteRecord[] = [];
  readonly misses: string[] = [];
  readonly synthesized: string[] = [];
  readonly now: string;
  private readonly exact = new Map<string, FixtureFile["responses"][string]>();
  private readonly loose = new Map<string, FixtureFile["responses"][string]>();
  private nextPr = 1;
  private ids = 0;
  /** files written on a branch by this mock: "repo@branch:path" -> text and blob id */
  private readonly branchFiles = new Map<string, { text: string; sha: string }>();
  private readonly branches = new Set<string>();

  constructor(files: FixtureFile[], private readonly botLogin = "proofledger-app[bot]") {
    this.now = files.find((f) => f.now)?.now ?? "2026-11-20T09:00:00Z";
    for (const f of files) {
      for (const [k, v] of Object.entries(f.responses)) {
        this.exact.set(k, JSON.parse(JSON.stringify(v)));
        this.loose.set(stripPerPage(k), JSON.parse(JSON.stringify(v)));
      }
    }
    for (const [k, v] of this.exact) {
      const m = /^GET \/repos\/([^/]+\/[^/]+)\/pulls\?state=open$/.exec(k);
      if (m && Array.isArray(v.body)) for (const pr of v.body as any[]) this.nextPr = Math.max(this.nextPr, (pr.number ?? 0) + 1);
    }
  }

  /** Open pull requests of a repository as the mock holds them now (after any writes). */
  openPrs(repo: string): any[] {
    const hit = this.exact.get(`GET /repos/${repo}/pulls?state=open`);
    return Array.isArray(hit?.body) ? (hit!.body as any[]) : [];
  }

  readonly transport: Transport = async (req: TransportRequest): Promise<ApiResponse> => {
    if (req.method === "GET") return this.read(req.path);
    return this.write(req);
  };

  private read(path: string): ApiResponse {
    const key = `GET ${path}`;
    this.gets.push(path);
    const hit = this.exact.get(key) ?? this.loose.get(stripPerPage(key));
    if (hit) return { status: hit.status, headers: { ...(hit.headers ?? {}) }, body: JSON.parse(JSON.stringify(hit.body)) };
    // a file read on a branch: what this mock wrote there, else what the default branch holds
    const onBranch = /^\/repos\/([^/]+\/[^/]+)\/contents\/([^?]+)\?ref=(.+)$/.exec(path);
    if (onBranch) {
      const [, repo, file, enc] = onBranch;
      const w = this.branchFiles.get(`${repo}@${decodeURIComponent(enc!)}:${file}`);
      if (w) return { status: 200, headers: {}, body: { name: file!.split("/").pop(), path: file, sha: w.sha, text: w.text } };
      const main = this.exact.get(`GET /repos/${repo}/contents/${file}`);
      if (main) return { status: main.status, headers: { ...(main.headers ?? {}) }, body: JSON.parse(JSON.stringify(main.body)) };
    }
    const ref = /^\/repos\/([^/]+\/[^/]+)\/git\/ref\/heads\/(.+)$/.exec(path);
    if (ref) {
      this.synthesized.push(key);
      return { status: 200, headers: {}, body: { ref: `refs/heads/${ref[2]}`, object: { sha: "f".repeat(40) } } };
    }
    this.misses.push(key);
    return { status: 404, headers: {}, body: { message: "Not Found (no recorded answer in the fixtures)" } };
  }

  private write(req: TransportRequest): ApiResponse {
    this.writes.push({ method: req.method, path: req.path, body: JSON.parse(JSON.stringify(req.body ?? null)) });
    const body = req.body as any;
    let m: RegExpExecArray | null;
    if ((m = /^\/repos\/([^/]+\/[^/]+)\/pulls$/.exec(req.path)) && req.method === "POST") {
      const number = this.nextPr++;
      const pr = {
        number,
        state: "open",
        title: body.title,
        user: { login: this.botLogin, id: 1100, type: "Bot" },
        head: { ref: String(body.head).replace(/^[^:]*:/, "") },
        base: { ref: body.base },
        body: body.body,
        draft: !!body.draft,
        html_url: `https://github.invalid/${m[1]}/pull/${number}`,
        merged: false,
      };
      const key = `GET /repos/${m[1]}/pulls?state=open`;
      const list = this.exact.get(key);
      if (list && Array.isArray(list.body)) (list.body as any[]).push(pr);
      else this.exact.set(key, { status: 200, body: [pr] });
      this.loose.set(stripPerPage(key), this.exact.get(key)!);
      this.synthesized.push(`${req.method} ${req.path}`);
      return { status: 201, headers: {}, body: pr };
    }
    if ((m = /^\/repos\/([^/]+\/[^/]+)\/git\/refs$/.exec(req.path)) && req.method === "POST") {
      const name = String(body?.ref ?? "");
      this.synthesized.push(`${req.method} ${req.path}`);
      if (this.branches.has(`${m[1]}@${name}`)) return { status: 422, headers: {}, body: { message: "Reference already exists" } };
      this.branches.add(`${m[1]}@${name}`);
      return { status: 201, headers: {}, body: { ref: name } };
    }
    if ((m = /^\/repos\/([^/]+\/[^/]+)\/contents\/(.+)$/.exec(req.path)) && req.method === "PUT") {
      const text = typeof body?.content === "string" ? decodeBase64Utf8(body.content) : "";
      this.synthesized.push(`${req.method} ${req.path}`);
      // like the real API: updating a file that already exists needs its current blob id
      const onBranch = this.branchFiles.get(`${m[1]}@${body?.branch}:${m[2]}`);
      const main = this.exact.get(`GET /repos/${m[1]}/contents/${m[2]}`);
      const known = onBranch ? { sha: onBranch.sha as string | null } : main && main.status === 200 ? { sha: ((main.body as any)?.sha ?? null) as string | null } : null;
      if (known) {
        if (!body?.sha) return { status: 422, headers: {}, body: { message: "Invalid request: \"sha\" wasn't supplied." } };
        if (known.sha && body.sha !== known.sha) return { status: 409, headers: {}, body: { message: "does not match" } };
      }
      const sha = blobSha(text);
      this.branchFiles.set(`${m[1]}@${body?.branch}:${m[2]}`, { text, sha });
      return { status: 201, headers: {}, body: { content: { path: m[2], sha } } };
    }
    if ((m = /^\/repos\/([^/]+\/[^/]+)\/pulls\/(\d+)$/.exec(req.path)) && req.method === "PATCH") {
      const key = `GET /repos/${m[1]}/pulls?state=open`;
      const list = this.exact.get(key);
      const pr = Array.isArray(list?.body) ? (list!.body as any[]).find((p) => p.number === Number(m![2])) : undefined;
      if (pr && typeof body?.body === "string") pr.body = body.body;
      this.synthesized.push(`${req.method} ${req.path}`);
      return { status: 200, headers: {}, body: pr ?? {} };
    }
    this.synthesized.push(`${req.method} ${req.path}`);
    return { status: 201, headers: {}, body: { id: ++this.ids, html_url: `https://github.invalid${req.path}#${this.ids}` } };
  }
}
