import React, { useEffect, useState, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { can } from '../permissions.js'; // SPA-RBAC-001
import { toast } from '../toast.js';
import QrScanModal from '../components/QrScanModal.jsx'; // SPA-VOUCHER-QR-001
import MarketplacePayBadge from '../components/MarketplacePayBadge.jsx'; // SPA-TREATWELL-PREPAID-001

function fmtMoney(n) { return `£${Number(n || 0).toFixed(2)}`; }

export default function CheckoutScreen() {
  const { appointmentId } = useParams();
  const navigate = useNavigate();

  const [appt, setAppt]         = useState(null);
  const [bill, setBill]         = useState(null);
  const [tip, setTip]           = useState(0);
  const [tipSuggestions, setTipSuggestions] = useState([10, 12.5, 15]);
  const [busy, setBusy]         = useState(false);
  const [error, setError]       = useState('');
  const [voucherCode, setVoucherCode] = useState('');
  const [voucherLookup, setVoucherLookup] = useState(null);   // { voucher } or null
  const [voucherError, setVoucherError]   = useState('');
  const [showVoucher, setShowVoucher]     = useState(false);
  const [extVoucherAmt, setExtVoucherAmt] = useState('');  // external (pre-SiamEPOS) voucher amount
  const [scanVoucher, setScanVoucher]     = useState(false);  // SPA-VOUCHER-QR-001 camera open
  const [showSplit, setShowSplit]         = useState(false);
  const [showDiscount, setShowDiscount]   = useState(false);
  const [discountReason, setDiscountReason] = useState('');
  // Local draft for the custom discount amount input — committed on blur
  // so we don't fire a save on every keystroke.
  const [discountDraft, setDiscountDraft] = useState('');
  const [showLegacy, setShowLegacy]       = useState(false);
  const [legacyAmount, setLegacyAmount]   = useState('');
  const [showTreatwell, setShowTreatwell] = useState(false);
  const [treatwellAmount, setTreatwellAmount] = useState('');
  // SPA-FRESHA-TENDER — which marketplace the shared amount panel / one-tap
  // close is acting for. Treatwell and Fresha behave identically (till takes
  // £0 on a full prepay; a deposit becomes a "<Name> paid −£X" discount) —
  // they differ only in the name on the button and in reports.
  const [mktMethod, setMktMethod] = useState('treatwell');
  // "Already paid / external" — customer paid outside SiamEPOS (a pre-install
  // voucher, or an online/card payment taken before this system). Records a
  // free-text reference and closes the bill without moving money through us.
  const [showExternal, setShowExternal] = useState(false);
  const [externalRef, setExternalRef]   = useState('');
  // SPA-BILL-ITEMS — add-a-line state (retail product / add-on / extra)
  const [showAddItem, setShowAddItem] = useState(false);
  const [newItem, setNewItem] = useState({ kind: 'retail', name: '', price: '', qty: 1 });

  // SPA-LOYALTY-001 — loyalty status for the checkout banner. Loaded with
  // counting_current_visit=1 so THIS visit counts toward the ladder (the
  // classic "10th visit free" applies to the visit being paid right now).
  const [loyalty, setLoyalty] = useState(null);
  const [loyaltyBusy, setLoyaltyBusy] = useState(false);
  const [loyaltyMsg, setLoyaltyMsg] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      // Local-time date so the query matches what the operator sees
      // on the timeline (toISOString returns UTC).
      const td = new Date();
      const todayStr = `${td.getFullYear()}-${String(td.getMonth()+1).padStart(2,'0')}-${String(td.getDate()).padStart(2,'0')}`;
      const list = await api.get(`/appointments?date=${todayStr}`);
      // Look up by appointment_id across a wider window if not found today.
      let a = list.appointments.find((x) => x.id === Number(appointmentId));
      if (!a) {
        const wide = await api.get(`/appointments?from=2000-01-01&to=2100-01-01&`);
        a = wide.appointments.find((x) => x.id === Number(appointmentId));
      }
      setAppt(a);

      // Make sure the bill exists (idempotent).
      const r = await api.post('/bills', { appointment_id: Number(appointmentId) });
      setBill(r.bill);
      setTip(Number(r.bill.tip || 0));
      // Seed local discount state from the persisted bill so editing the
      // amount or reason never silently wipes what was already saved.
      setDiscountReason(r.bill.discount_reason || '');
      setDiscountDraft(r.bill.discount ? String(Number(r.bill.discount).toFixed(2)) : '');

      const s = await api.get('/settings');
      if (s.settings.tip_suggestions) {
        setTipSuggestions(
          s.settings.tip_suggestions.split(',').map((x) => Number(x)).filter((x) => !Number.isNaN(x)),
        );
      }

      // SPA-LOYALTY-001 — loyalty progress for the banner (named clients on
      // direct bookings only; the server owns the rules). Non-fatal.
      if (a?.client_id && !['treatwell', 'fresha'].includes(String(a.source || '').toLowerCase())) {
        try {
          const ls = await api.get(`/loyalty/status?client_id=${a.client_id}&counting_current_visit=1`);
          setLoyalty(ls && ls.enabled ? ls : null);
        } catch { /* loyalty off / older server — no banner */ }
      } else {
        setLoyalty(null);
      }
    } catch (e) { setError(e.message); }
  }, [appointmentId]);

  useEffect(() => { load(); }, [load]);

  async function saveTip(value) {
    setTip(value);
    try {
      const r = await api.put(`/bills/${bill.id}/tip`, { tip: value });
      setBill(r.bill);
    } catch (e) { setError(e.message); }
  }

  async function saveDiscount(amount, reason) {
    try {
      const r = await api.put(`/bills/${bill.id}/discount`, { discount: amount, reason });
      setBill(r.bill);
      setDiscountReason(reason || '');
      setDiscountDraft(amount ? String(Number(amount).toFixed(2)) : '');
    } catch (e) { setError(e.message); }
  }

  // SPA-BILL-ITEMS — add / remove line items (retail products, add-ons).
  async function addItem() {
    const price = Number(newItem.price);
    if (!newItem.name.trim()) { setError('Enter an item name'); return; }
    if (!isFinite(price) || price < 0) { setError('Enter a valid price'); return; }
    setBusy(true); setError('');
    try {
      const r = await api.post(`/bills/${bill.id}/items`, {
        kind: newItem.kind, name: newItem.name.trim(),
        quantity: Number(newItem.qty) || 1, unit_price: price,
      });
      setBill(r.bill);
      setNewItem({ kind: 'retail', name: '', price: '', qty: 1 });
      setShowAddItem(false);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  async function removeItem(itemId) {
    setBusy(true); setError('');
    try { const r = await api.del(`/bills/${bill.id}/items/${itemId}`); setBill(r.bill); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  // SPA-BILL-ITEMS — reverse a paid bill (admin/manager). Stripe-refunds an
  // online deposit if there was one; reopens the appointment.
  async function refundBill() {
    if (!window.confirm(`Refund this ${fmtMoney(bill.total)} bill? The appointment reopens so it can be re-rung or cancelled.`)) return;
    setBusy(true); setError('');
    try {
      await api.post(`/bills/${bill.id}/refund`, {});
      navigate('/', { replace: true });
    } catch (e) { setError(e.message); setBusy(false); }
  }

  // Confirm-before-close wrapper for the single-tap payment buttons.
  // The Split / Voucher / Treatwell-partial paths already have inline
  // confirmation in their own panels/modals — this just gates the
  // "Cash", "Card" and one-tap Treatwell-full-prepay buttons.
  function payConfirm(method, label) {
    const mktName = { treatwell: 'Treatwell', fresha: 'Fresha' }[method];
    const amountText = mktName
      ? (appt.treatwell_payment_type === 'full'
          ? `close this bill? Nothing to take at the till — ${fmtMoney(mktPrepaid || total)} was paid on ${mktName}.`
          // SPA-TREATWELL-PREPAID-002 — not confirmed as prepaid: make staff check first.
          : `close this bill as paid by ${label}?\n\n⚠️ ${mktName}'s email did NOT confirm this booking is prepaid. Only press OK if ${mktName} Connect shows it as PREPAID — if it says Unpaid, press Cancel and collect ${fmtMoney(balance)} by Cash or Card.`)
      // SPA-ONLINE-PREPAID-DUE-001 — paid in full on the shop's own website:
      // never say "take £0.00 by CASH" (Highbury 30 Nov took £65 cash twice).
      : onlinePaidInFull
        ? `close this bill? Nothing to take at the till — ${fmtMoney(depositPaid)} was paid online when they booked.\n\nIf the customer has handed you money, give it back.`
      : method === 'bank_transfer'
        ? `record ${fmtMoney(balance)} paid by BANK TRANSFER and close this bill?\n\nOnly press OK once the money has arrived in the shop's bank account.`
        : `take ${fmtMoney(balance)} by ${label} and close this bill?${mktPrepaid > 0 ? ` (${fmtMoney(mktPrepaid)} already paid on ${mktLabel})` : ''}${depositPaid > 0 ? ` (${fmtMoney(depositPaid)} already paid online)` : ''}`;
    if (!confirm(`Confirm: ${amountText}`)) return;
    pay(method);
  }

  // Guard for % preset buttons — if the existing discount already includes
  // a partial Treatwell or voucher payment, replacing it would lose that
  // record. Warn the operator and require confirmation.
  function applyPercentDiscount(amount, label) {
    const existingReason = bill.discount_reason || '';
    const hasPartialPayment = existingReason.includes('Treatwell paid') || existingReason.includes('Fresha paid') || existingReason.includes('Voucher ');
    if (hasPartialPayment && Number(bill.discount || 0) > 0) {
      if (!window.confirm(
        `The current discount includes a partial payment (${existingReason}).\n\n` +
        `Applying ${label} will REPLACE it — the Treatwell/voucher portion will still be recorded ` +
        `in the bill history but the discount line will change.\n\nContinue?`,
      )) return;
    }
    saveDiscount(amount, label);
  }

  // SPA-LOYALTY-001 — one-tap reward at checkout. Records the redemption and
  // (when the tier has a £ value) applies it to this bill as a discount, then
  // reloads so the total reflects it.
  async function applyLoyaltyReward(tier) {
    setLoyaltyBusy(true); setLoyaltyMsg('');
    try {
      const r = await api.post('/loyalty/redeem', {
        client_id: appt.client_id,
        tier_visit: tier.at_visit,
        bill_id: bill.id,
        counting_current_visit: true,
      });
      setLoyaltyMsg(r.discount_applied != null
        ? `⭐ ${tier.reward} applied — £${Number(tier.value).toFixed(2)} off this bill.`
        : `⭐ ${tier.reward} recorded — honour it on this visit.`);
      await load();
    } catch (e) {
      setLoyaltyMsg(e.message || 'Could not redeem');
    } finally {
      setLoyaltyBusy(false);
    }
  }

  async function pay(method, extras = {}) {
    setBusy(true); setError('');
    try {
      await api.post(`/bills/${bill.id}/pay`, { method, ...extras });
      navigate('/', { replace: true });
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  // codeArg — SPA-VOUCHER-QR-001: a scanned code is looked up straight away,
  // before the voucherCode state update has landed.
  async function lookupVoucher(codeArg) {
    const code = String(typeof codeArg === 'string' ? codeArg : voucherCode).trim().toUpperCase();
    if (!code) return;
    setVoucherError('');
    try {
      const r = await api.get(`/vouchers/lookup?code=${encodeURIComponent(code)}`);
      if (r.voucher.status !== 'active') {
        setVoucherError(`Voucher is ${r.voucher.status}`);
        setVoucherLookup(null);
      } else {
        setVoucherLookup(r);
        setVoucherError('');
      }
    } catch (e) {
      setVoucherError(e.message || 'Voucher not found');
      setVoucherLookup(null);
    }
  }

  async function payWithVoucher(customAmount) {
    if (!voucherLookup) return;
    const v = voucherLookup.voucher;
    setBusy(true); setError('');
    try {
      if (v.voucher_type === 'sessions') {
        // Session voucher — one session consumed per redemption.
        // Server validates treatment match (or same-duration treatment).
        //
        // SPA-VOUCHER-UPGRADE-001 — duration mismatches are allowed after an
        // explicit confirm. Longer treatment: the session credits its £ value
        // and the operator collects the difference. Shorter: one full session
        // is used, bill closes (no change given).
        const sessionValue = Number(v.total_sessions) > 0
          ? +(Number(v.initial_value) / Number(v.total_sessions)).toFixed(2)
          : 0;
        const vDur = v.treatment_duration != null ? Number(v.treatment_duration) : null;
        const bDur = appt.duration_minutes  != null ? Number(appt.duration_minutes)  : null;
        const mismatch = v.treatment_id && Number(v.treatment_id) !== Number(appt.treatment_id)
          && vDur != null && bDur != null && vDur !== bDur;
        let acceptDifference = false;
        if (mismatch) {
          const msg = bDur > vDur
            ? `This voucher's session is ${vDur} min (worth ${fmtMoney(sessionValue)}) but this treatment is ${bDur} min.\n\nUse 1 session as a ${fmtMoney(sessionValue)} credit? ${fmtMoney(Math.max(0, balance - sessionValue))} will remain to pay by cash/card.`
            : `This treatment is only ${bDur} min but the voucher's sessions are ${vDur} min.\n\nUse 1 FULL ${vDur}-min session for it? No change is given.`;
          if (!confirm(msg)) { setBusy(false); return; }
          acceptDifference = true;
        }

        const redeemBody = {
          bill_id: bill.id,
          treatment_id: appt.treatment_id,
          notes: `Checkout for appointment #${appointmentId}`,
          ...(acceptDifference ? { accept_difference: true } : {}),
        };
        let r;
        try {
          r = await api.post(`/vouchers/${v.id}/redeem`, redeemBody);
        } catch (e) {
          // The server saw a mismatch we didn't predict (it compares the
          // treatments' menu durations). Re-confirm from ITS numbers and retry.
          if (e.data?.code !== 'duration_mismatch') throw e;
          const d = e.data;
          const msg = d.direction === 'longer'
            ? `This voucher's session is ${d.voucher_duration} min (worth ${fmtMoney(d.session_value)}) but this treatment is ${d.bill_duration} min.\n\nUse 1 session as a ${fmtMoney(d.session_value)} credit? ${fmtMoney(d.difference_due)} will remain to pay by cash/card.`
            : `This treatment is only ${d.bill_duration} min but the voucher's sessions are ${d.voucher_duration} min.\n\nUse 1 FULL ${d.voucher_duration}-min session for it? No change is given.`;
          if (!confirm(msg)) { setBusy(false); return; }
          r = await api.post(`/vouchers/${v.id}/redeem`, { ...redeemBody, accept_difference: true });
        }

        if (r.covers_bill === false) {
          // Value credit only — apply it as a discount (same pattern as a
          // partial monetary voucher) and keep the bill open so the operator
          // collects the difference by cash/card.
          const credit = Number(r.amount_used || 0);
          const newDiscount = +(Number(bill.discount || 0) + credit).toFixed(2);
          const newReason = [bill.discount_reason, `Voucher ${v.code} 1 session −£${credit.toFixed(2)}`].filter(Boolean).join(' + ');
          const resp = await api.put(`/bills/${bill.id}/discount`, { discount: newDiscount, reason: newReason });
          setBill(resp.bill);
          setShowVoucher(false);
          setVoucherCode(''); setVoucherLookup(null);
          setBusy(false);
          return;
        }
        await api.post(`/bills/${bill.id}/pay`, { method: 'voucher' });
        navigate('/', { replace: true });
        return;
      }

      // Monetary voucher — operator may specify a custom amount.
      // Cap at min(remaining, balance) — `balance` already nets off any
      // online deposit, so a £25-deposit + £60 bill only lets the voucher
      // cover the £35 still owed (was charging against the full £60).
      const cap = Math.min(Number(v.remaining_value), balance);
      const amountToUse = customAmount !== undefined
        ? +Math.min(cap, Math.max(0, Number(customAmount))).toFixed(2)
        : cap;
      // SPA-VOUCHER-ZERO-VALUE-001 — a voucher with no £ on it (a Comp "free /
      // discount" voucher made at £0). Nothing to deduct: mark it used against
      // this bill. The discount itself is whatever staff typed in Discount.
      if (Number(v.remaining_value) <= 0) {
        await api.post(`/vouchers/${v.id}/redeem`, {
          amount: 0,
          bill_id: bill.id,
          notes: `Checkout for appointment #${appointmentId} — discount voucher marked used`,
        });
        if (balance <= 0) {
          // Discounted to £0 (a free treatment) — the voucher closes the bill.
          await api.post(`/bills/${bill.id}/pay`, { method: 'voucher' });
          navigate('/', { replace: true });
          return;
        }
        // Money still to take: name the voucher on the discount line and
        // leave the bill open for Cash / Card.
        const tag = `Voucher ${v.code} used`;
        const newReason = String(bill.discount_reason || '').includes(tag)
          ? bill.discount_reason
          : [bill.discount_reason, tag].filter(Boolean).join(' + ');
        const r = await api.put(`/bills/${bill.id}/discount`, { discount: Number(bill.discount || 0), reason: newReason });
        setBill(r.bill);
        setShowVoucher(false);
        setVoucherCode(''); setVoucherLookup(null);
        setBusy(false);
        return;
      }
      if (amountToUse <= 0) { setError('Enter a positive amount'); setBusy(false); return; }

      await api.post(`/vouchers/${v.id}/redeem`, {
        amount: amountToUse,
        bill_id: bill.id,
        notes: `Checkout for appointment #${appointmentId}`,
      });

      if (Math.abs(amountToUse - balance) < 0.01) {
        // Full coverage — close the bill as voucher.
        await api.post(`/bills/${bill.id}/pay`, { method: 'voucher' });
        navigate('/', { replace: true });
      } else {
        // Partial — record the voucher slice as a discount so the
        // remaining balance is what the operator needs to collect.
        // Existing bill.discount can already coexist; we ADD the
        // voucher amount to whatever's there.
        const newDiscount = +(Number(bill.discount || 0) + amountToUse).toFixed(2);
        const newReason = [bill.discount_reason, `Voucher ${v.code} −£${amountToUse.toFixed(2)}`].filter(Boolean).join(' + ');
        const r = await api.put(`/bills/${bill.id}/discount`, { discount: newDiscount, reason: newReason });
        setBill(r.bill);
        setShowVoucher(false);
        setVoucherCode(''); setVoucherLookup(null);
        setBusy(false);
        // Operator picks Cash/Card/Split to close the remaining balance.
      }
    } catch (e) {
      setError(e.message || 'Voucher redemption failed');
      setBusy(false);
    }
  }

  // SPA-VOUCHER-ANYTREAT-001 — "use 1 session AND collect the balance".
  // For an any-treatment session voucher there is no duration to compare, so
  // the operator decides whether the session covers the whole bill or the
  // balance is still owed (e.g. Highbury's "session 90 mins" £26 upgrade
  // items). This path consumes the session WITHOUT closing or discounting the
  // bill — the operator then takes the balance by Cash/Card as normal.
  async function paySessionVoucherCollectBalance() {
    if (!voucherLookup) return;
    const v = voucherLookup.voucher;
    setBusy(true); setError('');
    try {
      const r = await api.post(`/vouchers/${v.id}/redeem`, {
        bill_id: bill.id,
        treatment_id: appt.treatment_id,
        collect_balance: true,
        notes: `Checkout for appointment #${appointmentId}`,
      });
      toast(`🎟 1 session used (${Number(r.sessions_remaining ?? 0)} left) — now collect ${fmtMoney(balance)} by Cash or Card`);
      setShowVoucher(false);
      setVoucherCode(''); setVoucherLookup(null);
      setBusy(false);
    } catch (e) {
      setError(e.message || 'Voucher redemption failed');
      setBusy(false);
    }
  }

  // SPA-EXT-VOUCHER — record a voucher the customer holds from BEFORE they
  // moved to SiamEPOS (no record in our system). The typed code is just stored
  // for the audit trail; no SiamEPOS voucher is decremented. Full coverage
  // closes the bill as 'voucher'; a partial amount is applied as a discount so
  // the operator collects the rest by cash/card.
  async function payExternalVoucher(customAmount) {
    const code = voucherCode.trim().toUpperCase();
    if (!code) return;
    setBusy(true); setError('');
    try {
      const amt = customAmount !== undefined
        ? +Math.min(balance, Math.max(0, Number(customAmount))).toFixed(2)
        : balance;
      if (amt <= 0) { setError('Enter a positive amount'); setBusy(false); return; }
      if (Math.abs(amt - balance) < 0.01) {
        await api.post(`/bills/${bill.id}/pay`, { method: 'voucher', external_voucher_code: code });
        navigate('/', { replace: true });
      } else {
        const newDiscount = +(Number(bill.discount || 0) + amt).toFixed(2);
        const newReason = [bill.discount_reason, `External voucher ${code} −£${amt.toFixed(2)}`].filter(Boolean).join(' + ');
        const r = await api.put(`/bills/${bill.id}/discount`, { discount: newDiscount, reason: newReason });
        setBill(r.bill); setShowVoucher(false); setVoucherCode(''); setVoucherLookup(null); setVoucherError(''); setBusy(false);
      }
    } catch (e) {
      setError(e.message || 'External voucher payment failed');
      setBusy(false);
    }
  }

  // "Already paid / external" — close the bill as settled outside SiamEPOS,
  // recording the reference the operator types. Works offline; excluded from
  // revenue (the money didn't come through us).
  async function payExternal() {
    const ref = externalRef.trim();
    if (!ref) { setError('Please enter a reference (voucher code, online payment ref, or note)'); return; }
    if (!confirm(`Close this bill as ALREADY PAID (external)?\nReference: ${ref}\nNo money is taken at the till.`)) return;
    setError('');
    pay('external', { external_voucher_code: ref });
  }

  if (error && !appt) return <div className="card" style={{ color: 'var(--danger)' }}>{error}</div>;
  if (!appt || !bill) return <div className="muted">Loading…</div>;

  const subtotal = Number(bill.subtotal || 0);
  const discount = Number(bill.discount || 0);
  const total = +Math.max(0, subtotal - discount + Number(tip || 0)).toFixed(2);
  // SPA-PAY-001 — any deposit the customer paid online via Stripe is
  // pre-credited. The operator only needs to collect `balance` at the
  // till; the backend auto-records the deposit portion in split_payments.
  const depositPaid = Number(appt.deposit_amount || 0);
  // SPA-TW-PREPAID-DUE-001 — paid IN FULL on Treatwell/Fresha: that money is
  // already the shop's (minus commission). The till collects only extras.
  const mktLabel = String(appt.source || '').toLowerCase() === 'fresha' ? 'Fresha' : 'Treatwell';
  const mktPrepaid = ['treatwell', 'fresha'].includes(String(appt.source || '').toLowerCase()) && appt.treatwell_payment_type === 'full'
    ? +Math.min(Math.max(0, Number(appt.price_at_booking || 0)), total).toFixed(2)
    : 0;
  const balance = +Math.max(0, total - depositPaid - mktPrepaid).toFixed(2);
  // SPA-ONLINE-PREPAID-DUE-001 — the website took the whole price when they
  // booked (deposit_model full_prepay). The till owes nothing: say so loudly.
  const onlinePaidInFull = depositPaid > 0 && balance <= 0.009;
  const paid = bill.payment_status === 'paid';

  return (
    <div style={{ maxWidth: 560, margin: '0 auto' }} className="col">
      <button onClick={() => navigate('/')} style={{ alignSelf: 'flex-start' }}>← Back</button>

      <div className="card col">
        <h2 style={{ margin: 0 }}>Checkout</h2>
        <div className="muted">
          {appt.client_name || 'Walk-in'} · {appt.treatment_name} ·{' '}
          {new Date(appt.starts_at).toLocaleString('en-GB')}
        </div>

        {/* SPA-LOYALTY-001 — the delight moment. Shows this visit's number,
            progress to the next reward, and a ONE-TAP apply when a reward is
            ready (this visit counts — classic "10th visit free"). */}
        {loyalty && (
          <div style={{ background: '#fdf6ec', border: '1px solid #e0c884', borderRadius: 10, padding: '10px 14px' }}>
            <div style={{ fontWeight: 700, color: '#1e3a6e' }}>
              ⭐ {appt.client_name ? `${appt.client_name.split(' ')[0]}'s` : 'This is'} visit #{loyalty.effective_visits}
              {loyalty.next_tier && (
                <span style={{ fontWeight: 400, color: '#6b5b3e' }}>
                  {' '}— {loyalty.visits_to_next} more for {loyalty.next_tier.reward}
                </span>
              )}
            </div>
            {!paid && (loyalty.available_rewards || []).map((t) => (
              <div key={t.at_visit} className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginTop: 8 }}>
                <span style={{ fontSize: 14 }}>🎁 <strong>{t.reward}</strong> is ready{t.value ? ` (worth £${Number(t.value).toFixed(2)})` : ''}</span>
                <button className="primary" disabled={loyaltyBusy} onClick={() => applyLoyaltyReward(t)}
                  style={{ padding: '6px 14px', fontSize: 13 }}>
                  {loyaltyBusy ? 'Applying…' : 'Apply reward'}
                </button>
              </div>
            ))}
            {loyaltyMsg && <div style={{ marginTop: 6, fontSize: 13, color: '#1e3a6e' }}>{loyaltyMsg}</div>}
          </div>
        )}

        <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
          {/* SPA-BILL-ITEMS — line items: treatment + any retail / add-ons */}
          {(bill.items && bill.items.length ? bill.items : [{ id: 'tx', kind: 'treatment', name: 'Treatment', quantity: 1, line_total: subtotal }]).map((it) => (
            <div key={it.id} className="row" style={{ justifyContent: 'space-between', marginTop: 4, alignItems: 'center' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {it.kind === 'retail' && <span title="Retail product" style={{ fontSize: 12 }}>🛍</span>}
                {it.kind === 'addon' && <span title="Add-on / upgrade" style={{ fontSize: 12 }}>➕</span>}
                {it.name}{Number(it.quantity) > 1 ? ` ×${it.quantity}` : ''}
                {!paid && it.kind !== 'treatment' && (
                  <button onClick={() => removeItem(it.id)} disabled={busy}
                    title="Remove"
                    style={{ fontSize: 12, padding: '0 6px', background: 'transparent', border: 'none', color: '#ef4444', cursor: 'pointer' }}>✕</button>
                )}
              </span>
              <span>{fmtMoney(it.line_total)}</span>
            </div>
          ))}
          {bill.items && bill.items.length > 1 && (
            <div className="row" style={{ justifyContent: 'space-between', marginTop: 6, paddingTop: 6, borderTop: '1px dashed var(--border)' }}>
              <span className="muted">Subtotal</span><span>{fmtMoney(subtotal)}</span>
            </div>
          )}
          {!paid && (showAddItem ? (
            <AddItemForm
              newItem={newItem} setNewItem={setNewItem} busy={busy}
              onAdd={addItem}
              onCancel={() => { setShowAddItem(false); setNewItem({ kind: 'retail', name: '', price: '', qty: 1 }); }}
            />
          ) : (
            <button onClick={() => setShowAddItem(true)}
              style={{ marginTop: 8, fontSize: 13, padding: '6px 12px', background: '#eef2ff', color: '#3730a3', border: '1px solid #c7d2fe' }}>
              ＋ Add product / add-on
            </button>
          ))}
          {discount > 0 && (
            <div className="row" style={{ justifyContent: 'space-between', marginTop: 6, color: '#ec4899' }}>
              <span>🏷 Discount{bill.discount_reason ? ` (${bill.discount_reason})` : ''}</span>
              <span>− {fmtMoney(discount)}</span>
            </div>
          )}
          <div className="row" style={{ justifyContent: 'space-between', marginTop: 6 }}>
            <span>Tip</span><span>{fmtMoney(tip)}</span>
          </div>
          <div className="row" style={{ justifyContent: 'space-between', marginTop: 10, fontWeight: 700, fontSize: 18 }}>
            <span>Total</span><span>{fmtMoney(total)}</span>
          </div>
          {depositPaid > 0 && (
            <div className="row" style={{ justifyContent: 'space-between', marginTop: 8, color: '#16a34a', fontSize: 14 }}>
              <span>💳 {onlinePaidInFull ? 'Paid online IN FULL' : 'Deposit paid online'} <span style={{ color: 'var(--muted, #64748b)', fontSize: 12 }}>(already in Stripe — collected when they booked)</span></span>
              <span>− {fmtMoney(depositPaid)}</span>
            </div>
          )}
          {/* SPA-TW-PREPAID-DUE-001 — the marketplace prepaid amount is already the shop's. */}
          {mktPrepaid > 0 && (
            <div className="row" style={{ justifyContent: 'space-between', marginTop: 8, color: '#16a34a', fontSize: 14 }}>
              <span>🌐 Paid on {mktLabel} <span style={{ color: 'var(--muted, #64748b)', fontSize: 12 }}>(prepaid when they booked — {mktLabel} pays you minus commission)</span></span>
              <span>− {fmtMoney(mktPrepaid)}</span>
            </div>
          )}
          {(depositPaid > 0 || mktPrepaid > 0) && (
            <div className="row" style={{ justifyContent: 'space-between', marginTop: 10, fontWeight: 700, fontSize: 20, borderRadius: 8, padding: '10px 14px',
              background: balance > 0 ? '#fdf6ec' : '#dcfce7', border: balance > 0 ? '1px solid #e0c884' : '1px solid #86efac', color: balance > 0 ? '#1e3a6e' : '#14532d' }}>
              <span>To pay at till</span><span>{fmtMoney(balance)}</span>
            </div>
          )}
        </div>

        {!paid && (
          <>
            <div>
              <label>Tip</label>
              <div className="row" style={{ flexWrap: 'wrap' }}>
                {tipSuggestions.map((p) => {
                  const amount = +(subtotal * p / 100).toFixed(2);
                  return (
                    <button key={p} onClick={() => saveTip(amount)}>
                      {p}% ({fmtMoney(amount)})
                    </button>
                  );
                })}
                <button onClick={() => saveTip(0)}>No tip</button>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  placeholder="Custom"
                  value={tip || ''}
                  /* Update the displayed total live, but only persist on blur
                     — saving on every keystroke fired a PUT per digit and
                     let an out-of-order response overwrite the final value. */
                  onChange={(e) => setTip(Number(e.target.value) || 0)}
                  onBlur={(e) => saveTip(Number(e.target.value) || 0)}
                  style={{ width: 100 }}
                />
              </div>
            </div>

            {/* SPA-DISCOUNT — receptionist-applied whole-bill discount.
                Quick-percentage buttons + custom £ + reason note.
                Amount input commits on blur so we don't hammer the API
                on every keystroke. % buttons warn if a partial Treatwell
                or voucher payment is already recorded as a discount. */}
            {/* SPA-RBAC-001 — discount controls only for roles the owner allows */}
            {can('discounts', 'edit') && (
            <div>
              <label>🏷 Discount</label>
              <div className="row" style={{ flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                {[10, 15, 20].map((p) => {
                  const amount = +(subtotal * p / 100).toFixed(2);
                  return (
                    <button
                      key={p}
                      onClick={() => applyPercentDiscount(amount, `${p}% off`)}
                      style={{ flex: '0 0 auto', padding: '8px 12px' }}
                    >
                      {p}% (−{fmtMoney(amount)})
                    </button>
                  );
                })}
                <input
                  type="number" step="0.5" min="0"
                  placeholder="Custom £"
                  value={discountDraft}
                  onChange={(e) => setDiscountDraft(e.target.value)}
                  onBlur={(e) => {
                    const val = Number(e.target.value) || 0;
                    if (Math.abs(val - discount) > 0.001) saveDiscount(val, discountReason);
                  }}
                  style={{ width: 90 }}
                />
                <input
                  type="text"
                  placeholder="Reason (e.g. Loyalty)"
                  value={discountReason}
                  onChange={(e) => setDiscountReason(e.target.value)}
                  onBlur={(e) => discount > 0 && saveDiscount(discount, e.target.value)}
                  style={{ flex: 1, minWidth: 130 }}
                />
                {discount > 0 && (
                  <button onClick={() => saveDiscount(0, null)} style={{ fontSize: 12, padding: '4px 10px' }}>✕ Clear</button>
                )}
              </div>
            </div>
            )}

            {/* SPA-ONLINE-PREPAID-DUE-001 — same one-tap close the Treatwell
                prepaid case has. Before this the screen said "Total £65" in
                bold with Cash right under it, and reception took £65 again. */}
            {onlinePaidInFull && (
              <div style={{ background: '#dcfce7', border: '2px solid #16a34a', borderRadius: 10, padding: '12px 14px' }}>
                <div style={{ fontWeight: 700, fontSize: 17, color: '#14532d' }}>✓ Already paid {fmtMoney(depositPaid)} online when they booked</div>
                <div style={{ fontSize: 13, color: '#166534', marginTop: 4 }}>Nothing to take at the till. Do not take cash or card for this treatment.</div>
                <button onClick={() => payConfirm('card', 'CARD')} disabled={busy}
                  style={{ marginTop: 10, width: '100%', padding: 14, background: '#16a34a', color: 'white', border: 'none', borderRadius: 8, fontWeight: 700, fontSize: 16 }}>
                  ✓ Close bill — nothing to take (paid online)
                </button>
              </div>
            )}

            <div>
              <label>Payment method</label>
              {/* Uniform grid so the six methods form neat rows on a phone
                  instead of a ragged flex-wrap. auto-fit → 3 per row at ~375px,
                  more on a wide screen. */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(96px, 1fr))', gap: 8 }}>
                {/* Order: Cash · Card · Bank transfer · Voucher · Treatwell · Fresha · Split · Already paid */}
                <button
                  onClick={() => payConfirm('cash', 'CASH')} disabled={busy}
                  style={{ flex: 1, padding: 14, minWidth: 80, background: '#ffedd5', color: '#9a3412', border: '1px solid #f97316', fontWeight: 600 }}
                >Cash</button>
                <button
                  onClick={() => payConfirm('card', 'CARD')} disabled={busy}
                  style={{ flex: 1, padding: 14, minWidth: 80, background: '#fce7f3', color: '#9d174d', border: '1px solid #ec4899', fontWeight: 600 }}
                >Card</button>
                {/* SPA-BANK-TRANSFER-001 — paid into the shop's bank account (no terminal, works offline). */}
                <button
                  onClick={() => payConfirm('bank_transfer', 'BANK TRANSFER')} disabled={busy}
                  title="Customer paid by bank transfer — check it has arrived in the shop's account first"
                  style={{ flex: 1, padding: 14, minWidth: 80, background: '#ecfccb', color: '#365314', border: '1px solid #4d7c0f', fontWeight: 600 }}
                >🏦 Bank transfer</button>
                <button
                  onClick={() => setShowVoucher(v => !v)} disabled={busy}
                  style={{ flex: 1, padding: 14, minWidth: 80, background: showVoucher ? '#16a34a' : '#dcfce7', color: showVoucher ? 'white' : '#14532d', border: '1px solid #16a34a', fontWeight: 600 }}
                >🎁 Voucher</button>
                <button
                  onClick={() => {
                    // Smart marketplace button (Treatwell / Fresha share it):
                    //  - Partial deposit booking → open the amount panel
                    //    so the receptionist can type how much the
                    //    marketplace paid and collect the rest at the till.
                    //  - Anything else (full prepay, no flag) → one tap
                    //    closes the bill as that method. No amount to type.
                    //    Bill total stays at full price — that's what the
                    //    marketplace settles to the spa minus commission.
                    //    The till collects £0.
                    setMktMethod('treatwell');
                    if (appt.treatwell_payment_type === 'unpaid') {
                      // SPA-TREATWELL-UNPAID-001 — repeat-customer bookings:
                      // Treatwell took NO money. The server refuses this close
                      // too; explain instead of firing a doomed request.
                      setError(`Treatwell has NOT collected payment for this booking — collect ${fmtMoney(balance)} by Cash or Card. (If Treatwell really has settled it, change the payment type on the appointment first.)`);
                    } else if (appt.treatwell_payment_type === 'partial') {
                      setShowTreatwell(true);
                      setTreatwellAmount(String(total.toFixed(2)));
                    } else if (mktPrepaid > 0 && balance > 0.009) {
                      // SPA-TW-PREPAID-DUE-001 — extras (products, tip) are till money.
                      setError(`Treatwell paid ${fmtMoney(mktPrepaid)} — ${fmtMoney(balance)} extra is still due. Take it by Cash or Card; the Treatwell part is credited automatically.`);
                    } else {
                      payConfirm('treatwell', 'TREATWELL');
                    }
                  }}
                  disabled={busy}
                  title={appt.treatwell_payment_type === 'unpaid'
                    ? 'Treatwell took NO money for this booking (repeat customer, pay at venue). Collect the full amount by Cash or Card instead.'
                    : appt.treatwell_payment_type === 'partial'
                    ? 'Customer paid Treatwell a deposit only. Tap to enter what Treatwell paid; the rest is due at the till.'
                    : 'Customer paid Treatwell in full. Tap once to close — the till takes £0, Treatwell settles to your account minus commission.'}
                  style={{ flex: 1, padding: 14, minWidth: 100, background: showTreatwell && mktMethod === 'treatwell' ? '#eab308' : '#fef9c3', color: showTreatwell && mktMethod === 'treatwell' ? 'white' : '#854d0e', border: '1px solid #eab308', fontWeight: 600 }}
                >🌐 Treatwell</button>
                <button
                  onClick={() => {
                    // SPA-FRESHA-TENDER — Fresha mirror of the Treatwell button.
                    setMktMethod('fresha');
                    if (appt.treatwell_payment_type === 'unpaid') {
                      setError(`Fresha has NOT collected payment for this booking — collect ${fmtMoney(balance)} by Cash or Card. (If Fresha really has settled it, change the payment type on the appointment first.)`);
                    } else if (appt.treatwell_payment_type === 'partial') {
                      setShowTreatwell(true);
                      setTreatwellAmount(String(total.toFixed(2)));
                    } else if (mktPrepaid > 0 && balance > 0.009) {
                      // SPA-TW-PREPAID-DUE-001 — extras (products, tip) are till money.
                      setError(`Fresha paid ${fmtMoney(mktPrepaid)} — ${fmtMoney(balance)} extra is still due. Take it by Cash or Card; the Fresha part is credited automatically.`);
                    } else {
                      payConfirm('fresha', 'FRESHA');
                    }
                  }}
                  disabled={busy}
                  title={appt.treatwell_payment_type === 'unpaid'
                    ? 'Fresha took NO money for this booking (pay at venue). Collect the full amount by Cash or Card instead.'
                    : appt.treatwell_payment_type === 'partial'
                    ? 'Customer paid Fresha a deposit only. Tap to enter what Fresha paid; the rest is due at the till.'
                    : 'Customer paid Fresha in full. Tap once to close — the till takes £0, Fresha settles to your account minus commission.'}
                  style={{ flex: 1, padding: 14, minWidth: 100, background: showTreatwell && mktMethod === 'fresha' ? '#0d9488' : '#ccfbf1', color: showTreatwell && mktMethod === 'fresha' ? 'white' : '#115e59', border: '1px solid #0d9488', fontWeight: 600 }}
                >💜 Fresha</button>
                <button
                  onClick={() => setShowSplit(true)} disabled={busy}
                  style={{ flex: 1, padding: 14, minWidth: 80, background: '#ede9fe', color: '#4c1d95', border: '1px solid #7c3aed', fontWeight: 600 }}
                >⇄ Split</button>
                <button
                  onClick={() => setShowExternal(v => !v)} disabled={busy}
                  title="Customer already paid outside SiamEPOS — a voucher sold or an online/card payment taken before this system. Records a reference and closes the bill; nothing is taken at the till."
                  style={{ flex: 1, padding: 14, minWidth: 100, background: showExternal ? '#475569' : '#e2e8f0', color: showExternal ? 'white' : '#334155', border: '1px solid #64748b', fontWeight: 600 }}
                >🧾 Already paid</button>
              </div>
              {showExternal && (
                <div className="col" style={{ marginTop: 10, background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: 8, padding: 12 }}>
                  <div style={{ fontWeight: 600, color: '#334155' }}>Already paid outside SiamEPOS</div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    For a voucher sold before this system, or an online/card payment already taken. Enter the code or reference; nothing is charged at the till.
                  </div>
                  <input
                    value={externalRef}
                    onChange={(e) => setExternalRef(e.target.value)}
                    placeholder="Voucher code / online ref / note"
                    style={{ marginTop: 4 }}
                  />
                  <button className="primary" onClick={payExternal} disabled={busy} style={{ marginTop: 8 }}>
                    {busy ? 'Saving…' : `Mark ${fmtMoney(balance)} as already paid & close`}
                  </button>
                </div>
              )}
              {['treatwell', 'fresha'].includes(appt.source) && !showTreatwell && (() => {
                // If the marketplace's portion is already recorded (as a full
                // payment or as a partial discount), don't prompt the operator to
                // tap again — the bill is either closed or the balance is already
                // adjusted.
                const mktName  = appt.source === 'fresha' ? 'Fresha' : 'Treatwell';
                const mktEmoji = appt.source === 'fresha' ? '💜' : '🌐';
                const mktAlreadyRecorded = bill.payment_method === appt.source
                  || (bill.discount_reason || '').includes(`${mktName} paid`);
                if (mktAlreadyRecorded) {
                  return (
                    <div className="muted" style={{ fontSize: 12, marginTop: 6, lineHeight: 1.5, background: '#dcfce7', border: '1px solid #86efac', borderRadius: 6, padding: '8px 12px', color: '#14532d' }}>
                      ✓ {mktName} payment recorded{bill.discount_reason ? ` (${bill.discount_reason})` : ''} — collect the remaining balance at the till.
                    </div>
                  );
                }
                if (appt.treatwell_payment_type === 'unpaid') {
                  // SPA-TREATWELL-UNPAID-001 — repeat-customer / pay-at-venue
                  // booking: the marketplace took NO money.
                  return (
                    <div style={{ fontSize: 13, marginTop: 6, lineHeight: 1.5, background: '#fee2e2', border: '1px solid #fca5a5', borderRadius: 6, padding: '8px 12px', color: '#991b1b', fontWeight: 600 }}>
                      {mktEmoji} This {mktName} booking is <strong>NOT paid</strong> — the customer pays here. Collect <strong>{fmtMoney(balance)}</strong> by Cash or Card.
                    </div>
                  );
                }
                if (appt.treatwell_payment_type === 'full' || !appt.treatwell_payment_type) {
                  // SPA-TREATWELL-PREPAID-001/002 — PREPAID (confirmed) or "check" (not confirmed).
                  return (
                    <div style={{ marginTop: 6 }}>
                      <MarketplacePayBadge appt={appt} amount={mktPrepaid || total} style={{ fontSize: 14, fontWeight: 500 }} />
                      <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                        {appt.treatwell_payment_type === 'full'
                          ? (balance > 0.009
                              ? <>Nothing to pay for the treatment. <strong>{fmtMoney(balance)}</strong> extra (products / tip) is due — take it by Cash or Card; the {mktName} part is credited automatically.</>
                              : <>Nothing to pay at the till.</>)
                          : <>Prepaid in {mktName} Connect → tap {mktEmoji} {mktName}. Unpaid → take Cash or Card.</>}
                      </div>
                      {/* SPA-TW-PREPAID-DUE-001 — one obvious button for the common case. */}
                      {appt.treatwell_payment_type === 'full' && balance <= 0.009 && (
                        <button onClick={() => payConfirm(appt.source, mktName.toUpperCase())} disabled={busy}
                          style={{ marginTop: 8, width: '100%', padding: 14, background: '#16a34a', color: 'white', border: 'none', borderRadius: 8, fontWeight: 700, fontSize: 16 }}>
                          ✓ Close bill — nothing to take (paid on {mktName})
                        </button>
                      )}
                    </div>
                  );
                }
                return (
                  <div className="muted" style={{ fontSize: 12, marginTop: 6, lineHeight: 1.5, background: '#fff7ed', border: '1px solid #fdba74', borderRadius: 6, padding: '8px 12px', color: '#9a3412' }}>
                    {mktEmoji} This appointment came from <strong>{mktName}</strong>{appt.treatwell_payment_type === 'partial' ? ' as a deposit booking' : ''}.
                    Tap {mktEmoji} {mktName} to record how much {mktName} paid — full closes the bill, partial leaves the balance to collect at the till.
                  </div>
                );
              })()}
              {/* SPA-TREATWELL-PARTIAL — editable amount panel.
                  Full prepay → close bill as method='treatwell'.
                  Partial deposit → record as discount with reason
                  "Treatwell paid £X", bill stays open for Cash/Card/Split. */}
              {showTreatwell && (
                <TreatwellPaymentPanel
                  total={total}
                  busy={busy}
                  marketplace={mktMethod === 'fresha' ? 'Fresha' : 'Treatwell'}
                  amount={treatwellAmount}
                  setAmount={setTreatwellAmount}
                  defaultsToPartial={appt.treatwell_payment_type === 'partial'}
                  onCancel={() => { setShowTreatwell(false); setTreatwellAmount(''); }}
                  onConfirm={async (amt) => {
                    const mktName = mktMethod === 'fresha' ? 'Fresha' : 'Treatwell';
                    if (Math.abs(amt - total) < 0.01) {
                      // Full marketplace payment — close bill as that method.
                      await pay(mktMethod);
                    } else {
                      // Partial — record as discount, leave bill open
                      const newDiscount = +(Number(bill.discount || 0) + amt).toFixed(2);
                      const newReason = [bill.discount_reason, `${mktName} paid −£${amt.toFixed(2)}`].filter(Boolean).join(' + ');
                      const r = await api.put(`/bills/${bill.id}/discount`, { discount: newDiscount, reason: newReason });
                      setBill(r.bill);
                      setShowTreatwell(false);
                      setTreatwellAmount('');
                    }
                  }}
                />
              )}
            </div>

            {/* Voucher redemption panel */}
            {showVoucher && (
              <div style={{ background: '#fffbeb', border: '1px solid var(--gold)', borderRadius: 10, padding: 14 }} className="col">
                <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 8, color: '#1e3a6e' }}>🎁 Redeem Gift Voucher</div>
                {/* Legacy-voucher escape hatch — supports partial
                    amounts too. Toggle to a small panel where the
                    operator enters £X. Full bill → close as voucher;
                    partial → record as discount + leave bill open. */}
                {!showLegacy ? (
                  <button
                    onClick={() => { setShowLegacy(true); setLegacyAmount(String(total.toFixed(2))); }}
                    disabled={busy}
                    style={{ alignSelf: 'flex-start', fontSize: 12, padding: '6px 12px', background: '#fef3c7', color: '#92400e', border: '1px solid #fcd34d', marginBottom: 8 }}
                    title="For vouchers from your previous EPOS — no code, just enter the amount the customer is using"
                  >
                    📜 No code — legacy voucher
                  </button>
                ) : (
                  <LegacyVoucherPanel
                    total={total}
                    busy={busy}
                    amount={legacyAmount}
                    setAmount={setLegacyAmount}
                    onCancel={() => { setShowLegacy(false); setLegacyAmount(''); }}
                    onConfirm={async (amt) => {
                      if (Math.abs(amt - total) < 0.01) {
                        if (!confirm(`Close this bill as paid by a legacy voucher (£${amt.toFixed(2)})?`)) return;
                        await pay('voucher');
                      } else {
                        // Partial — record as a discount, leave bill open
                        const newDiscount = +(Number(bill.discount || 0) + amt).toFixed(2);
                        const newReason = [bill.discount_reason, `Legacy voucher −£${amt.toFixed(2)}`].filter(Boolean).join(' + ');
                        const r = await api.put(`/bills/${bill.id}/discount`, { discount: newDiscount, reason: newReason });
                        setBill(r.bill);
                        setShowLegacy(false);
                        setLegacyAmount('');
                        setShowVoucher(false);
                      }
                    }}
                  />
                )}
                <div className="row" style={{ gap: 8 }}>
                  <input
                    placeholder="Voucher code e.g. SPA-A1B2C3D4"
                    value={voucherCode}
                    onChange={e => { setVoucherCode(e.target.value.toUpperCase()); setVoucherLookup(null); setVoucherError(''); }}
                    style={{ flex: 1, fontFamily: 'monospace', letterSpacing: 1 }}
                    onKeyDown={e => e.key === 'Enter' && lookupVoucher()}
                  />
                  <button onClick={() => lookupVoucher()} disabled={!voucherCode.trim()}>Check</button>
                  <button onClick={() => setScanVoucher(true)} title="Scan the voucher's QR code with the camera">📷 Scan</button>
                </div>
                {scanVoucher && (
                  <QrScanModal
                    onClose={() => setScanVoucher(false)}
                    onResult={code => {
                      const c = code.toUpperCase();
                      setScanVoucher(false);
                      setVoucherCode(c); setVoucherLookup(null);
                      lookupVoucher(c);
                    }}
                  />
                )}
                {voucherError && <div style={{ color: 'var(--danger)', fontSize: 13, marginTop: 6 }}>{voucherError}</div>}
                {/* SPA-EXT-VOUCHER — record a voucher the customer already had
                    before moving to SiamEPOS (not in our system). */}
                {voucherError && voucherCode.trim() && (
                  <div style={{ marginTop: 10, background: '#fffbeb', border: '1px solid #fcd34d', borderRadius: 8, padding: '12px 14px' }}>
                    <div style={{ fontSize: 13, color: '#92400e', marginBottom: 8 }}>
                      Not a SiamEPOS voucher — but if the customer brought an <strong>existing voucher</strong> from before, record it here:
                    </div>
                    <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                      <span style={{ fontSize: 13, color: '#92400e' }}>£</span>
                      <input
                        type="number" step="0.01" min="0"
                        value={extVoucherAmt}
                        onChange={e => setExtVoucherAmt(e.target.value)}
                        placeholder={balance.toFixed(2)}
                        style={{ width: 90 }}
                      />
                      <button
                        className="gold"
                        disabled={busy}
                        onClick={() => payExternalVoucher(extVoucherAmt === '' ? undefined : Number(extVoucherAmt))}
                      >
                        Record external voucher
                      </button>
                    </div>
                    <div style={{ fontSize: 11, color: '#92400e', marginTop: 6 }}>
                      Blank = covers the full £{balance.toFixed(2)}. A smaller amount is applied as a discount; collect the rest by cash/card.
                    </div>
                  </div>
                )}
                {voucherLookup && (() => {
                  const v = voucherLookup.voucher;
                  const isSessions = v.voucher_type === 'sessions';
                  // Session vouchers redeem by DURATION, not exact treatment:
                  // a 60-min bundle works on any 60-min treatment.
                  // SPA-VOUCHER-UPGRADE-001 — a duration mismatch no longer
                  // blocks: a longer treatment takes the session's £ value as
                  // credit (difference stays due); a shorter one uses a full
                  // session after a warning. payWithVoucher confirms first.
                  const treatmentMismatch = isSessions && v.treatment_id
                    && v.treatment_duration != null && appt.duration_minutes != null
                    && Number(v.treatment_duration) !== Number(appt.duration_minutes);
                  const sessionValue = Number(v.total_sessions) > 0
                    ? +(Number(v.initial_value) / Number(v.total_sessions)).toFixed(2)
                    : 0;
                  const longerTreatment = treatmentMismatch
                    && Number(appt.duration_minutes) > Number(v.treatment_duration);
                  const creditDue = +Math.max(0, balance - sessionValue).toFixed(2);
                  return (
                  <div style={{ marginTop: 10 }} className="col">
                    <div style={{ background: '#1e3a6e', color: 'white', borderRadius: 8, padding: '12px 16px' }}>
                      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                        <div>
                          <div style={{ fontFamily: 'monospace', fontWeight: 700, color: 'var(--gold)', letterSpacing: 1 }}>{v.code}</div>
                          {v.purchased_for && <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.7)', marginTop: 2 }}>For {v.purchased_for}</div>}
                          {isSessions && (
                            <div style={{ fontSize: 11, marginTop: 4, background: '#fef3c7', color: '#854d0e', padding: '1px 8px', borderRadius: 10, display: 'inline-block', fontWeight: 600 }}>
                              🎟 {v.treatment_name || 'Any treatment'}
                            </div>
                          )}
                        </div>
                        <div style={{ textAlign: 'right' }}>
                          {isSessions ? (
                            <>
                              <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--gold)' }}>{Number(v.sessions_remaining || 0)} / {Number(v.total_sessions || 0)}</div>
                              <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.6)' }}>sessions left</div>
                            </>
                          ) : (
                            <>
                              <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--gold)' }}>£{Number(v.remaining_value).toFixed(2)}</div>
                              <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.6)' }}>available</div>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                    {treatmentMismatch && (
                      <div style={{ fontSize: 13, color: '#92400e', background: '#fffbeb', border: '1px solid #fcd34d', padding: '8px 12px', borderRadius: 8, marginTop: 8 }}>
                        {longerTreatment ? (
                          <>⚠ This voucher's sessions are <strong>{v.treatment_duration} min</strong> (worth {fmtMoney(sessionValue)} each) — this appointment is {appt.duration_minutes} min. Using a session credits <strong>{fmtMoney(Math.min(sessionValue, balance))}</strong>{creditDue > 0 && <>; <strong>{fmtMoney(creditDue)}</strong> stays to pay by cash/card</>}.</>
                        ) : (
                          <>⚠ This appointment is only <strong>{appt.duration_minutes} min</strong> but the voucher's sessions are {v.treatment_duration} min ({v.treatment_name}). Redeeming uses one <strong>full session</strong> — no change is given.</>
                        )}
                      </div>
                    )}
                    {/* Monetary voucher — editable amount. Default is
                        min(remaining, total). Operator may choose to
                        redeem less (saves the rest for next visit).
                        If < total: applied as a discount, bill stays
                        open, operator picks Cash/Card for the balance. */}
                    {!isSessions && (
                      <MonetaryVoucherPanel
                        v={v}
                        total={total}
                        balance={balance}
                        discount={Number(bill.discount || 0)}
                        treatmentName={appt.treatment_name}
                        busy={busy}
                        onRedeem={(amt) => payWithVoucher(amt)}
                      />
                    )}
                    {/* SPA-VOUCHER-ANYTREAT-001 — an any-treatment session
                        voucher has no duration to compare, so when the bill
                        has money on it the OPERATOR decides: does the session
                        cover everything, or is the balance still owed? (Found
                        live: a £26 "session 90 mins" upgrade bill silently
                        closed at £0.) */}
                    {isSessions && !v.treatment_id && balance > 0 ? (
                      <div className="col" style={{ gap: 8, marginTop: 8 }}>
                        <div style={{ fontSize: 13, color: '#92400e', background: '#fffbeb', border: '1px solid #fcd34d', padding: '8px 12px', borderRadius: 8 }}>
                          🎟 This voucher works on any treatment, so you decide: does one session cover this whole <strong>{fmtMoney(balance)}</strong> bill, or is {fmtMoney(balance)} still to be paid (e.g. an upgrade / longer treatment)?
                        </div>
                        <button
                          className="gold"
                          onClick={() => paySessionVoucherCollectBalance()}
                          disabled={busy}
                          style={{ width: '100%', padding: 14 }}
                        >
                          {busy ? 'Processing…' : `Use 1 session + collect ${fmtMoney(balance)} by Cash/Card`}
                        </button>
                        <button
                          onClick={() => payWithVoucher()}
                          disabled={busy}
                          style={{ width: '100%', padding: 12, background: '#dcfce7', color: '#14532d', border: '1px solid #16a34a', fontWeight: 600 }}
                        >
                          {busy ? 'Processing…' : `Session covers everything — close bill, take £0 (${Number(v.sessions_remaining || 0) - 1} left)`}
                        </button>
                      </div>
                    ) : isSessions && (
                      <button
                        className="gold"
                        onClick={() => payWithVoucher()}
                        disabled={busy}
                        style={{ width: '100%', padding: 14, marginTop: 8 }}
                      >
                        {busy
                          ? 'Processing…'
                          : longerTreatment && creditDue > 0
                            ? `Use 1 session — credit ${fmtMoney(sessionValue)}, ${fmtMoney(creditDue)} still to pay`
                            : `Use 1 session & close bill (${Number(v.sessions_remaining || 0) - 1} left)`}
                      </button>
                    )}
                  </div>
                  );
                })()}
              </div>
            )}
          </>
        )}

        {paid && (
          <div className="card col" style={{ background: '#dcfce7', borderColor: '#86efac', textAlign: 'center', gap: 10 }}>
            <div>
              <strong style={{ color: 'var(--success)' }}>Paid</strong>
              <div className="muted">{bill.payment_method} · {new Date(bill.closed_at).toLocaleString('en-GB')}</div>
              {bill.external_voucher_code && (
                <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>🧾 Ref: <strong>{bill.external_voucher_code}</strong></div>
              )}
            </div>
            {/* SPA-BILL-ITEMS — staff refund (admin/manager PIN gated server-side) */}
            <button onClick={refundBill} disabled={busy}
              style={{ alignSelf: 'center', fontSize: 13, padding: '8px 16px', background: '#fee2e2', color: '#991b1b', border: '1px solid #fca5a5' }}>
              ↩ Refund &amp; reopen
            </button>
          </div>
        )}
        {bill.payment_status === 'refunded' && (
          <div className="card" style={{ background: '#fef2f2', borderColor: '#fca5a5', textAlign: 'center' }}>
            <strong style={{ color: '#991b1b' }}>Refunded</strong>
            <div className="muted">{fmtMoney(bill.refund_amount)} returned{bill.refunded_at ? ` · ${new Date(bill.refunded_at).toLocaleString('en-GB')}` : ''}</div>
          </div>
        )}

        {error && <div style={{ color: 'var(--danger)', fontSize: 14 }}>{error}</div>}
      </div>

      {showSplit && (
        <SplitPaymentModal
          total={balance}
          billId={bill.id}
          appointmentId={appointmentId}
          onClose={() => setShowSplit(false)}
          onConfirm={async (split_payments, voucherRedemptions, externalRef) => {
            // 1) Redeem each voucher first (cross-route — keeps bills.js
            //    free of voucher logic). 2) Then mark the bill split-paid,
            //    passing any "already paid" reference for the audit trail.
            for (const vr of voucherRedemptions) {
              await api.post(`/vouchers/${vr.voucher_id}/redeem`, {
                amount: vr.amount,
                bill_id: bill.id,
                notes: `Split payment for appointment #${appointmentId}`,
              });
            }
            await pay('split', { split_payments, ...(externalRef ? { external_voucher_code: externalRef } : {}) });
          }}
        />
      )}

    </div>
  );
}

// ── Split payment modal ─────────────────────────────────────────────────
// Operator records how the customer actually split the bill — e.g. £30
// Cash + £20 Card, or £40 Voucher + £25 Card. Sum must equal the bill
// total. Backend stores the breakdown on bills.split_payments so the
// daily report attributes the cash/card/voucher portions correctly.
// Treatwell payment — full prepay or partial deposit. Operator types
// how much Treatwell paid. Full closes the bill as method='treatwell';
// partial is recorded as a discount with reason "Treatwell paid £X"
// so the till collects only the remainder.
function TreatwellPaymentPanel({ total, busy, amount, setAmount, defaultsToPartial, onCancel, onConfirm, marketplace = 'Treatwell' }) {
  const safe = Math.max(0, Math.min(total, Number(amount) || 0));
  const willClose = Math.abs(safe - total) < 0.01;
  const remainder = +(total - safe).toFixed(2);
  const emoji = marketplace === 'Fresha' ? '💜' : '🌐';
  return (
    <div style={{ background: '#fef9c3', border: '1px solid #eab308', borderRadius: 8, padding: 10, marginTop: 6 }} className="col">
      <div style={{ fontSize: 13, fontWeight: 700, color: '#854d0e' }}>{emoji} {marketplace} payment</div>
      <div style={{ fontSize: 11, color: '#7a4f1e', marginBottom: 6 }}>
        {defaultsToPartial
          ? `This booking is flagged as a ${marketplace} deposit. Enter what ${marketplace} paid; the balance is due at the till.`
          : `Enter what ${marketplace} paid. If they covered the full price, the bill closes; otherwise the rest is due at the till.`}
      </div>
      <div className="row" style={{ gap: 6, alignItems: 'center' }}>
        <span style={{ fontSize: 16, fontWeight: 700 }}>£</span>
        <input
          type="number" step="0.01" min="0" max={total}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          onFocus={(e) => e.target.select()}
          style={{ width: 110, fontSize: 16, fontWeight: 700, textAlign: 'right' }}
        />
        <button
          type="button"
          onClick={() => setAmount(String(total.toFixed(2)))}
          disabled={Math.abs(safe - total) < 0.01}
          style={{ fontSize: 11, padding: '4px 10px' }}
        >Full £{total.toFixed(2)}</button>
      </div>
      <div style={{ fontSize: 12, color: '#7a4f1e', marginTop: 4 }}>
        {willClose
          ? `✓ ${marketplace} covered the full £${total.toFixed(2)} — closes the bill, ${marketplace} settles to your account minus commission.`
          : `${marketplace} paid £${safe.toFixed(2)}. Remaining £${remainder.toFixed(2)} — pick Cash / Card / Split after.`}
      </div>
      <div className="row" style={{ gap: 6, marginTop: 6 }}>
        <button onClick={onCancel} disabled={busy} style={{ flex: 1, fontSize: 12 }}>Cancel</button>
        <button
          className="gold"
          onClick={() => onConfirm(safe)}
          disabled={busy || safe <= 0}
          style={{ flex: 2, fontSize: 13, padding: '8px 12px' }}
        >
          {busy ? 'Processing…' : willClose ? `${marketplace} £${safe.toFixed(2)} & close bill` : `${marketplace} paid £${safe.toFixed(2)}`}
        </button>
      </div>
    </div>
  );
}

// SPA-BILL-ITEMS — inline "add a line" form for retail products and add-ons.
function AddItemForm({ newItem, setNewItem, busy, onAdd, onCancel }) {
  const set = (patch) => setNewItem((s) => ({ ...s, ...patch }));
  const lineTotal = +(Number(newItem.price || 0) * (Number(newItem.qty) || 1)).toFixed(2);
  return (
    <div style={{ background: '#eef2ff', border: '1px solid #c7d2fe', borderRadius: 8, padding: 10, marginTop: 8 }} className="col">
      <div className="row" style={{ gap: 6 }}>
        {[{ id: 'retail', label: '🛍 Product' }, { id: 'addon', label: '➕ Add-on' }].map((k) => (
          <button key={k.id} type="button" onClick={() => set({ kind: k.id })}
            className={newItem.kind === k.id ? 'primary' : ''}
            style={{ flex: 1, fontSize: 12, padding: '6px 8px' }}>{k.label}</button>
        ))}
      </div>
      <input
        placeholder={newItem.kind === 'addon' ? 'e.g. Hot stone upgrade' : 'e.g. Massage oil 100ml'}
        value={newItem.name}
        onChange={(e) => set({ name: e.target.value })}
        autoFocus
      />
      <div className="row" style={{ gap: 6, alignItems: 'center' }}>
        <span style={{ fontWeight: 700 }}>£</span>
        <input type="number" step="0.01" min="0" placeholder="Price"
          value={newItem.price} onChange={(e) => set({ price: e.target.value })}
          onFocus={(e) => e.target.select()}
          style={{ width: 90, textAlign: 'right' }} />
        <span className="muted" style={{ fontSize: 12 }}>×</span>
        <input type="number" step="1" min="1" value={newItem.qty}
          onChange={(e) => set({ qty: Math.max(1, parseInt(e.target.value, 10) || 1) })}
          style={{ width: 56, textAlign: 'right' }} />
        <span className="muted" style={{ fontSize: 13, marginLeft: 'auto' }}>= £{lineTotal.toFixed(2)}</span>
      </div>
      <div className="row" style={{ gap: 6 }}>
        <button onClick={onCancel} disabled={busy} style={{ flex: 1, fontSize: 13 }}>Cancel</button>
        <button className="primary" onClick={onAdd} disabled={busy || !newItem.name.trim()} style={{ flex: 2, fontSize: 13 }}>
          {busy ? 'Adding…' : 'Add to bill'}
        </button>
      </div>
    </div>
  );
}

// Legacy voucher (no code, from a previous EPOS). Operator enters £X
// the customer wants to use. Full = close bill as voucher; partial =
// recorded as discount on the bill with reason "Legacy voucher −£X".
function LegacyVoucherPanel({ total, busy, amount, setAmount, onCancel, onConfirm }) {
  const safe = Math.max(0, Math.min(total, Number(amount) || 0));
  const willClose = Math.abs(safe - total) < 0.01;
  const remainder = +(total - safe).toFixed(2);
  return (
    <div style={{ background: '#fef3c7', border: '1px solid #fcd34d', borderRadius: 8, padding: 10, marginBottom: 8 }} className="col">
      <div style={{ fontSize: 13, fontWeight: 700, color: '#92400e' }}>📜 Legacy voucher (no code)</div>
      <div style={{ fontSize: 11, color: '#7a4f1e', marginBottom: 6 }}>
        Enter the amount the customer is using from their old voucher. No code lookup; nothing recorded in the voucher table.
      </div>
      <div className="row" style={{ gap: 6, alignItems: 'center' }}>
        <span style={{ fontSize: 16, fontWeight: 700 }}>£</span>
        <input
          type="number" step="0.01" min="0" max={total}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          onFocus={(e) => e.target.select()}
          style={{ width: 110, fontSize: 16, fontWeight: 700, textAlign: 'right' }}
        />
        <button
          type="button"
          onClick={() => setAmount(String(total.toFixed(2)))}
          disabled={Math.abs(safe - total) < 0.01}
          style={{ fontSize: 11, padding: '4px 10px' }}
        >Full £{total.toFixed(2)}</button>
      </div>
      <div style={{ fontSize: 12, color: '#7a4f1e', marginTop: 4 }}>
        {willClose
          ? `✓ Covers the full £${total.toFixed(2)} bill — closes as voucher-paid.`
          : `Applies £${safe.toFixed(2)} as a discount. Remaining £${remainder.toFixed(2)} — pick Cash / Card / Split after.`}
      </div>
      <div className="row" style={{ gap: 6, marginTop: 6 }}>
        <button onClick={onCancel} disabled={busy} style={{ flex: 1, fontSize: 12 }}>Cancel</button>
        <button
          className="gold"
          onClick={() => onConfirm(safe)}
          disabled={busy || safe <= 0}
          style={{ flex: 2, fontSize: 13, padding: '8px 12px' }}
        >
          {busy ? 'Processing…' : willClose ? `Use £${safe.toFixed(2)} & close bill` : `Use £${safe.toFixed(2)} (legacy voucher)`}
        </button>
      </div>
    </div>
  );
}

// Editable-amount panel for monetary vouchers. Default = min(remaining,
// total). Operator can drop the amount lower to save the balance for
// next time — then the bill stays open and the receptionist picks
// another method (cash/card/split) for the rest.
function MonetaryVoucherPanel({ v, total, balance, discount, busy, onRedeem, treatmentName }) {
  const remaining = Number(v.remaining_value || 0);
  const cap = +Math.min(remaining, total).toFixed(2);
  const [amount, setAmount] = useState(cap);

  const safe = Math.max(0, Math.min(cap, Number(amount) || 0));
  const willClose = Math.abs(safe - total) < 0.01;
  const remainderAfter = +(total - safe).toFixed(2);

  // SPA-VOUCHER-ZERO-VALUE-001 — a voucher with £0 on it (a Comp "free /
  // discount" voucher) has no money to redeem. Highbury 26 Dec 2026: the
  // panel offered "Redeem £0.00" on a greyed-out button ("Redeem 0 ไม่ได้").
  // The discount is typed in the Discount box; this only marks the voucher
  // used so it can't be handed over twice.
  if (remaining <= 0) {
    const due = Number(balance != null ? balance : total);
    const hasDiscount = Number(discount || 0) > 0;
    return (
      <div className="col" style={{ gap: 8, marginTop: 8 }}>
        <div style={{ fontSize: 13, lineHeight: 1.5, background: '#f0fdf4', border: '1px solid #16a34a',
          borderRadius: 8, padding: '10px 12px', color: '#14532d' }}>
          <strong>🎁 This is a free / discount voucher — it has no £ value to take off.</strong><br />
          {hasDiscount
            ? <>The discount on this bill is <strong>−£{Number(discount).toFixed(2)}</strong>. Press the button to mark the voucher as used{due > 0 ? <>, then take <strong>£{due.toFixed(2)}</strong> by Cash / Card</> : ''}.</>
            : <><strong>First type the discount</strong> in the Discount box above (e.g. 50% of the price), then press the button to mark the voucher as used.</>}
          <div style={{ marginTop: 4 }}>
            {hasDiscount
              ? `บัตรนี้เป็นบัตรส่วนลด/ฟรี ไม่มียอดเงิน — กดปุ่มด้านล่างเพื่อบันทึกว่าใช้บัตรแล้ว${due > 0 ? ` แล้วเก็บเงินที่เหลือ £${due.toFixed(2)}` : ''}`
              : 'บัตรนี้เป็นบัตรส่วนลด/ฟรี ไม่มียอดเงิน — ใส่ส่วนลดในช่อง Discount ด้านบนก่อน แล้วค่อยกดปุ่มด้านล่าง'}
          </div>
        </div>
        <button
          className="gold"
          onClick={() => onRedeem(0)}
          disabled={busy || (!hasDiscount && due > 0)}
          style={{ width: '100%', padding: 14 }}
        >
          {busy
            ? 'Processing…'
            : due > 0
              ? `Mark voucher as used — £${due.toFixed(2)} still to pay`
              : 'Mark voucher as used & close bill (£0.00)'}
        </button>
      </div>
    );
  }

  // SPA-VOUCHER-ZERO-BILL-001 — a £ voucher can only pay what the bill costs.
  // Highbury 18 Nov: a booking on the shop's £0 "session 60 mins" treatment
  // (meant for session packages) offered "Redeem £0.00 & close bill" against
  // an £81 gift voucher. Say what's wrong and how to fix it instead.
  if (total <= 0) {
    return (
      <div style={{ marginTop: 8, fontSize: 13, lineHeight: 1.5, background: '#fef3c7', border: '1px solid #f59e0b',
        borderRadius: 8, padding: '10px 12px', color: '#92400e' }}>
        <strong>⚠️ This bill is £0.00, so the voucher has nothing to pay.</strong><br />
        The booking's treatment{treatmentName ? <> “<strong>{treatmentName}</strong>”</> : ''} has no price. To use this £{remaining.toFixed(2)} gift voucher:
        go <strong>← Back</strong>, open the booking, tap <strong>✏️ Edit</strong>, choose the treatment the customer had, Save — the bill updates — then redeem here.
        <div style={{ marginTop: 4 }}>บิลนี้ราคา £0 — แก้การจองให้เป็นทรีตเมนต์ที่ลูกค้าทำจริงก่อน แล้วค่อยใช้บัตรกำนัล</div>
      </div>
    );
  }

  return (
    <div className="col" style={{ gap: 8, marginTop: 8 }}>
      {remaining < total && (
        <div style={{ fontSize: 12, color: '#b45309', background: '#fef3c7', padding: '6px 10px', borderRadius: 6 }}>
          ⚠️ Voucher balance £{remaining.toFixed(2)} is less than bill total £{total.toFixed(2)}.
        </div>
      )}
      <div>
        <label style={{ fontSize: 12 }}>Amount to redeem</label>
        <div className="row" style={{ gap: 6, alignItems: 'center' }}>
          <span style={{ fontSize: 16, fontWeight: 700 }}>£</span>
          <input
            type="number" step="0.01" min="0" max={cap}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            onFocus={(e) => e.target.select()}
            style={{ width: 110, fontSize: 16, fontWeight: 700, textAlign: 'right' }}
          />
          <button
            type="button"
            onClick={() => setAmount(cap)}
            disabled={safe === cap}
            style={{ fontSize: 11, padding: '4px 10px' }}
            title="Use the maximum"
          >Max £{cap.toFixed(2)}</button>
        </div>
      </div>
      <div style={{ fontSize: 12, color: 'var(--muted)' }}>
        {willClose
          ? `✓ Covers the full £${total.toFixed(2)} bill — pressing Redeem closes the bill.`
          : `Voucher pays £${safe.toFixed(2)}. Remaining £${remainderAfter.toFixed(2)} — pick Cash / Card / Split after.`}
      </div>
      <button
        className="gold"
        onClick={() => onRedeem(safe)}
        disabled={busy || safe <= 0}
        style={{ width: '100%', padding: 14, marginTop: 4 }}
      >
        {busy
          ? 'Processing…'
          : willClose
            ? `Redeem £${safe.toFixed(2)} & close bill`
            : `Redeem £${safe.toFixed(2)} (save £${(remaining - safe).toFixed(2)} for next time)`}
      </button>
    </div>
  );
}

function SplitPaymentModal({ total, onClose, onConfirm }) {
  const [rows, setRows] = useState([
    { method: 'cash', amount: '' },
    { method: 'card', amount: '' },
  ]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [scanRow, setScanRow] = useState(null);  // SPA-VOUCHER-QR-001 — row index being scanned

  const METHODS = [
    { id: 'cash',     label: 'Cash',    bg: '#ffedd5', border: '#f97316', text: '#9a3412' },
    { id: 'card',     label: 'Card',    bg: '#fce7f3', border: '#ec4899', text: '#9d174d' },
    { id: 'bank_transfer', label: '🏦 Bank transfer', bg: '#ecfccb', border: '#4d7c0f', text: '#365314' }, // SPA-BANK-TRANSFER-001
    { id: 'voucher',  label: '🎁 Voucher', bg: '#dcfce7', border: '#16a34a', text: '#14532d' },
    // Already paid outside SiamEPOS (pre-install voucher / online). Excluded from
    // revenue — the money came in when the voucher was sold / paid online.
    { id: 'external', label: '🧾 Already paid', bg: '#e2e8f0', border: '#64748b', text: '#334155' },
  ];
  const methodStyle = (id) => METHODS.find(m => m.id === id) || METHODS[0];

  // Every row (including an "already paid" line) is entered by the operator
  // and must add up to the bill total. "Already paid" money still balances the
  // bill here, but the backend records it as £0 on the report (it came in
  // earlier — a pre-install voucher / online payment).
  const allocated = +rows.reduce((s, r) => s + (Number(r.amount) || 0), 0).toFixed(2);
  const remaining = +(total - allocated).toFixed(2);
  const balanced  = Math.abs(remaining) < 0.005;
  // Money actually taken at the till = everything except "already paid".
  // Used for the confirm-button label so it reads what's really collected.
  const tillTaken = +rows.filter(r => r.method !== 'external')
    .reduce((s, r) => s + (Number(r.amount) || 0), 0).toFixed(2);

  // All voucher rows must be validated (code looked up) before we can confirm
  const voucherRows = rows.filter(r => r.method === 'voucher');
  const allVouchersReady = voucherRows.every(r => r.voucher && r.voucher.id);
  const voucherOverages = voucherRows.filter(r => r.voucher && Number(r.amount) > Number(r.voucher.remaining_value));

  function setRow(i, patch) {
    setRows(rs => rs.map((r, idx) => idx === i ? { ...r, ...patch } : r));
  }
  function addRow() {
    setRows(rs => [...rs, { method: 'cash', amount: '' }]);
  }
  function removeRow(i) {
    setRows(rs => rs.filter((_, idx) => idx !== i));
  }
  function autofillRemaining(i) {
    // One-click "use the remaining balance" on a row (capped by voucher balance if voucher)
    const others = rows.reduce((s, r, idx) => idx === i ? s : s + (Number(r.amount) || 0), 0);
    let fill = +(total - others).toFixed(2);
    const row = rows[i];
    if (row.method === 'voucher' && row.voucher) {
      fill = Math.min(fill, Number(row.voucher.remaining_value));
    }
    if (fill > 0) setRow(i, { amount: String(fill) });
  }

  async function lookupVoucher(i, code) {
    setRow(i, { voucherCode: code, voucherError: '', voucher: null });
    if (!code || !code.trim()) return;
    try {
      const r = await api.get(`/vouchers/lookup?code=${encodeURIComponent(code.trim().toUpperCase())}`);
      const v = r.voucher;
      if (v.status !== 'active') {
        setRow(i, { voucherError: `Voucher is ${v.status}`, voucher: null });
        return;
      }
      if (v.voucher_type === 'sessions') {
        // Sessions vouchers can't sensibly be split with cash — they
        // pay for one whole treatment. Operator must use the main
        // Voucher button, not split.
        setRow(i, { voucherError: 'Session vouchers can\'t be used in a split. Use the 🎁 Voucher button instead.', voucher: null });
        return;
      }
      setRow(i, { voucher: v, voucherError: '' });
    } catch (e) {
      setRow(i, { voucherError: e.message || 'Voucher not found', voucher: null });
    }
  }

  async function confirm() {
    setError('');
    if (!balanced) {
      setError(`Allocated £${allocated.toFixed(2)} — must equal £${total.toFixed(2)}.`);
      return;
    }
    if (!allVouchersReady) {
      setError('Check the voucher code(s) before confirming.');
      return;
    }
    if (voucherOverages.length) {
      setError(`Voucher amount exceeds available balance.`);
      return;
    }
    // Every "Already paid" line needs a reference for the audit trail. The
    // amount can be whatever the operator records — the backend counts it as
    // £0 on the report (it was paid earlier).
    const externalRows = rows.filter(r => r.method === 'external' && Number(r.amount) > 0);
    if (externalRows.some(r => !(r.externalRef || '').trim())) {
      setError('Enter a reference for each "Already paid" line.');
      return;
    }
    const externalRef = externalRows.map(r => (r.externalRef || '').trim()).filter(Boolean).join('; ') || null;
    const clean = rows
      .filter(r => Number(r.amount) > 0)
      .map(r => ({ method: r.method, amount: +Number(r.amount).toFixed(2) }));
    if (clean.length === 0) {
      setError('Add at least one payment.');
      return;
    }
    // Voucher redemptions to fire BEFORE marking the bill paid, so the
    // parent can sequence: redeem vouchers → close bill as split.
    const voucherRedemptions = rows
      .filter(r => r.method === 'voucher' && r.voucher && Number(r.amount) > 0)
      .map(r => ({ voucher_id: r.voucher.id, amount: +Number(r.amount).toFixed(2) }));
    setBusy(true);
    try { await onConfirm(clean, voucherRedemptions, externalRef); }
    catch (e) { setError(e.message || 'Split payment failed'); setBusy(false); }
  }

  return (
    <div className="modal-backdrop" onClick={e => e.target === e.currentTarget && onClose()}>
      {scanRow != null && (
        <QrScanModal
          onClose={() => setScanRow(null)}
          onResult={code => { const i = scanRow; setScanRow(null); lookupVoucher(i, code.toUpperCase()); }}
        />
      )}
      {/* Flex-column layout so the balance header + Confirm footer stay
          visible on portrait mobile, while the payment-row list scrolls
          in between. Override the default .modal padding so we can pin
          the sticky bars edge-to-edge. */}
      <div
        className="modal"
        style={{ maxWidth: 460, padding: 0, display: 'flex', flexDirection: 'column' }}
        onClick={e => e.stopPropagation()}
      >
        {/* ── Sticky header: title + bill total / remaining ────── */}
        <div style={{ flexShrink: 0, padding: '16px 18px 12px', borderBottom: '1px solid var(--border)', background: 'white' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h3 style={{ margin: 0 }}>⇄ Split Payment</h3>
            <button onClick={onClose} style={{ background: 'transparent', border: 'none', fontSize: 20, cursor: 'pointer', color: 'var(--muted)' }}>✕</button>
          </div>
          <div style={{ background: '#1e3a6e', borderRadius: 10, padding: '12px 16px', color: 'white' }}>
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
              <div>
                <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.6)', letterSpacing: '0.1em', textTransform: 'uppercase' }}>Bill total</div>
                <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--gold)' }}>£{total.toFixed(2)}</div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.6)', letterSpacing: '0.1em', textTransform: 'uppercase' }}>
                  {balanced ? 'Balanced ✓' : remaining > 0 ? 'Remaining' : 'Over by'}
                </div>
                <div style={{ fontSize: 22, fontWeight: 700, color: balanced ? '#86efac' : remaining > 0 ? 'white' : '#fca5a5' }}>
                  £{Math.abs(remaining).toFixed(2)}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* ── Scrollable body: payment rows + notes ────────────── */}
        <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '12px 18px' }}>
        <div className="col" style={{ gap: 10 }}>
          {rows.map((r, i) => {
            const ms = methodStyle(r.method);
            const isVoucher = r.method === 'voucher';
            const isExternal = r.method === 'external';
            const isBoxed = isVoucher || isExternal;
            return (
              <div key={i} style={{
                padding: isBoxed ? '10px 12px' : 0,
                background: isBoxed ? ms.bg : 'transparent',
                border: isBoxed ? `1px solid ${ms.border}` : 'none',
                borderRadius: isBoxed ? 8 : 0,
              }}>
                {/* flexWrap so on a phone the amount/buttons drop to a 2nd line
                    instead of crushing the method select. */}
                <div className="row" style={{ gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                  <select
                    value={r.method}
                    onChange={e => setRow(i, { method: e.target.value, voucherCode: '', voucher: null, voucherError: '', externalRef: '' })}
                    style={{
                      flex: '1 1 120px', minWidth: 120,
                      background: isBoxed ? 'white' : ms.bg,
                      color: ms.text,
                      border: `2px solid ${ms.border}`,
                      fontWeight: 700,
                    }}
                  >
                    {METHODS.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
                  </select>
                  <span style={{ fontWeight: 600, color: 'var(--muted)' }}>£</span>
                  <input
                    type="number" step="0.01" min="0"
                    value={r.amount}
                    onChange={e => setRow(i, { amount: e.target.value })}
                    onFocus={e => e.target.select()}
                    style={{ flex: '1 1 90px', minWidth: 90, fontSize: 16, fontWeight: 600, textAlign: 'right' }}
                    placeholder="0.00"
                    disabled={isVoucher && !r.voucher}
                  />
                  <button
                    onClick={() => autofillRemaining(i)}
                    title="Fill with the remaining amount"
                    style={{ padding: '8px 10px', fontSize: 12, minHeight: 40 }}
                    disabled={isVoucher && !r.voucher}
                  >Use rest</button>
                  {rows.length > 1 && (
                    <button onClick={() => removeRow(i)} style={{ padding: '8px 10px', fontSize: 12, minHeight: 40 }} aria-label="Remove row">✕</button>
                  )}
                </div>

                {/* External / already-paid row — free-text reference */}
                {isExternal && (
                  <div style={{ marginTop: 8 }}>
                    <input
                      value={r.externalRef || ''}
                      onChange={e => setRow(i, { externalRef: e.target.value })}
                      placeholder="Reference (voucher code / online ref)"
                      style={{ width: '100%', fontSize: 16 }}
                    />
                    <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>Already paid outside SiamEPOS. Enter the amount to balance the bill — it counts as £0 on the report (the money came in earlier). The reference is kept on the bill.</div>
                  </div>
                )}

                {/* Voucher row — code lookup + balance display */}
                {isVoucher && (
                  <div style={{ marginTop: 8 }} className="col">
                    {!r.voucher ? (
                      <div className="row" style={{ gap: 6 }}>
                        <input
                          placeholder="SPA-XXXXXXXX"
                          value={r.voucherCode || ''}
                          onChange={e => setRow(i, { voucherCode: e.target.value.toUpperCase(), voucher: null, voucherError: '' })}
                          onKeyDown={e => e.key === 'Enter' && lookupVoucher(i, r.voucherCode)}
                          style={{ flex: 1, fontFamily: 'monospace', letterSpacing: 1 }}
                        />
                        <button
                          onClick={() => lookupVoucher(i, r.voucherCode)}
                          disabled={!r.voucherCode}
                          style={{ background: ms.border, color: 'white', fontWeight: 700, padding: '6px 14px' }}
                        >Check</button>
                        <button
                          onClick={() => setScanRow(i)}
                          title="Scan the voucher's QR code with the camera"
                          style={{ padding: '6px 10px' }}
                        >📷</button>
                      </div>
                    ) : (
                      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', background: 'white', borderRadius: 6, padding: '6px 12px', border: `1px solid ${ms.border}` }}>
                        <div>
                          <div style={{ fontFamily: 'monospace', fontSize: 12, fontWeight: 700, color: ms.text }}>{r.voucher.code}</div>
                          {r.voucher.purchased_for && <div className="muted" style={{ fontSize: 11 }}>For {r.voucher.purchased_for}</div>}
                        </div>
                        <div style={{ textAlign: 'right' }}>
                          <div style={{ fontSize: 14, fontWeight: 700, color: ms.text }}>£{Number(r.voucher.remaining_value).toFixed(2)}</div>
                          <div className="muted" style={{ fontSize: 10 }}>available</div>
                        </div>
                        <button onClick={() => setRow(i, { voucher: null, voucherCode: '', amount: '' })} style={{ fontSize: 11, padding: '4px 8px' }}>Change</button>
                      </div>
                    )}
                    {r.voucherError && <div style={{ color: 'var(--danger)', fontSize: 12 }}>{r.voucherError}</div>}
                    {r.voucher && Number(r.amount) > Number(r.voucher.remaining_value) && (
                      <div style={{ color: '#b45309', fontSize: 12 }}>
                        ⚠️ Amount exceeds voucher balance (£{Number(r.voucher.remaining_value).toFixed(2)}).
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {rows.length < 4 && (
            <button onClick={addRow} style={{ fontSize: 13, marginTop: 2 }}>+ Add another payment</button>
          )}
        </div>

        {error && <div style={{ color: 'var(--danger)', fontSize: 13, background: '#fee2e2', padding: '8px 12px', borderRadius: 6, marginTop: 10 }}>{error}</div>}

        <div className="muted" style={{ fontSize: 11, marginTop: 12, lineHeight: 1.5 }}>
          The breakdown is stored on the bill so today's report attributes the cash portion to cash and the card portion to card — no money lost in a generic "split" bucket.
        </div>
        </div>{/* end scrollable body */}

        {/* ── Sticky footer: actions ──────────────────────────── */}
        <div style={{ flexShrink: 0, padding: '12px 18px', borderTop: '1px solid var(--border)', background: 'white', display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button onClick={onClose}>Cancel</button>
          <button
            className="primary"
            onClick={confirm}
            disabled={busy || !balanced}
            style={{ flex: 1, maxWidth: 260, background: balanced ? 'var(--gold)' : undefined, color: balanced ? '#1e3a6e' : undefined, fontWeight: 700 }}
          >
            {busy ? 'Processing…' : balanced ? `Take £${tillTaken.toFixed(2)} & close bill` : 'Balance the amounts'}
          </button>
        </div>
      </div>
    </div>
  );
}
