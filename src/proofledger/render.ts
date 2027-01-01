// Plain-text report of a run (CLI output; the page shows the same facts as HTML). Pure functions, no I/O.
// Wording rules: a partial result says PARTIAL RESULT at the top and never calls itself complete; claims never use
// skill words (expert, advanced, proficient): they state counts and links.
import type { RunResult } from "./run";
import type { Claim, Evidence } from "./types";

/** A share for people: two decimals, or scientific notation when it is tiny (a fork: 1 of 48,712). */
export const fmtShare = (x: number | null): string => (x === null ? "n/a" : x < 0.001 && x > 0 ? x.toExponential(2) : x.toFixed(2));
const share = fmtShare;

function evLine(e: Evidence): string {
  return `${e.label} <${e.url}>`;
}

export function renderClaim(c: Claim, held: boolean, indent = ""): string[] {
  const L: string[] = [];
  L.push(`${indent}- ${c.id} [${c.strength}]${c.partial ? " [partial]" : ""}${held ? " (HELD: not published until the owner answers)" : ""}`);
  L.push(`${indent}    ${c.text}`);
  L.push(`${indent}    rule ${c.rule.id}: ${c.rule.why}`);
  L.push(`${indent}    authorship: ${c.authorship.outcome}, share ${share(c.authorship.share)} of ${c.authorship.share_of}; confidence ${c.confidence}`);
  const byType = new Map<string, Evidence[]>();
  for (const e of c.evidence) byType.set(e.type, [...(byType.get(e.type) ?? []), e]);
  for (const [t, es] of byType) L.push(`${indent}    evidence (${t}, ${es.length}): ${es.map(evLine).join("; ")}`);
  for (const a of c.absent) L.push(`${indent}    not found: ${a}`);
  for (const x of c.context) L.push(`${indent}    context: ${x}`);
  for (const r of c.partial_reasons) L.push(`${indent}    partial: ${r}`);
  return L;
}

export function renderReport(r: RunResult): string {
  const L: string[] = [];
  L.push(`Proof Ledger: ${r.input.action} ${r.input.target}`);
  if (r.refused) {
    L.push("", `REFUSED (gate ${r.gate.gate}, policy row ${r.gate.policy_row}): ${r.refused.reason}.`, "No scan was run and nothing was written.");
    return L.join("\n") + "\n";
  }
  const s = r.scan!;
  L.push(`Subject: ${s.subject ? `${s.subject.login} (account id ${s.subject.id}, ${s.subject_source === "signed_in" ? "the signed-in owner" : "the owner of the target"})` : "unknown"}`);
  if (s.error) L.push(`Error: ${s.error}`);
  if (r.partial) {
    L.push("", `PARTIAL RESULT. ${r.partial_reasons.join(" | ")}`);
    L.push("Anything not analysed is shown as unknown, never as empty. Re-run after the limit resets, or with a GITHUB_TOKEN.");
  } else if (!s.error) L.push("Coverage: every repository in scope was read.");
  L.push("", `D1 authorship: ${r.d1.outcome}${r.d1.share !== null ? ` (share ${share(r.d1.share)})` : ""}, confidence ${r.d1.confidence}. ${r.d1.reason}`);
  for (const rep of s.repos) {
    if (!rep.authorship) continue;
    const a = rep.authorship;
    if (a.rule === "D1-no-commit-data") {
      L.push(`  ${rep.repo}: unknown by ${a.rule}; ${a.share_of}`);
      continue;
    }
    L.push(`  ${rep.repo}: ${a.outcome} by ${a.rule}; ${a.counts.subject} of ${a.counts.human} human commits by account id ${a.subject.id}${a.counts.bot ? `; ${a.counts.bot} of ${a.counts.seen} commits are bot commits (${a.bot_accounts.map((b) => `${b.login} ${b.commits}`).join(", ")}) and are not credited` : ""}${a.counts.seen !== a.counts.human + a.counts.bot ? "" : ""}`);
    if (a.counts.bot > 0) L.push(`    overall: ${a.counts.subject} of ${a.counts.seen} commits (${a.counts.bot} bot commits shown separately)`);
    if (a.fork.is_fork) L.push(`    FORK of ${a.fork.parent}: inherited upstream history is not counted; ${a.share_of}`);
    for (const n of a.notes) L.push(`    note: ${n}`);
    for (const e of a.excluded.slice(0, 6)) L.push(`    excluded: ${e.sha.slice(0, 7)} by ${e.account_login} (id ${e.account_id}): ${e.reason}`);
    for (const l of a.lookalikes) L.push(`    near-duplicate account: ${l.login} (id ${l.id}${l.created_at ? `, created ${l.created_at.slice(0, 10)}` : ""}): ${l.why}`);
    for (const t of a.unverified_trailers) L.push(`    unverified trailer in ${t.sha.slice(0, 7)}: ${t.name} <${t.email}> ${t.account_lookup === "no_account" ? "links to no account" : "has no embedded account id"} (${t.account_lookup}); no credit`);
    L.push(`    confidence ${a.confidence}: ${a.confidence_reasons.join("; ")}`);
  }
  if (s.not_analysed.length > 0) {
    L.push("", "Not analysed (unknown, not empty):");
    for (const n of s.not_analysed) L.push(`  - ${n.repo}: ${n.reason}${n.reset_at ? `; limit resets ${n.reset_at}` : ""}`);
  }
  L.push("", `Gate D5: ${r.gate.gate} (policy row ${r.gate.policy_row}; impact ${r.gate.impact}; confidence ${r.gate.confidence}; flags ${r.gate.flags.join(", ") || "none"})`);
  L.push(`  ${r.gate.description}`);
  const heldClaims = r.gate.gate === "publish_to_draft" ? [] : r.claims;
  if (r.claims.length > 0) {
    L.push("", `Claims (${r.claims.length}):`);
    for (const c of r.claims) L.push(...renderClaim(c, heldClaims.includes(c), ""));
  } else L.push("", "Claims: none. Nothing in what was read backs a claim for this account.");
  if (s.language_context) L.push("", `Language bytes across ${s.language_context.repos_counted} authored repositories (context only, not proof): ${Object.entries(s.language_context.by_language).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v.toLocaleString("en-US")}`).join(", ")}`);
  if (r.bullets.length > 0) {
    L.push("", "Audit of the pasted text (verdicts only; the text is not rewritten):");
    for (const b of r.bullets) {
      L.push(`- "${b.bullet}" -> ${b.verdict}${b.repo ? ` (against ${b.repo})` : ""}`);
      L.push(`    ${b.reason}`);
      for (const m of b.matched) L.push(`    backed: ${m.part} [${m.kind}] ${m.evidence.map(evLine).join("; ")}${m.note ? ` (${m.note})` : ""}`);
      for (const u of b.unverifiable) L.push(`    cannot verify: "${u.part}": ${u.reason}`);
    }
  }
  if (r.withdrawals.length > 0) {
    L.push("", "Proposed changes to existing claims (proposals in a pull request, never silent):");
    for (const w of r.withdrawals) L.push(`- ${w.claim_id}: ${w.new_strength ? `downgrade ${w.previous_strength} -> ${w.new_strength}` : `withdraw (was ${w.previous_strength})`}: ${w.reason}`);
  }
  if (r.asks.length > 0) {
    L.push("", "Questions for the owner:");
    for (const a of r.asks) L.push(`- ${a.text}`);
  }
  if (r.input.action === "pr") {
    L.push("", "Pull request:");
    if (r.claim_set_hash) L.push(`  claim set hash ${r.claim_set_hash}; idempotency key ${r.idempotency_key}`);
    for (const w of r.writes.planned) L.push(`  ${w.method} ${w.what}`);
    if (r.writes.outcome) L.push(`  result: ${r.writes.outcome.ok ? "ok" : "FAILED"} ${r.writes.outcome.pr_url ?? ""} ${r.writes.outcome.error ?? ""}`.trimEnd());
    if (r.writes.comment) L.push(`  comment on #${r.writes.comment.pr}: ${r.writes.comment.posted ? "posted" : "not posted"}`);
    if (r.writes.skipped_reason) L.push(`  note: ${r.writes.skipped_reason}`);
    if (r.writes.planned.length === 0 && !r.writes.skipped_reason) L.push("  no pull request: nothing is written for this gate");
    L.push("  The system never merges. The owner merges or closes the pull request.");
  } else {
    L.push("", "No pull request was opened (page display only: nothing is written to GitHub).");
  }
  L.push("", `API: ${r.calls.length} request(s), ${r.calls.filter((c) => c.method !== "GET").length} write(s)${r.rate.remaining !== null ? `; ${r.rate.remaining} of ${r.rate.limit} left${r.rate.reset_at ? `, resets ${r.rate.reset_at}` : ""}` : ""}`);
  return L.join("\n") + "\n";
}

/** `proofledger explain <claim-id>`: the rule, the numbers and every evidence link behind one claim. */
export function explainClaim(r: RunResult, claimId: string): string | null {
  const c = r.claims.find((x) => x.id === claimId);
  if (!c) return null;
  const L: string[] = [`Claim ${c.id}`, ""];
  L.push(...renderClaim(c, r.gate.gate !== "publish_to_draft", ""));
  const ds = r.decisions.filter((d) =>
    (d.type === "D3_strength" && d.output && typeof d.output === "object" && "claim" in d.output && d.output.claim === c.id) ||
    (d.type === "D1_authorship" && d.inputs.facts.repo === c.repo) || d.type === "D5_gate",
  );
  L.push("", "Decisions behind it:");
  for (const d of ds) L.push(`  ${d.id} ${d.type} (${d.kind}) -> ${JSON.stringify(d.output)} confidence ${d.confidence}${d.policy_row ? ` policy ${d.policy_row}` : ""}`);
  return L.join("\n") + "\n";
}
