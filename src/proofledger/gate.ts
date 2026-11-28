// D5 action gate: the policy table (policy.json, evaluated by the shared core) over (confidence, impact, flags).
import { evaluatePolicy, validatePolicy, type PolicyTable } from "../core/policy";
import policyJson from "./policy.json";
import type { Decision5, Gate } from "./types";

export const POLICY = policyJson as unknown as PolicyTable;

export function policyProblems(): string[] {
  return validatePolicy(POLICY);
}

export function decideGate(input: { impact: "low" | "medium" | "high"; confidence: number; flags: string[] }): Decision5 {
  const r = evaluatePolicy(POLICY, { impact: input.impact, confidence: input.confidence, flags: input.flags });
  return { gate: r.gate as Gate, policy_row: r.policy_row, description: r.description, impact: input.impact, confidence: input.confidence, flags: input.flags };
}
