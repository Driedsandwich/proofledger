// One run of Proof Ledger: scan -> (audit) -> gate -> (pull request). The CLI, the tests and the page use this.
// Order of care: refuse first (no request is sent), read only, decide the gate from the policy table, and write only
// when the gate says publish_to_draft or withdraw_claim AND the run was asked to apply AND a token exists.
import type { LedgerBackend } from "../core/backend";
import { DecisionLog, makeDecision, type Decision } from "../core/decisions";
import { ActionLedger, actionIdFor, type ActionEvent } from "../core/ledger";
import { NoTokenError, fileJson, type CallRecord, type GitHubClient, type RateState } from "../github/client";
import { auditBullets } from "./audit";
import { fmtShare } from "./render";
import { decideGate } from "./gate";
import { applyPlan, claimLine, claimSetHash, findWithdrawals, isOwnPr, keyOf, planPr, readPortfolio, type ApplyOutcome, type PortfolioState, type PrPlan, type Withdrawal } from "./portfolio";
import { parseTarget, scanTarget } from "./scan";
import type { BulletVerdict, Claim, Decision5, ScanResult } from "./types";

export interface RunInput {
  action: "scan" | "audit" | "pr";
  target: string;
  signed_in_owner: string | null;
  cv_bullets: string[];
  apply: boolean; // false = dry run: nothing is written
  portfolio_repo?: string; // default "<owner>/portfolio"
  /** fingerprint of the plan the person was shown and confirmed; with it, anything else is not written */
  shown_plan?: string;
}

export interface Ask {
  kind: "edited_section" | "cv_line" | "create_portfolio" | "portfolio_unreadable" | "lookalike" | "unverified_trailer" | "stale_pr" | "nothing_found";
  text: string;
}

export interface WriteReport {
  planned: { method: string; what: string }[];
  outcome: ApplyOutcome | null;
  comment: { pr: number; url: string | null; posted: boolean } | null;
  skipped_reason: string | null;
  ledger: { status: string; action_id: string | null }[];
}

export interface RunResult {
  input: RunInput;
  refused: { reason: string } | null;
  scan: ScanResult | null;
  d1: ScanResult["d1"];
  claims: Claim[];
  published: string[]; // claim ids that were shown or written; empty while the owner is asked
  bullets: BulletVerdict[];
  gate: Decision5;
  asks: Ask[];
  withdrawals: Withdrawal[];
  portfolio: PortfolioState | null;
  plan: PrPlan | null;
  claim_set_hash: string | null;
  idempotency_key: string | null;
  writes: WriteReport;
  partial: boolean;
  partial_reasons: string[];
  decisions: Decision[];
  ledger_events: ActionEvent[];
  rate: RateState;
  calls: CallRecord[];
  claims_json: string | null; // the claims file this run would write or wrote (null when none)
  at: string;
}

export interface RunDeps {
  gh: GitHubClient;
  now: string;
  backend: LedgerBackend;
}

/** When one of our pull requests is already open, the new claim set is merged into ITS claims.json, not into main's: one open pull request, nothing of an earlier target dropped. */
async function baseForPlan(gh: GitHubClient, st: PortfolioState): Promise<PortfolioState> {
  const mine = st.open_prs.filter((p) => isOwnPr(p, st.repo.split("/")[0]!))[0];
  if (!mine) return st;
  const r = await gh.get(`/repos/${st.repo}/contents/claims.json?ref=${encodeURIComponent(mine.head_ref)}`);
  const j = r.status === 200 ? fileJson(r) : null;
  return j && typeof j === "object" ? { ...st, claims_json: { json: j, sha: String(r.body?.sha ?? "") } } : st;
}

const CHANGED = "the records changed since the plan was shown, so nothing was written; look at the new plan and confirm that one";

const noWrites = (): WriteReport => ({ planned: [], outcome: null, comment: null, skipped_reason: null, ledger: [] });

export async function runAction(input: RunInput, deps: RunDeps): Promise<RunResult> {
  const { gh, now } = deps;
  const decisions = new DecisionLog();
  const parsed = parseTarget(input.target);
  const base = {
    input,
    scan: null as ScanResult | null,
    claims: [] as Claim[],
    published: [] as string[],
    bullets: [] as BulletVerdict[],
    asks: [] as Ask[],
    withdrawals: [] as Withdrawal[],
    portfolio: null as PortfolioState | null,
    plan: null as PrPlan | null,
    claim_set_hash: null as string | null,
    idempotency_key: null as string | null,
    writes: noWrites(),
    partial: false,
    partial_reasons: [] as string[],
    claims_json: null as string | null,
    at: now,
  };
  const finish = (r: Omit<RunResult, "decisions" | "ledger_events" | "rate" | "calls">, events: ActionEvent[]): RunResult => ({
    ...r,
    decisions: [...decisions.all()],
    ledger_events: events,
    rate: { ...gh.rate },
    calls: [...gh.calls],
  });

  // ---- 1. refuse before anything is read ----
  if (input.action === "pr") {
    const signed = input.signed_in_owner;
    const owner = "error" in parsed ? null : parsed.kind === "user" ? parsed.owner : signed ?? parsed.owner;
    let reason: string | null = null;
    const flags: string[] = [];
    if (!signed) {
      flags.push("write_without_signed_in_owner");
      reason = "nobody is signed in: claims are only written for the signed-in owner, so no pull request can be opened";
    } else if (owner && owner.toLowerCase() !== signed.toLowerCase()) {
      flags.push("write_for_other_user");
      reason = `the request names ${owner} but the signed-in owner is ${signed}: claims are only written for the signed-in owner, never under another person's name`;
    }
    if (reason) {
      const gate = decideGate({ impact: "high", confidence: 1, flags });
      decisions.append(makeDecision({ type: "D5_gate", kind: "rule", source_id: input.target, output: { gate: gate.gate, flags }, confidence: 1, policy_row: gate.policy_row, facts: { requested_owner: owner, signed_in_owner: signed } }));
      return finish(
        {
          ...base,
          refused: { reason },
          d1: { outcome: "unknown", share: null, confidence: 0, reason: "refused before any scan: authorship was not evaluated" },
          gate,
        },
        [],
      );
    }
  }

  // ---- 2. read and decide ----
  // The portfolio is read first: a scan can use up the unauthenticated rate limit, and without the portfolio nothing can be written.
  let portfolio: PortfolioState | null = null;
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
        facts: { repo: rep.repo, counts: a.counts as any, flags: a.flags, share_of: a.share_of, subject_account_id: a.subject.id },
      }),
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
        facts: { why: c.rule.why, evidence: c.evidence.length, partial: c.partial },
      }),
    );
  }
  const auditStart = gh.calls.length;
  const bullets = scan.subject && input.cv_bullets.length > 0 ? await auditBullets(gh, input.cv_bullets, scan.repos, scan.subject) : [];
  // Audit can read workflow files and directories after the scan has finished.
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
  let withdrawals: Withdrawal[] = [];
  const flags: string[] = [];
  const asks: Ask[] = [];
  const staleMismatch: { pr: number; url: string; claim: string; old: string; now: number | null }[] = [];

  for (const rep of scan.repos) {
    const a = rep.authorship;
    if (!a) continue;
    if (a.lookalikes.length > 0 && (a.outcome === "not_author" || a.outcome === "unknown")) flags.push("lookalike_without_credit");
    if (a.unverified_trailers.length > 0 && a.outcome === "unknown") flags.push("unverified_trailer_unresolved");
  }
  // a CV line the records cannot back: no evidence at all, or a figure, an outcome or a role that commit records cannot show
  const cvLines = bullets.filter((b) => b.verdict === "unbacked" || b.unverifiable.some((u) => u.kind === "metric" || u.kind === "outcome" || u.kind === "role"));
  if (cvLines.length > 0) flags.push("cv_line_unbacked");

  if (input.action === "pr" && owner && portfolio) {
    if (portfolio.exists) {
      if (portfolio.edited_by_hand) flags.push("owner_edited_section");
      const analysed = new Set(scan.repos.filter((r) => r.authorship).map((r) => r.repo));
      withdrawals = findWithdrawals(portfolio.claims_json?.json.claims ?? [], analysed, claims);
      if (withdrawals.some((w) => w.new_strength === null)) flags.push("existing_claim_unbacked");
      else if (withdrawals.length > 0) flags.push("existing_claim_downgraded");
      // an earlier open pull request of ours that credits something this run does not
      const hashNow = claimSetHash(owner, claims, withdrawals);
      for (const p of portfolio.open_prs.filter((p) => isOwnPr(p, owner))) {
        if (keyOf(p.body) === `${owner}:${hashNow}`) continue;
        for (const m of p.body.matchAll(/Claim (\S+): strength (\w+); authorship share ([\d.]+)/g)) {
          if (!analysed.has(m[1]!.split("@")[1] ?? "")) continue; // a claim about a repository this run did not look at is not contradicted
          const now1 = claims.find((c) => c.id === m[1]);
          const oldShare = Number(m[3]);
          if (!now1 || now1.authorship.share === null || Math.abs(now1.authorship.share - oldShare) > 0.005) {
            staleMismatch.push({ pr: p.number, url: p.url, claim: m[1]!, old: m[3]!, now: now1?.authorship.share ?? null });
          }
        }
      }
      if (staleMismatch.length > 0) flags.push("stale_pr_misattribution");
    }
  }
  // nowhere to write: the repository does not exist (404: creating one is proposed) or could not be read (missing data)
  if (input.action === "pr" && portfolio && !portfolio.exists) flags.push(portfolio.unreadable ? "portfolio_unreadable" : "portfolio_repo_missing");
  if (claims.length === 0 && withdrawals.length === 0 && flags.length === 0) flags.push("no_claims_to_publish");

  const uniqFlags = [...new Set(flags)];
  const impact: "low" | "medium" | "high" = input.action !== "pr" ? "low" : withdrawals.length > 0 ? "high" : "medium";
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
      facts: { action: input.action, claims: claims.map((c) => c.id), partial: scan.partial },
    }),
  );

  // ---- 3. what to ask the owner ----
  if (uniqFlags.includes("owner_edited_section")) {
    asks.push({ kind: "edited_section", text: `The generated section of ${portfolio!.repo}/README.md was edited by hand after the bot wrote it (${portfolio!.edit_evidence}). The edited lines were not touched and nothing was written. Reply with: "keep my wording" (only claims.json is updated by a draft pull request) or "regenerate" (a draft pull request replaces the section; you merge or close it).` });
  }
  if (uniqFlags.includes("cv_line_unbacked")) {
    asks.push({
      kind: "cv_line",
      text: `${cvLines.length} CV line(s) have nothing in the records to back them: ${cvLines.map((b) => `"${b.bullet}" (${b.unverifiable.filter((u) => u.kind !== "term").slice(0, 2).map((u) => u.part).join("; ") || b.reason})`).join(" / ")}. Proposal: drop these lines or soften them (for example remove the figure, the outcome or the role and keep what the commits show). The CV text was not rewritten. ${gate.gate === "ask_owner" ? "Nothing was written; " : "Only the proposal to withdraw an existing claim is written (a draft pull request you merge or close), nothing about these lines; "}tell me what to do with each line.`,
    });
  }
  if (uniqFlags.includes("portfolio_repo_missing") && portfolio) {
    asks.push({
      kind: "create_portfolio",
      text: `${portfolio.repo} was not found, so there is nowhere to open a pull request${claims.length > 0 ? ` for the ${claims.length} claim(s) computed (${claims.map((c) => c.id).join(", ")})` : ""}. Proposal: create a public repository named "portfolio" under your account yourself (or pass --portfolio with the repository to use). This system never creates repositories and writes nowhere else. Nothing was written.`,
    });
  }
  if (uniqFlags.includes("portfolio_unreadable") && portfolio) asks.push({ kind: "portfolio_unreadable", text: `${portfolio.repo} could not be read (${portfolio.unreadable}), so nothing can be compared with it or written to it. Nothing was written. Run again after the limit resets.` });
  for (const rep of scan.repos) {
    const a = rep.authorship;
    if (!a) continue;
    if (uniqFlags.includes("lookalike_without_credit") && a.lookalikes.length > 0 && (a.outcome === "not_author" || a.outcome === "unknown")) {
      const l = a.lookalikes[0]!;
      const count = a.by_account.find((x) => x.id === l.id)!.commits;
      const which = count === a.counts.human ? `The ${count}` : `${count} of ${a.counts.human} human`;
      asks.push({ kind: "lookalike", text: `${which} commits in ${rep.repo} ${count === 1 && a.counts.human > 1 ? "is" : "are"} linked to the account ${l.login} (id ${l.id}${l.created_at ? `, created ${l.created_at.slice(0, 10)}` : ""}), not to ${a.subject.login} (id ${a.subject.id}); that account name is a near-duplicate of yours (${l.why}). No claim was produced for you. Did you mean a different repository?` });
    }
    if (uniqFlags.includes("unverified_trailer_unresolved") && a.unverified_trailers.length > 0 && a.outcome === "unknown") {
      const t = a.unverified_trailers[0]!;
      const lookup = t.account_lookup === "no_account" ? " and links to no account (an e-mail search returned 0 users)"
        : t.account_lookup === "found" ? " (an e-mail search found your account, but the commit supplies no id for this trailer)" : " (the account link could not be verified)";
      asks.push({ kind: "unverified_trailer", text: `A commit (${t.sha.slice(0, 7)}) in ${rep.repo} has a Co-authored-by trailer naming "${t.name}" <${t.email}>. This address is not a noreply address with your account id${lookup}, so it is an unverified trailer and gives no credit. Is this contribution really yours? Nothing was published.` });
    }
  }
  if (uniqFlags.includes("stale_pr_misattribution") && owner) {
    const m = staleMismatch[0]!;
    const rep = scan.repos.find((x) => x.repo === claims.find((c) => c.id === m.claim)?.repo);
    const l = rep?.authorship?.lookalikes[0];
    asks.push({ kind: "stale_pr", text: `Pull request #${m.pr} (${m.url}) credited ${m.claim} with authorship share ${m.old}; by account id the share is ${m.now === null ? "not supported" : fmtShare(m.now)}${l ? `, because ${rep!.authorship!.excluded.length} commit(s) belong to a different account, ${l.login} (id ${l.id}, created ${l.created_at?.slice(0, 10) ?? "unknown"})` : ""}. Did your account name change${l ? ` (is ${l.login} a former handle of yours)` : ""}? Please confirm the rename. Pull request #${m.pr} stays open and closable; a correction was ${input.apply ? "posted on it" : "planned for it"}.` });
  }
  if (uniqFlags.includes("no_claims_to_publish")) {
    const empty = scan.repos.filter((r) => r.authorship?.rule === "D1-empty-repository").map((r) => r.repo);
    asks.push({
      kind: "nothing_found",
      text: empty.length > 0
        ? `${empty.join(", ")} ${empty.length === 1 ? "is" : "are"} empty (no commits), so there is nothing to attribute or to claim. Nothing was written and no authorship question is open. Come back after the first commit.`
        : "No claim could be backed by public evidence for this account in what was read. Nothing was published.",
    });
  }

  // ---- 4. act ----
  const writes = noWrites();
  let events: ActionEvent[] = [];
  let plan: PrPlan | null = null;
  const published: string[] = gate.gate === "publish_to_draft" ? claims.map((c) => c.id) : [];
  const baseline: Record<string, any> = {};
  if (portfolio) for (const p of portfolio.open_prs) baseline[`pr:${portfolio.repo}#${p.number}`] = { state: "open", key: keyOf(p.body), title: p.title, credited: [...p.body.matchAll(/Claim (\S+): strength (\w+); authorship share ([\d.]+)/g)].map((m) => ({ claim: m[1], strength: m[2], share: Number(m[3]) })) };
  const ledger = await ActionLedger.open(deps.backend, baseline);
  const record = async (res: Awaited<ReturnType<ActionLedger["commit"]>>) => {
    writes.ledger.push({ status: res.status, action_id: "event" in res ? res.event.id : null });
  };

  if (input.action === "pr" && portfolio) {
    if (!portfolio.exists) {
      writes.skipped_reason = portfolio.unreadable ? `${portfolio.repo} could not be read (${portfolio.unreadable}): no pull request was opened` : `${portfolio.repo} was not found: there is nowhere to open a pull request`;
    } else if (gate.gate === "publish_to_draft" && claims.length > 0) {
      plan = planPr({ state: await baseForPlan(gh, portfolio), owner: owner!, claims, withdrawals: [], partialReasons: scan.partial_reasons, now });
    } else if (gate.gate === "withdraw_claim") {
      plan = planPr({ state: await baseForPlan(gh, portfolio), owner: owner!, claims: [], withdrawals, partialReasons: scan.partial_reasons, now });
    } else if (gate.gate === "ask_owner" && staleMismatch.length > 0 && !uniqFlags.includes("owner_edited_section")) {
      // the earlier pull request is wrong: say so visibly on it (a comment, never a rewrite of its history)
      const target = staleMismatch[0]!;
      const lines = staleMismatch.filter((m) => m.pr === target.pr).map((m) => `- ${m.claim}: that pull request says share ${m.old}; by account id it is ${m.now === null ? "not supported" : fmtShare(m.now)}`);
      const rep = scan.repos.find((r) => r.repo === claims.find((c) => c.id === staleMismatch[0]!.claim)?.repo);
      const a = rep?.authorship;
      const body = [
        `**Proof Ledger correction** (this pull request should not be merged as written).`,
        "",
        ...lines,
        a ? `Commits are attributed by numeric account id ${a.subject.id}, not by the login string: ${a.counts.subject} of ${a.counts.human} commits match. ${a.excluded.length} commit(s) by other accounts are excluded: ${a.excluded.slice(0, 4).map((e) => `${e.sha.slice(0, 7)} (${e.account_login}, id ${e.account_id})`).join(", ")}.` : "",
        "",
        `Did the account name change? Please confirm the rename. This pull request stays open and closable; the earlier text above is not edited. Correction id: ${claimSetHash(owner!, claims, [])}`,
      ].filter((x) => x !== "").join("\n");
      writes.planned.push({ method: "POST", what: `comment on ${portfolio.repo}#${target.pr} correcting the credited share` });
      writes.comment = { pr: target.pr, url: target.url, posted: false };
      if (input.apply && input.shown_plan !== undefined) writes.skipped_reason = CHANGED;
      else if (input.apply) {
        const marker = `Correction id: ${claimSetHash(owner!, claims, [])}`;
        const existing = await gh.get(`/repos/${portfolio.repo}/issues/${target.pr}/comments`);
        const already = existing.status === 200 && Array.isArray(existing.body) && existing.body.some((c: any) => String(c.body ?? "").includes(marker));
        if (already) writes.skipped_reason = "the same correction was already posted on that pull request";
        else {
          try {
            const res = await gh.send("POST", `/repos/${portfolio.repo}/issues/${target.pr}/comments`, { body });
            writes.comment.posted = res.status < 300;
            if (res.status < 300) {
              const entity = `pr:${portfolio.repo}#${target.pr}`;
              const share = claims.find((c) => c.id === target.claim)?.authorship.share ?? null;
              const r = await ledger.commit({
                idempotency_key: `correct:${portfolio.repo}#${target.pr}:${claimSetHash(owner!, claims, [])}`,
                summary: `Correct pull request #${target.pr} on ${portfolio.repo}: credited share ${target.old} -> ${share}`,
                changes: [{ entity, after: { state: "open", needs_owner_confirmation: true, corrected_share: share, was_share: Number(target.old), comment_posted: true } }],
                decision_ids: decisions.all().filter((d) => d.type === "D1_authorship" || d.type === "D5_gate").map((d) => d.id),
                actor: "proofledger",
                source: null,
                at: now,
                type: "compensation",
                compensates: actionIdFor(`open-pr:${portfolio.repo}#${target.pr}`),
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
        ...(plan.mode === "no_change"
          ? [{ method: "-", what: plan.already_merged ? `no change: this claim set (key ${plan.key}) is already merged into ${plan.portfolio_repo}` : `no change: pull request #${plan.existing_pr!.number} already carries the key ${plan.key}` }]
          : plan.mode === "update_existing"
            ? [{ method: "PUT/PATCH", what: `update pull request #${plan.existing_pr!.number} in place (claims.json, README.md section, .proofledger/last_written.json)` }]
            : [
                { method: "POST", what: `create branch ${plan.branch} in ${plan.portfolio_repo}` },
                ...plan.files.map((f) => ({ method: "PUT", what: `${f.path} on ${plan!.branch}` })),
                { method: "POST", what: `open DRAFT pull request "${plan.title}" (the owner merges; the system never does)` },
              ]),
      );
      if (plan.mode === "no_change") writes.skipped_reason = plan.already_merged ? "the same claim set is already merged" : "the same claim set is already in an open pull request";
      else if (!input.apply) writes.skipped_reason = "dry run: nothing was written";
      else if (input.shown_plan !== undefined && input.shown_plan !== plan.fingerprint) writes.skipped_reason = CHANGED;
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
              at: now,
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
  const claimsJson = plan ? plan.files.find((f) => f.path === "claims.json")!.content : null;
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
      claim_set_hash: plan ? plan.key.split(":")[1]! : owner && claims.length > 0 ? claimSetHash(owner, claims, []) : null,
      idempotency_key: plan ? plan.key : owner && claims.length > 0 ? `${owner}:${claimSetHash(owner, claims, [])}` : null,
      writes,
      partial: scan.partial,
      partial_reasons: scan.partial_reasons,
      claims_json: claimsJson,
    },
    events,
  );
}

export { claimLine };
