// SPA-REGRESSION-001 — the loyalty card. A paid direct visit earns a stamp;
// marketplace visits, small bills and unpaid bills never do; and a shop that
// turns the card on late can count its past visits once (SPA-LOYALTY-BACKFILL-001,
// Highbury 29 Nov 2026: "ช่วยทำให้รวมย้อนหลังได้มั้ยคะ").
'use strict';
const h = require('./helpers');
const { pool, ok } = h;

(async () => {
  await h.initSchema();
  const staff = { id: await h.admin(), name: 'Admin', role: 'admin' };
  const routes = { '/api/loyalty': 'src/routes/loyalty.js', '/api/bills': 'src/routes/bills.js' };
  const api = h.server(routes, staff);
  const front = h.server(routes, { id: staff.id, name: 'Front desk', role: 'reception' });
  const set = (k, v) => pool.query(`INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [k, v]);
  const events = async (client) => (await pool.query(`SELECT COUNT(*)::int n FROM loyalty_events WHERE client_id = $1 AND type = 'earn'`, [client])).rows[0].n;
  const visits = async (client) => Number((await h.row('clients', client)).loyalty_visits);
  const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

  await set('loyalty_enabled', '0');
  await set('loyalty_tiers', JSON.stringify([{ at_visit: 3, reward: 'Free hot-oil upgrade' }]));
  await set('loyalty_min_spend', '20');
  await pool.query(`DELETE FROM settings WHERE key = 'loyalty_backfilled_at'`);
  const t = await h.treatment(`Loyal 60 ${h.tag}`, 60, 50);
  const th = await h.therapist('Loyal');
  const anna = await h.client('Anna Regular'), ben = await h.client('Ben Once'), cat = await h.client('Cat New');

  // A bill the way the till leaves it after a past visit.
  const pastBill = async (client, ago, { source = 'phone', subtotal = 50, status = 'paid' } = {}) => {
    const a = (await pool.query(
      `INSERT INTO appointments (client_id, treatment_id, therapist_id, starts_at, ends_at, status, source, price_at_booking)
       VALUES ($1, $2, $3, now() - make_interval(days => $4), now() - make_interval(days => $4) + interval '1 hour', 'completed', $5, $6) RETURNING id`,
      [client, t, th, ago, source, subtotal])).rows[0].id;
    return (await pool.query(
      `INSERT INTO bills (appointment_id, subtotal, total, payment_method, payment_status, closed_at)
       VALUES ($1, $2, $2, 'cash', $3, CASE WHEN $3 = 'paid' THEN now() - make_interval(days => $4) END) RETURNING id`,
      [a, subtotal, status, ago])).rows[0].id;
  };

  console.log('Before the card was turned on:');
  await pastBill(anna, 60); await pastBill(anna, 40); await pastBill(anna, 20);
  await pastBill(anna, 30, { source: 'treatwell' });          // marketplace — never earns
  await pastBill(anna, 15, { subtotal: 10 });                 // below the £20 minimum
  await pastBill(anna, 10, { status: 'pending' });            // never paid
  await pastBill(ben, 25);
  ok('card off → no stamps for old visits', (await events(anna)) === 0 && (await visits(anna)) === 0);

  console.log('Card on — live visits earn:');
  await set('loyalty_enabled', '1');
  const live = (await pool.query(
    `INSERT INTO appointments (client_id, treatment_id, therapist_id, starts_at, ends_at, status, source, price_at_booking)
     VALUES ($1, $2, $3, now(), now() + interval '1 hour', 'booked', 'phone', 50) RETURNING id`, [cat, t, th])).rows[0].id;
  let r = await api.j('/api/bills', { method: 'POST', body: { appointment_id: live } });
  r = await api.j(`/api/bills/${r.b.bill.id}/pay`, { method: 'POST', body: { method: 'cash' } });
  ok('paying a direct £50 bill earns visit 1', r.s === 200 && (await visits(cat)) === 1, r.b);
  const tw = (await pool.query(
    `INSERT INTO appointments (client_id, treatment_id, therapist_id, starts_at, ends_at, status, source, price_at_booking, treatwell_payment_type)
     VALUES ($1, $2, $3, now(), now() + interval '1 hour', 'booked', 'treatwell', 50, 'unpaid') RETURNING id`, [cat, t, th])).rows[0].id;
  r = await api.j('/api/bills', { method: 'POST', body: { appointment_id: tw } });
  r = await api.j(`/api/bills/${r.b.bill.id}/pay`, { method: 'POST', body: { method: 'cash' } });
  ok('a Treatwell visit paid at the till earns nothing', r.s === 200 && (await visits(cat)) === 1, r.b);

  console.log('Count past visits (SPA-LOYALTY-BACKFILL-001):');
  r = await front.j('/api/loyalty/backfill', { method: 'POST', body: { from: daysAgo(90), dry_run: false } });
  ok('reception cannot count past visits (owner only)', r.s === 403, r.b);
  // Other test files leave paid bills in the shared database too, so look only at this file's customers.
  const mine = (b) => (b.rows || []).filter((x) => [anna, ben, cat].includes(x.client_id));
  r = await api.j('/api/loyalty/backfill', { method: 'POST', body: { from: daysAgo(90) } });
  const pv = mine(r.b || {});
  ok('preview: 4 visits for 2 customers, 1 would have a reward waiting', r.s === 200 && r.b.dry_run === true && pv.reduce((s, x) => s + x.adds, 0) === 4 && pv.length === 2 && pv.filter((x) => x.reward_ready).length === 1, r.b);
  ok('preview changes nothing', (await visits(anna)) === 0 && (await events(ben)) === 0);
  r = await api.j('/api/loyalty/backfill', { method: 'POST', body: { from: daysAgo(90), dry_run: false } });
  ok('count them: stamps added', r.s === 200 && r.b.added >= 4 && r.b.added === r.b.visits, r.b);
  ok('Anna 3 visits, Ben 1, Cat still 1', (await visits(anna)) === 3 && (await visits(ben)) === 1 && (await visits(cat)) === 1);
  ok('Treatwell, £10 and unpaid bills were not counted', (await events(anna)) === 3);
  r = await api.j(`/api/loyalty/status?client_id=${anna}`);
  ok('Anna now has the visit-3 reward waiting', r.s === 200 && (r.b.available_rewards || []).some((x) => Number(x.at_visit) === 3), r.b);
  r = await api.j('/api/loyalty/backfill', { method: 'POST', body: { from: daysAgo(90), dry_run: false } });
  ok('running it again adds nothing (no double stamps)', r.s === 200 && r.b.added === 0 && (await visits(anna)) === 3, r.b);
  r = await api.j('/api/loyalty/backfill', { method: 'POST', body: { from: daysAgo(90) } });
  ok('preview after counting shows nothing to add', r.s === 200 && r.b.visits === 0, r.b);
  const stamp = (await pool.query(`SELECT value FROM settings WHERE key = 'loyalty_backfilled_at'`)).rows[0];
  ok('Settings remembers when past visits were counted', !!stamp && JSON.parse(stamp.value).visits >= 4, stamp);
  r = await api.j('/api/loyalty/backfill', { method: 'POST', body: {} });
  ok('no start date → refused', r.s === 400, r.b);
  await set('loyalty_enabled', '0');
  r = await api.j('/api/loyalty/backfill', { method: 'POST', body: { from: daysAgo(90) } });
  ok('card off → refused', r.s === 400, r.b);

  api.close(); front.close();
  h.done();
})().catch((e) => { console.log('CRASH', e); process.exit(1); });
