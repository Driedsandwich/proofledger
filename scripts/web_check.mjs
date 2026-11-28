// Browser check of the page: bundles the harness (the real page code over the fixed fictional GitHub answers), serves it
// on 127.0.0.1, drives headless Chrome through the DevTools protocol (no dependency: Node's own fetch and WebSocket),
// asserts the DOM facts and takes screenshots at 1440 and 390 pixels wide.
//   node scripts/web_check.mjs --out <dir for the bundle and the Chrome profile> --screens <dir for the PNG files>
//   node scripts/web_check.mjs --out <dir> --live owner/repo --screens <dir>   (the real page on real public GitHub: ONE repository, about 10 reads)
// Needs Google Chrome (CHROME_BIN or the default macOS path). Not part of `npm test`.
import { build } from "esbuild";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, extname, join, normalize } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (k) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : undefined; };
const out = arg("--out");
const screens = arg("--screens");
const live = arg("--live");
if (!out) throw new Error("--out <dir> is required");
mkdirSync(out, { recursive: true });
if (screens) mkdirSync(screens, { recursive: true });
const chromeBin = process.env.CHROME_BIN ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
if (!existsSync(chromeBin)) throw new Error(`Chrome not found at ${chromeBin} (set CHROME_BIN)`);

// ---- bundle the harness next to copies of the page shell ----
await build({ bundle: true, platform: "browser", format: "iife", target: "es2022", logLevel: "warning", entryPoints: [join(root, "web/test/harness_entry.ts")], outfile: join(out, "site/harness.js"), loader: { ".json": "json" } });
for (const f of ["palette.css", "app.css"]) copyFileSync(join(root, "web", f), join(out, "site", f));
writeFileSync(join(out, "site/index.html"), readFileSync(join(root, "web/index.html"), "utf8").replace('<script src="app.js"></script>', '<script src="harness.js"></script>'));

// ---- a small static server: the harness site, and (for --live) the real web/ folder ----
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" };
function serve(dir) {
  const s = createServer((req, res) => {
    const p = normalize(decodeURIComponent((req.url ?? "/").split("?")[0])).replace(/^(\.\.[/\\])+/, "");
    const file = join(dir, p === "/" ? "index.html" : p);
    if (!file.startsWith(dir) || !existsSync(file)) { res.writeHead(404); res.end("not found"); return; }
    res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" });
    res.end(readFileSync(file));
  });
  return new Promise((r) => s.listen(0, "127.0.0.1", () => r({ s, port: s.address().port })));
}
const site = await serve(live ? join(root, "web") : join(out, "site"));

// ---- Chrome ----
const chrome = spawn(chromeBin, ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--hide-scrollbars", `--user-data-dir=${join(out, "chrome-profile")}`, "--remote-debugging-port=0", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
const wsUrl = await new Promise((resolve, reject) => {
  let buf = "";
  const t = setTimeout(() => reject(new Error("Chrome did not announce a DevTools address")), 20000);
  chrome.stderr.on("data", (d) => { buf += d; const m = /DevTools listening on (ws:\/\/\S+)/.exec(buf); if (m) { clearTimeout(t); resolve(m[1]); } });
});
const port = new URL(wsUrl).port;

async function newTab() {
  const r = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" });
  const tab = await r.json();
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const waiting = new Map();
  ws.onmessage = (m) => { const j = JSON.parse(m.data); if (j.id && waiting.has(j.id)) { waiting.get(j.id)(j); waiting.delete(j.id); } };
  const send = (method, params = {}) => new Promise((res) => { const i = ++id; waiting.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const evaluate = async (expression) => { const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400)); return r.result?.result?.value; };
  return { id: tab.id, send, evaluate, close: async () => { ws.close(); await fetch(`http://127.0.0.1:${port}/json/close/${tab.id}`); } };
}

async function openScene(w, query) {
  const tab = await newTab();
  await tab.send("Emulation.setDeviceMetricsOverride", { width: w, height: 900, deviceScaleFactor: 1, mobile: w < 600 });
  await tab.send("Page.enable");
  await tab.send("Page.navigate", { url: `http://127.0.0.1:${site.port}/index.html?${query}` });
  for (let i = 0; i < 300; i++) { if (await tab.evaluate("window.__done === true").catch(() => false)) break; await new Promise((r) => setTimeout(r, 50)); }
  const report = JSON.parse((await tab.evaluate("JSON.stringify(window.__report ?? null)")) ?? "null");
  return { tab, report };
}

async function shot(tab, file) {
  const h = await tab.evaluate("document.documentElement.scrollHeight");
  const w = await tab.evaluate("window.innerWidth");
  const r = await tab.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width: w, height: h, scale: 1 } });
  writeFileSync(file, Buffer.from(r.result.data, "base64"));
}

const failures = [];
const check = (ok, what, detail) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}${detail !== undefined ? ` ${JSON.stringify(detail)}` : ""}`); if (!ok) failures.push(what); };

try {
  if (live) {
    // the real page, real network, one repository
    const tab = await newTab();
    await tab.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await tab.send("Page.navigate", { url: `http://127.0.0.1:${site.port}/index.html` });
    await new Promise((r) => setTimeout(r, 800));
    await tab.evaluate(`(async()=>{document.getElementById('target').value=${JSON.stringify(live)};document.getElementById('scan').click();})()`);
    for (let i = 0; i < 400; i++) { await new Promise((r) => setTimeout(r, 100)); if (await tab.evaluate("!document.getElementById('result').hidden || document.getElementById('notice').textContent.length>0")) break; }
    const state = await tab.evaluate("JSON.stringify({counts:['proven','supported','weak'].map(s=>document.getElementById('count-'+s).textContent),coverage:document.getElementById('coverage').textContent,banner:document.getElementById('banner').textContent,cards:document.querySelectorAll('#claims-col .card').length,notice:document.getElementById('notice').textContent,work:document.getElementById('work-body').textContent.slice(0,300),sw:document.documentElement.scrollWidth,iw:innerWidth})");
    console.log("live", state);
    if (screens) await shot(tab, join(screens, "live_1440.png"));
    await tab.close();
  } else {
    const scenes = [
      ["start", "scene=start", { run: false }],
      ["mix", "scene=mix&run=1", {}],
      ["mix_cv", "scene=mix&run=1&audit=1", {}],
      ["mix_cvtab", "scene=mix&run=1&audit=1&tab=cv", {}],
      ["partial", "scene=partial&run=1", {}],
      ["single", "scene=single&run=1&audit=1", {}],
      ["owner_ok", "scene=owner&run=1&owner=ok&preview=1", {}],
      ["owner_other", "scene=owner&run=1&owner=other", {}],
      ["owner_none", "scene=owner&run=1&owner=none", {}],
      ["hostile", "scene=hostile&run=1&audit=1", {}],
      ["fail_notfound", "scene=mix&fail=notfound", {}],
      ["fail_limited", "scene=mix&fail=limited", {}],
      ["fail_limited_after", "scene=mix&fail=limited&prior=1&run=1", {}],
      ["fail_netfail", "scene=mix&fail=netfail", {}],
      ["fail_throw_after", "scene=mix&fail=throw&prior=1&run=1", {}],
    ];
    const reports = {};
    for (const w of [1440, 390]) {
      for (const [name, query] of scenes) {
        const { tab, report } = await openScene(w, query);
        reports[`${name}@${w}`] = report;
        if (!report || report.error) { check(false, `${name}@${w} ran`, report); await tab.close(); continue; }
        const L = report.layout;
        check(L.scrollWidth <= L.innerWidth, `${name}@${w} does not overflow sideways`, L);
        check(report.dom.img === 0 && report.dom.iframe === 0 && report.dom.svg === 0 && report.dom.script_in_page === 0 && report.dom.with_on_attr === 0 && report.dom.pwned === null, `${name}@${w} no element made from data`, report.dom);
        check(report.dom.non_https_links === 0, `${name}@${w} every link is https`);
        if (screens) await shot(tab, join(screens, `${name}_${w}.png`));
        await tab.close();
      }
    }
    // facts per scene (at 1440; the 390 run must say the same)
    for (const w of [1440, 390]) {
      const r = (n) => reports[`${n}@${w}`];
      check(r("start").shown.result_hidden === true && r("start").shown.intro_hidden === false, `start@${w}: first screen shows the instruction, no result`);
      const intro = r("start");
      check(r("mix").shown.counts.join() === "1,1,3", `mix@${w}: counts proven,supported,weak`, r("mix").shown.counts);
      check(/of 6 repositories analysed/.test(r("mix").shown.coverage) && /1 not read/.test(r("mix").shown.coverage), `mix@${w}: "of 6 repositories analysed", 1 not read`, r("mix").shown.coverage);
      check(/^PARTIAL: 6 of 7 repositories analysed \(read limit without a key\)/.test(r("mix").shown.banner) && !/The rate limit resets at/.test(r("mix").shown.banner) && /Type an unread repository as owner\/repo/.test(r("mix").shown.banner), `mix@${w}: PARTIAL banner names the read limit, not a rate limit`, r("mix").shown.banner.slice(0, 120));
      check(r("mix").shown.cards === 5 && r("mix").shown.excluded >= 1, `mix@${w}: 5 claim cards and the excluded row`, [r("mix").shown.cards, r("mix").shown.excluded]);
      check(r("mix_cv").shown.cv_rows === 3 && r("mix_cvtab").shown.cv_rows_full === 3, `mix@${w}: three CV rows in the side list and in the CV tab`);
      check(/^PARTIAL: 2 of 5 repositories analysed \(rate limit\)/.test(r("partial").shown.banner) && /resets at 10:00 UTC on 2026-11-20 \(in about 60 minutes\)/.test(r("partial").shown.banner), `partial@${w}: rate limit banner with the reset time`, r("partial").shown.banner);
      check(r("single").shown.counts.join() === "1,0,0" && /^of 1 repository analysed$/.test(r("single").shown.coverage), `single@${w}: counts and "of 1 repository analysed"`);
      check(r("owner_ok").shown.pr_button_disabled === false && r("owner_ok").preview.writes_so_far === 0 && r("owner_ok").owner_after_check.token_field_cleared, `owner_ok@${w}: unlocked for the token's own account; the preview wrote nothing; the token field was cleared`, r("owner_ok").preview);
      check(r("owner_other").shown.pr_button_disabled === true && /belongs to kiran-writes, but this page shows asha-dev/.test(r("owner_other").shown.pr_reason), `owner_other@${w}: locked for a token of another account, with the reason`, r("owner_other").shown.pr_reason);
      check(r("owner_none").shown.pr_button_disabled === true && /only the owner of asha-dev can open it/.test(r("owner_none").shown.pr_reason), `owner_none@${w}: locked without a token, with the reason`);
      check(r("hostile").dom.literal_payload_visible === true, `hostile@${w}: the pasted HTML is visible as text`);
      void intro;
      const f = (n) => r(n).shown;
      check(f("fail_notfound").counts.join() === "–,–,–" && /no such GitHub account/.test(f("fail_notfound").notice) && !/COMPLETE/.test(f("fail_notfound").banner) && f("fail_notfound").cards === 0, `fail_notfound@${w}: says no such account, counts are dashes, no COMPLETE, no cards`, [f("fail_notfound").counts, f("fail_notfound").notice]);
      check(f("fail_limited").counts.join() === "–,–,–" && /^PARTIAL: nothing could be read \(rate limit\)/.test(f("fail_limited").banner) && /resets at \d\d:\d\d UTC on 2026-11-20/.test(f("fail_limited").banner) && /of 0 repositories analysed/.test(f("fail_limited").coverage), `fail_limited@${w}: PARTIAL, nothing read, when it resets, dashes`, f("fail_limited").banner.slice(0, 200));
      check(r("fail_limited_after").before_fail.cards === 5 && f("fail_limited_after").cards === 0 && f("fail_limited_after").counts.join() === "–,–,–" && !/COMPLETE/.test(f("fail_limited_after").banner), `fail_limited_after@${w}: the earlier result is gone, not left under the new input`, [r("fail_limited_after").before_fail, f("fail_limited_after").cards]);
      check(f("fail_netfail").counts.join() === "–,–,–" && /Failed to fetch/.test(f("fail_netfail").notice) && !/COMPLETE/.test(f("fail_netfail").banner), `fail_netfail@${w}: a failed network call is an error, not a result`, f("fail_netfail").notice);
      check(f("fail_throw_after").result_hidden === true && /Something went wrong and nothing was concluded: transport blew up/.test(f("fail_throw_after").notice), `fail_throw_after@${w}: an exception hides the earlier result and says nothing was concluded`, f("fail_throw_after").notice);
    }
    // the apply step against the fake (once, desktop): a draft pull request is opened, only after a second explicit press
    const { tab, report } = await openScene(1440, "scene=owner&run=1&owner=ok&preview=1&apply=1");
    check(report?.apply_button_present === true, "apply: the second explicit button was offered after the preview", report?.preview?.text?.slice(0, 160));
    check(Array.isArray(report?.applied?.writes) && report.applied.writes.some((x) => /^POST .*\/pulls$/.test(x)) && /Nothing changes until you merge it/.test(report.applied.text), "apply: a pull request was opened on the fake, only after the second press", report?.applied?.writes);
    check(report?.pulls_after_first === 1 && report?.second_press?.pulls === 1 && report?.second_press?.yes_button === false && /already|no change/i.test(report?.second_press?.text ?? ""), "apply: pressing again does not open a second pull request (GitHub's state is read fresh, not from the tab's memory)", report?.second_press);
    await tab.close();
    writeFileSync(join(out, "reports.json"), JSON.stringify(reports, null, 1));
  }
} finally {
  chrome.kill();
  site.s.close();
}
console.log(failures.length === 0 ? "web check: all passed" : `web check: ${failures.length} failed: ${failures.join("; ")}`);
process.exitCode = failures.length === 0 ? 0 : 1;
