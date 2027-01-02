// SPA-CHAT-PAID-001 — a website-chat booking that was PAID must reach the till.
// Highbury, 2 Jan 2027: a customer booked in the website chat and paid the
// deposit; the booking never showed. Confirming the hold depended only on
// Stripe's webhook, which never arrived at that shop, so the sweeper cancelled
// the paid booking 30 minutes later. Every way a paid hold can be noticed is
// checked here — thank-you page, once-a-minute check, sweeper, webhook routine,
// the till's Payment Links list — plus the refusals that must still happen.
'use strict';
const fs = require('fs');
const path = require('path');
const h = require('./helpers');
const { pool, ok } = h;
const ROOT = path.resolve(__dirname, '../..');

// A pretend Stripe: sessions[id] = { payment_status } ; down = Stripe unreachable.
const stripe = { sessions: {}, down: false, created: [], expired: [] };
const fake = {
  mode: 'own', opts: undefined, siampay: null,
  s: { checkout: { sessions: {
    create: async (params) => { const id = `cs_test_new${stripe.created.length}`; stripe.created.push(params); stripe.sessions[id] = { payment_status: 'unpaid' }; return { id, url: `https://pay.example/${id}` }; },
    retrieve: async (id) => { if (stripe.down) throw new Error('stripe unreachable'); if (!stripe.sessions[id]) throw new Error('no such session'); return { id, payment_intent: `pi_${id}`, ...stripe.sessions[id] }; },
    expire: async (id) => { stripe.expired.push(id); },
  } } },
};
require(path.join(ROOT, 'src/services/stripeGateway.js')).gateway = () => fake;

(async () => {
  await h.initSchema();
  await pool.query("UPDATE therapists SET active = FALSE WHERE role = 'therapist'");
  await pool.query('UPDATE rooms SET active = FALSE');
  const tools = require(path.join(ROOT, 'src/services/conciergeTools.js'));
  const staff = { id: await h.admin(), name: 'Admin', role: 'admin' };
  const api = h.server({ '/api/payment-links': 'src/routes/paymentLinks.js' }, staff);
  const th = await h.therapist('Chat', { from: '00:00', to: '23:59' });
  const tr = await h.treatment(`Chat Thai ${h.tag}`, 60, 60);
  const cl = await h.client('Chat customer');
  const emitted = [];
  const io = { emit: (name, row) => emitted.push([name, row.id]) };

  // A held chat booking with a £20 deposit link, like hold_slot leaves it.
  let n = 0;
  async function hold({ expiredMinsAgo = null, paid = false } = {}) {
    n += 1;
    const hh = String(n).padStart(2, '0');
    const id = await h.appt({ client: cl, treatment: tr, therapist: th, start: `${hh}:00`, end: `${hh}:59`, source: 'online', status: 'held' });
    const exp = new Date(Date.now() + (expiredMinsAgo === null ? 20 : -expiredMinsAgo) * 60000).toISOString();
    await pool.query("UPDATE appointments SET payment_status = 'deposit_pending', deposit_amount = 20, hold_expires_at = $2 WHERE id = $1", [id, exp]);
    const sid = `cs_test_${h.tag}_${n}`;
    stripe.sessions[sid] = { payment_status: paid ? 'paid' : 'unpaid' };
    await pool.query(
      `INSERT INTO payment_links (purpose, amount, currency, description, status, stripe_session_id, url, appointment_id, expires_at)
       VALUES ('deposit', 20, 'gbp', 'Deposit', 'pending', $1, 'https://pay.example', $2, $3)`, [sid, id, exp]);
    return { id, sid };
  }
  const appt = (id) => h.row('appointments', id);
  const link = async (sid) => (await pool.query('SELECT * FROM payment_links WHERE stripe_session_id = $1', [sid])).rows[0];

  console.log('The Highbury case — paid, no webhook, hold time runs out:');
  let b = await hold({ expiredMinsAgo: 1, paid: true });
  let r = await tools.releaseExpiredHolds(io);
  let a = await appt(b.id);
  ok('the paid booking is NOT cancelled', a.status !== 'cancelled', a.status);
  ok('it becomes a real booking, deposit paid', a.status === 'booked' && a.payment_status === 'deposit_paid' && Number(a.deposit_amount) === 20 && a.hold_expires_at === null, a);
  ok('the payment link shows Paid', (await link(b.sid)).status === 'paid');
  ok('the till is told (appointment_confirmed)', emitted.some((e) => e[0] === 'appointment_confirmed' && e[1] === b.id), emitted);
  ok('nothing released', r.released === 0, r);

  console.log('Paid, still inside the hold time:');
  b = await hold({ paid: true });
  r = await tools.confirmPaidHolds(io);
  a = await appt(b.id);
  ok('once-a-minute check confirms it', r.confirmed === 1 && a.status === 'booked' && a.payment_status === 'deposit_paid', { r, s: a.status });
  emitted.length = 0;
  await tools.confirmPaidSession({ id: b.sid, payment_intent: 'pi_x' }, io);
  await tools.confirmPaidHolds(io);
  ok('a second notice of the same payment does nothing (no second pop-up)', emitted.length === 0, emitted);

  console.log('Thank-you page (Stripe sends the customer back with the session id):');
  b = await hold({ paid: true });
  r = await tools.confirmSessionById(b.sid, io);
  ok('booking confirmed as the page opens', r && r.status === 'booked' && (await appt(b.id)).status === 'booked', r);
  b = await hold();
  r = await tools.confirmSessionById(b.sid, io);
  ok('NOT paid at Stripe → stays held, whatever the page address says', r === null && (await appt(b.id)).status === 'held');
  ok('an unknown or junk session id is ignored', (await tools.confirmSessionById('cs_test_unknown', io)) === null && (await tools.confirmSessionById("x' OR 1=1", io)) === null);
  const server = fs.readFileSync(path.join(ROOT, 'src/server.js'), 'utf8');
  ok('/pay-thanks calls it', /app\.get\('\/pay-thanks'[\s\S]{0,400}confirmSessionById\(req\.query\.session_id/.test(server));
  ok('the sweeper passes the till connection', server.includes("releaseExpiredHolds(app.get('io'))"));

  console.log('Stripe webhook (when it does arrive):');
  b = await hold({ paid: true });
  r = await tools.confirmPaidSession({ id: b.sid, payment_intent: 'pi_hook' }, io);
  a = await appt(b.id);
  ok('held → booked, payment id kept', r.status === 'booked' && a.deposit_stripe_id === 'pi_hook', a);
  ok('the webhook uses the shared routine', fs.readFileSync(path.join(ROOT, 'src/routes/stripe.js'), 'utf8').includes('conciergeTools.confirmPaidSession(session'));

  console.log('Till → Payment Links list notices the payment first:');
  b = await hold({ expiredMinsAgo: 1, paid: true });
  r = await api.j('/api/payment-links');
  a = await appt(b.id);
  ok('list shows Paid and the booking is confirmed (not left held)', r.s === 200 && r.b.links.find((l) => l.stripe_session_id === b.sid)?.status === 'paid' && a.status === 'booked', a.status);
  await tools.releaseExpiredHolds(io);
  ok('the sweeper then leaves it alone', (await appt(b.id)).status === 'booked');

  console.log('What must still happen:');
  b = await hold({ expiredMinsAgo: 1 });
  r = await tools.releaseExpiredHolds(io);
  a = await appt(b.id);
  ok('an UNPAID hold past its time is released', r.released === 1 && a.status === 'cancelled' && a.payment_status === 'none', { r, s: a.status });
  ok('its link is expired here and at Stripe', (await link(b.sid)).status === 'expired' && stripe.expired.includes(b.sid));
  b = await hold();
  await tools.releaseExpiredHolds(io);
  ok('an unpaid hold still inside its time is kept', (await appt(b.id)).status === 'held');
  await pool.query("UPDATE appointments SET status = 'cancelled' WHERE id = $1", [b.id]);
  r = await tools.confirmPaidSession({ id: b.sid }, io);
  ok('a booking the shop cancelled is not brought back by a payment', r === null && (await appt(b.id)).status === 'cancelled');

  console.log('Stripe cannot be reached:');
  b = await hold({ expiredMinsAgo: 1, paid: true });
  stripe.down = true;
  r = await tools.releaseExpiredHolds(io);
  ok('the hold is kept, not cancelled on a guess', r.released === 0 && (await appt(b.id)).status === 'held');
  const old = await hold({ expiredMinsAgo: 121 });
  r = await tools.releaseExpiredHolds(io);
  ok('…but not for ever: released after 2 hours', r.released === 1 && (await appt(old.id)).status === 'cancelled', r);
  stripe.down = false;
  await tools.releaseExpiredHolds(io);
  ok('Stripe back → the paid one is confirmed', (await appt(b.id)).status === 'booked');

  console.log('A new chat booking (hold_slot):');
  await pool.query('UPDATE treatments SET online_bookable = TRUE WHERE id = $1', [tr]);
  await pool.query("INSERT INTO settings (key, value) VALUES ('deposit_model','fixed_amount'), ('deposit_amount','20') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value");
  const { computeAvailability } = require(path.join(ROOT, 'src/services/availability.js'));
  const day = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  const slots = await computeAvailability({ treatment_id: tr, date: day });
  r = slots[0] ? await tools.holdSlot({ treatment_id: tr, slot_datetime: slots[0].starts_at, customer: { name: 'A customer', email: 'a@example.com', channel: 'web' } }) : null;
  ok('a slot is held with a payment link', r && r.status === 'held' && !!r.checkout_url, r || slots.length);
  ok('Stripe is told to send the customer back with the session id', /session_id=\{CHECKOUT_SESSION_ID\}/.test(stripe.created[0]?.success_url || ''), stripe.created[0]?.success_url);

  api.close();
  h.done();
})().catch((e) => { console.log('  ✗ crashed:', e.stack); process.exit(1); });
