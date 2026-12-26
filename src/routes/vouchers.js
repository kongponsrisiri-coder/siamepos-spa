// Voucher routes — sell, look up, redeem, track spending
const express = require('express');
const { pool } = require('../db/dbAdapter');
const { requireRole } = require('../middleware/auth');
const { denyAction } = require('../services/permissions'); // SPA-SESSIONS-LOCK-001 / SPA-RBAC-002
const { sendVoucherGiftEmail } = require('../services/emailService');
const { buildAt } = require('../services/availability');
const { isOffline, pushVoucherOp } = require('../services/syncService');
const offlineQueue = require('../services/offlineQueue');
const walletPush = require('../services/walletPush'); // SPA-LOYALTY-001 L2 — live pass balances

// Voucher is valid through the END of expires_at in London time. Without
// this, `new Date('2026-05-21') < new Date()` flips the voucher to expired
// the moment we cross 00:00 UTC = 01:00 BST — i.e. an hour into the day
// the voucher was supposed to still be valid for.
// SPA-VOUCHER-YEAR-001 — this must NEVER throw. A browser date field accepts
// years up to 275760, so one extra digit stores e.g. 202666-09-30; PG keeps it
// happily, and `toISOString()` then returns the EXPANDED form "+202666-09-30",
// whose first ten characters are "+202666-09" — the old slice(0,10) parsed a
// missing day, built an Invalid Date, and the next toISOString() raised
// RangeError. That 500'd /vouchers/lookup, so a customer standing at the till
// with a perfectly good voucher could not pay (Highbury, 20 Sep). Anything we
// cannot read as a real date is treated as NOT expired: refusing a valid
// voucher over a typo in its expiry is the worse failure.
function isExpired(expires_at) {
  if (!expires_at) return false;
  let y, mo, d;
  if (expires_at instanceof Date) {
    if (Number.isNaN(expires_at.getTime())) return false;
    y  = expires_at.getUTCFullYear();
    mo = expires_at.getUTCMonth() + 1;
    d  = expires_at.getUTCDate();
  } else {
    const m = /^\+?(\d{1,6})-(\d{2})-(\d{2})/.exec(String(expires_at));
    if (!m) return false;
    y = Number(m[1]); mo = Number(m[2]); d = Number(m[3]);
  }
  // A year outside the ordinary range is a typo, not a date anyone meant.
  if (!(y >= 1900 && y <= 9999)) return false;
  // End of day London = next day's 00:00 in London.
  const next = new Date(Date.UTC(y, mo - 1, d + 1));
  if (Number.isNaN(next.getTime())) return false;
  const nextStr = next.toISOString().slice(0, 10);
  return Date.now() >= buildAt(nextStr, '00:00').getTime();
}

// SPA-VOUCHER-YEAR-001 — stop the bad value getting in at all. Returns the
// date unchanged, or null when it is unusable so COALESCE keeps what is there.
function cleanExpiry(v) {
  if (v === undefined || v === null || v === '') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v).trim());
  if (!m) return null;
  const y = Number(m[1]);
  if (y < 1900 || y > 2200) return null;
  return m[0];
}

const router = express.Router();

// Generate a unique voucher code  e.g. SPA-A1B2C3D4
function generateCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = 'SPA-';
  for (let i = 0; i < 8; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

// GET /api/vouchers?q=&status=
router.get('/', async (req, res) => {
  const { q, status } = req.query;
  try {
    let where = 'WHERE 1=1';
    const params = [];
    if (q) {
      params.push(`%${q}%`);
      // SPA-VOUCHER-CONTACT — recipient_email included so staff can find an
      // online buyer by the email the system already holds ("Terry" case).
      where += ` AND (v.code ILIKE $${params.length} OR v.purchased_by ILIKE $${params.length} OR v.purchased_for ILIKE $${params.length} OR v.recipient_email ILIKE $${params.length})`;
    }
    if (status) { params.push(status); where += ` AND v.status = $${params.length}`; }
    const { rows } = await pool.query(
      `SELECT v.*,
              c.name  AS client_name,
              th.name AS sold_by_name,
              t.name  AS treatment_name
       FROM vouchers v
       LEFT JOIN clients    c  ON c.id  = v.client_id
       LEFT JOIN therapists th ON th.id = v.sold_by
       LEFT JOIN treatments t  ON t.id  = v.treatment_id
       ${where}
       ORDER BY v.purchased_at DESC
       LIMIT 200`,
      params,
    );
    res.json({ vouchers: rows });
  } catch (err) {
    console.error('[vouchers] list', err);
    res.status(500).json({ error: 'server error' });
  }
});

// GET /api/vouchers/lookup?code=SPA-XXXXXXXX  — public-ish lookup for checkout
router.get('/lookup', async (req, res) => {
  const code = (req.query.code || '').trim().toUpperCase();
  if (!code) return res.status(400).json({ error: 'code required' });
  try {
    const { rows } = await pool.query(
      // treatment_duration lets the till accept a session voucher against ANY
      // treatment of the SAME duration (a 60-min bundle → any 60-min treatment),
      // matching the server-side redeem rule instead of an exact-treatment lock.
      `SELECT v.*, c.name AS client_name, t.name AS treatment_name,
              t.duration_minutes AS treatment_duration
       FROM vouchers v
       LEFT JOIN clients   c ON c.id = v.client_id
       LEFT JOIN treatments t ON t.id = v.treatment_id
       WHERE v.code = $1`,
      [code],
    );
    if (!rows[0]) return res.status(404).json({ error: 'Voucher not found' });
    const v = rows[0];
    // Auto-expire check
    if (v.status === 'active' && isExpired(v.expires_at)) {
      await pool.query("UPDATE vouchers SET status = 'expired' WHERE id = $1", [v.id]);
      v.status = 'expired';
    }
    res.json({ voucher: v });
  } catch (err) {
    console.error('[vouchers] lookup', err);
    res.status(500).json({ error: 'server error' });
  }
});

// GET /api/vouchers/:id  — detail + redemption history
router.get('/:id', async (req, res) => {
  const id = Number(req.params.id);
  try {
    const v = await pool.query(
      `SELECT v.*, c.name AS client_name, th.name AS sold_by_name, t.name AS treatment_name
       FROM vouchers v
       LEFT JOIN clients    c  ON c.id  = v.client_id
       LEFT JOIN therapists th ON th.id = v.sold_by
       LEFT JOIN treatments t  ON t.id  = v.treatment_id
       WHERE v.id = $1`,
      [id],
    );
    if (!v.rows[0]) return res.status(404).json({ error: 'not found' });
    const r = await pool.query(
      `SELECT vr.*, th.name AS redeemed_by_name
       FROM voucher_redemptions vr
       LEFT JOIN therapists th ON th.id = vr.redeemed_by
       WHERE vr.voucher_id = $1
       ORDER BY vr.redeemed_at DESC`,
      [id],
    );
    res.json({ voucher: v.rows[0], redemptions: r.rows });
  } catch (err) {
    console.error('[vouchers] get', err);
    res.status(500).json({ error: 'server error' });
  }
});

// POST /api/vouchers  — sell a voucher
// body (monetary, existing):
//   { value, purchased_by, purchased_for, client_id?, expires_at?, notes?, sold_by? }
// body (sessions, new):
//   { voucher_type:'sessions', value (sale price), total_sessions, treatment_id?, ... }
//   — treatment_id NULL means "any treatment in the menu".
// SPA-COMP-VOUCHER-001 — 'comp' = complimentary / gifted by the shop. No
// money changes hands: reports exclude comp sales from money-taken and show
// them in their own bucket. Face value may be 0 (e.g. a free-session gift).
const VOUCHER_PAYMENT_METHODS = ['cash', 'card', 'bank_transfer', 'split', 'comp']; // SPA-BANK-TRANSFER-001

// SPA-VOUCHER-SPLIT-001 — a split sale must say how much was cash and how
// much card, adding up to the sale price; otherwise the day's cash-up can't
// tell where the money went. Returns { json } or { error }.
function cleanSplit(split_payments, value) {
  if (!Array.isArray(split_payments) || split_payments.length === 0) {
    return { error: 'Enter how much was paid by cash and how much by card.' };
  }
  const clean = [];
  for (const p of split_payments) {
    const m = String((p && p.method) || '').toLowerCase();
    const a = Number(p && p.amount);
    if (!['cash', 'card', 'bank_transfer'].includes(m)) return { error: `split_payments: bad method "${p && p.method}"` };
    if (!isFinite(a) || a <= 0) return { error: 'split_payments: each amount must be more than £0' };
    clean.push({ method: m, amount: +a.toFixed(2) });
  }
  const sum = clean.reduce((t, p) => t + p.amount, 0);
  if (Math.abs(sum - Number(value)) > 0.005) {
    return { error: `Split adds up to £${sum.toFixed(2)} — it must equal the sale price £${Number(value).toFixed(2)}.` };
  }
  return { json: JSON.stringify(clean) };
}

async function sendGiftEmail(voucher) {
  const tName = voucher.treatment_id
    ? (await pool.query('SELECT name FROM treatments WHERE id = $1', [voucher.treatment_id])).rows[0]?.name
    : null;
  sendVoucherGiftEmail({ voucher, treatment_name: tName })
    .then(async (r) => {
      if (r && r.ok) {
        await pool.query('UPDATE vouchers SET email_sent_at = now() WHERE id = $1', [voucher.id]);
      }
    })
    .catch((e) => console.error('[vouchers] gift email failed', e));
}

router.post('/', async (req, res) => {
  const {
    value, purchased_by, purchased_for, client_id, expires_at, notes, sold_by,  // expires_at cleaned below (SPA-VOUCHER-YEAR-001)
    voucher_type, total_sessions, treatment_id, recipient_email, payment_method,
    split_payments,
  } = req.body || {};
  const isSessions = voucher_type === 'sessions';
  // SPA-SESSIONS-LOCK-001 — selling a session package is an admin action by
  // default (the owner can grant it to a role in Roles & Permissions).
  // Monetary gift vouchers are unaffected.
  if (isSessions && await denyAction(req, res, 'manage_sessions')) return;
  const isComp = payment_method === 'comp';
  // Comp vouchers may carry £0 (pure free sessions); paid vouchers need a value.
  if (isComp ? !(Number(value) >= 0) : (!value || Number(value) <= 0)) {
    return res.status(400).json({ error: 'value required' });
  }
  if (!payment_method || !VOUCHER_PAYMENT_METHODS.includes(payment_method)) {
    return res.status(400).json({ error: 'payment_method required (cash | card | split)' });
  }
  let splitJson = null;
  if (payment_method === 'split') {
    const sp = cleanSplit(split_payments, value);
    if (sp.error) return res.status(400).json({ error: sp.error });
    splitJson = sp.json;
  }
  // SPA-VOUCHER-YEAR-001 — say so rather than quietly storing no expiry.
  if (expires_at && !cleanExpiry(expires_at)) {
    return res.status(400).json({ error: 'That expiry date does not look right — check the year.' });
  }
  if (isSessions) {
    if (!total_sessions || Number(total_sessions) <= 0) {
      return res.status(400).json({ error: 'total_sessions required for a sessions voucher' });
    }
    if (treatment_id) {
      const t = await pool.query('SELECT id FROM treatments WHERE id = $1 AND active = TRUE', [Number(treatment_id)]);
      if (!t.rows[0]) return res.status(400).json({ error: 'treatment not found' });
    }
  }
  try {
    // Ensure unique code
    let code;
    for (let i = 0; i < 10; i++) {
      code = generateCode();
      const exists = await pool.query('SELECT id FROM vouchers WHERE code = $1', [code]);
      if (!exists.rows[0]) break;
    }
    // For session vouchers, remaining_value still tracks "what's left of
    // what they paid" (sale_price × sessions_remaining / total_sessions),
    // so the existing accounting / outstanding-balance display still
    // makes sense — but it's recomputed on each redemption rather than
    // taking real deductions.
    const { rows } = await pool.query(
      `INSERT INTO vouchers
         (code, initial_value, remaining_value, purchased_by, purchased_for,
          client_id, expires_at, notes, sold_by,
          voucher_type, total_sessions, sessions_remaining, treatment_id,
          recipient_email, payment_method, split_payments)
       VALUES ($1,$2,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10,$11,$12,$13,$14) RETURNING *`,
      [
        code, Number(value), purchased_by || null, purchased_for || null,
        client_id || null, cleanExpiry(expires_at), notes || null,
        sold_by || req.staff?.id || null,
        isSessions ? 'sessions' : 'monetary',
        isSessions ? Number(total_sessions) : null,
        isSessions ? (treatment_id ? Number(treatment_id) : null) : null,
        recipient_email || null,
        payment_method,
        splitJson,
      ],
    );
    const voucher = rows[0];

    // Fire-and-forget gift email. If BREVO_API_KEY isn't set the helper
    // returns { skipped:true } without throwing; recipient_email is left
    // on the row so the operator can resend later.
    if (voucher.recipient_email) sendGiftEmail(voucher);

    res.status(201).json({ voucher });
  } catch (err) {
    console.error('[vouchers] create', err);
    res.status(500).json({ error: 'server error' });
  }
});

// PUT /api/vouchers/:id  — update details (link client, notes, etc.)
// SPA-VOUCHER-EDIT-001 — every detail taken at the sale can be corrected
// afterwards (Korakot: in a rush staff can't fill everything in). Only the
// fields present in the body change; '' / null clears a text field.
//   text:     purchased_by, purchased_for, recipient_email, notes
//   link:     client_id, expires_at, status ('active' | 'cancelled')
//   sale:     value (price), payment_method (+ split_payments)
//   sessions: treatment_id ('' = any treatment), total_sessions
// Names / email / notes / client link: any till user (filling in after a rush).
// Price, payment, sessions, treatment, expiry, status: a session package needs
// manage_sessions (SPA-SESSIONS-LOCK-001); a money voucher needs admin/manager.
router.put('/:id', async (req, res) => {
  const id = Number(req.params.id);
  const body = req.body || {};
  const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
  try {
    const cur = (await pool.query('SELECT * FROM vouchers WHERE id = $1', [id])).rows[0];
    if (!cur) return res.status(404).json({ error: 'not found' });
    const isSessions = cur.voucher_type === 'sessions';
    const termsChange = ['value', 'payment_method', 'split_payments', 'total_sessions', 'treatment_id', 'expires_at', 'status'].some(has);
    if (termsChange) {
      if (isSessions) {
        if (await denyAction(req, res, 'manage_sessions')) return;
      } else if (!['admin', 'manager'].includes(req.staff?.role)) {
        return res.status(403).json({ error: 'Only a manager can change the price, payment or expiry.' });
      }
    }

    const set = {};   // column → new value (column names are fixed below, never from the body)
    const text = (v) => { const t = String(v == null ? '' : v).trim(); return t || null; };
    for (const k of ['purchased_by', 'purchased_for', 'notes']) if (has(k)) set[k] = text(body[k]);
    if (has('recipient_email')) {
      const e = text(body.recipient_email);
      if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return res.status(400).json({ error: 'That email address does not look right.' });
      set.recipient_email = e;
    }
    if (body.client_id) set.client_id = Number(body.client_id);

    // SPA-VOUCHER-EXPIRY-001 — a voucher that was auto-expired comes BACK when
    // the shop corrects the date (Highbury sold a 3-session package with the
    // expiry set to the day of sale, so it read Expired with nothing used).
    let nextStatus = ['active', 'cancelled'].includes(body.status) ? body.status : null;
    if (has('expires_at')) {
      if (body.expires_at) {
        // SPA-VOUCHER-YEAR-001 — a mistyped year never reaches the column.
        const newExpiry = cleanExpiry(body.expires_at);
        if (!newExpiry) return res.status(400).json({ error: 'That expiry date does not look right — check the year.' });
        set.expires_at = newExpiry;
        if (!nextStatus && cur.status === 'expired' && !isExpired(newExpiry)) nextStatus = 'active';
      } else if (body.expires_at === '' || body.expires_at === null) {
        set.expires_at = null;  // "no expiry"
        if (!nextStatus && cur.status === 'expired') nextStatus = 'active';
      }
    }

    // ── Sale price, sessions, treatment ─────────────────────────────────
    const oldValue = Number(cur.initial_value);
    const newValue = has('value') ? Number(body.value) : oldValue;
    const method   = has('payment_method') ? body.payment_method : cur.payment_method;
    if (has('value') || has('payment_method')) {
      if (method && !VOUCHER_PAYMENT_METHODS.includes(method)) {
        return res.status(400).json({ error: 'payment_method must be cash | card | split | comp' });
      }
      if (!isFinite(newValue) || newValue < 0 || (method !== 'comp' && newValue <= 0)) {
        return res.status(400).json({ error: 'Enter a sale price.' });
      }
      set.initial_value = +newValue.toFixed(2);
      set.payment_method = method;
      if (method === 'split') {
        const sp = cleanSplit(body.split_payments, newValue);
        if (sp.error) return res.status(400).json({ error: sp.error });
        set.split_payments = sp.json;
      } else {
        set.split_payments = null;
      }
    }

    let remainingStatus = null;  // 'used' / 'active' when the balance changes
    if (isSessions) {
      if (has('treatment_id')) {
        if (body.treatment_id) {
          const t = await pool.query('SELECT id FROM treatments WHERE id = $1', [Number(body.treatment_id)]);
          if (!t.rows[0]) return res.status(400).json({ error: 'treatment not found' });
          set.treatment_id = Number(body.treatment_id);
        } else {
          set.treatment_id = null;  // any treatment
        }
      }
      const oldTotal = Number(cur.total_sessions || 0);
      const used = oldTotal - Number(cur.sessions_remaining || 0);
      const newTotal = has('total_sessions') ? Number(body.total_sessions) : oldTotal;
      if (has('total_sessions') && (!Number.isInteger(newTotal) || newTotal < 1)) {
        return res.status(400).json({ error: 'Number of sessions must be a whole number, 1 or more.' });
      }
      if (newTotal < used) {
        return res.status(400).json({ error: `${used} session${used === 1 ? ' has' : 's have'} already been used — the package can't have fewer than that.` });
      }
      if (newTotal !== oldTotal || newValue !== oldValue) {
        const left = newTotal - used;
        set.total_sessions = newTotal;
        set.sessions_remaining = left;
        set.remaining_value = +(newValue / newTotal * left).toFixed(2);
        remainingStatus = left <= 0 ? 'used' : 'active';
      }
    } else if (newValue !== oldValue) {
      const usedValue = +(oldValue - Number(cur.remaining_value || 0)).toFixed(2);
      if (newValue + 0.005 < usedValue) {
        return res.status(400).json({ error: `£${usedValue.toFixed(2)} has already been used — the value can't be less than that.` });
      }
      const left = +(newValue - usedValue).toFixed(2);
      set.remaining_value = left;
      remainingStatus = left <= 0 ? 'used' : 'active';
    }
    // A balance change only flips used ↔ active; it never revives a
    // cancelled or expired voucher on its own.
    if (!nextStatus && remainingStatus && ['used', 'active'].includes(cur.status)) nextStatus = remainingStatus;
    if (nextStatus) set.status = nextStatus;

    const cols = Object.keys(set);
    let voucher = cur;
    if (cols.length) {
      const assignments = cols.map((c, i) => `${c} = $${i + 2}`).join(', ');
      const { rows } = await pool.query(
        `UPDATE vouchers SET ${assignments} WHERE id = $1 RETURNING *`,
        [id, ...cols.map((c) => set[c])],
      );
      voucher = rows[0];
    }
    walletPush.bumpVoucherPass(voucher.code).catch(() => {});
    res.json({ voucher });
  } catch (err) {
    console.error('[vouchers] update', err);
    res.status(500).json({ error: 'server error' });
  }
});

// POST /api/vouchers/:id/send-email   body: { email? }
// SPA-VOUCHER-RESEND-001 — (re)send the gift voucher email. An `email` in the
// body is saved on the voucher first (customer gave a new / corrected
// address). Waits for Brevo so the till can say whether it really went.
router.post('/:id/send-email', async (req, res) => {
  const id = Number(req.params.id);
  const email = String((req.body && req.body.email) || '').trim();
  try {
    const cur = (await pool.query('SELECT voucher_type FROM vouchers WHERE id = $1', [id])).rows[0];
    if (!cur) return res.status(404).json({ error: 'not found' });
    if (email) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'That email address does not look right.' });
      await pool.query('UPDATE vouchers SET recipient_email = $2 WHERE id = $1', [id, email]);
    }
    const voucher = (await pool.query('SELECT * FROM vouchers WHERE id = $1', [id])).rows[0];
    if (!voucher.recipient_email) return res.status(400).json({ error: 'Add an email address first.' });
    if (voucher.status === 'cancelled') return res.status(400).json({ error: 'This voucher is cancelled — it can\'t be sent.' });
    const tName = voucher.treatment_id
      ? (await pool.query('SELECT name FROM treatments WHERE id = $1', [voucher.treatment_id])).rows[0]?.name
      : null;
    const r = await sendVoucherGiftEmail({ voucher, treatment_name: tName });
    if (r && r.ok) {
      await pool.query('UPDATE vouchers SET email_sent_at = now() WHERE id = $1', [id]);
      return res.json({ ok: true, sent_to: voucher.recipient_email });
    }
    if (r && r.skipped) return res.status(503).json({ error: 'Email is not set up for this shop yet — ask SiamEPOS to switch it on.' });
    return res.status(502).json({ error: 'The email service refused the message — try again in a minute.' });
  } catch (err) {
    console.error('[vouchers] send-email', err);
    res.status(500).json({ error: 'server error' });
  }
});

// POST /api/vouchers/:id/redeem
//
// Monetary voucher:  body { amount, bill_id?, notes? }  → deducts amount.
// Sessions voucher:  body { bill_id, treatment_id, notes? } → consumes 1
//   session if the treatment matches the voucher's treatment_id (or the
//   voucher accepts any). The amount written to voucher_redemptions is
//   the value of one session (initial_value / total_sessions) so reports
//   still see the £ that was used.
router.post('/:id/redeem', async (req, res) => {
  const id = Number(req.params.id);
  // SPA-VOUCHER-UPGRADE-001 — accept_difference: the operator has confirmed a
  // duration-mismatched session redemption on the till prompt. Without it a
  // mismatch is refused (which is also what keeps stale tills on the old,
  // safe behaviour — they never send the flag).
  // collect_balance (SPA-VOUCHER-ANYTREAT-001): the operator chose "use 1
  // session AND collect the bill balance at the till" — the redemption is
  // recorded covers_bill=FALSE so the bill can only close via a real payment.
  // Used for any-treatment session vouchers, where the server has no duration
  // to compare and must not assume the session swallows the bill.
  const { amount, bill_id, notes, treatment_id, accept_difference, collect_balance } = req.body || {};

  // Phase B Option A — gift-voucher balances live in the cloud and could be
  // redeemed on another device, so redeeming offline risks double-spend.
  // Block it on an offline desktop till; no-op in cloud mode.
  if (isOffline()) {
    return res.status(503).json({
      error: 'offline',
      offline: true,
      message: 'Gift vouchers can only be redeemed with an internet connection. Please take cash for now, or redeem the voucher once you’re back online.',
    });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: vRows } = await client.query(
      'SELECT * FROM vouchers WHERE id = $1 FOR UPDATE',
      [id],
    );
    if (!vRows[0]) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'not found' }); }
    const v = vRows[0];

    // SEPOS-SPA-BUGHUNT C2 — idempotency. Voucher redemption and bill closure are
    // two separate client calls; if /pay failed after a successful redeem and the
    // operator retried, the voucher would be decremented a SECOND time (double
    // spend / lost value). Checked first (before the status gate) so a retry on a
    // now-'used' voucher still returns success rather than "Voucher is used".
    // The FOR UPDATE lock above serializes concurrent retries on the same voucher.
    if (bill_id) {
      const dup = await client.query(
        `SELECT * FROM voucher_redemptions
           WHERE voucher_id = $1 AND bill_id = $2 AND reversed_at IS NULL
           ORDER BY id DESC LIMIT 1`,
        [id, Number(bill_id)],
      );
      if (dup.rows[0]) {
        await client.query('COMMIT');
        const r = dup.rows[0];
        return res.json({
          redemption: r,
          idempotent: true,
          amount_used: Number(r.amount_used || 0),
          sessions_used: Number(r.sessions_used || 0),
          remaining_value: Number(v.remaining_value || 0),
          sessions_remaining: Number(v.sessions_remaining || 0),
          // NULL (legacy row) counts as covering — pre-upgrade redemptions
          // always closed the whole bill.
          covers_bill: r.covers_bill !== false && Number(r.covers_bill) !== 0,
        });
      }
    }

    if (v.status !== 'active') {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: `Voucher is ${v.status}` });
    }
    if (isExpired(v.expires_at)) {
      // Roll back the redemption transaction, THEN persist the expiry flip
      // on the pool — doing the UPDATE inside the about-to-rollback tx threw
      // the status change away, so expired vouchers kept showing as active.
      await client.query('ROLLBACK');
      await pool.query("UPDATE vouchers SET status = 'expired' WHERE id = $1 AND status = 'active'", [id]);
      return res.status(400).json({ error: 'Voucher has expired' });
    }

    // SPA-VOUCHER-UPGRADE-001 — balance the customer owes at the till right
    // now (bill total already nets discounts; deposit was pre-paid online).
    // Decides whether this redemption entitles a whole-bill voucher close
    // (covers_bill), for both the sessions and monetary paths.
    let billBalance = null;
    if (bill_id) {
      const b = await pool.query(
        `SELECT b.total, COALESCE(a.deposit_amount, 0) AS deposit_amount
         FROM bills b JOIN appointments a ON a.id = b.appointment_id
         WHERE b.id = $1`,
        [Number(bill_id)],
      );
      if (b.rows[0]) {
        billBalance = +Math.max(0, Number(b.rows[0].total) - Number(b.rows[0].deposit_amount || 0)).toFixed(2);
      }
    }

    // ── Sessions voucher path ────────────────────────────────────────
    if (v.voucher_type === 'sessions') {
      const sessionsLeft = Number(v.sessions_remaining || 0);
      if (sessionsLeft <= 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'No sessions remaining on this voucher' });
      }
      const sessionsValue = Number(v.total_sessions) > 0
        ? +(Number(v.initial_value) / Number(v.total_sessions)).toFixed(2)
        : 0;

      // Treatment match — relaxed: allow if EITHER the IDs match OR
      // the durations match. So a "10 × 60-min Thai massage" voucher
      // can be used against ANY 60-minute treatment, not just the
      // exact treatment it was sold for. Voucher with treatment_id =
      // NULL is "any treatment" so this whole block is skipped.
      //
      // SPA-VOUCHER-UPGRADE-001 — a duration MISMATCH is no longer a dead
      // end. With the operator's explicit accept_difference confirmation:
      //   • bill treatment LONGER than the voucher's → the session credits
      //     its £ value (initial_value / total_sessions) and the difference
      //     stays DUE (covers_bill = FALSE unless the value covers it).
      //   • bill treatment SHORTER → allowed with a warning on the till; one
      //     full session is consumed, bill closes as voucher (Korakot's
      //     option b — no change given).
      // Without the flag we refuse with a structured body the new till turns
      // into its prompt; stale tills just show the message (old behaviour).
      let coversBill = true;
      if (v.treatment_id && treatment_id && Number(treatment_id) !== Number(v.treatment_id)) {
        const durations = await pool.query(
          'SELECT id, name, duration_minutes FROM treatments WHERE id = ANY($1::int[])',
          [[Number(v.treatment_id), Number(treatment_id)]],
        );
        const voucherTreatment = durations.rows.find(t => t.id === Number(v.treatment_id));
        const billTreatment    = durations.rows.find(t => t.id === Number(treatment_id));
        const vDur = Number(voucherTreatment?.duration_minutes);
        const bDur = Number(billTreatment?.duration_minutes);
        const durationsMatch = voucherTreatment && billTreatment && vDur === bDur;
        if (!durationsMatch) {
          const durationsKnown = Number.isFinite(vDur) && Number.isFinite(bDur);
          if (!durationsKnown || !accept_difference) {
            await client.query('ROLLBACK');
            const direction = durationsKnown ? (bDur > vDur ? 'longer' : 'shorter') : null;
            const differenceDue = direction === 'longer' && billBalance != null
              ? +Math.max(0, billBalance - sessionsValue).toFixed(2)
              : 0;
            return res.status(400).json({
              error: `This voucher is for ${voucherTreatment?.name || 'a specific treatment'} (${voucherTreatment?.duration_minutes || '?'}min). The chosen treatment is ${billTreatment?.duration_minutes || '?'}min — durations don't match.`,
              // Structured fields drive the value-aware prompt on an
              // updated till; absent/ignored on stale tills.
              code: durationsKnown ? 'duration_mismatch' : undefined,
              direction: direction || undefined,
              session_value: sessionsValue,
              voucher_duration: durationsKnown ? vDur : undefined,
              bill_duration: durationsKnown ? bDur : undefined,
              difference_due: differenceDue,
            });
          }
          // Operator confirmed the mismatch. Longer treatment → the session
          // covers only its £ value (unless that value ≥ the balance).
          if (bDur > vDur) {
            coversBill = billBalance != null && sessionsValue + 0.005 >= billBalance;
          }
          // Shorter treatment → coversBill stays TRUE (full session used).
        }
      }
      // SPA-VOUCHER-ANYTREAT-001 — operator's explicit "collect the balance"
      // choice overrides any cover decision (found live: Sofie @ Highbury,
      // any-treatment voucher silently closed a £26 upgrade bill at £0).
      if (collect_balance) coversBill = false;

      const newSessionsLeft = sessionsLeft - 1;
      const newRemainingValue = +(sessionsValue * newSessionsLeft).toFixed(2);
      const newStatus = newSessionsLeft <= 0 ? 'used' : 'active';

      await client.query(
        `UPDATE vouchers
         SET sessions_remaining = $2, remaining_value = $3, status = $4
         WHERE id = $1`,
        [id, newSessionsLeft, newRemainingValue, newStatus],
      );
      const { rows: rRows } = await client.query(
        `INSERT INTO voucher_redemptions
           (voucher_id, bill_id, amount_used, sessions_used, redeemed_by, notes, covers_bill)
         VALUES ($1,$2,$3,1,$4,$5,$6) RETURNING *`,
        [id, bill_id || null, sessionsValue, req.staff?.id || null, notes || null, coversBill],
      );
      await client.query('COMMIT');
      // SPA-LOYALTY-001 L2 — refresh the voucher's Wallet pass (new count).
      walletPush.bumpVoucherPass(v.code).catch(() => {});
      return res.json({
        redemption: rRows[0],
        sessions_used: 1,
        sessions_remaining: newSessionsLeft,
        amount_used: sessionsValue,
        remaining_value: newRemainingValue,
        covers_bill: coversBill,
        difference_due: coversBill || billBalance == null
          ? 0
          : +Math.max(0, billBalance - sessionsValue).toFixed(2),
      });
    }

    // ── Monetary voucher path (existing) ─────────────────────────────
    const amtNum = Number(amount);
    // SPA-VOUCHER-ZERO-VALUE-001 — a voucher with no £ on it (a Comp "free /
    // discount" voucher the shop made at £0, e.g. for a 50%-off promotion) has
    // nothing to deduct, so "redeem" means MARK IT USED against this bill. The
    // till sends amount 0 for that. Highbury 26 Dec 2026: "Redeem 0 ไม่ได้".
    // Amount 0 on a voucher that still holds money stays refused.
    const markUsedOnly = amount !== undefined && amount !== null && amount !== ''
      && amtNum === 0 && Number(v.remaining_value) <= 0;
    if (!markUsedOnly && (!amtNum || amtNum <= 0)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'amount required' });
    }
    const deduct = Math.min(amtNum, Number(v.remaining_value));
    const newRemaining = +(Number(v.remaining_value) - deduct).toFixed(2);
    const newStatus = newRemaining <= 0 ? 'used' : 'active';

    // SPA-VOUCHER-UPGRADE-001 — a monetary redemption covers its bill only
    // when the deducted £ meets the balance due. A partial redemption gets
    // covers_bill = FALSE: the till applies it as a discount and collects
    // the rest, and /pay refuses to close the whole bill as 'voucher'.
    // No bill attached (bill_id null / unknown) → NULL, treated as covering.
    const monetaryCovers = billBalance == null ? null : deduct + 0.005 >= billBalance;

    await client.query(
      'UPDATE vouchers SET remaining_value = $2, status = $3 WHERE id = $1',
      [id, newRemaining, newStatus],
    );
    const { rows: rRows } = await client.query(
      `INSERT INTO voucher_redemptions
         (voucher_id, bill_id, amount_used, redeemed_by, notes, covers_bill)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [id, bill_id || null, deduct, req.staff?.id || null, notes || null, monetaryCovers],
    );
    await client.query('COMMIT');

    // SPA-LOYALTY-001 L2 — refresh the voucher's Wallet pass (new balance).
    walletPush.bumpVoucherPass(v.code).catch(() => {});
    res.json({ redemption: rRows[0], amount_used: deduct, remaining_value: newRemaining });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[vouchers] redeem', err);
    res.status(500).json({ error: 'server error' });
  } finally {
    client.release();
  }
});

// DELETE /api/vouchers/:id  — admin only.
//   default            → CANCEL (voids the voucher but keeps it for reports/audit)
//   ?permanent=1       → DELETE the row + its redemption history entirely.
//     Meant for test/demo vouchers (incl. ones redeemed during a demo) so they
//     don't pollute the list or reports. Real customer vouchers should be
//     cancelled, not deleted — cancellation preserves the money trail.
router.delete('/:id', requireRole('admin'), async (req, res) => {
  const id = Number(req.params.id);
  const permanent = req.query.permanent === '1' || req.query.permanent === 'true';
  try {
    // SPA-VOUCHER-SYNC-001 — on a local desktop till, vouchers are cloud-
    // authoritative (same rule as redemption). A local-only cancel/delete gets
    // re-activated by the next pull (which carries the still-active cloud copy),
    // so it "comes back". Fix: block when offline, and when online push the op to
    // the CLOUD first (by cloud_id), then mirror it locally below. No-op in cloud
    // mode (offlineQueue.isLocal is false there).
    if (offlineQueue.isLocal) {
      if (isOffline()) {
        return res.status(503).json({
          error: 'offline', offline: true,
          message: 'Cancelling or deleting a voucher needs an internet connection so the change reaches the cloud (and other tills). Please try again when back online.',
        });
      }
      const cid = await pool.query('SELECT cloud_id FROM vouchers WHERE id = $1', [id]);
      if (!cid.rows[0]) return res.status(404).json({ error: 'not found' });
      const cloudId = cid.rows[0].cloud_id;
      // Vouchers created on the cloud carry a cloud_id; push the op up so the
      // cloud stops sending this voucher back as active. (A rare till-only
      // voucher with no cloud_id simply applies locally — nothing to push.)
      if (cloudId != null) {
        try {
          await pushVoucherOp(cloudId, permanent ? 'delete' : 'cancel');
        } catch (e) {
          return res.status(502).json({
            error: 'cloud_unreachable',
            message: 'Could not reach the cloud to save this change. Please check your connection and try again in a moment.',
          });
        }
      }
      // fall through → apply the same op to the local SQLite copy
    }

    if (!permanent) {
      const { rows } = await pool.query(
        "UPDATE vouchers SET status = 'cancelled' WHERE id = $1 RETURNING *",
        [id],
      );
      if (!rows[0]) return res.status(404).json({ error: 'not found' });
      return res.json({ ok: true });
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const r = await client.query('DELETE FROM voucher_redemptions WHERE voucher_id = $1', [id]);
      const v = await client.query('DELETE FROM vouchers WHERE id = $1 RETURNING code', [id]);
      if (!v.rows[0]) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'not found' }); }
      await client.query('COMMIT');
      console.warn(`[vouchers] PERMANENT delete ${v.rows[0].code} (+${r.rowCount || 0} redemption rows) by staff id=${req.staff?.id}`);
      res.json({ ok: true, deleted: v.rows[0].code, redemptions_removed: r.rowCount || 0 });
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch (_) { /* noop */ }
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    console.error('[vouchers] delete', err);
    res.status(500).json({ error: 'server error' });
  }
});

module.exports = router;
