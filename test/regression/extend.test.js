// SPA-EXTEND-SAFE-001 — an extended booking keeps its extra time through
// everything staff can do to it afterwards, and the therapist's "Hours worked"
// always matches the time really worked.
//
// Why this file exists. Highbury reported "extended hours not counted" three
// times, each a different hole: any edit reset the length (31 Oct), the report
// used the menu length (30 Nov), a treatment change dropped the extension
// (4 Dec). Each fix covered only the case reported. This file walks EVERY
// action on an extended booking so the next hole is found here, not by the shop.
'use strict';
const h = require('./helpers');
const { pool, ok } = h;

(async () => {
  await h.initSchema();
  const staff = { id: await h.admin(), name: 'Admin', role: 'admin' };
  const api = h.server({
    '/api/appointments': 'src/routes/appointments.js',
    '/api/bills':        'src/routes/bills.js',
    '/api/reports':      'src/routes/reports.js',
  }, staff);
  const today = new Date().toISOString().slice(0, 10);
  const d = h.tomorrow();
  const at = (hm) => `${d}T${hm}:00Z`;
  const t60 = await h.treatment(`Extend 60 ${h.tag}`, 60, 60);
  const t90 = await h.treatment(`Extend 90 ${h.tag}`, 90, 90);
  const c = await h.client('Extend Client');
  let n = 0;
  const who = () => h.therapist(`Ex${++n}`);
  const len = async (id) => { const r = await h.row('appointments', id); return Math.round((r.ends_at - r.starts_at) / 60000); };
  const hhmm = async (id) => { const r = await h.row('appointments', id); return [r.starts_at, r.ends_at].map((x) => new Date(x).toISOString().slice(11, 16)).join('-'); };
  const hours = async () => {
    const rr = await api.j(`/api/reports/therapist?from=${today}&to=${today}`);
    const m = {};
    for (const x of rr.b?.therapists || []) m[x.id] = Number(x.minutes_worked);
    return m;
  };
  const openBill = async (apptId) => (await api.j('/api/bills', { method: 'POST', body: { appointment_id: apptId } })).b?.bill;
  const payFor = async (apptId, method = 'cash') => {
    const bb = await openBill(apptId);
    const r = await api.j(`/api/bills/${bb.id}/pay`, { method: 'POST', body: { method } });
    return { ...r, bill: bb };
  };
  const extend = (id, minutes, therapist_id) => api.j(`/api/appointments/${id}/extend`, { method: 'POST', body: therapist_id ? { minutes, therapist_id } : { minutes } });
  const put = (id, body) => api.j(`/api/appointments/${id}`, { method: 'PUT', body });
  let r, hw;

  console.log('Same-therapist extension survives every edit:');
  const a1 = await who(), a2 = await who();
  const x = await h.appt({ client: c, treatment: t60, therapist: a1, start: '10:00', end: '11:00', price: 60 });
  r = await extend(x, 15);
  ok('extend +15', r.s === 200 && (await len(x)) === 75, r.b);
  r = await extend(x, 30);
  ok('extend again +30 → 1h 45m', r.s === 200 && (await len(x)) === 105, { s: r.s, len: await len(x) });
  r = await put(x, { treatment_id: t60, therapist_id: a1, starts_at: at('10:00'), notes: 'edited' });
  ok('edit pop-up save (same treatment) keeps 1h 45m', r.s === 200 && (await len(x)) === 105, { s: r.s, len: await len(x) });
  r = await put(x, { notes: 'note only' });
  ok('notes-only edit keeps 1h 45m', r.s === 200 && (await len(x)) === 105, { s: r.s, len: await len(x) });
  r = await put(x, { starts_at: at('13:00') });
  ok('move to another time keeps 1h 45m', r.s === 200 && (await len(x)) === 105 && (await hhmm(x)) === '13:00-14:45', { s: r.s, t: await hhmm(x) });
  r = await put(x, { therapist_id: a2, starts_at: at('13:00') });
  ok('move to another therapist keeps 1h 45m', r.s === 200 && (await len(x)) === 105, { s: r.s, len: await len(x) });
  r = await put(x, { treatment_id: t90 });
  ok('change treatment 60 → 90 keeps the extra 45 (2h 15m)', r.s === 200 && (await len(x)) === 135, { s: r.s, len: await len(x) });
  r = await put(x, { treatment_id: t60 });
  ok('change treatment back → 1h 45m', r.s === 200 && (await len(x)) === 105, { s: r.s, len: await len(x) });
  r = await api.j(`/api/appointments/${x}/status`, { method: 'PUT', body: { status: 'in_progress' } });
  ok('start the treatment keeps 1h 45m', r.s === 200 && (await len(x)) === 105, { s: r.s, len: await len(x) });
  r = await payFor(x);
  hw = await hours();
  ok('report: the therapist who did it gets 1h 45m, the first one nothing', r.s === 200 && hw[a2] === 105 && !hw[a1], hw);

  console.log('After payment:');
  r = await api.j(`/api/bills/${r.bill.id}/method`, { method: 'PUT', body: { method: 'card' } });
  hw = await hours();
  ok('amend the payment method → hours unchanged', r.s === 200 && hw[a2] === 105, { s: r.s, hw });
  const paidBill = (await pool.query('SELECT id FROM bills WHERE appointment_id = $1', [x])).rows[0].id;
  r = await api.j(`/api/bills/${paidBill}`, { method: 'DELETE' });
  ok('void the bill → booking keeps 1h 45m', r.s === 200 && (await len(x)) === 105, { s: r.s, len: await len(x) });
  r = await payFor(x);
  hw = await hours();
  ok('pay again → counted once, still 1h 45m', r.s === 200 && hw[a2] === 105, { s: r.s, hw });

  console.log('Extension with the bill already open (the Highbury 4 Dec order):');
  const b1 = await who();
  const y = await h.appt({ client: c, treatment: t60, therapist: b1, start: '10:00', end: '11:00', price: 60 });
  r = await extend(y, 15);
  const yb = await openBill(y);
  r = await put(y, { treatment_id: t90, therapist_id: b1, starts_at: at('10:00') });
  ok('extend, open bill, THEN change treatment → 90 + 15', r.s === 200 && (await len(y)) === 105, { s: r.s, len: await len(y) });
  r = await api.j(`/api/bills/${yb.id}/pay`, { method: 'POST', body: { method: 'cash' } });
  hw = await hours();
  ok('report credits 1h 45m', r.s === 200 && hw[b1] === 105, { s: r.s, hw });

  console.log('Swap:');
  const s1 = await who(), s2 = await who();
  const sx = await h.appt({ client: c, treatment: t60, therapist: s1, start: '10:00', end: '11:00', price: 60 });
  const sy = await h.appt({ client: c, treatment: t60, therapist: s2, start: '10:00', end: '11:00', price: 60 });
  await extend(sx, 15);
  r = await api.j('/api/appointments/swap', { method: 'POST', body: { id_a: sx, id_b: sy } });
  ok('swap an extended booking with a normal one — lengths stay 1h 15m and 1h', r.s === 200 && (await len(sx)) === 75 && (await len(sy)) === 60, { s: r.s, sx: await len(sx), sy: await len(sy) });
  await payFor(sx); await payFor(sy);
  hw = await hours();
  ok('report follows the swap: 1h 15m to the one who did the extended booking', hw[s2] === 75 && hw[s1] === 60, hw);

  console.log('Hand-over extension (another therapist does the extra time):');
  const p1 = await who(), p2 = await who(), p3 = await who();
  const z = await h.appt({ client: c, treatment: t60, therapist: p1, start: '10:00', end: '11:00', price: 60 });
  r = await extend(z, 30, p2);
  const kid = r.b?.appointment?.id || (await pool.query('SELECT id FROM appointments WHERE extension_of = $1', [z])).rows[0]?.id;
  ok('hand over +30 to another therapist', r.s === 200 && (await hhmm(kid)) === '11:00-11:30', { s: r.s, t: kid && await hhmm(kid) });
  r = await put(z, { starts_at: at('14:00') });
  ok('move the main booking → the hand-over part follows it (15:00-15:30)', r.s === 200 && (await hhmm(z)) === '14:00-15:00' && (await hhmm(kid)) === '15:00-15:30', { s: r.s, main: await hhmm(z), kid: await hhmm(kid) });
  r = await put(z, { treatment_id: t90 });
  ok('change the main treatment to 90 → main 1h 30m, hand-over part moves to start when it ends', r.s === 200 && (await hhmm(z)) === '14:00-15:30' && (await hhmm(kid)) === '15:30-16:00', { s: r.s, main: await hhmm(z), kid: await hhmm(kid) });
  r = await put(z, { therapist_id: p3 });
  ok('give the main booking to a third therapist → hand-over part stays with its own therapist', r.s === 200 && (await h.row('appointments', kid)).therapist_id === p2 && (await len(kid)) === 30, r.b);
  r = await payFor(z);
  hw = await hours();
  ok('report: main therapist 1h 30m, hand-over therapist 30m, first therapist nothing', r.s === 200 && hw[p3] === 90 && hw[p2] === 30 && !hw[p1], hw);

  console.log('Hand-over part blocked or cancelled:');
  const q1 = await who(), q2 = await who();
  const w = await h.appt({ client: c, treatment: t60, therapist: q1, start: '10:00', end: '11:00', price: 60 });
  r = await extend(w, 30, q2);
  const wkid = (await pool.query('SELECT id FROM appointments WHERE extension_of = $1', [w])).rows[0].id;
  const blocker = await h.appt({ client: c, treatment: t60, therapist: q2, start: '15:00', end: '16:00' });
  r = await put(w, { starts_at: at('14:00') });
  ok('move refused when the hand-over therapist is busy at the new time — nothing half-moved', r.s === 409 && (await hhmm(w)) === '10:00-11:00' && (await hhmm(wkid)) === '11:00-11:30', { s: r.s, b: r.b, main: await hhmm(w), kid: await hhmm(wkid) });
  r = await api.j(`/api/appointments/${wkid}/status`, { method: 'PUT', body: { status: 'cancelled' } });
  ok('cancel just the hand-over part', r.s === 200, r.b);
  r = await put(w, { starts_at: at('14:00') });
  ok('with the hand-over part cancelled the main booking moves freely', r.s === 200 && (await hhmm(w)) === '14:00-15:00', { s: r.s, b: r.b });
  r = await put(w, { treatment_id: t90 });
  ok('…and a treatment change does not add the cancelled 30 min to the main booking', r.s === 200 && (await len(w)) === 90, { s: r.s, len: await len(w) });
  r = await payFor(w);
  hw = await hours();
  ok('report: main therapist 1h 30m, cancelled hand-over therapist nothing', r.s === 200 && hw[q1] === 90 && !hw[q2], hw);
  void blocker;

  api.close();
  h.done();
})().catch((e) => { console.log('CRASH', e); process.exit(1); });
