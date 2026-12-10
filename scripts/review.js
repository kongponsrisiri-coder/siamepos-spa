#!/usr/bin/env node
/**
 * J-0280 — an independent review before a spa update reaches a shop.
 *
 * Why. Six spa bugs needed a second fix in Sep–Nov 2026, and the extended-hours
 * bug came back three times. Every one of those fixes was written, checked and
 * shipped by the same person in the same hour: nobody else looked at what it
 * might break. scripts/deploy-all.js now ships to the demo (stage 0) and then
 * STOPS before the shops (stage 1+) unless someone who did not write the change
 * has reviewed that exact commit and recorded SHIP here.
 *
 *   node scripts/review.js                           what needs reviewing, and how
 *   node scripts/review.js ship --by Krit "note"     run the regression checks on
 *                                                    that commit, then record SHIP
 *   node scripts/review.js fix  --by Krit "what is wrong"
 *                                                    record FIX: the shops are refused
 *   node scripts/review.js show                      the review history of a commit
 *   --commit <sha>    review a commit other than the pushed origin/main
 *
 * Reviews are git notes (refs/notes/spa-review), pushed to GitHub. A note sits
 * beside a commit, not inside it, so a commit can never carry its own approval,
 * and every machine sees the same record.
 *
 * Who reviews. Not the author: the change's author is Sam, so `--by Sam` is
 * refused. Krit by default (Korakot, 30 Nov). When Krit is not around, a review
 * agent started with a fresh context (it sees the diff, not the author's
 * reasoning) may review; name it in --by so the record says who looked.
 *
 * A review of commit A still counts for a later commit B when everything
 * between A and B is documentation (.md files) — a patch-note edit does not
 * need a second review. Any code change does.
 */
'use strict';
const { execFileSync } = require('child_process');
const https = require('https');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const REF = 'spa-review';
const C = { dim: '\x1b[2m', red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m', bold: '\x1b[1m', off: '\x1b[0m' };
const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const tryGit = (...args) => { try { return git(...args); } catch { return null; } };
const AUTHORS = /^sam\b/i;   // the spa's developer cannot approve their own change

// Bring down reviews recorded on other machines. Not forced: a review recorded
// here whose push failed must not be wiped by an older copy on GitHub.
function fetchReviews() { tryGit('fetch', '--quiet', 'origin', `refs/notes/${REF}:refs/notes/${REF}`); }
function pushReviews() { return tryGit('push', '--quiet', 'origin', `refs/notes/${REF}`) !== null; }

function verdicts(full) {
  const note = tryGit('notes', `--ref=${REF}`, 'show', full);
  if (!note) return [];
  return note.split('\n').map((l) => l.match(/^(SHIP|FIX) (\S+) by (.+?): (.*)$/)).filter(Boolean)
    .map((m) => ({ verdict: m[1], at: m[2], by: m[3], note: m[4] }));
}

// Is `full` cleared for the shops? { ok, why, review }
function reviewStatus(full, { fetch = true } = {}) {
  if (fetch) fetchReviews();
  const short = full.slice(0, 7);
  const reviewed = new Set((tryGit('notes', `--ref=${REF}`, 'list') || '').split('\n').map((l) => l.split(' ')[1]).filter(Boolean));
  const history = (tryGit('rev-list', '--max-count=200', full) || '').split('\n').filter(Boolean);
  const at = history.find((c) => reviewed.has(c));
  if (!at) return { ok: false, why: `${short} has not been reviewed.` };
  const last = verdicts(at).pop();
  if (!last) return { ok: false, why: `${short} has not been reviewed.` };
  const who = `${last.verdict} by ${last.by} (${last.at.slice(0, 16).replace('T', ' ')})`;
  if (last.verdict !== 'SHIP') return { ok: false, why: `the review of ${at.slice(0, 7)} says ${who}: ${last.note}`, review: last };
  if (AUTHORS.test(last.by)) return { ok: false, why: `${at.slice(0, 7)} was approved by its own author (${last.by}); that is not an independent review.`, review: last };
  if (at === full) return { ok: true, why: who, review: last };
  const changed = (tryGit('diff', '--name-only', at, full) || '').split('\n').filter(Boolean);
  const code = changed.filter((f) => !f.endsWith('.md'));
  if (!code.length) return { ok: true, why: `${who} of ${at.slice(0, 7)}; only documentation changed since`, review: last };
  return { ok: false, why: `the last review was of ${at.slice(0, 7)}; ${code.length} code file(s) changed since (${code.slice(0, 3).join(', ')}${code.length > 3 ? ', …' : ''}).` };
}

function getJson(url) {
  return new Promise((resolve) => {
    const req = https.get(url, (r) => { let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => { try { resolve(JSON.parse(b)); } catch { resolve(null); } }); });
    req.setTimeout(15000, () => { req.destroy(); resolve(null); });
    req.on('error', () => resolve(null));
  });
}

// ── command line ─────────────────────────────────────────────────────────────
async function main() {
  const argv = process.argv.slice(2);
  const opt = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv.splice(i, 2)[1] : null; };
  const commitArg = opt('commit');
  const by = opt('by');
  const [cmd = 'status', ...rest] = argv;
  const note = rest.join(' ').trim();
  const die = (m) => { console.error(`\n${C.red}✗ ${m}${C.off}\n`); process.exit(1); };

  if (tryGit('fetch', '--quiet', 'origin', 'main') === null) die('could not reach GitHub (git fetch origin main).');
  fetchReviews();
  const full = git('rev-parse', commitArg || 'origin/main');
  const short = full.slice(0, 7);
  const subject = git('log', '-1', '--format=%s', full);

  if (cmd === 'show') {
    const v = verdicts(full);
    console.log(`\n${C.bold}${short}${C.off} ${subject}`);
    if (!v.length) console.log('  no reviews recorded on this commit');
    v.forEach((x) => console.log(`  ${x.verdict === 'SHIP' ? C.green : C.red}${x.verdict}${C.off} ${x.at} by ${x.by}: ${x.note}`));
    const s = reviewStatus(full, { fetch: false });
    console.log(`\n  shops: ${s.ok ? `${C.green}cleared${C.off}` : `${C.red}not cleared${C.off}`} — ${s.why}\n`);
    return;
  }

  if (cmd === 'status') {
    // The canary shop's live commit is where the review starts from.
    const tenants = JSON.parse(fs.readFileSync(path.join(__dirname, 'tenants.json'), 'utf8')).tenants;
    const canary = tenants.find((t) => t.stage >= 1 && !t.hold);
    const health = canary ? await getJson(`${canary.api}/api/health`) : null;
    let base = health && health.commit && tryGit('cat-file', '-e', `${health.commit}^{commit}`) !== null ? health.commit : null;
    const s = reviewStatus(full, { fetch: false });
    console.log(`\n${C.bold}SiamEPOS Spa — review before the shops${C.off}`);
    console.log(`to review   ${short}  ${subject}`);
    console.log(`${canary ? canary.key : 'shop'} runs ${base ? base.slice(0, 7) : `${C.yellow}unknown${C.off} (deployed before the commit stamp — showing the last 10 commits)`}`);
    console.log(`status      ${s.ok ? `${C.green}cleared${C.off}` : `${C.yellow}not cleared${C.off}`} — ${s.why}\n`);
    if (base === full) { console.log('The shop already runs this commit. Nothing to review.\n'); return; }
    const range = base ? `${base}..${full}` : `${full}~10..${full}`;
    // Where the diff starts: the shop's live commit, or 10 commits back when it
    // is unknown (slicing `${full}~10` to 7 chars printed "git diff X X").
    const from = base ? base.slice(0, 7) : `${short}~10`;
    console.log(`${C.bold}commits${C.off}`); console.log(tryGit('log', '--oneline', range) || '(none)');
    console.log(`\n${C.bold}files${C.off}`); console.log(tryGit('diff', '--stat=100', range.replace('..', ' ').split(' ')[0], full) || '');
    console.log(`
${C.bold}How to review${C.off} (you did not write this change; read it cold)
  1. Read the whole diff:  git diff ${from} ${short}
  2. Every fix: is it in FIXED-LOG.md, and does its check fail on the old code?
     If the symptom was fixed before, does the OLD check still pass unchanged?
  3. What else calls the code that changed? Name one thing it could break and
     look for the check that covers it (test/regression/). No check → say so.
  4. Record it (runs the regression checks on ${short} first):
       node scripts/review.js ship --by <you> "what you checked"
       node scripts/review.js fix  --by <you> "what is wrong"
`);
    return;
  }

  if (cmd === 'ship' || cmd === 'fix') {
    if (!by) die('say who is reviewing: --by Krit');
    if (AUTHORS.test(by)) die(`${by} wrote the change and cannot review it. Ask Krit, or start a fresh review agent and name it in --by.`);
    if (!note) die(`say what you checked (or what is wrong) in quotes after "${cmd}".`);
    if (cmd === 'ship') {
      // The reviewer's own run of the checks, on the exact commit, not the laptop's files.
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spa-review-'));
      try {
        execFileSync('bash', ['-c', `git archive ${full} | tar -x -C ${JSON.stringify(dir)}`], { cwd: ROOT });
        fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'));
        execFileSync(process.execPath, [path.join(dir, 'scripts/regression.js')], { cwd: dir, stdio: 'inherit' });
      } catch {
        fs.rmSync(dir, { recursive: true, force: true });
        die(`regression checks failed on ${short} — not recorded as SHIP. Record "fix" with what failed.`);
      }
      fs.rmSync(dir, { recursive: true, force: true });
    }
    const line = `${cmd.toUpperCase()} ${new Date().toISOString()} by ${by.replace(/:/g, ' ')}: ${note.replace(/\n/g, ' ')}`;
    git('notes', `--ref=${REF}`, 'append', '-m', line, full);
    const pushed = pushReviews();
    console.log(`\n${cmd === 'ship' ? C.green : C.red}${C.bold}${cmd.toUpperCase()}${C.off} recorded on ${short}: ${line}`);
    console.log(pushed ? `${C.dim}pushed to GitHub (refs/notes/${REF})${C.off}\n`
      : `${C.yellow}! saved on this machine only — the push to GitHub failed. Run: git push origin refs/notes/${REF}${C.off}\n`);
    return;
  }

  die(`unknown command "${cmd}". Use: status | show | ship | fix`);
}

module.exports = { reviewStatus, fetchReviews };
if (require.main === module) main().catch((e) => { console.error(e.stack || e.message); process.exit(1); });
