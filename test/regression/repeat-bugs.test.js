// J-0280 — the six spa bugs that each needed a SECOND fix (a "-002" ticket)
// between September and November 2026. Korakot, 30 Nov: "Sam always fix
// something then break another thing" / "fixing what we fixed before".
//
// None of the six had a regression check when it was first fixed, so nothing
// stopped it coming back. This file is that check, one section per ticket,
// and FIXED-LOG.md points here. If a section fails, read its FIXED-LOG entry
// before changing anything: the entry says what the shop saw and why.
//
//   SPA-BLOCK-DRAG-002        drag over the timetable to block time
//   SPA-CLIENT-MERGE-002      → test/merge/merge-e2e.js (already thorough)
//   SPA-DEVICE-PAIR-002       a shop can always get its tablet back in
//   SPA-ROTA-SEED-002         a deploy never puts an off-duty therapist back on
//   SPA-TREATWELL-PREPAID-002 never say PREPAID unless Treatwell's email did
//   SPA-WIDGET-GROUP-002      one card per massage on the booking pop-up
//
// Two of these live only in the screens (finger and mouse gestures, a setup
// screen). The test kit has no browser, so for those the checks read the
// screen's source and fail if the behaviour that fixed the bug is removed.
// They are labelled "source guard". A failing source guard does not always
// mean a bug: it means the fix was touched, so re-test that screen by hand.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// Device pairing reads these when its module loads: make THIS process the broker.
process.env.PUBLIC_API_URL = 'https://broker.regression.test';
process.env.DEVICE_PAIR_BROKER = 'https://broker.regression.test';

const h = require('./helpers');
const { pool, ok } = h;
const express = h.req('node_modules/express');
const src = (p) => fs.readFileSync(path.join(h.ROOT, p), 'utf8');
const has = (text, re) => (re instanceof RegExp ? re.test(text) : text.includes(re));

// A small API server signed in as `role`, with any routers mounted.
function app(role, mounts) {
  const a = express();
  a.use(express.json());
  a.use((q, _r, n) => { q.staff = { id: 1, name: `Test ${role}`, role }; n(); });
  a.set('io', { emit() {}, to() { return { emit() {} }; } });
  for (const [m, r] of mounts) a.use(m, r);
  const srv = a.listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  const j = async (p, o = {}) => {
    const r = await fetch(base + p, { ...o, headers: { 'content-type': 'application/json' }, body: o.body ? JSON.stringify(o.body) : undefined });
    return { s: r.status, b: await r.json().catch(() => null) };
  };
  return { j, close: () => srv.close() };
}

(async () => {
  await h.initSchema();
  const d = h.tomorrow();
  const at = (hm) => `${d}T${hm}:00Z`;

  // ── SPA-BLOCK-DRAG-002 ──────────────────────────────────────────────────────
  // Shop (7 Sep): dragging to block time "did nothing". The mouse needed a
  // 350 ms hold nobody knew about, and on tablets the browser turned the
  // finger into a scroll before the hold fired.
  console.log('SPA-BLOCK-DRAG-002 — drag over the timetable to block time:');
  {
    const staff = { id: await h.admin(), name: 'Admin', role: 'admin' };
    const api = h.server({ '/api/appointments': 'src/routes/appointments.js' }, staff);
    const th = await h.therapist('Blocker', { from: '10:00', to: '18:00' });
    const c = await h.client('Block Client');
    const t60 = await h.treatment(`Block 60 ${h.tag}`, 60, 60);
    // What BlockTimeModal sends after a drag from 12:00 to 13:15.
    let r = await api.j('/api/appointments?allow_past=1', { method: 'POST', body: { source: 'block', therapist_id: th, starts_at: at('12:00'), duration_minutes: 75 } });
    const blockId = r.b?.appointment?.id || r.b?.id;
    const blk = blockId && await h.row('appointments', blockId);
    ok('a dragged range becomes a block of exactly that length (75 min)', [200, 201].includes(r.s) && blk && (blk.ends_at - blk.starts_at) === 75 * 60000, { s: r.s, b: r.b });
    r = await api.j('/api/appointments', { method: 'POST', body: { client_id: c, treatment_id: t60, therapist_id: th, starts_at: at('12:30'), source: 'phone' } });
    ok('a booking inside the blocked time is refused', r.s === 409, { s: r.s, b: r.b });
    r = await api.j('/api/appointments?allow_past=1', { method: 'POST', body: { source: 'block', therapist_id: th, starts_at: at('18:00'), duration_minutes: 120 } });
    ok('blocking past the end of the shift is allowed ("rest of day")', [200, 201].includes(r.s), { s: r.s, b: r.b });
    api.close();

    const screen = src('client/src/screens/AppointmentScreen.jsx');
    ok('source guard: a mouse drag selects at once, no hold (mouse or Block mode = immediate)',
      has(screen, /const immediate = e\.pointerType === 'mouse' \|\| blockMode/), 'holdStart() lost its "immediate" rule');
    ok('source guard: in Block mode the columns use touch-action none, so a finger drag is not a scroll',
      has(screen, /touchAction: \(blockDrag \|\| blockMode\b[^\n]*\? 'none'/),'timetable columns no longer switch to touch-action:none in Block mode');
    ok('source guard: the toolbar has the 🚫 Block / Done blocking button',
      has(screen, "'✕ Done blocking' : '🚫 Block'"), 'Block mode toggle missing from the toolbar');
    ok('source guard: letting go opens Block Time with the dragged length',
      has(screen, /onBlockRange=\{\(\{ therapistId, time, minutes \}\) => \{[^}]*setBlockModal\(\{ therapistId, time, minutes \}\)/), 'onBlockRange no longer passes the dragged minutes');
    const modal = src('client/src/components/BlockTimeModal.jsx');
    ok('source guard: Block Time saves a block with the chosen length',
      has(modal, "source:           'block'") && has(modal, 'duration_minutes: effectiveMinutes()'), 'BlockTimeModal POST body changed');
  }

  // ── SPA-CLIENT-MERGE-002 ───────────────────────────────────────────────────
  // Covered end-to-end by test/merge/merge-e2e.js (consent never switched on,
  // unsubscribe sticks, stamps added, alt phone kept, offline till upload).
  console.log('SPA-CLIENT-MERGE-002 — merging duplicate clients:');
  ok('the merge test exists and runs in this suite (test/merge/merge-e2e.js)',
    fs.existsSync(path.join(h.ROOT, 'test/merge/merge-e2e.js')) && src('scripts/regression.js').includes("'test/merge/merge-e2e.js'"));

  // ── SPA-DEVICE-PAIR-002 ────────────────────────────────────────────────────
  // Korakot (20 Sep), minutes after installing v1.4.0: the app asked for a
  // setup code and the till had no code to give. A code can only be made by
  // someone already signed in, so a shop that lost its tablet's address was
  // locked out. The fix: "No code? Use your spa's address instead".
  console.log('SPA-DEVICE-PAIR-002 — a shop can always get its tablet back in:');
  {
    const { router, broker } = h.req('src/routes/devicePair.js');
    const adminApi = app('admin', [['/api/devices', router], ['/device-pair', broker]]);
    const receptionApi = app('reception', [['/api/devices', router]]);
    let r = await receptionApi.j('/api/devices/pair/start', { method: 'POST' });
    ok('reception cannot make a setup code', r.s === 403, r);
    r = await adminApi.j('/api/devices/pair/start', { method: 'POST' });
    const code = r.b?.code;
    ok('an admin can make a setup code (6 characters, no look-alikes)', r.s === 200 && /^[A-HJ-NP-Z2-9]{6}$/.test(code || ''), r);
    r = await adminApi.j(`/device-pair/${code}`);
    ok('the tablet redeems it and gets the spa\'s https address', r.s === 200 && r.b?.api_base === 'https://broker.regression.test', r);
    r = await adminApi.j(`/device-pair/${code}`);
    ok('the same code does not work twice', r.s === 404, r);
    await pool.query(`INSERT INTO device_pairings (code, api_base, spa, created_at) VALUES ('OLDCDE', 'https://x.test', 'x', now() - interval '16 minutes')`);
    r = await adminApi.j('/device-pair/OLDCDE');
    ok('a code older than 15 minutes does not work', r.s === 404, r);
    r = await adminApi.j('/device-pair/start', { method: 'POST', body: { api_base: 'http://evil.test' } });
    ok('the pairing service never hands out a plain http address', r.s === 400, r);
    adminApi.close(); receptionApi.close();

    const setup = src('client/src/screens/SpaSetupScreen.jsx');
    ok('source guard: the setup screen still offers "No code? Use your spa\'s address instead"',
      has(setup, 'No code? Use your spa&rsquo;s address instead') && has(setup, 'function useAddress()'), 'the no-code way back in was removed — a shop could be locked out of its own tablet again');
    ok('source guard: that route checks the address answers /api/health before using it',
      has(setup, /fetch\(`\$\{clean\}\/api\/health`/), 'useAddress() no longer health-checks the address');
    ok('source guard: /api/health still answers ok:true (what the no-code route checks)',
      has(src('src/server.js'), /app\.get\('\/api\/health'[\s\S]{0,1500}ok: true/), '/api/health lost ok:true');
  }

  // ── SPA-ROTA-SEED-002 ──────────────────────────────────────────────────────
  // Highbury (28 Nov): Aoy and Cover (every day unticked) were back on
  // 10:00–20:00 after every deploy. The two-restart check is in
  // restart.test.js ("therapist with every day off is still off"); this adds
  // the other half of the fix: a NEW therapist gets the default week once.
  console.log('SPA-ROTA-SEED-002 — new therapists start bookable, nobody else is touched:');
  {
    const staff = { id: await h.admin(), name: 'Admin', role: 'admin' };
    const api = h.server({ '/api/therapists': 'src/routes/therapists.js' }, staff);
    const pin = () => String(100000 + Math.floor(Math.random() * 899999));
    let r = await api.j('/api/therapists', { method: 'POST', body: { name: `New Th ${h.tag}`, pin: pin(), role: 'therapist' } });
    const nt = r.b?.therapist?.id;
    const days = async (id) => (await pool.query('SELECT COUNT(*)::int n FROM therapist_availability WHERE therapist_id = $1', [id])).rows[0].n;
    ok('a new therapist gets 7 working days once, when created', r.s === 201 && (await days(nt)) === 7, { s: r.s, b: r.b, days: nt && await days(nt) });
    r = await api.j('/api/therapists', { method: 'POST', body: { name: `New Rec ${h.tag}`, pin: pin(), role: 'reception' } });
    ok('a new receptionist gets no rota', r.s === 201 && (await days(r.b?.therapist?.id)) === 0, r.b);
    await pool.query('DELETE FROM therapist_availability WHERE therapist_id = $1', [nt]);
    await h.initSchema();
    ok('after the owner unticks every day, a restart leaves it empty', (await days(nt)) === 0, await days(nt));
    api.close();
  }

  // ── SPA-TREATWELL-PREPAID-002 ──────────────────────────────────────────────
  // Highbury (15 Nov): an unpaid Treatwell booking ("TW 45 mins unpaid") showed ✅ PREPAID at
  // checkout. The import defaulted to prepaid when the email said nothing.
  console.log('SPA-TREATWELL-PREPAID-002 — PREPAID only when Treatwell said so:');
  {
    const { parseTreatwellEmail } = h.req('src/services/treatwellEmail.js');
    const { ingestBooking } = h.req('src/services/treatwellIngest.js');
    const io = { emit() {}, to() { return { emit() {} }; } };
    const raw = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'treatwell-new.txt'), 'utf8');
    const subject = "Fwd: You've got a new Treatwell booking (Our Ref. T2185537204)";
    await h.therapist('TW Repeat'); await h.treatment('Aromatherapy Massage 90 mins', 90, 98);
    const asTomorrow = (p) => ({ ...p, date: d, startLocal: p.startLocal && `${d}T${String(p.startLocal).slice(11)}`, services: (p.services || []).map((x) => ({ ...x, startLocal: x.startLocal && `${d}T${String(x.startLocal).slice(11)}` })) });
    const place = async (text, ref) => {
      const p = asTomorrow({ ...parseTreatwellEmail({ subject, text }), ref });
      await ingestBooking(p, 'raw', io, { source: 'treatwell' });
      return { p, a: (await pool.query('SELECT * FROM appointments WHERE treatwell_booking_id = $1', [ref])).rows[0] };
    };
    // The fixture is a real pre-paid email: its intro AND its Status line both
    // say so. The other two shapes are built from it the way Treatwell writes
    // them: a repeat customer's email says "Status Unpaid … must collect the
    // payment in full"; and an email that says neither (the 15 Nov case).
    const intro = /You just received a pre-paid booking[\s\S]*?after the appointment takes place\.\n/;
    const unpaidMail = raw.replace(intro, 'This booking has not been paid. You must collect the payment in full after their appointment.\n').replace('Status Prepaid', 'Status Unpaid');
    const silentMail = raw.replace(intro, '').replace(/^Status Prepaid\s*\n/m, '');
    let x = await place(raw, `RP1${h.tag}`);
    ok('email says pre-paid → PREPAID', x.a?.treatwell_payment_type === 'full', x.a?.treatwell_payment_type);
    x = await place(unpaidMail, `RP2${h.tag}`);
    ok('email says "Status Unpaid" → unpaid (collect at the till)', x.p.unpaid === true && x.a?.treatwell_payment_type === 'unpaid', { parsed: [x.p.prepaid, x.p.unpaid], type: x.a?.treatwell_payment_type });
    x = await place(silentMail, `RP3${h.tag}`);
    ok('email says neither → "not confirmed", never PREPAID', x.p.prepaid === false && x.a && x.a.treatwell_payment_type == null, { parsed: [x.p.prepaid, x.p.unpaid], type: x.a?.treatwell_payment_type });
    const named = parseTreatwellEmail({ subject, text: raw.replace('Guest name Babette Stephens New', 'Guest name Jo Bloggs Repeat Open appointment') });
    ok('guest name "Jo Bloggs Repeat Open appointment" → "Jo Bloggs"', named.name === 'Jo Bloggs', named.name);

    const badge = src('client/src/components/MarketplacePayBadge.jsx');
    ok('source guard: the badge says "Payment not confirmed" when the email said neither',
      has(badge, 'Payment not confirmed'), 'MarketplacePayBadge lost the "not confirmed" state — it would fall back to nothing or PREPAID');
    const checkout = src('client/src/screens/CheckoutScreen.jsx');
    ok('source guard: closing a not-confirmed booking as Treatwell asks staff to check first',
      has(checkout, /\(appt\.treatwell_payment_type === 'full'\s*\?[^\n]*\n[^\n]*\n\s*: `[^`]*did NOT confirm this booking is prepaid/), 'checkout confirm no longer warns on a not-confirmed Treatwell booking');
  }

  // ── SPA-WIDGET-GROUP-002 ───────────────────────────────────────────────────
  // Korakot (27 Sep): Highbury's booking pop-up showed 22 cards, one per
  // length, because the shop writes the length in the name ("Thai massage
  // 60 mins"). The first grouping (-001) only merged identical names.
  console.log('SPA-WIDGET-GROUP-002 — one card per massage on the booking pop-up:');
  {
    const widget = src('client/public/widget.js');
    const fnSrc = (widget.match(/function baseTreatmentName\(t\) \{[\s\S]*?\n  \}/) || [])[0];
    ok('widget.js still has baseTreatmentName()', !!fnSrc);
    const base = fnSrc ? vm.runInNewContext(`(${fnSrc})`) : () => '';
    // Highbury's real menu (GET /api/widget/treatments, 9 Dec 2026).
    const highbury = [
      ['Aromatherapy Massage 30 mins', 30, 'Aromatherapy Massage'], ['Aromatherapy Massage 45 mins', 45, 'Aromatherapy Massage'], ['Aromatherapy Massage 60mins', 60, 'Aromatherapy Massage'], ['Aromatherapy Massage 90 mins', 90, 'Aromatherapy Massage'],
      ['Foot massage 30 mins', 30, 'Foot Massage'], ['Foot massage 45 mins', 45, 'Foot Massage'], ['Foot massage 60 mins', 60, 'Foot Massage'], ['Foot massage 90 mins', 90, 'Foot Massage'],
      ['Head Neck&Shoulder 30 mins', 30, 'Head Neck & Shoulder Massage'], ['Head Neck&Shoulder 45 mins', 45, 'Head Neck & Shoulder Massage'], ['Head Neck&Shoulder 60 mins', 60, 'Head Neck & Shoulder Massage'],
      ['Pregnancy Massage 120 mins', 120, 'Pregnancy Massage'], ['Pregnancy Massage 45 mins', 45, 'Pregnancy Massage'], ['Pregnancy Massage 60 mins', 60, 'Pregnancy Massage'], ['Pregnancy Massage 90 mins', 90, 'Pregnancy Massage'],
      ['Thai massage 120 mins', 120, 'Thai massage'], ['Thai massage 45 mins', 45, 'Thai massage'], ['Thai massage 60 mins', 60, 'Thai massage'], ['Thai massage 90 mins', 90, 'Thai massage'],
    ].map(([name, duration_minutes, category_name]) => ({ name, duration_minutes, category_name }));
    // Same grouping as the widget: per category, by base name, case/space-insensitive.
    const cards = (list) => {
      const seen = new Set();
      for (const t of list) seen.add(`${t.category_name || 'Treatments'}|${base(t).toLowerCase().replace(/\s+/g, ' ')}`);
      return seen.size;
    };
    ok(`Highbury's menu (${highbury.length} treatments) shows 5 cards, one per massage`, cards(highbury) === 5, cards(highbury));
    ok('"Aromatherapy Massage 60mins" (no space) joins the Aromatherapy card', base({ name: 'Aromatherapy Massage 60mins', duration_minutes: 60 }) === 'Aromatherapy Massage');
    ok('"1 hour" style names group too', base({ name: 'Hot Stone (1 hour)', duration_minutes: 60 }) === 'Hot Stone');
    ok('Jinta style (same name, several lengths) → one card', cards([{ name: 'Thai Massage', duration_minutes: 60 }, { name: 'Thai Massage', duration_minutes: 90 }]) === 1);
    ok('a number that is NOT the length stays in the name ("Package 5 x 60 mins", 300 min)', base({ name: 'Package 5 x 60 mins', duration_minutes: 300 }) === 'Package 5 x 60 mins');
    ok('source guard: the treatment list groups cards by baseTreatmentName()', has(widget, 'var base = baseTreatmentName(t);'), 'the card grouping no longer uses baseTreatmentName');
  }

  h.done();
})().catch((e) => { console.log('CRASH', e); process.exit(1); });
