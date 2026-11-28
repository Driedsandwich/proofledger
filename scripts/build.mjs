// Bundles the CLI, the tests and the static web page with esbuild. Type checking is done separately by tsc --noEmit.
import { build } from "esbuild";
import { readdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const webOnly = process.argv.includes("--web-only");
const common = { bundle: true, platform: "node", format: "esm", target: "node22", logLevel: "warning" };

if (!webOnly) {
  await build({
    ...common,
    entryPoints: [join(root, "src/cli.ts")],
    outfile: join(root, "dist/cli.js"),
    banner: { js: "#!/usr/bin/env node" },
  });
  // tests/ holds the fixed-case runner and the core tests; web/test/ holds the page's tests (same output folder)
  const testDirs = ["tests", "web/test"].filter((d) => existsSync(join(root, d)));
  const tests = testDirs.flatMap((d) =>
    readdirSync(join(root, d))
      .filter((f) => f.endsWith(".test.ts"))
      .map((f) => join(root, d, f)),
  );
  if (tests.length > 0) await build({ ...common, entryPoints: Object.fromEntries(tests.map((p) => [p.split("/").pop().replace(/\.ts$/, ""), p])), outdir: join(root, "dist-tests") });
  console.log("build ok: dist/cli.js" + (tests.length ? ` + ${tests.length} test bundle(s)` : ""));
}

// The page: one JS file, no node built-ins (src/core/util.ts has its own SHA-256), no dependencies at runtime.
if (existsSync(join(root, "web/main.ts"))) {
  await build({
    bundle: true,
    platform: "browser",
    format: "iife",
    target: "es2022",
    logLevel: "warning",
    entryPoints: [join(root, "web/main.ts")],
    outfile: join(root, "web/app.js"),
    minify: false,
  });
  console.log("build ok: web/app.js");
}
