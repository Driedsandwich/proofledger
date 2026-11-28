// Shared by the tests: builds a fake GitHub from fixture files and runs one input through the same code the CLI uses.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { MemoryBackend } from "../src/core/backend";
import { FixtureGitHub, type FixtureFile } from "../src/github/fixture";
import { GitHubClient } from "../src/github/client";
import { runAction, type RunInput, type RunResult } from "../src/proofledger/run";

export const root = process.env.PL_ROOT ?? fileURLToPath(new URL("../", import.meta.url));
export const fixedDir = (f: string) => join(root, "tests/fixed", f);

export function loadFixture(name: string): FixtureFile {
  return JSON.parse(readFileSync(fixedDir(`fixtures/${name}`), "utf8")) as FixtureFile;
}

/** The token is a dummy: the fake GitHub accepts any. It only switches writes on. */
export const TEST_TOKEN = "test-token-not-a-secret";

export interface World {
  fx: FixtureGitHub;
  gh: GitHubClient;
  backend: MemoryBackend;
}

export function makeWorld(fixtures: string[], withToken = true, shared?: FixtureGitHub, extra: FixtureFile[] = []): World {
  const fx = shared ?? new FixtureGitHub([...fixtures.map(loadFixture), ...extra]);
  const gh = new GitHubClient({ transport: fx.transport, token: withToken ? TEST_TOKEN : undefined });
  return { fx, gh, backend: new MemoryBackend() };
}

export async function run(world: World, input: RunInput): Promise<RunResult> {
  return runAction(input, { gh: world.gh, now: world.fx.now, backend: world.backend });
}
