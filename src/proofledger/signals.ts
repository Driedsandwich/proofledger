import type { RepoFacts } from "./types";

/** Missing files (404) and failed reads have different meanings on both the claim and the CV. */
export function unreadSignals(f: RepoFacts) {
  const failed = (endpoint: string) => f.gaps.some((g) => g.endpoint === endpoint);
  return {
    tests: failed("/contents/") || f.tests.dirs_checked.some((d) => failed(`/contents/${d.path}`)),
    workflows: failed("/contents/.github/workflows"),
    runs: failed("/actions/runs"),
    releases: failed("/releases"),
  };
}
