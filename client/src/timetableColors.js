// SPA-COLOR-CODES — the Appointments timetable colours, in ONE place.
//
// The timetable block, its legend, the "paid by" badge and Admin → Colour Codes
// all read from here. Before SPA-COLOR-EXTERNAL-001 the timetable and the Colour
// Codes screen each kept their own list. A bill closed as "Already paid"
// (payment_method 'external') had no colour of its own, so it fell back to Split
// and the shop couldn't change it (Highbury, 12 Dec 2026). Treatwell-paid had no
// row either, and the legend ignored the shop's own colours.
//
// Colour a block by its booking SOURCE while it's still scheduled; once it
// COMPLETES, by how the bill was paid. One distinct hue per entry, and Treatwell
// = a single CYAN identity wherever it appears (block + paid-by). Hue map:
//   phone=blue · walk-in/staff=slate · online=green · treatwell=cyan ·
//   treatwell deposit=amber · fresha=teal · cash=orange · card=pink ·
//   bank=olive · voucher=violet · external (already paid)=mustard · split=magenta.
//
// A spa can override any category in Admin → Colour Codes. Overrides are stored
// in settings.timetable_colors as { category: '#hex' } and passed to
// setTimetableColors(); a customised category's style is derived from the one
// chosen colour (light tint background, coloured border and text).

export const SOURCE_STYLE = {
  phone:            { bg: '#dbeafe', border: '#2563eb', text: '#1e3a8a' },  // blue — phone
  walkin:           { bg: '#f1f5f9', border: '#64748b', text: '#334155' },  // slate — in-store
  staff:            { bg: '#f1f5f9', border: '#64748b', text: '#334155' },  // slate — staff-created
  online:           { bg: '#dcfce7', border: '#16a34a', text: '#14532d' },  // green — website widget
  treatwell_full:   { bg: '#cffafe', border: '#0891b2', text: '#155e75' },  // cyan — Treatwell prepaid (signature)
  treatwell_partial:{ bg: '#fef3c7', border: '#f59e0b', text: '#92400e' },  // amber — Treatwell deposit (balance owed)
  fresha:           { bg: '#ccfbf1', border: '#0d9488', text: '#115e59' },  // teal — Fresha (marketplace sibling of cyan)
  block:            { bg: '#d1d5db', border: '#4b5563', text: '#1f2937' },  // dark grey — time block ("dead" slot)
  cancelled:        { bg: '#f3f4f6', border: '#9ca3af', text: '#9ca3af' },  // grey
  no_show:          { bg: '#fee2e2', border: '#ef4444', text: '#991b1b' },  // red
};

// One entry per payment method the till can close a bill with (bills.js /pay).
export const PAYMENT_STYLE = {
  cash:          { bg: '#ffedd5', border: '#c2410c', text: '#7c2d12' },  // brick orange — distinct from amber deposit
  card:          { bg: '#fce7f3', border: '#db2777', text: '#9d174d' },  // pink
  bank_transfer: { bg: '#ecfccb', border: '#4d7c0f', text: '#365314' },  // olive — SPA-BANK-TRANSFER-001
  voucher:       { bg: '#ede9fe', border: '#7c3aed', text: '#5b21b6' },  // violet
  treatwell:     { bg: '#cffafe', border: '#0891b2', text: '#155e75' },  // cyan — matches the Treatwell block
  fresha:        { bg: '#ccfbf1', border: '#0d9488', text: '#115e59' },  // teal — matches the Fresha block
  external:      { bg: '#fef9c3', border: '#a16207', text: '#713f12' },  // mustard — "Already paid" (paid outside the till)
  split:         { bg: '#fae8ff', border: '#c026d3', text: '#86198f' },  // magenta
};

const DEFAULT_STYLE = { ...SOURCE_STYLE, ...PAYMENT_STYLE };

// The rows of Admin → Colour Codes: every colour the timetable can show.
// (Fresha's booking and paid colour share the key 'fresha', so one row sets both.)
export const COLOUR_CATEGORIES = [
  { key: 'phone',             label: '📞 Phone booking' },
  { key: 'walkin',            label: '🚶 Walk-in / staff' },
  { key: 'online',            label: '🌐 Online (website)' },
  { key: 'treatwell_full',    label: '🅣 Treatwell — prepaid' },
  { key: 'treatwell_partial', label: '🅣 Treatwell — deposit' },
  { key: 'fresha',            label: '💜 Fresha' },
  { key: 'block',             label: '⛔ Time block' },
  { key: 'no_show',           label: '❌ No-show' },
  { key: 'cancelled',         label: '🚫 Cancelled' },
  { key: 'cash',              label: '💵 Paid — cash' },
  { key: 'card',              label: '💳 Paid — card' },
  { key: 'bank_transfer',     label: '🏦 Paid — bank transfer' },
  { key: 'voucher',           label: '🎁 Paid — voucher' },
  { key: 'treatwell',         label: '🅣 Paid — Treatwell' },
  { key: 'external',          label: '🧾 Paid — external (already paid)' },
  { key: 'split',             label: '⇄ Paid — split' },
].map((c) => ({ ...c, def: DEFAULT_STYLE[c.key].border }));

let CUSTOM_COLORS = {};                 // { category: '#hex' } — the spa's overrides
export function setTimetableColors(map) { CUSTOM_COLORS = map || {}; }

export function hexToRgba(hex, a) {
  const h = String(hex || '').replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(full, 16);
  if (!Number.isFinite(n)) return `rgba(100,116,139,${a})`;
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
function styleFromColor(hex) { return { bg: hexToRgba(hex, 0.15), border: hex, text: hex }; }

// The style for one category — the spa's own colour if it set one.
export function styleFor(cat) {
  if (CUSTOM_COLORS[cat]) return styleFromColor(CUSTOM_COLORS[cat]);
  return DEFAULT_STYLE[cat] || SOURCE_STYLE.walkin;
}

// The colour CATEGORY for an appointment.
export function apptCategory(a) {
  if (a.source === 'block')     return 'block';   // a block never changes colour — even if someone marks it cancelled/paid
  if (a.status === 'cancelled') return 'cancelled';
  if (a.status === 'no_show')   return 'no_show';
  if (a.status === 'completed' && a.payment_method) {
    return PAYMENT_STYLE[a.payment_method] ? a.payment_method : 'split';
  }
  if (a.source === 'treatwell') return a.treatwell_payment_type === 'full' ? 'treatwell_full' : 'treatwell_partial';
  if (a.source === 'fresha')  return 'fresha';
  if (a.source === 'phone')  return 'phone';
  if (a.source === 'online') return 'online';
  return 'walkin';
}
export function apptStyle(a) { return styleFor(apptCategory(a)); }

// Solid colour for the "paid by" badge — the same colour as the paid block.
export function pmColor(method) {
  return PAYMENT_STYLE[method] ? styleFor(method).border : '#6b7280';
}
