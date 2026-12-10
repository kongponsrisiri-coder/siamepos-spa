// J-0280 — FIXED-LOG.md is only worth reading if every entry points at a check
// that really exists and really is about that bug. This fails the suite (and so
// blocks deploy-all) when an entry has no "- Check:" line, names a test file
// that is not there, or none of its check files mentions the ticket.
// It needs no database: it reads files only.
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');
let pass = 0, fail = 0;
const ok = (label, cond, extra) => {
  if (cond) { pass++; console.log(`  ✓ ${label}`); }
  else { fail++; console.log(`  ✗ ${label}${extra !== undefined ? `\n      ${JSON.stringify(extra).slice(0, 400)}` : ''}`); }
};

const logPath = path.join(ROOT, 'FIXED-LOG.md');
console.log('FIXED-LOG.md entries point at real checks:');
ok('FIXED-LOG.md exists', fs.existsSync(logPath));
const text = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : '';
// Entries start at "## SPA-…-NNN — title" (or J-NNNN). Anything else ("## The rule") is prose.
const heads = [...text.matchAll(/^## ((?:SPA|J)-[A-Z0-9-]*\d+) — (.+)$/gm)];
ok('it has entries', heads.length >= 6, heads.length);
const seen = new Set();
heads.forEach((m, i) => {
  const ticket = m[1];
  const body = text.slice(m.index, i + 1 < heads.length ? heads[i + 1].index : text.length);
  ok(`${ticket}: listed once`, !seen.has(ticket)); seen.add(ticket);
  const check = (body.match(/^- Check: (.+)$/m) || [])[1];
  if (!check) { ok(`${ticket}: has a "- Check:" line`, false); return; }
  const files = check.split(',').map((s) => s.trim()).filter(Boolean);
  const missing = files.filter((f) => !fs.existsSync(path.join(ROOT, f)));
  ok(`${ticket}: check file(s) exist`, files.length > 0 && missing.length === 0, missing);
  const named = files.filter((f) => !missing.includes(f) && fs.readFileSync(path.join(ROOT, f), 'utf8').includes(ticket));
  ok(`${ticket}: a check file names the ticket`, named.length > 0, files);
  ok(`${ticket}: says what the shop saw and the fix commit`, /^- Shop said: /m.test(body) && /^- Fix: ([0-9a-f]{7}|the commit that adds this entry)/m.test(body));
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
