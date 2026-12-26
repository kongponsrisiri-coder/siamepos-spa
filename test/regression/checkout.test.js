// SPA-REGRESSION-001 — taking money. Every payment method closes a bill, and
// the reports count it in the right place (cash must match the drawer).
'use strict';
const h = require('./helpers');
const { pool, ok } = h;

(async () => {
  await h.initSchema();
  const staff = { id: await h.admin(), name: 'Admin', role: 'admin' };
  const api = h.server({
    '/api/appointments': 'src/routes/appointments.js',
    '/api/bills':        'src/routes/bills.js',
    '/api/vouchers':     'src/routes/vouchers.js',
    '/api/reports':      'src/routes/reports.js',
  }, staff);
  const today = new Date().toISOString().slice(0, 10);
  const t = await h.treatment(`Checkout 60 ${h.tag}`, 60, 70);
  const c = await h.client('Checkout Client');
  const th = await h.therapist('Pay');
  const money = async () => {
    const r = await api.j(`/api/reports/trading?from=${today}&to=${today}`);
    const m = {};
    for (const x of r.b?.payment_breakdown?.money_taken || []) m[x.payment_method] = Number(x.revenue);
    return m;
  };
  const bill = async () => {
    const a = (await pool.query(
      `INSERT INTO appointments (client_id, treatment_id, therapist_id, starts_at, ends_at, status, source, price_at_booking)
       VALUES ($1, $2, $3, now(), now() + interval '1 hour', 'booked', 'phone', 70) RETURNING id`, [c, t, th])).rows[0].id;
    const r = await api.j('/api/bills', { method: 'POST', body: { appointment_id: a } });
    return r.b?.bill;
  };

  console.log('Checkout:');
  const before = await money();
  for (const m of ['cash', 'card', 'bank_transfer']) {
    const b = await bill();
    const r = await api.j(`/api/bills/${b.id}/pay`, { method: 'POST', body: { method: m } });
    ok(`pay £70 by ${m}`, r.s === 200, r.b);
  }
  const s = await bill();
  let r = await api.j(`/api/bills/${s.id}/pay`, { method: 'POST', body: { method: 'split', split_payments: [{ method: 'cash', amount: 30 }, { method: 'card', amount: 40 }] } });
  ok('split £30 cash + £40 card', r.s === 200, r.b);
  const bad = await bill();
  r = await api.j(`/api/bills/${bad.id}/pay`, { method: 'POST', body: { method: 'cheque' } });
  ok('unknown payment method refused', r.s >= 400 && r.s < 500, r.b);

  const after = await money();
  const diff = (k) => Math.round(((after[k] || 0) - (before[k] || 0)) * 100) / 100;
  ok('Trading: cash +£100 (70 + 30 split)', diff('cash') === 100, { before, after });
  ok('Trading: card +£110 (70 + 40 split)', diff('card') === 110, { before, after });
  ok('Trading: bank transfer +£70', diff('bank_transfer') === 70, { before, after });
  const z = await api.j(`/api/reports/z-report?date=${today}`);
  ok('Z report opens', z.s === 200, z.b);

  console.log('Treatwell prepaid (SPA-TREATWELL-PREPAID-001):');
  // The shop's own catch-all treatment is priced £0; the email price (£45) is the bill.
  const tw0 = await h.treatment(`TW prepaid 30 mins ${h.tag}`, 30, 0);
  const twa = (await pool.query(
    `INSERT INTO appointments (client_id, treatment_id, therapist_id, starts_at, ends_at, status, source, price_at_booking, treatwell_payment_type)
     VALUES ($1, $2, $3, now(), now() + interval '30 min', 'booked', 'treatwell', 45, 'full') RETURNING id`, [c, tw0, th])).rows[0].id;
  r = await api.j('/api/bills', { method: 'POST', body: { appointment_id: twa } });
  const twb = r.b?.bill;
  ok('bill shows Treatwell price £45, not the £0 treatment', twb && Number(twb.total) === 45, r.b);
  r = await api.j(`/api/bills/${twb.id}/pay`, { method: 'POST', body: { method: 'treatwell' } });
  ok('tap Treatwell closes the prepaid bill', r.s === 200 && r.b?.bill?.payment_status === 'paid', r.b);
  const twAfter = await money();
  ok('Trading: Treatwell +£45, cash unchanged', Math.round((twAfter.treatwell || 0) - (after.treatwell || 0)) === 45 && diff('cash') === Math.round((twAfter.cash || 0) - (before.cash || 0)), twAfter);
  const twu = (await pool.query(
    `INSERT INTO appointments (client_id, treatment_id, therapist_id, starts_at, ends_at, status, source, price_at_booking, treatwell_payment_type)
     VALUES ($1, $2, $3, now(), now() + interval '30 min', 'booked', 'treatwell', 45, 'unpaid') RETURNING id`, [c, tw0, th])).rows[0].id;
  const twub = (await api.j('/api/bills', { method: 'POST', body: { appointment_id: twu } })).b?.bill;
  r = await api.j(`/api/bills/${twub.id}/pay`, { method: 'POST', body: { method: 'treatwell' } });
  ok('Treatwell UNPAID booking refuses the Treatwell button (collect at till)', r.s === 409, r.b);

  console.log('Treatwell prepaid owes nothing at the till (SPA-TW-PREPAID-DUE-001):');
  const mkTw = async () => (await pool.query(
    `INSERT INTO appointments (client_id, treatment_id, therapist_id, starts_at, ends_at, status, source, price_at_booking, treatwell_payment_type)
     VALUES ($1, $2, $3, now(), now() + interval '30 min', 'booked', 'treatwell', 45, 'full') RETURNING id`, [c, tw0, th])).rows[0].id;
  const m0 = await money();
  let b1 = (await api.j('/api/bills', { method: 'POST', body: { appointment_id: await mkTw() } })).b.bill;
  r = await api.j(`/api/bills/${b1.id}/pay`, { method: 'POST', body: { method: 'cash' } });
  ok('staff press Cash on a prepaid £45 bill → closes as Treatwell, till takes £0', r.s === 200 && r.b?.bill?.payment_method === 'treatwell', r.b);
  let b2 = (await api.j('/api/bills', { method: 'POST', body: { appointment_id: await mkTw() } })).b.bill;
  r = await api.j(`/api/bills/${b2.id}/items`, { method: 'POST', body: { kind: 'retail', name: 'Balm', quantity: 1, unit_price: 10 } });
  ok('add a £10 product to a prepaid bill', (r.s === 200 || r.s === 201) && Number(r.b?.bill?.total) === 55, r.b);
  r = await api.j(`/api/bills/${b2.id}/pay`, { method: 'POST', body: { method: 'treatwell' } });
  ok('Treatwell button refuses when £10 extra is due (extras are till money)', r.s === 409 && r.b?.code === 'marketplace_extra_due' && r.b?.still_due === 10, r.b);
  r = await api.j(`/api/bills/${b2.id}/pay`, { method: 'POST', body: { method: 'cash' } });
  const parts = r.b?.bill?.split_payments || [];
  ok('Cash takes only the £10; £45 credited to Treatwell in the breakdown', r.s === 200 && parts.some((x) => x.method === 'treatwell' && Number(x.amount) === 45) && parts.some((x) => x.method === 'cash' && Number(x.amount) === 10), r.b);
  let b3 = (await api.j('/api/bills', { method: 'POST', body: { appointment_id: await mkTw() } })).b.bill;
  await api.j(`/api/bills/${b3.id}/items`, { method: 'POST', body: { kind: 'retail', name: 'Oil', quantity: 1, unit_price: 10 } });
  r = await api.j(`/api/bills/${b3.id}/pay`, { method: 'POST', body: { method: 'split', split_payments: [{ method: 'card', amount: 10 }] } });
  ok('Split of just the £10 extra is accepted (sum = till balance)', r.s === 200, r.b);
  const m1 = await money();
  const d = (k) => Math.round(((m1[k] || 0) - (m0[k] || 0)) * 100) / 100;
  ok('Trading: Treatwell +£135, cash +£10, card +£10', d('treatwell') === 135 && d('cash') === 10 && d('card') === 10, { m0, m1 });

  console.log('Paid in full on the shop website owes nothing at the till (SPA-ONLINE-PREPAID-DUE-001):');
  // Highbury 30 Nov: £65 taken online when booking (full_prepay), reception took
  // £65 cash again. The till must record £0 cash, whatever button staff press.
  const mkOnline = async (deposit) => (await pool.query(
    `INSERT INTO appointments (client_id, treatment_id, therapist_id, starts_at, ends_at, status, source, price_at_booking, deposit_amount)
     VALUES ($1, $2, $3, now(), now() + interval '1 hour', 'booked', 'online', 70, $4) RETURNING id`, [c, t, th, deposit])).rows[0].id;
  const o0 = await money();
  for (const m of ['cash', 'card']) {
    const ob = (await api.j('/api/bills', { method: 'POST', body: { appointment_id: await mkOnline(70) } })).b.bill;
    r = await api.j(`/api/bills/${ob.id}/pay`, { method: 'POST', body: { method: m } });
    const rows = r.b?.bill?.split_payments || [];
    ok(`press ${m} on a £70 paid-online bill → closes, breakdown is ONLY the £70 online payment`,
      r.s === 200 && r.b?.bill?.payment_status === 'paid' && rows.length === 1 && rows[0].method === 'deposit' && Number(rows[0].amount) === 70, r.b);
  }
  const pb = (await api.j('/api/bills', { method: 'POST', body: { appointment_id: await mkOnline(20) } })).b.bill;
  r = await api.j(`/api/bills/${pb.id}/pay`, { method: 'POST', body: { method: 'cash' } });
  const prows = r.b?.bill?.split_payments || [];
  ok('£20 online deposit on £70: cash takes only the £50 balance', r.s === 200 && prows.some((x) => x.method === 'deposit' && Number(x.amount) === 20) && prows.some((x) => x.method === 'cash' && Number(x.amount) === 50), r.b);
  const o1 = await money();
  const od = (k) => Math.round(((o1[k] || 0) - (o0[k] || 0)) * 100) / 100;
  ok('Trading: cash +£50 only, card unchanged — the online £140 is not counted as till money', od('cash') === 50 && od('card') === 0, { o0, o1 });

  console.log('Hours worked count the real time (SPA-HOURS-ACTUAL-001):');
  const ea = await h.therapist('Ext A'), eb = await h.therapist('Ext B');
  const hours = async () => {
    const rr = await api.j(`/api/reports/therapist?from=${today}&to=${today}`);
    const m = {};
    for (const x of rr.b?.therapists || []) m[x.id] = Number(x.minutes_worked);
    return m;
  };
  const payFor = async (apptId, method = 'cash') => {
    const bb = (await api.j('/api/bills', { method: 'POST', body: { appointment_id: apptId } })).b?.bill;
    return api.j(`/api/bills/${bb.id}/pay`, { method: 'POST', body: { method } });
  };
  const x1 = await h.appt({ client: c, treatment: t, therapist: ea, start: '10:00', end: '11:00' });
  r = await api.j(`/api/appointments/${x1}/extend`, { method: 'POST', body: { minutes: 30 } });
  ok('extend a 60-min booking by 30 min (same therapist)', r.s === 200 && r.b?.mode === 'same', r.b);
  r = await payFor(x1);
  ok('pay the extended bill', r.s === 200, r.b);
  let hw = await hours();
  ok('report: therapist worked 1h 30m, not the catalogue 1h', hw[ea] === 90, hw);
  const x2 = await h.appt({ client: c, treatment: t, therapist: ea, start: '13:00', end: '14:00' });
  r = await api.j(`/api/appointments/${x2}/extend`, { method: 'POST', body: { minutes: 30, therapist_id: eb } });
  ok('hand the extra 30 min to another therapist', r.s === 200 && r.b?.mode === 'handover', r.b);
  r = await payFor(x2);
  hw = await hours();
  ok('report: first therapist 2h 30m, hand-over therapist 30m (no bill of her own)', r.s === 200 && hw[ea] === 150 && hw[eb] === 30, hw);
  const x3 = await h.appt({ client: c, treatment: t, therapist: eb, start: '16:00', end: '17:30', source: 'treatwell' });
  r = await payFor(x3);
  hw = await hours();
  ok('a 90-min Treatwell booking on a 60-min treatment counts 90', r.s === 200 && hw[eb] === 120, hw);

  // SPA-EXTEND-KEEP-001 — Highbury, 4 Dec 2026: Kimmy's 60-min booking was
  // extended +15, then the treatment was changed and the end snapped back to
  // the menu length, so the report credited 1h instead of 1h 15m.
  const ec = await h.therapist('Ext C');
  const t45 = await h.treatment(`Checkout 45 ${h.tag}`, 45, 50);
  const x4 = await h.appt({ client: c, treatment: t, therapist: ec, start: '18:00', end: '19:00' });
  r = await api.j(`/api/appointments/${x4}/extend`, { method: 'POST', body: { minutes: 15 } });
  ok('extend a 60-min booking by 15 min', r.s === 200, r.b);
  r = await api.j(`/api/appointments/${x4}`, { method: 'PUT', body: { treatment_id: t45 } });
  const len = async (id) => Number((await pool.query(
    `SELECT ROUND(EXTRACT(EPOCH FROM (ends_at - starts_at)) / 60)::int AS m FROM appointments WHERE id = $1`, [id])).rows[0].m);
  ok('changing the treatment keeps the extended 15 min on top (45 + 15 = 60)', r.s === 200 && (await len(x4)) === 60, { s: r.s, len: await len(x4) });
  r = await api.j(`/api/appointments/${x4}`, { method: 'PUT', body: { treatment_id: t } });
  ok('changing it back gives 60 + 15 = 75, not the bare menu 60', r.s === 200 && (await len(x4)) === 75, { s: r.s, len: await len(x4) });
  r = await payFor(x4);
  hw = await hours();
  ok('report: therapist credited 1h 15m after the treatment was changed', r.s === 200 && hw[ec] === 75, hw);

  console.log('Deposits and vouchers:');
  const da = (await pool.query(
    `INSERT INTO appointments (client_id, treatment_id, therapist_id, starts_at, ends_at, status, source, price_at_booking)
     VALUES ($1, $2, $3, now() + interval '2 hours', now() + interval '3 hours', 'booked', 'phone', 70) RETURNING id`, [c, t, th])).rows[0].id;
  r = await api.j(`/api/appointments/${da}/deposit-manual`, { method: 'POST', body: { amount: 20, method: 'cash' } });
  ok('take a £20 cash deposit', r.s === 200, r.b);
  r = await api.j('/api/vouchers', { method: 'POST', body: { value: 40, purchased_by: 'Buyer', purchased_for: 'Friend', payment_method: 'card' } });
  ok('sell a £40 gift voucher by card', r.s === 200 || r.s === 201, r.b);

  // SPA-VOUCHER-SPLIT-002 — Highbury, Nov 2026: a session package paid £60
  // cash + £112.50 card showed on its own "Split £172.50" card in the MONTH
  // report (Reports → From/To) and the £60 was missing from Cash. -001 had
  // only fixed the daily Trading / Z report.
  console.log('Split voucher / package sale in every report (SPA-VOUCHER-SPLIT-002):');
  const month = async () => {
    const rr = await api.j(`/api/reports/therapist?from=${today}&to=${today}`);
    const m = {};
    for (const x of rr.b?.payment_breakdown?.money_taken || []) m[x.payment_method] = Number(x.revenue);
    return m;
  };
  const vm0 = await month(), vd0 = await money();
  r = await api.j('/api/vouchers', { method: 'POST', body: {
    value: 172.5, voucher_type: 'sessions', total_sessions: 5, purchased_by: 'Buyer', payment_method: 'split',
    split_payments: [{ method: 'cash', amount: 60 }, { method: 'card', amount: 112.5 }] } });
  ok('sell a £172.50 package: £60 cash + £112.50 card', r.s === 200 || r.s === 201, r.b);
  const vm1 = await month(), vd1 = await money();
  const vmd = (k) => Math.round(((vm1[k] || 0) - (vm0[k] || 0)) * 100) / 100;
  const vdd = (k) => Math.round(((vd1[k] || 0) - (vd0[k] || 0)) * 100) / 100;
  ok('month report: Cash +£60, Card +£112.50', vmd('cash') === 60 && vmd('card') === 112.5, { vm0, vm1 });
  ok('month report: no "Split" line', !('split' in vm1), vm1);
  ok('daily Trading agrees: Cash +£60, Card +£112.50', vdd('cash') === 60 && vdd('card') === 112.5, { vd0, vd1 });
  const zz = await api.j(`/api/reports/z-report?date=${today}`);
  ok('Z report has no "Split" line either', !(zz.b?.payment_breakdown?.money_taken || []).some((x) => x.payment_method === 'split'), zz.b?.payment_breakdown);

  // SPA-VOUCHER-ZERO-VALUE-001 — Highbury, 26 Dec 2026: "Redeem 0 ไม่ได้อ่ะค่ะ
  // เป็น v ที่ให้ ลด ฟรี". The shop made a Comp voucher at £0 for a 50%-off
  // promotion; the till could never redeem it (button greyed at £0.00).
  console.log('£0 free / discount voucher can be marked used (SPA-VOUCHER-ZERO-VALUE-001):');
  r = await api.j('/api/vouchers', { method: 'POST', body: { value: 0, purchased_for: 'A customer', payment_method: 'comp' } });
  ok('make a £0 Comp (free / discount) voucher', (r.s === 200 || r.s === 201) && r.b?.voucher?.status === 'active', r.b);
  const zv = r.b?.voucher;
  const zb = await bill();
  r = await api.j(`/api/bills/${zb.id}/discount`, { method: 'PUT', body: { discount: 35, reason: '50% promo' } });
  ok('staff type the 50% discount (£70 → £35)', r.s === 200 && Number(r.b?.bill?.total) === 35, r.b);
  r = await api.j(`/api/vouchers/${zv.id}/redeem`, { method: 'POST', body: { amount: 0, bill_id: zb.id } });
  ok('redeem £0 = mark the voucher used', r.s === 200 && Number(r.b?.amount_used) === 0, r.b);
  let zrow = (await pool.query('SELECT status, remaining_value FROM vouchers WHERE id = $1', [zv.id])).rows[0];
  ok('the voucher now reads "used"', zrow?.status === 'used', zrow);
  r = await api.j(`/api/bills/${zb.id}/pay`, { method: 'POST', body: { method: 'voucher' } });
  ok('it cannot close the bill while £35 is still owed', r.s >= 400 && r.s < 500, r.b);
  r = await api.j(`/api/bills/${zb.id}/pay`, { method: 'POST', body: { method: 'cash' } });
  ok('the £35 left is paid by cash', r.s === 200 && Number(r.b?.bill?.total) === 35, r.b);
  r = await api.j(`/api/vouchers/${zv.id}/redeem`, { method: 'POST', body: { amount: 0, bill_id: (await bill()).id } });
  ok('a used discount voucher cannot be used a second time', r.s === 400, r.b);
  // Discounted all the way to £0 (a free treatment): the voucher closes the bill.
  r = await api.j('/api/vouchers', { method: 'POST', body: { value: 0, purchased_for: 'A customer', payment_method: 'comp' } });
  const zf = r.b?.voucher;
  const zfb = await bill();
  await api.j(`/api/bills/${zfb.id}/discount`, { method: 'PUT', body: { discount: 70, reason: 'Free treatment' } });
  r = await api.j(`/api/vouchers/${zf.id}/redeem`, { method: 'POST', body: { amount: 0, bill_id: zfb.id } });
  ok('free treatment: £0 voucher marked used on a £0 bill', r.s === 200, r.b);
  r = await api.j(`/api/bills/${zfb.id}/pay`, { method: 'POST', body: { method: 'voucher' } });
  ok('free treatment: bill closes as voucher, £0 taken', r.s === 200 && Number(r.b?.bill?.total) === 0, r.b);
  // A voucher that still holds money must never be "redeemed" for £0.
  r = await api.j('/api/vouchers', { method: 'POST', body: { value: 40, purchased_for: 'Friend', payment_method: 'cash' } });
  const zm = r.b?.voucher;
  r = await api.j(`/api/vouchers/${zm.id}/redeem`, { method: 'POST', body: { amount: 0, bill_id: (await bill()).id } });
  zrow = (await pool.query('SELECT status, remaining_value FROM vouchers WHERE id = $1', [zm.id])).rows[0];
  ok('a £40 voucher refuses a £0 redeem and keeps its £40', r.s === 400 && zrow?.status === 'active' && Number(zrow?.remaining_value) === 40, { r: r.b, zrow });

  api.close();
  h.done();
})().catch((e) => { console.log('CRASH', e); process.exit(1); });
