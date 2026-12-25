// A small wrapper over the public GitHub REST API. Works in Node and in the browser (fetch is injected).
//  - No key needed for reads. If a token is given it is sent as a Bearer header and is never logged or stored.
//  - Every request is recorded in `calls` (method, path, status) so a run can show exactly what it did.
//  - Exactly one attempt per request: there is no retry loop. After the first rate-limit answer the client is
//    "exhausted" and later requests are not sent at all (they come back as skipped), so the quota is not hammered.
//  - Writes (anything but GET) need a token; without one they throw NoTokenError before anything is sent.

import { withDeadline } from "../core/util";

export interface ApiResponse {
  status: number; // 0 = not sent or network failure
  headers: Record<string, string>; // lower-case names
  body: any;
  rateLimited?: boolean;
  skipped?: boolean;
  error?: string;
}

export interface TransportRequest {
  method: string;
  path: string; // "/repos/o/r/commits?per_page=100"
  body?: unknown;
  token?: string;
}
export type Transport = (req: TransportRequest) => Promise<ApiResponse>;

export interface CallRecord {
  method: string;
  path: string;
  status: number;
  skipped?: boolean;
  rate_limited?: boolean;
}

export interface RateState {
  limit: number | null;
  remaining: number | null;
  reset_at: string | null; // ISO time
}

export class NoTokenError extends Error {
  constructor(what: string) {
    super(`${what} needs a GitHub token (GITHUB_TOKEN); none was given, so nothing was sent.`);
    this.name = "NoTokenError";
  }
}

/** GitHub ends a request it has worked on for 10 seconds; the rest is room for a large answer on a slow line. */
const REQUEST_LIMIT_MS = 30_000;

export function fetchTransport(apiBase = "https://api.github.com", fetchImpl: typeof fetch = fetch, timeoutMs = REQUEST_LIMIT_MS): Transport {
  return async (req) => {
    const headers: Record<string, string> = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
    if (req.token) headers.Authorization = `Bearer ${req.token}`;
    const init: RequestInit = { method: req.method, headers };
    if (req.body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(req.body);
    }
    try {
      const { res, text } = await withDeadline(
        async (signal) => {
          const res = await fetchImpl(apiBase + req.path, { ...init, signal });
          return { res, text: await res.text() };
        },
        timeoutMs,
        `GitHub ${req.method}`,
      );
      const out: Record<string, string> = {};
      res.headers.forEach((v, k) => (out[k.toLowerCase()] = v));
      let body: unknown = null;
      if (text) {
        try {
          body = JSON.parse(text);
        } catch {
          body = { message: text.slice(0, 200) };
        }
      }
      return { status: res.status, headers: out, body };
    } catch (err) {
      return { status: 0, headers: {}, body: null, error: err instanceof Error ? err.message : String(err) };
    }
  };
}

function epochToIso(v: string | undefined): string | null {
  if (!v || !/^\d+$/.test(v)) return null;
  return new Date(Number(v) * 1000).toISOString();
}

export class GitHubClient {
  readonly calls: CallRecord[] = [];
  readonly rate: RateState = { limit: null, remaining: null, reset_at: null };
  private exhaustedAt: { path: string; reset_at: string | null } | null = null;

  constructor(private readonly opts: { transport: Transport; token?: string }) {}

  get hasToken(): boolean {
    return !!this.opts.token;
  }
  get exhausted(): { path: string; reset_at: string | null } | null {
    return this.exhaustedAt;
  }

  private note(res: ApiResponse): void {
    const h = res.headers;
    if (h["x-ratelimit-limit"] !== undefined) this.rate.limit = Number(h["x-ratelimit-limit"]);
    if (h["x-ratelimit-remaining"] !== undefined) this.rate.remaining = Number(h["x-ratelimit-remaining"]);
    const reset = epochToIso(h["x-ratelimit-reset"]);
    if (reset) this.rate.reset_at = reset;
  }

  private isRateLimit(res: ApiResponse): boolean {
    if (res.status !== 403 && res.status !== 429) return false;
    const msg = typeof res.body?.message === "string" ? res.body.message : "";
    return res.headers["x-ratelimit-remaining"] === "0" || /rate limit/i.test(msg) || res.status === 429;
  }

  async get(path: string): Promise<ApiResponse> {
    if (this.exhaustedAt) {
      this.calls.push({ method: "GET", path, status: 0, skipped: true });
      return { status: 0, headers: {}, body: null, skipped: true, rateLimited: true, error: "not sent: the rate limit was already reached" };
    }
    const res = await this.opts.transport({ method: "GET", path, token: this.opts.token });
    this.note(res);
    const limited = this.isRateLimit(res);
    this.calls.push({ method: "GET", path, status: res.status, ...(limited ? { rate_limited: true } : {}) });
    if (limited) {
      this.exhaustedAt = { path, reset_at: this.rate.reset_at };
      return { ...res, rateLimited: true };
    }
    return res;
  }

  /** A write. Needs a token. Never retried. */
  async send(method: "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<ApiResponse> {
    if (!this.opts.token) throw new NoTokenError(`${method} ${path}`);
    const res = await this.opts.transport({ method, path, body, token: this.opts.token });
    this.note(res);
    this.calls.push({ method, path, status: res.status });
    return res;
  }

  /** Writes made so far (everything that is not a GET). */
  writes(): CallRecord[] {
    return this.calls.filter((c) => c.method !== "GET");
  }
}

// ---- decoding helpers (the real API sends base64 `content`; fixtures send `text` or `json`) ----
export function decodeBase64Utf8(b64: string): string {
  const bin = atob(b64.replace(/\s+/g, ""));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}
export function encodeBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

/** Text of a file from a contents / readme response, or null. */
export function fileText(res: ApiResponse): string | null {
  const b = res.body;
  if (res.status !== 200 || !b || Array.isArray(b)) return null;
  if (typeof b.text === "string") return b.text;
  if (typeof b.content === "string" && (b.encoding === "base64" || b.encoding === undefined)) {
    try {
      return decodeBase64Utf8(b.content);
    } catch {
      return null;
    }
  }
  return null;
}

/** Parsed JSON of a contents response (fixtures give `json`; the real API gives base64 JSON text). */
export function fileJson(res: ApiResponse): any | null {
  if (res.status === 200 && res.body && !Array.isArray(res.body) && res.body.json !== undefined) return res.body.json;
  const t = fileText(res);
  if (t === null) return null;
  try {
    return JSON.parse(t);
  } catch {
    return null;
  }
}

/** The page count from a Link header with rel="last" (used with per_page=1 to learn the total number of commits). */
export function lastPageFromLink(link: string | undefined): number | null {
  if (!link) return null;
  const m = /<[^>]*[?&]page=(\d+)[^>]*>;\s*rel="last"/.exec(link);
  return m ? Number(m[1]) : null;
}
