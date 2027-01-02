// SPA-WHATSAPP-AI-001 — SiamSpa "tools" for the WhatsApp AI booking concierge.
//
// These are plain service functions the orchestrator (Stage 2) calls directly,
// and which a thin secret-gated HTTP router (routes/concierge.js) also exposes
// so the same tools can be driven from a prototype (Make.com) or tested alone.
//
// THE GOVERNING RULE (from the ticket): the AI only ever acts through these.
//   • getTreatments / getSpaInfo / checkAvailability read REAL data.
//   • holdSlot creates a *pending* booking (status='held') + a Stripe checkout
//     link, and returns it. The booking is confirmed ONLY when Stripe reports
//     payment (the webhook promotes held → booked). No payment details ever
//     touch the chat.
//   • A hold auto-releases after HOLD_TTL minutes (releaseExpiredHolds sweeper),
//     freeing the slot.

const Stripe = require('stripe');
const { pool } = require('../db/dbAdapter');
const { promoFor, applyPromo } = require('./promotions'); // SPA-PROMO-TIME-001
const { computeAvailability } = require('./availability');

// SIAMPAY-002 — own keys OR SiamPay platform mode (see services/stripeGateway).
const { gateway, sessionFee } = require('./stripeGateway');
function stripeClient() {
  return gateway();
}

const publicUrl = () => (process.env.PUBLIC_API_URL || '').replace(/\/+$/, '');
// SPA-CHATBOT-FIX-001 — 30 min (was 15): Stripe Checkout links live ≥30 min,
// so a 15-min hold meant the link the customer was sent stopped working
// after 15 minutes ("the payment link doesn't work"). Hold and link now expire together.
const HOLD_TTL_MIN = Math.max(30, Number(process.env.CONCIERGE_HOLD_TTL_MIN || 30));

// Human label for a slot in UK time — the model must never have to convert
// a UTC ISO string to a weekday itself (that is how "Friday" became "Saturday").
function ukLabel(iso) {
  const d = new Date(iso);
  return d.toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });
}

function badRequest(message) {
  const e = new Error(message);
  e.status = 400;
  e.code = 'BAD_REQUEST';
  return e;
}

// Deposit policy — identical shape/keys to the widget + payment-links, so a
// concierge hold charges exactly what a website or phone booking would.
async function loadDepositPolicy() {
  const { rows } = await pool.query(
    "SELECT key, value FROM settings WHERE key IN ('deposit_model','deposit_amount','deposit_percentage')",
  );
  const s = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    deposit_model:      s.deposit_model || 'fixed_amount',
    deposit_amount:     Number(s.deposit_amount || 25),
    deposit_percentage: Number(s.deposit_percentage || 25),
  };
}
function computeDeposit(policy, price) {
  const p = Number(price || 0);
  if (policy.deposit_model === 'none')        return 0;
  if (policy.deposit_model === 'full_prepay') return +p.toFixed(2);
  if (policy.deposit_model === 'percentage')  return +((p * policy.deposit_percentage) / 100).toFixed(2);
  return +Math.min(policy.deposit_amount, p).toFixed(2);
}

// ── Tool 1: get_treatments ─────────────────────────────────────────
// Only treatments the spa allows to be booked online. Single-language names
// (the schema has no separate TH column); the AI converses bilingually itself.
async function getTreatments() {
  const { rows } = await pool.query(
    `SELECT id, name, duration_minutes, price, description
       FROM treatments
      WHERE active = TRUE AND online_bookable = TRUE
      ORDER BY name`,
  );
  return rows.map((t) => ({
    id: t.id,
    name: t.name,
    duration_min: Number(t.duration_minutes),
    price: Number(t.price),
    description: t.description || null,
  }));
}

// ── Tool 2: get_spa_info ───────────────────────────────────────────
async function getSpaInfo() {
  const { rows } = await pool.query(
    `SELECT key, value FROM settings
      WHERE key IN ('spa_name','spa_address','spa_phone','spa_email','opening_time','closing_time')`,
  );
  const s = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    name:    s.spa_name    || process.env.SPA_NAME    || 'SiamEPOS Spa',
    address: s.spa_address || process.env.SPA_ADDRESS || null,
    phone:   s.spa_phone   || null,
    email:   s.spa_email   || process.env.SPA_EMAIL   || null,
    opening_hours: (s.opening_time && s.closing_time)
      ? `${s.opening_time}–${s.closing_time} daily`
      : null,
  };
}

// ── Tool 3: check_availability ─────────────────────────────────────
// Returns ONLY real free slots. The AI may offer nothing that isn't here.
async function checkAvailability({ treatment_id, date, therapist_id } = {}) {
  if (!treatment_id || !date) throw badRequest('treatment_id and date (YYYY-MM-DD) are required');
  const slots = await computeAvailability({
    treatment_id: Number(treatment_id),
    date: String(date).slice(0, 10),
    therapist_id: therapist_id ? Number(therapist_id) : null,
  });
  const out = [];
  for (const s of slots) {
    const promo = await promoFor(s.starts_at, 'online'); // SPA-PROMO-TIME-001
    out.push({
      slot_datetime: s.starts_at,                       // ISO 8601 (UTC) — pass back verbatim to hold_slot
      label:         ukLabel(s.starts_at) + (promo ? ` (${promo.name}: ${promo.percent}% off)` : ''),
      promo:         promo || null,                     // mention the discount when offering this time
      therapist_id:  (s.therapists && s.therapists[0]) || null,
    });
  }
  return out;
}

// Find-or-create a client from concierge-supplied contact details. Mirrors the
// public /book rule: for an existing match, only FILL BLANKS — never overwrite
// identity from an unauthenticated channel.
async function findOrCreateClient(client, { name, phone, email, source = 'whatsapp' }) {
  // SPA-CHATBOT-FIX-001 — website chats have no phone; match on whichever
  // contact we DO have (never on a NULL, which would match nothing / everything).
  const existing = await client.query(
    `SELECT * FROM clients
      WHERE ($1::text IS NOT NULL AND lower(email) = lower($1))
         OR ($2::text IS NOT NULL AND phone = $2)
      ORDER BY id LIMIT 1`,
    [email || null, phone || null]);
  if (existing.rows[0]) {
    const cli = existing.rows[0];
    await client.query(
      `UPDATE clients SET name = COALESCE(name,$2), phone = COALESCE(phone,$3), email = COALESCE(email,$4)
         WHERE id = $1`,
      [cli.id, name || null, phone || null, email || null],
    );
    return cli;
  }
  const ins = await client.query(
    `INSERT INTO clients (name, phone, email, gdpr_consent, gdpr_consent_at, marketing_consent, source)
     VALUES ($1,$2,$3,TRUE,now(),FALSE,$4) RETURNING *`,
    [name, phone || null, email || null, source],
  );
  return ins.rows[0];
}

// ── Tool 4: hold_slot ──────────────────────────────────────────────
// Creates a pending ('held') booking, locks the slot for HOLD_TTL minutes, and
// (when a deposit is due + Stripe is configured) returns a Stripe checkout URL.
// The booking becomes 'booked' only when the payment webhook fires. If no
// deposit is due (policy 'none') or Stripe isn't set up, the booking is
// confirmed immediately — there's nothing to pay to hold it.
//
// customer = { name, phone, email? }
async function holdSlot({ treatment_id, slot_datetime, customer, therapist_id, notes } = {}) {
  if (!treatment_id || !slot_datetime) throw badRequest('treatment_id and slot_datetime are required');
  if (!customer || !customer.name) throw badRequest('customer name is required');
  // SPA-CHATBOT-FIX-001 — a website session id is not a phone number.
  if (customer.phone && /^web:/i.test(String(customer.phone))) customer.phone = null;
  if (!customer.phone && !customer.email) throw badRequest('a mobile number or an email address is required so we can send the confirmation');
  const channel = customer.channel === 'web' ? 'web' : 'whatsapp';
  const startsAt = new Date(slot_datetime);
  if (isNaN(startsAt.getTime())) throw badRequest('invalid slot_datetime');
  if (startsAt.getTime() < Date.now()) throw badRequest('cannot hold a slot in the past');

  const isLocal = (process.env.DB_MODE || '').toLowerCase() === 'local';
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const tr = await client.query(
      'SELECT id, duration_minutes, name, price FROM treatments WHERE id = $1 AND active = TRUE AND online_bookable = TRUE',
      [Number(treatment_id)],
    );
    if (!tr.rows[0]) { await client.query('ROLLBACK'); throw badRequest('This treatment is not available for online booking'); }
    const ends_at = new Date(startsAt.getTime() + tr.rows[0].duration_minutes * 60_000);
    const priceAtBooking = Number(tr.rows[0].price || 0);
    const holdPromo = await promoFor(startsAt, 'online'); // SPA-PROMO-TIME-001

    const cli = await findOrCreateClient(client, { ...customer, source: channel === 'web' ? 'online' : 'whatsapp' });

    // Confirm the slot is genuinely free, and resolve a therapist + room.
    let therapistId = therapist_id ? Number(therapist_id) : null;
    const av = await computeAvailability({
      treatment_id: Number(treatment_id),
      date: String(slot_datetime).slice(0, 10),
      therapist_id: therapistId,
    });
    const slot = av.find((s) => new Date(s.starts_at).getTime() === startsAt.getTime());
    if (!slot) { await client.query('ROLLBACK'); const e = badRequest('That slot is no longer available'); e.status = 409; throw e; }
    if (!therapistId) therapistId = slot.therapists[0];
    const roomId = slot.rooms[0] || null; // null when no rooms configured (therapist-led spa)

    // Race-safe insert (same advisory-lock keys as /book so the two paths
    // serialise against each other).
    if (!isLocal) {
      if (therapistId) await client.query('SELECT pg_advisory_xact_lock(1, $1)', [Number(therapistId)]);
      if (roomId)      await client.query('SELECT pg_advisory_xact_lock(2, $1)', [Number(roomId)]);
    }

    const holdExpiresAt = new Date(Date.now() + HOLD_TTL_MIN * 60_000);
    const ap = await client.query(
      `INSERT INTO appointments
         (client_id, treatment_id, therapist_id, room_id, starts_at, ends_at,
          status, source, notes, payment_status, price_at_booking, hold_expires_at, promo_percent, promo_name)
       SELECT $1,$2,$3,$4,$5,$6,'held',$10,$7,'none',$8,$9,$11,$12
       WHERE NOT EXISTS (
         SELECT 1 FROM appointments a
         WHERE a.status NOT IN ('cancelled','no_show')
           AND ( ($3::int IS NOT NULL AND a.therapist_id = $3)
              OR ($4::int IS NOT NULL AND a.room_id      = $4) )
           AND NOT (a.ends_at <= $5 OR a.starts_at >= $6)
       )
       RETURNING *`,
      [cli.id, Number(treatment_id), therapistId, roomId, startsAt.toISOString(), ends_at.toISOString(),
       notes || null, priceAtBooking, holdExpiresAt.toISOString(), channel === 'web' ? 'online' : 'whatsapp',
       holdPromo ? holdPromo.percent : 0, holdPromo ? holdPromo.name : null],
    );
    if (!ap.rows[0]) { await client.query('ROLLBACK'); const e = badRequest('That slot was just taken'); e.status = 409; throw e; }
    const appt = ap.rows[0];

    // Decide payment. Deposit due + Stripe configured → hosted checkout link.
    const policy  = await loadDepositPolicy();
    const deposit = computeDeposit(policy, applyPromo(priceAtBooking, holdPromo).discounted); // SPA-PROMO-TIME-001
    const s = stripeClient();

    // SEPOS-SPA-AUDIT W3 — if a deposit is DUE but Stripe isn't configured, do
    // NOT fall through to the free-confirm branch below: that silently bypasses
    // the no-show deposit the policy requires and turns every WhatsApp hold into
    // a free confirmed booking. Roll back the hold and hand off to a human.
    if (deposit > 0 && !s) {
      try { await client.query('ROLLBACK'); } catch (_) { /* already rolled back */ }
      return {
        booking_id: null,
        status: 'payment_unavailable',
        confirmed: false,
        checkout_url: null,
        deposit_amount: deposit,
        hold_expires_at: null,
        message: 'Online deposit payment is temporarily unavailable — a team member will confirm this booking shortly.',
      };
    }

    if (deposit > 0 && s) {
      // Stripe requires the session to live ≥30 min; our shorter hold is
      // enforced by the sweeper, which also expires this session on release.
      // Link and hold expire together (Stripe minimum is 30 min).
      const expiresUnix = Math.floor(holdExpiresAt.getTime() / 1000);
      const session = await s.s.checkout.sessions.create({
        mode: 'payment',
        ...sessionFee(s), // SIAMPAY-002
        expires_at: expiresUnix,
        line_items: [{
          quantity: 1,
          price_data: {
            currency: 'gbp',
            unit_amount: Math.round(deposit * 100),
            product_data: { name: `Deposit — ${tr.rows[0].name}` },
          },
        }],
        customer_email: customer.email || undefined,
        metadata: { purpose: 'deposit', appointment_id: String(appt.id) },
        success_url: `${publicUrl()}/pay-thanks?status=paid&session_id={CHECKOUT_SESSION_ID}`, // SPA-CHAT-PAID-001
        cancel_url:  `${publicUrl()}/pay-thanks?status=cancelled`,
      }, s.opts);
      await client.query(
        `INSERT INTO payment_links
           (purpose, amount, currency, description, status, stripe_session_id, url, customer_email, appointment_id, expires_at)
         VALUES ('deposit',$1,'gbp',$2,'pending',$3,$4,$5,$6,$7)`,
        [deposit, `Deposit — ${tr.rows[0].name}`, session.id, session.url, customer.email || null,
         appt.id, new Date(expiresUnix * 1000).toISOString()],
      );
      await client.query(
        "UPDATE appointments SET payment_status = 'deposit_pending', deposit_amount = $2 WHERE id = $1",
        [appt.id, deposit],
      );
      await client.query('COMMIT');
      return {
        booking_id: appt.id,
        status: 'held',
        confirmed: false,
        checkout_url: session.url,
        deposit_amount: deposit,
        hold_expires_at: holdExpiresAt.toISOString(),
        expires_label: holdExpiresAt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' }), // e.g. "11:45" UK time — tell the customer
        label: ukLabel(startsAt),                 // read THIS back to the customer
        treatment_name: tr.rows[0].name,
        promo: holdPromo || null, total_price: applyPromo(priceAtBooking, holdPromo).discounted,
      };
    }

    // No deposit due (or Stripe not configured) → nothing to pay, so the hold
    // is pointless: confirm the booking immediately.
    await client.query(
      "UPDATE appointments SET status = 'booked', hold_expires_at = NULL WHERE id = $1",
      [appt.id],
    );
    await client.query('COMMIT');
    return {
      booking_id: appt.id,
      status: 'booked',
      confirmed: true,
      checkout_url: null,
      deposit_amount: 0,
      hold_expires_at: null,
      label: ukLabel(startsAt),
      treatment_name: tr.rows[0].name,
    };
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (_) { /* already rolled back */ }
    throw err;
  } finally {
    client.release();
  }
}

// ── Optional helper: get_booking_status ────────────────────────────
async function getBookingStatus(bookingId) {
  const { rows } = await pool.query(
    `SELECT ap.id, ap.status, ap.payment_status, ap.starts_at, ap.hold_expires_at,
            t.name AS treatment_name
       FROM appointments ap
       LEFT JOIN treatments t ON t.id = ap.treatment_id
      WHERE ap.id = $1`,
    [Number(bookingId)],
  );
  return rows[0] || null;
}

// ── SPA-CHAT-PAID-001: a paid hold becomes a booking ───────────────
// Highbury, 2 Jan 2027: a customer paid the deposit from the website chat and
// the booking never reached the till. Confirming a hold depended ENTIRELY on
// Stripe's webhook; that shop's webhook never arrived, so 30 minutes later the
// sweeper cancelled a booking that had been paid for. Now the webhook is only
// one of four ways in — the thank-you page, a once-a-minute check and the
// sweeper itself all ask Stripe — and every one of them lands here.
//
// Safe to call any number of times for the same session: the appointment is
// only touched (and the shop/customer only told) the first time.
async function confirmPaidSession(session, io) {
  if (!session || !session.id) return null;
  const { rows } = await pool.query(
    `UPDATE payment_links SET status = 'paid', paid_at = COALESCE(paid_at, now())
      WHERE stripe_session_id = $1
      RETURNING appointment_id, amount`,
    [session.id],
  );
  const link = rows[0];
  if (!link || !link.appointment_id) return null;
  // A concierge HOLD (status='held') is confirmed by payment: held → booked.
  const upd = await pool.query(
    `UPDATE appointments
        SET payment_status = 'deposit_paid',
            deposit_amount = $2,
            deposit_stripe_id = COALESCE($3, deposit_stripe_id),
            status = CASE WHEN status = 'held' THEN 'booked' ELSE status END,
            hold_expires_at = NULL
      WHERE id = $1 AND status NOT IN ('cancelled','no_show')
        AND (status = 'held' OR payment_status IS DISTINCT FROM 'deposit_paid')
      RETURNING id, status`,
    [link.appointment_id, link.amount, session.payment_intent || null],
  );
  const appt = upd.rows[0];
  if (!appt) {
    const cur = await pool.query('SELECT status FROM appointments WHERE id = $1', [link.appointment_id]);
    if (cur.rows[0] && cur.rows[0].status === 'cancelled') {
      console.error(`[concierge] PAID but booking ${link.appointment_id} is cancelled — the shop must rebook or refund`);
    }
    return null;
  }
  if (io) io.emit('appointment_confirmed', appt);
  if (appt.status === 'booked') {
    // Lazy require: the orchestrator requires this file.
    require('./conciergeOrchestrator').sendBookingConfirmationAny(appt.id)
      .catch((e) => console.error('[concierge] confirm message', e.message));
    (async () => {
      const { rows: r2 } = await pool.query(
        `SELECT a.id, a.starts_at, a.source, c.name AS client_name, t.name AS treatment_name
           FROM appointments a
           LEFT JOIN clients c ON c.id = a.client_id
           LEFT JOIN treatments t ON t.id = a.treatment_id
          WHERE a.id = $1`, [appt.id]);
      if (r2[0]) await require('./push').notifyNewBooking(r2[0]);
    })().catch((e) => console.error('[concierge] push failed', e.message));
  }
  return appt;
}

// Ask Stripe about one checkout session. true = paid, false = not paid,
// null = could not find out (Stripe down / not configured) — callers must
// treat null as "don't know", never as "not paid".
async function sessionPaid(s, sessionId) {
  if (!s || !sessionId) return { paid: null, session: null };
  try {
    const session = await s.s.checkout.sessions.retrieve(sessionId, {}, s.opts);
    return { paid: session.payment_status === 'paid', session };
  } catch (err) {
    console.error('[concierge] stripe lookup', err.message);
    return { paid: null, session: null };
  }
}

// The thank-you page: Stripe sends the customer back with the session id, so
// the booking is confirmed the moment they see "Payment received". The id is
// only ever used to ask Stripe — the page's own "status=paid" proves nothing.
async function confirmSessionById(sessionId, io) {
  const id = String(sessionId || '');
  if (!/^cs_[A-Za-z0-9_]+$/.test(id)) return null;
  const known = await pool.query('SELECT 1 FROM payment_links WHERE stripe_session_id = $1', [id]);
  if (!known.rows[0]) return null;
  const { paid, session } = await sessionPaid(stripeClient(), id);
  return paid ? confirmPaidSession(session, io) : null;
}

// Every hold still waiting: has it been paid? (The once-a-minute check.)
async function confirmPaidHolds(io) {
  const { rows } = await pool.query(
    `SELECT pl.stripe_session_id, pl.status
       FROM payment_links pl
       JOIN appointments a ON a.id = pl.appointment_id
      WHERE a.status = 'held' AND pl.stripe_session_id IS NOT NULL
        AND pl.status IN ('pending','paid')`,
  );
  const s = stripeClient();
  let confirmed = 0;
  for (const l of rows) {
    try {
      let session = { id: l.stripe_session_id };
      if (l.status !== 'paid') {
        const r = await sessionPaid(s, l.stripe_session_id);
        if (!r.paid) continue;
        session = r.session;
      }
      if (await confirmPaidSession(session, io)) confirmed += 1;
    } catch (err) {
      console.error('[concierge] confirmPaidHolds', err.message);
    }
  }
  if (confirmed) console.log(`[concierge] confirmed ${confirmed} paid hold(s)`);
  return { confirmed };
}

// ── Sweeper: release expired holds ─────────────────────────────────
// Cancels any 'held' booking past its hold_expires_at (freeing the slot in
// availability, which excludes 'cancelled'), and expires the Stripe session so
// a late payment can't confirm a slot we've already released.
// SPA-CHAT-PAID-001 — it asks Stripe FIRST. A hold that was paid is confirmed,
// never cancelled; if Stripe can't be reached the hold is kept and tried again
// next minute (given up on only after HOLD_GRACE_MIN, so a slot can't be stuck
// for ever).
const HOLD_GRACE_MIN = 120;
async function releaseExpiredHolds(io) {
  await confirmPaidHolds(io);
  const { rows } = await pool.query(
    `SELECT id, hold_expires_at FROM appointments WHERE status = 'held' AND hold_expires_at IS NOT NULL AND hold_expires_at < now()`,
  );
  if (!rows.length) return { released: 0 };
  const s = stripeClient();
  let released = 0;
  for (const { id, hold_expires_at } of rows) {
    try {
      const links = await pool.query(
        "SELECT stripe_session_id FROM payment_links WHERE appointment_id = $1 AND status = 'pending'",
        [id],
      );
      const giveUp = Date.now() - new Date(hold_expires_at).getTime() > HOLD_GRACE_MIN * 60_000;
      let keep = false;
      if (s) {
        for (const l of links.rows) {
          if (!l.stripe_session_id) continue;
          const r = await sessionPaid(s, l.stripe_session_id);
          if (r.paid) { await confirmPaidSession(r.session, io); keep = true; break; }
          if (r.paid === null && !giveUp) { keep = true; break; }
          // Not paid → expire the checkout session so it can't be paid late.
          try { await s.s.checkout.sessions.expire(l.stripe_session_id, {}, s.opts); } catch (_) { /* already expired/gone */ }
        }
      }
      if (keep) continue;
      await pool.query(
        "UPDATE payment_links SET status = 'expired' WHERE appointment_id = $1 AND status = 'pending'",
        [id],
      );
      // Only cancel if STILL held (a payment arriving this instant may have
      // promoted it to 'booked' — never cancel a paid booking).
      const upd = await pool.query(
        `UPDATE appointments
           SET status = 'cancelled', payment_status = 'none', hold_expires_at = NULL
         WHERE id = $1 AND status = 'held'
         RETURNING id`,
        [id],
      );
      if (upd.rows[0]) released += 1;
    } catch (err) {
      console.error('[concierge] releaseExpiredHolds', id, err.message);
    }
  }
  if (released) console.log(`[concierge] released ${released} expired hold(s)`);
  return { released };
}

// ── Tool: listTherapists — who's working on a date ────────────────
// SPA-WEBCHAT-AI-001 follow-up (Korakot 2026-07-21): customers ask "who's in
// tomorrow?" so they can pick a therapist. Same precedence as availability.js:
// date override > weekly rota > full-day fallback when a therapist has no rota
// rows at all. Returns display windows, not slots — pair with checkAvailability
// (therapist_id) for actual times.
async function listTherapists({ date } = {}) {
  const dateStr = String(
    date || new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/London' }),
  ).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) throw badRequest('date must be YYYY-MM-DD');
  const dayOfWeek = new Date(dateStr + 'T12:00:00Z').getUTCDay();

  const thRes = await pool.query(
    `SELECT id, name FROM therapists WHERE active = TRUE AND role = 'therapist' ORDER BY name`);
  const rotaRes = await pool.query(
    `SELECT therapist_id, day_of_week, start_time, end_time FROM therapist_availability`);
  const ovrRes = await pool.query(
    `SELECT therapist_id, date::text AS date, is_working, start_time, end_time
       FROM therapist_rota_overrides WHERE date::text = $1`, [dateStr]);

  const hm = (t) => String(t || '').slice(0, 5);
  return thRes.rows.map((th) => {
    const ovr = ovrRes.rows.find((o) => o.therapist_id === th.id);
    if (ovr) {
      if (!ovr.is_working) return { therapist_id: th.id, name: th.name, working: false };
      return {
        therapist_id: th.id, name: th.name, working: true,
        hours: (ovr.start_time && ovr.end_time) ? `${hm(ovr.start_time)}–${hm(ovr.end_time)}` : 'usual spa hours',
      };
    }
    const mine = rotaRes.rows.filter((r) => r.therapist_id === th.id);
    if (mine.length === 0) {
      // No rota configured for this therapist → assume working spa hours
      return { therapist_id: th.id, name: th.name, working: true, hours: 'usual spa hours' };
    }
    const today = mine.filter((r) => r.day_of_week === dayOfWeek);
    if (today.length === 0) return { therapist_id: th.id, name: th.name, working: false };
    const start = today.map((r) => hm(r.start_time)).sort()[0];
    const end = today.map((r) => hm(r.end_time)).sort().slice(-1)[0];
    return { therapist_id: th.id, name: th.name, working: true, hours: `${start}–${end}` };
  });
}

module.exports = {
  ukLabel,
  getTreatments,
  getSpaInfo,
  checkAvailability,
  listTherapists,
  holdSlot,
  getBookingStatus,
  releaseExpiredHolds,
  confirmPaidSession,   // SPA-CHAT-PAID-001
  confirmSessionById,
  confirmPaidHolds,
  HOLD_TTL_MIN,
};
