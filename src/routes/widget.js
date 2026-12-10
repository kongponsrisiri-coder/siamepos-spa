// Public booking widget endpoints — NO auth required.
// Mounted at /api/widget/* and excluded from the requireAuth middleware.

const express = require('express');
const Stripe = require('stripe');
const { gateway, piFee } = require('../services/stripeGateway'); // SIAMPAY-002
const { promoFor, applyPromo } = require('../services/promotions'); // SPA-PROMO-TIME-001
const { pool } = require('../db/dbAdapter');
const { computeAvailability, getTherapistWorkingWindow, londonDateString, treatmentTherapistIds, therapistCanDo } = require('../services/availability');
const { sendBookingConfirmation, sendVoucherGiftEmail, sendOwnerNewBookingEmail, sendBookingSms, parseBookingToken } = require('../services/emailService');
const voucherWalletPass   = require('../services/voucherWalletPass');   // Apple Wallet .pkpass
const voucherGoogleWallet = require('../services/voucherGoogleWallet'); // Google Wallet save link
const bookingWalletPass   = require('../services/bookingWalletPass');   // Apple Wallet — appointments
const bookingGoogleWallet = require('../services/bookingGoogleWallet'); // Google Wallet — appointments

const router = express.Router();

// Load an appointment by its HMAC booking token (the same token used in the
// confirmation email's manage-link). Returns { appt, manageUrl } or null.
// Shared by both booking wallet endpoints. Mirrors booking.js loadAppointment
// but kept local so the public widget router stays self-contained.
async function loadAppointmentByToken(token) {
  const id = parseBookingToken(token);
  if (!id) return null;
  const { rows } = await pool.query(
    `SELECT a.id, a.starts_at, a.ends_at, a.status,
            t.name AS treatment_name, t.duration_minutes,
            th.name AS therapist_name
       FROM appointments a
       LEFT JOIN treatments  t  ON t.id  = a.treatment_id
       LEFT JOIN therapists  th ON th.id = a.therapist_id
      WHERE a.id = $1`,
    [id],
  );
  if (!rows[0]) return null;
  const apiBase = (process.env.PUBLIC_API_URL || 'https://spa-api.siamepos.co.uk').replace(/\/$/, '');
  const manageUrl = `${apiBase}/my-booking.html?token=${encodeURIComponent(token)}`;
  return { appt: rows[0], manageUrl };
}

// Look up a voucher by code with its treatment name — shared by both wallet
// endpoints. Returns null if not found.
async function loadVoucherByCode(code) {
  const { rows } = await pool.query(
    `SELECT v.*, t.name AS treatment_name
       FROM vouchers v
       LEFT JOIN treatments t ON t.id = v.treatment_id
      WHERE v.code = $1`,
    [String(code || '').trim().toUpperCase()],
  );
  return rows[0] || null;
}

// SIAMPAY-002 — own keys OR SiamPay platform mode (see services/stripeGateway).
function stripeClient() {
  return gateway();
}

// Load the spa's deposit + cancellation policy from settings, with sensible
// defaults if the operator hasn't set anything yet.
async function loadDepositPolicy() {
  const { rows } = await pool.query(
    `SELECT key, value FROM settings WHERE key IN
       ('deposit_model','deposit_amount','deposit_percentage','cancel_window_hours','cancel_policy_text')`,
  );
  const s = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    deposit_model:        s.deposit_model        || 'fixed_amount',     // 'none' | 'fixed_amount' | 'percentage' | 'full_prepay'
    deposit_amount:       Number(s.deposit_amount || 25),
    deposit_percentage:   Number(s.deposit_percentage || 25),
    cancel_window_hours:  Number(s.cancel_window_hours || 24),
    cancel_policy_text:   s.cancel_policy_text   || '',
  };
}

// Given a treatment price and policy, compute the deposit £ amount.
function computeDeposit(policy, treatmentPrice) {
  const price = Number(treatmentPrice || 0);
  if (policy.deposit_model === 'none')        return 0;
  if (policy.deposit_model === 'full_prepay') return +price.toFixed(2);
  if (policy.deposit_model === 'percentage')  return +((price * policy.deposit_percentage) / 100).toFixed(2);
  return +Math.min(policy.deposit_amount, price).toFixed(2); // fixed_amount (default)
}

// GET /api/widget/treatments — public list. Only treatments that are
// BOTH active=TRUE (not hidden) AND online_bookable=TRUE (operator
// opted to show them online). The admin booking flow keeps the full
// list — this filter applies to the public widget only.
router.get('/treatments', async (_req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT t.id, t.name, t.duration_minutes, t.price, t.description,
             c.id AS category_id, c.name AS category_name, c.sort_order
      FROM treatments t
      LEFT JOIN treatment_categories c ON c.id = t.category_id
      WHERE t.active = TRUE AND t.online_bookable = TRUE
      ORDER BY c.sort_order NULLS LAST, c.name NULLS LAST, t.name
    `);
    res.json({ treatments: rows });
  } catch (err) {
    console.error('[widget] treatments', err);
    res.status(500).json({ error: 'server error' });
  }
});

// GET /api/widget/branding — PUBLIC. The login screen + booking widget read the
// spa's white-label branding (name, logo, colours, logo size) here BEFORE auth,
// because /api/settings is auth-gated. Only safe, display-only keys are exposed.
router.get('/branding', async (_req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT key, value FROM settings WHERE key IN
         ('spa_name','brand_logo','brand_primary','brand_accent','brand_logo_size')`,
    );
    const s = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    // Never cache branding — the login must reflect a name/logo/colour change the
    // instant it's saved (no stale ETag/304 from the browser or Electron cache).
    res.set('Cache-Control', 'no-store');
    res.json({
      spa_name:        s.spa_name        || process.env.SPA_NAME || 'SiamEPOS Spa',
      brand_logo:      s.brand_logo      || '',
      brand_primary:   s.brand_primary   || '#0D1B3E',
      brand_accent:    s.brand_accent    || '#C9A84C',
      brand_logo_size: s.brand_logo_size || 'large',
    });
  } catch (err) {
    console.error('[widget] branding', err);
    res.status(500).json({ error: 'server error' });
  }
});

// GET /api/widget/therapists — public list (active only).
//   ?date=YYYY-MM-DD — restrict to therapists ACTUALLY ON SHIFT that
//                      date (weekly_rota + per-date overrides). Used by
//                      the booking widget so the customer can only pick
//                      from people who are working on their chosen day.
//   ?treatment_id=N  — SPA-TREATMENT-STAFF-001: only therapists who do
//                      that treatment ("Who can do this treatment" on the
//                      treatment). `limited: true` tells the widget the list
//                      was cut down, so an empty day can say why.
// Filters to role='therapist' so the public widget never shows admin /
// manager / reception staff as bookable practitioners.
router.get('/therapists', async (req, res) => {
  const { date, treatment_id } = req.query;
  try {
    let { rows } = await pool.query(
      `SELECT id, name, specialisms, photo_url
       FROM therapists
       WHERE active = TRUE AND role = 'therapist'
       ORDER BY name`,
    );
    const allowed = treatment_id ? await treatmentTherapistIds(Number(treatment_id)) : null;
    if (allowed) rows = rows.filter((t) => therapistCanDo(allowed, t.id));
    const limited = !!allowed;
    if (!date) return res.json({ therapists: rows, limited });

    // Filter by working window on the given date.
    const working = [];
    for (const t of rows) {
      const win = await getTherapistWorkingWindow(t.id, date);
      if (win) {
        const sh = new Date(win.start).toISOString();
        const eh = new Date(win.end).toISOString();
        working.push({ ...t, work_start: sh, work_end: eh });
      }
    }
    res.json({ therapists: working, limited });
  } catch (err) {
    console.error('[widget] therapists', err);
    res.status(500).json({ error: 'server error' });
  }
});

// GET /api/widget/availability?treatment_id=&date=YYYY-MM-DD&therapist_id=(optional)
//
// Public widget — strips out slots that have already started so the
// customer can't book a time that's in the past. Admin's equivalent
// endpoint (/api/appointments/availability) keeps the full list since
// receptionists sometimes need to record a walk-in whose treatment
// actually started a few minutes ago.
router.get('/availability', async (req, res) => {
  const { treatment_id, date, therapist_id } = req.query;
  if (!treatment_id || !date) {
    return res.status(400).json({ error: 'treatment_id + date required' });
  }
  try {
    // online_bookable guard — don't compute/expose slots for a treatment the
    // operator has marked in-store-only (also blocked at /book + /payment-intent).
    const tr = await pool.query(
      'SELECT id FROM treatments WHERE id = $1 AND active = TRUE AND online_bookable = TRUE',
      [Number(treatment_id)],
    );
    if (!tr.rows[0]) return res.status(400).json({ error: 'This treatment isn’t available for online booking' });
    // SPA-TREATMENT-STAFF-001 — a therapist who doesn't do this treatment is
    // never offered by the widget, so a name here is stale: the my-booking
    // page of a booking made before the shop set "Who can do it". Show the
    // times of whoever DOES do it (the reschedule then moves the booking to
    // them) instead of "no times" on every date.
    let tid = therapist_id ? Number(therapist_id) : null;
    if (tid && !therapistCanDo(await treatmentTherapistIds(Number(treatment_id)), tid)) tid = null;
    const slots = await computeAvailability({
      treatment_id: Number(treatment_id),
      date,
      therapist_id: tid,
    });
    // SPA-NO-PAST — drop slots whose start time is in the past.
    // A small lead-time buffer prevents "book a slot starting in 2
    // minutes" — the spa needs time to prepare a room. 30 min default.
    const leadTimeMinMs = 30 * 60 * 1000;
    const earliest = Date.now() + leadTimeMinMs;
    const filtered = slots.filter((s) => new Date(s.starts_at).getTime() >= earliest);
    // Public output is leaner: don't expose internal therapist/room IDs.
    // SPA-PROMO-TIME-001 — tell the widget which times carry a promotion.
    const out = [];
    for (const sl of filtered) {
      const promo = await promoFor(sl.starts_at, 'online');
      out.push({ starts_at: sl.starts_at, ends_at: sl.ends_at, promo: promo || null });
    }
    res.json({ slots: out });
  } catch (err) {
    console.error('[widget] availability', err);
    res.status(400).json({ error: err.message || 'server error' });
  }
});

// GET /api/widget/stripe-config
// Public — returns the publishable key + deposit policy so the widget
// can show "Pay £25 deposit" and load Stripe Elements.
router.get('/stripe-config', async (_req, res) => {
  try {
    const policy = await loadDepositPolicy();
    const gw = gateway();
    res.json({
      publishable_key: gw ? gw.pk : null,
      configured:      !!(gw && gw.pk),
      // SIAMPAY-002 — platform mode: the widget must init Stripe.js WITH the
      // connected account so the direct charge confirms in the client's context.
      stripe_account:  gw && gw.siampay ? gw.account : undefined,
      policy,
    });
  } catch (err) {
    console.error('[widget] stripe-config', err);
    res.status(500).json({ error: 'server error' });
  }
});

// POST /api/widget/payment-intent
// body: { treatment_id, starts_at, email? }
// Creates a Stripe PaymentIntent for the deposit on a quoted booking.
// The appointment is NOT created here — only after the payment confirms
// the widget calls POST /book with the payment_intent_id. So an
// abandoned payment never leaves a phantom appointment.
router.post('/payment-intent', async (req, res) => {
  const b = req.body || {};
  if (!b.treatment_id || !b.starts_at) {
    return res.status(400).json({ error: 'treatment_id + starts_at required' });
  }
  const s = stripeClient();
  if (!s) return res.status(503).json({ error: 'stripe not configured' });
  try {
    // online_bookable guard — an in-store-only treatment is hidden from the
    // public list, but must ALSO be un-bookable here (stops a stale deep-link
    // or hand-typed id from taking a deposit for it).
    const tr = await pool.query(
      'SELECT id, name, price FROM treatments WHERE id = $1 AND active = TRUE AND online_bookable = TRUE',
      [b.treatment_id],
    );
    if (!tr.rows[0]) return res.status(400).json({ error: 'This treatment isn’t available for online booking' });
    const policy = await loadDepositPolicy();
    // SPA-PROMO-TIME-001 — the deposit is a share of the DISCOUNTED price.
    const promo = await promoFor(b.starts_at, 'online');
    const priced = applyPromo(tr.rows[0].price, promo);
    const deposit = computeDeposit(policy, priced.discounted);
    if (deposit <= 0) {
      // Policy says no deposit — the widget should call /book directly.
      return res.json({ deposit_amount: 0, skip_payment: true, total_amount: priced.discounted, list_price: Number(tr.rows[0].price), promo: promo || null });
    }
    const intent = await s.s.paymentIntents.create({
      amount: Math.round(deposit * 100),
      currency: 'gbp',
      automatic_payment_methods: { enabled: true },
      receipt_email: b.email || undefined,
      ...piFee(s), // SIAMPAY-002 — flat fee from the client's settlement, not the customer
      metadata: {
        purpose: 'spa_deposit',
        treatment_id: String(b.treatment_id),
        treatment_name: String(tr.rows[0].name || ''),
        starts_at: String(b.starts_at),
      },
    }, s.opts);
    res.json({
      client_secret:  intent.client_secret,
      intent_id:      intent.id,
      deposit_amount: deposit,
      total_amount:   priced.discounted,          // SPA-PROMO-TIME-001 — what the customer pays in total
      list_price:     Number(tr.rows[0].price),
      promo:          promo || null,
    });
  } catch (err) {
    console.error('[widget] payment-intent', err);
    res.status(500).json({ error: err.message || 'server error' });
  }
});

// POST /api/widget/book
// body: { treatment_id, starts_at, therapist_id?, name, phone, email?,
//         gdpr_consent, marketing_consent?, notes?, payment_intent_id? }
// payment_intent_id is required when the deposit policy says one is due.
// We verify with Stripe that the PI is in 'succeeded' state before
// creating the appointment — guarantees no appointment without payment.
router.post('/book', async (req, res) => {
  const b = req.body || {};
  const required = ['treatment_id', 'starts_at', 'name', 'phone'];
  for (const k of required) if (!b[k]) return res.status(400).json({ error: `${k} required` });
  if (!b.gdpr_consent) return res.status(400).json({ error: 'gdpr_consent required' });

  // ── No past-date bookings ─────────────────────────────────────────
  // Compare in Europe/London since the spa runs UK hours. We allow
  // bookings later TODAY (e.g. customer books a same-day slot) but
  // reject anything before now. Both client (widget min=today) and
  // server enforce, defence in depth.
  const startsAt = new Date(b.starts_at);
  if (isNaN(startsAt.getTime())) {
    return res.status(400).json({ error: 'invalid starts_at' });
  }
  if (startsAt.getTime() < Date.now()) {
    return res.status(400).json({ error: 'cannot book in the past' });
  }

  // SPA-TREATMENT-STAFF-001 — a named therapist must do this treatment.
  // Checked BEFORE the deposit so nobody pays for a booking we then refuse.
  // (computeAvailability below enforces it too; this just says why.)
  if (b.therapist_id) {
    const allowed = await treatmentTherapistIds(Number(b.treatment_id));
    if (!therapistCanDo(allowed, b.therapist_id)) {
      return res.status(409).json({ error: 'That therapist doesn’t do this treatment — please choose another therapist or “Any available”.' });
    }
  }

  // ── Verify deposit payment up-front if policy requires one ────────
  // We do this BEFORE opening the DB transaction so a failed payment
  // can't leave a partial appointment row anywhere.
  //
  // Graceful degradation: if the spa hasn't yet configured Stripe
  // (STRIPE_SECRET_KEY missing on the server) we silently skip the
  // deposit check — the widget already skips its own payment step in
  // the same case (client checks /stripe-config configured=false), so
  // without this guard the two sides disagree and every online booking
  // bounces with "payment_intent_id required (deposit due)".
  // The spa loses the no-show safety net for online bookings until
  // they configure Stripe, but bookings still flow.
  const policy = await loadDepositPolicy();
  let depositAmount = 0;
  let depositStripeId = null;
  const s = stripeClient();
  if (policy.deposit_model !== 'none' && s) {
    const tr0 = await pool.query('SELECT price FROM treatments WHERE id = $1', [b.treatment_id]);
    depositAmount = computeDeposit(policy, applyPromo(tr0.rows[0]?.price, await promoFor(b.starts_at, 'online')).discounted); // SPA-PROMO-TIME-001
    if (depositAmount > 0) {
      if (!b.payment_intent_id) return res.status(400).json({ error: 'payment_intent_id required (deposit due)' });
      let intent;
      try { intent = await s.s.paymentIntents.retrieve(b.payment_intent_id, {}, s.opts); }
      catch (err) { return res.status(400).json({ error: 'invalid payment_intent_id' }); }
      if (intent.status !== 'succeeded') {
        return res.status(402).json({ error: 'deposit payment not completed', stripe_status: intent.status });
      }
      // SEPOS-SPA-BUGHUNT M1 — verify the captured amount actually matches the
      // deposit the policy requires for THIS treatment's price. Previously we
      // blindly took intent.amount_received, so a tampered/low PaymentIntent
      // could underpay the deposit. Require an exact match (±1 penny rounding).
      const requiredPence = Math.round(computeDeposit(policy, applyPromo(tr0.rows[0]?.price, await promoFor(b.starts_at, 'online')).discounted) * 100);
      if (Math.abs(intent.amount_received - requiredPence) > 1) {
        return res.status(402).json({ error: 'deposit amount does not match the required deposit' });
      }
      // If the PaymentIntent was minted for a specific treatment, it must be the
      // one being booked — stops a deposit quoted for a cheap treatment paying
      // for a more expensive one.
      if (intent.metadata && intent.metadata.treatment_id != null && intent.metadata.treatment_id !== ''
          && String(intent.metadata.treatment_id) !== String(b.treatment_id)) {
        return res.status(402).json({ error: 'deposit was taken for a different treatment' });
      }
      // SEPOS-SPA-BUGHUNT H6 — one deposit PaymentIntent backs exactly ONE
      // booking. Reject a PI already recorded against an appointment (mirror the
      // voucher reuse guard) so a single £25 deposit can't fund many bookings.
      const usedPi = await pool.query('SELECT 1 FROM appointments WHERE deposit_stripe_id = $1', [intent.id]);
      if (usedPi.rows[0]) return res.status(409).json({ error: 'this payment has already been used for a booking' });
      // Defend against amount tampering — Stripe is the source of truth.
      depositAmount = +(intent.amount_received / 100).toFixed(2);
      depositStripeId = intent.id;
    }
  }
  if (policy.deposit_model !== 'none' && !s) {
    console.warn('[widget] /book: deposit policy set but Stripe not configured — booking through without deposit');
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Treatment duration + snapshot the current price so this booking
    // locks in the quoted amount even if the treatment's price is
    // edited later.
    const tr = await client.query(
      'SELECT id, duration_minutes, name, price FROM treatments WHERE id = $1 AND active = TRUE AND online_bookable = TRUE',
      [b.treatment_id],
    );
    if (!tr.rows[0]) { await client.query('ROLLBACK'); return res.status(400).json({ error: 'This treatment isn’t available for online booking' }); }
    const ends_at = new Date(new Date(b.starts_at).getTime() + tr.rows[0].duration_minutes * 60_000);
    const bookPromo = await promoFor(b.starts_at, 'online'); // SPA-PROMO-TIME-001
    const priceAtBooking = Number(tr.rows[0].price || 0);

    // Find or create client. Match by email if given, otherwise by phone.
    let cli;
    const existing = b.email
      ? await client.query(
          `SELECT * FROM clients WHERE email = $1 OR phone = $2 ORDER BY id LIMIT 1`,
          [b.email, b.phone],
        )
      : await client.query(
          `SELECT * FROM clients WHERE phone = $1 ORDER BY id LIMIT 1`,
          [b.phone],
        );
    if (existing.rows[0]) {
      cli = existing.rows[0];
      // SEPOS-SPA-BUGHUNT M4 — this is an UNAUTHENTICATED public endpoint that
      // matches an existing client by email OR phone. Previously it OVERWROTE the
      // matched client's name/phone/email with the submitter's values and
      // force-set gdpr_consent — so anyone who knew a victim's email could tamper
      // with their profile and false-stamp consent. Now we only FILL BLANKS
      // (COALESCE existing-first) and never alter identity or consent flags on an
      // existing record from the public widget; staff edit those in the back office.
      await client.query(
        `UPDATE clients SET
           name  = COALESCE(name,  $2),
           phone = COALESCE(phone, $3),
           email = COALESCE(email, $4)
         WHERE id = $1`,
        [cli.id, b.name || null, b.phone || null, b.email || null],
      );
    } else {
      const ins = await client.query(
        `INSERT INTO clients (name, phone, email, gdpr_consent, gdpr_consent_at, marketing_consent)
         VALUES ($1, $2, $3, TRUE, now(), $4)
         RETURNING *`,
        [b.name, b.phone, b.email || null, !!b.marketing_consent],
      );
      cli = ins.rows[0];
    }

    // Pick a free therapist + room. If a therapist was requested, honour it
    // (computeAvailability will only return slots where that therapist is free).
    let therapist_id = b.therapist_id ? Number(b.therapist_id) : null;
    // SPA-REQ-BADGE — the customer explicitly chose this therapist (vs "Any
    // available"). Captured BEFORE the auto-assign below overwrites null, and
    // stored so the board shows a "Requested" badge — the staff route already
    // sets this flag; online bookings never did, so requests looked identical
    // to auto-assignments.
    const therapistRequested = !!b.therapist_id;
    const av = await computeAvailability({
      treatment_id: b.treatment_id,
      date: String(b.starts_at).slice(0, 10),
      therapist_id,
    });
    const slot = av.find((s) => new Date(s.starts_at).getTime() === new Date(b.starts_at).getTime());
    if (!slot) { await client.query('ROLLBACK'); return res.status(409).json({ error: 'slot no longer available' }); }
    if (!therapist_id) therapist_id = slot.therapists[0];
    const room_id = slot.rooms[0] || null; // null when no rooms configured (therapist-led spa)

    // SEPOS-SPA-BUGHUNT H5 — race-safe insert (mirror the staff route in
    // appointments.js). computeAvailability above runs against a READ COMMITTED
    // snapshot, so two concurrent online bookings can each see the same slot
    // free and both INSERT — double-booking one therapist/room. On PostgreSQL we
    // serialise per therapist + room with transaction-scoped advisory locks, then
    // re-check for an overlapping live appointment INSIDE the lock (the WHERE NOT
    // EXISTS) so only the first booking wins. SQLite is single-writer, so the
    // statement is already atomic there (advisory locks don't exist on SQLite).
    const isLocal = (process.env.DB_MODE || '').toLowerCase() === 'local';
    if (!isLocal) {
      if (therapist_id) await client.query('SELECT pg_advisory_xact_lock(1, $1)', [Number(therapist_id)]);
      if (room_id)      await client.query('SELECT pg_advisory_xact_lock(2, $1)', [Number(room_id)]);
    }

    const ap = await client.query(
      `INSERT INTO appointments
         (client_id, treatment_id, therapist_id, room_id, starts_at, ends_at,
          status, source, notes,
          deposit_amount, deposit_stripe_id, payment_status,
          price_at_booking, therapist_requested, promo_percent, promo_name)
       SELECT $1,$2,$3,$4,$5,$6,'booked','online',$7,$8,$9,$10,$11,$12,$13,$14
       WHERE NOT EXISTS (
         SELECT 1 FROM appointments a
         WHERE a.status NOT IN ('cancelled','no_show')
           AND ( ($3::int IS NOT NULL AND a.therapist_id = $3)
              OR ($4::int IS NOT NULL AND a.room_id      = $4) )
           AND NOT (a.ends_at <= $5 OR a.starts_at >= $6)
       )
       RETURNING *`,
      [
        cli.id, b.treatment_id, therapist_id, room_id, b.starts_at, ends_at, b.notes || null,
        depositAmount > 0 ? depositAmount : null,
        depositStripeId,
        depositAmount > 0 ? 'deposit_paid' : 'none',
        priceAtBooking,
        therapistRequested,
        bookPromo ? bookPromo.percent : 0,   // SPA-PROMO-TIME-001
        bookPromo ? bookPromo.name : null,
      ],
    );
    // 0 rows inserted → the overlap re-check fired: another booking took this
    // therapist/room for an overlapping time between availability and insert.
    if (!ap.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'slot just taken' });
    }

    // Look up the names the widget renders on the confirmation card.
    const named = await client.query(
      `SELECT th.name AS therapist_name, r.name AS room_name
       FROM therapists th
       LEFT JOIN rooms r ON r.id = $2
       WHERE th.id = $1`,
      [therapist_id, room_id],
    );

    await client.query('COMMIT');

    // Fire-and-forget side effects after commit.
    // SPA-NOTIFY-LIVE-001 — names ride along so the till can show "New booking — Jane".
    const liveAppt = {
      ...ap.rows[0], client_name: cli.name, treatment_name: tr.rows[0]?.name, therapist_name: named.rows[0]?.therapist_name,
    };
    req.app.get('io')?.emit('new_appointment', liveAppt);
    // SPA-PUSH-001 — and buzz the shop's tablets even if the till is closed.
    require('../services/push').notifyNewBooking(liveAppt)
      .catch((e) => console.error('[widget] push failed', e.message));
    if (cli.email) {
      sendBookingConfirmation({
        client:        cli,
        appointment:   ap.rows[0],
        treatment:     tr.rows[0],
        therapistName: named.rows[0]?.therapist_name,
        roomName:      named.rows[0]?.room_name,
        depositAmount,
        totalAmount:   Number(tr.rows[0].price),
        cancellationPolicy: policy.cancel_policy_text,
      }).catch((e) => console.error('[widget] email send failed', e));
    }
    // SPA-SMS-001 — confirmation text alongside the email (dormant without TWILIO_* env).
    sendBookingSms({ client: cli, appointment: ap.rows[0], treatment: tr.rows[0] })
      .catch((e) => console.error('[widget] sms send failed', e));
    // SPA-OWNER-NOTIFY — alert the spa owner of every new booking.
    sendOwnerNewBookingEmail({
      appointment:   ap.rows[0],
      client:        cli,
      treatment:     tr.rows[0],
      therapistName: named.rows[0]?.therapist_name,
      source:        'online',
    }).catch((e) => console.error('[widget] owner notify failed', e));

    res.status(201).json({
      appointment: {
        id: ap.rows[0].id,
        starts_at: ap.rows[0].starts_at,
        ends_at: ap.rows[0].ends_at,
        therapist_name: named.rows[0]?.therapist_name || null,
        room_name: named.rows[0]?.room_name || null,
        deposit_amount: depositAmount,
        total_amount: Number(tr.rows[0].price),
        balance_due: +(Number(tr.rows[0].price) - depositAmount).toFixed(2),
      },
      // SEPOS-SPA-AUDIT G1 — echo the SUBMITTED name, never the STORED one. On
      // an existing-client match this endpoint (public, unauthenticated) used to
      // return cli.name, turning a known phone/email into a name+membership
      // oracle on the spa's clientele. Return what the caller typed.
      client: { id: cli.id, name: b.name || null },
    });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[widget] book', err);
    res.status(500).json({ error: 'server error' });
  } finally {
    client.release();
  }
});

// SPA-VOUCHER-PAY-001 — POST /api/widget/voucher-payment-intent
// body (monetary): { value, email? }
// body (sessions): { voucher_type:'sessions', treatment_id, total_sessions, email? }
// Creates the Stripe PaymentIntent a gift-voucher purchase must be paid
// through before POST /vouchers will mint it (SPA-SEC-001). Mirrors
// /payment-intent: nothing is written to the DB here — an abandoned card
// form leaves no phantom voucher. The client-chosen value is safe for a
// monetary voucher because /vouchers sets the balance from Stripe's
// amount_received, so the buyer gets exactly what they paid; for a sessions
// bundle the amount is computed server-side from the treatment price (and
// /vouchers re-checks paid ≈ sessions × price).
router.post('/voucher-payment-intent', async (req, res) => {
  const b = req.body || {};
  const s = stripeClient();
  if (!s) return res.status(503).json({ error: 'stripe not configured' });
  try {
    const isSessions = b.voucher_type === 'sessions';
    let amount, meta;
    if (isSessions) {
      const n = Number(b.total_sessions);
      if (!n || n <= 0 || !Number.isInteger(n) || n > MAX_SESSIONS) {
        return res.status(400).json({ error: `total_sessions required (1–${MAX_SESSIONS})` });
      }
      if (!b.treatment_id) return res.status(400).json({ error: 'treatment_id required for a sessions voucher' });
      const t = await pool.query('SELECT id, name, price FROM treatments WHERE id = $1 AND active = TRUE', [Number(b.treatment_id)]);
      if (!t.rows[0]) return res.status(400).json({ error: 'treatment not found' });
      amount = +(n * Number(t.rows[0].price)).toFixed(2);
      meta = { voucher_type: 'sessions', treatment_id: String(t.rows[0].id), treatment_name: String(t.rows[0].name || ''), total_sessions: String(n) };
    } else {
      amount = Number(b.value);
      if (!amount || amount <= 0) return res.status(400).json({ error: 'value required' });
      amount = +amount.toFixed(2);
      meta = { voucher_type: 'monetary' };
    }
    if (amount > MAX_ONLINE_VOUCHER) {
      return res.status(400).json({ error: `online vouchers are capped at £${MAX_ONLINE_VOUCHER}` });
    }
    const intent = await s.s.paymentIntents.create({
      amount: Math.round(amount * 100),
      currency: 'gbp',
      automatic_payment_methods: { enabled: true },
      receipt_email: b.email || undefined,
      ...piFee(s), // SIAMPAY-002 — flat fee from the client's settlement, not the customer
      metadata: { purpose: 'spa_voucher', ...meta },
    }, s.opts);
    res.json({ client_secret: intent.client_secret, intent_id: intent.id, amount });
  } catch (err) {
    console.error('[widget] voucher-payment-intent', err);
    res.status(500).json({ error: err.message || 'server error' });
  }
});

// POST /api/widget/vouchers
// Public endpoint — called by the Baan Siam website voucher widget.
// Creates a voucher record for online purchases (payment_method always 'card').
// body (monetary):  { value, purchased_by, purchased_for, recipient_email,
//                     message?, treatment_id?, payment_intent_id? }
// body (sessions):  { voucher_type:'sessions', value (total sale price),
//                     total_sessions, treatment_id (required), ... }
//   — a "sessions" voucher is a bundle of N treatments (e.g. 5 × 60-min Thai
//     massage), exactly like the till sells (POST /api/vouchers). value is the
//     total price paid; per-session accounting is derived from value/total.
// SPA-SEC-001 — hard ceiling on an online voucher so a tampered request
// can't mint an absurd balance even on a Stripe-less demo install.
const MAX_ONLINE_VOUCHER = 1000;
const MAX_SESSIONS = 50; // sanity cap so a tampered request can't mint 9999 sessions

router.post('/vouchers', async (req, res) => {
  const {
    value, purchased_by, purchased_for, recipient_email, message,
    treatment_id, payment_intent_id, voucher_type, total_sessions,
  } = req.body || {};
  const isSessions = voucher_type === 'sessions';
  if (!value || Number(value) <= 0) return res.status(400).json({ error: 'value required' });
  if (Number(value) > MAX_ONLINE_VOUCHER) {
    return res.status(400).json({ error: `online vouchers are capped at £${MAX_ONLINE_VOUCHER}` });
  }
  if (isSessions) {
    // A session bundle online must be tied to a specific treatment (the price
    // and "what it buys" are unambiguous), and the count must be sane.
    const n = Number(total_sessions);
    if (!n || n <= 0 || !Number.isInteger(n) || n > MAX_SESSIONS) {
      return res.status(400).json({ error: `total_sessions required (1–${MAX_SESSIONS})` });
    }
    if (!treatment_id) {
      return res.status(400).json({ error: 'treatment_id required for a sessions voucher' });
    }
    const t = await pool.query('SELECT id FROM treatments WHERE id = $1 AND active = TRUE', [Number(treatment_id)]);
    if (!t.rows[0]) return res.status(400).json({ error: 'treatment not found' });
  }

  // SPA-SEC-001 — a voucher is 100% pre-paid value redeemable at the till,
  // so unlike a booking deposit it MUST be backed by a real payment when the
  // spa has Stripe configured. Mirror /book's deposit verification: require a
  // succeeded PaymentIntent and take the voucher value from Stripe's
  // amount_received (never the client-sent value). When Stripe is NOT
  // configured (demo / pre-go-live) we fall back to the client value so the
  // mock-pay demo widget still works — exactly the same trade-off as /book.
  let voucherValue = Number(value);
  const sv = stripeClient();
  if (sv) {
    if (!payment_intent_id) {
      return res.status(400).json({ error: 'payment_intent_id required — voucher must be paid for' });
    }
    let intent;
    try { intent = await sv.s.paymentIntents.retrieve(payment_intent_id, {}, sv.opts); }
    catch (err) { return res.status(400).json({ error: 'invalid payment_intent_id' }); }
    if (intent.status !== 'succeeded') {
      return res.status(402).json({ error: 'voucher payment not completed', stripe_status: intent.status });
    }
    // Reject a PaymentIntent that's already been used for another voucher.
    const used = await pool.query('SELECT id FROM vouchers WHERE stripe_payment_intent_id = $1', [intent.id]);
    if (used.rows[0]) return res.status(409).json({ error: 'this payment has already been used for a voucher' });
    voucherValue = +(intent.amount_received / 100).toFixed(2);
    if (voucherValue <= 0) return res.status(402).json({ error: 'voucher payment captured £0' });
    // SEPOS-SPA-AUDIT M2 — bind the session COUNT to the amount actually paid,
    // exactly like /book binds the deposit to the server price. Without this the
    // client sets total_sessions freely (only capped at 50), so paying for one
    // session mints N full same-duration treatments. Require paid ≈ sessions × price.
    if (isSessions) {
      const tp = await pool.query('SELECT price FROM treatments WHERE id = $1', [Number(treatment_id)]);
      const unit = Number(tp.rows[0]?.price) || 0;
      const expectedPence = Math.round(Number(total_sessions) * unit * 100);
      if (unit <= 0 || Math.abs(intent.amount_received - expectedPence) > 1) {
        return res.status(402).json({
          error: `voucher payment £${(intent.amount_received / 100).toFixed(2)} doesn't match ${total_sessions} × £${unit.toFixed(2)} for this treatment`,
        });
      }
    }
  }
  const stripeIntentId = sv ? payment_intent_id : null;

  // Generate unique code (SPA-XXXXXXXX)
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  for (let i = 0; i < 10; i++) {
    let c = 'SPA-';
    for (let j = 0; j < 8; j++) c += chars[Math.floor(Math.random() * chars.length)];
    const exists = await pool.query('SELECT id FROM vouchers WHERE code = $1', [c]);
    if (!exists.rows[0]) { code = c; break; }
  }
  if (!code) return res.status(500).json({ error: 'Could not generate unique code' });

  // Expiry = 1 year from today
  const expires = new Date();
  expires.setFullYear(expires.getFullYear() + 1);
  const expiresAt = expires.toISOString().slice(0, 10);

  try {
    const { rows } = await pool.query(
      `INSERT INTO vouchers
         (code, initial_value, remaining_value, purchased_by, purchased_for,
          recipient_email, payment_method, notes, expires_at, treatment_id,
          stripe_payment_intent_id,
          voucher_type, total_sessions, sessions_remaining, channel)
       VALUES ($1,$2,$2,$3,$4,$5,'card',$6,$7,$8,$9,$10,$11,$11,'online') RETURNING *`,
      [
        code,
        voucherValue,
        purchased_by  || null,
        purchased_for || null,
        recipient_email || null,
        message       || null,
        expiresAt,
        treatment_id  ? Number(treatment_id) : null,
        stripeIntentId,
        isSessions ? 'sessions' : 'monetary',
        isSessions ? Number(total_sessions) : null,
      ],
    );
    const voucher = rows[0];

    // SPA-VOUCHER-CONTACT — make the online buyer findable in the till.
    // Before this, an online voucher/session sale created NO client record,
    // so staff searching Clients for the buyer found nothing (Highbury's
    // "Terry" case: needed to contact a session buyer, no contact anywhere
    // in Client Search even though we held his email). Find-or-create by
    // email (exact, case-insensitive) → else exact name → else create, then
    // link vouchers.client_id so the voucher card shows the linked client.
    // The record is deliberately minimal (name + email; no GDPR/marketing
    // flags claimed) — it's an operational contact record, same as a phone
    // booking. Failure here must never break the paid purchase → try/catch.
    try {
      const buyerEmail = String(recipient_email || '').trim().toLowerCase();
      // For a gift the person who'll come IN is the recipient; for a
      // self-purchase widgets send purchased_for = purchaser (or blank).
      const buyerName = String(purchased_for || purchased_by || '').trim();
      let clientId = null;
      if (buyerEmail) {
        const byEmail = await pool.query(
          'SELECT id FROM clients WHERE lower(email) = $1 ORDER BY id LIMIT 1', [buyerEmail]);
        clientId = byEmail.rows[0]?.id || null;
      }
      if (!clientId && buyerName) {
        const byName = await pool.query(
          'SELECT id FROM clients WHERE lower(name) = lower($1) ORDER BY id LIMIT 1', [buyerName]);
        clientId = byName.rows[0]?.id || null;
        // Existing client matched by name but missing an email → backfill it,
        // so the contact detail from this sale isn't lost.
        if (clientId && buyerEmail) {
          await pool.query(
            "UPDATE clients SET email = $1 WHERE id = $2 AND (email IS NULL OR email = '')",
            [buyerEmail, clientId]);
        }
      }
      if (!clientId && buyerName) {
        const ins = await pool.query(
          `INSERT INTO clients (name, email, notes)
           VALUES ($1, $2, 'Auto-created from online voucher purchase') RETURNING id`,
          [buyerName, buyerEmail || null]);
        clientId = ins.rows[0].id;
      }
      if (clientId) {
        await pool.query('UPDATE vouchers SET client_id = $1 WHERE id = $2', [clientId, voucher.id]);
        voucher.client_id = clientId;
      }
    } catch (e) {
      console.error('[widget/vouchers] client link failed (purchase unaffected)', e);
    }

    // Fire-and-forget gift email
    if (voucher.recipient_email) {
      const tName = treatment_id
        ? (await pool.query('SELECT name FROM treatments WHERE id = $1', [Number(treatment_id)])).rows[0]?.name
        : null;
      sendVoucherGiftEmail({ voucher, treatment_name: tName })
        .then(async (r) => {
          if (r && r.ok) {
            await pool.query('UPDATE vouchers SET email_sent_at = now() WHERE id = $1', [voucher.id]);
          }
        })
        .catch((e) => console.error('[widget/vouchers] email failed', e));
    }

    res.status(201).json({ voucher });
  } catch (err) {
    console.error('[widget/vouchers] create', err);
    res.status(500).json({ error: 'server error' });
  }
});

// GET /api/widget/voucher/:code/wallet-pass
// Returns a signed Apple Wallet .pkpass for the voucher. Public — the code is
// the bearer token (same trust model as quoting the code at the till). Returns
// 503 until the PASS_SIGNER_* certs are set on Railway.
router.get('/voucher/:code/wallet-pass', async (req, res) => {
  const code = req.params.code;
  try {
    if (!voucherWalletPass.isConfigured()) {
      return res.status(503).json({ error: 'Apple Wallet not configured' });
    }
    const v = await loadVoucherByCode(code);
    if (!v) return res.status(404).json({ error: 'Voucher not found' });
    // SPA-LOYALTY-001 L2 — register the pass so it becomes UPDATABLE: Wallet
    // signs up with our pass web service and the balance refreshes on the
    // phone after each redemption. Get-or-create keeps the token stable so a
    // re-download replaces (not duplicates) the pass in Wallet. Registry
    // hiccups degrade to a static pass — never block the download.
    let passOpts = {};
    try {
      const crypto = require('crypto');
      const apiBase = (process.env.PUBLIC_API_URL || 'https://spa-api.siamepos.co.uk').replace(/\/$/, '');
      let rec = (await pool.query(`SELECT auth_token FROM wallet_passes WHERE serial = $1`, [v.code])).rows[0];
      if (!rec) {
        await pool.query(
          `INSERT INTO wallet_passes (kind, voucher_id, serial, auth_token)
           VALUES ('voucher', $1, $2, $3) ON CONFLICT (serial) DO NOTHING`,
          [v.id, v.code, crypto.randomBytes(24).toString('hex')],
        );
        rec = (await pool.query(`SELECT auth_token FROM wallet_passes WHERE serial = $1`, [v.code])).rows[0];
      }
      if (rec) passOpts = { webServiceURL: `${apiBase}/api/wallet`, authenticationToken: rec.auth_token };
    } catch (e) {
      console.warn('[voucher] wallet-pass registry failed (pass still issued, static):', e.message);
    }
    const buf = await voucherWalletPass.buildVoucherPass(v, passOpts);
    res.set('Content-Type', 'application/vnd.apple.pkpass');
    res.set('Content-Disposition', `attachment; filename="${v.code}.pkpass"`);
    res.send(buf);
  } catch (err) {
    if (err.code === 'PASS_NOT_CONFIGURED') {
      return res.status(503).json({ error: 'Apple Wallet not configured' });
    }
    console.error('[voucher] wallet-pass', err);
    res.status(500).json({ error: 'Could not build wallet pass' });
  }
});

// GET /api/widget/voucher/:code/google-wallet
// Redirects to the signed "Save to Google Wallet" URL for the voucher. Public,
// same bearer-code model. Returns 503 until GOOGLE_WALLET_* env is set.
router.get('/voucher/:code/google-wallet', async (req, res) => {
  const code = req.params.code;
  try {
    if (!voucherGoogleWallet.isConfigured()) {
      return res.status(503).json({ error: 'Google Wallet not configured' });
    }
    const v = await loadVoucherByCode(code);
    if (!v) return res.status(404).json({ error: 'Voucher not found' });
    const url = voucherGoogleWallet.buildSaveUrl(v);
    res.redirect(302, url);
  } catch (err) {
    if (err.code === 'GWALLET_NOT_CONFIGURED') {
      return res.status(503).json({ error: 'Google Wallet not configured' });
    }
    console.error('[voucher] google-wallet', err);
    res.status(500).json({ error: 'Could not build Google Wallet link' });
  }
});

// ── Booking (appointment) wallet passes ────────────────────────────────
// SPA-WALLET-BOOKING-001 — bearer token is the HMAC booking token from the
// confirmation email (same trust model as the manage-link). Both return 503
// until the relevant credentials are set on Railway.

// GET /api/widget/booking/:token/wallet-pass  → Apple Wallet .pkpass
router.get('/booking/:token/wallet-pass', async (req, res) => {
  try {
    if (!bookingWalletPass.isConfigured()) {
      return res.status(503).json({ error: 'Apple Wallet not configured' });
    }
    const found = await loadAppointmentByToken(req.params.token);
    if (!found) return res.status(404).json({ error: 'Booking not found' });
    const buf = await bookingWalletPass.buildBookingPass(found.appt, { manageUrl: found.manageUrl });
    res.set('Content-Type', 'application/vnd.apple.pkpass');
    res.set('Content-Disposition', `attachment; filename="booking-${found.appt.id}.pkpass"`);
    res.send(buf);
  } catch (err) {
    if (err.code === 'PASS_NOT_CONFIGURED') {
      return res.status(503).json({ error: 'Apple Wallet not configured' });
    }
    console.error('[booking] wallet-pass', err);
    res.status(500).json({ error: 'Could not build wallet pass' });
  }
});

// GET /api/widget/booking/:token/google-wallet  → redirect to Save URL
router.get('/booking/:token/google-wallet', async (req, res) => {
  try {
    if (!bookingGoogleWallet.isConfigured()) {
      return res.status(503).json({ error: 'Google Wallet not configured' });
    }
    const found = await loadAppointmentByToken(req.params.token);
    if (!found) return res.status(404).json({ error: 'Booking not found' });
    const url = bookingGoogleWallet.buildSaveUrl(found.appt, { manageUrl: found.manageUrl });
    res.redirect(302, url);
  } catch (err) {
    if (err.code === 'GWALLET_NOT_CONFIGURED') {
      return res.status(503).json({ error: 'Google Wallet not configured' });
    }
    console.error('[booking] google-wallet', err);
    res.status(500).json({ error: 'Could not build Google Wallet link' });
  }
});

module.exports = router;
