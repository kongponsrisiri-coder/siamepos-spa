const express = require('express');
const { requireRole } = require('../middleware/auth'); // SPA-RBAC-AUDIT-001
const { pool } = require('../db/dbAdapter');

const router = express.Router();

// SPA-TREATMENT-STAFF-001 — "Who can do this treatment". Body sends
// therapist_ids as an array of ids (or a "2,6" string); [] / null / '' =
// every therapist. Stored as a sorted comma list, '' for everyone — NOT NULL:
// the offline till's sync (syncService.upsertRows) skips null columns, so a
// list cleared to NULL would never reach a till, which would keep filtering
// to the old therapists (Krit's review, 10 Dec). parseTherapistIds reads ''
// (and NULL on rows never set) as everyone.
function normaliseTherapistIds(v) {
  if (v == null || v === '') return '';
  const list = Array.isArray(v) ? v : String(v).split(',');
  const ids = [...new Set(list.map((x) => Number(String(x).trim())).filter((n) => Number.isInteger(n) && n > 0))];
  return ids.length ? ids.sort((a, b) => a - b).join(',') : '';
}

// GET /api/treatments
//   ?include_inactive=1 — admin view, returns hidden treatments too
//   ?with_booking_count=1 — adds booking_count + last_booked_at columns
//     so the admin can see whether a treatment is safe to hard-delete
router.get('/', async (req, res) => {
  const includeInactive   = req.query.include_inactive === '1' || req.query.include_inactive === 'true';
  const withBookingCount  = req.query.with_booking_count === '1' || req.query.with_booking_count === 'true';
  const activeClause = includeInactive ? '' : 'WHERE t.active = TRUE';
  // Correlated scalar subqueries instead of LEFT JOIN LATERAL so this runs on
  // both Postgres (cloud) and SQLite (offline till).
  const bookingJoin = '';
  const bookingCols = withBookingCount
    ? `, (SELECT COUNT(*) FROM appointments a WHERE a.treatment_id = t.id) AS booking_count,
         (SELECT MAX(a.starts_at) FROM appointments a WHERE a.treatment_id = t.id) AS last_booked_at`
    : '';
  try {
    const treatments = await pool.query(`
      SELECT t.*, c.name AS category_name, c.sort_order AS category_sort${bookingCols}
      FROM treatments t
      LEFT JOIN treatment_categories c ON c.id = t.category_id
      ${bookingJoin}
      ${activeClause}
      ORDER BY c.sort_order NULLS LAST, c.name NULLS LAST, t.name
    `);
    res.json({ treatments: treatments.rows });
  } catch (err) {
    console.error('[treatments] list', err);
    res.status(500).json({ error: 'server error' });
  }
});

// GET /api/treatments/categories
router.get('/categories', async (_req, res) => {
  try {
    const { rows } = await pool.query(
      'SELECT * FROM treatment_categories ORDER BY sort_order, name',
    );
    res.json({ categories: rows });
  } catch (err) {
    console.error('[treatments] categories', err);
    res.status(500).json({ error: 'server error' });
  }
});

// POST /api/treatments
router.post('/', requireRole('admin', 'manager'), async (req, res) => {
  const { category_id, name, duration_minutes, price, description, online_bookable, therapist_ids } = req.body || {};
  if (!name || !duration_minutes || price == null) {
    return res.status(400).json({ error: 'name, duration_minutes, price required' });
  }
  try {
    const { rows } = await pool.query(
      `INSERT INTO treatments (category_id, name, duration_minutes, price, description, online_bookable, therapist_ids)
       VALUES ($1, $2, $3, $4, $5, COALESCE($6, TRUE), $7) RETURNING *`,
      [category_id || null, name, duration_minutes, price, description || null, online_bookable, normaliseTherapistIds(therapist_ids)],
    );
    res.status(201).json({ treatment: rows[0] });
  } catch (err) {
    console.error('[treatments] create', err);
    res.status(500).json({ error: 'server error' });
  }
});

// PUT /api/treatments/:id
router.put('/:id', requireRole('admin', 'manager'), async (req, res) => {
  const id = Number(req.params.id);
  const { category_id, name, duration_minutes, price, description, active, online_bookable } = req.body || {};
  try {
    // SPA-TREATMENT-STAFF-001 — only touch the list when the body carries it
    // (Hide/Restore send { active } alone and must not wipe it). Sending
    // [] / null clears it back to "every therapist".
    if (req.body && Object.prototype.hasOwnProperty.call(req.body, 'therapist_ids')) {
      await pool.query('UPDATE treatments SET therapist_ids = $2 WHERE id = $1',
        [id, normaliseTherapistIds(req.body.therapist_ids)]);
    }
    const { rows } = await pool.query(
      `UPDATE treatments SET
         category_id      = COALESCE($2, category_id),
         name             = COALESCE($3, name),
         duration_minutes = COALESCE($4, duration_minutes),
         price            = COALESCE($5, price),
         description      = COALESCE($6, description),
         active           = COALESCE($7, active),
         online_bookable  = COALESCE($8, online_bookable)
       WHERE id = $1 RETURNING *`,
      [id, category_id, name, duration_minutes, price, description, active, online_bookable],
    );
    if (!rows[0]) return res.status(404).json({ error: 'not found' });
    res.json({ treatment: rows[0] });
  } catch (err) {
    console.error('[treatments] update', err);
    res.status(500).json({ error: 'server error' });
  }
});

// DELETE /api/treatments/:id
//   default          — soft delete (active=false). Preserves history.
//   ?hard=1          — permanent removal. Fails 409 if appointments
//                      reference the row (operator must use soft delete).
router.delete('/:id', requireRole('admin', 'manager'), async (req, res) => {
  const id = Number(req.params.id);
  const hard = req.query.hard === '1' || req.query.hard === 'true';
  try {
    if (hard) {
      const ref = await pool.query(
        'SELECT COUNT(*)::int AS n FROM appointments WHERE treatment_id = $1',
        [id],
      );
      const count = ref.rows[0]?.n || 0;
      if (count > 0) {
        return res.status(409).json({
          error: `Cannot delete — ${count} appointment${count === 1 ? '' : 's'} reference this treatment. Hide it instead so past bookings keep their record.`,
          booking_count: count,
        });
      }
      const { rowCount } = await pool.query('DELETE FROM treatments WHERE id = $1', [id]);
      if (!rowCount) return res.status(404).json({ error: 'not found' });
      return res.json({ ok: true, deleted: true });
    }
    const { rowCount } = await pool.query(
      'UPDATE treatments SET active = FALSE WHERE id = $1',
      [id],
    );
    if (!rowCount) return res.status(404).json({ error: 'not found' });
    res.json({ ok: true, hidden: true });
  } catch (err) {
    console.error('[treatments] delete', err);
    res.status(500).json({ error: 'server error' });
  }
});

// POST /api/treatments/categories
router.post('/categories', requireRole('admin', 'manager'), async (req, res) => {
  const { name, sort_order } = req.body || {};
  if (!name) return res.status(400).json({ error: 'name required' });
  try {
    const { rows } = await pool.query(
      `INSERT INTO treatment_categories (name, sort_order) VALUES ($1, $2) RETURNING *`,
      [name, sort_order || 0],
    );
    res.status(201).json({ category: rows[0] });
  } catch (err) {
    console.error('[treatments] create category', err);
    res.status(500).json({ error: 'server error' });
  }
});

// PUT /api/treatments/categories/:id — rename / reorder a category
router.put('/categories/:id', requireRole('admin', 'manager'), async (req, res) => {
  const id = Number(req.params.id);
  const { name, sort_order } = req.body || {};
  try {
    const { rows } = await pool.query(
      `UPDATE treatment_categories
         SET name       = COALESCE($2, name),
             sort_order = COALESCE($3, sort_order)
         WHERE id = $1 RETURNING *`,
      [id, name ?? null, sort_order ?? null],
    );
    if (!rows[0]) return res.status(404).json({ error: 'not found' });
    res.json({ category: rows[0] });
  } catch (err) {
    console.error('[treatments] update category', err);
    res.status(500).json({ error: 'server error' });
  }
});

// DELETE /api/treatments/categories/:id — removes the category and
// moves any treatments using it to category_id=NULL (uncategorised).
router.delete('/categories/:id', requireRole('admin', 'manager'), async (req, res) => {
  const id = Number(req.params.id);
  // Single pooled client so this is a real atomic transaction — running
  // BEGIN/COMMIT through pool.query() spreads the statements across
  // connections and can leak an open transaction onto the pool.
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('UPDATE treatments SET category_id = NULL WHERE category_id = $1', [id]);
    const { rowCount } = await client.query('DELETE FROM treatment_categories WHERE id = $1', [id]);
    await client.query('COMMIT');
    if (!rowCount) return res.status(404).json({ error: 'not found' });
    res.json({ ok: true });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('[treatments] delete category', err);
    res.status(500).json({ error: 'server error' });
  } finally {
    client.release();
  }
});

module.exports = router;
