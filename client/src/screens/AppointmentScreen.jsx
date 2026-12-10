import React, { useEffect, useState, useCallback, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { api, getStaff } from '../api.js';
import { socket } from '../socket.js';
import { toast } from '../toast.js';
import { historyLocked } from '../permissions.js'; // SPA-HISTORY-LOCK-001
import NewAppointmentModal from '../components/NewAppointmentModal.jsx';
import BlockTimeModal from '../components/BlockTimeModal.jsx';
import ExtendModal from '../components/ExtendModal.jsx'; // SPA-EXTEND-001
import MarketplacePayBadge from '../components/MarketplacePayBadge.jsx'; // SPA-TREATWELL-PREPAID-001
import { allowedFor, canDo, allowedNames } from '../treatmentStaff.js'; // SPA-TREATMENT-STAFF-001

// SPA-TREATMENT-STAFF-001 — a booking whose therapist isn't on the
// treatment's "Who can do it" list (booked before the shop set it, or the
// till chose cover). Returns the warning text, or null when fine.
function staffMismatch(appt, therapists) {
  if (!appt || appt.source === 'block' || !appt.therapist_id) return null;
  const allowed = allowedFor(appt);
  if (canDo(allowed, appt.therapist_id)) return null;
  return `${appt.therapist_name || 'This therapist'} doesn’t do this treatment — only ${allowedNames(allowed, therapists)}`;
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function todayISO() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; }
function pad(n) { return String(n).padStart(2, '0'); }
// SPA-TABLET-001 — "is this a finger?" Width alone is wrong: an iPad is
// 768–1024px wide and got the mouse layout (tiny hour rows, HTML5 drag that
// never fires on touch). pointer: coarse is the real signal.
function useIsTouch() {
  const [t, setT] = useState(() => typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia('(pointer: coarse)');
    const on = () => setT(mq.matches);
    mq.addEventListener ? mq.addEventListener('change', on) : mq.addListener(on);
    return () => { mq.removeEventListener ? mq.removeEventListener('change', on) : mq.removeListener(on); };
  }, []);
  return t;
}
function fmtTime(iso) {
  return new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

function isWorkingOn(therapistId, dateStr, weeklyRota, overrides) {
  const dayOfWeek = new Date(dateStr + 'T12:00:00').getDay();
  const override = overrides.find(o => o.therapist_id === therapistId && o.date?.slice(0, 10) === dateStr);
  if (override) return Boolean(override.is_working);
  const entry = weeklyRota.find(r => r.therapist_id === therapistId && r.day_of_week === dayOfWeek);
  if (entry) return true;
  // SPA-ROTA-EMPTY-001 — "no rota = working full day" only while the WHOLE
  // shop has no rota. On a shop that runs its rota, a blank-rota therapist
  // is off (their date overrides above still put them on).
  return weeklyRota.length === 0;
}

function getWorkHours(therapistId, dateStr, weeklyRota, overrides) {
  const dayOfWeek = new Date(dateStr + 'T12:00:00').getDay();
  const override = overrides.find(o => o.therapist_id === therapistId && o.date?.slice(0, 10) === dateStr);
  if (override && override.is_working && override.start_time && override.end_time) {
    return { start: String(override.start_time).slice(0, 5), end: String(override.end_time).slice(0, 5) };
  }
  const entry = weeklyRota.find(r => r.therapist_id === therapistId && r.day_of_week === dayOfWeek);
  if (entry && entry.start_time && entry.end_time) {
    return { start: String(entry.start_time).slice(0, 5), end: String(entry.end_time).slice(0, 5) };
  }
  return null;
}

const PAYMENT_COLOR = {
  cash:      '#c2410c',   // brick orange (deepened — separates from Treatwell-deposit amber)
  card:      '#db2777',   // pink
  bank_transfer: '#4d7c0f', // olive — SPA-BANK-TRANSFER-001 (the one hue still clear of the rest)
  voucher:   '#7c3aed',   // violet  (was green — collided with Treatwell/Online)
  treatwell: '#0891b2',   // cyan    — Treatwell's single signature colour
  fresha:    '#0d9488',   // teal    — Fresha, Treatwell's marketplace sibling
  split:     '#c026d3',   // magenta
  other:     '#6b7280',
};
function pmColor(method) { return PAYMENT_COLOR[method] || PAYMENT_COLOR.other; }
function pmLabel(method) {
  if (method === 'bank_transfer') return 'Bank transfer';
  return method ? method.charAt(0).toUpperCase() + method.slice(1) : '';
}

// ── Timeline constants ────────────────────────────────────────────────────────
const COL_W      = 154;   // desktop column width
const COL_W_MOB  = 110;   // mobile column width — fits ~3 on a 375px phone
const LBL_W      = 52;    // desktop time-label width
const LBL_W_MOB  = 42;    // mobile time-label width
const DAY_START  = 9;
// Extended to 22 so the 20:00 row has visual breathing room — operators
// couldn't see the bottom of the 20:00 slot when the grid ended at 21.
const DAY_END    = 22;
const NUM_HOURS  = DAY_END - DAY_START;
const HEADER_H   = 52;

// SPA-SOURCE-COLOR — colour the appointment block by where the booking
// came from, NOT by status. Spa wanted "phone / online / Treatwell" at a
// glance. Treatwell split into full-prepay vs partial since that drives
// whether the till collects anything.
//
//   walkin/staff = in-person or staff-created (phone bookings live here
//                  currently — no separate 'phone' source in the schema)
//   online        = website widget
//   treatwell·full    = customer prepaid in full to Treatwell
//   treatwell·partial = customer paid a deposit; balance due at till
// Colour the appointment block by its **booking source** while it's
// still scheduled. Once it COMPLETES, switch to the payment-method
// colour so the receptionist can see at a glance how each customer
// settled the bill.
// One distinct hue per entry, and Treatwell = a single CYAN identity wherever
// it appears (block + paid-by), so it can't be mistaken for Online (green) or
// Voucher. Hue map (kept deliberately far apart):
//   phone=blue · walk-in/staff=slate · online=green · treatwell=cyan ·
//   treatwell deposit=amber · cash=orange · card=pink · voucher=violet ·
//   split=magenta.
const SOURCE_STYLE = {
  phone:            { bg: '#dbeafe', border: '#2563eb', text: '#1e3a8a' },  // blue — phone
  walkin:           { bg: '#f1f5f9', border: '#64748b', text: '#334155' },  // slate — in-store
  staff:            { bg: '#f1f5f9', border: '#64748b', text: '#334155' },  // slate — staff-created
  online:           { bg: '#dcfce7', border: '#16a34a', text: '#14532d' },  // green — website widget
  treatwell_full:   { bg: '#cffafe', border: '#0891b2', text: '#155e75' },  // cyan — Treatwell prepaid (signature)
  treatwell_partial:{ bg: '#fef3c7', border: '#f59e0b', text: '#92400e' },  // amber — Treatwell deposit (balance owed)
  fresha:           { bg: '#ccfbf1', border: '#0d9488', text: '#115e59' },  // teal — Fresha (marketplace sibling of cyan)
  block:            { bg: '#d1d5db', border: '#4b5563', text: '#1f2937' },  // dark grey — time block ("dead" slot)
  cancelled:        { bg: '#f3f4f6', border: '#9ca3af', text: '#9ca3af' },  // grey — used by apptStyle, not in legend
  no_show:          { bg: '#fee2e2', border: '#ef4444', text: '#991b1b' },  // red  — used by apptStyle, not in legend
};
const PAYMENT_STYLE = {
  cash:      { bg: '#ffedd5', border: '#c2410c', text: '#7c2d12' },  // brick orange — distinct from amber deposit
  card:      { bg: '#fce7f3', border: '#db2777', text: '#9d174d' },  // pink
  bank_transfer: { bg: '#ecfccb', border: '#4d7c0f', text: '#365314' },  // olive — SPA-BANK-TRANSFER-001
  voucher:   { bg: '#ede9fe', border: '#7c3aed', text: '#5b21b6' },  // violet — moved off green
  treatwell: { bg: '#cffafe', border: '#0891b2', text: '#155e75' },  // cyan — matches the Treatwell block
  fresha:    { bg: '#ccfbf1', border: '#0d9488', text: '#115e59' },  // teal — matches the Fresha block
  split:     { bg: '#fae8ff', border: '#c026d3', text: '#86198f' },  // magenta
};
// SPA-COLOR-CODES — the timetable's default colours above are the fallback; a
// spa can override any category's colour in Admin → Colour Codes. Overrides are
// stored in settings.timetable_colors as { category: '#hex' } and loaded into
// CUSTOM_COLORS below. When a category is customised we derive the block style
// (light tint bg + coloured border/text) from the single chosen colour.
const DEFAULT_STYLE = { ...SOURCE_STYLE, ...PAYMENT_STYLE };
let CUSTOM_COLORS = {};                 // { category: '#hex' } — set by loadTimetableColors
export function setTimetableColors(map) { CUSTOM_COLORS = map || {}; }

function hexToRgba(hex, a) {
  const h = String(hex || '').replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(full, 16);
  if (!Number.isFinite(n)) return `rgba(100,116,139,${a})`;
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
function styleFromColor(hex) { return { bg: hexToRgba(hex, 0.15), border: hex, text: hex }; }

// The colour CATEGORY for an appointment (shared with the legend + config table).
function apptCategory(a) {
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
function apptStyle(a) {
  const cat = apptCategory(a);
  if (CUSTOM_COLORS[cat]) return styleFromColor(CUSTOM_COLORS[cat]);
  return DEFAULT_STYLE[cat] || SOURCE_STYLE.walkin;
}
const COL_COLORS = ['var(--navy)','#1A2F6B','#071028','#0f2456','#162e5c','#0e2260'];

function toLocalMins(iso) { const d = new Date(iso); return d.getHours() * 60 + d.getMinutes(); }

// ── Mobile action sheet ───────────────────────────────────────────────────────
// Slides up from bottom when owner taps an appointment on their phone.
// Shows full details + tap-to-call + action buttons.
function MobileActionSheet({ appt, therapists, onClose, onEdit, onStatus, onCheckout, onSwapRequest, onRemoveBlock, onExtend, onMoveRequest }) {
  const s = apptStyle(appt);
  const mismatch = staffMismatch(appt, therapists); // SPA-TREATMENT-STAFF-001
  // SPA-BLOCK-EASY-001 — a time block is not a booking: no client, no
  // treatment, no checkout. The sheet collapses to "what is this" + Remove.
  const isBlock = appt.source === 'block';
  return (
    <>
      {/* Backdrop */}
      <div
        onClick={onClose}
        style={{
          position: 'fixed', inset: 0, zIndex: 150,
          background: 'rgba(13,27,62,0.5)',
          backdropFilter: 'blur(3px)',
          WebkitBackdropFilter: 'blur(3px)',
        }}
      />
      {/* Sheet */}
      <div style={{
        position: 'fixed', bottom: 0, left: 0, right: 0, zIndex: 151,
        background: 'white',
        borderRadius: '18px 18px 0 0',
        padding: '12px 20px',
        paddingBottom: 'calc(80px + env(safe-area-inset-bottom, 0px))',
        boxShadow: '0 -8px 40px rgba(13,27,62,0.22)',
        animation: 'slideUp 0.22s ease',
      }}>
        {/* Drag handle */}
        <div style={{ width: 36, height: 4, background: '#d1d5db', borderRadius: 2, margin: '0 auto 16px' }} />

        {/* Status + time */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
          {isBlock
            ? <span style={{ background: '#e5e7eb', color: '#1f2937', borderRadius: 12, padding: '2px 10px', fontSize: 12, fontWeight: 700 }}>blocked</span>
            : <span className={`status-pill status-${appt.status}`}>{appt.status.replace('_', ' ')}</span>}
          <span style={{ fontSize: 14, color: 'var(--muted)', fontWeight: 600 }}>
            {fmtTime(appt.starts_at)} – {fmtTime(appt.ends_at)}
          </span>
        </div>

        {/* Client name */}
        <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--navy)', marginBottom: 4, lineHeight: 1.2 }}>
          {isBlock ? '🚫 Blocked time' : (appt.client_name || 'Walk-in')}
        </div>

        {/* Treatment */}
        <div style={{ fontSize: 15, color: '#374151', marginBottom: 6, fontWeight: 500 }}>
          {isBlock ? (appt.notes || 'No reason given') : (appt.treatment_name || '—')}
        </div>

        {/* Therapist + room */}
        {(appt.therapist_name || appt.room_name) && (
          <div style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 12, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {appt.therapist_name && <span>👤 {appt.therapist_name}</span>}
            {Boolean(appt.therapist_requested) && (
              <span style={{ background: 'var(--gold, #C9A84C)', color: '#3a2c05', borderRadius: 4, padding: '0 8px', fontWeight: 800 }}>
                ❤️ Requested by client
              </span>
            )}
            {/* SPA-INDICATORS-001 — pregnancy: green when the assigned
                therapist lists a pregnancy specialism, red otherwise. */}
            {Boolean(appt.client_pregnant) && (() => {
              const trained = /preg/i.test(appt.therapist_specialisms || '');
              return (
                <span style={{ background: trained ? '#dcfce7' : '#fee2e2', color: trained ? '#14532d' : '#991b1b', borderRadius: 4, padding: '0 8px', fontWeight: 800 }}>
                  🤰 Pregnancy{trained ? ' — trained therapist ✓' : ' — check therapist training'}
                </span>
              );
            })()}
            {appt.room_name      && <span>🚪 {appt.room_name}</span>}
          </div>
        )}
        {mismatch && (
          <div data-testid="treatment-staff-mismatch" style={{ fontSize: 13, background: '#fee2e2', border: '1px solid #fca5a5', color: '#991b1b', borderRadius: 8, padding: '7px 10px', fontWeight: 700, marginBottom: 12 }}>
            ⚠ {mismatch}. Move or swap it.
          </div>
        )}

        {/* Tap-to-call — the #1 thing an owner needs on their phone */}
        {appt.client_phone && (
          <a
            href={`tel:${appt.client_phone}`}
            style={{
              display: 'flex', alignItems: 'center', gap: 10,
              background: '#f0fdf4', color: '#16a34a',
              border: '1px solid #bbf7d0', borderRadius: 12,
              padding: '12px 16px', textDecoration: 'none',
              fontWeight: 700, fontSize: 16, marginBottom: 16,
              WebkitTapHighlightColor: 'transparent',
            }}>
            <span style={{ fontSize: 20 }}>📞</span>
            {appt.client_phone}
          </a>
        )}

        {/* SPA-TREATWELL-PREPAID-001 — prepaid / deposit / unpaid in words */}
        <MarketplacePayBadge appt={appt} style={{ marginBottom: 12 }} />

        {/* Payment badge if paid */}
        {appt.payment_method && (
          <div style={{ marginBottom: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>Paid by</span>
            <span style={{
              background: pmColor(appt.payment_method), color: 'white',
              fontSize: 12, fontWeight: 700, padding: '2px 8px', borderRadius: 4,
            }}>{pmLabel(appt.payment_method)}</span>
            {appt.external_voucher_code && (
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>· ref <strong style={{ color: 'var(--navy)' }}>{appt.external_voucher_code}</strong></span>
            )}
          </div>
        )}

        {/* Payment reference / remark even when there's no method badge */}
        {!appt.payment_method && appt.external_voucher_code && (
          <div style={{ marginBottom: 12, fontSize: 13, color: '#374151' }}>
            🧾 Ref: <strong>{appt.external_voucher_code}</strong>
          </div>
        )}

        {/* Booking note (a block's note already shows as its title line) */}
        {!isBlock && appt.notes && (
          <div style={{ marginBottom: 12, background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: '8px 12px', fontSize: 13, color: '#374151' }}>
            📝 {appt.notes}
          </div>
        )}

        {/* Action buttons */}
        {isBlock ? (
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              onClick={() => { onRemoveBlock(appt.id); onClose(); }}
              style={{ flex: 1, minHeight: 52, borderRadius: 12, background: '#fee2e2', color: '#991b1b', border: '1px solid #fca5a5', fontWeight: 700, fontSize: 15 }}>
              🗑 Remove block
            </button>
          </div>
        ) : (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            onClick={() => { onEdit(appt); onClose(); }}
            style={{ flex: 1, minWidth: 80, minHeight: 52, borderRadius: 12, border: '1px solid var(--border)', background: 'white', fontWeight: 600, fontSize: 14, color: '#374151' }}>
            ✏️ Edit
          </button>

          {/* SPA-TOUCH-001 — swap therapist between two bookings. On touch this
              picker is the ONLY swap path (HTML5 drag never fires on touch). */}
          {onSwapRequest && !['completed', 'cancelled', 'no_show'].includes(appt.status) && (
            <button
              onClick={() => { onSwapRequest(appt); onClose(); }}
              style={{ flex: 1, minWidth: 80, minHeight: 52, borderRadius: 12, border: '1px solid var(--border)', background: 'white', fontWeight: 600, fontSize: 14, color: '#374151' }}>
              ⇄ Swap
            </button>
          )}

          {/* SPA-TABLET-001 — tap-to-move */}
          {onMoveRequest && !['completed', 'cancelled', 'no_show'].includes(appt.status) && (
            <button
              onClick={() => { onMoveRequest(appt); onClose(); }}
              style={{ flex: 1, minWidth: 80, minHeight: 52, borderRadius: 12, border: '1px solid var(--border)', background: 'white', fontWeight: 600, fontSize: 14, color: '#374151' }}>
              ↔ Move
            </button>
          )}
          {/* SPA-EXTEND-001 — ต่อเวลานวด */}
          {onExtend && ['booked', 'in_progress'].includes(appt.status) && !appt.extension_of && (
            <button
              onClick={() => { onExtend(appt); onClose(); }}
              style={{ flex: 1, minWidth: 80, minHeight: 52, borderRadius: 12, border: '1px solid #f59e0b', background: '#fffbeb', fontWeight: 700, fontSize: 14, color: '#92400e' }}>
              ⏱ Extend
            </button>
          )}

          {appt.status === 'booked' && (
            <>
              <button
                onClick={() => { onStatus(appt.id, 'in_progress'); onClose(); }}
                style={{ flex: 1, minWidth: 80, minHeight: 52, borderRadius: 12, background: '#22c55e', color: 'white', border: 'none', fontWeight: 700, fontSize: 14 }}>
                ▶ Start
              </button>
              <button
                onClick={() => { onCheckout(appt); onClose(); }}
                style={{ flex: 1, minWidth: 80, minHeight: 52, borderRadius: 12, background: 'var(--navy)', color: 'white', border: 'none', fontWeight: 700, fontSize: 14 }}>
                🧾 Pay
              </button>
              <button
                onClick={() => { onStatus(appt.id, 'no_show'); onClose(); }}
                style={{ flex: 1, minWidth: 80, minHeight: 52, borderRadius: 12, background: '#f1f5f9', color: '#334155', border: '1px solid #cbd5e1', fontWeight: 600, fontSize: 14 }}>
                👻 No-show
              </button>
              <button
                onClick={() => { onStatus(appt.id, 'cancelled'); onClose(); }}
                style={{ flex: 1, minWidth: 80, minHeight: 52, borderRadius: 12, background: '#fee2e2', color: '#991b1b', border: '1px solid #fca5a5', fontWeight: 600, fontSize: 14 }}>
                ✕ Cancel
              </button>
            </>
          )}

          {appt.status === 'in_progress' && (
            <button
              onClick={() => { onCheckout(appt); onClose(); }}
              style={{ flex: 2, minHeight: 52, borderRadius: 12, background: 'var(--gold)', color: 'var(--navy)', border: 'none', fontWeight: 800, fontSize: 17 }}>
              🧾 Checkout
            </button>
          )}
        </div>
        )}
      </div>
    </>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
// VERTICAL TIMELINE
// ══════════════════════════════════════════════════════════════════════════════
function TimelineView({ appointments, therapistColumns, workingTherapists, selected, onSelect, onSlotClick, onEditClick, onColumnReorder, onSwap, onMove, onBlockRange, onResize, isMobile, isTouch, moveFor, blockMode, readOnly }) {
  // SPA-SWAP — track which appointment block is being dragged so the
  // drop target can highlight + we can fire the swap on drop.
  const [draggedApptId, setDraggedApptId] = useState(null);
  // SPA-NOTE-PEEK-001 — the full remark, shown on mouse-over (desktop only).
  const [noteHover, setNoteHover] = useState(null);
  const [dragOverApptId, setDragOverApptId] = useState(null);
  // SPA-MOVE-DND — track the column being hovered while dragging onto
  // an empty area so we can highlight the destination column.
  const [dragOverColId, setDragOverColId] = useState(null);
  // SPA-DND-PRECISION-001 — live drop preview ({ colId, mins, colName }) and
  // the move awaiting confirmation ({ apptId, colId, colName, mins }).
  const [dragPreview, setDragPreview] = useState(null);
  const [pendingMove, setPendingMove] = useState(null);
  // SPA-BLOCK-DRAG-001 — press-and-hold on an empty slot, drag down to pick
  // the block's end. { colId, colName, startMins, endMins } while dragging.
  const [blockDrag, setBlockDrag] = useState(null);
  const holdRef = useRef(null);     // { timer, colId, colName, mins, x, y, armed, el }
  // SPA-TABLET-001 — finger drag of a booking: press-and-hold lifts it, slide,
  // release on a column → same confirm box as mouse drag / tap-to-move.
  const apptHoldRef = useRef(null); // { timer, appt, x, y, armed, el }
  // SPA-BLOCK-RESIZE-001 — dragging a block's top or bottom edge changes its
  // start or end time in place. { appt, edge:'top'|'bottom', startMins, endMins }
  const [resize, setResize] = useState(null);
  // SPA-FIT-001 — on a phone the day used to open on two greyed-out "Off"
  // columns while the therapists actually working sat off-screen. Off-duty
  // columns are folded away when the screen can't hold everyone; one tap
  // brings them back.
  const [showOff, setShowOff] = useState(false);

  // SPA-ZOOM-GRID-001 — zoom the timetable itself: pinch with two fingers, or
  // the −/+ buttons. Unlike browser zoom this REFLOWS (columns and hours grow,
  // text stays crisp) and it is remembered per device.
  const [zoom, setZoom] = useState(() => {
    const n = Number(localStorage.getItem('spa_grid_zoom'));
    return n >= 0.6 && n <= 2.5 ? n : 1;
  });
  const setZoomSafe = (v) => {
    const n = Math.min(2.5, Math.max(0.6, Math.round(v * 20) / 20));
    setZoom(n);
    try { localStorage.setItem('spa_grid_zoom', String(n)); } catch { /* private mode */ }
  };
  const pinchRef = useRef(null);   // { startDist, startZoom, ids:Map }
  const resizeRef = useRef(null);
  const suppressClickRef = useRef(false);
  const nowRef       = useRef(null);
  const containerRef = useRef(null);
  const headerRef    = useRef(null);
  const [containerH, setContainerH] = useState(0);
  const [containerW, setContainerW] = useState(0);   // SPA-FIT-001 — columns size to the screen
  const [headerH,    setHeaderH]    = useState(HEADER_H);
  const [dragSrc,  setDragSrc]  = useState(null);
  const [dragOver, setDragOver] = useState(null);

  // SPA-DRAG-GRAB-001 — how far DOWN the card the pointer grabbed it, in
  // minutes. Korakot: "when you move your car you aren't worried about where
  // the steering wheel is, you worry about whether the car fits the space."
  // The drop used to be computed straight from the pointer, so grabbing a
  // 3.5-hour booking near its middle put the line two hours below the card you
  // could see, and the card and the label disagreed about where it would land.
  // Subtracting this offset means the line marks the TOP of the card — the
  // thing you are actually aiming.
  const grabOffsetMins = useRef(0);

  // Snap a pointer Y (relative to the column top) to the nearest 15 minutes.
  // `offsetMins` is the grab offset: pass it to snap the card's START, not the
  // pointer.
  function ySnap(clientY, el, offsetMins = 0) {
    const rect = el.getBoundingClientRect();
    const rawMins = ((clientY - rect.top) / HOUR_H) * 60 + DAY_START * 60 - offsetMins;
    return Math.max(DAY_START * 60, Math.min(DAY_END * 60 - 15, Math.round(rawMins / 15) * 15));
  }
  const minsLabel = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
  const draggedAppt = draggedApptId ? appointments.find(a => a.id === draggedApptId) : null;

  // SPA-BLOCK-DRAG-002 — drag-to-select a block range.
  //   mouse: press on an empty slot and drag — no hold needed. A press without
  //          movement is still a normal click (new booking).
  //   touch: in Block mode (toolbar 🚫 Block on a touch device) the finger
  //          drags immediately — the columns switch to touch-action:none so
  //          the browser can't turn the gesture into a scroll. Outside Block
  //          mode a long-press (350 ms) still starts a selection.
  function holdStart(e, col) {
    if (readOnly || col.isOff || e.target !== e.currentTarget || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const el = e.currentTarget;
    const mins = ySnap(e.clientY, el);
    clearTimeout(holdRef.current?.timer);
    const immediate = e.pointerType === 'mouse' || blockMode;
    holdRef.current = { colId: col.id, colName: col.name, mins, x: e.clientX, y: e.clientY, armed: false, el, immediate, pointerId: e.pointerId };
    if (!immediate) {
      holdRef.current.timer = setTimeout(() => {
        const h = holdRef.current; if (!h) return;
        h.armed = true;
        try { el.setPointerCapture(e.pointerId); } catch { /* unsupported */ }
        if (navigator.vibrate) { try { navigator.vibrate(15); } catch { /* ignore */ } }
        setBlockDrag({ colId: col.id, colName: col.name, startMins: mins, endMins: mins + 15 });
      }, 350);
    }
  }
  function holdMove(e) {
    const h = holdRef.current;
    if (!h) return;
    if (!h.armed) {
      const moved = Math.abs(e.clientX - h.x) > 6 || Math.abs(e.clientY - h.y) > 6;
      if (!moved) return;
      if (!h.immediate) { clearTimeout(h.timer); holdRef.current = null; return; } // touch outside Block mode → scroll
      h.armed = true;                                                              // mouse / Block mode → start selecting
      try { h.el.setPointerCapture(h.pointerId); } catch { /* unsupported */ }
      setBlockDrag({ colId: h.colId, colName: h.colName, startMins: h.mins, endMins: h.mins + 15 });
    }
    e.preventDefault();
    const m = ySnap(e.clientY, h.el);
    setBlockDrag(b => b ? { ...b, endMins: Math.max(b.startMins + 15, m + 15) } : b);
  }
  function holdEnd() {
    const h = holdRef.current;
    if (!h) return;
    clearTimeout(h.timer);
    holdRef.current = null;
    if (!h.armed) return;
    suppressClickRef.current = true;             // swallow the click that follows pointerup
    setTimeout(() => { suppressClickRef.current = false; }, 400);
    setBlockDrag(b => {
      if (b && onBlockRange) onBlockRange({ therapistId: b.colId, therapistName: b.colName, time: minsLabel(b.startMins), minutes: b.endMins - b.startMins });
      return null;
    });
  }

  function apptHoldStart(e, a) {
    if (readOnly || !isTouch || e.pointerType === 'mouse') return;
    const el = e.currentTarget;
    clearTimeout(apptHoldRef.current?.timer);
    apptHoldRef.current = { appt: a, x: e.clientX, y: e.clientY, armed: false, el };
    apptHoldRef.current.timer = setTimeout(() => {
      if (!apptHoldRef.current) return;
      apptHoldRef.current.armed = true;
      try { el.setPointerCapture(e.pointerId); } catch { /* unsupported */ }
      if (navigator.vibrate) { try { navigator.vibrate(15); } catch { /* ignore */ } }
      setDraggedApptId(a.id);
    }, 300);
  }
  function apptHoldMove(e) {
    const h = apptHoldRef.current;
    if (!h) return;
    if (!h.armed) {
      if (Math.abs(e.clientX - h.x) > 8 || Math.abs(e.clientY - h.y) > 8) { clearTimeout(h.timer); apptHoldRef.current = null; }
      return;
    }
    e.preventDefault();
    // The column under the finger (pointer capture doesn't affect elementFromPoint).
    const under = document.elementFromPoint(e.clientX, e.clientY);
    const colEl = under && under.closest ? under.closest('[data-col-id]') : null;
    if (!colEl || colEl.dataset.colOff === '1') { setDragPreview(null); return; }
    const mins = ySnap(e.clientY, colEl);
    const colId = Number(colEl.dataset.colId), colName = colEl.dataset.colName || '';
    setDragPreview(p => (p && p.colId === colId && p.mins === mins) ? p : { colId, colName, mins });
  }
  function apptHoldEnd() {
    const h = apptHoldRef.current;
    if (!h) return;
    clearTimeout(h.timer);
    apptHoldRef.current = null;
    if (!h.armed) return;
    suppressClickRef.current = true;
    setTimeout(() => { suppressClickRef.current = false; }, 400);
    setDragPreview(p => {
      if (p) setPendingMove({ apptId: h.appt.id, appt: h.appt, colId: p.colId, colName: p.colName, mins: p.mins });
      return null;
    });
    setDraggedApptId(null);
  }

  // SPA-ZOOM-FREE-001 — with touch-action 'auto' the browser may start a
  // scroll the moment the finger moves. React's touch handlers are passive,
  // so register a NON-passive touchmove on the scroll container that cancels
  // the browser's scroll only while a hold has actually armed a drag (block
  // range or booking). Everything else — pan, pinch-zoom, taps — stays native.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onTouchMove = (e) => {
      if ((holdRef.current && holdRef.current.armed) || (apptHoldRef.current && apptHoldRef.current.armed)) e.preventDefault();
    };
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    return () => el.removeEventListener('touchmove', onTouchMove);
  }, []);

  // SPA-BLOCK-RESIZE-001 — edge drag. The column under the block is the
  // measuring stick, so the maths matches the grid exactly.
  function resizeStart(e, a, edge) {
    if (readOnly) return;
    e.stopPropagation();
    e.preventDefault();
    const colEl = e.currentTarget.closest('[data-col-id]');
    if (!colEl) return;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* unsupported */ }
    const startMins = toLocalMins(a.starts_at);
    const endMins   = toLocalMins(a.ends_at);
    resizeRef.current = { appt: a, edge, colEl, startMins, endMins, el: e.currentTarget, pointerId: e.pointerId };
    setResize({ apptId: a.id, edge, startMins, endMins });
  }
  function resizeMove(e) {
    const r = resizeRef.current;
    if (!r) return;
    e.preventDefault();
    const m = ySnap(e.clientY, r.colEl);
    setResize((cur) => {
      if (!cur) return cur;
      return r.edge === 'bottom'
        ? { ...cur, endMins: Math.max(r.startMins + 15, m + 15) }
        : { ...cur, startMins: Math.min(r.endMins - 15, m) };
    });
  }
  function resizeEnd() {
    const r = resizeRef.current;
    if (!r) return;
    resizeRef.current = null;
    suppressClickRef.current = true;
    setTimeout(() => { suppressClickRef.current = false; }, 300);
    setResize((cur) => {
      if (cur && onResize) {
        const changed = cur.startMins !== r.startMins || cur.endMins !== r.endMins;
        if (changed) onResize(r.appt, cur.startMins, cur.endMins);
      }
      return null;
    });
  }

  // SPA-ZOOM-GRID-001 — two-finger pinch anywhere on the grid.
  const pointers = useRef(new Map());
  function zoomPointerDown(e) {
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinchRef.current = { startDist: Math.hypot(a.x - b.x, a.y - b.y) || 1, startZoom: zoom };
      // A pinch is not a drag: cancel anything a single finger had started.
      holdRef.current = null; apptHoldRef.current = null;
      setBlockDrag(null); setDraggedApptId(null); setDragPreview(null);
    }
  }
  function zoomPointerMove(e) {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const p = pinchRef.current;
    if (!p || pointers.current.size < 2) return;
    e.preventDefault();
    const [a, b] = [...pointers.current.values()];
    const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    setZoomSafe(p.startZoom * (dist / p.startDist));
  }
  function zoomPointerUp(e) {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinchRef.current = null;
  }

  // Responsive dimensions
  const COL_W_USE = isMobile ? COL_W_MOB : COL_W;
  const LBL_W_USE = isMobile ? LBL_W_MOB : LBL_W;

  // Measure BOTH the scroll area and the therapist header. The header wraps to
  // 3–4 lines (name + status + hours + "booked"), so its real height (~85px)
  // is well over the old fixed HEADER_H guess (52) — using the measured value
  // is what stops the 22:00 row being clipped at the bottom.
  useEffect(() => {
    const measure = () => {
      if (containerRef.current) {
        const r = containerRef.current.getBoundingClientRect();
        setContainerH(r.height);
        setContainerW(r.width);        // SPA-FIT-001
      }
      if (headerRef.current)    setHeaderH(headerRef.current.getBoundingClientRect().height);
    };
    const ro = new ResizeObserver(measure);
    if (containerRef.current) ro.observe(containerRef.current);
    if (headerRef.current)    ro.observe(headerRef.current);
    measure();
    return () => ro.disconnect();
  }, []);

  // On mobile use a comfortable fixed height per hour so the day is readable.
  // On desktop fit the whole day below the (measured) header so 09:00–22:00 is
  // visible at once. Tiny buffer for borders/rounding.
  const gridH   = containerH > 100 ? containerH - headerH - (isMobile ? 0 : 4) : NUM_HOURS * 64;
  // SPA-TABLET-001 — never squeeze an hour below a tappable height: fingers
  // need ~56px (a 30-min booking = 28px), a mouse 40px. If the day then
  // doesn't fit, the grid scrolls (the container is already overflowY:auto).
  const HOUR_H_BASE = isMobile ? 64 : Math.max(Math.floor(gridH / NUM_HOURS), isTouch ? 56 : 40);
  const HOUR_H  = Math.round(HOUR_H_BASE * zoom);   // SPA-ZOOM-GRID-001
  const totalH  = HOUR_H * NUM_HOURS;

  function minsToPx(mins) { return ((mins - DAY_START * 60) / 60) * HOUR_H; }

  const hours = Array.from({ length: NUM_HOURS + 1 }, (_, i) => DAY_START + i);

  const visibleAppts = appointments.filter(a => !['cancelled', 'no_show'].includes(a.status));

  const apptMap = {};
  visibleAppts.forEach(a => {
    const key = a.therapist_id || 0;
    if (!apptMap[key]) apptMap[key] = [];
    apptMap[key].push(a);
  });

  let columns;
  const sourceList = therapistColumns && therapistColumns.length > 0
    ? therapistColumns
    : workingTherapists && workingTherapists.length > 0
      ? workingTherapists
      : null;
  if (sourceList) {
    // Parent already applied the turn order / drag override; preserve
    // it verbatim — DO NOT alphabetically re-sort here.
    columns = sourceList.map(t => ({ id: t.id, name: t.name, isOff: !!t.isOff, workStart: t.workStart || null, workEnd: t.workEnd || null, isOverride: !!t.isOverride, appts: apptMap[t.id] || [] }));
    Object.keys(apptMap).forEach(tid => {
      const id = Number(tid);
      if (!columns.find(c => c.id === id)) {
        const name = visibleAppts.find(a => a.therapist_id === id)?.therapist_name || 'Unassigned';
        columns.push({ id, name, isOff: false, appts: apptMap[tid] });
      }
    });
  } else {
    // Fallback path — columns derived from the appointment list only
    // (no rota loaded). Alphabetical is sensible here.
    const map = {};
    visibleAppts.forEach(a => {
      const key = a.therapist_id || 0;
      if (!map[key]) map[key] = { id: key, name: a.therapist_name || 'Unassigned', appts: [] };
      map[key].appts.push(a);
    });
    columns = Object.values(map);
    columns.sort((a, b) => a.name.localeCompare(b.name));
  }

  // ── SPA-FIT-001 — make the day fit the screen ────────────────────────────
  // Two things used to push the timetable off the edge of a phone or tablet:
  // a FIXED column width (110 mobile / 154 desktop), and off-duty therapists
  // taking the first columns. Now: off-duty fold away when space is tight,
  // and the remaining columns share the width evenly, down to a floor that
  // keeps a name and a booking readable.
  // SPA-FOLD-BOOKED-001 — an "off" therapist who still has a booking that day
  // is never folded away: the phone hid Tim's 10:15 booking because his rota
  // said Off, so the phone and the till disagreed. Only empty off columns fold.
  const allColumns = columns;
  const hasLiveAppt = (c) => c.appts.some((a) => !['cancelled', 'no_show'].includes(a.status));
  const offCount   = allColumns.filter((c) => c.isOff && !hasLiveAppt(c)).length;
  const workingCount = allColumns.length - offCount;
  const MIN_COL = isMobile ? 84 : 104;     // below this a name/booking is unreadable
  const MAX_COL = isMobile ? COL_W_MOB : COL_W;
  // -6px: the card's own borders, so the grid never overhangs by a hair.
  const avail   = Math.max(0, containerW - LBL_W_USE - 6);
  // Would everyone fit at the minimum width? If not, and some are off, fold them.
  const fitsAll = avail === 0 || allColumns.length * MIN_COL <= avail;
  const foldOff = !showOff && offCount > 0 && workingCount > 0 && !fitsAll;
  columns = foldOff ? allColumns.filter((c) => !c.isOff || hasLiveAppt(c)) : allColumns;
  const colCount = Math.max(1, columns.length);
  const COL_W_FIT_BASE = avail > 0
    ? Math.max(MIN_COL, Math.min(MAX_COL, Math.floor(avail / colCount)))
    : COL_W_USE;
  // Zoomed in, columns get wider than the screen and the grid scrolls — that
  // is the point: more room to read and to drop a booking accurately.
  const COL_W_FIT = Math.round(COL_W_FIT_BASE * zoom);

  const now     = new Date();
  const nowMins = now.getHours() * 60 + now.getMinutes();
  const showNow = nowMins >= DAY_START * 60 && nowMins <= DAY_END * 60;

  // Auto-scroll to "now" ONLY on mobile, where the day is taller than the
  // screen and genuinely scrollable. On desktop the grid is sized (floor
  // division below) so the WHOLE day 09:00–22:00 fits at once — centring on
  // "now" there would scroll the morning hours off the top (the early rows +
  // their bookings get clipped under the header). Keep the desktop grid pinned
  // to the top so the full table is always visible. Depend on containerH so on
  // mobile this runs AFTER the grid has been measured/sized, not against the
  // taller fallback height.
  useEffect(() => {
    const el = containerRef.current;
    if (!isMobile) {
      // Desktop: make sure nothing has left us scrolled into the day.
      if (el) el.scrollTop = 0;
      return;
    }
    if (showNow && nowRef.current) {
      nowRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [isMobile, showNow, containerH]);

  if (!columns.length) return (
    <div className="card" style={{ textAlign: 'center', padding: 40 }}>
      <div className="muted">No therapists are scheduled to work on this day.</div>
    </div>
  );

  return (
    <div style={{
      flex: 1, minHeight: 0,
      border: '1px solid var(--border)', borderRadius: 10,
      display: 'flex', flexDirection: 'column',
      // Desktop: clip to a tidy card so only the inner grid scrolls (if at
      // all). Mobile: let the whole thing flow and scroll naturally.
      ...(isMobile ? { height: 'auto', maxHeight: 'none' } : { overflow: 'hidden' }),
    }}>
    <div
      ref={containerRef}
      onPointerDown={zoomPointerDown}
      onPointerMove={zoomPointerMove}
      onPointerUp={zoomPointerUp}
      onPointerCancel={zoomPointerUp}
      style={{
        flex: 1, minHeight: 0,
        overflowX: 'auto',
        // This scroll area holds ONLY the grid — the legend is a fixed sibling
        // below, so it never steals height from the day or scrolls away. On
        // desktop the grid is sized (floor division above) so the whole day
        // 09:00–22:00 fits here at once; mobile scrolls through the hours.
        overflowY: 'auto',
        display: 'flex', flexDirection: 'column',
        ...(isMobile ? { height: 'auto', maxHeight: 'none' } : {}),
        WebkitOverflowScrolling: 'touch',
      }}
    >
      {/* SPA-FIT-001 — off-duty staff are folded away when the screen is
          tight; this brings them back without leaving the day. */}
      <div style={{ position: 'sticky', left: 0, zIndex: 25, padding: '4px 6px', display: 'flex', gap: 8, alignItems: 'center' }}>
        {(foldOff || (showOff && offCount > 0)) && (
          <button
            onClick={() => setShowOff((v) => !v)}
            style={{ fontSize: 11, padding: '3px 10px', minHeight: 26, borderRadius: 999, border: '1px solid var(--border)', background: 'white', color: 'var(--muted)', fontWeight: 700 }}
          >{foldOff ? `+ ${offCount} off today` : `Hide ${offCount} off`}</button>
        )}
        <span style={{ flex: 1 }} />
        {/* SPA-ZOOM-GRID-001 — zoom the timetable (pinch works too). */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 2, border: '1px solid var(--border)', borderRadius: 999, background: 'white', padding: 2 }}>
          <button onClick={() => setZoomSafe(zoom - 0.2)} disabled={zoom <= 0.6} title="Smaller"
            style={{ minHeight: 26, minWidth: 30, padding: 0, border: 'none', background: 'transparent', fontSize: 16, fontWeight: 800, color: 'var(--navy)' }}>−</button>
          <button onClick={() => setZoomSafe(1)} title="Reset zoom"
            style={{ minHeight: 26, padding: '0 6px', border: 'none', background: 'transparent', fontSize: 11, fontWeight: 700, color: zoom === 1 ? 'var(--muted)' : 'var(--navy)' }}>
            {Math.round(zoom * 100)}%
          </button>
          <button onClick={() => setZoomSafe(zoom + 0.2)} disabled={zoom >= 2.5} title="Bigger"
            style={{ minHeight: 26, minWidth: 30, padding: 0, border: 'none', background: 'transparent', fontSize: 16, fontWeight: 800, color: 'var(--navy)' }}>+</button>
        </div>
      </div>
      <div className="spa-timeline-grid" onContextMenu={e => e.preventDefault()} style={{ minWidth: LBL_W_USE + columns.length * COL_W_FIT, flex: 'none', position: 'relative', overflowY: 'visible' }}>

        {/* ── Sticky header ── */}
        <div ref={headerRef} style={{
          display: 'flex', position: 'sticky', top: 0, zIndex: 20,
          background: 'var(--navy)', boxShadow: '0 2px 8px rgba(0,0,0,0.25)',
        }}>
          <div style={{ width: LBL_W_USE, flexShrink: 0 }} />
          {columns.map((col, ci) => {
            const activeAppts = col.appts.filter(a => !['cancelled','no_show'].includes(a.status));
            // SPA-BLOCK-HOURS-001 (client ask) — blocked time is not work:
            // keep it out of the "Xh booked" total AND the "N✓" count
            // (SPA-BLOCK-COUNT-001 — a block-only column showed "1✓").
            const serviceAppts = activeAppts.filter(a => a.source !== 'block');
            const workedMins  = serviceAppts.reduce((sum, a) =>
              sum + (new Date(a.ends_at) - new Date(a.starts_at)) / 60000, 0);
            const workedLabel = workedMins >= 60
              ? `${Math.floor(workedMins / 60)}h${workedMins % 60 ? ` ${workedMins % 60}m` : ''}`
              : workedMins > 0 ? `${workedMins}m` : '';
            const isDragTarget = dragOver === ci && dragSrc !== null && dragSrc !== ci;
            return (
              <div key={col.id}
                draggable={!isMobile && !isTouch}
                onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; setDragSrc(ci); }}
                onDragOver={e => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setDragOver(ci); }}
                onDragLeave={() => setDragOver(null)}
                onDrop={e => {
                  e.preventDefault();
                  if (dragSrc !== null && dragSrc !== ci) onColumnReorder?.(dragSrc, ci);
                  setDragSrc(null); setDragOver(null);
                }}
                onDragEnd={() => { setDragSrc(null); setDragOver(null); }}
                style={{
                  width: COL_W_FIT, flexShrink: 0,
                  padding: isMobile ? '7px 4px' : '8px 8px',
                  textAlign: 'center',
                  borderLeft: isDragTarget ? '2px solid var(--gold)' : '1px solid rgba(255,255,255,0.18)',
                  opacity: col.isOff ? 0.55 : dragSrc === ci ? 0.4 : 1,
                  cursor: (isMobile || isTouch) ? 'default' : 'grab',
                  background: isDragTarget ? 'rgba(201,168,76,0.2)' : 'transparent',
                  transition: 'background 0.1s, border-color 0.1s',
                  userSelect: 'none',
                }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 3 }}>
                  {!isMobile && <span style={{ fontSize: 10, color: 'rgba(255,255,255,0.35)', letterSpacing: '-1px' }}>⠿</span>}
                  {/* First name only on mobile to save space */}
                  <span style={{ fontWeight: 800, fontSize: isMobile ? 12 : 14, color: col.isOff ? 'rgba(255,255,255,0.5)' : 'white', letterSpacing: '0.01em' }}>
                    {isMobile ? col.name.split(' ')[0] : col.name}
                  </span>
                </div>
                <div style={{ fontSize: 10, marginTop: 1, color: col.isOff ? 'rgba(255,200,100,0.55)' : '#f5c07a' }}>
                  {col.isOff ? 'Off' : activeAppts.length === 0 ? 'free' : `${serviceAppts.length}✓`}
                </div>
                {/* Working window — shown when the column has explicit
                    hours (rota or override). Gold star prefix flags an
                    override so the receptionist knows it's special for
                    today, not the normal shift. */}
                {!col.isOff && col.workStart && col.workEnd && (
                  <div style={{ fontSize: 10, marginTop: 2, color: col.isOverride ? 'var(--gold)' : 'rgba(255,255,255,0.55)', fontWeight: col.isOverride ? 700 : 400 }}>
                    {col.isOverride ? '★ ' : ''}{col.workStart}–{col.workEnd}
                  </div>
                )}
                {!isMobile && !col.isOff && workedLabel && (
                  <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.5)', marginTop: 1 }}>{workedLabel} booked</div>
                )}
              </div>
            );
          })}
        </div>

        {/* ── Grid ── */}
        <div style={{ display: 'flex', position: 'relative' }}>

          {/* Time axis */}
          <div style={{
            width: LBL_W_USE, flexShrink: 0,
            position: 'sticky', left: 0, zIndex: 10, background: 'white',
          }}>
            {hours.map(h => (
              <div key={h} style={{ height: HOUR_H, borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'flex-start', paddingTop: 5, paddingRight: 6, justifyContent: 'flex-end' }}>
                <span style={{ fontSize: isMobile ? 10 : 11, fontWeight: 600, color: 'var(--muted)' }}>{pad(h)}:00</span>
              </div>
            ))}
          </div>

          {/* Therapist columns */}
          {columns.map((col, ci) => {
            let blockedBands = [];
            if (!col.isOff && col.workStart && col.workEnd) {
              const [wsh, wsm] = col.workStart.split(':').map(Number);
              const [weh, wem] = col.workEnd.split(':').map(Number);
              const workStartMins = wsh * 60 + wsm;
              const workEndMins   = weh * 60 + wem;
              if (workStartMins > DAY_START * 60) {
                blockedBands.push({ top: 0, height: minsToPx(workStartMins), borderSide: 'bottom' });
              }
              if (workEndMins < DAY_END * 60) {
                blockedBands.push({ top: minsToPx(workEndMins), height: totalH - minsToPx(workEndMins), borderSide: 'top' });
              }
            }

            return (
              <div key={col.id} data-col-id={col.id} data-col-name={col.name} data-col-off={col.isOff ? '1' : '0'}
                style={{
                  width: COL_W_FIT, flexShrink: 0, position: 'relative', height: totalH,
                  borderLeft: '1px solid var(--border)',
                  cursor: col.isOff ? 'default' : 'crosshair',
                  // SPA-ZOOM-FREE-001 — pinch-zoom must stay possible on the grid; only a live drag turns it off.
                  // 'auto' = the browser may pan in ANY direction and pinch-zoom (a zoomed-in
                  // phone must move sideways too); 'none' only while a drag is live.
                  touchAction: (blockDrag || blockMode || (isTouch && draggedApptId)) ? 'none' : 'auto',
                  background: col.isOff
                    ? 'repeating-linear-gradient(135deg, #f5f5f5 0px, #f5f5f5 8px, #ececec 8px, #ececec 16px)'
                    : (dragOverColId === col.id && draggedApptId ? '#fdf6ec' : 'white'),
                  transition: 'background 0.1s',
                }}
                onPointerDown={col.isOff ? undefined : e => holdStart(e, col)}
                onPointerMove={holdMove}
                onPointerUp={holdEnd}
                onPointerCancel={holdEnd}
                onClick={col.isOff ? undefined : e => {
                  if (e.target !== e.currentTarget) return;
                  if (suppressClickRef.current) return; // SPA-BLOCK-DRAG-001 — hold just ended
                  if (readOnly) { toast('🔒 Past day is read-only for your role', 'error'); return; }
                  // SPA-TABLET-001 — tap-to-move: a booking is armed ('↔ Move'),
                  // this tap picks its new slot → same confirm box as drag-drop.
                  if (moveFor) {
                    const mins = ySnap(e.clientY, e.currentTarget);
                    setPendingMove({ apptId: moveFor.id, appt: moveFor, colId: col.id, colName: col.name, mins });
                    return;
                  }
                  if (!onSlotClick) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const clickY = e.clientY - rect.top;
                  const rawMins = (clickY / HOUR_H) * 60 + DAY_START * 60;
                  const mins = Math.round(rawMins / 15) * 15;
                  if (col.workStart && col.workEnd) {
                    const [wsh, wsm] = col.workStart.split(':').map(Number);
                    const [weh, wem] = col.workEnd.split(':').map(Number);
                    if (mins < wsh * 60 + wsm || mins >= weh * 60 + wem) return;
                  }
                  const h = Math.floor(mins / 60);
                  const m = mins % 60;
                  onSlotClick({ therapistId: col.id, therapistName: col.name, time: `${pad(h)}:${pad(m)}` });
                }}
                // SPA-MOVE-DND — accept appointment drops on empty column
                // area. Drops on appointment blocks bubble e.stopPropagation
                // so this fires only on misses.
                onDragOver={col.isOff ? undefined : e => {
                  if (!draggedApptId) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  setDragOverColId(col.id);
                  // SPA-DND-PRECISION-001 — live preview of the snapped target.
                  const mins = ySnap(e.clientY, e.currentTarget, grabOffsetMins.current);
                  setDragPreview(p => (p && p.colId === col.id && p.mins === mins) ? p : { colId: col.id, colName: col.name, mins });
                }}
                onDragLeave={() => { setDragOverColId(prev => prev === col.id ? null : prev); setDragPreview(p => p && p.colId === col.id ? null : p); }}
                onDrop={col.isOff ? undefined : e => {
                  e.preventDefault();
                  const sourceId = Number(e.dataTransfer.getData('text/plain'));
                  setDragOverColId(null); setDraggedApptId(null); setDragOverApptId(null); setDragPreview(null);
                  if (!sourceId || !onMove) return;
                  const mins = ySnap(e.clientY, e.currentTarget, grabOffsetMins.current);
                  const src = appointments.find(a => a.id === sourceId);
                  // SPA-DND-PRECISION-001 — no accidental shifts: confirm first.
                  setPendingMove({ apptId: sourceId, appt: src, colId: col.id, colName: col.name, mins });
                }}
              >
                {/* SPA-DND-PRECISION-001 — where the booking will land.
                    SPA-DRAG-GHOST-001 (Korakot, 20 Sep: "dont put the shadow,
                    its make the staff confusing"): this used to be a dashed,
                    filled, card-SHAPED box. On screen next to the faded
                    original and the cursor's own drag image, that read as a
                    third copy of the booking and staff could not tell which
                    one was real. It is now a line, not a card — a line cannot
                    be mistaken for an appointment — with the landing time and
                    therapist on it, so the precision this was added for is
                    kept. */}
                {dragPreview && dragPreview.colId === col.id && draggedAppt && (() => {
                  const durM = Math.max(15, toLocalMins(draggedAppt.ends_at) - toLocalMins(draggedAppt.starts_at));
                  return (
                    <div style={{ position: 'absolute', left: 3, right: 3, top: minsToPx(dragPreview.mins),
                      height: Math.max(minsToPx(dragPreview.mins + durM) - minsToPx(dragPreview.mins), 4),
                      zIndex: 6, pointerEvents: 'none' }}>
                      {/* Solid line = where the booking STARTS: the top edge of
                          the card, which is what the pointer is really aiming.
                          Faint line at the far end = where it finishes, so you
                          can see whether it fits the gap without a filled box
                          that reads as another booking. */}
                      <div style={{ height: 3, borderRadius: 2, background: 'var(--gold, #C9A84C)',
                        boxShadow: '0 0 0 1px rgba(255,255,255,0.7)' }} />
                      <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 2, borderRadius: 2,
                        background: 'var(--gold, #C9A84C)', opacity: 0.45 }} />
                      <div style={{ position: 'absolute', top: -11, left: 0, background: 'var(--navy, #0D1B3E)', color: 'white', fontSize: 11, fontWeight: 700, padding: '3px 8px', borderRadius: 6, whiteSpace: 'nowrap' }}>
                        {minsLabel(dragPreview.mins)}–{minsLabel(dragPreview.mins + durM)} · {col.name}
                      </div>
                    </div>
                  );
                })()}
                {/* SPA-BLOCK-DRAG-001 — press-and-hold selection */}
                {blockDrag && blockDrag.colId === col.id && (
                  <div style={{ position: 'absolute', left: 3, right: 3, top: minsToPx(blockDrag.startMins), height: minsToPx(blockDrag.endMins) - minsToPx(blockDrag.startMins) - 2,
                    background: 'repeating-linear-gradient(135deg, rgba(75,85,99,0.35) 0px, rgba(75,85,99,0.35) 6px, rgba(75,85,99,0.15) 6px, rgba(75,85,99,0.15) 12px)',
                    border: '2px solid #4b5563', borderRadius: 7, zIndex: 7, pointerEvents: 'none' }}>
                    <div style={{ position: 'absolute', top: 4, left: 6, background: '#1f2937', color: 'white', fontSize: 11, fontWeight: 700, padding: '3px 8px', borderRadius: 6, whiteSpace: 'nowrap' }}>
                      🚫 Block {minsLabel(blockDrag.startMins)}–{minsLabel(blockDrag.endMins)} ({blockDrag.endMins - blockDrag.startMins} min)
                    </div>
                  </div>
                )}
                {/* Grid lines */}
                {hours.map(h => (
                  <div key={h} style={{ position: 'absolute', top: (h - DAY_START) * HOUR_H, left: 0, right: 0, height: HOUR_H, borderBottom: '1px solid #f3f4f6', pointerEvents: 'none' }}>
                    <div style={{ position: 'absolute', top: '50%', left: 0, right: 0, height: 1, background: '#fafafa' }} />
                  </div>
                ))}

                {/* Blocked-hours overlay */}
                {blockedBands.map((band, bi) => (
                  <div key={bi} style={{
                    position: 'absolute', top: band.top, left: 0, right: 0, height: band.height,
                    background: 'repeating-linear-gradient(135deg, rgba(0,0,0,0.035) 0px, rgba(0,0,0,0.035) 7px, transparent 7px, transparent 14px)',
                    borderTop: band.borderSide === 'top' ? '1.5px dashed #d1d5db' : 'none',
                    borderBottom: band.borderSide === 'bottom' ? '1.5px dashed #d1d5db' : 'none',
                    pointerEvents: 'none', zIndex: 2,
                  }} />
                ))}

                {/* Appointment blocks */}
                {col.appts.map(a => {
                  // SPA-BLOCK-RESIZE-001 — draw the live size while an edge is dragged.
                  const rz = resize && resize.apptId === a.id ? resize : null;
                  const startM = rz ? rz.startMins : toLocalMins(a.starts_at);
                  const endM   = rz ? rz.endMins   : toLocalMins(a.ends_at);
                  const top    = minsToPx(startM);
                  const height = Math.max(minsToPx(endM) - minsToPx(startM) - 2, 26);
                  const isSel  = selected?.id === a.id;
                  const s      = apptStyle(a);
                  const hasPm  = Boolean(a.payment_method);
                  const isReq  = Boolean(a.therapist_requested);
                  // SPA-DEPOSIT-BADGE — surface deposit-paid bookings at
                  // a glance so the receptionist doesn't have to open
                  // the bill to see what's already collected.
                  const depAmt = Number(a.deposit_amount || 0);
                  const hasDep = depAmt > 0 && a.status !== 'completed';
                  // SPA-SWAP — only active (non-final) appointments can
                  // participate in swap. Completed/cancelled/no-show
                  // stay static — they're closed events. Blocks too:
                  // swapping a lunch break onto another therapist by
                  // accident is not a thing anyone wants.
                  const isBlockAppt = a.source === 'block';
                  // SPA-NOTE-PEEK-001 — a booking remark. A block's note is
                  // already its title line, so only real bookings get the peek.
                  const noteText = isBlockAppt ? '' : String(a.notes || '').trim();
                  const hasNote  = Boolean(noteText);
                  // SPA-CONTACT-PEEK-001 — the hover card also carries the
                  // customer's phone (what the mobile detail sheet shows on
                  // tap), so every real booking gets one, note or not.
                  const phoneText = isBlockAppt ? '' : String(a.client_phone || '').trim();
                  const hasPeek   = hasNote || Boolean(phoneText);
                  // SPA-INDICATORS-001 — ⭐ extended time: the booking runs
                  // longer than its treatment's standard duration (client ask;
                  // ❤️ = requested therapist, ⭐ = extended).
                  const isExt = !isBlockAppt && (
                    Number(a.extended_minutes) > 0 || Boolean(a.extension_of)
                    || (a.duration_minutes != null && (endM - startM) > Number(a.duration_minutes)));
                  const isFinal   = ['completed', 'cancelled', 'no_show'].includes(a.status);
                  // Swapping trades two BOOKINGS — a block has no client, so it
                  // is never swappable. SPA-BLOCK-MOVE-001: it IS movable and
                  // resizable, which used to mean delete-and-recreate.
                  const swappable = !isBlockAppt && !isFinal;
                  const movable   = !isFinal && !readOnly;
                  const resizable = isBlockAppt && movable;
                  const isBeingDragged = draggedApptId === a.id;
                  const isDropTarget   = dragOverApptId === a.id && draggedApptId && draggedApptId !== a.id;
                  return (
                    <div key={a.id}
                      draggable={!isMobile && !isTouch && movable}
                      onDragStart={e => {
                        if (isMobile || isTouch || !movable) return;
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', String(a.id));
                        // SPA-DRAG-GRAB-001 — where in the card the grab was.
                        const cr = e.currentTarget.getBoundingClientRect();
                        grabOffsetMins.current = ((e.clientY - cr.top) / HOUR_H) * 60;
                        setDraggedApptId(a.id);
                        setNoteHover(null);
                      }}
                      onDragOver={e => {
                        if (!swappable || !draggedApptId || draggedApptId === a.id) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'move';
                        setDragOverApptId(a.id);
                      }}
                      onDragLeave={() => setDragOverApptId(prev => prev === a.id ? null : prev)}
                      onDrop={e => {
                        e.preventDefault();
                        e.stopPropagation();
                        const sourceId = Number(e.dataTransfer.getData('text/plain'));
                        if (sourceId && sourceId !== a.id) onSwap && onSwap(sourceId, a.id);
                        setDraggedApptId(null); setDragOverApptId(null);
                      }}
                      onDragEnd={() => { setDraggedApptId(null); setDragOverApptId(null); grabOffsetMins.current = 0; }}
                      onPointerDown={movable ? e => apptHoldStart(e, a) : undefined}
                      onPointerMove={apptHoldMove}
                      onPointerUp={apptHoldEnd}
                      onPointerCancel={apptHoldEnd}
                      // SPA-NOTE-PEEK-001 — hovering a booking with a remark
                      // shows the whole thing, so nobody opens the card just to
                      // read one line. Touch screens have no hover: there the
                      // foot strip and the detail sheet carry it.
                      onMouseEnter={!isTouch && hasPeek ? e => {
                        if (draggedApptId) return;
                        const r = e.currentTarget.getBoundingClientRect();
                        setNoteHover({ text: noteText, phone: phoneText, name: a.client_name, top: r.top, bottom: r.bottom, left: r.left });
                      } : undefined}
                      onMouseLeave={!isTouch && hasPeek ? () => setNoteHover(null) : undefined}
                      onClick={e => { e.stopPropagation(); if (suppressClickRef.current) return; onSelect(isSel ? null : a); }}
                      // SPA-BLOCK-RESIZE-001 — children (the two grab bars) set
                      // this so the block's own drag never starts on a resize.
                      data-appt-id={a.id}
                      onDoubleClick={e => { e.stopPropagation(); !isMobile && onEditClick && onEditClick(a); }}
                      style={{
                        position: 'absolute', left: 3, right: 3, top, height,
                        ...(isBeingDragged && isTouch ? { transform: 'scale(1.04)', boxShadow: '0 10px 24px rgba(13,27,62,0.35)', zIndex: 30, opacity: 0.85 } : {}),
                        touchAction: isBeingDragged ? 'none' : 'auto',
                        borderRadius: isMobile ? 6 : 7,
                        cursor: !isMobile && movable ? 'grab' : 'pointer',
                        background: isSel ? COL_COLORS[ci % COL_COLORS.length] : s.bg,
                        border: isDropTarget
                          ? '3px dashed var(--gold)'
                          : `2px solid ${isSel ? COL_COLORS[ci % COL_COLORS.length] : s.border}`,
                        padding: '3px 5px', overflow: 'hidden',
                        boxShadow: isSel ? '0 4px 14px rgba(0,0,0,0.22)' : '0 1px 3px rgba(0,0,0,0.07)',
                        opacity: isBeingDragged ? 0.45 : 1,
                        zIndex: isSel ? 8 : 4, transition: 'all 0.12s',
                        WebkitTapHighlightColor: 'transparent',
                        touchAction: 'manipulation',
                      }}>
                      {/* SPA-BLOCK-RESIZE-001 — grab bars on a block's edges.
                          Dragging one changes the time in place; no delete and
                          re-create. Bars are 10px so a finger can find them. */}
                      {resizable && (
                        <>
                          <div
                            onPointerDown={e => resizeStart(e, a, 'top')}
                            onPointerMove={resizeMove}
                            onPointerUp={resizeEnd}
                            onPointerCancel={resizeEnd}
                            title="Drag to change the start time"
                            style={{ position: 'absolute', top: -2, left: 0, right: 0, height: 11, cursor: 'ns-resize', zIndex: 12, touchAction: 'none',
                              display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            <div style={{ width: 26, height: 3, borderRadius: 2, background: isSel ? 'rgba(255,255,255,0.85)' : 'rgba(31,41,55,0.55)' }} />
                          </div>
                          <div
                            onPointerDown={e => resizeStart(e, a, 'bottom')}
                            onPointerMove={resizeMove}
                            onPointerUp={resizeEnd}
                            onPointerCancel={resizeEnd}
                            title="Drag to change the end time"
                            style={{ position: 'absolute', bottom: -2, left: 0, right: 0, height: 11, cursor: 'ns-resize', zIndex: 12, touchAction: 'none',
                              display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            <div style={{ width: 26, height: 3, borderRadius: 2, background: isSel ? 'rgba(255,255,255,0.85)' : 'rgba(31,41,55,0.55)' }} />
                          </div>
                        </>
                      )}
                      {/* While resizing, show the live times on the block. */}
                      {rz && (
                        <div style={{ position: 'absolute', top: 2, right: 4, fontSize: 10, fontWeight: 800, color: '#1f2937', background: 'rgba(255,255,255,0.9)', borderRadius: 4, padding: '1px 5px', zIndex: 13 }}>
                          {minsLabel(rz.startMins)}–{minsLabel(rz.endMins)}
                        </div>
                      )}
                      {/* Client name — SPA-REQ-BADGE: full-size star when the
                          client asked for THIS therapist by name (was a 9px
                          speck nobody noticed; the whole point is awareness). */}
                      <div style={{ fontSize: isMobile ? 11 : isTouch ? 13 : 12, fontWeight: 700, color: isSel ? 'white' : s.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', lineHeight: 1.3 }}>
                        {isReq && <span style={{ marginRight: 3 }}>❤️</span>}
                        {isExt && <span style={{ marginRight: 3 }} title="Extended time — longer than the standard treatment">⭐</span>}
                        {Boolean(a.client_pregnant) && !isBlockAppt && (
                          <span style={{ marginRight: 3 }} title="Pregnancy — assign a pregnancy-trained therapist">🤰</span>
                        )}
                        {/* SPA-TREATMENT-STAFF-001 — therapist not on the treatment's list */}
                        {staffMismatch(a, []) && (
                          <span style={{ marginRight: 3 }} title="This therapist doesn’t do this treatment — tap for details">⚠️</span>
                        )}
                        {isBlockAppt ? '🚫 Blocked' : (a.client_name || 'Walk-in')}
                      </div>
                      {/* Treatment — show if enough vertical space.
                          A block shows its reason here instead. */}
                      {height > 36 && (
                        <div style={{ fontSize: 10, color: isSel ? 'rgba(255,255,255,0.85)' : s.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', opacity: 0.9, lineHeight: 1.3 }}>
                          {isBlockAppt ? (a.notes || '') : a.treatment_name}
                        </div>
                      )}
                      {/* SPA-REQ-BADGE — the ⭐ next to the client name is the
                          single marker (Korakot 2026-08-04: star only, the
                          extra REQUESTED chip was double-marking). The detail
                          bar / mobile sheet still spell out what the star means. */}
                      {/* Time — only on desktop or taller blocks */}
                      {!isMobile && height > 54 && (
                        <div style={{ fontSize: 10, color: isSel ? 'rgba(255,255,255,0.7)' : s.text, opacity: 0.75 }}>
                          {fmtTime(a.starts_at)} – {fmtTime(a.ends_at)}
                        </div>
                      )}
                      {!isMobile && height > 68 && a.room_name && (
                        <div style={{ fontSize: 10, color: isSel ? 'rgba(255,255,255,0.65)' : s.text, opacity: 0.7 }}>
                          🚪 {a.room_name}
                        </div>
                      )}
                      {/* SPA-DEPOSIT-BADGE — top-right corner badge.
                          Shown for any active booking with deposit_amount > 0.
                          Hidden once status='completed' (payment badge replaces).
                          pointerEvents:'none' so the badge can't intercept
                          drag-start on the corner of the block (it broke
                          SPA-SWAP-DND when the user grabbed the badge area).
                          userSelect:'none' stops the emoji glyph from
                          initiating a text-drag instead of the HTML5
                          drag-and-drop. */}
                      {hasDep && (
                        <div
                          title={`Deposit £${depAmt.toFixed(2)} ${a.deposit_method ? `(${a.deposit_method})` : 'paid'}${a.payment_status === 'deposit_pending' ? ' — pending' : ''}`}
                          style={{
                            position: 'absolute', top: 2, right: 2,
                            fontSize: 9, fontWeight: 700, lineHeight: 1,
                            background: a.payment_status === 'deposit_pending'
                              ? 'rgba(245,158,11,0.95)'
                              : 'rgba(22,163,74,0.95)',
                            color: 'white', padding: '2px 5px',
                            borderRadius: 3,
                            boxShadow: '0 1px 2px rgba(0,0,0,0.2)',
                            zIndex: 2,
                            pointerEvents: 'none',
                            userSelect: 'none',
                          }}
                        >
                          💳 £{Math.round(depAmt)}
                        </div>
                      )}
                      {/* Payment badge */}
                      {hasPm && height > 46 && (
                        <div style={{
                          position: 'absolute', bottom: 3, right: 4,
                          fontSize: 9, fontWeight: 700, lineHeight: 1,
                          background: isSel ? 'rgba(255,255,255,0.25)' : pmColor(a.payment_method),
                          color: 'white', padding: '2px 4px', borderRadius: 3,
                        }}>
                          {pmLabel(a.payment_method)}
                        </div>
                      )}
                      {/* SPA-NOTE-PEEK-001 — remarks used to be invisible until
                          someone opened the booking, so staff were clicking
                          every card to find out which ones had one. The note now
                          rides along the foot of the card: the 📝 pin always,
                          and as much of the text as the width allows. */}
                      {hasNote && (
                        <div style={{
                          position: 'absolute', bottom: 2, left: 3,
                          right: (hasPm && height > 46) ? 48 : 3,
                          display: 'flex', alignItems: 'center', gap: 3,
                          fontSize: 9, fontWeight: 700, lineHeight: 1.25,
                          color: isSel ? 'rgba(255,255,255,0.95)' : '#854d0e',
                          background: isSel ? 'rgba(255,255,255,0.22)' : 'rgba(250,204,21,0.45)',
                          borderRadius: 3, padding: '1px 3px',
                          whiteSpace: 'nowrap', overflow: 'hidden',
                          pointerEvents: 'none', userSelect: 'none',
                        }}>
                          <span style={{ flexShrink: 0 }}>📝</span>
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{noteText}</span>
                        </div>
                      )}
                      {/* Desktop edit hint */}
                      {!isMobile && isSel && !hasNote && height > 46 && (
                        <div style={{ fontSize: 9, color: 'rgba(255,255,255,0.65)', marginTop: 2 }}>✏ dbl-click to edit</div>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}

          {/* Now line */}
          {showNow && (
            <div ref={nowRef} style={{ position: 'absolute', left: 0, right: 0, top: minsToPx(nowMins), zIndex: 15, pointerEvents: 'none', display: 'flex', alignItems: 'center' }}>
              <div style={{ width: LBL_W_USE, flexShrink: 0, display: 'flex', justifyContent: 'flex-end', paddingRight: 4 }}>
                <span style={{ fontSize: 10, color: '#ef4444', fontWeight: 700 }}>{pad(now.getHours())}:{pad(now.getMinutes())}</span>
              </div>
              <div style={{ flex: 1, height: 2, background: '#ef4444', opacity: 0.75 }} />
            </div>
          )}
        </div>
      </div>
    </div>{/* ── end scroll area ── */}

      {/* Legend — desktop only, a FIXED sibling below the scroll area so it
          never steals height from the grid or scrolls with the day. Two
          groups: booking source (while booked / in-progress) and payment
          method (once completed). */}
      {!isMobile && (
        <div style={{ padding: '8px 12px', background: '#fafafa', borderTop: '1px solid var(--border)', display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', flexShrink: 0 }}>
          <span style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5 }}>Source</span>
          {[
            { palette: SOURCE_STYLE, key: 'phone',             label: '📞 Phone' },
            { palette: SOURCE_STYLE, key: 'walkin',            label: '🚶 Walk-in' },
            { palette: SOURCE_STYLE, key: 'online',            label: '🪷 Online' },
            { palette: SOURCE_STYLE, key: 'treatwell_full',    label: '🌐 Treatwell · prepaid' },
            { palette: SOURCE_STYLE, key: 'treatwell_partial', label: '🌐 Treatwell · deposit' },
            { palette: SOURCE_STYLE, key: 'fresha',            label: '💜 Fresha' },
            { palette: SOURCE_STYLE, key: 'block',             label: '🚫 Blocked' },
          ].map(({ palette, key, label }) => {
            const s = palette[key];
            return (
              <span key={key} style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 5 }}>
                <span style={{ width: 10, height: 10, borderRadius: 3, background: s.bg, border: `2px solid ${s.border}`, display: 'inline-block' }} />
                <span style={{ color: 'var(--muted)' }}>{label}</span>
              </span>
            );
          })}
          <span style={{ width: 1, height: 14, background: 'var(--border)', display: 'inline-block' }} />
          <span style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5 }}>Paid by</span>
          {[
            { key: 'cash',      label: '💵 Cash' },
            { key: 'card',      label: '💳 Card' },
            { key: 'bank_transfer', label: '🏦 Bank' },
            { key: 'voucher',   label: '🎁 Voucher' },
            { key: 'treatwell', label: '🌐 Treatwell' },
            { key: 'fresha',    label: '💜 Fresha' },
            { key: 'split',     label: '⇄ Split' },
          ].map(({ key, label }) => {
            const s = PAYMENT_STYLE[key];
            return (
              <span key={key} style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 5 }}>
                <span style={{ width: 10, height: 10, borderRadius: 3, background: s.bg, border: `2px solid ${s.border}`, display: 'inline-block' }} />
                <span style={{ color: 'var(--muted)' }}>{label}</span>
              </span>
            );
          })}
          <span style={{ width: 1, height: 14, background: 'var(--border)', display: 'inline-block' }} />
          <span style={{ fontSize: 12, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
            <span style={{ fontSize: 10 }}>❤️</span> Therapist requested
          </span>
          <span style={{ fontSize: 12, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
            <span style={{ fontSize: 10 }}>⭐</span> Extended time
          </span>
          <span style={{ fontSize: 12, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
            <span style={{ fontSize: 10 }}>🤰</span> Pregnancy — specialist
          </span>
          <span style={{ fontSize: 12, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
            <span style={{ fontSize: 10 }}>📝</span> Has a note — hover a booking for note and phone
          </span>
          {/* SPA-DEPOSIT-BADGE legend */}
          <span style={{ fontSize: 12, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
            <span style={{
              fontSize: 9, fontWeight: 700, background: 'rgba(22,163,74,0.95)',
              color: 'white', padding: '1px 4px', borderRadius: 2,
            }}>💳 £</span>
            Deposit on file
          </span>
        </div>
      )}
      {/* SPA-NOTE-PEEK-001 / SPA-CONTACT-PEEK-001 — customer name, phone
          and the full remark, following the hovered card.
          Fixed so the scroll area never clips it, pointerEvents:'none' so it
          can never sit between the mouse and the booking underneath. */}
      {noteHover && (() => {
        const flip = noteHover.bottom > window.innerHeight - 150;
        return (
          <div style={{
            position: 'fixed', zIndex: 9500, pointerEvents: 'none',
            left: Math.max(8, Math.min(noteHover.left, window.innerWidth - 300)),
            top: flip ? noteHover.top - 6 : noteHover.bottom + 6,
            transform: flip ? 'translateY(-100%)' : 'none',
            width: 'max-content', maxWidth: 280,
            background: '#0D1B3E', color: 'white',
            borderRadius: 9, padding: '9px 12px',
            fontSize: 12.5, lineHeight: 1.45,
            boxShadow: '0 10px 28px rgba(13,27,62,0.34)',
            whiteSpace: 'pre-wrap', wordBreak: 'break-word',
          }}>
            {noteHover.name && (
              <div style={{ fontSize: 13.5, fontWeight: 800, marginBottom: 2 }}>{noteHover.name}</div>
            )}
            {noteHover.phone && (
              <div style={{ fontSize: 13, fontWeight: 700, color: '#86efac' }}>📞 {noteHover.phone}</div>
            )}
            {noteHover.text && (
              <>
                <div style={{ fontSize: 9.5, fontWeight: 800, letterSpacing: 0.7, textTransform: 'uppercase', opacity: 0.55, margin: '7px 0 3px' }}>
                  Note
                </div>
                {noteHover.text}
              </>
            )}
          </div>
        );
      })()}

      {/* SPA-DND-PRECISION-001 — confirm the move before it happens */}
      {pendingMove && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(13,27,62,0.5)', zIndex: 9000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
          onClick={e => { if (e.target === e.currentTarget) setPendingMove(null); }}>
          <div style={{ background: 'white', borderRadius: 14, width: 'min(94vw, 400px)', padding: 20, boxShadow: '0 20px 60px rgba(0,0,0,0.3)' }}>
            <h3 style={{ margin: '0 0 8px' }}>Move appointment?</h3>
            <div style={{ fontSize: 14, lineHeight: 1.5, marginBottom: 14 }}>
              Move <strong>{pendingMove.appt?.client_name || 'this booking'}</strong>
              {pendingMove.appt?.treatment_name ? ` (${pendingMove.appt.treatment_name})` : ''} to{' '}
              <strong>{minsLabel(pendingMove.mins)}</strong> with <strong>{pendingMove.colName}</strong>?
              {pendingMove.appt && (
                <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>
                  Currently {fmtTime(pendingMove.appt.starts_at)}{pendingMove.appt.therapist_name ? ' with ' + pendingMove.appt.therapist_name : ''}
                </div>
              )}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button onClick={() => setPendingMove(null)} style={{ flex: 1, minHeight: 44 }}>Cancel</button>
              <button className="primary" style={{ flex: 2, minHeight: 44, fontWeight: 800 }}
                onClick={() => { const m = pendingMove; setPendingMove(null); onMove && onMove(m.apptId, m.colId, minsLabel(m.mins)); }}>
                Move
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
// MAIN SCREEN
// ══════════════════════════════════════════════════════════════════════════════
export default function AppointmentScreen() {
  const [date, setDate]               = useState(todayISO);
  const [appointments, setAppointments] = useState([]);
  const [loading, setLoading]         = useState(false);
  const [view, setView]               = useState('timeline');
  const [selected, setSelected]       = useState(null);
  const [modal, setModal]             = useState(null);
  // SPA-BLOCK-EASY-001 — one-tap time block. null = closed,
  // {} or { therapistId, time } = open (prefilled from a tapped slot).
  const [blockModal, setBlockModal]   = useState(null);
  const [allTherapists, setAllTherapists] = useState([]);
  const [weeklyRota, setWeeklyRota]       = useState([]);
  const [rotaOverrides, setRotaOverrides] = useState([]);
  const [rotaMonth, setRotaMonth]         = useState('');
  const [columnOrder, setColumnOrder]     = useState(null);
  const [turnOrder,    setTurnOrder]      = useState([]);   // SPA-TURN-ORDER — backend-saved order
  const [showTurnModal, setShowTurnModal] = useState(false);
  // SPA-TOUCH-001 — tap-to-swap. HTML5 drag (the only swap gesture) doesn't
  // fire on touch screens, so touch devices get a picker instead: tap a
  // booking → "⇄ Swap" → tap the other booking. Also available on desktop
  // (some prefer it to drag). Holds the appointment being swapped, or null.
  const [swapFor, setSwapFor] = useState(null);
  const [extendFor, setExtendFor] = useState(null); // SPA-EXTEND-001
  const [moveFor, setMoveFor] = useState(null);     // SPA-TABLET-001 — tap-to-move (touch has no drag)
  const isTouch = useIsTouch();
  const [blockMode, setBlockMode] = useState(false);  // SPA-BLOCK-DRAG-002 — touch: drag selects a block range
  const pastLocked = historyLocked() && date < todayISO(); // SPA-HISTORY-LOCK-001
  const [, setColorsVer] = useState(0); // bumped after custom timetable colours load

  // SPA-COLOR-CODES — load the spa's custom timetable colours once, then
  // re-render so apptStyle picks them up (falls back to defaults if unset).
  useEffect(() => {
    let alive = true;
    api.get('/settings').then((r) => {
      if (!alive) return;
      const raw = r.settings && r.settings.timetable_colors;
      if (raw) { try { setTimetableColors(JSON.parse(raw)); setColorsVer((v) => v + 1); } catch { /* keep defaults */ } }
    }).catch(() => {});
    return () => { alive = false; };
  }, []);

  // Responsive breakpoint — drives column widths + action sheet vs action bar
  const [isMobile, setIsMobile] = useState(() => typeof window !== 'undefined' && window.innerWidth < 768);
  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const navigate = useNavigate();

  // SPA-NOTIFY-LIVE-001 — "/?date=YYYY-MM-DD&appt=ID" (from the new-booking
  // alert's View button) jumps the diary to that day and highlights the
  // booking once the day's appointments have loaded.
  const location = useLocation();
  const [pendingSelectId, setPendingSelectId] = useState(null);
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const d = q.get('date'), a = q.get('appt');
    if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) setDate(d);
    if (a) setPendingSelectId(Number(a));
    if (d || a) navigate('/', { replace: true });
  }, [location.search]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!pendingSelectId) return;
    const hit = appointments.find((x) => x.id === pendingSelectId);
    if (hit) { setSelected(hit); setPendingSelectId(null); }
  }, [appointments, pendingSelectId]);

  const month = date.slice(0, 7);
  const refreshRota = useCallback(async (m) => {
    try {
      const r = await api.get(`/therapists/rota?month=${m}`);
      setAllTherapists(r.therapists || []);
      setWeeklyRota(r.weekly_rota || []);
      setRotaOverrides(r.overrides || []);
      setTurnOrder(r.turn_order || []);
      setRotaMonth(m);
    } catch { /* fall back to appointment-derived columns */ }
  }, []);

  useEffect(() => {
    if (month !== rotaMonth) refreshRota(month);
  }, [month, rotaMonth, refreshRota]);

  useEffect(() => {
    const onRotaUpdated = () => refreshRota(month);
    socket.on('rota_updated', onRotaUpdated);
    socket.on('turn_order_updated', onRotaUpdated);
    return () => {
      socket.off('rota_updated', onRotaUpdated);
      socket.off('turn_order_updated', onRotaUpdated);
    };
  }, [month, refreshRota]);

  useEffect(() => {
    const saved = localStorage.getItem(`spa_col_order_${date}`);
    setColumnOrder(saved ? JSON.parse(saved) : null);
  }, [date]);

  const therapistColumns = allTherapists
    .filter(t => t.role === 'therapist')
    .map(t => {
      const isOff = !isWorkingOn(t.id, date, weeklyRota, rotaOverrides);
      const hours = isOff ? null : getWorkHours(t.id, date, weeklyRota, rotaOverrides);
      // Is this hour window coming from an override (vs the weekly rota)?
      // Used in the column header to flag "today is custom" with a gold star.
      const hasOverride = !!rotaOverrides.find(o => o.therapist_id === t.id && String(o.date).slice(0, 10) === date);
      return { ...t, isOff, workStart: hours?.start || null, workEnd: hours?.end || null, isOverride: hasOverride };
    });

  // SPA-TURN-ORDER — backend-saved order for THIS DATE.
  const turnOrderToday = turnOrder
    .filter(r => String(r.date).slice(0, 10) === date)
    .sort((a, b) => a.position - b.position)
    .map(r => r.therapist_id);

  // Sort priority: 1) per-tablet drag override (localStorage) wins,
  // 2) then the backend-saved turn order for the day, 3) otherwise
  // alphabetical (the natural order from the rota endpoint).
  const orderedTherapistColumns = (columnOrder || turnOrderToday.length > 0)
    ? [...therapistColumns].sort((a, b) => {
        const list = columnOrder && columnOrder.length > 0 ? columnOrder : turnOrderToday;
        const ai = list.indexOf(a.id);
        const bi = list.indexOf(b.id);
        return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
      })
    : therapistColumns;

  function handleColumnReorder(fromIdx, toIdx) {
    const ids = orderedTherapistColumns.map(t => t.id);
    const [moved] = ids.splice(fromIdx, 1);
    ids.splice(toIdx, 0, moved);
    setColumnOrder(ids);
    localStorage.setItem(`spa_col_order_${date}`, JSON.stringify(ids));
  }

  function resetColumnOrder() {
    setColumnOrder(null);
    localStorage.removeItem(`spa_col_order_${date}`);
  }

  const workingTherapists = orderedTherapistColumns.filter(t => !t.isOff);

  const load = useCallback(async () => {
    setLoading(true);
    setSelected(null);
    try {
      const r = await api.get(`/appointments?date=${date}`);
      setAppointments(r.appointments || []);
    } finally { setLoading(false); }
  }, [date]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const refresh = () => load();
    socket.on('new_appointment',     refresh);
    socket.on('appointment_updated', refresh);
    socket.on('appointment_status',  refresh);
    return () => {
      socket.off('new_appointment',     refresh);
      socket.off('appointment_updated', refresh);
      socket.off('appointment_status',  refresh);
    };
  }, [load]);

  async function setStatus(id, status) {
    // Cancel / no-show remove the booking from the timeline and can't be
    // undone from the grid — confirm first so a stray tap on a tablet
    // doesn't quietly lose a booking.
    if (status === 'cancelled' && !window.confirm('Cancel this booking? It will be removed from the timeline.')) return;
    if (status === 'no_show'   && !window.confirm('Mark this booking as a no-show?')) return;
    try { await api.put(`/appointments/${id}/status`, { status }); load(); }
    catch (e) { alert(e.message); }
  }

  // SPA-BLOCK-EASY-001 — removing a block reuses the cancelled status (same
  // as cancelling a booking: it drops off the timeline and frees the slot),
  // but with wording that doesn't talk about a "booking".
  async function removeBlock(id) {
    if (!window.confirm('Remove this block? The time becomes bookable again.')) return;
    try { await api.put(`/appointments/${id}/status`, { status: 'cancelled' }); load(); }
    catch (e) { alert(e.message); }
  }

  async function startCheckout(appt) {
    try {
      await api.post('/bills', { appointment_id: appt.id });
      navigate(`/checkout/${appt.id}`);
    } catch (e) { alert(e.message); }
  }

  function shiftDay(delta) {
    const d = new Date(date + 'T12:00:00');
    d.setDate(d.getDate() + delta);
    setDate(`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`);
  }

  const friendlyDate = new Date(date + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });

  const grouped = {
    in_progress: appointments.filter(a => a.status === 'in_progress'),
    booked:      appointments.filter(a => a.status === 'booked'),
    completed:   appointments.filter(a => a.status === 'completed'),
    other:       appointments.filter(a => ['cancelled','no_show'].includes(a.status)),
  };

  // Height of the outer column:
  // Desktop: viewport minus topnav (52) and internal padding/controls (~97px total legacy)
  // Mobile:  viewport minus topnav (52) + bottom-nav (60) + padding-top (16) + buffer (40)
  //          The CSS app-main padding-bottom already reserves the bottom-nav space,
  //          so the available height shrinks accordingly. Use dvh for iOS accuracy.
  const outerH = isMobile
    ? 'calc(100dvh - 168px)'   // 52(nav) + 60(bottom-nav) + 16(pad-top) + 40(controls+buffer)
    : 'calc(100vh - 97px)';    // desktop: unchanged

  return (
    <div className="col" style={{ height: outerH, overflow: 'hidden', gap: 8 }}>

      {/* ── Top bar ──────────────────────────────────────────────────────── */}
      {isMobile ? (
        // Mobile: two compact rows
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flexShrink: 0 }}>
          {/* Row 1: date navigation — big and easy to tap */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button onClick={() => shiftDay(-1)} style={{ minHeight: 44, padding: '0 16px', fontSize: 20, lineHeight: 1 }}>‹</button>
            <div style={{ flex: 1, textAlign: 'center' }}>
              <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--text)' }}>{friendlyDate}</div>
              {date !== todayISO() && (
                <button onClick={() => setDate(todayISO())} style={{ fontSize: 11, padding: '2px 10px', marginTop: 2, minHeight: 'auto', border: '1px solid var(--gold)', color: 'var(--gold)', background: 'transparent', borderRadius: 4 }}>
                  Today
                </button>
              )}
            </div>
            <button onClick={() => shiftDay(1)}  style={{ minHeight: 44, padding: '0 16px', fontSize: 20, lineHeight: 1 }}>›</button>
          </div>
          {/* Row 2: view toggle + new appointment */}
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              className={view === 'timeline' ? 'primary' : ''}
              onClick={() => setView('timeline')}
              style={{ flex: 1, minHeight: 44, fontSize: 13 }}>
              ⏱ Timeline
            </button>
            <button
              className={view === 'list' ? 'primary' : ''}
              onClick={() => setView('list')}
              style={{ flex: 1, minHeight: 44, fontSize: 13 }}>
              ☰ List
            </button>
            {/* SPA-TOUCH-001 — turn order was desktop-toolbar-only, so phones
                had NO way to open it (and column drag is disabled on mobile).
                Compact icon button keeps the row fitting a 390px screen. */}
            {view === 'timeline' && (
              <button
                onClick={() => setShowTurnModal(true)}
                title="Set today's turn order"
                aria-label="Set today's turn order"
                style={{ minWidth: 48, minHeight: 44, fontSize: 17, padding: 0, flexShrink: 0 }}>
                🔢
              </button>
            )}
            {/* SPA-BLOCK-EASY-001 — one-tap block, compact like 🔢 */}
            <button
              onClick={() => setBlockModal({})}
              title="Block time"
              aria-label="Block time"
              style={{ minWidth: 48, minHeight: 44, fontSize: 17, padding: 0, flexShrink: 0 }}>
              🚫
            </button>
            <button
              className="gold"
              onClick={() => setModal({})} disabled={pastLocked}
              style={{ flex: 1, minHeight: 44, fontSize: 14, fontWeight: 700 }}>
              + New
            </button>
          </div>
        </div>
      ) : (
        // Desktop: single row (unchanged)
        <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, flexShrink: 0 }}>
          <div className="row" style={{ gap: 6 }}>
            <button onClick={() => shiftDay(-1)} style={{ padding: '7px 12px' }}>‹</button>
            <input type="date" value={date} onChange={e => setDate(e.target.value)} style={{ width: 150 }} />
            <span style={{ fontSize: 14, color: 'var(--muted)', alignSelf: 'center', minWidth: 90 }}>{friendlyDate}</span>
            <button onClick={() => shiftDay(1)} style={{ padding: '7px 12px' }}>›</button>
            {date !== todayISO() && <button onClick={() => setDate(todayISO())} style={{ fontSize: 13 }}>Today</button>}
          </div>
          <div className="row" style={{ gap: 6 }}>
            <button className={view === 'timeline' ? 'primary' : ''} onClick={() => setView('timeline')} style={{ fontSize: 13 }}>⏱ Timeline</button>
            <button className={view === 'list'     ? 'primary' : ''} onClick={() => setView('list')}     style={{ fontSize: 13 }}>☰ List</button>
            {view === 'timeline' && (
              <button onClick={() => setShowTurnModal(true)} style={{ fontSize: 13 }} title="Set today's column order">🔢 Set turn order</button>
            )}
            <button onClick={() => { if (pastLocked) return; if (isTouch) setBlockMode(m => !m); else setBlockModal({}); }} disabled={pastLocked}
              style={{ fontSize: 13, ...(blockMode ? { background: '#4b5563', color: 'white', borderColor: '#4b5563', fontWeight: 700 } : {}) }}
              title={isTouch ? 'Block time — tap, then drag over the timetable' : 'Block time — or drag over an empty area of the timetable'}>{blockMode ? '✕ Done blocking' : '🚫 Block'}</button>
            <button className="primary" onClick={() => setModal({})} disabled={pastLocked}>+ New</button>
          </div>
        </div>
      )}

      {/* SPA-DEPOSIT-DAILY — at-a-glance deposit stats for THIS DATE.
          Computed client-side from the appointment list so it auto-
          refreshes on socket events without extra round-trips. */}
      {appointments.length > 0 && (() => {
        const active = appointments.filter(a => !['cancelled','no_show'].includes(a.status));
        const withDep = active.filter(a => Number(a.deposit_amount || 0) > 0);
        if (withDep.length === 0) return null;
        const sum = (rows) => rows.reduce((s, a) => s + Number(a.deposit_amount || 0), 0);
        const online = withDep.filter(a => a.deposit_stripe_id);
        const cash   = withDep.filter(a => a.deposit_method === 'cash');
        const card   = withDep.filter(a => a.deposit_method === 'card');
        const bank   = withDep.filter(a => a.deposit_method === 'bank_transfer');
        const pending = active.filter(a => a.payment_status === 'deposit_pending');
        const totalCollected = sum(withDep);
        return (
          <div style={{
            flexShrink: 0,
            background: 'linear-gradient(135deg, #fdf6ec 0%, #f5e7c8 100%)',
            border: '1px solid #e0c884',
            borderRadius: 8,
            padding: isMobile ? '8px 10px' : '8px 14px',
            display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: isMobile ? 10 : 16,
            fontSize: 13,
          }}>
            <span style={{ fontWeight: 700, color: '#1e3a6e' }}>💳 Today</span>
            <span style={{ color: '#7a4f1e' }}>
              <strong>{withDep.length}</strong>/{active.length} with deposit
            </span>
            <span style={{ width: 1, height: 14, background: '#e0c884' }} />
            <span style={{ color: '#166534', fontWeight: 700 }}
              title="Deposits attached to this day's bookings. Each was paid on the day the customer BOOKED, so the money sits in that day's report — not this day's takings.">
              £{totalCollected.toFixed(2)} in deposits
            </span>
            {!isMobile && (
              <span style={{ fontSize: 11, color: '#7a4f1e' }}>
                paid when booked — money is in the booking day's report
              </span>
            )}
            {!isMobile && online.length > 0 && (
              <span style={{ fontSize: 11, color: '#1e40af' }}>
                🌐 £{sum(online).toFixed(0)} online
              </span>
            )}
            {!isMobile && cash.length > 0 && (
              <span style={{ fontSize: 11, color: '#9a3412' }}>
                💵 £{sum(cash).toFixed(0)} cash
              </span>
            )}
            {!isMobile && card.length > 0 && (
              <span style={{ fontSize: 11, color: '#9d174d' }}>
                💳 £{sum(card).toFixed(0)} card
              </span>
            )}
            {!isMobile && bank.length > 0 && (
              <span style={{ fontSize: 11, color: '#365314' }}>
                🏦 £{sum(bank).toFixed(0)} bank
              </span>
            )}
            {pending.length > 0 && (
              <>
                <span style={{ width: 1, height: 14, background: '#e0c884' }} />
                <span style={{ color: '#92400e', fontWeight: 600 }}>
                  ⏳ {pending.length} pending link{pending.length === 1 ? '' : 's'}
                </span>
              </>
            )}
            {/* SPA-RECEPTION-ROTA-001 — who covers the front desk today.
                Scheduled in Admin → Rota like any shift; reception-role staff
                only (they take no bookings so they get no diary column). */}
            {(() => {
              const onDesk = allTherapists
                .filter(t => t.role === 'reception' && isWorkingOn(t.id, date, weeklyRota, rotaOverrides))
                .map(t => {
                  const h = getWorkHours(t.id, date, weeklyRota, rotaOverrides);
                  return h ? `${t.name} (${h.start}–${h.end})` : t.name;
                });
              // SPA-AUDIT-TRAIL-001 — the reception account signed in on THIS
              // till also counts as on duty, rostered or not.
              const me = getStaff();
              if (me?.role === 'reception' && !onDesk.some(n => n.startsWith(me.name))) {
                onDesk.push(`${me.name} (on this till)`);
              }
              if (!onDesk.length) return null;
              return (
                <>
                  <span style={{ width: 1, height: 14, background: '#e0c884' }} />
                  <span style={{ color: '#1e3a6e', fontWeight: 700 }} title="Reception cover today — set under Admin → Rota">
                    🛎 Reception: {onDesk.join(' · ')}
                  </span>
                </>
              );
            })()}
          </div>
        );
      })()}

      {loading && <div className="muted" style={{ flexShrink: 0 }}>Loading…</div>}

      {/* ── Timeline view ─────────────────────────────────────────────────── */}
      {!loading && view === 'timeline' && (
        workingTherapists.length === 0 && appointments.length === 0 ? (
          <div className="card" style={{ textAlign: 'center', padding: 40 }}>
            <div className="muted">No therapists are scheduled to work on this day.</div>
            <button className="primary" onClick={() => setModal({})} disabled={pastLocked} style={{ marginTop: 12 }}>+ Book anyway</button>
          </div>
        ) : (
          <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 8, position: 'relative' }}>
            {!isMobile && columnOrder && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0, fontSize: 12, color: 'var(--muted)' }}>
                <span>⠿ Column order saved for {friendlyDate}</span>
                <button onClick={resetColumnOrder} style={{ fontSize: 11, padding: '2px 8px' }}>Reset to default</button>
              </div>
            )}
            <TimelineView
              appointments={appointments}
              therapistColumns={orderedTherapistColumns}
              workingTherapists={workingTherapists}
              selected={selected}
              onSelect={setSelected}
              onSlotClick={({ therapistId, time }) => setModal({ therapistId, time })}
              onBlockRange={({ therapistId, time, minutes }) => { setBlockMode(false); setBlockModal({ therapistId, time, minutes }); }} // SPA-BLOCK-DRAG-002
              // SPA-BLOCK-RESIZE-001 — auto-saves the new start/end; no modal,
              // no delete-and-recreate. A clash comes back as a 409 and the
              // timetable reloads to the real state.
              onResize={async (appt, startMins, endMins) => {
                const pad2 = (n) => String(n).padStart(2, '0');
                const hhmm = (m) => `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`;
                const body = { duration_minutes: endMins - startMins };
                if (startMins !== toLocalMins(appt.starts_at)) {
                  body.starts_at = new Date(`${date}T${hhmm(startMins)}:00`).toISOString();
                }
                try {
                  await api.put(`/appointments/${appt.id}`, body);
                  toast(`✓ Block ${hhmm(startMins)}–${hhmm(endMins)}`);
                  load();
                } catch (e) {
                  toast(e.data?.error || e.message || 'Could not resize the block', 'error');
                  load();
                }
              }}
              isTouch={isTouch}
              moveFor={moveFor}
              blockMode={blockMode}
              readOnly={pastLocked}
              onEditClick={appt => setModal({ appointment: appt })}
              onColumnReorder={handleColumnReorder}
              onSwap={async (idA, idB) => {
                try {
                  await api.post('/appointments/swap', { id_a: idA, id_b: idB });
                  load();
                } catch (e) {
                  alert(e.message || 'Swap failed');
                }
              }}
              onMove={async (apptId, newTherapistId, newTime) => {
                try {
                  // Construct full starts_at from the appointment's
                  // current date + the dropped time. Keep date intact
                  // (drag doesn't change days — that requires the
                  // Edit modal).
                  const newStartsAt = new Date(`${date}T${newTime}:00`).toISOString();
                  setMoveFor(null);
                  await api.put(`/appointments/${apptId}`, {
                    therapist_id: Number(newTherapistId),
                    starts_at:    newStartsAt,
                  });
                  load();
                } catch (e) {
                  // Rota / conflict errors come back as rich JSON.
                  const msg = e.data?.error || e.message || 'Could not move booking';
                  alert(msg);
                  // Force a reload so the block snaps back to its DB state.
                  load();
                }
              }}
              isMobile={isMobile}
            />

            {/* Desktop action bar (inline, below timeline) */}
            {selected && !isMobile && selected.source === 'block' && (
              // SPA-BLOCK-EASY-001 — a block's bar: what/when + Remove. No
              // Edit (the form needs a treatment a block doesn't have), no
              // Start/Checkout (nothing to bill).
              <div className={pastLocked ? 'perm-readonly' : undefined} style={{ background: 'var(--navy)', color: 'white', padding: '11px 16px', borderRadius: 10, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', flexShrink: 0 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>🚫 Blocked time{selected.notes ? ` — ${selected.notes}` : ''}</div>
                  <div style={{ fontSize: 12, color: 'var(--gold)' }}>
                    {fmtTime(selected.starts_at)} – {fmtTime(selected.ends_at)}
                    {selected.therapist_name && ` · ${selected.therapist_name}`}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button style={{ background: '#ef4444', color: 'white', border: 'none', borderRadius: 7, padding: '7px 16px', fontWeight: 600, cursor: 'pointer' }}
                    onClick={() => { removeBlock(selected.id); }}>🗑 Remove block</button>
                  <button onClick={() => setSelected(null)} style={{ background: 'transparent', border: '1px solid rgba(255,255,255,0.3)', color: 'white', borderRadius: 7, padding: '7px 12px', cursor: 'pointer' }}>✕</button>
                </div>
              </div>
            )}
            {selected && !isMobile && selected.source !== 'block' && (
              <div className={pastLocked ? 'perm-readonly' : undefined} style={{ background: 'var(--navy)', color: 'white', padding: '11px 16px', borderRadius: 10, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', flexShrink: 0 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>{selected.client_name || 'Walk-in'} — {selected.treatment_name}</div>
                  <div style={{ fontSize: 12, color: 'var(--gold)' }}>
                    {fmtTime(selected.starts_at)} – {fmtTime(selected.ends_at)}
                    {selected.therapist_name && ` · ${selected.therapist_name}`}
                    {Boolean(selected.therapist_requested) && (
                      <span style={{ marginLeft: 6, background: 'var(--gold)', color: '#3a2c05', borderRadius: 4, padding: '1px 8px', fontWeight: 800 }}>
                        ❤️ Requested by client
                      </span>
                    )}
                    {selected.room_name && ` · ${selected.room_name}`}
                    <span style={{ marginLeft: 8, background: 'rgba(201,168,76,0.2)', borderRadius: 4, padding: '1px 8px', textTransform: 'capitalize', color: 'var(--gold)' }}>
                      {selected.status.replace('_', ' ')}
                    </span>
                  </div>
                  {staffMismatch(selected, allTherapists) && (
                    <div style={{ marginTop: 6, display: 'inline-block', fontSize: 12, background: '#fee2e2', color: '#991b1b', borderRadius: 6, padding: '2px 10px', fontWeight: 800 }}>
                      ⚠ {staffMismatch(selected, allTherapists)}. Move or swap it.
                    </div>
                  )}
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button style={{ background: 'rgba(255,255,255,0.15)', color: 'white', border: '1px solid rgba(255,255,255,0.3)', borderRadius: 7, padding: '7px 14px', cursor: 'pointer' }}
                    onClick={() => setModal({ appointment: selected })}>✏️ Edit</button>
                  {/* SPA-TOUCH-001 — tap-to-swap. iPads (≥768px) get this desktop
                      bar but HTML5 drag doesn't fire on touch, so the drag-to-swap
                      gesture is dead there; this button is the touch-safe path
                      (and a nice explicit alternative for mouse users too). */}
                  {!['completed', 'cancelled', 'no_show'].includes(selected.status) && (
                    <button style={{ background: 'rgba(255,255,255,0.15)', color: 'white', border: '1px solid rgba(255,255,255,0.3)', borderRadius: 7, padding: '7px 14px', cursor: 'pointer' }}
                      onClick={() => setSwapFor(selected)}>⇄ Swap</button>
                  )}
                  {/* SPA-TABLET-001 — tap-to-move: drag never fires on touch */}
                  {!['completed', 'cancelled', 'no_show'].includes(selected.status) && (
                    <button style={{ background: moveFor?.id === selected.id ? 'var(--gold)' : 'rgba(255,255,255,0.15)', color: moveFor?.id === selected.id ? 'var(--navy)' : 'white', border: '1px solid rgba(255,255,255,0.3)', borderRadius: 7, padding: '7px 14px', cursor: 'pointer', fontWeight: moveFor?.id === selected.id ? 800 : 500 }}
                      onClick={() => setMoveFor(moveFor?.id === selected.id ? null : selected)}>{moveFor?.id === selected.id ? '✕ Stop moving' : '↔ Move'}</button>
                  )}
                  {/* SPA-EXTEND-001 — ต่อเวลานวด */}
                  {['booked', 'in_progress'].includes(selected.status) && !selected.extension_of && (
                    <button style={{ background: '#f59e0b', color: '#1f2937', border: 'none', borderRadius: 7, padding: '7px 14px', fontWeight: 700, cursor: 'pointer' }}
                      onClick={() => setExtendFor(selected)}>⏱ Extend</button>
                  )}
                  {selected.status === 'booked' && (
                    <>
                      <button style={{ background: '#22c55e', color: 'white', border: 'none', borderRadius: 7, padding: '7px 16px', fontWeight: 600, cursor: 'pointer' }}
                        onClick={() => setStatus(selected.id, 'in_progress')}>▶ Start</button>
                      <button style={{ background: 'rgba(255,255,255,0.15)', color: 'white', border: '1px solid rgba(255,255,255,0.3)', borderRadius: 7, padding: '7px 14px', cursor: 'pointer' }}
                        onClick={() => startCheckout(selected)}>🧾 Checkout</button>
                      <button style={{ background: 'rgba(255,255,255,0.15)', color: 'white', border: '1px solid rgba(255,255,255,0.3)', borderRadius: 7, padding: '7px 14px', cursor: 'pointer' }}
                        onClick={() => setStatus(selected.id, 'no_show')}>👻 No-show</button>
                      <button style={{ background: '#ef4444', color: 'white', border: 'none', borderRadius: 7, padding: '7px 14px', cursor: 'pointer' }}
                        onClick={() => setStatus(selected.id, 'cancelled')}>✕ Cancel</button>
                    </>
                  )}
                  {selected.status === 'in_progress' && (
                    <button style={{ background: 'var(--gold)', color: 'var(--navy)', border: 'none', borderRadius: 7, padding: '7px 18px', fontWeight: 700, cursor: 'pointer' }}
                      onClick={() => startCheckout(selected)}>🧾 Checkout</button>
                  )}
                  <button onClick={() => setSelected(null)} style={{ background: 'transparent', border: '1px solid rgba(255,255,255,0.3)', color: 'white', borderRadius: 7, padding: '7px 12px', cursor: 'pointer' }}>✕</button>
                </div>
              </div>
            )}
          </div>
        )
      )}

      {/* ── List view ─────────────────────────────────────────────────────── */}
      {!loading && view === 'list' && (
        <div style={{ flex: 1, overflowY: 'auto', WebkitOverflowScrolling: 'touch' }}>
          {[
            { key: 'in_progress', title: '▶ In Progress' },
            { key: 'booked',      title: '📋 Upcoming'   },
            { key: 'completed',   title: '✅ Completed'   },
            { key: 'other',       title: '❌ Cancelled / No-show' },
          ].map(section => grouped[section.key].length > 0 && (
            <section key={section.key} className="col">
              <h3 style={{ margin: '12px 0 4px', fontSize: 15 }}>{section.title} ({grouped[section.key].length})</h3>
              <div className="col" style={{ gap: 8 }}>
                {grouped[section.key].map(a => (
                  <div key={a.id} className="card" style={{ padding: isMobile ? 12 : 12 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, alignItems: 'flex-start' }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 700, fontSize: 14 }}>
                          {fmtTime(a.starts_at)} – {fmtTime(a.ends_at)}
                        </div>
                        <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--text)', marginTop: 1 }}>
                          {a.source === 'block' ? '🚫 Blocked time' : (a.client_name || 'Walk-in')}
                        </div>
                        <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>
                          {a.source === 'block' ? (a.notes || 'No reason given') : a.treatment_name}
                          {a.therapist_name && ` · ${a.therapist_name}`}
                          {a.source !== 'block' && a.room_name && ` · ${a.room_name}`}
                        </div>
                        {/* Tap-to-call in list view */}
                        {a.client_phone && (
                          <a href={`tel:${a.client_phone}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, marginTop: 4, color: '#16a34a', fontSize: 13, fontWeight: 600, textDecoration: 'none' }}>
                            📞 {a.client_phone}
                          </a>
                        )}
                        <MarketplacePayBadge appt={a} style={{ marginTop: 6, padding: '4px 8px', fontSize: 12 }} />
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-end' }}>
                        {a.source === 'block'
                          ? <span style={{ background: '#e5e7eb', color: '#1f2937', borderRadius: 12, padding: '2px 10px', fontSize: 12, fontWeight: 700 }}>blocked</span>
                          : <span className={`status-pill status-${a.status}`}>{a.status.replace('_', ' ')}</span>}
                        {a.source === 'block' && a.status === 'booked' && (
                          <button style={{ minHeight: isMobile ? 44 : 34, background: '#fee2e2', color: '#991b1b', border: '1px solid #fca5a5' }} onClick={() => removeBlock(a.id)}>🗑 Remove</button>
                        )}
                        {a.source !== 'block' && a.status === 'booked' && (
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                            <button style={{ minHeight: isMobile ? 44 : 34 }} onClick={() => setStatus(a.id, 'in_progress')}>Start</button>
                            <button style={{ minHeight: isMobile ? 44 : 34 }} onClick={() => setStatus(a.id, 'no_show')}>No-show</button>
                            <button style={{ minHeight: isMobile ? 44 : 34 }} onClick={() => setStatus(a.id, 'cancelled')}>Cancel</button>
                            <button className="primary" style={{ minHeight: isMobile ? 44 : 34 }} onClick={() => startCheckout(a)}>Checkout</button>
                          </div>
                        )}
                        {a.status === 'in_progress' && (
                          <button className="gold" style={{ minHeight: isMobile ? 44 : 34, fontWeight: 700 }} onClick={() => startCheckout(a)}>🧾 Checkout</button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))}
          {appointments.length === 0 && (
            <div className="card" style={{ textAlign: 'center', padding: 40 }}>
              <div className="muted">No appointments for this date.</div>
              <button className="primary" onClick={() => setModal({})} disabled={pastLocked} style={{ marginTop: 12 }}>+ Book the first one</button>
            </div>
          )}
        </div>
      )}

      {/* ── Mobile action sheet (slides up on appointment tap) ─────────────── */}
      {blockMode && !moveFor && (
        <div style={{ position: 'fixed', left: '50%', transform: 'translateX(-50%)', top: 60, zIndex: 9500, background: '#1f2937', color: 'white', borderRadius: 999, padding: '10px 18px', fontWeight: 800, fontSize: 14, boxShadow: '0 8px 24px rgba(0,0,0,0.3)', display: 'flex', gap: 12, alignItems: 'center', maxWidth: '92vw' }}>
          <span>🚫 Drag over the timetable to block time</span>
          <button onClick={() => setBlockModal({})} style={{ background: 'rgba(255,255,255,0.15)', color: 'white', border: '1px solid rgba(255,255,255,0.4)', borderRadius: 999, padding: '6px 12px', minHeight: 32, fontWeight: 700 }}>Type it instead</button>
          <button onClick={() => setBlockMode(false)} style={{ background: 'white', color: '#1f2937', border: 'none', borderRadius: 999, padding: '6px 12px', minHeight: 32, fontWeight: 700 }}>Done</button>
        </div>
      )}
      {pastLocked && (
        <div style={{ background: '#fef3c7', border: '1px solid #f59e0b', color: '#92400e', borderRadius: 8, padding: '6px 12px', fontSize: 13, fontWeight: 600, margin: '0 0 8px' }}>
          🔒 {date} is in the past — read-only for your role. Ask a manager or the owner to change past records.
        </div>
      )}
      {moveFor && (
        <div style={{ position: 'fixed', left: '50%', transform: 'translateX(-50%)', top: 60, zIndex: 9500, background: 'var(--gold)', color: 'var(--navy)', borderRadius: 999, padding: '10px 18px', fontWeight: 800, fontSize: 14, boxShadow: '0 8px 24px rgba(13,27,62,0.3)', display: 'flex', gap: 12, alignItems: 'center', maxWidth: '92vw' }}>
          <span>↔ Tap where to move <strong>{moveFor.client_name || 'this booking'}</strong> ({fmtTime(moveFor.starts_at)})</span>
          <button onClick={() => setMoveFor(null)} style={{ background: 'var(--navy)', color: 'white', border: 'none', borderRadius: 999, padding: '6px 12px', minHeight: 32, fontWeight: 700 }}>Cancel</button>
        </div>
      )}
      {extendFor && (
        <ExtendModal appt={extendFor} onClose={() => setExtendFor(null)}
          onDone={(r) => { load(); toast(r?.mode === 'handover' ? '✓ Extended — hand-over booked' : `✓ Extended +${r?.minutes} min`); }} />
      )}
      {selected && isMobile && !pastLocked && (
        <MobileActionSheet
          appt={selected}
          therapists={allTherapists}
          onClose={() => setSelected(null)}
          onEdit={appt => setModal({ appointment: appt })}
          onStatus={setStatus}
          onExtend={setExtendFor}
          onMoveRequest={(a) => { setMoveFor(a); setSelected(null); }}
          onCheckout={startCheckout}
          onSwapRequest={appt => setSwapFor(appt)}
          onRemoveBlock={removeBlock}
        />
      )}

      {/* ── New/edit appointment modal ──────────────────────────────────────── */}
      {modal !== null && (
        <NewAppointmentModal
          appointment={modal.appointment || null}
          defaultDate={date}
          defaultTherapistId={modal.therapistId || null}
          defaultStartsAt={modal.time || null}
          onClose={() => setModal(null)}
          onSaved={() => { setModal(null); setSelected(null); load(); }}
          onBlockInstead={!modal.appointment ? () => {
            // SPA-BLOCK-EASY-001 — escape hatch from the full form: carry the
            // tapped slot's therapist + time over to the mini block modal.
            setBlockModal({ therapistId: modal.therapistId || null, time: modal.time || null });
            setModal(null);
          } : undefined}
        />
      )}

      {/* SPA-BLOCK-EASY-001 — one-tap time block */}
      {blockModal !== null && (
        <BlockTimeModal
          therapists={orderedTherapistColumns}
          defaultTherapistId={blockModal.therapistId || null}
          defaultDate={date}
          defaultTime={blockModal.time || null}
          defaultDuration={blockModal.minutes || null}
          onClose={() => setBlockModal(null)}
          onSaved={() => { setBlockModal(null); load(); }}
        />
      )}

      {/* SPA-TURN-ORDER — set today's column order ─────────────────────── */}
      {showTurnModal && (
        <TurnOrderModal
          date={date}
          therapists={orderedTherapistColumns.filter(t => !t.isOff)}
          currentOrder={turnOrderToday}
          onClose={() => setShowTurnModal(false)}
          onSaved={() => { setShowTurnModal(false); refreshRota(month); }}
        />
      )}

      {/* SPA-TOUCH-001 — tap-to-swap picker (touch-safe replacement for the
          drag-to-swap gesture, which HTML5 never fires on touch screens) ── */}
      {swapFor && (
        <SwapPickerModal
          appt={swapFor}
          candidates={appointments.filter(a =>
            a.id !== swapFor.id && !['completed', 'cancelled', 'no_show'].includes(a.status))}
          onClose={() => setSwapFor(null)}
          onPick={async (target) => {
            try {
              await api.post('/appointments/swap', { id_a: swapFor.id, id_b: target.id });
              setSwapFor(null);
              setSelected(null);
              load();
            } catch (e) {
              alert(e.message || 'Swap failed');
            }
          }}
        />
      )}
    </div>
  );
}

// SPA-TURN-ORDER — modal for the receptionist to drag therapists into
// the day's working order. Saves to the server so all tablets see it
// (unlike the per-tablet drag-on-column-header behaviour, which stays
// as a one-off override).
// SPA-TOUCH-001 — tap-to-swap picker. The only swap gesture used to be HTML5
// drag-and-drop, which never fires on touch screens (dead on Android, long-
// press-flaky on iPad) — so tablets/phones simply could not swap therapists.
// This modal lists today's other active bookings; tapping one fires the same
// /appointments/swap endpoint the desktop drag uses. Rows are ≥56px targets.
function SwapPickerModal({ appt, candidates, onClose, onPick }) {
  const [busy, setBusy] = useState(false);
  const sorted = candidates.slice().sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
  return (
    <div className="modal-backdrop" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ maxWidth: 460 }} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <h3 style={{ margin: 0 }}>⇄ Swap therapist</h3>
          <button onClick={onClose} aria-label="Close" style={{ background: 'transparent', border: 'none', fontSize: 20, cursor: 'pointer', color: 'var(--muted)', minWidth: 44, minHeight: 44 }}>✕</button>
        </div>
        <p className="muted" style={{ fontSize: 13, margin: '0 0 12px' }}>
          Swapping <strong>{appt.client_name || 'Walk-in'}</strong> ({fmtTime(appt.starts_at)}
          {appt.therapist_name ? ` · ${appt.therapist_name}` : ''}).
          Tap the booking to swap with — both keep their time slot, the therapists change over.
        </p>
        <div className="col" style={{ gap: 6, maxHeight: '55vh', overflowY: 'auto' }}>
          {sorted.length === 0 && (
            <div className="muted" style={{ padding: '14px 4px' }}>
              No other active bookings today to swap with.
            </div>
          )}
          {sorted.map(a => (
            <button
              key={a.id}
              disabled={busy}
              onClick={async () => {
                if (busy) return;
                setBusy(true);
                try { await onPick(a); } finally { setBusy(false); }
              }}
              style={{
                display: 'flex', alignItems: 'center', gap: 10, width: '100%',
                minHeight: 56, padding: '10px 12px', textAlign: 'left',
                background: 'white', border: '1px solid var(--border)',
                borderRadius: 10, cursor: 'pointer', opacity: busy ? 0.6 : 1,
              }}>
              <span style={{ fontWeight: 700, color: 'var(--navy)', minWidth: 52 }}>{fmtTime(a.starts_at)}</span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: 'block', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {a.client_name || 'Walk-in'}
                </span>
                <span className="muted" style={{ display: 'block', fontSize: 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {a.treatment_name || '—'}
                </span>
              </span>
              {a.therapist_name && (
                <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--gold)', whiteSpace: 'nowrap' }}>👤 {a.therapist_name}</span>
              )}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function TurnOrderModal({ date, therapists, currentOrder, onClose, onSaved }) {
  const initial = currentOrder && currentOrder.length > 0
    ? [
        // Start with previously-saved order, drop anyone no longer in the list.
        ...currentOrder.filter(id => therapists.some(t => t.id === id)),
        // Then any new therapists not yet ordered, alphabetical.
        ...therapists.filter(t => !currentOrder.includes(t.id)).sort((a,b) => a.name.localeCompare(b.name)).map(t => t.id),
      ]
    : therapists.map(t => t.id);

  const [order, setOrder] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dragSrc, setDragSrc] = useState(null);

  const byId = Object.fromEntries(therapists.map(t => [t.id, t]));

  function reorder(from, to) {
    setOrder(o => {
      const next = o.slice();
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  }
  function moveUp(i) { if (i > 0) reorder(i, i - 1); }
  function moveDown(i) { if (i < order.length - 1) reorder(i, i + 1); }

  async function save() {
    setBusy(true); setError('');
    try {
      await api.put('/therapists/turn-order', { date, order });
      onSaved && onSaved();
    } catch (e) {
      setError(e.message || 'Failed to save order');
    } finally { setBusy(false); }
  }
  async function clearAll() {
    if (!confirm('Reset today\'s order to alphabetical?')) return;
    setBusy(true); setError('');
    try {
      await api.del(`/therapists/turn-order?date=${date}`);
      onSaved && onSaved();
    } catch (e) {
      setError(e.message || 'Failed to clear');
    } finally { setBusy(false); }
  }

  return (
    <div className="modal-backdrop" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ maxWidth: 420 }} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <h3 style={{ margin: 0 }}>🔢 Turn order — {date}</h3>
          <button onClick={onClose} style={{ background: 'transparent', border: 'none', fontSize: 20, cursor: 'pointer', color: 'var(--muted)' }}>✕</button>
        </div>
        <p className="muted" style={{ fontSize: 13, margin: '0 0 12px' }}>
          Drag — or use the arrows — to set who takes which turn today.
          The first therapist gets column 1 on the timeline; new walk-ins go to whoever's next in line.
        </p>

        <div className="col" style={{ gap: 6, marginBottom: 12 }}>
          {order.length === 0 && <div className="muted">No therapists working today.</div>}
          {order.map((tid, i) => {
            const t = byId[tid];
            if (!t) return null;
            const isDragOver = dragSrc !== null && dragSrc !== i;
            return (
              <div
                key={tid}
                draggable
                onDragStart={() => setDragSrc(i)}
                onDragOver={e => { e.preventDefault(); }}
                onDrop={e => {
                  e.preventDefault();
                  if (dragSrc !== null && dragSrc !== i) reorder(dragSrc, i);
                  setDragSrc(null);
                }}
                onDragEnd={() => setDragSrc(null)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 10,
                  padding: '10px 12px',
                  background: dragSrc === i ? '#fdf6ec' : isDragOver ? '#f3f4f6' : 'white',
                  border: '1px solid var(--border)',
                  borderRadius: 8,
                  cursor: 'grab',
                }}
              >
                <span style={{ color: 'var(--gold)', fontWeight: 800, fontSize: 16, minWidth: 24, textAlign: 'right' }}>{i + 1}.</span>
                <span style={{ color: 'var(--muted)', fontSize: 14 }}>⠿</span>
                <span style={{ flex: 1, fontWeight: 600 }}>{t.name}</span>
                {/* SPA-TOUCH-001 — HTML5 drag doesn't fire on touch screens, so on
                    tablets/phones these arrows ARE the reorder control. 44px min
                    hit area per Apple/Google touch guidelines (was ~24px). */}
                <button onClick={() => moveUp(i)}   disabled={i === 0}                   aria-label={`Move ${t.name} up`}   style={{ minWidth: 44, minHeight: 44, padding: 0, fontSize: 17 }}>↑</button>
                <button onClick={() => moveDown(i)} disabled={i === order.length - 1}    aria-label={`Move ${t.name} down`} style={{ minWidth: 44, minHeight: 44, padding: 0, fontSize: 17 }}>↓</button>
              </div>
            );
          })}
        </div>

        {error && <div style={{ color: 'var(--danger)', fontSize: 13, marginBottom: 8 }}>{error}</div>}

        <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
          <button onClick={clearAll} disabled={busy} style={{ fontSize: 12 }}>↻ Reset to alphabetical</button>
          <div className="row" style={{ gap: 6 }}>
            <button onClick={onClose} disabled={busy}>Cancel</button>
            <button className="primary" onClick={save} disabled={busy || order.length === 0}>
              {busy ? 'Saving…' : 'Save order'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
