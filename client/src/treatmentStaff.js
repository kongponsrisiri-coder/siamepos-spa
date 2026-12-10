// SPA-TREATMENT-STAFF-001 — "Who can do this treatment" (Highbury, 10 Dec
// 2026: Pregnancy Massage was booked online with a therapist who doesn't do
// it). treatments.therapist_ids is a comma list of therapist ids ("2" or
// "2,6"); empty / null = every therapist. Same parsing as the server's
// parseTherapistIds in src/services/availability.js.

export function parseTherapistIds(v) {
  if (v == null) return null;
  const ids = String(v).split(',')
    .map((x) => Number(String(x).trim()))
    .filter((n) => Number.isInteger(n) && n > 0);
  return ids.length ? [...new Set(ids)] : null;
}

// null when everyone may do it, otherwise the allow-list.
export function allowedFor(treatment) {
  return treatment ? parseTherapistIds(treatment.therapist_ids ?? treatment.treatment_therapist_ids) : null;
}

export function canDo(allowed, therapistId) {
  return !allowed || allowed.includes(Number(therapistId));
}

// "Nuan" / "Nuan and Aoy" / "Nuan, Aoy and Kimmy" — names of the allow-list,
// using whatever therapist list the screen already has.
export function allowedNames(allowed, therapists) {
  if (!allowed) return '';
  const names = allowed
    .map((id) => (therapists || []).find((t) => Number(t.id) === id)?.name)
    .filter(Boolean);
  if (!names.length) return 'nobody active';
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

// The treatment's name minus a trailing duration that matches its length —
// "Pregnancy Massage 60 mins" → "Pregnancy Massage". Same rule as
// baseTreatmentName in client/public/widget.js (SPA-WIDGET-GROUP-002), used
// here so "Who can do it" can be set once for every length of a treatment.
export function baseTreatmentName(t) {
  const name = String(t?.name || '').trim();
  const m = /^(.*?)[\s\-–—(,:]*(\d+(?:\.\d+)?)\s*(minutes|minute|mins|min|m|hours|hour|hrs|hr|h)\.?\)?$/i.exec(name);
  if (!m || !m[1].trim()) return name;
  const mins = /^h/i.test(m[3]) ? Number(m[2]) * 60 : Number(m[2]);
  return Math.round(mins) === Number(t.duration_minutes) ? m[1].trim() : name;
}

// Other active lengths of the same treatment (same category, same base name).
export function otherLengths(t, treatments) {
  if (!t) return [];
  const key = baseTreatmentName(t).toLowerCase().replace(/\s+/g, ' ');
  return (treatments || []).filter((x) =>
    x.id !== t.id && x.active !== false && x.active !== 0
    && (x.category_id || null) === (t.category_id || null)
    && baseTreatmentName(x).toLowerCase().replace(/\s+/g, ' ') === key);
}
