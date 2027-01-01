// D4 audit of existing text: every CV bullet gets backed / partially_backed / unbacked, with the matched evidence
// and the exact parts that could not be checked. Verdicts are reported only; the text is never rewritten.
//
// A bullet is split into checkable parts: the verb (an authorship verb needs D1 = author), languages, tests, CI
// (and "runs the tests", "on every push", read from the workflow file), releases, numbers with a unit (need a
// measurement in the evidence) and the remaining noun phrases (need a match in commit messages by the owner, repo
// name and description, or file paths). A README sentence is data and never evidence.
//   backed           every checkable part has evidence (and at least one content part exists)
//   partially_backed some parts have evidence and some do not (the unmatched parts are named)
//   unbacked         the owner is not the author of anything it describes, or no part has evidence
import { fileText, type GitHubClient } from "../github/client";
import { unreadSignals } from "./signals";
import type { Account, BulletVerdict, Evidence, RepoReport } from "./types";

const AUTHORSHIP_VERBS = new Set(["built", "implemented", "created", "developed", "designed", "wrote", "authored", "engineered", "added", "shipped", "launched", "architected", "coded", "programmed", "founded", "rewrote", "rebuilt", "ported", "refactored", "migrated", "configured", "introduced", "maintained"]);
// A verb that claims what happened to the world (an outcome) or a role among people: commit records show neither.
const OUTCOME_VERBS = new Set(["improved", "increased", "reduced", "decreased", "boosted", "cut", "lowered", "raised", "grew", "accelerated", "saved", "doubled", "tripled", "halved", "drove", "lifted"]);
const ROLE_VERBS = new Set(["led", "lead", "managed", "mentored", "coached", "supervised", "directed", "headed", "spearheaded", "coordinated", "oversaw"]);
const LANGS = [
  "JavaScript", "TypeScript", "Python", "Rust", "Java", "Kotlin", "Swift", "Ruby", "PHP", "Scala", "Haskell", "Elixir", "Dart", "Lua", "Perl", "Julia",
  "C++", "C#", "Go", "C", "R", "HTML", "CSS", "SQL", "Shell", "Bash", "Solidity", "Zig",
];
const CASE_SENSITIVE_LANGS = new Set(["Go", "C", "R", "SQL"]);
const STOP = new Set(
  ("a an the and or of for in on at to by with without from into over under per as is are was were be been that which who this these those it its their our my " +
    "using use used handling supports supporting support enabling provides providing running allowing ensuring achieving serving managing based new several multiple various " +
    "project projects application applications app apps tool tools system systems solution solutions software code codebase feature features team teams every each all " +
    "while through via across more less than also both can will helped help " +
    "up out off down making library libraries package packages module modules framework frameworks").split(/\s+/),
);

export function tokens(s: string): string[] {
  return s
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9+#]+/)
    .filter(Boolean);
}

function stem(w: string): string {
  if (w.length > 5 && w.endsWith("ing")) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith("er")) return w.slice(0, -2);
  if (w.length > 4 && w.endsWith("ed")) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s")) return w.slice(0, -1);
  return w;
}

function wordInBag(w: string, bag: Set<string>): boolean {
  const st = stem(w);
  if (st.length <= 4) return bag.has(w) || bag.has(st);
  for (const t of bag) if (t.startsWith(st)) return true;
  return false;
}

// "on every push", "on push and pull requests". A bare "on pull requests" counts only right after a word about running
// something: "comments on pull requests" is not a claim about a trigger.
const EVENT = "(?:push(?:es)?|commit|pull requests?|prs?|merge(?!\\s+requests?))\\b";
const CI_TRIGGER = new RegExp(
  `(?:\\bon\\s+(?:(?:every|each)\\s+${EVENT}|push(?:es)?\\b)|(?<=\\b(?:runs?|running|ran|CI|Actions|tests?|builds?|checks?)\\s+)on\\s+(?:pull requests?|prs?)\\b)` +
    `(?:(?:\\s*[,&/]\\s*(?:(?:and|or)\\s+)?|\\s+(?:and|or)\\s+)(?:on\\s+)?(?:(?:every|each)\\s+)?${EVENT})*`,
  "gi",
);

const unquote = (s: string) => s.trim().replace(/^(["'])(.*)\1$/, "$2");
const indentOf = (line: string) => line.length - line.trimStart().length;
const yamlLines = (yaml: string) => yaml.split(/\r?\n/).map((l) => l.replace(/(^|\s)#.*$/, "").trimEnd()).filter(Boolean);

/** The events of a workflow's `on:` section, each with the settings that narrow it. null: not a form read here. */
function readTriggers(yaml: string): Map<string, string[]> | null {
  const lines = yamlLines(yaml);
  const start = lines.findIndex((l) => /^(?:on|"on"|'on')\s*:(?:\s|$)/.test(l));
  if (start < 0) return null;
  const events = new Map<string, string[]>();
  const inline = lines[start]!.slice(lines[start]!.indexOf(":") + 1).trim();
  if (inline) {
    let names = [inline];
    if (inline.startsWith("[")) {
      const list = /^\[([^\[\]{}]*)\]/.exec([inline, ...lines.slice(start + 1)].join(" "));
      if (!list) return null;
      names = list[1]!.split(",").filter((x) => x.trim());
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
  const indent = indentOf(block[0]!);
  let filters: string[] | null = null;
  let filterIndent = 0;
  let types: string[] | null = null;
  // `types` narrows a pull request trigger only when it leaves out one of the three activities that run by default
  const closeTypes = () => {
    if (types && !["opened", "synchronize", "reopened"].every((t) => types!.includes(t))) filters!.push("types");
    types = null;
  };
  const listForm = block[0]!.trim().startsWith("-");
  for (const line of block) {
    const body = line.trim();
    // in a mapping, "- cron: ..." may sit at the same indent as the event it belongs to
    if (indentOf(line) === indent && (listForm || !body.startsWith("-"))) {
      closeTypes();
      const m = /^(?:-\s+(["']?[a-z_]+["']?)|(["']?[a-z_]+["']?)\s*:(.*))$/.exec(body);
      if (!m) return null;
      const value = (m[3] ?? "").trim();
      filters = [];
      filterIndent = 0;
      events.set(unquote(m[1] ?? m[2]!), filters);
      if (value.startsWith("{")) filters.push(...[...value.matchAll(/([\w-]+)["']?\s*:/g)].map((x) => x[1]!));
      else if (value && !/^(?:~|null)$/i.test(value)) return null;
      continue;
    }
    if (!filters || indentOf(line) < indent) return null;
    filterIndent ||= indentOf(line);
    const atKey = indentOf(line) === filterIndent;
    const key = atKey ? /^["']?([\w-]+)["']?\s*:(.*)$/.exec(body) : null;
    // a setting written in a way that is not read here must not pass for "no filter"
    if (atKey && !key && !/^[-\]]/.test(body)) return null;
    if (key) {
      closeTypes();
      if (key[1] === "types" && events.has("pull_request") && events.get("pull_request") === filters) types = key[2]!.split(/[\[\],\s"']+/).filter(Boolean);
      else filters.push(key[1]!);
    } else if (types) types.push(unquote(body.replace(/^-\s*/, "")));
  }
  closeTypes();
  return events;
}

/** True when each job carries its own `if:`, so that a trigger alone does not show that anything runs. */
function everyJobHasIf(yaml: string): boolean {
  const lines = yamlLines(yaml);
  const start = lines.findIndex((l) => /^jobs\s*:$/.test(l));
  if (start < 0) return false;
  const jobs: { keys: number; guarded: boolean }[] = [];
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

/** Whether the workflow's triggers show what the sentence says: "every" needs an event that nothing narrows. */
function judgeTrigger(claim: string, wf: string, yaml: string): { ok: boolean; text: string } {
  const no = (text: string) => ({ ok: false, text });
  const every = /\b(?:every|each)\b/i.test(claim);
  if (every && /\bcommit\b/i.test(claim)) return no(`a workflow trigger does not show a run on every commit: ${wf} can run at most once per push or pull request update`);
  const wanted: string[] = [];
  if (/\b(?:push(?:es)?|commit|merge)\b/i.test(claim)) wanted.push("push");
  if (/\b(?:pull requests?|prs?)\b/i.test(claim)) wanted.push("pull_request");
  const triggers = readTriggers(yaml);
  if (!triggers) return no(`the trigger section (on:) of ${wf} could not be read`);
  const notes: string[] = [];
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

interface Part {
  kind: "authorship" | "outcome" | "role" | "language" | "tests" | "ci" | "ci_runs_tests" | "ci_trigger" | "release" | "metric" | "term";
  text: string;
}

export function parseBullet(raw: string): { verb: string; text: string; parts: Part[] } {
  const text = raw.replace(/^\s*(?:[-*•・]|\d+[.)])\s*/, "").trim();
  const parts: Part[] = [];
  let w = text;
  const take = (re: RegExp, kind: Part["kind"]) => {
    w = w.replace(re, (m) => {
      parts.push({ kind, text: m.trim() });
      return " ".repeat(m.length);
    });
  };
  const verbMatch = /^\s*([A-Za-z]+)/.exec(text);
  const verb = verbMatch ? verbMatch[1]! : "";
  if (verbMatch) w = " ".repeat(verbMatch[0].length) + w.slice(verbMatch[0].length);
  const lv = verb.toLowerCase();
  if (AUTHORSHIP_VERBS.has(lv) || (lv === "set" && /^\s*set\s+up\b/i.test(text))) parts.push({ kind: "authorship", text: verb });
  if (OUTCOME_VERBS.has(lv)) parts.push({ kind: "outcome", text: verb });
  if (ROLE_VERBS.has(lv)) parts.push({ kind: "role", text: verb });

  // a multiplier ("10x faster", "3 times faster"): a figure even without a unit word
  const CMP = "(?:\\s+(?:faster|slower|quicker|cheaper|smaller|larger|bigger|higher|lower|more|less|fewer|better))?";
  take(new RegExp(`~?\\b\\d[\\d,.]*\\s?(?:x|\u00d7)(?![A-Za-z0-9])${CMP}|\\b\\d[\\d,.]*\\s?(?:times|fold)\\b${CMP}`, "gi"), "metric");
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
  // what is left: noun phrases split at stop words
  const words = w.split(/[^A-Za-z0-9+#-]+/).filter(Boolean);
  let cur: string[] = [];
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

// Which names are measurement material. A whole word is needed ("loader.py", "profile.py" and "load/" prove nothing);
// "perf", "performance", "profiling" and "stress" count as a folder name only, not as a module of that name.
const MEASURE_NAME = /(^| )(bench|benches|benchmarks?|benchmarking|(load|stress|perf|performance) ?(tests?|testing)|test (stress|perf|performance)|k6|locust|locustfile)( |$)/;
const MEASURE_DIR = /(^| )(perf|performance|profiling|stress)( |$)/;
// A benchmark measures speed or capacity, never how many people use or adopted something.
const AUDIENCE = "(?:engineers|people|members|contributors|employees|teammates|students|developers|users?|customers?|visitors|installs?|downloads?|stars?)\\b";
// "increased monthly active users by", "grew the user base to": the audience is what grew, so no preposition may sit
// before the noun ("increased throughput for users by" is about throughput) and nothing but "base" or "count" after it.
const GROWTH = `\\b(?:grew|grow\\w*|increas\\w*|boost\\w*|rais\\w*|doubl\\w*|tripl\\w*)\\s+(?:the\\s+)?(?:number\\s+of\\s+)?(?:(?!(?:for|of|to|from|in|on|with|per|by)\\b)[\\w-]+\\s+){0,3}?${AUDIENCE}(?:\\s+(?:base|count|numbers))?(?:\\s+(?:by|to))?`;
const NUMBER_WORD = "(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|hundred|thousand|million|dozen)";

/** Is the figure a count of people or adoption: "400 users", "3x more users", "increased active users by 40%". */
function countsAudience(figure: string, bullet: string): boolean {
  const escape = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const num = /\d[\d,.]*/.exec(figure)?.[0];
  const own = new RegExp(`^(?:~?\\d[\\d,.]*\\s?(?:k|m|b|x|%)?\\+?|${NUMBER_WORD})\\s*${AUDIENCE}`, "i");
  const followed = new RegExp(`${escape(figure)}\\s+(?:(?:of|more|new|active|daily|monthly|concurrent|paying|registered)\\s+)*${AUDIENCE}`, "i");
  return own.test(figure) || followed.test(bullet) || (num !== undefined && new RegExp(`${GROWTH}\\s+~?${escape(num)}(?!\\d)`, "i").test(bullet));
}

function measurementPath(f: NonNullable<RepoReport["facts"]>): string | undefined {
  const paths = [...f.root.map((e) => ({ path: e.path, dir: e.type === "dir" })), ...[...f.tests.paths, ...f.ci.workflows].map((path) => ({ path, dir: false }))];
  return paths.find(({ path, dir }) => {
    const parts = path.split("/");
    return parts.some((part, i) => {
      const isDir = dir || i < parts.length - 1;
      // "load_test.go", "load.test.ts", "test_load.py", "LoadTest.java" are unit tests of "load", not load tests;
      // "perf_test.go" or "test_bench.py" keep their word, which says what they are
      const stem = isDir ? part : part.replace(/\.[^.]+$/, "");
      const name = !isDir && /^(test_load\.py|load_(test|spec)\.(go|rs|rb|py)|load\.(test|spec)\.[a-z]+|LoadTest\.java)$/.test(part) ? "load" : stem;
      const words = tokens(name).join(" ");
      return MEASURE_NAME.test(words) || (isDir && MEASURE_DIR.test(words));
    });
  })?.path;
}

interface RepoView {
  rep: RepoReport;
  haystack: Set<string>;
  commitsBy: { sha: string; url: string; tokens: Set<string> }[];
  pathHits: Map<string, string>; // token -> url
  extraPaths: string[];
}

function buildView(rep: RepoReport, subject: Account): RepoView {
  const f = rep.facts!;
  const hay = new Set<string>();
  const add = (s: string) => tokens(s).forEach((t) => hay.add(t));
  const pathHits = new Map<string, string>();
  const addPath = (path: string) => {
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
  const commitsBy: RepoView["commitsBy"] = [];
  const mine = [...(f.author_query ?? []), ...f.commits].filter((c) => c.account_id === subject.id);
  const seen = new Set<string>();
  for (const c of mine) {
    if (seen.has(c.sha)) continue;
    seen.add(c.sha);
    const first = c.message.split("\n")[0]!;
    const t = new Set(tokens(first));
    t.forEach((x) => hay.add(x));
    commitsBy.push({ sha: c.sha, url: c.url, tokens: t });
  }
  return { rep, haystack: hay, commitsBy, pathHits, extraPaths: [] };
}

const ev = (type: Evidence["type"], label: string, url: string, ref?: string): Evidence => ({ type, label, url, ...(ref ? { ref } : {}) });

async function evaluateOnRepo(gh: GitHubClient, bullet: ReturnType<typeof parseBullet>, rep: RepoReport, subject: Account): Promise<BulletVerdict> {
  const f = rep.facts!;
  const a = rep.authorship!;
  const view = buildView(rep, subject);
  const unread = unreadSignals(f);
  const matched: BulletVerdict["matched"] = [];
  const unverifiable: BulletVerdict["unverifiable"] = [];
  const mineCommits = a.subject_commits.length > 0 ? a.subject_commits : a.trailer_commits;
  const base = { bullet: bullet.text, verb: bullet.verb, repo: f.full_name };
  const commitEv = (n: number) => mineCommits.slice(0, n).map((c) => ev("commit", `commit ${c.sha.slice(0, 7)}`, c.url, c.sha));
  const hasAuthorVerb = bullet.parts.some((p) => p.kind === "authorship");

  // the owner must be the author (or a credited co-author) of what the bullet describes
  if (a.outcome === "not_author" || a.outcome === "unknown") {
    return {
      ...base,
      verdict: "unbacked",
      matched: [],
      unverifiable: [{ part: bullet.text, kind: "authorship", reason: a.outcome === "not_author" ? `by account id the owner authored ${a.counts.subject} of ${a.counts.human} commits in ${f.full_name}; a README or CV sentence is not authorship` : "authorship could not be established from commit metadata" }],
      reason: `D1 for ${f.full_name} is ${a.outcome} (${a.rule})`,
    };
  }
  if (hasAuthorVerb) {
    if (a.outcome === "author") matched.push({ part: bullet.parts.find((p) => p.kind === "authorship")!.text, kind: "authorship", evidence: commitEv(3), note: `${a.counts.subject} of ${a.counts.human} human commits are by this account` });
    else unverifiable.push({ part: bullet.parts.find((p) => p.kind === "authorship")!.text, kind: "authorship", reason: `the owner is a co-author of ${f.full_name}, not its main author` });
  }

  let content = 0;
  for (const p of bullet.parts) {
    switch (p.kind) {
      case "authorship":
      case "outcome":
      case "role":
        break; // judged after the loop: authorship above, outcome and role below
      case "language": {
        content++;
        const key = Object.keys(f.languages).find((k) => k.toLowerCase() === p.text.toLowerCase());
        if (key) matched.push({ part: p.text, kind: "language", evidence: [ev("language", `${key}: ${f.languages[key]!.toLocaleString("en-US")} bytes`, f.html_url)], note: "language bytes are context; the commits above are the authorship evidence" });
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
        let text: string | null = null;
        if (wf) {
          const r = await gh.get(`/repos/${f.full_name}/contents/${wf}`);
          text = r.status === 200 ? fileText(r) : null;
        }
        if (!wf || text === null) {
          unverifiable.push({ part: p.text, kind: p.kind, reason: wf ? `the workflow file ${wf} could not be read` : unread.workflows ? "the workflow list could not be read" : "no CI workflow was found" });
        } else {
          let result: { ok: boolean; text: string };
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
        const msg = num ? view.commitsBy.find((c) => [...c.tokens].some((t) => t === num.replace(/[,.]$/, ""))) : undefined;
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
          const e: Evidence[] = [];
          for (const c of view.commitsBy) if (words.some((x) => wordInBag(x.toLowerCase(), c.tokens))) { e.push(ev("commit", `commit ${c.sha.slice(0, 7)}`, c.url, c.sha)); if (e.length >= 3) break; }
          const stems = words.map((x) => stem(x.toLowerCase()));
          for (const [t, url] of view.pathHits) if (stems.some((s) => t.startsWith(s)) && e.length < 5) e.push(ev("tests", url.split("/blob/")[1]?.split("/").slice(1).join("/") ?? t, url));
          // look inside a matching root directory for the file level evidence (one request per directory, at most two)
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

  // The main verb of the bullet: "led", "managed" (a role) or "reduced", "improved" (an outcome). Commit records show what
  // was changed, never who was led or what it achieved. Two cases are read as an act of the author, like "built":
  //   - an outcome verb with no figure whose object the owner's own commits mention ("improved error handling");
  //   - a role verb with no people in the bullet ("led development of the parser").
  // Everything else is unbacked however many of the nouns it names exist in the repository: an outcome with a figure
  // needs a measurement of that figure, an outcome whose object no commit mentions ("improved retention") and a role
  // among people ("led a team of five") have nothing to rest on.
  const lead = bullet.parts.find((p) => p.kind === "outcome" || p.kind === "role");
  let leadFailed = false;
  if (lead) {
    content++;
    const hasFigure = bullet.parts.some((p) => p.kind === "metric");
    const commitBag = new Set<string>();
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

  let verdict: BulletVerdict["verdict"];
  let reason: string;
  if (leadFailed) {
    verdict = "unbacked";
    reason = `the main claim of this bullet ("${lead!.text}") is ${lead!.kind === "role" ? "a role" : "an outcome"} that commit records cannot show; the things it names may exist in ${f.full_name}, which does not back that claim`;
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

const VRANK = { backed: 3, partially_backed: 2, unbacked: 1 } as const;

export async function auditBullets(gh: GitHubClient, bullets: string[], reports: RepoReport[], subject: Account): Promise<BulletVerdict[]> {
  const usable = reports.filter((r) => r.facts && r.authorship);
  const out: BulletVerdict[] = [];
  for (const raw of bullets) {
    const text = raw.trim();
    if (!text) continue;
    const parsed = parseBullet(text);
    if (usable.length === 0) {
      out.push({ bullet: parsed.text, verb: parsed.verb, verdict: "unbacked", matched: [], unverifiable: [{ part: parsed.text, reason: "no repository could be read, so nothing can be checked" }], repo: null, reason: "no repository analysed" });
      continue;
    }
    let best: BulletVerdict | null = null;
    // prefer repositories the owner authored; cap the work per bullet
    const order = [...usable].sort((x, y) => Number(y.authorship!.outcome === "author") - Number(x.authorship!.outcome === "author")).slice(0, 8);
    for (const rep of order) {
      const v = await evaluateOnRepo(gh, parsed, rep, subject);
      if (!best || VRANK[v.verdict] > VRANK[best.verdict] || (VRANK[v.verdict] === VRANK[best.verdict] && v.matched.length > best.matched.length)) best = v;
      if (v.verdict === "backed") break;
    }
    out.push(best!);
  }
  return out;
}
