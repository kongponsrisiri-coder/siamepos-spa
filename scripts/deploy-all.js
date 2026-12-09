#!/usr/bin/env node
/**
 * SPA-DEPLOY-ALL-001 — ship one commit to every spa, in stages, with proof.
 *
 * Why this exists. On 2026-09-20 three separate deploy mistakes hit clients in
 * one afternoon, and every one of them was a human holding the pieces:
 *
 *   1. `railway up` uploads the CURRENT DIRECTORY. Run from client/ by mistake
 *      and Railway sees a website, not an API — Highbury's till went down and
 *      the login screen showed "No till staff set up yet".
 *   2. `netlify deploy` without --no-build re-runs the site's own build, which
 *      bakes in the DEMO api url and silently points a shop at the wrong cloud.
 *   3. A client simply gets forgotten, and runs old code for weeks.
 *
 * So this script never trusts the laptop. It exports a CLEAN copy of one commit
 * to a temp dir and deploys from there; it reads every tenant from
 * scripts/tenants.json so nobody can be forgotten; and after each step it goes
 * and LOOKS at the live site to prove the deploy worked, refusing to continue
 * to the next shop if it did not.
 *
 * Usage
 *   node scripts/deploy-all.js                 # deploy HEAD to every tenant, staged
 *   node scripts/deploy-all.js --dry-run       # print the plan, change nothing
 *   node scripts/deploy-all.js --only highbury # one tenant
 *   node scripts/deploy-all.js --stage 0       # just the demo
 *   node scripts/deploy-all.js --commit abc123 # ship a specific commit
 *   node scripts/deploy-all.js --api-only      # clouds only, skip the tills
 *   node scripts/deploy-all.js --till-only     # tills only, skip the clouds
 *
 * Before anything ships, scripts/regression.js runs on the exported commit
 * (SPA-REGRESSION-001); if any check fails, nothing is deployed.
 *
 * J-0280 (Korakot, 30 Nov 2026 — "fixing what we fixed before") adds four
 * refusals, each closing a way a fixed bug came back:
 *   1. The commit must be the PUSHED origin/main. A laptop-only commit can't be
 *      reviewed, and the next deploy from another checkout silently takes it
 *      away again. A checkout BEHIND main would take newer fixes away from the
 *      shops. (--commit <older sha> is allowed as a rollback, with a warning.)
 *   2. Every fix commit since 9 Dec 2026 that touches the till or the cloud
 *      must be in FIXED-LOG.md (which npm test ties to a real check).
 *   3. The demo goes first; the shops (stage 1+) only get a commit that someone
 *      other than its author reviewed (scripts/review.js ship).
 *   4. Each cloud and till is STAMPED with the commit (build-stamp.json →
 *      /api/health `commit`, till /build.json), and a deploy is only "done"
 *      when the live stamp equals the commit shipped.
 *
 * Stages run in order and the whole run STOPS at the first failure, so a broken
 * build reaches the demo and goes no further.
 *
 * IMPORTANT — auto-deploy defeats staging. A cloud that is git-linked to main
 * redeploys itself the moment you push, before this script has checked anything.
 * For staged rollout to mean anything, client services must NOT be git-linked;
 * push your commit, then run this. The script warns if it finds one.
 */

const { execFileSync, execSync } = require('child_process');
const https = require('https');
const fs    = require('fs');
const os    = require('os');
const path  = require('path');

const ROOT     = path.resolve(__dirname, '..');
const REGISTRY = path.join(__dirname, 'tenants.json');
const { reviewStatus } = require('./review.js');
// J-0280 — fixes made from this day on must be in FIXED-LOG.md.
const FIX_RULE_START = '2026-12-09T00:00:00Z';

// ── arguments ───────────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(`--${n}`);
const opt  = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : null; };

const DRY       = flag('dry-run');
const ONLY      = opt('only');
const STAGE     = opt('stage');
const COMMIT    = opt('commit') || 'HEAD';
const API_ONLY  = flag('api-only');
const TILL_ONLY = flag('till-only');
let FULL = '';     // the full commit id being shipped (set in main)
let STAMP = {};    // J-0280 — what every cloud and till is stamped with

// ── output ──────────────────────────────────────────────────────────────────
const C = { dim: '\x1b[2m', red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m', bold: '\x1b[1m', off: '\x1b[0m' };
const say  = (m) => console.log(m);
const step = (m) => console.log(`   ${C.dim}·${C.off} ${m}`);
const ok   = (m) => console.log(`   ${C.green}✓${C.off} ${m}`);
const warn = (m) => console.log(`   ${C.yellow}!${C.off} ${m}`);
const die  = (m) => { console.error(`\n${C.red}✗ ${m}${C.off}\n`); process.exit(1); };
// A dry run shows every refusal it WOULD make, then carries on printing the plan.
const refuse = (m) => (DRY ? warn(`${C.red}WOULD REFUSE:${C.off} ${m}`) : die(m));

// ── helpers ─────────────────────────────────────────────────────────────────
function run(cmd, args, cwd) {
  return execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function getJson(url, timeoutMs = 20000) {
  return new Promise((resolve) => {
    const req = https.get(url, (r) => {
      let b = '';
      r.on('data', (c) => (b += c));
      r.on('end', () => {
        try { resolve({ status: r.statusCode, body: JSON.parse(b) }); }
        catch { resolve({ status: r.statusCode, body: null, text: b.slice(0, 200) }); }
      });
    });
    req.setTimeout(timeoutMs, () => { req.destroy(); resolve({ status: 0, body: null, text: 'timeout' }); });
    req.on('error', (e) => resolve({ status: 0, body: null, text: e.code }));
  });
}

function getText(url, timeoutMs = 20000) {
  return new Promise((resolve) => {
    const req = https.get(url, (r) => {
      let b = '';
      r.on('data', (c) => (b += c));
      r.on('end', () => resolve({ status: r.statusCode, text: b }));
    });
    req.setTimeout(timeoutMs, () => { req.destroy(); resolve({ status: 0, text: '' }); });
    req.on('error', () => resolve({ status: 0, text: '' }));
  });
}

// SPA-APP-BEHIND-001 — the Android app has its own frozen copy of the screens,
// so this deploy did NOT reach it. Say so loudly every time, so a phone never
// again runs weeks-old code (Highbury, 27 Nov 2026: Play stuck on 1.5.0).
function checkAppBehind(sha) {
  try {
    const gradle = path.join(ROOT, 'client/android/app/build.gradle');
    const built  = (fs.readFileSync(gradle, 'utf8').match(/versionName "([^"]+)"/) || [])[1];
    const rel    = JSON.parse(fs.readFileSync(path.join(__dirname, 'app-releases.json'), 'utf8'));
    const server = (fs.readFileSync(path.join(ROOT, 'src/server.js'), 'utf8').match(/ANDROID_APK_VERSION = '([^']+)'/) || [])[1];
    // The last commit that bumped the app version = when the app was last built.
    const bump = run('git', ['log', '-1', '--format=%h', '-S', `versionName "${built}"`, '--', 'client/android/app/build.gradle'], ROOT).trim();
    const since = bump
      ? run('git', ['log', '--oneline', `${bump}..${sha}`, '--', 'client/src', 'client/public'], ROOT).trim().split('\n').filter(Boolean)
      : [];
    const lines = [];
    if (since.length) lines.push(`the phone app (v${built}) is missing ${since.length} screen change(s) that just went to the web tills:`,
      ...since.slice(0, 5).map((l) => `    ${l}`), ...(since.length > 5 ? [`    … and ${since.length - 5} more`] : []),
      '  → build a new app version (ANDROID.md) — a release, so it needs Korakot\'s yes.');
    if (rel.apk !== built) lines.push(`build.gradle says v${built} but the published APK is v${rel.apk} — publish it (--prerelease) or fix app-releases.json.`);
    if (server && server !== rel.apk) lines.push(`src/server.js ANDROID_APK_VERSION is ${server}, published APK is ${rel.apk} — the /app link points at the wrong file.`);
    if (rel.play !== rel.apk) lines.push(`Google Play is on v${rel.play}, the APK on v${rel.apk} — phones that installed from Play are behind.`,
      `  → Korakot uploads SiamEPOS-Spa-v${rel.apk}-play.aab in Play Console, then set "play" in scripts/app-releases.json.`);
    if (!lines.length) { ok(`phone app up to date (APK + Google Play v${rel.apk})`); return; }
    say(`${C.yellow}${C.bold}⚠ PHONE APP IS BEHIND — this deploy did not reach it${C.off}`);
    lines.forEach((l) => warn(l));
    say(`   ${C.dim}put it on the team board (../restaurant-epos/TEAM-STATUS.md).${C.off}\n`);
  } catch (e) {
    warn(`could not check the phone app version: ${e.message}`);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── the two checks that would have caught every real incident ───────────────

// Proves the cloud restarted on new code AND is still a working API.
// `booted_at` changes only on a real restart; `ok:true` means Express answered
// rather than Caddy serving a static copy of the till (incident 1).
async function waitForApi(t, previousBoot) {
  const deadline = Date.now() + 6 * 60 * 1000;
  let lastSeen = '';
  while (Date.now() < deadline) {
    const { status, body, text } = await getJson(`${t.api}/api/health`);
    if (body && body.ok) {
      // Only a PRESENT and CHANGED booted_at proves the new code is serving.
      // Railway keeps the old container answering until the new one is healthy,
      // so "healthy" on its own means nothing — accepting it once let a deploy
      // report success ~30s before the swap actually happened (Highbury, 20 Sep).
      // A missing field means the old container is still up, or the commit being
      // deployed predates booted_at; either way we have proved nothing.
      if (body.booted_at && body.booted_at !== previousBoot) {
        return body;
      }
      lastSeen = body.booted_at
        ? 'same process as before — not restarted yet'
        : 'old container still serving (no booted_at in its /api/health)';
    } else if (status === 200 && !body) {
      // JSON expected, HTML received: the service is serving the front-end.
      lastSeen = 'answering with HTML, not JSON — wrong folder was deployed';
    } else {
      lastSeen = `health ${status}${text ? ' ' + text : ''}`;
    }
    await sleep(8000);
  }
  die(`${t.name}: could not prove the cloud restarted within 6 minutes (${lastSeen}).\n` +
      `      The deploy may still be building — check Railway before re-running.\n` +
      `      If the commit you are deploying predates booted_at in /api/health,\n` +
      `      this check cannot work; deploy a newer commit.`);
}

// The login screen makes exactly these two calls before anyone can sign in.
// If either is wrong the shop sees "No till staff set up yet" and a blank brand.
async function smokeApi(t) {
  const staff = await getJson(`${t.api}/api/auth/staff`);
  if (!staff.body || !Array.isArray(staff.body.staff) || staff.body.staff.length === 0) {
    die(`${t.name}: /api/auth/staff returned no staff — the till cannot be signed into.`);
  }
  const brand = await getJson(`${t.api}/api/widget/branding`);
  const name  = brand.body && (brand.body.spa_name || brand.body.name);
  ok(`API healthy — ${staff.body.staff.length} staff, branding "${name || 'unset'}"`);
}

// Proves the deployed bundle talks to THIS tenant's cloud, not the demo.
// This is the check that would have caught incident 2 in seconds.
async function verifyTill(t) {
  const page = await getText(`${t.till}/`);
  const m = page.text.match(/assets\/index-[A-Za-z0-9_-]+\.js/);
  if (!m) die(`${t.name}: could not find the app bundle at ${t.till}`);
  const bundle = await getText(`${t.till}/${m[0]}`);
  const host = new URL(t.api).host;
  if (!bundle.text.includes(host)) {
    die(`${t.name}: the live till does NOT point at ${host}. It was built against the wrong cloud — do not leave this deployed.`);
  }
  ok(`Till live and pointed at ${host}`);
  // J-0280 — and it is THIS commit's build.
  const st = await getJson(`${t.till}/build.json?t=${Date.now()}`);
  if (!st.body || st.body.commit !== FULL) {
    die(`${t.name}: the live till's build.json says ${st.body && st.body.commit ? st.body.commit.slice(0, 7) : 'nothing'}, not ${FULL.slice(0, 7)}.`);
  }
  ok(`till stamp = ${FULL.slice(0, 7)}`);
}

// ── J-0280 guards ───────────────────────────────────────────────────────────

// 1. Only the pushed origin/main ships (or an older commit on it, as a rollback).
function assertPushed(full, sha) {
  try { run('git', ['fetch', '--quiet', 'origin', 'main'], ROOT); }
  catch { return refuse('could not reach GitHub to prove this commit is pushed (git fetch origin main). Nothing deployed.'); }
  const main = run('git', ['rev-parse', 'origin/main'], ROOT).trim();
  if (full === main) { ok(`${sha} is the pushed origin/main`); return; }
  let onMain = true;
  try { run('git', ['merge-base', '--is-ancestor', full, main], ROOT); } catch { onMain = false; }
  if (!onMain) {
    return refuse(`${sha} is not on the pushed origin/main (${main.slice(0, 7)}).\n` +
      '      Push it first (git push origin main), then run this again. A commit that only\n' +
      '      exists on this laptop cannot be reviewed, and the next deploy from another\n' +
      '      checkout would silently take it away from the shops again.');
  }
  const newer = run('git', ['rev-list', '--count', `${full}..${main}`], ROOT).trim();
  if (COMMIT === 'HEAD') {
    return refuse(`this checkout is BEHIND origin/main by ${newer} commit(s) (main is ${main.slice(0, 7)}).\n` +
      '      Deploying it would take those newer fixes away from the shops. Run git pull, then deploy again.');
  }
  warn(`ROLLBACK: ${sha} is ${newer} commit(s) older than origin/main — those newer changes will NOT be on the shops.`);
}

// 2. A fix to the till or the cloud must be in FIXED-LOG.md (npm test ties each
//    entry to a check that names the ticket).
function assertFixesLogged(full) {
  const lines = run('git', ['log', `--since=${FIX_RULE_START}`, '--format=%h%x09%s', full], ROOT).trim().split('\n').filter(Boolean);
  let fixedLog = '';
  try { fixedLog = run('git', ['show', `${full}:FIXED-LOG.md`], ROOT); } catch { /* not in this commit */ }
  const fixes = lines.filter((l) => /^fix\b/i.test(l.split('\t')[1] || ''))
    .filter((l) => run('git', ['show', '--name-only', '--format=', l.split('\t')[0]], ROOT)
      .split('\n').some((f) => /^(src\/|client\/src\/|client\/public\/)/.test(f)));
  const missing = fixes.filter((l) => {
    const [h, subject] = l.split('\t');
    const tickets = subject.match(/\b(?:SPA|J)-[A-Z0-9-]*\d+\b/g) || [];
    return !(tickets.some((t) => fixedLog.includes(`## ${t} —`)) || fixedLog.includes(h));
  });
  if (missing.length) {
    return refuse(`${missing.length} fix commit(s) are not in FIXED-LOG.md:\n` +
      missing.map((l) => `        ${l}`).join('\n') + '\n' +
      '      Add an entry for each (what the shop saw, cause, fix, and the check that fails on\n' +
      '      the old code), commit, push, and deploy that commit. See the top of FIXED-LOG.md.');
  }
  ok(fixes.length ? `every fix since 9 Dec is in FIXED-LOG.md (${fixes.length})` : 'no new fixes to log since 9 Dec');
}

// ── deploy steps ────────────────────────────────────────────────────────────
async function deployApi(t, src) {
  const before = await getJson(`${t.api}/api/health`);
  const previousBoot = before.body && before.body.booted_at;
  if (!previousBoot) step('this cloud reports no boot time yet — will wait for one to appear');

  step(`railway up  (from ${src})`);
  if (DRY) { ok('dry run — not deployed'); return; }
  try {
    run('railway', [
      'up', '--detach',
      '--project', t.railway.project,
      '--environment', t.railway.environment,
      '--service', t.railway.service,
    ], src);   // <- cwd is the clean export, never the laptop's working dir
  } catch (e) {
    die(`${t.name}: railway up failed.\n${(e.stderr || e.stdout || e.message || '').toString().slice(0, 600)}`);
  }
  step('waiting for the cloud to restart…');
  const health = await waitForApi(t, previousBoot);
  ok(`restarted (booted ${health.booted_at})`);
  // J-0280 — restarted is not enough: prove it is serving THIS commit.
  if (health.commit !== FULL) {
    die(`${t.name}: the cloud restarted but /api/health says it is serving ${health.commit ? health.commit.slice(0, 7) : `"${health.build}" (no commit stamp)`}, not ${FULL.slice(0, 7)}.\n` +
        '      Do not leave this: check the deployment in Railway before re-running.');
  }
  ok(`/api/health stamp = ${FULL.slice(0, 7)}`);
  await smokeApi(t);
}

async function deployTill(t, src) {
  step(`vite build  VITE_API_BASE=${t.api}`);
  if (DRY) { ok('dry run — not built or deployed'); return; }

  const client = path.join(src, 'client');
  execSync('npm run build', {
    cwd: client, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, VITE_API_BASE: t.api },
  });

  // Catch a wrong-cloud build BEFORE it reaches the shop, not after.
  const assets = path.join(client, 'dist', 'assets');
  const js = fs.readdirSync(assets).filter((f) => f.endsWith('.js'));
  const host = new URL(t.api).host;
  const good = js.some((f) => fs.readFileSync(path.join(assets, f), 'utf8').includes(host));
  if (!good) die(`${t.name}: the build does not contain ${host}. Refusing to deploy it.`);
  ok(`bundle contains ${host}`);
  fs.writeFileSync(path.join(client, 'dist', 'build.json'), JSON.stringify(STAMP, null, 2) + '\n');   // J-0280

  step(`netlify deploy --no-build --site ${t.netlifySite}`);
  try {
    run('npx', [
      'netlify', 'deploy', '--prod', '--no-build',
      '--dir', 'dist',
      '--site', t.netlifySite,     // always explicit — see tenants.json
    ], client);
  } catch (e) {
    die(`${t.name}: netlify deploy failed.\n${(e.stderr || e.stdout || e.message || '').toString().slice(0, 600)}`);
  }
  await sleep(4000);
  await verifyTill(t);
}

// ── main ────────────────────────────────────────────────────────────────────
(async () => {
  const registry = JSON.parse(fs.readFileSync(REGISTRY, 'utf8'));
  let tenants = registry.tenants;
  if (ONLY)  tenants = tenants.filter((t) => t.key === ONLY);
  if (STAGE) tenants = tenants.filter((t) => String(t.stage) === String(STAGE));
  if (!tenants.length) die(`No tenants matched. Known: ${registry.tenants.map((t) => t.key).join(', ')}`);

  FULL          = run('git', ['rev-parse', `${COMMIT}^{commit}`], ROOT).trim();
  const sha     = run('git', ['rev-parse', '--short', FULL], ROOT).trim();
  const subject = run('git', ['log', '-1', '--format=%s', sha], ROOT).trim();
  const dirty   = run('git', ['status', '--porcelain'], ROOT).trim();
  STAMP = { commit: FULL, short: sha, subject, deployed_at: new Date().toISOString() };

  say(`\n${C.bold}SiamEPOS Spa — staged deploy${C.off}`);
  say(`${C.dim}commit${C.off}  ${sha}  ${subject}`);
  if (dirty) warn('you have uncommitted changes — they will NOT be deployed (a clean copy of the commit is used)');
  if (DRY) say(`${C.yellow}DRY RUN — nothing will be changed${C.off}`);

  // J-0280 — pushed, logged, reviewed.
  say(`\n${C.bold}checks before anything ships${C.off}`);
  assertPushed(FULL, sha);
  assertFixesLogged(FULL);
  const toShops = tenants.some((t) => t.stage >= 1 && !t.hold);
  let review = toShops ? reviewStatus(FULL) : { ok: true };
  if (toShops) {
    if (review.ok) ok(`independent review: ${review.why}`);
    else warn(`independent review: ${review.why}\n      The demo will deploy, then this run STOPS before the shops.\n      Reviewer: node scripts/review.js   (then: review.js ship --by <name> "…")`);
  }

  const stages = [...new Set(tenants.map((t) => t.stage))].sort((a, b) => a - b);
  say('');
  for (const s of stages) {
    const inStage = tenants.filter((t) => t.stage === s);
    say(`${C.dim}stage ${s}:${C.off} ${inStage.map((t) => t.hold ? `${t.key} (on hold)` : t.key).join(', ')}`);
  }

  // Clean export of the commit — the laptop's working directory never ships.
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'spa-deploy-'));
  say(`\n${C.dim}exporting ${sha} to ${src}${C.off}`);
  execSync(`git archive ${sha} | tar -x -C ${JSON.stringify(src)}`, { cwd: ROOT, shell: '/bin/bash' });

  // SPA-REGRESSION-001 — the exact commit being shipped must pass the regression
  // checks first (rota survives a restart, bookings move, checkout + reports,
  // Treatwell import…). No flag skips this: a failing check means a shop would
  // get a broken till. Fix the code (or a wrong test) and run again.
  say(`\n${C.bold}regression checks${C.off} ${C.dim}(on ${sha}, throwaway database)${C.off}`);
  try { fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(src, 'node_modules')); } catch { /* already there */ }
  try {
    execFileSync(process.execPath, [path.join(src, 'scripts/regression.js')], { cwd: src, stdio: 'inherit' });
  } catch {
    fs.rmSync(src, { recursive: true, force: true });
    die('regression checks FAILED — nothing was deployed. See the ✗ lines above.');
  }
  fs.unlinkSync(path.join(src, 'node_modules'));   // the till build does its own npm install in client/
  // J-0280 — the cloud reads this at boot and reports it in /api/health.
  fs.writeFileSync(path.join(src, 'build-stamp.json'), JSON.stringify(STAMP, null, 2) + '\n');
  if (!DRY && !API_ONLY) {
    step('npm install (client) — needed to build the tills');
    execSync('npm install --silent', { cwd: path.join(src, 'client'), stdio: ['ignore', 'pipe', 'pipe'] });
  }

  const done = [];
  for (const s of stages) {
    // J-0280 — the shops only get a reviewed commit. Asked again here (not just
    // at the start) because a review may have been recorded while the demo deployed.
    if (s >= 1 && tenants.some((t) => t.stage === s && !t.hold) && !review.ok) {
      review = reviewStatus(FULL);
      if (!review.ok) {
        fs.rmSync(src, { recursive: true, force: true });
        refuse(`STOPPED before the shops: ${review.why}\n` +
          `      ${done.length ? `Done so far: ${done.join(' · ')}. ` : ''}Ask the reviewer to run: node scripts/review.js\n` +
          `      When it says SHIP, run again with: node scripts/deploy-all.js --stage ${s}${API_ONLY ? ' --api-only' : ''}${TILL_ONLY ? ' --till-only' : ''}`);
        if (DRY) review = { ok: true };   // dry run: keep printing the plan
      }
    }
    say(`\n${C.bold}── stage ${s} ──${C.off}`);
    for (const t of tenants.filter((x) => x.stage === s)) {
      say(`\n${C.bold}${t.name}${C.off} ${C.dim}(${t.key})${C.off}`);
      if (t.hold) { warn(`SKIPPED — ${t.hold}`); done.push(`${t.key}: skipped`); continue; }
      if (!TILL_ONLY) await deployApi(t, src);
      if (!API_ONLY)  await deployTill(t, src);
      done.push(`${t.key}: ok`);
    }
  }

  fs.rmSync(src, { recursive: true, force: true });
  say(`\n${C.green}${C.bold}Done.${C.off} ${sha} — ${done.join(' · ')}\n`);
  checkAppBehind(sha);
})().catch((e) => die(e.stack || e.message));
