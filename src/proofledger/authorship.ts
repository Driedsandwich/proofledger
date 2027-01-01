// D1 authorship: who wrote the commits, decided by ACCOUNT ID only.
//  - A commit counts for the subject only when GitHub links its author to the subject's account id.
//  - Names, e-mail local parts, README sentences and repo names never add credit. A matching name can only raise a
//    flag ("ask the owner"), never lower the bar.
//  - Bot accounts are counted apart. A fork's inherited history is not the forker's.
//  - Co-authored-by trailers count only when the address is a noreply address that embeds the subject's id.
//  - Confidence comes from data coverage (how much of the history was seen, how many commits are not linked to any
//    account), never from a model.
import type { GitHubClient } from "../github/client";
import type { Account, Authorship, CommitInfo, RepoFacts } from "./types";

export function normName(s: string | null | undefined): string {
  return (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function editDistance(a: string, b: string): number {
  const dp: number[] = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0]!;
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j]!;
      dp[j] = Math.min(dp[j]! + 1, dp[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length]!;
}

const round2 = (x: number) => Math.round(x * 100) / 100;
const cap = <T>(xs: T[], n: number) => xs.slice(0, n);

export async function decideAuthorship(gh: GitHubClient, facts: RepoFacts, subject: Account): Promise<Authorship> {
  const seen = facts.commits;
  const humans = seen.filter((c) => !c.is_bot);
  const bots = seen.filter((c) => c.is_bot);
  const mine = (c: CommitInfo) => c.account_id === subject.id;

  // the subject's commits: the sample, plus the author= query when the history was longer than one page or is a fork
  const subjectBySha = new Map<string, CommitInfo>();
  for (const c of humans) if (mine(c)) subjectBySha.set(c.sha, c);
  if (facts.author_query) for (const c of facts.author_query) if (mine(c) && !c.is_bot) subjectBySha.set(c.sha, c);
  // a full author= page shows 100 commits at most; the Link header gives the real number
  const moreThanPage = (facts.author_total ?? 0) > subjectBySha.size;
  const A = moreThanPage ? Math.min(facts.author_total!, facts.commits_total ?? facts.author_total!) : subjectBySha.size;

  const commitsFailed = facts.gaps.some((g) => g.endpoint.startsWith("/commits?per_page=100"));
  const byAccount = new Map<string, { login: string | null; id: number | null; commits: number; bot: boolean }>();
  for (const c of seen) {
    const k = String(c.account_id ?? "unlinked");
    const e = byAccount.get(k) ?? { login: c.account_login, id: c.account_id, commits: 0, bot: c.is_bot };
    e.commits++;
    byAccount.set(k, e);
  }
  const botAccounts = [...byAccount.values()].filter((a) => a.bot).map((a) => ({ login: a.login ?? "?", commits: a.commits }));

  // identity keys: only used to RAISE a flag
  const keys = new Set<string>([normName(subject.login), normName(subject.name)].filter(Boolean));
  for (const c of subjectBySha.values()) if (c.git_name) keys.add(normName(c.git_name));
  const lookalikes: Authorship["lookalikes"] = [];
  const excluded: Authorship["excluded"] = [];
  const otherAccounts = new Map<number, { login: string; commits: CommitInfo[] }>();
  for (const c of humans) {
    if (c.account_id === null || mine(c)) continue;
    const e = otherAccounts.get(c.account_id) ?? { login: c.account_login ?? "?", commits: [] };
    e.commits.push(c);
    otherAccounts.set(c.account_id, e);
  }
  for (const [id, acc] of otherAccounts) {
    const why: string[] = [];
    if (keys.has(normName(acc.login))) why.push("its login equals a name used by the owner");
    if (acc.commits.some((c) => keys.has(normName(c.git_name)))) why.push("its git author name equals a name used by the owner");
    if (acc.login !== subject.login && editDistance(acc.login.toLowerCase(), subject.login.toLowerCase()) <= 2) why.push("its login is within 2 edits of the owner's login");
    if (why.length === 0) continue;
    let created: string | null = null;
    if (lookalikes.length < 3) {
      const u = await gh.get(`/users/${acc.login}`);
      if (u.status === 200 && u.body?.id === id) created = u.body.created_at ?? null;
    }
    lookalikes.push({ login: acc.login, id, created_at: created, why: why.join("; ") });
    for (const c of cap(acc.commits, 20)) {
      excluded.push({ sha: c.sha, url: c.url, account_login: acc.login, account_id: id, reason: `account id ${id} is not the owner's id ${subject.id}; ${why.join("; ")}` });
    }
  }

  // trailers
  const trailerVerified: CommitInfo[] = [];
  const unverified: Authorship["unverified_trailers"] = [];
  const searchedEmails = new Map<string, "no_account" | "not_checked" | "found">();
  for (const c of humans) {
    if (mine(c)) continue;
    for (const t of c.trailers) {
      if (t.noreply_id === subject.id) {
        if (!trailerVerified.includes(c)) trailerVerified.push(c);
        continue;
      }
      if (t.noreply_id !== null) continue; // a trailer for some other account
      const about =
        normName(t.name) === normName(subject.login) ||
        (!!subject.name && normName(t.name) === normName(subject.name)) ||
        normName(t.email.split("@")[0]) === normName(subject.login);
      if (!about) continue;
      let state = searchedEmails.get(t.email);
      if (!state) {
        state = "not_checked";
        if (searchedEmails.size < 3) {
          const s = await gh.get(`/search/users?q=${encodeURIComponent(t.email)}+in:email`);
          if (s.status === 200 && Array.isArray(s.body?.items)) {
            state = s.body.items.some((i: any) => i.id === subject.id) ? "found" : s.body.items.length === 0 ? "no_account" : "not_checked";
          } else if (!s.skipped) {
            facts.gaps.push({ endpoint: "/search/users", status: s.status, reason: s.rateLimited ? "API rate limit reached" : s.error ?? `HTTP ${s.status}`, reset_at: s.rateLimited ? gh.rate.reset_at : undefined });
          }
        }
        searchedEmails.set(t.email, state);
      }
      // A search hit is context for the owner, not an id in the commit.
      unverified.push({ sha: c.sha, name: t.name, email: t.email, account_lookup: state });
    }
  }

  // unlinked commits (the address links to no account) whose git name equals a name of the owner: cannot be credited
  const unlinked = humans.filter((c) => c.account_id === null);
  const unlinkedLooksLikeOwner = unlinked.filter((c) => keys.has(normName(c.git_name)));

  const total = facts.commits_total;
  const flags: string[] = [];
  const notes: string[] = [];
  const otherNames = new Map<string, number>();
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

  let outcome: Authorship["outcome"];
  let rule: string;
  let share: number | null = null;
  let shareOf = "";
  if (commitsFailed) {
    outcome = "unknown";
    rule = "D1-no-commit-data";
    shareOf = "commit list could not be read";
    notes.push("The commit list could not be read, so authorship is not evaluated.");
  } else if (seen.length === 0) {
    // a 409 or an empty list: the repository has no commits. Nobody is blamed and nobody is credited.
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
    const denom = sampled ? (total ?? seen.length) : humans.length;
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

  // README text is data: if it says the owner wrote the project but the commits disagree, record that and do not use it
  if (facts.readme.text && (outcome === "not_author" || outcome === "unknown" || outcome === "co_author")) {
    const escLogin = subject.login.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`[^.\\n]*\\b(built|written|created|authored|developed|made|wrote)\\b[^.\\n]*\\b${escLogin}\\b[^.\\n]*\\.?|[^.\\n]*\\b${escLogin}\\b[^.\\n]*\\b(own work|sole author|wrote all)[^.\\n]*\\.?`, "i");
    const m = re.exec(facts.readme.text);
    if (m) {
      flags.push("readme_claim_contradicts_commits");
      notes.push(`The README says: "${m[0].trim().slice(0, 160)}". This is recorded as data and flagged as contradicting the commit records (${A} of ${humans.length} human commits are by account id ${subject.id}); it is NOT used as evidence of authorship.`);
    }
  }

  // confidence from data coverage
  const reasons: string[] = [];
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
      human: moreThanPage ? (total ?? humans.length) : humans.length,
      bot: bots.length,
      subject: A,
      other_accounts: humans.filter((c) => c.account_id !== null && !mine(c)).length,
      unlinked: unlinked.length,
      trailer_verified: trailerVerified.length,
      trailer_unverified: unverified.length,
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
    notes,
  };
}
