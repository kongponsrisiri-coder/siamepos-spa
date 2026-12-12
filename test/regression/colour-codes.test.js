// SPA-COLOR-EXTERNAL-001 — every colour the Appointments timetable can show has
// a row in Admin → Colour Codes, and the shop's own colour is used everywhere.
//
// Highbury, 12 Dec 2026: "จะเปลี่ยนสี colour code ร้านนวด ไม่มีหมวด external ให้แก้ค่ะ
// น่าจะไปพ่วงกับ split ค่ะ". A bill closed as "Already paid" (payment_method
// 'external') had no colour of its own: the timetable painted it Split magenta,
// and Colour Codes had no row for it. Treatwell-paid had no row either, and the
// legend ignored the shop's own colours.
'use strict';
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const h = require('./helpers');
const { pool, ok } = h;
const src = (p) => fs.readFileSync(path.join(h.ROOT, p), 'utf8');

(async () => {
  await h.initSchema();
  const col = await import(pathToFileURL(path.join(h.ROOT, 'client/src/timetableColors.js')).href);
  const rows = new Set(col.COLOUR_CATEGORIES.map((c) => c.key));

  console.log('Every payment method has its own colour and a Colour Codes row:');
  // The methods the till can close a bill with, read from the pay route itself,
  // so a new method added there fails this check until it gets a colour.
  const m = src('src/routes/bills.js').match(/if \(!\[([^\]]+)\]\.includes\(method\)\)/);
  const methods = m ? m[1].split(',').map((x) => x.trim().replace(/'/g, '')) : [];
  ok('read the payment methods from bills.js', methods.includes('external') && methods.length >= 8, methods);
  for (const pm of methods) {
    const cat = col.apptCategory({ status: 'completed', payment_method: pm, source: 'phone' });
    ok(`paid by ${pm} → its own colour, with a Colour Codes row`, cat === pm && rows.has(pm), { cat });
  }

  console.log('Every booking colour has a Colour Codes row:');
  const cases = [
    { source: 'phone' }, { source: 'walkin' }, { source: 'staff' }, { source: 'online' },
    { source: 'treatwell', treatwell_payment_type: 'full' }, { source: 'treatwell', treatwell_payment_type: 'partial' },
    { source: 'fresha' }, { source: 'block' }, { source: 'phone', status: 'cancelled' }, { source: 'phone', status: 'no_show' },
  ];
  for (const a of cases) {
    const cat = col.apptCategory({ status: 'booked', ...a });
    ok(`${a.source}${a.status ? ' ' + a.status : ''}${a.treatwell_payment_type ? ' ' + a.treatwell_payment_type : ''} → row "${cat}"`, rows.has(cat === 'staff' ? 'walkin' : cat), { cat });
  }
  const defaults = Object.fromEntries(col.COLOUR_CATEGORIES.map((c) => [c.key, c.def.toLowerCase()]));
  ok('External\'s default colour is not Split\'s or Walk-in\'s', defaults.external !== defaults.split && defaults.external !== defaults.walkin, defaults);

  console.log('A real "Already paid" bill on the timetable:');
  const staff = { id: await h.admin(), name: 'Admin', role: 'admin' };
  const api = h.server({ '/api/appointments': 'src/routes/appointments.js', '/api/bills': 'src/routes/bills.js' }, staff);
  const day = h.tomorrow();
  const t = await h.treatment(`Colour 60 ${h.tag}`, 60, 50);
  const th = await h.therapist('Colour');
  const c = await h.client('Colour Client');
  const ext = await h.appt({ client: c, treatment: t, therapist: th, start: '10:00', end: '11:00' });
  const spl = await h.appt({ client: c, treatment: t, therapist: th, start: '12:00', end: '13:00' });
  const be = (await api.j('/api/bills', { method: 'POST', body: { appointment_id: ext } })).b?.bill;
  let r = await api.j(`/api/bills/${be.id}/pay`, { method: 'POST', body: { method: 'external', external_voucher_code: 'OLD-123' } });
  ok('close a bill as Already paid (external)', r.s === 200, r.b);
  const bs = (await api.j('/api/bills', { method: 'POST', body: { appointment_id: spl } })).b?.bill;
  r = await api.j(`/api/bills/${bs.id}/pay`, { method: 'POST', body: { method: 'split', split_payments: [{ method: 'cash', amount: 20 }, { method: 'card', amount: 30 }] } });
  ok('close a bill as split', r.s === 200, r.b);
  const list = (await api.j(`/api/appointments?date=${day}`)).b;
  const arr = Array.isArray(list) ? list : (list?.appointments || []);
  const A = arr.find((x) => x.id === ext), S = arr.find((x) => x.id === spl);
  ok('timetable puts the external booking in "external", not "split"', A && col.apptCategory(A) === 'external', A && { status: A.status, pm: A.payment_method });
  ok('the split booking stays "split"', S && col.apptCategory(S) === 'split', S && { status: S.status, pm: S.payment_method });

  console.log('The shop\'s own colour is used for block, badge and legend:');
  col.setTimetableColors({ external: '#123456' });
  ok('external block uses the shop\'s colour', col.apptStyle(A).border === '#123456');
  ok('split block keeps its own colour', col.apptStyle(S).border.toLowerCase() === defaults.split);
  ok('"External" badge uses the shop\'s colour', col.pmColor('external') === '#123456');
  ok('legend swatch uses the shop\'s colour', col.styleFor('external').border === '#123456');
  col.setTimetableColors({});
  ok('reset → back to the default', col.apptStyle(A).border.toLowerCase() === defaults.external);

  console.log('Timetable and Colour Codes read the same list:');
  const tt = src('client/src/screens/AppointmentScreen.jsx');
  const cc = src('client/src/screens/admin/ColorCodesSection.jsx');
  ok('Colour Codes rows come from timetableColors.js', /COLOUR_CATEGORIES as CATEGORIES[^\n]*from '..\/..\/timetableColors\.js'/.test(cc) && !/const CATEGORIES = \[/.test(cc));
  ok('timetable has no colour list of its own', !/const (SOURCE_STYLE|PAYMENT_STYLE|PAYMENT_COLOR) = \{/.test(tt) && /from '..\/timetableColors\.js'/.test(tt));
  ok('legend shows External and uses the shop\'s colours', /key: 'external',\s+label: '🧾 External'/.test(tt) && !/palette\[key\]|PAYMENT_STYLE\[key\]/.test(tt));

  api.close();
  await pool.end();
  h.done();
})().catch((e) => { console.log('CRASH', e); process.exit(1); });
