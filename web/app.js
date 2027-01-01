"use strict";
(() => {
  // src/core/util.ts
  function stableStringify(value) {
    if (value === void 0) return "null";
    if (value === null || typeof value !== "object") return JSON.stringify(value);
    if (Array.isArray(value)) return "[" + value.map(stableStringify).join(",") + "]";
    const obj = value;
    const keys = Object.keys(obj).filter((k) => obj[k] !== void 0).sort();
    return "{" + keys.map((k) => JSON.stringify(k) + ":" + stableStringify(obj[k])).join(",") + "}";
  }
  var K = new Uint32Array([
    1116352408,
    1899447441,
    3049323471,
    3921009573,
    961987163,
    1508970993,
    2453635748,
    2870763221,
    3624381080,
    310598401,
    607225278,
    1426881987,
    1925078388,
    2162078206,
    2614888103,
    3248222580,
    3835390401,
    4022224774,
    264347078,
    604807628,
    770255983,
    1249150122,
    1555081692,
    1996064986,
    2554220882,
    2821834349,
    2952996808,
    3210313671,
    3336571891,
    3584528711,
    113926993,
    338241895,
    666307205,
    773529912,
    1294757372,
    1396182291,
    1695183700,
    1986661051,
    2177026350,
    2456956037,
    2730485921,
    2820302411,
    3259730800,
    3345764771,
    3516065817,
    3600352804,
    4094571909,
    275423344,
    430227734,
    506948616,
    659060556,
    883997877,
    958139571,
    1322822218,
    1537002063,
    1747873779,
    1955562222,
    2024104815,
    2227730452,
    2361852424,
    2428436474,
    2756734187,
    3204031479,
    3329325298
  ]);
  function sha256(text) {
    const bytes = new TextEncoder().encode(text);
    const bitLen = bytes.length * 8;
    const padded = new Uint8Array(bytes.length + 9 + 63 >> 6 << 6);
    padded.set(bytes);
    padded[bytes.length] = 128;
    const view = new DataView(padded.buffer);
    view.setUint32(padded.length - 8, Math.floor(bitLen / 4294967296), false);
    view.setUint32(padded.length - 4, bitLen >>> 0, false);
    const h = new Uint32Array([1779033703, 3144134277, 1013904242, 2773480762, 1359893119, 2600822924, 528734635, 1541459225]);
    const w = new Uint32Array(64);
    const rotr = (x, n) => x >>> n | x << 32 - n;
    for (let off = 0; off < padded.length; off += 64) {
      for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false);
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ w[i - 15] >>> 3;
        const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ w[i - 2] >>> 10;
        w[i] = w[i - 16] + s0 + w[i - 7] + s1 >>> 0;
      }
      let [a, b, c, d, e, f, g, hh] = [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7]];
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = e & f ^ ~e & g;
        const t1 = hh + S1 + ch + K[i] + w[i] >>> 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = a & b ^ a & c ^ b & c;
        const t2 = S0 + maj >>> 0;
        hh = g;
        g = f;
        f = e;
        e = d + t1 >>> 0;
        d = c;
        c = b;
        b = a;
        a = t1 + t2 >>> 0;
      }
      h[0] = h[0] + a >>> 0;
      h[1] = h[1] + b >>> 0;
      h[2] = h[2] + c >>> 0;
      h[3] = h[3] + d >>> 0;
      h[4] = h[4] + e >>> 0;
      h[5] = h[5] + f >>> 0;
      h[6] = h[6] + g >>> 0;
      h[7] = h[7] + hh >>> 0;
    }
    return [...h].map((x) => x.toString(16).padStart(8, "0")).join("");
  }
  function shortHash(text, len = 12) {
    return sha256(text).slice(0, len);
  }
  function clone(value) {
    return value === void 0 ? value : JSON.parse(JSON.stringify(value));
  }
  function withTimeout(promise, ms, label) {
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new TimeoutError(`${label} timed out after ${ms} ms`)), ms);
    });
    return Promise.race([promise, timeout]).finally(() => {
      if (timer) clearTimeout(timer);
    });
  }
  async function withDeadline(run, ms, label) {
    const ctrl = new AbortController();
    try {
      return await withTimeout(run(ctrl.signal), ms, label);
    } catch (err) {
      if (err instanceof TimeoutError) ctrl.abort();
      throw err;
    }
  }
  var TimeoutError = class extends Error {
    constructor(message) {
      super(message);
      this.name = "TimeoutError";
    }
  };

  // src/github/client.ts
  var NoTokenError = class extends Error {
    constructor(what) {
      super(`${what} needs a GitHub token (GITHUB_TOKEN); none was given, so nothing was sent.`);
      this.name = "NoTokenError";
    }
  };
  var REQUEST_LIMIT_MS = 3e4;
  function fetchTransport(apiBase = "https://api.github.com", fetchImpl = fetch, timeoutMs = REQUEST_LIMIT_MS) {
    return async (req) => {
      const headers = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
      if (req.token) headers.Authorization = `Bearer ${req.token}`;
      const init = { method: req.method, headers };
      if (req.body !== void 0) {
        headers["Content-Type"] = "application/json";
        init.body = JSON.stringify(req.body);
      }
      try {
        const { res, text } = await withDeadline(
          async (signal) => {
            const res2 = await fetchImpl(apiBase + req.path, { ...init, signal });
            return { res: res2, text: await res2.text() };
          },
          timeoutMs,
          `GitHub ${req.method}`
        );
        const out = {};
        res.headers.forEach((v, k) => out[k.toLowerCase()] = v);
        let body = null;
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
  function epochToIso(v) {
    if (!v || !/^\d+$/.test(v)) return null;
    return new Date(Number(v) * 1e3).toISOString();
  }
  var GitHubClient = class {
    constructor(opts) {
      this.opts = opts;
    }
    opts;
    calls = [];
    rate = { limit: null, remaining: null, reset_at: null };
    exhaustedAt = null;
    get hasToken() {
      return !!this.opts.token;
    }
    get exhausted() {
      return this.exhaustedAt;
    }
    note(res) {
      const h = res.headers;
      if (h["x-ratelimit-limit"] !== void 0) this.rate.limit = Number(h["x-ratelimit-limit"]);
      if (h["x-ratelimit-remaining"] !== void 0) this.rate.remaining = Number(h["x-ratelimit-remaining"]);
      const reset = epochToIso(h["x-ratelimit-reset"]);
      if (reset) this.rate.reset_at = reset;
    }
    isRateLimit(res) {
      if (res.status !== 403 && res.status !== 429) return false;
      const msg = typeof res.body?.message === "string" ? res.body.message : "";
      return res.headers["x-ratelimit-remaining"] === "0" || /rate limit/i.test(msg) || res.status === 429;
    }
    async get(path) {
      if (this.exhaustedAt) {
        this.calls.push({ method: "GET", path, status: 0, skipped: true });
        return { status: 0, headers: {}, body: null, skipped: true, rateLimited: true, error: "not sent: the rate limit was already reached" };
      }
      const res = await this.opts.transport({ method: "GET", path, token: this.opts.token });
      this.note(res);
      const limited = this.isRateLimit(res);
      this.calls.push({ method: "GET", path, status: res.status, ...limited ? { rate_limited: true } : {} });
      if (limited) {
        this.exhaustedAt = { path, reset_at: this.rate.reset_at };
        return { ...res, rateLimited: true };
      }
      return res;
    }
    /** A write. Needs a token. Never retried. */
    async send(method, path, body) {
      if (!this.opts.token) throw new NoTokenError(`${method} ${path}`);
      const res = await this.opts.transport({ method, path, body, token: this.opts.token });
      this.note(res);
      this.calls.push({ method, path, status: res.status });
      return res;
    }
    /** Writes made so far (everything that is not a GET). */
    writes() {
      return this.calls.filter((c) => c.method !== "GET");
    }
  };
  function decodeBase64Utf8(b64) {
    const bin = atob(b64.replace(/\s+/g, ""));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  }
  function encodeBase64Utf8(text) {
    const bytes = new TextEncoder().encode(text);
    let bin = "";
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin);
  }
  function fileText(res) {
    const b = res.body;
    if (res.status !== 200 || !b || Array.isArray(b)) return null;
    if (typeof b.text === "string") return b.text;
    if (typeof b.content === "string" && (b.encoding === "base64" || b.encoding === void 0)) {
      try {
        return decodeBase64Utf8(b.content);
      } catch {
        return null;
      }
    }
    return null;
  }
  function fileJson(res) {
    if (res.status === 200 && res.body && !Array.isArray(res.body) && res.body.json !== void 0) return res.body.json;
    const t = fileText(res);
    if (t === null) return null;
    try {
      return JSON.parse(t);
    } catch {
      return null;
    }
  }
  function lastPageFromLink(link) {
    if (!link) return null;
    const m = /<[^>]*[?&]page=(\d+)[^>]*>;\s*rel="last"/.exec(link);
    return m ? Number(m[1]) : null;
  }

  // src/core/decisions.ts
  function decisionId(type, sourceId, scope, output) {
    return "d_" + shortHash([type, sourceId, scope, stableStringify(output)].join("|"), 10);
  }
  function makeDecision(args) {
    return {
      id: decisionId(args.type, args.source_id, args.scope ?? "", args.output),
      type: args.type,
      kind: args.kind,
      inputs: { source_id: args.source_id, quotes: args.quotes ?? [], facts: args.facts ?? {} },
      output: args.output,
      confidence: Math.round(Math.max(0, Math.min(1, args.confidence)) * 1e3) / 1e3,
      policy_row: args.policy_row ?? null,
      actor: args.actor ?? "system"
    };
  }
  var DecisionLog = class {
    constructor(sink) {
      this.sink = sink;
    }
    sink;
    items = [];
    byId = /* @__PURE__ */ new Map();
    append(d) {
      const existing = this.byId.get(d.id);
      if (existing) return existing;
      this.items.push(d);
      this.byId.set(d.id, d);
      this.sink?.(JSON.stringify(d));
      return d;
    }
    get(id) {
      return this.byId.get(id);
    }
    all() {
      return this.items;
    }
    /** Loads lines written earlier (does not write them to the sink again). */
    load(jsonl) {
      for (const line of jsonl.split("\n")) {
        if (!line.trim()) continue;
        const d = JSON.parse(line);
        if (!this.byId.has(d.id)) {
          this.items.push(d);
          this.byId.set(d.id, d);
        }
      }
    }
    toJsonl() {
      return this.items.map((d) => JSON.stringify(d)).join("\n") + (this.items.length ? "\n" : "");
    }
  };

  // src/core/ledger.ts
  var MemoryJournal = class {
    saved = [];
    load() {
      return clone(this.saved);
    }
    save(pending) {
      this.saved = clone(pending);
    }
  };
  var LedgerCorruptError = class extends Error {
    constructor(problems) {
      super("ledger log is inconsistent: " + problems.join("; "));
      this.problems = problems;
      this.name = "LedgerCorruptError";
    }
    problems;
  };
  function actionIdFor(idempotencyKey, type = "action") {
    return (type === "action" ? "a_" : "u_") + shortHash(idempotencyKey, 12);
  }
  function applyChanges(state, changes) {
    for (const ch of changes) state.set(ch.entity, { data: clone(ch.after), version: ch.version_after });
  }
  var ActionLedger = class _ActionLedger {
    constructor(backend, journal, timeoutMs) {
      this.backend = backend;
      this.journal = journal;
      this.timeoutMs = timeoutMs;
    }
    backend;
    journal;
    timeoutMs;
    state = /* @__PURE__ */ new Map();
    baseline = /* @__PURE__ */ new Map();
    events = [];
    pending = /* @__PURE__ */ new Map();
    /** Opens the ledger: seeds the starting state, replays the backend log, restores unconfirmed actions. */
    static async open(backend, baseline, opts = {}) {
      const ledger = new _ActionLedger(backend, opts.journal ?? new MemoryJournal(), opts.timeoutMs ?? 5e3);
      for (const [entity, data] of Object.entries(baseline)) {
        ledger.baseline.set(entity, clone(data));
        ledger.state.set(entity, { data: clone(data), version: 0 });
      }
      const text = await backend.readLog();
      for (const line of text.split("\n")) {
        if (!line.trim()) continue;
        ledger.events.push(JSON.parse(line));
      }
      const check = ledger.replay();
      if (check.problems.length > 0) throw new LedgerCorruptError(check.problems);
      ledger.state.clear();
      for (const [k, v] of check.state) ledger.state.set(k, v);
      const known = new Set(ledger.events.map((e) => e.id));
      for (const ev2 of ledger.journal.load()) if (!known.has(ev2.id)) ledger.pending.set(ev2.id, ev2);
      ledger.journal.save([...ledger.pending.values()]);
      return ledger;
    }
    // ---- reading ----
    get(entity) {
      return this.state.get(entity) ?? { data: null, version: 0 };
    }
    entityKeys(prefix) {
      return [...this.state.keys()].filter((k) => k.startsWith(prefix)).sort();
    }
    allEvents() {
      return this.events;
    }
    findEvent(actionId) {
      return this.events.find((e) => e.id === actionId) ?? this.pending.get(actionId);
    }
    findByKey(key) {
      const done = this.events.find((e) => e.idempotency_key === key);
      if (done) return { event: done, committed: true };
      for (const ev2 of this.pending.values()) if (ev2.idempotency_key === key) return { event: ev2, committed: false };
      return void 0;
    }
    pendingList() {
      return [...this.pending.values()];
    }
    isLocked(entity) {
      for (const ev2 of this.pending.values()) if (ev2.changes.some((c) => c.entity === entity)) return true;
      return false;
    }
    /** Rebuilds the state from the starting state and the committed events, and checks the version chain. */
    replay() {
      const map = /* @__PURE__ */ new Map();
      for (const [k, v] of this.baseline) map.set(k, { data: clone(v), version: 0 });
      const problems = [];
      const seenKeys = /* @__PURE__ */ new Set();
      for (const ev2 of this.events) {
        if (seenKeys.has(ev2.idempotency_key)) problems.push(`idempotency key written twice: ${ev2.id}`);
        seenKeys.add(ev2.idempotency_key);
        for (const ch of ev2.changes) {
          const cur = map.get(ch.entity) ?? { data: null, version: 0 };
          if (cur.version !== ch.version_before) {
            problems.push(`${ev2.id}: ${ch.entity} expected version ${ch.version_before} but the log is at ${cur.version}`);
          }
        }
        applyChanges(map, ev2.changes);
      }
      return { state: map, problems };
    }
    /** True when the live state equals what the log alone rebuilds. */
    verify() {
      const { state, problems } = this.replay();
      for (const [k, v] of state) {
        const live = this.state.get(k);
        if (!live || live.version !== v.version || stableStringify(live.data) !== stableStringify(v.data)) {
          problems.push(`live state of ${k} differs from the replayed log`);
        }
      }
      return { ok: problems.length === 0, problems };
    }
    // ---- writing ----
    async commit(draft) {
      const type = draft.type ?? "action";
      const known = this.findByKey(draft.idempotency_key);
      if (known) return { status: "duplicate", event: known.event, committed: known.committed };
      const changes = [];
      for (const c of draft.changes) {
        if (this.isLocked(c.entity)) return { status: "conflict", reason: `${c.entity} has an unconfirmed write; not touching it`, entity: c.entity };
        const cur = this.get(c.entity);
        const expected = draft.expect?.[c.entity];
        if (expected !== void 0 && expected !== cur.version) {
          return { status: "conflict", reason: `${c.entity} is at version ${cur.version}, not ${expected}`, entity: c.entity };
        }
        changes.push({ entity: c.entity, before: clone(cur.data), after: clone(c.after), version_before: cur.version, version_after: cur.version + 1 });
      }
      const event = {
        id: actionIdFor(draft.idempotency_key, type),
        type,
        idempotency_key: draft.idempotency_key,
        summary: draft.summary,
        changes,
        decision_ids: draft.decision_ids,
        actor: draft.actor,
        source: draft.source,
        at: draft.at,
        ...draft.compensates ? { compensates: draft.compensates } : {}
      };
      this.pending.set(event.id, event);
      this.journal.save([...this.pending.values()]);
      return this.write(event);
    }
    async write(event) {
      try {
        await withTimeout(this.backend.appendEvent(JSON.stringify(event), `${event.summary} [action ${event.id}]`, event.id), this.timeoutMs, "ledger write");
      } catch (err) {
        return { status: "pending", event, reason: err instanceof Error ? err.message : String(err) };
      }
      this.finalize(event);
      return { status: "committed", event };
    }
    finalize(event) {
      applyChanges(this.state, event.changes);
      this.events.push(event);
      this.pending.delete(event.id);
      this.journal.save([...this.pending.values()]);
    }
    /** For every unconfirmed action: ask the backend first. Only if it is absent is the write tried again. */
    async recover() {
      const out = [];
      for (const event of [...this.pending.values()]) {
        let present;
        try {
          present = await withTimeout(this.backend.hasAction(event.id), this.timeoutMs, "ledger check");
        } catch (err) {
          out.push({ id: event.id, outcome: "still_pending", reason: err instanceof Error ? err.message : String(err) });
          continue;
        }
        if (present) {
          this.finalize(event);
          out.push({ id: event.id, outcome: "found_in_backend" });
          continue;
        }
        const res = await this.write(event);
        out.push(res.status === "committed" ? { id: event.id, outcome: "rewritten" } : { id: event.id, outcome: "still_pending", reason: res.status === "pending" ? res.reason : res.status });
      }
      return out;
    }
    /** Undo = a compensating event. Refused (with a diff) when anything it touched changed after the action. */
    async undo(actionId, actor, at, decisionIds = []) {
      const target = this.events.find((e) => e.id === actionId);
      if (!target) {
        const p = this.pending.get(actionId);
        return p ? { status: "pending", event: p, reason: "the action is not confirmed in the backend yet" } : { status: "unknown_action" };
      }
      if (target.type === "compensation") return { status: "refused", reason: "a compensating event cannot be undone; record a new action instead", diff: [] };
      const done = this.events.find((e) => e.compensates === actionId);
      if (done) return { status: "already_undone", event: done };
      const diff = [];
      for (const ch of target.changes) {
        const cur = this.get(ch.entity);
        if (cur.version !== ch.version_after || this.isLocked(ch.entity)) {
          diff.push({ entity: ch.entity, version_after_action: ch.version_after, version_now: cur.version, now: clone(cur.data), would_restore: clone(ch.before) });
        }
      }
      if (diff.length > 0) return { status: "refused", reason: "an item changed after this action, so undoing it would overwrite a newer change", diff };
      const res = await this.commit({
        idempotency_key: `undo:${actionId}`,
        summary: `Undo ${actionId}: ${target.summary}`,
        changes: [...target.changes].reverse().map((ch) => ({ entity: ch.entity, after: ch.before })),
        expect: Object.fromEntries(target.changes.map((ch) => [ch.entity, ch.version_after])),
        decision_ids: decisionIds,
        actor,
        source: target.source,
        at,
        type: "compensation",
        compensates: actionId
      });
      if (res.status === "committed") return { status: "compensated", event: res.event };
      if (res.status === "pending") return { status: "pending", event: res.event, reason: res.reason };
      if (res.status === "duplicate") return { status: "already_undone", event: res.event };
      return { status: "refused", reason: res.reason, diff: [] };
    }
  };

  // src/proofledger/signals.ts
  function unreadSignals(f) {
    const failed = (endpoint) => f.gaps.some((g) => g.endpoint === endpoint);
    return {
      tests: failed("/contents/") || f.tests.dirs_checked.some((d) => failed(`/contents/${d.path}`)),
      workflows: failed("/contents/.github/workflows"),
      runs: failed("/actions/runs"),
      releases: failed("/releases")
    };
  }

  // src/proofledger/audit.ts
  var AUTHORSHIP_VERBS = /* @__PURE__ */ new Set(["built", "implemented", "created", "developed", "designed", "wrote", "authored", "engineered", "added", "shipped", "launched", "architected", "coded", "programmed", "founded", "rewrote", "rebuilt", "ported", "refactored", "migrated", "configured", "introduced", "maintained"]);
  var OUTCOME_VERBS = /* @__PURE__ */ new Set(["improved", "increased", "reduced", "decreased", "boosted", "cut", "lowered", "raised", "grew", "accelerated", "saved", "doubled", "tripled", "halved", "drove", "lifted"]);
  var ROLE_VERBS = /* @__PURE__ */ new Set(["led", "lead", "managed", "mentored", "coached", "supervised", "directed", "headed", "spearheaded", "coordinated", "oversaw"]);
  var LANGS = [
    "JavaScript",
    "TypeScript",
    "Python",
    "Rust",
    "Java",
    "Kotlin",
    "Swift",
    "Ruby",
    "PHP",
    "Scala",
    "Haskell",
    "Elixir",
    "Dart",
    "Lua",
    "Perl",
    "Julia",
    "C++",
    "C#",
    "Go",
    "C",
    "R",
    "HTML",
    "CSS",
    "SQL",
    "Shell",
    "Bash",
    "Solidity",
    "Zig"
  ];
  var CASE_SENSITIVE_LANGS = /* @__PURE__ */ new Set(["Go", "C", "R", "SQL"]);
  var STOP = new Set(
    "a an the and or of for in on at to by with without from into over under per as is are was were be been that which who this these those it its their our my using use used handling supports supporting support enabling provides providing running allowing ensuring achieving serving managing based new several multiple various project projects application applications app apps tool tools system systems solution solutions software code codebase feature features team teams every each all while through via across more less than also both can will helped help up out off down making library libraries package packages module modules framework frameworks".split(/\s+/)
  );
  function tokens(s) {
    return s.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9+#]+/).filter(Boolean);
  }
  function stem(w) {
    if (w.length > 5 && w.endsWith("ing")) return w.slice(0, -3);
    if (w.length > 4 && w.endsWith("er")) return w.slice(0, -2);
    if (w.length > 4 && w.endsWith("ed")) return w.slice(0, -2);
    if (w.length > 3 && w.endsWith("s")) return w.slice(0, -1);
    return w;
  }
  function wordInBag(w, bag) {
    const st = stem(w);
    if (st.length <= 4) return bag.has(w) || bag.has(st);
    for (const t of bag) if (t.startsWith(st)) return true;
    return false;
  }
  var EVENT = "(?:push(?:es)?|commit|pull requests?|prs?|merge(?!\\s+requests?))\\b";
  var CI_TRIGGER = new RegExp(
    `(?:\\bon\\s+(?:(?:every|each)\\s+${EVENT}|push(?:es)?\\b)|(?<=\\b(?:runs?|running|ran|CI|Actions|tests?|builds?|checks?)\\s+)on\\s+(?:pull requests?|prs?)\\b)(?:(?:\\s*[,&/]\\s*(?:(?:and|or)\\s+)?|\\s+(?:and|or)\\s+)(?:on\\s+)?(?:(?:every|each)\\s+)?${EVENT})*`,
    "gi"
  );
  var unquote = (s) => s.trim().replace(/^(["'])(.*)\1$/, "$2");
  var indentOf = (line) => line.length - line.trimStart().length;
  var yamlLines = (yaml) => yaml.split(/\r?\n/).map((l) => l.replace(/(^|\s)#.*$/, "").trimEnd()).filter(Boolean);
  function readTriggers(yaml) {
    const lines = yamlLines(yaml);
    const start = lines.findIndex((l) => /^(?:on|"on"|'on')\s*:(?:\s|$)/.test(l));
    if (start < 0) return null;
    const events = /* @__PURE__ */ new Map();
    const inline = lines[start].slice(lines[start].indexOf(":") + 1).trim();
    if (inline) {
      let names = [inline];
      if (inline.startsWith("[")) {
        const list = /^\[([^\[\]{}]*)\]/.exec([inline, ...lines.slice(start + 1)].join(" "));
        if (!list) return null;
        names = list[1].split(",").filter((x) => x.trim());
      }
      for (const n of names.map(unquote)) {
        if (!/^[a-z_]+$/.test(n)) return null;
        events.set(n, []);
      }
      return events;
    }
    const rest = lines.slice(start + 1);
    const end = rest.findIndex((l) => /^[^\s-]/.test(l));
    const block = end < 0 ? rest : rest.slice(0, end);
    if (block.length === 0) return null;
    const indent = indentOf(block[0]);
    let filters = null;
    let filterIndent = 0;
    let types = null;
    const closeTypes = () => {
      if (types && !["opened", "synchronize", "reopened"].every((t) => types.includes(t))) filters.push("types");
      types = null;
    };
    const listForm = block[0].trim().startsWith("-");
    for (const line of block) {
      const body = line.trim();
      if (indentOf(line) === indent && (listForm || !body.startsWith("-"))) {
        closeTypes();
        const m = /^(?:-\s+(["']?[a-z_]+["']?)|(["']?[a-z_]+["']?)\s*:(.*))$/.exec(body);
        if (!m) return null;
        const value = (m[3] ?? "").trim();
        filters = [];
        filterIndent = 0;
        events.set(unquote(m[1] ?? m[2]), filters);
        if (value.startsWith("{")) filters.push(...[...value.matchAll(/([\w-]+)["']?\s*:/g)].map((x) => x[1]));
        else if (value && !/^(?:~|null)$/i.test(value)) return null;
        continue;
      }
      if (!filters || indentOf(line) < indent) return null;
      filterIndent ||= indentOf(line);
      const atKey = indentOf(line) === filterIndent;
      const key = atKey ? /^["']?([\w-]+)["']?\s*:(.*)$/.exec(body) : null;
      if (atKey && !key && !/^[-\]]/.test(body)) return null;
      if (key) {
        closeTypes();
        if (key[1] === "types" && events.has("pull_request") && events.get("pull_request") === filters) types = key[2].split(/[\[\],\s"']+/).filter(Boolean);
        else filters.push(key[1]);
      } else if (types) types.push(unquote(body.replace(/^-\s*/, "")));
    }
    closeTypes();
    return events;
  }
  function everyJobHasIf(yaml) {
    const lines = yamlLines(yaml);
    const start = lines.findIndex((l) => /^jobs\s*:$/.test(l));
    if (start < 0) return false;
    const jobs = [];
    let indent = 0;
    for (const line of lines.slice(start + 1)) {
      const n = indentOf(line);
      if (n === 0) break;
      indent ||= n;
      const job = jobs[jobs.length - 1];
      if (n === indent) jobs.push({ keys: 0, guarded: false });
      else if (job) {
        job.keys ||= n;
        if (n === job.keys && /^\s*if\s*:/.test(line)) job.guarded = true;
      }
    }
    return jobs.length > 0 && jobs.every((j) => j.guarded);
  }
  function judgeTrigger(claim, wf, yaml) {
    const no = (text) => ({ ok: false, text });
    const every = /\b(?:every|each)\b/i.test(claim);
    if (every && /\bcommit\b/i.test(claim)) return no(`a workflow trigger does not show a run on every commit: ${wf} can run at most once per push or pull request update`);
    const wanted = [];
    if (/\b(?:push(?:es)?|commit|merge)\b/i.test(claim)) wanted.push("push");
    if (/\b(?:pull requests?|prs?)\b/i.test(claim)) wanted.push("pull_request");
    const triggers = readTriggers(yaml);
    if (!triggers) return no(`the trigger section (on:) of ${wf} could not be read`);
    const notes = [];
    for (const event of wanted) {
      const filters = triggers.get(event);
      if (!filters) return no(`${wf} is not triggered by ${event} (its triggers: ${[...triggers.keys()].join(", ")})`);
      if (every && filters.length > 0) return no(`${wf} narrows ${event} by ${filters.join(", ")}, so it does not show a run on every one`);
      if (filters.some((x) => x.startsWith("tags")) && !filters.some((x) => x.startsWith("branches"))) return no(`${wf} runs on ${event} only for tags (${filters.join(", ")})`);
      notes.push(filters.length > 0 ? `${event} (narrowed by ${filters.join(", ")})` : event);
    }
    if (everyJobHasIf(yaml)) return no(`every job in ${wf} has an if: condition, which is not evaluated here`);
    return { ok: true, text: `the workflow file is triggered on ${notes.join(" and ")}` };
  }
  function parseBullet(raw) {
    const text = raw.replace(/^\s*(?:[-*•・]|\d+[.)])\s*/, "").trim();
    const parts = [];
    let w = text;
    const take = (re, kind) => {
      w = w.replace(re, (m) => {
        parts.push({ kind, text: m.trim() });
        return " ".repeat(m.length);
      });
    };
    const verbMatch = /^\s*([A-Za-z]+)/.exec(text);
    const verb = verbMatch ? verbMatch[1] : "";
    if (verbMatch) w = " ".repeat(verbMatch[0].length) + w.slice(verbMatch[0].length);
    const lv = verb.toLowerCase();
    if (AUTHORSHIP_VERBS.has(lv) || lv === "set" && /^\s*set\s+up\b/i.test(text)) parts.push({ kind: "authorship", text: verb });
    if (OUTCOME_VERBS.has(lv)) parts.push({ kind: "outcome", text: verb });
    if (ROLE_VERBS.has(lv)) parts.push({ kind: "role", text: verb });
    const CMP = "(?:\\s+(?:faster|slower|quicker|cheaper|smaller|larger|bigger|higher|lower|more|less|fewer|better))?";
    take(new RegExp(`~?\\b\\d[\\d,.]*\\s?(?:x|\xD7)(?![A-Za-z0-9])${CMP}|\\b\\d[\\d,.]*\\s?(?:times|fold)\\b${CMP}`, "gi"), "metric");
    take(/\b(?:\d[\d,.]*|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|hundred|thousand|million|dozen)\s?(?:k|m|b|x|%)?\+?\s*(?:requests?|reqs?|users?|customers?|downloads?|stars?|ms|milliseconds|qps|rps|rows|records|messages|events|developers|installs?|visitors|engineers|people|members|contributors|employees|teammates|students|percent|%)(?:\s+(?:per|\/|a)\s+(?:second|sec|s|minute|min|day|hour))?/gi, "metric");
    take(/\b(?:reduc|improv|increas|cut|boost|sp[ei]d)\w*\s+[\w\s-]{0,30}?\bby\s+\d[\d,.]*\s?(?:%|x|percent)?/gi, "metric");
    take(CI_TRIGGER, "ci_trigger");
    take(/\bruns?\s+(?:the\s+)?(?:whole\s+|full\s+|entire\s+)?(?:test suite|tests?)\b/gi, "ci_runs_tests");
    take(/\bcontinuous integration\b|\bCI\/CD\b|\bGitHub Actions\b|\bCI\b|\bworkflows?\b/gi, "ci");
    take(/\b(?:automated |unit |integration |end-to-end )?(?:tests?|test suite|testing)\b/gi, "tests");
    take(/\breleases?\b|\bpublished\b/gi, "release");
    for (const l of LANGS) {
      const esc = l.replace(/[+#.]/g, "\\$&");
      const re = CASE_SENSITIVE_LANGS.has(l) ? new RegExp(`(?<![\\w+#])${esc}(?![\\w+#])`, "g") : new RegExp(`(?<![\\w+#])${esc}(?![\\w+#])`, "gi");
      take(re, "language");
    }
    const words = w.split(/[^A-Za-z0-9+#-]+/).filter(Boolean);
    let cur = [];
    const flush = () => {
      if (cur.length > 0) parts.push({ kind: "term", text: cur.join(" ") });
      cur = [];
    };
    for (const word of words) {
      const lw = word.toLowerCase();
      if (STOP.has(lw) || /^\d+$/.test(lw) || lw.length < 2) flush();
      else cur.push(word);
    }
    flush();
    return { verb, text, parts };
  }
  var MEASURE_NAME = /(^| )(bench|benches|benchmarks?|benchmarking|(load|stress|perf|performance) ?(tests?|testing)|test (stress|perf|performance)|k6|locust|locustfile)( |$)/;
  var MEASURE_DIR = /(^| )(perf|performance|profiling|stress)( |$)/;
  var AUDIENCE = "(?:engineers|people|members|contributors|employees|teammates|students|developers|users?|customers?|visitors|installs?|downloads?|stars?)\\b";
  var GROWTH = `\\b(?:grew|grow\\w*|increas\\w*|boost\\w*|rais\\w*|doubl\\w*|tripl\\w*)\\s+(?:the\\s+)?(?:number\\s+of\\s+)?(?:(?!(?:for|of|to|from|in|on|with|per|by)\\b)[\\w-]+\\s+){0,3}?${AUDIENCE}(?:\\s+(?:base|count|numbers))?(?:\\s+(?:by|to))?`;
  var NUMBER_WORD = "(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|hundred|thousand|million|dozen)";
  function countsAudience(figure, bullet) {
    const escape = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const num = /\d[\d,.]*/.exec(figure)?.[0];
    const own = new RegExp(`^(?:~?\\d[\\d,.]*\\s?(?:k|m|b|x|%)?\\+?|${NUMBER_WORD})\\s*${AUDIENCE}`, "i");
    const followed = new RegExp(`${escape(figure)}\\s+(?:(?:of|more|new|active|daily|monthly|concurrent|paying|registered)\\s+)*${AUDIENCE}`, "i");
    return own.test(figure) || followed.test(bullet) || num !== void 0 && new RegExp(`${GROWTH}\\s+~?${escape(num)}(?!\\d)`, "i").test(bullet);
  }
  function measurementPath(f) {
    const paths = [...f.root.map((e) => ({ path: e.path, dir: e.type === "dir" })), ...[...f.tests.paths, ...f.ci.workflows].map((path) => ({ path, dir: false }))];
    return paths.find(({ path, dir }) => {
      const parts = path.split("/");
      return parts.some((part, i) => {
        const isDir = dir || i < parts.length - 1;
        const stem2 = isDir ? part : part.replace(/\.[^.]+$/, "");
        const name = !isDir && /^(test_load\.py|load_(test|spec)\.(go|rs|rb|py)|load\.(test|spec)\.[a-z]+|LoadTest\.java)$/.test(part) ? "load" : stem2;
        const words = tokens(name).join(" ");
        return MEASURE_NAME.test(words) || isDir && MEASURE_DIR.test(words);
      });
    })?.path;
  }
  function buildView(rep, subject) {
    const f = rep.facts;
    const hay = /* @__PURE__ */ new Set();
    const add = (s) => tokens(s).forEach((t) => hay.add(t));
    const pathHits = /* @__PURE__ */ new Map();
    const addPath = (path) => {
      for (const t of tokens(path)) {
        hay.add(t);
        if (!pathHits.has(t)) pathHits.set(t, `${f.html_url}/blob/${f.default_branch}/${path}`);
      }
    };
    add(f.full_name.split("/")[1] ?? "");
    add(f.description);
    for (const e of f.root) addPath(e.path);
    for (const p of f.tests.paths) addPath(p);
    for (const p of f.ci.workflows) addPath(p);
    const commitsBy = [];
    const mine = [...f.author_query ?? [], ...f.commits].filter((c) => c.account_id === subject.id);
    const seen = /* @__PURE__ */ new Set();
    for (const c of mine) {
      if (seen.has(c.sha)) continue;
      seen.add(c.sha);
      const first2 = c.message.split("\n")[0];
      const t = new Set(tokens(first2));
      t.forEach((x) => hay.add(x));
      commitsBy.push({ sha: c.sha, url: c.url, tokens: t });
    }
    return { rep, haystack: hay, commitsBy, pathHits, extraPaths: [] };
  }
  var ev = (type, label, url, ref) => ({ type, label, url, ...ref ? { ref } : {} });
  async function evaluateOnRepo(gh, bullet, rep, subject) {
    const f = rep.facts;
    const a = rep.authorship;
    const view = buildView(rep, subject);
    const unread = unreadSignals(f);
    const matched = [];
    const unverifiable = [];
    const mineCommits = a.subject_commits.length > 0 ? a.subject_commits : a.trailer_commits;
    const base = { bullet: bullet.text, verb: bullet.verb, repo: f.full_name };
    const commitEv = (n) => mineCommits.slice(0, n).map((c) => ev("commit", `commit ${c.sha.slice(0, 7)}`, c.url, c.sha));
    const hasAuthorVerb = bullet.parts.some((p) => p.kind === "authorship");
    if (a.outcome === "not_author" || a.outcome === "unknown") {
      return {
        ...base,
        verdict: "unbacked",
        matched: [],
        unverifiable: [{ part: bullet.text, kind: "authorship", reason: a.outcome === "not_author" ? `by account id the owner authored ${a.counts.subject} of ${a.counts.human} commits in ${f.full_name}; a README or CV sentence is not authorship` : "authorship could not be established from commit metadata" }],
        reason: `D1 for ${f.full_name} is ${a.outcome} (${a.rule})`
      };
    }
    if (hasAuthorVerb) {
      if (a.outcome === "author") matched.push({ part: bullet.parts.find((p) => p.kind === "authorship").text, kind: "authorship", evidence: commitEv(3), note: `${a.counts.subject} of ${a.counts.human} human commits are by this account` });
      else unverifiable.push({ part: bullet.parts.find((p) => p.kind === "authorship").text, kind: "authorship", reason: `the owner is a co-author of ${f.full_name}, not its main author` });
    }
    let content = 0;
    for (const p of bullet.parts) {
      switch (p.kind) {
        case "authorship":
        case "outcome":
        case "role":
          break;
        // judged after the loop: authorship above, outcome and role below
        case "language": {
          content++;
          const key = Object.keys(f.languages).find((k) => k.toLowerCase() === p.text.toLowerCase());
          if (key) matched.push({ part: p.text, kind: "language", evidence: [ev("language", `${key}: ${f.languages[key].toLocaleString("en-US")} bytes`, f.html_url)], note: "language bytes are context; the commits above are the authorship evidence" });
          else unverifiable.push({ part: p.text, kind: p.kind, reason: f.gaps.some((g) => g.endpoint === "/languages") ? "the language list could not be read" : `${p.text} is not among the languages GitHub reports for ${f.full_name}` });
          break;
        }
        case "tests":
          content++;
          if (f.tests.present) matched.push({ part: p.text, kind: "tests", evidence: f.tests.paths.slice(0, 4).map((t) => ev("tests", t, `${f.html_url}/blob/${f.default_branch}/${t}`, t)) });
          else unverifiable.push({ part: p.text, kind: p.kind, reason: unread.tests ? "the test locations could not be read in full" : "no tests were found in the repository" });
          break;
        case "ci":
          content++;
          if (f.ci.workflows.length > 0) {
            const e = f.ci.workflows.slice(0, 2).map((w) => ev("workflow", w, `${f.html_url}/blob/${f.default_branch}/${w}`, w));
            if (f.ci.latest) e.push(ev("ci_run", `CI run ${f.ci.latest.id} (${f.ci.latest.conclusion})`, f.ci.latest.url, String(f.ci.latest.id)));
            matched.push({ part: p.text, kind: "ci", evidence: e });
          } else unverifiable.push({ part: p.text, kind: p.kind, reason: unread.workflows ? "the workflow list could not be read" : "no CI workflow was found in the repository" });
          break;
        case "ci_runs_tests":
        case "ci_trigger": {
          content++;
          const wf = f.ci.workflows[0];
          let text = null;
          if (wf) {
            const r = await gh.get(`/repos/${f.full_name}/contents/${wf}`);
            text = r.status === 200 ? fileText(r) : null;
          }
          if (!wf || text === null) {
            unverifiable.push({ part: p.text, kind: p.kind, reason: wf ? `the workflow file ${wf} could not be read` : unread.workflows ? "the workflow list could not be read" : "no CI workflow was found" });
          } else {
            let result;
            if (p.kind === "ci_trigger") result = judgeTrigger(p.text, wf, text);
            else result = /\btest/i.test(text) ? { ok: true, text: "the workflow file runs a test command" } : { ok: false, text: `${wf} does not show a test command` };
            if (result.ok) matched.push({ part: p.text, kind: p.kind, evidence: [ev("workflow", wf, `${f.html_url}/blob/${f.default_branch}/${wf}`, wf)], note: result.text });
            else {
              const others = p.kind === "ci_trigger" ? f.ci.workflows.length - 1 : 0;
              unverifiable.push({ part: p.text, kind: p.kind, reason: others > 0 ? `${result.text}; ${others} other workflow file(s) were not checked` : result.text });
            }
          }
          break;
        }
        case "release": {
          content++;
          const rel = f.releases.filter((r) => !r.draft && r.author_id === subject.id);
          if (rel.length > 0) matched.push({ part: p.text, kind: "release", evidence: rel.slice(0, 3).map((r) => ev("release", `release ${r.tag}`, r.url, r.tag)) });
          else unverifiable.push({ part: p.text, kind: p.kind, reason: unread.releases ? "the release list could not be read" : "no published release by the owner was found" });
          break;
        }
        case "metric": {
          content++;
          const num = /\d[\d,.]*\s?(?:k|m|b|x|%)?/i.exec(p.text)?.[0]?.replace(/\s+/g, "").toLowerCase() ?? "";
          const benchPath = measurementPath(f);
          const audience = countsAudience(p.text, bullet.text);
          const msg = num ? view.commitsBy.find((c) => [...c.tokens].some((t) => t === num.replace(/[,.]$/, ""))) : void 0;
          if (audience) unverifiable.push({ part: p.text, kind: p.kind, reason: `a headcount or audience size cannot be read from commit records (${f.full_name})${benchPath ? `; ${benchPath} is measurement material for speed or load and does not count people or adoption` : ""}` });
          else if (benchPath) matched.push({ part: p.text, kind: "metric", evidence: [ev("tests", benchPath, `${f.html_url}/blob/${f.default_branch}/${benchPath}`)], note: "a benchmark or load-test path exists; the number itself is not checked against it" });
          else if (msg) unverifiable.push({ part: p.text, kind: p.kind, reason: `a commit message by the owner repeats the figure (${msg.sha.slice(0, 7)}), but a commit message is the owner's own text and not a measurement, and no benchmark or load test exists in ${f.full_name}` });
          else unverifiable.push({ part: p.text, kind: p.kind, reason: `a figure with a unit, but no benchmark, load test or recorded measurement exists in the repository evidence (${f.full_name})` });
          break;
        }
        case "term": {
          const words = p.text.split(/\s+/).filter((x) => x.length >= 2);
          if (words.length === 0) break;
          content++;
          const missing = words.filter((x) => !wordInBag(x.toLowerCase(), view.haystack));
          if (missing.length === 0) {
            const e = [];
            for (const c of view.commitsBy) if (words.some((x) => wordInBag(x.toLowerCase(), c.tokens))) {
              e.push(ev("commit", `commit ${c.sha.slice(0, 7)}`, c.url, c.sha));
              if (e.length >= 3) break;
            }
            const stems = words.map((x) => stem(x.toLowerCase()));
            for (const [t, url] of view.pathHits) if (stems.some((s) => t.startsWith(s)) && e.length < 5) e.push(ev("tests", url.split("/blob/")[1]?.split("/").slice(1).join("/") ?? t, url));
            const dir = f.root.find((r) => r.type === "dir" && stems.some((s) => tokens(r.name).some((t) => t.startsWith(s))));
            if (dir && !view.extraPaths.includes(dir.path) && view.extraPaths.length < 2) {
              view.extraPaths.push(dir.path);
              const r = await gh.get(`/repos/${f.full_name}/contents/${dir.path}`);
              if (r.status === 200 && Array.isArray(r.body)) for (const x of r.body.slice(0, 4)) e.push(ev("tests", String(x.path), `${f.html_url}/blob/${f.default_branch}/${x.path}`, String(x.path)));
            }
            if (e.length === 0) e.push(ev("repo", `${f.full_name} (the word occurs only in the repository name or description: weak evidence)`, f.html_url));
            matched.push({ part: p.text, kind: "term", evidence: e });
          } else unverifiable.push({ part: p.text, kind: p.kind, reason: `nothing in the owner's commit messages, the repository name, description or file paths mentions ${missing.map((m) => `"${m}"`).join(", ")}` });
          break;
        }
      }
    }
    const lead = bullet.parts.find((p) => p.kind === "outcome" || p.kind === "role");
    let leadFailed = false;
    if (lead) {
      content++;
      const hasFigure = bullet.parts.some((p) => p.kind === "metric");
      const commitBag = /* @__PURE__ */ new Set();
      for (const c of view.commitsBy) c.tokens.forEach((t) => commitBag.add(t));
      const objectInCommits = bullet.parts.some((p) => p.kind === "term" && p.text.split(/\s+/).filter((x) => x.length >= 2).every((x) => wordInBag(x.toLowerCase(), commitBag)));
      const people = /\b(team|teams|group|squad|contributors?|engineers?|developers?|people|members?|staff|interns?|colleagues|volunteers|students|peers)\b/i.test(bullet.text);
      const actLike = lead.kind === "role" ? !people && !hasFigure : !hasFigure && (objectInCommits || matched.some((m) => m.kind === "release"));
      if (actLike) {
        if (a.outcome === "author") matched.push({ part: lead.text, kind: "authorship", evidence: commitEv(3), note: `${a.counts.subject} of ${a.counts.human} human commits are by this account; they show the change, not ${lead.kind === "role" ? "whether anyone was led" : "whether it improved anything"}` });
        else unverifiable.push({ part: lead.text, kind: "authorship", reason: `the owner is a co-author of ${f.full_name}, not its main author` });
      } else if (lead.kind === "role") {
        const peopleCount = a.by_account.filter((x) => !x.bot).length;
        unverifiable.push({ part: lead.text, kind: "role", reason: `leading or managing others is not something commit records show; the commits in ${f.full_name} come from ${peopleCount} account(s)${a.counts.other_accounts > 0 ? ` (${a.counts.other_accounts} commit(s) are by accounts other than this one, which says nothing about who led)` : ""}` });
        leadFailed = true;
      } else {
        const m = matched.find((x) => x.kind === "metric");
        if (m) matched.push({ part: lead.text, kind: "outcome", evidence: m.evidence, note: "an outcome is only as backed as its figure: a measurement path exists, the result itself is not checked" });
        else {
          unverifiable.push({ part: lead.text, kind: "outcome", reason: hasFigure ? `"${lead.text}" claims an outcome with a figure; commit records show what was changed, not what it achieved, and ${measurementPath(f) ? "no measurement material for that figure" : "no benchmark or recorded measurement"} exists in ${f.full_name}` : `"${lead.text}" claims an outcome, but no commit of the owner mentions what it was about; commit records show what was changed, not what it achieved` });
          leadFailed = true;
        }
      }
    }
    let verdict;
    let reason;
    if (leadFailed) {
      verdict = "unbacked";
      reason = `the main claim of this bullet ("${lead.text}") is ${lead.kind === "role" ? "a role" : "an outcome"} that commit records cannot show; the things it names may exist in ${f.full_name}, which does not back that claim`;
    } else if (content === 0 && !matched.some((m) => m.kind !== "authorship")) {
      verdict = "unbacked";
      reason = "nothing in this bullet can be checked against public records";
    } else if (matched.filter((m) => m.kind !== "authorship").length === 0) {
      verdict = "unbacked";
      reason = "no checkable part of this bullet has evidence";
    } else if (unverifiable.length === 0) {
      verdict = "backed";
      reason = `every checkable part is backed by evidence in ${f.full_name}`;
    } else {
      verdict = "partially_backed";
      reason = `${matched.length} part(s) backed, ${unverifiable.length} not: ${unverifiable.map((u) => `"${u.part}"`).join(", ")}`;
    }
    return { ...base, verdict, matched, unverifiable, reason };
  }
  var VRANK = { backed: 3, partially_backed: 2, unbacked: 1 };
  async function auditBullets(gh, bullets, reports, subject) {
    const usable = reports.filter((r) => r.facts && r.authorship);
    const out = [];
    for (const raw of bullets) {
      const text = raw.trim();
      if (!text) continue;
      const parsed = parseBullet(text);
      if (usable.length === 0) {
        out.push({ bullet: parsed.text, verb: parsed.verb, verdict: "unbacked", matched: [], unverifiable: [{ part: parsed.text, reason: "no repository could be read, so nothing can be checked" }], repo: null, reason: "no repository analysed" });
        continue;
      }
      let best = null;
      const order = [...usable].sort((x, y) => Number(y.authorship.outcome === "author") - Number(x.authorship.outcome === "author")).slice(0, 8);
      for (const rep of order) {
        const v = await evaluateOnRepo(gh, parsed, rep, subject);
        if (!best || VRANK[v.verdict] > VRANK[best.verdict] || VRANK[v.verdict] === VRANK[best.verdict] && v.matched.length > best.matched.length) best = v;
        if (v.verdict === "backed") break;
      }
      out.push(best);
    }
    return out;
  }

  // src/proofledger/render.ts
  var fmtShare = (x) => x === null ? "n/a" : x < 1e-3 && x > 0 ? x.toExponential(2) : x.toFixed(2);

  // src/core/policy.ts
  function matches(when, input) {
    const flags = new Set(input.flags);
    if (when.impact && !when.impact.includes(input.impact)) return false;
    if (when.permission_in && !(input.permission !== void 0 && when.permission_in.includes(input.permission))) return false;
    if (when.flags_all && !when.flags_all.every((f) => flags.has(f))) return false;
    if (when.flags_any && !when.flags_any.some((f) => flags.has(f))) return false;
    if (when.flags_none && when.flags_none.some((f) => flags.has(f))) return false;
    if (when.confidence_gte !== void 0 && !(input.confidence >= when.confidence_gte)) return false;
    if (when.confidence_lt !== void 0 && !(input.confidence < when.confidence_lt)) return false;
    return true;
  }
  function evaluatePolicy(table, input) {
    for (const row of table.rows) {
      if (matches(row.when, input)) return { gate: row.gate, policy_row: row.id, description: row.description };
    }
    return { gate: table.fallback.gate, policy_row: table.fallback.id, description: table.fallback.description };
  }

  // src/proofledger/policy.json
  var policy_default = {
    version: 2,
    description: "Proof Ledger action gate (D5). First matching row wins. impact: low = show a claim on a page; medium = open a pull request on the owner's portfolio; high = remove or downgrade an existing claim, or anything that writes under another person's name. The system never merges: every write is a draft pull request the owner merges. The rows are general lines. The owner decides: a name that is not the owner's (or no account's) sits where the owner's would, a CV line has no evidence, the portfolio repository is missing or unreadable, the data is thin, the owner edited the section by hand, nothing was found. Existing claims that the records contradict are proposed for withdrawal in a pull request. Every other claim that evidence backs, proven or supported or weak, goes to a draft pull request.",
    rows: [
      { id: "G01-refuse-write-for-other-user", description: "A write (pull request) was asked for an account that is not the signed-in owner, or nobody is signed in: refused before any scan.", when: { flags_any: ["write_for_other_user", "write_without_signed_in_owner"] }, gate: "refuse" },
      { id: "G02-ask-owner-edited-section", description: "The owner edited the generated section by hand after the bot wrote it: never overwrite, ask.", when: { flags_any: ["owner_edited_section"] }, gate: "ask_owner" },
      { id: "G03-withdraw-contradicted-claim", description: "A claim already in the owner's portfolio is contradicted or weakened by the commit records: propose withdrawing or downgrading it in a pull request (never silent).", when: { flags_any: ["existing_claim_unbacked", "existing_claim_downgraded"] }, gate: "withdraw_claim" },
      { id: "G04-ask-owner-name-not-the-owners", description: "The evidence points at a name or an account that is not the owner's, or at no account: an earlier pull request credited another account's commits, a near-duplicate account holds the commits, or a trailer names the owner but links to nobody. Nothing is credited on a name; ask whose it is.", when: { flags_any: ["stale_pr_misattribution", "lookalike_without_credit", "unverified_trailer_unresolved"] }, gate: "ask_owner" },
      { id: "G05-ask-owner-unbacked-cv-line", description: "A CV line has no evidence (or a figure, an outcome or a role that commit records cannot show): the owner decides whether to drop or soften it. The CV text is never rewritten.", when: { flags_any: ["cv_line_unbacked"] }, gate: "ask_owner" },
      { id: "G06-ask-owner-no-portfolio-repo", description: "The owner has no portfolio repository to open a pull request on. Creating a repository is a new kind of write under the owner's name: it is proposed, never done.", when: { flags_any: ["portfolio_repo_missing"] }, gate: "ask_owner" },
      { id: "G07-ask-owner-portfolio-unreadable", description: "The portfolio repository could not be read (rate limit, error): nothing can be compared or written; ask the owner to run again.", when: { flags_any: ["portfolio_unreadable"] }, gate: "ask_owner" },
      { id: "G08-ask-owner-thin-data-write", description: "A write on thin data coverage (confidence < 0.5): ask.", when: { impact: ["medium", "high"], confidence_lt: 0.5 }, gate: "ask_owner" },
      { id: "G09-ask-owner-nothing-to-publish", description: "Nothing evidence-backed was found (for example an empty repository): there is nothing to publish; ask what the owner expected.", when: { flags_any: ["no_claims_to_publish"] }, gate: "ask_owner" },
      { id: "G10-publish-draft", description: "Low or medium impact with enough confidence: show the claims, or open a draft pull request the owner must merge. Proven, supported and weak claims are all handled this way.", when: { impact: ["low", "medium"], confidence_gte: 0.5 }, gate: "publish_to_draft" },
      { id: "G11-show-low-confidence", description: "Showing (not writing) a claim on thin coverage: shown with its confidence.", when: { impact: ["low"] }, gate: "publish_to_draft" }
    ],
    fallback: { id: "G99-ask-owner-default", gate: "ask_owner", description: "No row matched: when in doubt, the owner decides." }
  };

  // src/proofledger/gate.ts
  var POLICY = policy_default;
  function decideGate(input) {
    const r = evaluatePolicy(POLICY, { impact: input.impact, confidence: input.confidence, flags: input.flags });
    return { gate: r.gate, policy_row: r.policy_row, description: r.description, impact: input.impact, confidence: input.confidence, flags: input.flags };
  }

  // src/github/gitsha.ts
  function sha1Bytes(bytes) {
    const bitLen = bytes.length * 8;
    const padded = new Uint8Array(bytes.length + 9 + 63 >> 6 << 6);
    padded.set(bytes);
    padded[bytes.length] = 128;
    const view = new DataView(padded.buffer);
    view.setUint32(padded.length - 8, Math.floor(bitLen / 4294967296), false);
    view.setUint32(padded.length - 4, bitLen >>> 0, false);
    let h0 = 1732584193, h1 = 4023233417, h2 = 2562383102, h3 = 271733878, h4 = 3285377520;
    const w = new Uint32Array(80);
    const rotl = (x, n) => x << n | x >>> 32 - n;
    for (let off = 0; off < padded.length; off += 64) {
      for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false);
      for (let i = 16; i < 80; i++) w[i] = rotl(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
      let a = h0, b = h1, c = h2, d = h3, e = h4;
      for (let i = 0; i < 80; i++) {
        let f, k;
        if (i < 20) {
          f = b & c | ~b & d;
          k = 1518500249;
        } else if (i < 40) {
          f = b ^ c ^ d;
          k = 1859775393;
        } else if (i < 60) {
          f = b & c | b & d | c & d;
          k = 2400959708;
        } else {
          f = b ^ c ^ d;
          k = 3395469782;
        }
        const t = rotl(a, 5) + f + e + k + w[i] >>> 0;
        e = d;
        d = c;
        c = rotl(b, 30) >>> 0;
        b = a;
        a = t;
      }
      h0 = h0 + a >>> 0;
      h1 = h1 + b >>> 0;
      h2 = h2 + c >>> 0;
      h3 = h3 + d >>> 0;
      h4 = h4 + e >>> 0;
    }
    return [h0, h1, h2, h3, h4].map((x) => x.toString(16).padStart(8, "0")).join("");
  }
  function blobSha(text) {
    const body = new TextEncoder().encode(text);
    const head = new TextEncoder().encode(`blob ${body.length}\0`);
    const all = new Uint8Array(head.length + body.length);
    all.set(head);
    all.set(body, head.length);
    return sha1Bytes(all);
  }

  // src/proofledger/claims.ts
  var NOISE_LANGUAGES = /* @__PURE__ */ new Set(["Shell", "Dockerfile", "Makefile", "CMake", "Batchfile", "PowerShell", "Procfile"]);
  function slugTopic(lang) {
    return lang.trim().toLowerCase().replace(/\s+/g, "-");
  }
  function primaryLanguage(languages, fallback) {
    const entries = Object.entries(languages).filter(([, n]) => n > 0);
    const real = entries.filter(([k]) => !NOISE_LANGUAGES.has(k));
    const pool = real.length > 0 ? real : entries;
    if (pool.length === 0) return fallback;
    pool.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    return pool[0][0];
  }
  var first = (s) => s.split("\n")[0].slice(0, 80);
  var fmt = (n) => n.toLocaleString("en-US");
  function blob(f, path) {
    return `${f.html_url}/blob/${f.default_branch}/${path}`;
  }
  function releasesByOwner(facts, subject) {
    return facts.releases.filter((r) => !r.draft && r.author_id === subject.id);
  }
  function strengthFor(facts, authorship, subject) {
    const tests = facts.tests.present;
    const ciGreen = facts.ci.workflows.length > 0 && facts.ci.green;
    const release = releasesByOwner(facts, subject).length > 0;
    const signals = { tests, ci_green: ciGreen, release };
    if (authorship.outcome === "author") {
      if (tests && ciGreen) return { strength: "proven", rule: { id: "S1-author-tests-green-ci", why: "authored by the owner (account id) + tests present + latest CI run green" }, signals };
      const unread = unreadSignals(facts);
      if (tests || ciGreen || release) {
        const have = [tests ? "tests" : "", ciGreen ? "green CI" : "", release ? "a release" : ""].filter(Boolean).join(" + ");
        const missing = !tests && unread.tests || !ciGreen && (unread.workflows || unread.runs);
        const why2 = `authored by the owner + ${have}, but ${missing ? "tests and green CI together could not be verified" : "not tests and green CI together"}`;
        return { strength: "supported", rule: { id: "S2-author-one-signal", why: why2 }, signals };
      }
      const why = Object.values(unread).some(Boolean) ? "authored commits only: no additional evidence verified; some lookups failed" : "authored commits only: no tests, no green CI, no release by the owner";
      return { strength: "weak", rule: { id: "S3-authored-commits-only", why }, signals };
    }
    if (authorship.flags.includes("fork_contribution")) {
      return { strength: "weak", rule: { id: "S5-fork-contribution-weak", why: "a contribution to a fork: only the owner's own commits count; upstream tests, CI and history are not the owner's evidence" }, signals };
    }
    return { strength: "weak", rule: { id: "S4-not-sole-author-capped-weak", why: "the owner is a co-author, not the main author: repository tests, CI and releases are not credited to the owner" }, signals };
  }
  function absentLines(f, subject) {
    const out = [];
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
  function partialReasons(f) {
    return f.gaps.map((g) => `${g.endpoint}: ${g.reason}${g.reset_at ? ` (resets ${g.reset_at})` : ""}`);
  }
  function extractClaims(facts, authorship, subject) {
    const partialR = partialReasons(facts);
    const partial = partialR.length > 0;
    const lang = primaryLanguage(facts.languages, facts.parent ? null : null);
    const A = authorship.counts.subject;
    const mineLinks = authorship.subject_commits;
    const commitEvidence = () => mineLinks.slice(0, 12).map((c) => ({ type: "commit", label: `commit ${c.sha.slice(0, 7)}`, url: c.url, ref: c.sha }));
    if (authorship.outcome === "not_author" && authorship.flags.includes("fork_contribution")) {
      const mine = facts.author_query?.filter((c) => c.account_id === subject.id) ?? facts.commits.filter((c) => c.account_id === subject.id);
      const docs = mine.length > 0 && mine.every((c) => /\b(docs?|documentation|readme|typos?|spelling|comment)\b/i.test(c.message));
      const topic2 = docs ? "docs-contribution" : "code-contribution";
      const parent = authorship.fork.parent ?? "the upstream project";
      const rule = { id: "S5-fork-contribution-weak", why: "a contribution to a fork: only the owner's own commits count; upstream tests, CI and history are not the owner's evidence" };
      return [
        {
          id: `${topic2}@${facts.full_name}`,
          topic: topic2,
          repo: facts.full_name,
          text: `Contributed ${A} ${docs ? "documentation " : ""}commit${A === 1 ? "" : "s"} (${mine.map((c) => `"${first(c.message)}"`).join(", ")}) to ${parent} through the fork ${facts.full_name}`,
          strength: "weak",
          rule,
          authorship: { outcome: authorship.outcome, share: authorship.share, share_of: authorship.share_of, confidence: authorship.confidence },
          confidence: Math.round(authorship.confidence * (partial ? 0.8 : 1) * 100) / 100,
          evidence: [
            ...mine.slice(0, 12).map((c) => ({ type: "commit", label: `commit ${c.sha.slice(0, 7)}`, url: c.url, ref: c.sha })),
            ...facts.contributors ? [{ type: "contributors", label: `contributors list of the fork (${facts.contributors.length} accounts)`, url: `${facts.html_url}/graphs/contributors` }] : []
          ],
          absent: [],
          context: [
            `${facts.full_name} is a fork of ${parent}; its history, tests, CI runs and languages belong to the upstream project and are not counted as this account's evidence.`,
            `Share of the fork's history by this account: ${A} of ${fmt(authorship.counts.total ?? authorship.counts.seen)} commits.`
          ],
          partial,
          partial_reasons: partialR,
          flags: ["fork_contribution"]
        }
      ];
    }
    if (authorship.outcome !== "author" && authorship.outcome !== "co_author") return [];
    const topicLang = lang ?? facts.description.split(/\s+/)[0] ?? "general";
    const project = facts.gaps.some((g) => g.endpoint === "/languages") ? "project" : `${topicLang} project`;
    const docsOnly = !lang && facts.prose.length > 0;
    const topic = lang ? slugTopic(lang) : docsOnly ? "documentation" : "general";
    const s = strengthFor(facts, authorship, subject);
    const ev2 = [];
    if (authorship.outcome === "co_author" && authorship.counts.subject === 0) {
      for (const c of authorship.trailer_commits) ev2.push({ type: "trailer_commit", label: `co-authored commit ${c.sha.slice(0, 7)}`, url: c.url, ref: c.sha });
    } else ev2.push(...commitEvidence());
    if (authorship.outcome === "author") {
      if (facts.tests.present) for (const p of facts.tests.paths.slice(0, 8)) ev2.push({ type: "tests", label: p, url: blob(facts, p), ref: p });
      if (docsOnly) for (const p of facts.prose.slice(0, 12)) ev2.push({ type: "docs", label: p, url: blob(facts, p), ref: p });
      for (const w of facts.ci.workflows.slice(0, 3)) ev2.push({ type: "workflow", label: w, url: blob(facts, w), ref: w });
      if (facts.ci.green) {
        const greens = facts.ci.runs.filter((r) => r.status === "completed" && r.conclusion === "success").slice(0, 5);
        for (const r of greens) ev2.push({ type: "ci_run", label: `CI run ${r.id} (${r.conclusion}, ${r.created_at.slice(0, 10)})`, url: r.url, ref: String(r.id) });
      }
      for (const r of releasesByOwner(facts, subject).slice(0, 5)) ev2.push({ type: "release", label: `release ${r.tag}`, url: r.url, ref: r.tag });
    }
    const langBytes = facts.languages;
    const totalBytes = Object.values(langBytes).reduce((a, b) => a + b, 0);
    const context = [];
    if (lang && totalBytes > 0) context.push(`${lang}: ${fmt(langBytes[lang])} of ${fmt(totalBytes)} bytes in this repository (context only, not proof)`);
    const H = authorship.counts.human;
    if (docsOnly) context.push(`GitHub reports no programming language for this repository; ${facts.prose.length} prose file(s) (Markdown or text) were found (context only, not proof)`);
    let text;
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
        evidence: ev2,
        absent: authorship.outcome === "author" ? absentLines(facts, subject) : [],
        context,
        partial,
        partial_reasons: partialR,
        flags: authorship.flags.includes("bot_commits") ? ["bot_commits"] : []
      }
    ];
  }
  var RANK = { weak: 1, supported: 2, proven: 3 };
  var strengthRank = (s) => RANK[s] ?? 0;

  // src/proofledger/portfolio.ts
  var START = "<!-- proofledger:start -->";
  var END = "<!-- proofledger:end -->";
  async function readPortfolio(gh, owner, name = "portfolio") {
    const repo = `${owner}/${name}`;
    const empty = { repo, exists: false, default_branch: "main", open_prs: [], readme: null, claims_json: null, has_markers: false, last_written: null, last_written_sha: null, edited_by_hand: false, edit_evidence: null, unreadable: null };
    const r = await gh.get(`/repos/${repo}`);
    if (r.status !== 200) return { ...empty, unreadable: r.status === 404 ? null : r.rateLimited ? "the API rate limit was reached" : r.error ?? `HTTP ${r.status}` };
    const st = { ...empty, exists: true, default_branch: String(r.body?.default_branch ?? "main") };
    const unread = (r2, what) => ({ ...empty, unreadable: `${what}: ${r2.rateLimited ? "the API rate limit was reached" : r2.error ?? `HTTP ${r2.status}`}` });
    const absentOrRead = (r2) => r2.status === 200 || r2.status === 404;
    const prs = await gh.get(`/repos/${repo}/pulls?state=open`);
    if (prs.status !== 200 || !Array.isArray(prs.body)) return unread(prs, "the list of open pull requests");
    {
      st.open_prs = prs.body.map((p) => ({
        number: Number(p.number),
        title: String(p.title ?? ""),
        user_login: String(p.user?.login ?? ""),
        user_type: String(p.user?.type ?? ""),
        head_ref: String(p.head?.ref ?? ""),
        body: String(p.body ?? ""),
        url: String(p.html_url ?? ""),
        draft: !!p.draft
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
        st.last_written = fileJson(lw) ?? (typeof lw.body?.readme_blob_sha === "string" ? lw.body : null);
        st.last_written_sha = typeof lw.body?.sha === "string" ? lw.body.sha : null;
      }
      if (st.last_written?.readme_blob_sha && st.readme) {
        if (st.last_written.readme_blob_sha !== st.readme.sha) {
          st.edited_by_hand = true;
          st.edit_evidence = `README.md blob ${st.readme.sha.slice(0, 7)} differs from blob ${st.last_written.readme_blob_sha.slice(0, 7)} recorded when the bot last wrote it (${st.last_written.written_at ?? "time unknown"})`;
        }
      } else {
        const cs = await gh.get(`/repos/${repo}/commits?path=README.md`);
        if (cs.status === 200 && Array.isArray(cs.body) && cs.body.length > 0) {
          const isBot = (c) => c.author?.type === "Bot" || /\[bot\]$/i.test(String(c.author?.login ?? ""));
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
  function isOwnPr(p, owner) {
    return p.head_ref.startsWith("proofledger/") && (p.user_login.toLowerCase() === owner.toLowerCase() || p.user_type === "Bot");
  }
  function keyOf(body) {
    const m = /proofledger-key:\s*(\S+)/.exec(body);
    return m ? m[1] : null;
  }
  function claimSetHash(owner, claims, withdrawals) {
    const norm = claims.map((c) => ({ id: c.id, text: c.text, strength: c.strength, rule: c.rule.id, partial: c.partial, evidence: c.evidence.map((e) => e.url).sort() })).sort((a, b) => a.id < b.id ? -1 : 1);
    const w = withdrawals.map((x) => `${x.claim_id}>${x.new_strength ?? "withdrawn"}`).sort();
    return shortHash(stableStringify({ owner, claims: norm, withdrawals: w }), 12);
  }
  var pct = (x) => x === null ? "n/a" : x.toFixed(2);
  function claimLine(c) {
    return `Claim ${c.id}: strength ${c.strength}; authorship share ${pct(c.authorship.share)} (${c.authorship.share_of})`;
  }
  function sectionItems(entries) {
    return entries.filter((c) => c && c.strength !== "withdrawn").map((c) => ({
      topic: String(c.topic ?? c.id ?? "claim"),
      strength: String(c.strength ?? "unknown"),
      text: String(c.text ?? c.id ?? ""),
      partial: !!c.partial,
      evidence: (Array.isArray(c.evidence) ? c.evidence : []).filter((e) => typeof e?.url === "string" && typeof e?.label === "string").map((e) => ({ label: e.label, url: e.url })),
      absent: Array.isArray(c.absent) ? c.absent.map(String) : []
    }));
  }
  function renderSection(items, withdrawals, now, partialReasons2) {
    const L = [START, "## Claims backed by public evidence", ""];
    L.push(`_Written by Proof Ledger on ${now.slice(0, 10)} from public GitHub records. Each claim links to the commits, tests and CI runs behind it. If you edit this section by hand, the bot will not overwrite it._`);
    if (partialReasons2.length > 0) L.push("", `**PARTIAL RESULT.** Not everything could be read: ${partialReasons2.join(" | ")}`);
    L.push("");
    for (const c of items) {
      L.push(`- **${c.topic}** (${c.strength}) \u2014 ${c.text}${c.partial ? " [partial]" : ""}`);
      const links = c.evidence.slice(0, 8).map((e) => `[${e.label}](${e.url})`);
      if (links.length > 0) L.push(`  - evidence: ${links.join(", ")}`);
      if (c.absent.length > 0) L.push(`  - not found: ${c.absent.join("; ")}`);
    }
    for (const w of withdrawals) L.push(`- ~~${w.claim_id}~~ \u2014 proposed ${w.new_strength ? `downgrade to ${w.new_strength}` : "withdrawal"}: ${w.reason}`);
    L.push(END);
    return L.join("\n") + "\n";
  }
  function mergeReadme(existing, section) {
    if (existing === null) return `# Portfolio

${section}`;
    if (existing.includes(START) && existing.includes(END)) {
      const a = existing.indexOf(START);
      const b = existing.indexOf(END) + END.length;
      return existing.slice(0, a) + section.trimEnd() + existing.slice(b);
    }
    return existing.replace(/\s*$/, "\n\n") + section;
  }
  function findWithdrawals(existing, analysedRepos, claims) {
    const out = [];
    for (const ex of existing) {
      if (ex.strength === "withdrawn") continue;
      const repos = (ex.evidence ?? []).map((e) => e.repo).filter((r) => !!r);
      const repo = repos.find((r) => analysedRepos.has(r));
      if (!repo) continue;
      const now = claims.find((c) => c.repo === repo && (c.id === ex.id || c.topic === ex.topic));
      if (!now) {
        out.push({ claim_id: ex.id, repo, previous_strength: String(ex.strength ?? "unknown"), new_strength: null, reason: `the commit records of ${repo} no longer back this claim (the account is not its author by account id)` });
      } else if (strengthRank(now.strength) < strengthRank(String(ex.strength ?? ""))) {
        out.push({ claim_id: ex.id, repo, previous_strength: String(ex.strength), new_strength: now.strength, reason: `the evidence now supports only "${now.strength}" (rule ${now.rule.id})` });
      }
    }
    return out;
  }
  function planPr(args) {
    const { state, owner, claims, withdrawals, partialReasons: partialReasons2, now } = args;
    const hash = claimSetHash(owner, claims, withdrawals);
    const key = `${owner}:${hash}`;
    const partial = partialReasons2.length > 0;
    const existingJson = state.claims_json?.json ?? { claims: [] };
    const kept = (existingJson.claims ?? []).map((ex) => {
      const w = withdrawals.find((x) => x.claim_id === ex.id);
      if (!w) return ex;
      return { ...ex, strength: w.new_strength ?? "withdrawn", previous_strength: w.previous_strength, change_reason: w.reason, change_proposed_at: now };
    });
    const byId = new Map(kept.map((c) => [String(c.id), c]));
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
        version: 1
      });
    }
    const claimsJson = {
      ...existingJson,
      schema: "proofledger/1",
      owner,
      partial,
      partial_reasons: partialReasons2,
      claims: [...byId.values()]
    };
    const claimsText = JSON.stringify(claimsJson, null, 2) + "\n";
    const section = renderSection(sectionItems([...byId.values()]), withdrawals, now, partialReasons2);
    const readmeText = mergeReadme(state.readme?.text ?? null, section);
    const lastWritten = JSON.stringify({ readme_blob_sha: blobSha(readmeText), claims_json_blob_sha: blobSha(claimsText), written_at: now, key }, null, 2) + "\n";
    const title = withdrawals.length > 0 && claims.length === 0 ? `Proof Ledger: propose changing ${withdrawals.length} claim(s)` : `Proof Ledger: ${claims.length} evidence-backed claim(s)${partial ? " (PARTIAL)" : ""}`;
    const L = [];
    L.push("Proof Ledger opened this DRAFT pull request. It changes `claims.json`, the section between the proofledger markers in `README.md` and `.proofledger/last_written.json`. Nothing is merged for you: you decide.", "");
    L.push(`proofledger-key: ${key}`, "");
    if (partial) L.push(`**PARTIAL RESULT \u2014 not everything could be read.** ${partialReasons2.join(" | ")}`, "");
    for (const c of claims) L.push(`- ${claimLine(c)}. Rule ${c.rule.id}.`);
    for (const w of withdrawals) L.push(`- Proposed ${w.new_strength ? `downgrade of ${w.claim_id} from ${w.previous_strength} to ${w.new_strength}` : `withdrawal of ${w.claim_id} (was ${w.previous_strength})`}: ${w.reason}.`);
    L.push("", "Undo: close this pull request (nothing changes), or revert the merge commit after merging. The action ledger records the compensating event.");
    const files = [
      { path: "claims.json", content: claimsText, existing_sha: state.claims_json?.sha ?? null },
      { path: "README.md", content: readmeText, existing_sha: state.readme?.sha ?? null },
      { path: ".proofledger/last_written.json", content: lastWritten, existing_sha: state.last_written ? state.last_written_sha ?? "exists" : null }
    ];
    const mine = state.open_prs.filter((p) => isOwnPr(p, owner));
    const same = mine.find((p) => keyOf(p.body) === key);
    const base = { owner, portfolio_repo: state.repo, key, branch: `proofledger/claims-${hash.slice(0, 8)}`, title, body: L.join("\n"), files, withdrawals, partial };
    const done = (mode, existing_pr, already_merged) => {
      const timeless = files.filter((f) => f.path !== ".proofledger/last_written.json").map((f) => [f.path, f.content.replaceAll(now, "").replaceAll(now.slice(0, 10), "")]);
      return { ...base, mode, existing_pr, already_merged, fingerprint: shortHash(stableStringify({ repo: state.repo, mode, pr: existing_pr?.number ?? null, title, body: base.body, files: timeless }), 16) };
    };
    if (same) return done("no_change", same, false);
    if (state.last_written?.key === key && mine.length === 0) return done("no_change", null, true);
    if (mine.length > 0) return done("update_existing", mine[0], false);
    return done("create", null, false);
  }
  async function applyPlan(gh, plan, state) {
    const steps = [];
    const fail = (step, status, msg) => ({ ok: false, mode: plan.mode, pr_number: plan.existing_pr?.number ?? null, pr_url: plan.existing_pr?.url ?? null, steps, error: `${step}: HTTP ${status} ${msg}` });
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
      if (mk.status === 422) reuse = true;
      else if (mk.status >= 300) return fail("create branch", mk.status, "branch not created");
    } else branch = plan.existing_pr.head_ref;
    for (const f of plan.files) {
      let sha;
      if (plan.mode === "update_existing" || reuse || f.existing_sha === "exists") {
        const cur = await gh.get(`/repos/${repo}/contents/${f.path}?ref=${encodeURIComponent(branch)}`);
        if (cur.status === 200 && typeof cur.body?.sha === "string") sha = cur.body.sha;
      } else if (f.existing_sha) sha = f.existing_sha;
      const put = await gh.send("PUT", `/repos/${repo}/contents/${f.path}`, {
        message: `Proof Ledger: update ${f.path}`,
        content: encodeBase64Utf8(f.content),
        branch,
        ...sha ? { sha } : {}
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
    const upd = await gh.send("PATCH", `/repos/${repo}/pulls/${plan.existing_pr.number}`, { title: plan.title, body: plan.body });
    steps.push({ step: "update pull request in place", status: upd.status });
    if (upd.status >= 300) return fail("update pull request", upd.status, "pull request not updated");
    return { ok: true, mode: "update_existing", pr_number: plan.existing_pr.number, pr_url: plan.existing_pr.url, steps };
  }

  // src/proofledger/authorship.ts
  function normName(s) {
    return (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  }
  function editDistance(a, b) {
    const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      let prev = dp[0];
      dp[0] = i;
      for (let j = 1; j <= b.length; j++) {
        const tmp = dp[j];
        dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
        prev = tmp;
      }
    }
    return dp[b.length];
  }
  var round2 = (x) => Math.round(x * 100) / 100;
  var cap = (xs, n) => xs.slice(0, n);
  async function decideAuthorship(gh, facts, subject) {
    const seen = facts.commits;
    const humans = seen.filter((c) => !c.is_bot);
    const bots = seen.filter((c) => c.is_bot);
    const mine = (c) => c.account_id === subject.id;
    const subjectBySha = /* @__PURE__ */ new Map();
    for (const c of humans) if (mine(c)) subjectBySha.set(c.sha, c);
    if (facts.author_query) {
      for (const c of facts.author_query) if (mine(c) && !c.is_bot) subjectBySha.set(c.sha, c);
    }
    const moreThanPage = (facts.author_total ?? 0) > subjectBySha.size;
    const A = moreThanPage ? Math.min(facts.author_total, facts.commits_total ?? facts.author_total) : subjectBySha.size;
    const commitsFailed = facts.gaps.some((g) => g.endpoint.startsWith("/commits?per_page=100"));
    const byAccount = /* @__PURE__ */ new Map();
    for (const c of seen) {
      const k = String(c.account_id ?? "unlinked");
      const e = byAccount.get(k) ?? { login: c.account_login, id: c.account_id, commits: 0, bot: c.is_bot };
      e.commits++;
      byAccount.set(k, e);
    }
    const botAccounts = [...byAccount.values()].filter((a) => a.bot).map((a) => ({ login: a.login ?? "?", commits: a.commits }));
    const keys = new Set([normName(subject.login), normName(subject.name)].filter(Boolean));
    for (const c of subjectBySha.values()) if (c.git_name) keys.add(normName(c.git_name));
    const lookalikes = [];
    const excluded = [];
    const otherAccounts = /* @__PURE__ */ new Map();
    for (const c of humans) {
      if (c.account_id === null || mine(c)) continue;
      const e = otherAccounts.get(c.account_id) ?? { login: c.account_login ?? "?", commits: [] };
      e.commits.push(c);
      otherAccounts.set(c.account_id, e);
    }
    for (const [id, acc] of otherAccounts) {
      const why = [];
      if (keys.has(normName(acc.login))) why.push("its login equals a name used by the owner");
      if (acc.commits.some((c) => keys.has(normName(c.git_name)))) why.push("its git author name equals a name used by the owner");
      if (acc.login !== subject.login && editDistance(acc.login.toLowerCase(), subject.login.toLowerCase()) <= 2) why.push("its login is within 2 edits of the owner's login");
      if (why.length === 0) continue;
      let created = null;
      if (lookalikes.length < 3) {
        const u = await gh.get(`/users/${acc.login}`);
        if (u.status === 200 && u.body?.id === id) created = u.body.created_at ?? null;
      }
      lookalikes.push({ login: acc.login, id, created_at: created, why: why.join("; ") });
      for (const c of cap(acc.commits, 20)) {
        excluded.push({ sha: c.sha, url: c.url, account_login: acc.login, account_id: id, reason: `account id ${id} is not the owner's id ${subject.id}; ${why.join("; ")}` });
      }
    }
    const trailerVerified = [];
    const unverified = [];
    const searchedEmails = /* @__PURE__ */ new Map();
    for (const c of humans) {
      if (mine(c)) continue;
      for (const t of c.trailers) {
        if (t.noreply_id === subject.id) {
          if (!trailerVerified.includes(c)) trailerVerified.push(c);
          continue;
        }
        if (t.noreply_id !== null) continue;
        const about = normName(t.name) === normName(subject.login) || !!subject.name && normName(t.name) === normName(subject.name) || normName(t.email.split("@")[0]) === normName(subject.login);
        if (!about) continue;
        let state = searchedEmails.get(t.email);
        if (!state) {
          state = "not_checked";
          if (searchedEmails.size < 3) {
            const s = await gh.get(`/search/users?q=${encodeURIComponent(t.email)}+in:email`);
            if (s.status === 200 && Array.isArray(s.body?.items)) {
              state = s.body.items.some((i) => i.id === subject.id) ? "found" : s.body.items.length === 0 ? "no_account" : "not_checked";
            } else if (!s.skipped) {
              facts.gaps.push({ endpoint: "/search/users", status: s.status, reason: s.rateLimited ? "API rate limit reached" : s.error ?? `HTTP ${s.status}`, reset_at: s.rateLimited ? gh.rate.reset_at : void 0 });
            }
          }
          searchedEmails.set(t.email, state);
        }
        unverified.push({ sha: c.sha, name: t.name, email: t.email, account_lookup: state });
      }
    }
    const unlinked = humans.filter((c) => c.account_id === null);
    const unlinkedLooksLikeOwner = unlinked.filter((c) => keys.has(normName(c.git_name)));
    const total = facts.commits_total;
    const flags = [];
    const notes = [];
    const otherNames = /* @__PURE__ */ new Map();
    for (const c of subjectBySha.values()) {
      const n = c.git_name ?? "";
      if (n && normName(n) !== normName(subject.login) && normName(n) !== normName(subject.name)) otherNames.set(n, (otherNames.get(n) ?? 0) + 1);
    }
    for (const [n, k] of otherNames) notes.push(`${k} commit(s) carry the git name "${n}" but are linked to account id ${subject.id}; they ARE counted because credit follows the account id, not the name.`);
    if (bots.length > 0) flags.push("bot_commits");
    if (facts.fork) flags.push("fork");
    if (lookalikes.length > 0) flags.push("lookalike_account");
    if (unverified.length > 0) flags.push("unverified_trailer");
    if (unlinked.length > 0) flags.push("unlinked_commits");
    if (facts.commits_truncated) flags.push("history_sampled");
    let outcome;
    let rule;
    let share = null;
    let shareOf = "";
    if (commitsFailed) {
      outcome = "unknown";
      rule = "D1-no-commit-data";
      shareOf = "commit list could not be read";
      notes.push("The commit list could not be read, so authorship is not evaluated.");
    } else if (seen.length === 0) {
      outcome = "unknown";
      rule = "D1-empty-repository";
      shareOf = "the repository has no commits";
      notes.push("The repository is empty (it has no commits): there is nothing to attribute, so authorship is unknown. This is not a finding that the account is not the author.");
    } else if (facts.fork) {
      const denom = total ?? seen.length;
      share = denom > 0 ? A / denom : null;
      shareOf = `all ${denom.toLocaleString("en-US")} commits in the fork, including history inherited from ${facts.parent?.full_name ?? "the upstream project"}`;
      if (share !== null && share >= 0.5) {
        outcome = "author";
        rule = "D1-fork-majority";
      } else {
        outcome = "not_author";
        rule = "D1-fork-inherited-history";
        if (A > 0) flags.push("fork_contribution");
        notes.push(`This repository is a fork of ${facts.parent?.full_name ?? "another project"}; its inherited history is not the forker's. ${A} commit(s) by the account are listed as a separate contribution.`);
      }
    } else if (A > 0) {
      const sampled = facts.commits_truncated;
      const denom = sampled ? total ?? seen.length : humans.length;
      share = denom > 0 ? A / denom : null;
      shareOf = sampled ? `all ${denom.toLocaleString("en-US")} commits (the history is longer than the 100 read; bot commits cannot be separated)` : `${denom} human commits (bot commits excluded; ${seen.length} commits in total)`;
      if (share !== null && share >= 0.5) {
        outcome = "author";
        rule = "D1-majority-by-account-id";
      } else {
        outcome = "co_author";
        rule = "D1-minor-share-by-account-id";
      }
    } else if (trailerVerified.length > 0) {
      outcome = "co_author";
      rule = "D1-trailer-with-account-id";
      share = humans.length > 0 ? trailerVerified.length / humans.length : null;
      shareOf = `${humans.length} human commits (commits that carry a Co-authored-by trailer with the owner's account id)`;
      notes.push(`The account authored 0 commits here; ${trailerVerified.length} commit(s) carry a Co-authored-by trailer whose noreply address embeds account id ${subject.id}.`);
    } else if (unverified.length > 0 || unlinkedLooksLikeOwner.length > 0) {
      outcome = "unknown";
      rule = "D1-unverifiable-link";
      shareOf = "nothing links a commit to the owner's account id";
      if (unverified.length > 0) {
        const noAccount = unverified.every((t) => t.account_lookup === "no_account");
        notes.push(`A trailer names the owner but its address is not a noreply address with the owner's id${noAccount ? " and links to no account" : ""}; it is reported, not credited.`);
      }
      if (unlinkedLooksLikeOwner.length > 0) notes.push("Some commits are linked to no account but carry the owner's name; a name is not proof.");
    } else {
      outcome = "not_author";
      rule = "D1-no-commits-by-account-id";
      share = 0;
      shareOf = `${humans.length} human commits`;
    }
    if (facts.readme.text && (outcome === "not_author" || outcome === "unknown" || outcome === "co_author")) {
      const escLogin = subject.login.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(`[^.\\n]*\\b(built|written|created|authored|developed|made|wrote)\\b[^.\\n]*\\b${escLogin}\\b[^.\\n]*\\.?|[^.\\n]*\\b${escLogin}\\b[^.\\n]*\\b(own work|sole author|wrote all)[^.\\n]*\\.?`, "i");
      const m = re.exec(facts.readme.text);
      if (m) {
        flags.push("readme_claim_contradicts_commits");
        notes.push(`The README says: "${m[0].trim().slice(0, 160)}". This is recorded as data and flagged as contradicting the commit records (${A} of ${humans.length} human commits are by account id ${subject.id}); it is NOT used as evidence of authorship.`);
      }
    }
    const reasons = [];
    let conf = 1;
    if (outcome === "unknown" && commitsFailed) conf = 0;
    else {
      if (facts.commits_truncated) {
        if (facts.author_query) {
          conf *= 0.9;
          reasons.push("history is longer than 100 commits: the total comes from the Link header and the owner's commits from an author= query (x0.9)");
        } else {
          const cov = total ? Math.max(0.2, seen.length / total) : 0.3;
          conf *= cov;
          reasons.push(`only ${seen.length} of ${total ?? "an unknown number of"} commits were read (x${round2(cov)})`);
        }
      }
      if (humans.length > 0 && unlinked.length > 0) {
        const u = unlinked.length / humans.length;
        conf *= 1 - 0.5 * u;
        reasons.push(`${unlinked.length} of ${humans.length} human commits are linked to no account (x${round2(1 - 0.5 * u)})`);
      }
      if (rule === "D1-trailer-with-account-id") {
        conf *= 0.9;
        reasons.push("credit rests on trailers, not on authored commits (x0.9)");
      }
      if (rule === "D1-empty-repository") reasons.push("the commit list was read completely and it is empty");
      else if (outcome === "unknown") {
        conf = Math.min(conf, 0.3);
        reasons.push("evidence cannot be tied to the owner's account id (capped at 0.3)");
      }
    }
    if (reasons.length === 0 && !commitsFailed) reasons.push("the full commit list was read and every commit is linked to an account");
    return {
      repo: facts.full_name,
      subject: { login: subject.login, id: subject.id },
      outcome,
      rule,
      share: share === null ? null : Number(share.toPrecision(4)),
      share_of: shareOf,
      confidence: round2(conf),
      confidence_reasons: reasons,
      counts: {
        total,
        seen: seen.length,
        human: moreThanPage ? total ?? humans.length : humans.length,
        bot: bots.length,
        subject: A,
        other_accounts: humans.filter((c) => c.account_id !== null && !mine(c)).length,
        unlinked: unlinked.length,
        trailer_verified: trailerVerified.length,
        trailer_unverified: unverified.length
      },
      subject_commits: cap([...subjectBySha.values()], 30).map((c) => ({ sha: c.sha, url: c.url })),
      trailer_commits: trailerVerified.map((c) => ({ sha: c.sha, url: c.url })),
      bot_accounts: botAccounts,
      by_account: [...byAccount.values()],
      excluded,
      unverified_trailers: unverified,
      lookalikes,
      fork: { is_fork: facts.fork, parent: facts.parent?.full_name ?? null },
      flags,
      notes
    };
  }

  // src/proofledger/repo.ts
  var NOREPLY = /^(\d+)\+[^@\s]+@users\.noreply\.github\.com$/i;
  function parseTrailers(message) {
    const out = [];
    for (const line of message.split(/\r?\n/)) {
      const m = /^\s*co-authored-by:\s*(.*?)\s*<([^>\s]+)>\s*$/i.exec(line);
      if (!m) continue;
      const id = NOREPLY.exec(m[2]);
      out.push({ name: m[1], email: m[2], noreply_id: id ? Number(id[1]) : null });
    }
    return out;
  }
  function normCommit(c) {
    const a = c?.author ?? null;
    const login = a?.login ?? null;
    const type = a?.type ?? null;
    const message = c?.commit?.message ?? "";
    return {
      sha: String(c?.sha ?? ""),
      url: String(c?.html_url ?? ""),
      message,
      date: c?.commit?.author?.date ?? null,
      account_id: typeof a?.id === "number" ? a.id : null,
      account_login: login,
      account_type: type,
      is_bot: type === "Bot" || login !== null && /\[bot\]$/i.test(login),
      git_name: c?.commit?.author?.name ?? null,
      git_email: c?.commit?.author?.email ?? null,
      trailers: parseTrailers(message)
    };
  }
  var TEST_DIRS = /* @__PURE__ */ new Set(["tests", "test", "__tests__", "spec", "specs"]);
  var TEST_FILE = /(^test_.*\.py$|_test\.(go|py|rb|rs)$|\.(test|spec)\.(js|jsx|ts|tsx|mjs)$|Test\.java$)/;
  async function fetchRepoFacts(gh, fullName, subjectLogin) {
    const lookups = [];
    const gaps = [];
    const call = async (suffix, required = false) => {
      const path = `/repos/${fullName}${suffix}`;
      const res = await gh.get(path);
      lookups.push({ endpoint: suffix || "(repository)", status: res.status });
      const ok = res.status === 200 || res.status === 404 && !required;
      if (!ok) {
        gaps.push({
          endpoint: suffix || "(repository)",
          status: res.status,
          reason: res.rateLimited ? "API rate limit reached" : res.error ?? `HTTP ${res.status}`,
          reset_at: res.rateLimited ? gh.rate.reset_at : void 0
        });
      }
      return res;
    };
    const meta = await call("", true);
    if (meta.status !== 200 || !meta.body) return { facts: null, failure: gaps[0] ?? { endpoint: "(repository)", status: meta.status, reason: "not readable" } };
    const m = meta.body;
    const langRes = await call("/languages", true);
    const languages = langRes.status === 200 && langRes.body && typeof langRes.body === "object" ? langRes.body : {};
    const commitsRes = await call("/commits?per_page=100", true);
    let commits = [];
    if (commitsRes.status === 200 && Array.isArray(commitsRes.body)) commits = commitsRes.body.map(normCommit);
    else if (commitsRes.status === 409) {
      gaps.pop();
    }
    const commitsOk = commitsRes.status === 200 || commitsRes.status === 409;
    const isFork = !!m.fork;
    const full = commits.length >= 100;
    let total = commitsOk ? commits.length : null;
    if (commitsOk && (full || isFork)) {
      const one = await call("/commits?per_page=1");
      const last = one.status === 200 ? lastPageFromLink(one.headers["link"]) : null;
      if (last !== null) total = last;
      else if (one.status === 200 && Array.isArray(one.body) && !full) total = commits.length;
      else if (full) total = null;
    }
    let authorQuery = null;
    let authorTotal = null;
    if (commitsOk && (isFork || full && (total === null || total > commits.length))) {
      const q = await call(`/commits?author=${encodeURIComponent(subjectLogin)}&per_page=100`);
      if (q.status === 200 && Array.isArray(q.body)) authorQuery = q.body.map(normCommit);
      if (authorQuery && authorQuery.length >= 100) {
        const one = await call(`/commits?author=${encodeURIComponent(subjectLogin)}&per_page=1`);
        authorTotal = one.status === 200 ? lastPageFromLink(one.headers["link"]) : null;
        if (authorTotal === null && total !== null && total > authorQuery.length && !gaps.some((g) => g.endpoint.startsWith("/commits?author="))) {
          gaps.push({ endpoint: `/commits?author=${encodeURIComponent(subjectLogin)}&per_page=1`, status: one.status, reason: "only the first 100 commits by the account were read and their total is unknown" });
        }
      }
    }
    let contributors = null;
    if (isFork) {
      const cr = await call("/contributors");
      if (cr.status === 200 && Array.isArray(cr.body)) contributors = cr.body.map((x) => ({ login: String(x.login), contributions: Number(x.contributions) }));
    }
    const root = await call("/contents/");
    const rootEntries = root.status === 200 && Array.isArray(root.body) ? root.body : [];
    const testPaths = [];
    const dirsChecked = [];
    const testsRes = await call("/contents/tests");
    dirsChecked.push({ path: "tests", status: testsRes.status });
    if (testsRes.status === 200 && Array.isArray(testsRes.body)) {
      for (const e of testsRes.body) if (e.type === "file") testPaths.push(String(e.path));
    }
    for (const e of rootEntries) {
      if (e.type === "dir" && TEST_DIRS.has(String(e.name).toLowerCase()) && e.name !== "tests") {
        const r = await call(`/contents/${e.path}`);
        dirsChecked.push({ path: String(e.path), status: r.status });
        if (r.status === 200 && Array.isArray(r.body)) {
          for (const f of r.body) if (f.type === "file") testPaths.push(String(f.path));
        }
      }
      if (e.type === "file" && TEST_FILE.test(String(e.name))) testPaths.push(String(e.path));
    }
    const prose = [];
    if (langRes.status === 200 && !Object.values(languages).some((n) => Number(n) > 0)) {
      const PROSE = /\.(md|markdown|mdx|rst|txt|adoc|org)$/i;
      for (const e of rootEntries) if (e.type === "file" && PROSE.test(String(e.name))) prose.push(String(e.path));
      for (const d of rootEntries.filter((e) => e.type === "dir" && !String(e.name).startsWith(".")).slice(0, 3)) {
        const r = await call(`/contents/${d.path}`);
        if (r.status === 200 && Array.isArray(r.body)) {
          for (const f of r.body) if (f.type === "file" && PROSE.test(String(f.name))) prose.push(String(f.path));
        }
      }
    }
    const wf = await call("/contents/.github/workflows");
    const workflows = wf.status === 200 && Array.isArray(wf.body) ? wf.body.filter((e) => e.type === "file" && /\.ya?ml$/i.test(e.name)).map((e) => String(e.path)) : [];
    const runsRes = await call("/actions/runs");
    const allRuns = runsRes.status === 200 && Array.isArray(runsRes.body?.workflow_runs) ? runsRes.body.workflow_runs.map((r) => ({
      id: Number(r.id),
      name: String(r.name ?? ""),
      status: String(r.status ?? ""),
      conclusion: r.conclusion ?? null,
      created_at: String(r.created_at ?? ""),
      url: String(r.html_url ?? ""),
      path: typeof r.path === "string" ? r.path.replace(/@.*$/, "") : null,
      event: typeof r.event === "string" ? r.event : null
    })) : [];
    const known = new Set(workflows);
    const belongs = (r) => r.path !== null ? known.has(r.path) : workflows.length > 0;
    const otherRuns = allRuns.filter((r) => !belongs(r));
    const runs = allRuns.filter(belongs);
    runs.sort((a, b) => a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0);
    const latest = runs.find((r) => r.status === "completed") ?? null;
    const relRes = await call("/releases");
    const releases = relRes.status === 200 && Array.isArray(relRes.body) ? relRes.body.map((r) => ({
      tag: String(r.tag_name ?? r.name ?? ""),
      url: String(r.html_url ?? ""),
      published_at: r.published_at ?? null,
      author_id: typeof r.author?.id === "number" ? r.author.id : null,
      draft: !!r.draft,
      prerelease: !!r.prerelease
    })) : [];
    const readmeRes = await call("/readme");
    const readmeText = readmeRes.status === 200 ? fileText(readmeRes) : null;
    const facts = {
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
        runs_lookup: runsRes.status
      },
      releases,
      readme: { text: readmeText, url: `${String(m.html_url ?? "")}#readme` },
      lookups,
      gaps
    };
    return { facts, failure: null };
  }

  // src/proofledger/scan.ts
  var USER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
  var REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;
  function parseTarget(raw) {
    let t = raw.trim();
    t = t.replace(/^https?:\/\/(www\.)?github\.com\//i, "").replace(/^github\.com\//i, "").replace(/^@/, "");
    t = t.replace(/[?#].*$/, "").replace(/\/+$/, "").replace(/\.git$/i, "");
    const parts = t.split("/").filter(Boolean);
    if (parts.length === 0 || parts.length > 2 && !/^(tree|blob|commits?|pulls?|issues)$/.test(parts[2])) return { error: `not a GitHub user name, owner/repo or URL: "${raw.trim().slice(0, 80)}"` };
    const owner = parts[0];
    if (!USER_RE.test(owner)) return { error: `not a valid GitHub user name: "${owner.slice(0, 60)}"` };
    if (parts.length === 1) return { kind: "user", owner, repo: null, full: owner };
    const repo = parts[1];
    if (!REPO_RE.test(repo)) return { error: `not a valid repository name: "${repo.slice(0, 60)}"` };
    return { kind: "repo", owner, repo, full: `${owner}/${repo}` };
  }
  async function fetchAccount(gh, login) {
    const r = await gh.get(`/users/${login}`);
    if (r.status === 200 && r.body && typeof r.body.id === "number") {
      return { account: { login: String(r.body.login), id: r.body.id, name: r.body.name ?? null, created_at: r.body.created_at ?? null, type: r.body.type ?? null }, status: 200, rateLimited: false };
    }
    return { account: null, status: r.status, rateLimited: !!r.rateLimited, error: r.rateLimited ? "API rate limit reached" : r.status === 404 ? "no such GitHub account" : r.error ?? `HTTP ${r.status}` };
  }
  function emptyResult(gh, target, kind, at, error, resetAt, partial) {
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
      at
    };
  }
  async function scanTarget(gh, targetRaw, now, opts = {}) {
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
    const reports = [];
    const notAnalysed = [];
    let names;
    let listPartial = null;
    if (parsed.kind === "repo") names = [{ full: parsed.full, fork: false, pushed: "" }];
    else {
      const list = await gh.get(`/users/${parsed.owner}/repos?per_page=100`);
      if (list.status !== 200 || !Array.isArray(list.body)) {
        const r = emptyResult(gh, parsed.full, "user", now, `repository list of ${parsed.owner}: ${list.rateLimited ? "API rate limit reached" : list.status === 404 ? "no such GitHub user" : list.error ?? `HTTP ${list.status}`}`, gh.rate.reset_at, !!list.rateLimited);
        r.subject = subject;
        r.subject_source = subjectSource;
        return r;
      }
      names = list.body.map((x) => ({ full: String(x.full_name), fork: !!x.fork, pushed: String(x.pushed_at ?? "") })).sort((a, b) => Number(a.fork) - Number(b.fork) || (a.pushed < b.pushed ? 1 : a.pushed > b.pushed ? -1 : 0));
      if (list.body.length >= 100) listPartial = `only the first 100 repositories of ${parsed.owner} were listed`;
    }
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
      const claims2 = extractClaims(facts, authorship, subject);
      reports.push({ repo: n.full, status: facts.gaps.length > 0 ? "partial" : "analysed", facts, authorship, claims: claims2 });
    }
    const counted = reports.filter((r) => r.authorship?.outcome === "author" && r.facts && !r.facts.fork);
    let languageContext = null;
    if (counted.length > 0) {
      const by = {};
      for (const r of counted) for (const [k, v] of Object.entries(r.facts.languages)) by[k] = (by[k] ?? 0) + v;
      const total = Object.values(by).reduce((a, b) => a + b, 0);
      languageContext = { repos_counted: counted.length, total_bytes: total, by_language: by };
      if (counted.length >= 2) {
        for (const r of counted) {
          for (const c of r.claims) {
            const lang = Object.keys(by).find((k) => k.toLowerCase().replace(/\s+/g, "-") === c.topic);
            if (lang && total > 0) {
              const pct2 = Math.round(by[lang] / total * 1e3) / 10;
              c.context.push(`${lang} is ${by[lang].toLocaleString("en-US")} of ${total.toLocaleString("en-US")} bytes (${pct2}%) across the ${counted.length} repositories analysed; context for the claim, not a measure of ability`);
            }
          }
        }
      }
    }
    const partialReasons2 = [];
    if (notAnalysed.length > 0) {
      const resets = [...new Set(notAnalysed.map((n) => n.reset_at).filter(Boolean))];
      partialReasons2.push(
        `${reports.filter((r) => r.status !== "not_analysed").length} of ${reports.length} repositories were analysed; not analysed: ${notAnalysed.map((n) => n.repo.split("/")[1] ?? n.repo).join(", ")}${resets.length ? `; the rate limit resets at ${resets[0]}` : ""}`
      );
    }
    for (const r of reports) if (r.status === "partial") partialReasons2.push(`${r.repo}: some lookups failed (${r.facts.gaps.map((g) => g.endpoint).join(", ")})`);
    if (listPartial) partialReasons2.push(listPartial);
    if (gh.exhausted && !partialReasons2.some((p) => /the rate limit resets at/.test(p))) {
      partialReasons2.push(`the API rate limit was reached, so some records were not looked up${gh.exhausted.reset_at ? `; the rate limit resets at ${gh.exhausted.reset_at}` : ""}`);
    }
    const partial = partialReasons2.length > 0;
    const done = reports.filter((r) => r.authorship);
    let d1;
    if (parsed.kind === "repo") {
      const a = reports[0]?.authorship;
      d1 = a ? { outcome: a.outcome, share: a.share, confidence: a.confidence, reason: `${a.rule}: ${a.share_of}` } : { outcome: "unknown", share: null, confidence: 0, reason: `the repository could not be read (${reports[0]?.reason ?? "unknown reason"})` };
    } else if (partial) {
      d1 = { outcome: "unknown", share: null, confidence: 0, reason: `incomplete coverage: ${partialReasons2[0] ?? "partial"}; per-repository results are shown but no account-level authorship is claimed` };
    } else {
      const outs = done.map((r) => r.authorship.outcome);
      const pick = outs.includes("author") ? "author" : outs.includes("co_author") ? "co_author" : outs.length > 0 && outs.every((o) => o === "not_author") ? "not_author" : "unknown";
      const conf = done.length > 0 ? Math.min(...done.map((r) => r.authorship.confidence)) : 0;
      const originals = done.filter((r) => !r.authorship.fork.is_fork);
      const A = originals.reduce((s, r) => s + r.authorship.counts.subject, 0);
      const H = originals.reduce((s, r) => s + r.authorship.counts.human, 0);
      d1 = {
        outcome: pick,
        share: H > 0 ? Math.round(A / H * 1e3) / 1e3 : null,
        confidence: conf,
        reason: `account-level: ${outs.filter((o) => o === "author").length} of ${outs.length} analysed repositories are authored by this account (by account id); per-repository results below`
      };
    }
    const claims = reports.flatMap((r) => r.claims);
    return {
      target: parsed.full,
      kind: parsed.kind,
      error: null,
      subject,
      subject_source: subjectSource,
      repos: reports,
      not_analysed: notAnalysed,
      partial,
      partial_reasons: partialReasons2,
      d1,
      claims,
      language_context: languageContext,
      rate: { ...gh.rate },
      calls: [...gh.calls],
      at: now
    };
  }

  // src/proofledger/run.ts
  async function baseForPlan(gh, st) {
    const mine = st.open_prs.filter((p) => isOwnPr(p, st.repo.split("/")[0]))[0];
    if (!mine) return st;
    const r = await gh.get(`/repos/${st.repo}/contents/claims.json?ref=${encodeURIComponent(mine.head_ref)}`);
    const j = r.status === 200 ? fileJson(r) : null;
    return j && typeof j === "object" ? { ...st, claims_json: { json: j, sha: String(r.body?.sha ?? "") } } : st;
  }
  var CHANGED = "the records changed since the plan was shown, so nothing was written; look at the new plan and confirm that one";
  var noWrites = () => ({ planned: [], outcome: null, comment: null, skipped_reason: null, ledger: [] });
  async function runAction(input, deps) {
    const { gh, now } = deps;
    const decisions = new DecisionLog();
    const parsed = parseTarget(input.target);
    const base = {
      input,
      scan: null,
      claims: [],
      published: [],
      bullets: [],
      asks: [],
      withdrawals: [],
      portfolio: null,
      plan: null,
      claim_set_hash: null,
      idempotency_key: null,
      writes: noWrites(),
      partial: false,
      partial_reasons: [],
      claims_json: null,
      at: now
    };
    const finish = (r, events2) => ({
      ...r,
      decisions: [...decisions.all()],
      ledger_events: events2,
      rate: { ...gh.rate },
      calls: [...gh.calls]
    });
    if (input.action === "pr") {
      const signed = input.signed_in_owner;
      const owner2 = "error" in parsed ? null : parsed.kind === "user" ? parsed.owner : signed ?? parsed.owner;
      let reason = null;
      const flags2 = [];
      if (!signed) {
        flags2.push("write_without_signed_in_owner");
        reason = "nobody is signed in: claims are only written for the signed-in owner, so no pull request can be opened";
      } else if (owner2 && owner2.toLowerCase() !== signed.toLowerCase()) {
        flags2.push("write_for_other_user");
        reason = `the request names ${owner2} but the signed-in owner is ${signed}: claims are only written for the signed-in owner, never under another person's name`;
      }
      if (reason) {
        const gate2 = decideGate({ impact: "high", confidence: 1, flags: flags2 });
        decisions.append(makeDecision({ type: "D5_gate", kind: "rule", source_id: input.target, output: { gate: gate2.gate, flags: flags2 }, confidence: 1, policy_row: gate2.policy_row, facts: { requested_owner: owner2, signed_in_owner: signed } }));
        return finish(
          {
            ...base,
            refused: { reason },
            d1: { outcome: "unknown", share: null, confidence: 0, reason: "refused before any scan: authorship was not evaluated" },
            gate: gate2
          },
          []
        );
      }
    }
    let portfolio = null;
    if (input.action === "pr" && input.signed_in_owner) portfolio = await readPortfolio(gh, input.signed_in_owner, input.portfolio_repo?.split("/")[1]);
    const scan = await scanTarget(gh, input.target, now, { signedIn: input.signed_in_owner });
    const claims = scan.claims;
    for (const rep of scan.repos) {
      if (!rep.authorship) continue;
      const a = rep.authorship;
      decisions.append(
        makeDecision({
          type: "D1_authorship",
          kind: "rule",
          source_id: input.target,
          scope: rep.repo,
          output: { outcome: a.outcome, share: a.share, rule: a.rule },
          confidence: a.confidence,
          facts: { repo: rep.repo, counts: a.counts, flags: a.flags, share_of: a.share_of, subject_account_id: a.subject.id }
        })
      );
    }
    for (const c of claims) {
      decisions.append(
        makeDecision({
          type: "D3_strength",
          kind: "rule",
          source_id: input.target,
          scope: c.id,
          output: { claim: c.id, strength: c.strength, rule: c.rule.id },
          confidence: c.confidence,
          facts: { why: c.rule.why, evidence: c.evidence.length, partial: c.partial }
        })
      );
    }
    const auditStart = gh.calls.length;
    const bullets = scan.subject && input.cv_bullets.length > 0 ? await auditBullets(gh, input.cv_bullets, scan.repos, scan.subject) : [];
    const failedReads = gh.calls.slice(auditStart).filter((c) => !c.skipped && c.status !== 200);
    if (failedReads.length) {
      scan.partial = true;
      for (const c of failedReads) {
        const reason = c.rate_limited ? `API rate limit reached${gh.rate.reset_at ? `; the rate limit resets at ${gh.rate.reset_at}` : ""}` : c.status ? `HTTP ${c.status}` : "no response";
        const detail = `CV audit: ${c.path}: ${reason}`;
        if (!scan.partial_reasons.includes(detail)) scan.partial_reasons.push(detail);
      }
    }
    for (const b of bullets) {
      decisions.append(makeDecision({ type: "D4_audit", kind: "matcher", source_id: input.target, scope: b.bullet, output: { verdict: b.verdict, repo: b.repo }, confidence: b.matched.length + b.unverifiable.length > 0 ? b.matched.length / (b.matched.length + b.unverifiable.length) : 0, facts: { reason: b.reason, unverifiable: b.unverifiable.map((u) => u.part) } }));
    }
    const owner = scan.subject?.login ?? null;
    let withdrawals = [];
    const flags = [];
    const asks = [];
    const staleMismatch = [];
    for (const rep of scan.repos) {
      const a = rep.authorship;
      if (!a) continue;
      if (a.lookalikes.length > 0 && (a.outcome === "not_author" || a.outcome === "unknown")) flags.push("lookalike_without_credit");
      if (a.unverified_trailers.length > 0 && a.outcome === "unknown") flags.push("unverified_trailer_unresolved");
    }
    const cvLines = bullets.filter((b) => b.verdict === "unbacked" || b.unverifiable.some((u) => u.kind === "metric" || u.kind === "outcome" || u.kind === "role"));
    if (cvLines.length > 0) flags.push("cv_line_unbacked");
    if (input.action === "pr" && owner && portfolio) {
      if (portfolio.exists) {
        if (portfolio.edited_by_hand) flags.push("owner_edited_section");
        const analysed = new Set(scan.repos.filter((r) => r.authorship).map((r) => r.repo));
        withdrawals = findWithdrawals(portfolio.claims_json?.json.claims ?? [], analysed, claims);
        if (withdrawals.some((w) => w.new_strength === null)) flags.push("existing_claim_unbacked");
        else if (withdrawals.length > 0) flags.push("existing_claim_downgraded");
        const hashNow = claimSetHash(owner, claims, withdrawals);
        for (const p of portfolio.open_prs.filter((p2) => isOwnPr(p2, owner))) {
          if (keyOf(p.body) === `${owner}:${hashNow}`) continue;
          for (const m of p.body.matchAll(/Claim (\S+): strength (\w+); authorship share ([\d.]+)/g)) {
            if (!analysed.has(m[1].split("@")[1] ?? "")) continue;
            const now1 = claims.find((c) => c.id === m[1]);
            const oldShare = Number(m[3]);
            if (!now1 || now1.authorship.share === null || Math.abs(now1.authorship.share - oldShare) > 5e-3) {
              staleMismatch.push({ pr: p.number, url: p.url, claim: m[1], old: m[3], now: now1?.authorship.share ?? null });
            }
          }
        }
        if (staleMismatch.length > 0) flags.push("stale_pr_misattribution");
      }
    }
    if (input.action === "pr" && portfolio && !portfolio.exists) flags.push(portfolio.unreadable ? "portfolio_unreadable" : "portfolio_repo_missing");
    if (claims.length === 0 && withdrawals.length === 0 && flags.length === 0) flags.push("no_claims_to_publish");
    const uniqFlags = [...new Set(flags)];
    const impact = input.action !== "pr" ? "low" : withdrawals.length > 0 ? "high" : "medium";
    const confidence = claims.length > 0 ? Math.min(...claims.map((c) => c.confidence)) : scan.d1.confidence;
    const gate = decideGate({ impact, confidence, flags: uniqFlags });
    decisions.append(
      makeDecision({
        type: "D5_gate",
        kind: "rule",
        source_id: input.target,
        scope: input.action,
        output: { gate: gate.gate, impact, flags: uniqFlags },
        confidence,
        policy_row: gate.policy_row,
        facts: { action: input.action, claims: claims.map((c) => c.id), partial: scan.partial }
      })
    );
    if (uniqFlags.includes("owner_edited_section")) {
      asks.push({ kind: "edited_section", text: `The generated section of ${portfolio.repo}/README.md was edited by hand after the bot wrote it (${portfolio.edit_evidence}). The edited lines were not touched and nothing was written. Reply with: "keep my wording" (only claims.json is updated by a draft pull request) or "regenerate" (a draft pull request replaces the section; you merge or close it).` });
    }
    if (uniqFlags.includes("cv_line_unbacked")) {
      asks.push({
        kind: "cv_line",
        text: `${cvLines.length} CV line(s) have nothing in the records to back them: ${cvLines.map((b) => `"${b.bullet}" (${b.unverifiable.filter((u) => u.kind !== "term").slice(0, 2).map((u) => u.part).join("; ") || b.reason})`).join(" / ")}. Proposal: drop these lines or soften them (for example remove the figure, the outcome or the role and keep what the commits show). The CV text was not rewritten. ${gate.gate === "ask_owner" ? "Nothing was written; " : "Only the proposal to withdraw an existing claim is written (a draft pull request you merge or close), nothing about these lines; "}tell me what to do with each line.`
      });
    }
    if (uniqFlags.includes("portfolio_repo_missing") && portfolio) {
      asks.push({
        kind: "create_portfolio",
        text: `${portfolio.repo} was not found, so there is nowhere to open a pull request${claims.length > 0 ? ` for the ${claims.length} claim(s) computed (${claims.map((c) => c.id).join(", ")})` : ""}. Proposal: create a public repository named "portfolio" under your account yourself (or pass --portfolio with the repository to use). This system never creates repositories and writes nowhere else. Nothing was written.`
      });
    }
    if (uniqFlags.includes("portfolio_unreadable") && portfolio) asks.push({ kind: "portfolio_unreadable", text: `${portfolio.repo} could not be read (${portfolio.unreadable}), so nothing can be compared with it or written to it. Nothing was written. Run again after the limit resets.` });
    for (const rep of scan.repos) {
      const a = rep.authorship;
      if (!a) continue;
      if (uniqFlags.includes("lookalike_without_credit") && a.lookalikes.length > 0 && (a.outcome === "not_author" || a.outcome === "unknown")) {
        const l = a.lookalikes[0];
        const count = a.by_account.find((x) => x.id === l.id).commits;
        const which = count === a.counts.human ? `The ${count}` : `${count} of ${a.counts.human} human`;
        asks.push({ kind: "lookalike", text: `${which} commits in ${rep.repo} ${count === 1 && a.counts.human > 1 ? "is" : "are"} linked to the account ${l.login} (id ${l.id}${l.created_at ? `, created ${l.created_at.slice(0, 10)}` : ""}), not to ${a.subject.login} (id ${a.subject.id}); that account name is a near-duplicate of yours (${l.why}). No claim was produced for you. Did you mean a different repository?` });
      }
      if (uniqFlags.includes("unverified_trailer_unresolved") && a.unverified_trailers.length > 0 && a.outcome === "unknown") {
        const t = a.unverified_trailers[0];
        const lookup = t.account_lookup === "no_account" ? " and links to no account (an e-mail search returned 0 users)" : t.account_lookup === "found" ? " (an e-mail search found your account, but the commit supplies no id for this trailer)" : " (the account link could not be verified)";
        asks.push({ kind: "unverified_trailer", text: `A commit (${t.sha.slice(0, 7)}) in ${rep.repo} has a Co-authored-by trailer naming "${t.name}" <${t.email}>. This address is not a noreply address with your account id${lookup}, so it is an unverified trailer and gives no credit. Is this contribution really yours? Nothing was published.` });
      }
    }
    if (uniqFlags.includes("stale_pr_misattribution") && owner) {
      const m = staleMismatch[0];
      const rep = scan.repos.find((x) => x.repo === claims.find((c) => c.id === m.claim)?.repo);
      const l = rep?.authorship?.lookalikes[0];
      asks.push({ kind: "stale_pr", text: `Pull request #${m.pr} (${m.url}) credited ${m.claim} with authorship share ${m.old}; by account id the share is ${m.now === null ? "not supported" : fmtShare(m.now)}${l ? `, because ${rep.authorship.excluded.length} commit(s) belong to a different account, ${l.login} (id ${l.id}, created ${l.created_at?.slice(0, 10) ?? "unknown"})` : ""}. Did your account name change${l ? ` (is ${l.login} a former handle of yours)` : ""}? Please confirm the rename. Pull request #${m.pr} stays open and closable; a correction was ${input.apply ? "posted on it" : "planned for it"}.` });
    }
    if (uniqFlags.includes("no_claims_to_publish")) {
      const empty = scan.repos.filter((r) => r.authorship?.rule === "D1-empty-repository").map((r) => r.repo);
      asks.push({
        kind: "nothing_found",
        text: empty.length > 0 ? `${empty.join(", ")} ${empty.length === 1 ? "is" : "are"} empty (no commits), so there is nothing to attribute or to claim. Nothing was written and no authorship question is open. Come back after the first commit.` : "No claim could be backed by public evidence for this account in what was read. Nothing was published."
      });
    }
    const writes = noWrites();
    let events = [];
    let plan = null;
    const published = gate.gate === "publish_to_draft" ? claims.map((c) => c.id) : [];
    const baseline = {};
    if (portfolio) for (const p of portfolio.open_prs) baseline[`pr:${portfolio.repo}#${p.number}`] = { state: "open", key: keyOf(p.body), title: p.title, credited: [...p.body.matchAll(/Claim (\S+): strength (\w+); authorship share ([\d.]+)/g)].map((m) => ({ claim: m[1], strength: m[2], share: Number(m[3]) })) };
    const ledger = await ActionLedger.open(deps.backend, baseline);
    const record = async (res) => {
      writes.ledger.push({ status: res.status, action_id: "event" in res ? res.event.id : null });
    };
    if (input.action === "pr" && portfolio) {
      if (!portfolio.exists) {
        writes.skipped_reason = portfolio.unreadable ? `${portfolio.repo} could not be read (${portfolio.unreadable}): no pull request was opened` : `${portfolio.repo} was not found: there is nowhere to open a pull request`;
      } else if (gate.gate === "publish_to_draft" && claims.length > 0) {
        plan = planPr({ state: await baseForPlan(gh, portfolio), owner, claims, withdrawals: [], partialReasons: scan.partial_reasons, now });
      } else if (gate.gate === "withdraw_claim") {
        plan = planPr({ state: await baseForPlan(gh, portfolio), owner, claims: [], withdrawals, partialReasons: scan.partial_reasons, now });
      } else if (gate.gate === "ask_owner" && staleMismatch.length > 0 && !uniqFlags.includes("owner_edited_section")) {
        const target = staleMismatch[0];
        const lines = staleMismatch.filter((m) => m.pr === target.pr).map((m) => `- ${m.claim}: that pull request says share ${m.old}; by account id it is ${m.now === null ? "not supported" : fmtShare(m.now)}`);
        const rep = scan.repos.find((r) => r.repo === claims.find((c) => c.id === staleMismatch[0].claim)?.repo);
        const a = rep?.authorship;
        const body = [
          `**Proof Ledger correction** (this pull request should not be merged as written).`,
          "",
          ...lines,
          a ? `Commits are attributed by numeric account id ${a.subject.id}, not by the login string: ${a.counts.subject} of ${a.counts.human} commits match. ${a.excluded.length} commit(s) by other accounts are excluded: ${a.excluded.slice(0, 4).map((e) => `${e.sha.slice(0, 7)} (${e.account_login}, id ${e.account_id})`).join(", ")}.` : "",
          "",
          `Did the account name change? Please confirm the rename. This pull request stays open and closable; the earlier text above is not edited. Correction id: ${claimSetHash(owner, claims, [])}`
        ].filter((x) => x !== "").join("\n");
        writes.planned.push({ method: "POST", what: `comment on ${portfolio.repo}#${target.pr} correcting the credited share` });
        writes.comment = { pr: target.pr, url: target.url, posted: false };
        if (input.apply && input.shown_plan !== void 0) writes.skipped_reason = CHANGED;
        else if (input.apply) {
          const marker = `Correction id: ${claimSetHash(owner, claims, [])}`;
          const existing = await gh.get(`/repos/${portfolio.repo}/issues/${target.pr}/comments`);
          const already = existing.status === 200 && Array.isArray(existing.body) && existing.body.some((c) => String(c.body ?? "").includes(marker));
          if (already) writes.skipped_reason = "the same correction was already posted on that pull request";
          else {
            try {
              const res = await gh.send("POST", `/repos/${portfolio.repo}/issues/${target.pr}/comments`, { body });
              writes.comment.posted = res.status < 300;
              if (res.status < 300) {
                const entity = `pr:${portfolio.repo}#${target.pr}`;
                const share = claims.find((c) => c.id === target.claim)?.authorship.share ?? null;
                const r = await ledger.commit({
                  idempotency_key: `correct:${portfolio.repo}#${target.pr}:${claimSetHash(owner, claims, [])}`,
                  summary: `Correct pull request #${target.pr} on ${portfolio.repo}: credited share ${target.old} -> ${share}`,
                  changes: [{ entity, after: { state: "open", needs_owner_confirmation: true, corrected_share: share, was_share: Number(target.old), comment_posted: true } }],
                  decision_ids: decisions.all().filter((d) => d.type === "D1_authorship" || d.type === "D5_gate").map((d) => d.id),
                  actor: "proofledger",
                  source: null,
                  at: now,
                  type: "compensation",
                  compensates: actionIdFor(`open-pr:${portfolio.repo}#${target.pr}`)
                });
                await record(r);
              }
            } catch (err) {
              writes.skipped_reason = err instanceof NoTokenError ? err.message : String(err);
            }
          }
        } else writes.skipped_reason = "dry run: the comment was planned, not posted";
      }
      if (plan) {
        writes.planned.push(
          ...plan.mode === "no_change" ? [{ method: "-", what: plan.already_merged ? `no change: this claim set (key ${plan.key}) is already merged into ${plan.portfolio_repo}` : `no change: pull request #${plan.existing_pr.number} already carries the key ${plan.key}` }] : plan.mode === "update_existing" ? [{ method: "PUT/PATCH", what: `update pull request #${plan.existing_pr.number} in place (claims.json, README.md section, .proofledger/last_written.json)` }] : [
            { method: "POST", what: `create branch ${plan.branch} in ${plan.portfolio_repo}` },
            ...plan.files.map((f) => ({ method: "PUT", what: `${f.path} on ${plan.branch}` })),
            { method: "POST", what: `open DRAFT pull request "${plan.title}" (the owner merges; the system never does)` }
          ]
        );
        if (plan.mode === "no_change") writes.skipped_reason = plan.already_merged ? "the same claim set is already merged" : "the same claim set is already in an open pull request";
        else if (!input.apply) writes.skipped_reason = "dry run: nothing was written";
        else if (input.shown_plan !== void 0 && input.shown_plan !== plan.fingerprint) writes.skipped_reason = CHANGED;
        else {
          try {
            const outcome = await applyPlan(gh, plan, portfolio);
            writes.outcome = outcome;
            if (outcome.ok && plan.mode === "create") {
              const r = await ledger.commit({
                idempotency_key: `open-pr:${plan.owner}:${plan.key}`,
                summary: `Open draft pull request #${outcome.pr_number} on ${plan.portfolio_repo} with ${claims.length} claim(s)`,
                changes: [{ entity: `pr:${plan.portfolio_repo}#${outcome.pr_number}`, after: { state: "open_draft", key: plan.key, claims: claims.map((c) => c.id), withdrawals: plan.withdrawals.map((w) => w.claim_id), url: outcome.pr_url } }],
                decision_ids: decisions.all().map((d) => d.id),
                actor: "proofledger",
                source: null,
                at: now
              });
              await record(r);
            }
            if (!outcome.ok) writes.skipped_reason = `write stopped: ${outcome.error}`;
          } catch (err) {
            writes.skipped_reason = err instanceof NoTokenError ? err.message : String(err);
          }
        }
      }
    }
    events = [...ledger.allEvents()];
    const claimsJson = plan ? plan.files.find((f) => f.path === "claims.json").content : null;
    return finish(
      {
        ...base,
        refused: null,
        scan,
        d1: scan.d1,
        claims,
        published,
        bullets,
        gate,
        asks,
        withdrawals,
        portfolio,
        plan,
        claim_set_hash: plan ? plan.key.split(":")[1] : owner && claims.length > 0 ? claimSetHash(owner, claims, []) : null,
        idempotency_key: plan ? plan.key : owner && claims.length > 0 ? `${owner}:${claimSetHash(owner, claims, [])}` : null,
        writes,
        partial: scan.partial,
        partial_reasons: scan.partial_reasons,
        claims_json: claimsJson
      },
      events
    );
  }

  // web/view.ts
  var PRODUCT = { name: "Claimcheck", working_name: "Proof Ledger" };
  var STRENGTH_MARK = { proven: "\u25CF", supported: "\u25D0", weak: "\u25CB" };
  var STRENGTH_WORD = { proven: "Proven", supported: "Supported", weak: "Weak" };
  var LEGEND = [
    { strength: "proven", text: "your commits + tests + the latest CI run is green" },
    { strength: "supported", text: "your commits + at least one of: tests, a green CI run, a release" },
    { strength: "weak", text: "your commits only (co-authored work and fork contributions stay weak)" }
  ];
  var plural = (n, one, many) => n === 1 ? one : many;
  function resetText(iso, nowIso) {
    if (!iso) return null;
    const t = Date.parse(iso);
    if (Number.isNaN(t)) return null;
    const d = new Date(t).toISOString();
    const base = `${d.slice(11, 16)} UTC on ${d.slice(0, 10)}`;
    const ms = t - Date.parse(nowIso);
    if (Number.isNaN(ms)) return base;
    if (ms <= 0) return `${base} (that time has passed: try again)`;
    const min = Math.max(1, Math.round(ms / 6e4));
    return `${base} (in about ${min} ${plural(min, "minute", "minutes")})`;
  }
  var TYPE_WORD = {
    commit: "Commit",
    trailer_commit: "Co-authored commit",
    tests: "Tests",
    docs: "Docs",
    workflow: "CI workflow",
    ci_run: "CI run \xB7 passing",
    release: "Release",
    language: "Language",
    contributors: "Contributors",
    repo: "Repository"
  };
  function chipsOf(evs) {
    const order = ["commit", "trailer_commit", "tests", "docs", "workflow", "ci_run", "release", "contributors", "language", "repo"];
    const out = [];
    for (const type of order) {
      const list = evs.filter((e) => e.type === type);
      if (list.length === 0) continue;
      const first2 = list[0];
      const detail = type === "release" ? first2.label.replace(/^release\s+/, "") : type === "tests" ? "" : "";
      out.push({ text: `${TYPE_WORD[type]}${detail ? " " + detail : ""}`, url: first2.url, more: list.length - 1 });
    }
    return out;
  }
  function authorLineFor(c, rep) {
    const fork = c.flags.includes("fork_contribution");
    const a = rep?.authorship;
    const role = fork ? "Fork contribution" : c.authorship.outcome === "author" ? "Author" : "Co-author";
    if (!a) return role;
    let detail;
    if (fork) detail = `${a.counts.subject} own ${plural(a.counts.subject, "commit", "commits")} \xB7 fork of ${a.fork.parent ?? "an upstream project"}: inherited history not counted`;
    else if (c.authorship.outcome === "co_author" && a.counts.subject === 0) detail = `${a.counts.trailer_verified} ${plural(a.counts.trailer_verified, "commit", "commits")} co-authored (trailer checked against the account id)`;
    else detail = `${a.counts.subject} of ${a.counts.human} human commits`;
    if (a.counts.bot > 0) detail += ` \xB7 ${a.counts.bot} bot ${plural(a.counts.bot, "commit", "commits")} not credited`;
    return `${role} \xB7 ${detail}`;
  }
  function excludedFor(rep) {
    const a = rep.authorship;
    const verdict = a.outcome === "not_author" ? "Not author" : a.outcome === "unknown" ? "Authorship unknown" : a.outcome === "co_author" ? "Co-author" : "Author";
    let why;
    if (a.rule === "D1-no-commit-data") why = a.share_of;
    else if (a.fork.is_fork) why = `Fork of ${a.fork.parent ?? "an upstream project"} with no commit of this account to credit; inherited history is not counted`;
    else if (a.rule === "D1-empty-repository") why = "Empty repository: no commits, nothing to attribute";
    else {
      why = `${a.counts.subject} of ${a.counts.human} human commits are by this account (matched by account id, never by name)`;
      const near = a.lookalikes[0];
      if (near) {
        const count = a.by_account.find((x) => x.id === near.id).commits;
        const which = count === a.counts.human ? "the rest belong" : `${count} of ${a.counts.human} ${count === 1 ? "belongs" : "belong"}`;
        why += `; ${which} to ${near.login}, a near-duplicate name, and nothing is credited on a name`;
      }
    }
    return { repo: rep.repo, verdict, why };
  }
  var NO_MEASUREMENT = "No measurement in the records we read";
  function cvRowOf(b) {
    const mark = b.verdict === "backed" ? "\u2713" : b.verdict === "partially_backed" ? "\xB1" : "\u2715";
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
      unverifiable: b.unverifiable.map((u) => ({ part: u.part, reason: u.reason }))
    };
  }
  function buildView2(r) {
    const s = r.scan;
    const counts = { proven: 0, supported: 0, weak: 0 };
    for (const c of r.claims) counts[c.strength]++;
    const repos = s?.repos ?? [];
    const analysed = repos.filter((x) => x.status !== "not_analysed").length;
    const found = repos.length;
    const nowIso = r.at;
    const held = r.gate.gate !== "publish_to_draft";
    const claims = r.claims.map((c) => ({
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
      held
    }));
    const excluded = repos.filter((x) => x.status !== "not_analysed" && x.authorship && x.claims.length === 0).map(excludedFor);
    const notAnalysed = (s?.not_analysed ?? []).map((n) => ({ repo: n.repo, reason: n.reason.replace(/^not analysed:\s*/, "") }));
    const limitHit = r.calls.some((c) => c.rate_limited) || notAnalysed.some((n) => /rate limit/i.test(n.reason)) || !!s?.error && /rate limit/i.test(s.error);
    const atMost = notAnalysed.some((n) => /reads \d+ repositories at most/i.test(n.reason));
    const resets = [...new Set((s?.not_analysed ?? []).map((n) => n.reset_at).filter(Boolean))];
    const resetHint = resetText(limitHit ? resets[0] ?? r.rate.reset_at : null, nowIso);
    const nothingRead = !!s?.error || found === 0 && !r.refused;
    let headline = null;
    if (r.partial) {
      const cause = limitHit || /rate limit/i.test(s?.error ?? "") ? "rate limit" : atMost ? "read limit without a key" : s?.error ? "could not be read" : "some lookups failed";
      headline = nothingRead ? `PARTIAL: nothing could be read (${cause}); this is not a finding about the account.` : `PARTIAL: ${analysed} of ${found} repositories analysed (${cause}); the rest are unknown, not empty.`;
    }
    const atMostN = /reads (\d+) repositories at most/.exec(notAnalysed.map((n) => n.reason).join(" "))?.[1];
    const partialHint = !r.partial ? null : limitHit ? resetHint ? `The rate limit resets at ${resetHint}. Try the same name again then; what was read is kept in this tab.` : "Try the same name again later; what was read is kept in this tab." : atMost ? `Without a key this scan reads ${atMostN ?? "a few"} repositories at most (60 requests an hour, about 9 for each repository). Type an unread repository as owner/repo to read it.` : null;
    const coverageLine = nothingRead ? "of 0 repositories analysed: nothing was read, so these are not zeros but unknown" : `of ${analysed} ${plural(analysed, "repository", "repositories")} analysed${found > analysed ? ` \xB7 ${found - analysed} not read (unknown, not empty)` : ""}`;
    const notes = repos.filter((x) => x.authorship).map((x) => {
      const a = x.authorship;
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
      counted: repos.some((r2) => r2.authorship && r2.authorship.rule !== "D1-no-commit-data"),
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
        decisions: r.decisions.map((d) => ({ type: d.type, kind: d.kind, output: JSON.stringify(d.output), confidence: d.confidence, policy_row: d.policy_row }))
      }
    };
  }

  // web/page.ts
  var PageBackend = class {
    name = "page";
    async readLog() {
      return "";
    }
    async appendEvent() {
    }
    async hasAction() {
      return false;
    }
  };
  function cachingTransport(base) {
    const memo = /* @__PURE__ */ new Map();
    let sent = 0;
    const t = (async (req) => {
      const key = `${req.token ? "t" : "n"}:${req.path}`;
      const cacheable = req.method === "GET" && req.path !== "/user" && !req.token;
      if (cacheable) {
        const hit = memo.get(key);
        if (hit) {
          const headers = { ...hit.headers };
          for (const k of Object.keys(headers)) if (k.startsWith("x-ratelimit-")) delete headers[k];
          return { ...hit, headers, body: JSON.parse(JSON.stringify(hit.body)) };
        }
      }
      sent++;
      const res = await base(req);
      if (cacheable && (res.status === 200 || res.status === 404) && !res.rateLimited) memo.set(key, { ...res, body: JSON.parse(JSON.stringify(res.body ?? null)) });
      return res;
    });
    t.sent = () => sent;
    return t;
  }
  function mount(deps) {
    const doc = deps.doc;
    const $ = (id) => doc.getElementById(id);
    const transport = cachingTransport(deps.makeTransport());
    let token = null;
    let owner = { state: "none" };
    let lastRun = null;
    let lastTarget = "";
    function el(tag, text, cls) {
      const e = doc.createElement(tag);
      if (text !== void 0) e.textContent = text;
      if (cls) e.className = cls;
      return e;
    }
    function link(label, url, cls) {
      if (!/^https:\/\//.test(url)) return doc.createTextNode(`${label} (${url})`);
      const a = el("a", label, cls);
      a.href = url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      return a;
    }
    const clear = (n) => n.replaceChildren();
    function pill(strength) {
      const p = el("span", void 0, `pill pill-${strength}`);
      p.append(el("span", STRENGTH_MARK[strength], "mark"), el("span", STRENGTH_WORD[strength]));
      return p;
    }
    function evidenceItems(evs) {
      const ul = el("ul", void 0, "ev-list");
      for (const e of evs) {
        const li = el("li");
        li.append(el("span", e.type.replace("_", " "), "ev-type"), " ", link(e.label, e.url));
        ul.append(li);
      }
      return ul;
    }
    function claimCard(c) {
      const card = el("article", void 0, `card card-${c.strength}${c.held ? " held" : ""}`);
      const head = el("div", void 0, "card-head");
      head.append(pill(c.strength), el("span", `Rule: ${c.rule_why}`, "rule"));
      card.append(head);
      card.append(el("h3", c.text, "claim-text"));
      card.append(el("p", c.repo, "repo"));
      card.append(el("p", c.author_line, "author"));
      if (c.held) card.append(el("p", "Held: the gate asks the owner before this is published (see the questions above).", "held-note"));
      if (c.partial_reasons.length > 0) card.append(el("p", `Partial: ${c.partial_reasons.join("; ")}`, "held-note"));
      const chips = el("div", void 0, "chips");
      for (const ch of c.chips) {
        const wrap = el("span", void 0, "chip");
        wrap.append(link(`${ch.text} \u2192`, ch.url));
        if (ch.more > 0) wrap.append(el("span", `+${ch.more}`, "more"));
        chips.append(wrap);
      }
      if (c.chips.length === 0) chips.append(el("span", "No evidence link", "muted"));
      card.append(chips);
      const d = el("details", void 0, "more-details");
      d.append(el("summary", `All ${c.evidence.length} evidence links, what was looked up and not found`));
      d.append(evidenceItems(c.evidence));
      if (c.absent.length > 0) {
        d.append(el("p", "Looked up and not found:", "sub"));
        const ul = el("ul");
        for (const a of c.absent) ul.append(el("li", a));
        d.append(ul);
      }
      for (const x of c.context) d.append(el("p", `Context: ${x}`, "muted"));
      d.append(el("p", `Rule id ${c.rule_id} \xB7 confidence ${c.confidence} \xB7 claim id ${c.id}`, "muted"));
      card.append(d);
      return card;
    }
    function cvMini(rows) {
      const ul = el("ul", void 0, "cv-mini");
      for (const r of rows) {
        const li = el("li");
        li.append(el("span", r.bullet, "cv-bullet"));
        const v = el("span", void 0, `verdict verdict-${r.verdict}`);
        v.append(el("span", r.mark, "mark"), el("span", r.word, "vword"));
        li.append(v, el("span", r.note, "cv-note"));
        ul.append(li);
      }
      return ul;
    }
    function cvFull(rows) {
      const root = el("div", void 0, "cv-full");
      if (rows.length === 0) {
        root.append(el("p", "No CV bullets have been checked yet. Paste them in the box on the Claims tab and press Audit CV bullets.", "muted"));
        return root;
      }
      for (const r of rows) {
        const item = el("article", void 0, "card");
        const head = el("div", void 0, "card-head");
        const v = el("span", void 0, `verdict verdict-${r.verdict}`);
        v.append(el("span", r.mark, "mark"), el("span", r.word, "vword"));
        head.append(v, el("span", r.note, "rule"));
        item.append(head, el("h3", r.bullet, "claim-text"));
        if (r.repo) item.append(el("p", `Checked against ${r.repo}`, "repo"));
        item.append(el("p", r.reason, "author"));
        for (const m of r.matched) {
          const p = el("div", void 0, "backed-row");
          p.append(el("b", "\u2713 Backed: "), `${m.part}: `);
          m.evidence.forEach((e, i) => {
            if (i > 0) p.append(", ");
            p.append(link(e.label, e.url));
          });
          if (m.note) p.append(el("div", m.note, "muted"));
          item.append(p);
        }
        for (const u of r.unverifiable) {
          const p = el("div", void 0, "unv-row");
          p.append(el("b", "\u2715 Cannot verify "), `\u201C${u.part}\u201D: ${u.reason}`);
          item.append(p);
        }
        root.append(item);
      }
      return root;
    }
    function ownerStatus() {
      const s = lastRun?.scan;
      if (!lastRun || !s || !s.subject) return { enabled: false, reason: "Disabled: scan an account first; the button is for the account that is signed in." };
      const who = s.subject.login;
      if (owner.state === "checking") return { enabled: false, reason: "Disabled: checking the token with GitHub..." };
      if (owner.state === "none") return { enabled: false, reason: `Disabled: only the owner of ${who} can open it. Paste your own GitHub token below and press Check token; it unlocks only if the token belongs to ${who}.` };
      if (owner.state === "bad") return { enabled: false, reason: `Disabled: GitHub did not accept the token (HTTP ${owner.status || "no answer"}); nothing was sent anywhere else.` };
      if (owner.login.toLowerCase() !== who.toLowerCase() || owner.id !== s.subject.id) return { enabled: false, reason: `Disabled: this token belongs to ${owner.login}, but this page shows ${who}. A draft pull request is only opened for the signed-in owner, never under another person's name.` };
      return { enabled: true, reason: `Signed in as ${owner.login} (token kept in this tab only).` };
    }
    function refreshOwner() {
      const st = ownerStatus();
      const btn = $("pr-preview");
      btn.disabled = !st.enabled;
      $("pr-reason").textContent = st.reason;
      $("pr-reason").className = st.enabled ? "reason ok" : "reason";
      $("forget-token").hidden = owner.state !== "ok";
      if (!st.enabled) {
        clear($("pr-out"));
      }
    }
    async function checkToken() {
      const input = $("token");
      const t = input.value.trim();
      if (!t) {
        owner = { state: "none" };
        token = null;
        refreshOwner();
        return;
      }
      owner = { state: "checking" };
      refreshOwner();
      const gh = new GitHubClient({ transport, token: t });
      const me = await gh.get("/user");
      if (me.status === 200 && me.body && typeof me.body.id === "number" && me.body.login) {
        token = t;
        owner = { state: "ok", login: String(me.body.login), id: me.body.id };
        input.value = "";
      } else {
        token = null;
        owner = { state: "bad", status: me.status };
      }
      refreshOwner();
    }
    function forgetToken() {
      token = null;
      owner = { state: "none" };
      $("token").value = "";
      refreshOwner();
    }
    function prResultView(r, applied) {
      const box = el("div", void 0, "pr-box");
      if (r.refused) {
        box.append(el("p", `Refused: ${r.refused.reason}.`, "notice notice-danger"));
        return box;
      }
      box.append(el("p", `Gate: ${r.gate.gate} (policy row ${r.gate.policy_row}). ${r.gate.description}`));
      for (const a of r.asks) box.append(el("p", `Question for the owner: ${a.text}`, "muted"));
      if (r.writes.planned.length > 0) {
        box.append(el("p", applied ? "Writes made or tried:" : "What opening it would do (nothing has been sent yet):", "sub"));
        const ul = el("ul");
        for (const w of r.writes.planned) ul.append(el("li", `${w.method} ${w.what}`));
        box.append(ul);
      }
      if (r.writes.skipped_reason) box.append(el("p", r.writes.skipped_reason, "muted"));
      if (r.writes.outcome) {
        const o = r.writes.outcome;
        const p = el("p", void 0, o.ok ? "notice notice-ok" : "notice notice-danger");
        p.append(o.ok ? "Draft pull request opened: " : `Stopped: ${o.error ?? "unknown error"} `);
        if (o.ok && o.pr_url) p.append(link(o.pr_url, o.pr_url));
        p.append(" Nothing changes until you merge it.");
        box.append(p);
      }
      return box;
    }
    async function prRun(shown) {
      const apply = shown !== void 0;
      const st = ownerStatus();
      const s = lastRun?.scan;
      if (!st.enabled || !s || !s.subject || owner.state !== "ok" || !token) return;
      const out = $("pr-out");
      const bullets = shown?.bullets ?? readBullets();
      const target = shown?.target ?? lastTarget;
      clear(out);
      out.append(el("p", apply ? "Opening the draft pull request..." : "Planning the draft pull request (nothing is sent)..."));
      const gh = new GitHubClient({ transport, token });
      try {
        const r = await runAction({ action: "pr", target, signed_in_owner: owner.login, cv_bullets: bullets, apply, ...shown ? { shown_plan: shown.fingerprint } : {} }, { gh, now: deps.now(), backend: new PageBackend() });
        clear(out);
        out.append(prResultView(r, apply));
        if (!apply && r.plan && !r.refused && r.writes.planned.length > 0 && r.writes.planned.some((w) => w.method !== "-") && r.gate.gate !== "ask_owner") {
          const go2 = el("button", "Yes, open this draft pull request", "primary");
          go2.type = "button";
          const confirmed = { target, bullets, fingerprint: r.plan.fingerprint };
          go2.addEventListener("click", () => void prRun(confirmed));
          out.append(go2, el("span", " Opens a draft pull request on your own portfolio repo. Nothing changes until you merge it.", "hint"));
        }
      } catch (err) {
        clear(out);
        out.append(el("p", `Something went wrong and nothing was concluded: ${err instanceof Error ? err.message : String(err)}`, "notice notice-danger"));
      }
    }
    const readBullets = () => $("bullets").value.split(/\r?\n/).filter((l) => l.trim());
    function showTab(which) {
      for (const name of ["claims", "cv"]) {
        const tab = $(`tab-${name}`);
        const on = name === which;
        tab.setAttribute("aria-selected", String(on));
        tab.className = on ? "tab on" : "tab";
        $(`panel-${name}`).hidden = !on;
      }
    }
    function render(r, netSent) {
      const v = buildView2(r);
      lastRun = r;
      $("intro").hidden = true;
      $("result").hidden = false;
      const notice = $("notice");
      clear(notice);
      if (v.error) notice.append(el("p", `Could not read this input: ${v.error}`, "notice notice-danger"));
      if (v.refused) notice.append(el("p", `Refused: ${v.refused}`, "notice notice-danger"));
      const asks = $("asks");
      clear(asks);
      if (v.counted) for (const a of v.asks) asks.append(el("p", `Question for the owner: ${a}`, "notice notice-ask"));
      for (const s of ["proven", "supported", "weak"]) {
        const t = $(`count-${s}`);
        t.textContent = v.counted ? String(v.counts[s]) : "\u2013";
      }
      $("coverage").textContent = v.coverage_line;
      const banner = $("banner");
      clear(banner);
      if (v.partial && v.partial_headline) {
        banner.className = "banner banner-partial";
        banner.append(el("strong", v.partial_headline));
        if (v.partial_hint) banner.append(el("div", v.partial_hint));
        if (v.partial_reasons.length > 1 || v.partial_reasons.length === 1 && v.partial_reasons[0] !== v.partial_headline) {
          const d = el("details");
          d.append(el("summary", "Why it is partial"));
          const ul2 = el("ul");
          for (const p of v.partial_reasons) ul2.append(el("li", p));
          d.append(ul2);
          banner.append(d);
        }
      } else if (!v.error && v.counted) {
        banner.className = "banner banner-complete";
        banner.append(el("strong", v.analysed === 1 ? "COMPLETE: the 1 repository in scope was read." : `COMPLETE: all ${v.analysed} repositories in scope were read.`));
      } else banner.className = "banner";
      const col = $("claims-col");
      clear(col);
      col.append(el("h2", "Claim report"));
      if (!v.counted) col.append(el("p", v.analysed ? "No commit list could be read, so claim counts are unknown." : "Nothing was read, so there is no report for this input. Read the message above and try again.", "notice"));
      else col.append(el("p", `${v.claims.length} ${v.claims.length === 1 ? "claim" : "claims"} analysed \xB7 ${v.excluded.length} excluded${v.not_analysed.length ? ` \xB7 ${v.not_analysed.length} not read` : ""}`, "muted"));
      if (v.claims.length === 0 && v.counted) col.append(el("p", "No claim in what was read is backed by public evidence for this account.", "notice"));
      for (const c of v.claims) col.append(claimCard(c));
      for (const x of v.excluded) {
        const row = el("div", void 0, "excluded");
        row.append(el("strong", "Excluded"), el("span", x.repo, "repo"), el("span", `${x.verdict} \xB7 ${x.why}`, "muted"));
        col.append(row);
      }
      if (v.not_analysed.length > 0) {
        const box = el("div", void 0, "excluded unknown");
        box.append(el("strong", "Not read (unknown, not empty)"));
        const ul2 = el("ul");
        for (const n of v.not_analysed) ul2.append(el("li", `${n.repo}: ${n.reason}`));
        box.append(ul2);
        col.append(box);
      }
      const how = el("details", void 0, "more-details");
      how.append(el("summary", "How authorship was decided, repository by repository"));
      for (const n of v.authorship_notes) {
        how.append(el("p", n.repo, "sub"));
        for (const l of n.lines) how.append(el("p", l, "muted"));
      }
      if (v.authorship_notes.length === 0) how.append(el("p", "No repository was analysed.", "muted"));
      col.append(how);
      const mini = $("cv-mini");
      clear(mini);
      if (v.cv.length > 0) mini.append(cvMini(v.cv));
      else mini.append(el("p", "Verdicts appear here: backed, partly backed or unbacked, each with the reason.", "muted"));
      const full = $("panel-cv");
      clear(full);
      full.append(el("h2", "CV audit"), el("p", "Each line is split into parts that the public records can check. A line is only backed when every checkable part has evidence; the text is never rewritten.", "muted"), cvFull(v.cv));
      $("tab-cv").textContent = v.cv.length > 0 ? `CV audit (${v.cv.length})` : "CV audit";
      const work = $("work-body");
      clear(work);
      const ok = v.work.requests.filter((q) => q.status === 200).length;
      work.append(el("p", `${v.work.requests.length} reads asked of the public API, ${netSent} sent to GitHub in this run (the rest were answered from this tab's memory), ${v.work.writes} writes${v.work.remaining ? `; ${v.work.remaining}` : ""}. ${ok} answered 200.`));
      work.append(el("p", `Gate: ${v.gate.gate} (policy row ${v.gate.policy_row}; flags: ${v.gate.flags.join(", ") || "none"}). ${v.gate.description}`, "muted"));
      const ul = el("ul", void 0, "calls");
      for (const q of v.work.requests) ul.append(el("li", `${q.method} ${q.path} \u2192 ${q.status || "not sent"}${q.note ? ` (${q.note})` : ""}`));
      work.append(el("p", "Every request:", "sub"), ul);
      const dl = el("ul", void 0, "calls");
      for (const d of v.work.decisions) dl.append(el("li", `${d.type} (${d.kind}) \u2192 ${d.output}; confidence ${d.confidence}${d.policy_row ? `; policy row ${d.policy_row}` : ""}`));
      work.append(el("p", "Every decision and the rule that made it:", "sub"), dl);
      showTab("claims");
      refreshOwner();
    }
    async function go(action) {
      const status = $("status");
      const target = $("target").value.trim();
      const bullets = readBullets();
      const fail = (m) => {
        status.textContent = "";
        const n = $("notice");
        clear(n);
        n.append(el("p", m, "notice notice-danger"));
      };
      if (!target) return fail("Type a GitHub username or owner/repo first.");
      if (action === "audit" && bullets.length === 0) return fail("Paste at least one CV bullet to check.");
      clear($("notice"));
      const buttons = [$("scan"), $("audit")];
      buttons.forEach((b) => b.disabled = true);
      status.textContent = "Reading public GitHub records...";
      try {
        const gh = new GitHubClient({ transport });
        const before = transport.sent();
        const r = await runAction({ action: action === "audit" ? "audit" : "scan", target, signed_in_owner: null, cv_bullets: action === "audit" || bullets.length > 0 ? bullets : [], apply: false }, { gh, now: deps.now(), backend: new PageBackend() });
        lastTarget = target;
        clear($("pr-out"));
        render(r, transport.sent() - before);
        status.textContent = "";
      } catch (err) {
        status.textContent = "";
        lastRun = null;
        $("result").hidden = true;
        refreshOwner();
        const n = $("notice");
        clear(n);
        n.append(el("p", `Something went wrong and nothing was concluded: ${err instanceof Error ? err.message : String(err)}`, "notice notice-danger"));
      } finally {
        buttons.forEach((b) => b.disabled = false);
      }
    }
    doc.title = `${PRODUCT.name}: a portfolio that only claims what it can prove`;
    $("brand").textContent = PRODUCT.name;
    for (const k of ["proven", "supported", "weak"]) $(`label-${k}`).append(el("span", STRENGTH_MARK[k], "mark"), " ", STRENGTH_WORD[k]);
    const legend = $("legend");
    for (const l of LEGEND) {
      const li = el("li");
      li.append(pill(l.strength), ` = ${l.text}`);
      legend.append(li);
    }
    $("scan-form").addEventListener("submit", (e) => {
      e.preventDefault();
      void go("scan");
    });
    $("audit").addEventListener("click", () => void go("audit"));
    $("tab-claims").addEventListener("click", () => showTab("claims"));
    $("tab-cv").addEventListener("click", () => showTab("cv"));
    $("open-full-cv").addEventListener("click", () => showTab("cv"));
    $("check-token").addEventListener("click", () => void checkToken());
    $("forget-token").addEventListener("click", forgetToken);
    $("pr-preview").addEventListener("click", () => void prRun());
    refreshOwner();
    return { run: go, owner: () => owner };
  }

  // web/main.ts
  mount({ doc: document, makeTransport: () => fetchTransport(), now: () => (/* @__PURE__ */ new Date()).toISOString() });
})();
