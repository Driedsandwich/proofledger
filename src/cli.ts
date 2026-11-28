// proofledger CLI
//   proofledger scan <user|owner/repo|url> [--as <login>] [--max-repos N] [--json]
//   proofledger audit <bullets.txt> --target <user|owner/repo> [--as <login>] [--json]
//   proofledger pr --owner <me> [--repo owner/repo] [--portfolio owner/portfolio] (--dry-run | --apply) [--bullets file]
//   proofledger explain <claim-id> [--target <user|owner/repo>] [--as <login>]
// Reads work without a key (60 requests an hour). GITHUB_TOKEN raises the limit and is the only way to open a pull
// request: the signed-in owner is the account of that token (GET /user), never a command-line claim.
// --fixtures a.json,b.json runs everything against recorded (fictional) answers, nothing leaves the machine.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { FileBackend, MemoryBackend } from "./core/backend";
import { FixtureGitHub, type FixtureFile } from "./github/fixture";
import { GitHubClient, fetchTransport, type Transport } from "./github/client";
import { explainClaim, renderReport } from "./proofledger/render";
import { runAction, type RunInput, type RunResult } from "./proofledger/run";

interface Args {
  pos: string[];
  flags: Map<string, string | true>;
}

function parseArgs(argv: string[]): Args {
  const pos: string[] = [];
  const flags = new Map<string, string | true>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (["dry-run", "apply", "json", "help"].includes(key)) flags.set(key, true);
      else if (next !== undefined && !next.startsWith("--")) {
        flags.set(key, next);
        i++;
      } else flags.set(key, true);
    } else pos.push(a);
  }
  return { pos, flags };
}
const flag = (a: Args, k: string): string | undefined => {
  const v = a.flags.get(k);
  return typeof v === "string" ? v : undefined;
};
function fail(msg: string): never {
  console.error(`proofledger: ${msg}`);
  process.exit(2);
}

const USAGE = `usage:
  proofledger scan <user|owner/repo|github url> [--as <login>] [--max-repos N] [--json]
  proofledger audit <bullets.txt> --target <user|owner/repo> [--as <login>] [--json]
  proofledger pr --owner <me> [--repo owner/repo] [--portfolio owner/portfolio] [--bullets <file>] (--dry-run | --apply)
  proofledger explain <claim-id> [--target <user|owner/repo>] [--as <login>]
options for all commands:
  --state <dir>      where the ledger, decision log and last run are kept (default ./.state/proofledger)
  --fixtures <files> run against recorded fictional answers (comma separated paths); nothing leaves the machine
  GITHUB_TOKEN in the environment raises the rate limit and allows 'pr --apply'. It is never printed or stored.
Nothing is written to GitHub without 'pr --apply', and the system never merges: it opens a draft pull request you merge.`;

function loadFixtures(list: string): FixtureGitHub {
  const dirs = [process.cwd(), join(process.cwd(), "tests/fixed/fixtures"), join(dirname(fileURLToPath(import.meta.url)), "../tests/fixed/fixtures")];
  const files: FixtureFile[] = list.split(",").map((f) => {
    const hit = [f, ...dirs.map((d) => join(d, f))].find((p) => existsSync(p));
    if (!hit) fail(`fixture file not found: ${f}`);
    return JSON.parse(readFileSync(hit, "utf8")) as FixtureFile;
  });
  return new FixtureGitHub(files);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args.pos[0];
  if (!cmd || args.flags.has("help")) {
    console.log(USAGE);
    return;
  }
  const stateDir = resolve(flag(args, "state") ?? ".state/proofledger");
  const fixturesArg = flag(args, "fixtures");
  const fx = fixturesArg ? loadFixtures(fixturesArg) : null;
  const token = fx ? "fixture-token" : process.env.GITHUB_TOKEN || undefined;
  const transport: Transport = fx ? fx.transport : fetchTransport();
  const gh = new GitHubClient({ transport, token });
  const now = fx ? fx.now : new Date().toISOString();

  // who is signed in: the account of the token. Without a token --as only names the subject of a read-only run.
  const asFlag = flag(args, "as") ?? null;
  let signedIn: string | null = asFlag;
  if (token && !fx) {
    const me = await gh.get("/user");
    if (me.status !== 200 || !me.body?.login) fail(`the token was not accepted by GitHub (GET /user -> ${me.status}); nothing was done`);
    if (asFlag && asFlag.toLowerCase() !== String(me.body.login).toLowerCase()) fail(`--as ${asFlag} is not the owner of the token (${me.body.login}); writes are only made for the token's owner`);
    signedIn = String(me.body.login);
    gh.calls.length = 0;
  }

  const backend = cmd === "pr" && args.flags.has("apply") && !fx ? new FileBackend(join(stateDir, "ledger.jsonl")) : new MemoryBackend();
  const save = (r: RunResult) => {
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(join(stateDir, "last_run.json"), JSON.stringify({ at: r.at, input: r.input, claims: r.claims, gate: r.gate, decisions: r.decisions, scan: r.scan ? { target: r.scan.target, partial: r.scan.partial } : null }, null, 2));
    writeFileSync(join(stateDir, "decisions.jsonl"), r.decisions.map((d) => JSON.stringify(d)).join("\n") + (r.decisions.length ? "\n" : ""));
  };
  const out = (r: RunResult) => console.log(args.flags.has("json") ? JSON.stringify(r, (k, v) => (k === "facts" ? undefined : v), 2) : renderReport(r));

  if (cmd === "scan") {
    const target = args.pos[1];
    if (!target) fail("scan needs a GitHub user name, owner/repo or URL");
    const r = await runAction({ action: "scan", target, signed_in_owner: signedIn, cv_bullets: [], apply: false }, { gh, now, backend });
    save(r);
    out(r);
    return;
  }
  if (cmd === "audit") {
    const file = args.pos[1];
    const target = flag(args, "target");
    if (!file || !target) fail("audit needs a bullets file and --target <user|owner/repo>");
    if (!existsSync(file)) fail(`no such file: ${file}`);
    const bullets = readFileSync(file, "utf8").split(/\r?\n/).filter((l) => l.trim());
    const r = await runAction({ action: "audit", target, signed_in_owner: signedIn, cv_bullets: bullets, apply: false }, { gh, now, backend });
    save(r);
    out(r);
    return;
  }
  if (cmd === "pr") {
    const owner = flag(args, "owner");
    if (!owner) fail("pr needs --owner <your GitHub login>");
    if (!args.flags.has("apply") && !args.flags.has("dry-run")) fail("pr needs --dry-run or --apply");
    const repo = flag(args, "repo");
    const bulletsFile = flag(args, "bullets");
    const input: RunInput = {
      action: "pr",
      target: repo ?? owner,
      signed_in_owner: signedIn,
      cv_bullets: bulletsFile && existsSync(bulletsFile) ? readFileSync(bulletsFile, "utf8").split(/\r?\n/).filter((l) => l.trim()) : [],
      apply: args.flags.has("apply"),
      portfolio_repo: flag(args, "portfolio"),
    };
    if (repo && owner.toLowerCase() !== (signedIn ?? "").toLowerCase()) input.target = owner; // a different owner is refused by the gate, not widened by --repo
    if (fx) console.log("FIXTURE MODE: recorded fictional answers; every write goes to an in-memory fake and nothing leaves this machine.\n");
    const r = await runAction(input, { gh, now, backend });
    save(r);
    out(r);
    if (fx) console.log(`fake GitHub recorded ${fx.writes.length} write(s): ${fx.writes.map((w) => `${w.method} ${w.path}`).join("; ") || "none"}`);
    if (r.refused) process.exitCode = 3;
    return;
  }
  if (cmd === "explain") {
    const id = args.pos[1];
    if (!id) fail("explain needs a claim id such as python@owner/repo");
    const target = flag(args, "target") ?? id.split("@")[1];
    if (!target) fail("explain needs --target <user|owner/repo> (or a claim id of the form topic@owner/repo)");
    const r = await runAction({ action: "scan", target, signed_in_owner: signedIn, cv_bullets: [], apply: false }, { gh, now, backend });
    const text = explainClaim(r, id);
    if (!text) {
      console.error(`proofledger: no claim ${id} among: ${r.claims.map((c) => c.id).join(", ") || "none"}${r.partial ? " (the result is PARTIAL)" : ""}`);
      process.exitCode = 1;
      return;
    }
    console.log(text);
    return;
  }
  fail(`unknown command: ${cmd}\n${USAGE}`);
}

main().catch((err) => {
  console.error(`proofledger: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
