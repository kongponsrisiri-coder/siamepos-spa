// SPA-TREATMENT-STAFF-001 — "Who can do this treatment".
// Highbury, 10 Dec 2026: "ลค บุ๊ค ออนไลน์ คนท้อง มาได้อย่างไรคะ วันศุกร์ ซึ่งเราไม่มีในวันศุกร์" —
// a customer booked Pregnancy Massage online with Money, on a Friday, when only
// Nuan does pregnancy massage and Nuan is off on Fridays. The shop had typed
// "Pregnancy Massage" into Nuan's Specialisms, which is only a label.
// Every path that books or assigns a therapist is checked here: the online
// pop-up (therapist list, times, booking), the customer's reschedule page, the
// shared slot finder that Treatwell auto-assign uses, and the till (which may
// still choose cover, but is told).
'use strict';
const fs = require('fs');
const path = require('path');
const h = require('./helpers');
const { pool, ok } = h;

const ROOT = path.resolve(__dirname, '../..');
const src = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

(async () => {
  await h.initSchema();
  // Only this file's therapists, and no rooms (Highbury runs therapist-only).
  await pool.query("UPDATE therapists SET active = FALSE WHERE role = 'therapist'");
  await pool.query('UPDATE rooms SET active = FALSE');
  const staff = { id: await h.admin(), name: 'Admin', role: 'admin' };
  const api = h.server({
    '/api/widget': 'src/routes/widget.js',
    '/api/booking': 'src/routes/booking.js',
    '/api/treatments': 'src/routes/treatments.js',
    '/api/appointments': 'src/routes/appointments.js',
  }, staff);
  const { computeAvailability, parseTherapistIds } = require(path.join(ROOT, 'src/services/availability.js'));
  const { bookingToken } = require(path.join(ROOT, 'src/services/emailService.js'));

  // "fri" = Nuan's day off, "mon" = a day she works. Both ≥ 3 days ahead so the
  // customer's 24 h change window is open.
  const dayAt = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const dow = (d) => new Date(`${d}T12:00:00`).getDay();
  const fri = dayAt(3), mon = dayAt(4);
  const every = [0, 1, 2, 3, 4, 5, 6];
  const nuan  = await h.therapist('Nuan',  { from: '00:00', to: '23:59', days: every.filter((x) => x !== dow(fri)) });
  const money = await h.therapist('Money', { from: '00:00', to: '23:59' });
  const preg = await h.treatment(`Pregnancy ${h.tag} 60 mins`, 60, 74);
  const thai = await h.treatment(`Thai ${h.tag} 60 mins`, 60, 60);
  const ids = (r) => (r.b?.therapists || []).map((t) => t.id);
  let r;

  console.log('Setting "Who can do this treatment" (Admin → Treatments):');
  r = await api.j(`/api/treatments/${preg}`, { method: 'PUT', body: { therapist_ids: [nuan] } });
  ok('save Nuan as the only one for Pregnancy Massage', r.s === 200 && r.b?.treatment?.therapist_ids === String(nuan), r.b);
  r = await api.j(`/api/treatments/${preg}`, { method: 'PUT', body: { active: true } });
  ok('Hide/Restore (no list in the body) keeps the list', r.s === 200 && r.b?.treatment?.therapist_ids === String(nuan), r.b);
  r = await api.j('/api/treatments');
  ok('treatment list carries therapist_ids for the till', (r.b?.treatments || []).find((t) => t.id === preg)?.therapist_ids === String(nuan), r.b);
  ok('"2, 6" → [2, 6]; blank or junk = everyone', JSON.stringify(parseTherapistIds('2, 6')) === '[2,6]' && parseTherapistIds('') === null && parseTherapistIds('abc') === null);

  console.log('Online booking pop-up:');
  r = await api.j(`/api/widget/therapists?date=${fri}&treatment_id=${preg}`);
  ok('Friday + Pregnancy: nobody to pick (Money not offered, Nuan off)', r.s === 200 && ids(r).length === 0 && r.b?.limited === true, r.b);
  r = await api.j(`/api/widget/therapists?date=${mon}&treatment_id=${preg}`);
  ok('Monday + Pregnancy: only Nuan', r.s === 200 && JSON.stringify(ids(r)) === JSON.stringify([nuan]), r.b);
  r = await api.j(`/api/widget/therapists?date=${fri}&treatment_id=${thai}`);
  ok('a treatment with no list is unchanged (Money offered for Thai)', r.s === 200 && ids(r).includes(money) && r.b?.limited === false, r.b);
  r = await api.j(`/api/widget/availability?treatment_id=${preg}&date=${fri}`);
  ok('Friday + Pregnancy: no times', r.s === 200 && r.b?.slots?.length === 0, r.b);
  r = await api.j(`/api/widget/availability?treatment_id=${preg}&date=${fri}&therapist_id=${money}`);
  ok('Friday + Pregnancy + Money named: still no times', r.s === 200 && r.b?.slots?.length === 0, r.b);
  r = await api.j(`/api/widget/availability?treatment_id=${preg}&date=${mon}`);
  const monSlots = r.b?.slots || [];
  ok('Monday + Pregnancy: times offered', r.s === 200 && monSlots.length > 0, r.b);

  const booking = (body) => api.j('/api/widget/book', { method: 'POST', body: {
    name: `Online ${h.tag}`, phone: `07000${h.tag}`, gdpr_consent: true, ...body } });
  r = await booking({ treatment_id: preg, starts_at: `${fri}T12:00:00.000Z`, therapist_id: money });
  ok('booking Pregnancy with Money is refused, and says why', r.s === 409 && /doesn.t do this treatment/.test(r.b?.error || ''), r.b);
  r = await booking({ treatment_id: preg, starts_at: monSlots[0]?.starts_at, therapist_id: money });
  ok('…on a day Nuan works too', r.s === 409, r.b);
  r = await booking({ treatment_id: preg, starts_at: monSlots[0]?.starts_at, therapist_id: null });
  const online = r.b?.appointment?.id;
  ok('"Any available" Pregnancy on Monday books Nuan', r.s === 201 && online && (await h.row('appointments', online)).therapist_id === nuan, r.b);
  r = await api.j(`/api/widget/availability?treatment_id=${thai}&date=${fri}&therapist_id=${money}`);
  r = await booking({ treatment_id: thai, starts_at: r.b?.slots?.[0]?.starts_at, therapist_id: money });
  ok('Thai with Money on Friday still books', r.s === 201, r.b);

  console.log('Treatwell / any auto-assign (shared slot finder):');
  const auto = await computeAvailability({ treatment_id: preg, date: mon, therapist_id: null });
  ok('every Pregnancy slot offers only Nuan', auto.length > 0 && auto.every((s) => s.therapists.length === 1 && s.therapists[0] === nuan), auto[0]);
  ok('no Pregnancy slot at all on Friday', (await computeAvailability({ treatment_id: preg, date: fri, therapist_id: null })).length === 0);

  console.log('Customer reschedule page (a booking made before the shop set the list):');
  const c = await h.client('Online customer');
  const early = await h.appt({ client: c, treatment: preg, therapist: money, date: fri, start: '16:30', end: '17:30', source: 'online' });
  r = await api.j(`/api/widget/availability?treatment_id=${preg}&date=${mon}&therapist_id=${money}`);
  const newSlot = (r.b?.slots || []).find((s) => s.starts_at !== monSlots[0]?.starts_at);
  ok('my-booking page shows Nuan\'s times, not "no times"', r.s === 200 && !!newSlot, r.b);
  const tok = encodeURIComponent(bookingToken(early));
  r = await api.j(`/api/booking/by-token/${tok}`, { method: 'PUT', body: { starts_at: newSlot?.starts_at, therapist_id: money } });
  ok('moving it while naming Money is refused', r.s === 409 && /doesn.t do this treatment/.test(r.b?.error || ''), r.b);
  r = await api.j(`/api/booking/by-token/${tok}`, { method: 'PUT', body: { starts_at: newSlot?.starts_at } });
  ok('moving it to Monday puts it with Nuan', r.s === 200 && (await h.row('appointments', early)).therapist_id === nuan, r.b);

  console.log('Till (cover allowed, never silent):');
  r = await api.j(`/api/appointments/availability?treatment_id=${preg}&date=${fri}`);
  ok('"Any available" offers no Friday Pregnancy times', r.s === 200 && r.b?.slots?.length === 0, r.b);
  r = await api.j(`/api/appointments/availability?treatment_id=${preg}&date=${fri}&therapist_id=${money}`);
  ok('naming Money (cover) still shows times', r.s === 200 && r.b?.slots?.length > 0, r.b);
  r = await api.j('/api/appointments', { method: 'POST', body: { client_id: c, treatment_id: preg, therapist_id: money, starts_at: `${fri}T11:00:00.000Z` } });
  ok('reception can still book Money as cover', r.s === 200 || r.s === 201, r.b);
  r = await api.j(`/api/appointments?date=${fri}`);
  const row = (r.b?.appointments || []).find((a) => a.treatment_id === preg && a.therapist_id === money);
  ok('the timetable gets the list, so the card shows ⚠', row && row.treatment_therapist_ids === String(nuan), row);
  ok('booking form warns when the therapist is not on the list', /data-testid="treatment-staff-warning"/.test(src('client/src/components/NewAppointmentModal.jsx'))
    && /notOnList \? ' · doesn’t do this treatment'/.test(src('client/src/components/NewAppointmentModal.jsx')));
  ok('booking details (phone + till) show the mismatch', /data-testid="treatment-staff-mismatch"/.test(src('client/src/screens/AppointmentScreen.jsx'))
    && /staffMismatch\(selected, allTherapists\)/.test(src('client/src/screens/AppointmentScreen.jsx'))
    && /staffMismatch\(a, \[\]\)/.test(src('client/src/screens/AppointmentScreen.jsx')));
  ok('treatment editor has "Who can do this treatment"', /Who can do this treatment/.test(src('client/src/screens/admin/TreatmentMenuSection.jsx'))
    && /therapist_ids,\n/.test(src('client/src/screens/admin/TreatmentMenuSection.jsx')));
  ok('pop-up asks for the therapists of THIS treatment', /params\.push\('treatment_id=' \+ state\.treatmentId\)/.test(src('client/public/widget.js'))
    && /go\(2\); loadTherapistsForDate\(state\.date\);/.test(src('client/public/widget.js')));

  console.log('Clearing the list:');
  r = await api.j(`/api/treatments/${preg}`, { method: 'PUT', body: { therapist_ids: [] } });
  // Stored as '' not NULL: the offline till's sync skips null columns, so a
  // NULL would leave a till still filtering to Nuan (Krit's review, 10 Dec).
  ok('empty list = every therapist again, stored as \'\' so offline tills get it', r.s === 200 && r.b?.treatment?.therapist_ids === '', r.b);
  ok('the till sync really does skip nulls (why it must not be NULL)', /row\[c\] !== null/.test(src('src/services/syncService.js')));
  r = await api.j(`/api/widget/therapists?date=${fri}&treatment_id=${preg}`);
  ok('Money offered for Pregnancy again', ids(r).includes(money) && r.b?.limited === false, r.b);

  api.close();
  h.done();
})().catch((e) => { console.log('CRASH', e); process.exit(1); });
