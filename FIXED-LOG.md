# FIXED-LOG — every shop bug we have fixed, and the check that keeps it fixed

Started 9 Dec 2026 (J-0280). Korakot, 30 Nov: "Sam always fix something then
break another thing" / "fixing what we fixed before". Six spa bugs needed a
second fix between September and November, and Highbury reported "extended
hours not counted" three times. Every one of those first fixes shipped without
a check, so nothing stopped the bug coming back.

## The rule

1. **Before fixing any shop bug, search this file for the shop's words**
   (`grep -i "rota" FIXED-LOG.md`). If the symptom is here, it is a repeat:
   read that entry and run its check first. The new fix must keep the old
   check passing. A repeat that would only pass by changing the old check is
   the wrong fix.
2. **Every fix adds an entry here in the same commit**, with a `Check:` line
   naming the test file(s) that fail on the old code.
3. It is enforced, not remembered:
   - `node scripts/deploy-all.js` refuses to ship a `fix…` commit (made on or
     after 9 Dec 2026) whose ticket, or short commit id, is not in this file.
   - `npm test` (test/regression/fixed-log.test.js) fails if an entry has no
     `Check:`, if a listed check file is missing, or if none of them names the
     ticket.

Entry format. The test reads the `## TICKET —` heading and the `- Check:` line:

```
## SPA-AREA-WORD-NNN — what the shop saw, in plain words
- Shop said: who, when, their words
- Same symptom before: earlier tickets, if any
- Cause: why it happened
- Fix: commit — what changed
- Check: test/regression/<file>.test.js
- Words: words the shop might use next time
```

A commit cannot contain its own id, so an entry written in the fix commit says
`- Fix: the commit that adds this entry — …` (`git log -S "## TICKET" FIXED-LOG.md`
finds it).

---

## SPA-CHAT-PAID-001 — a customer booked in the website chat and paid the deposit, but the booking never reached the till
- Shop said: Highbury, 2 Jan 2027, through Korakot: "customer booking by website chat, the payment is done but the booking didn't go to the system".
- Same symptom before: none logged. SPA-CHATBOT-FIX-001 (hold 15 → 30 min, confirmation by email/SMS) touched the same path but not this.
- Cause: a chat booking is a 30-minute hold that became a booking ONLY when Stripe's webhook arrived. Highbury's cloud received no webhook at all (none in the 7 days of logs), so the customer saw "Payment received" at 09:11 and the sweeper cancelled the held booking at 09:39. The sweeper never asked Stripe whether the hold had been paid. The till's Payment Links list could also mark the link paid while leaving the booking held, to be cancelled the same way.
- Fix: the commit that adds this entry. One routine (confirmPaidSession) now turns a paid hold into a booking, and four things call it: the thank-you page (Stripe sends the session id back), a once-a-minute check of every waiting hold, the sweeper before it releases anything, and the webhook. If Stripe cannot be reached the hold is kept (up to 2 hours), never cancelled on a guess. The Payment Links list uses the same routine.
- Check: test/regression/chat-paid.test.js
- Words: chat, website chat, chatbot, Tara, paid, payment done, deposit, booking missing, booking not in system, didn't go to the system, payment link, hold, จ่ายแล้ว, ไม่เข้าระบบ, แชท, มัดจำ

## SPA-VOUCHER-ZERO-VALUE-001 — a £0 "free / discount" voucher could not be redeemed at checkout (button greyed at "Redeem £0.00")
- Shop said: Highbury, 26 Dec 2026: "Redeem 0 ไม่ได้อ่ะค่ะ เป็น v ที่ให้ ลด ฟรี" — a voucher the shop gave away for a discount; staff had typed the 50% discount (£69 → £34.50) and wanted to use up the voucher.
- Same symptom before: none. (SPA-VOUCHER-ZERO-BILL-001, 18 Nov, was the opposite: a £ voucher against a £0 bill.)
- Cause: SPA-COMP-VOUCHER-001 lets a Comp voucher be made at £0, but checkout only knew how to take pounds off a voucher: £0 available → amount 0 → button disabled, and the server refused amount 0. The voucher stayed "active" for ever.
- Fix: the commit that adds this entry. A voucher with £0 on it shows "free / discount voucher" and a "Mark voucher as used" button: it records a £0 redemption on the bill, sets the voucher to used, and names the voucher on the discount line. Money still owed is taken by cash/card (the voucher cannot close it); a bill discounted to £0 closes as voucher. A voucher that still holds money still refuses a £0 redeem.
- Check: test/regression/checkout.test.js
- Words: voucher, redeem, redeem 0, £0, free voucher, discount voucher, comp, ลด, ฟรี, บัตรส่วนลด, greyed out, can't redeem

## SPA-COLOR-EXTERNAL-001 — Colour Codes had no row for "external" (Already paid); those bookings showed in the Split colour
- Shop said: Highbury, 12 Dec 2026: "จะเปลี่ยนสี colour code ร้านนวด ไม่มีหมวด external ให้แก้ค่ะ น่าจะไปพ่วงกับ split ค่ะ" then "เพิ่ม หมวด external ให้แก้สีได้ ด้วยค่ะ".
- Same symptom before: none.
- Cause: the timetable and Admin → Colour Codes each kept their own colour list. Neither had 'external', so a bill closed as Already paid fell back to Split magenta and couldn't be changed. Treatwell-paid had no row either, and the legend and the paid-by badge ignored the shop's own colours.
- Fix: the commit that adds this entry. One list in client/src/timetableColors.js is now used by the timetable block, legend, badge and Colour Codes. New "Paid — external (already paid)" colour (mustard) and a "Paid — Treatwell" row. Saved colours show at once.
- Check: test/regression/colour-codes.test.js
- Words: colour, color, colour code, สี, external, already paid, split, legend, timetable colour, หมวด

## SPA-VOUCHER-SPLIT-002 — month report put a cash + card package sale on its own "Split" card, so Cash was £60 short
- Shop said: Highbury, 10 Dec 2026, on the November report: "แต่ถ้าเข้าไปใน bills บวกมือ cash = £390" (report Cash £772). £772 was right (£390 cash bills + £292 cash part of 6 split bills + £90 voucher sold for cash), but a session package paid £60 cash + £112.50 card showed as "Split £172.50" instead of in Cash and Card.
- Same symptom before: SPA-VOUCHER-SPLIT-001 (ce15f8b) fixed this for the daily Trading and Z report only. Sept 2026 cash question (£1,276) had the same "cash = bills + split parts + vouchers" answer.
- Cause: Reports → From/To (/reports/therapist) grouped voucher sales by payment_method in SQL instead of using the split-aware helper.
- Fix: the commit that adds this entry — one voucherSalesByMethod(from, to) helper for the daily, Z and month reports.
- Check: test/regression/checkout.test.js
- Words: cash, cash total, split, voucher, package, sessions, month report, report doesn't match, บวกมือ, เงินสด

## SPA-TREATMENT-STAFF-001 — a customer booked Pregnancy Massage online with a therapist who doesn't do it, on a day nobody who does it works
- Shop said: Highbury on WhatsApp, 10 Dec 2026: "ลค บุ๊ค ออนไลน์ คนท้อง มาได้อย่างไรคะ วันศุกร ซึ่งเราไม่มีในวันศุกค่ะ" (an online booking for Fri 11 Dec, Pregnancy Massage 60 with Money, requested by the customer). They had typed "Pregnancy Massage" into Nuan's Specialisms and thought that limited it.
- Same symptom before: none. Not a fix coming undone — the link between a treatment and who can do it never existed; Specialisms (SPA-002, May 2026) was always a label.
- Cause: online booking, reschedules and Treatwell auto-assign offered every therapist on shift for every treatment.
- Fix: the commit that adds this entry — "Who can do this treatment" on each treatment (`treatments.therapist_ids`, empty = everyone). Enforced in the shared slot finder (online times, Treatwell/any auto-assign, customer reschedule), the pop-up's therapist list and /book; the till may still pick cover but warns (booking form, details sheet, ⚠ on the card). Specialisms now says it is a label only.
- Follow-up (Krit's review): clearing the list stores '' not NULL, because the offline till's sync skips null columns and would keep the old list.
- Check: test/regression/treatment-staff.test.js
- Words: pregnancy, pregnant, คนท้อง, specialism, who can do, only, therapist can't do, wrong therapist, booked online, Friday

## SPA-EXTEND-SAFE-001 — extra time done by another therapist stayed behind when the booking moved
- Shop said: none. Found by the walk-through test written after SPA-EXTEND-KEEP-001.
- Same symptom before: SPA-EXTEND-KEEP-001, SPA-HOURS-ACTUAL-001, SPA-TREATWELL-DURATION-001 (all "extended time / length lost")
- Cause: moving the main booking or changing its length left the hand-over row (`extension_of`) at the old time.
- Fix: 52e420a — the hand-over part follows the main booking; if its therapist is busy or off shift the move is refused (409 extension_blocked) and nothing is half-moved.
- Check: test/regression/extend.test.js
- Words: extend, extended, extra time, hours, ต่อเวลา, hand over, move

## SPA-EXTEND-KEEP-001 — changing the treatment dropped the extended time
- Shop said: Highbury (MP), 4 Dec 2026: "ร้านนวด ไม่รวม ชม ต่อเวลาให้อีกแล้วนะคะ" (extended hours not counted again). Booking 2216, Kimmy.
- Same symptom before: SPA-HOURS-ACTUAL-001 (30 Nov), SPA-TREATWELL-DURATION-001 (31 Oct)
- Cause: extend +15 (09:57), then at checkout the treatment was changed; a different treatment reset the length to the menu length and the +15 vanished (proven from the HTTP logs).
- Fix: fa9d0b8 — a treatment change keeps the booking's own extension (minutes and price).
- Check: test/regression/checkout.test.js, test/regression/extend.test.js
- Words: extend, extended, extra time, hours worked, ต่อเวลา, ชม, change treatment

## SPA-HOURS-ACTUAL-001 — Hours worked ignored extensions
- Shop said: Highbury, 30 Nov 2026: Nuan's customer extended by 30 min, Therapist performance still said 3h 30m.
- Same symptom before: SPA-TREATWELL-DURATION-001
- Cause: the report added up each treatment's menu minutes, not the booking's real length.
- Fix: 6e531f9 — uses ends_at − starts_at of each closed booking and credits hand-over extension rows to the therapist who did them.
- Check: test/regression/checkout.test.js, test/regression/extend.test.js
- Words: hours, hours worked, therapist report, performance, extended, ต่อเวลา

## SPA-TREATWELL-DURATION-001 — 90-minute booking showed as 60, and any edit reset the length
- Shop said: Highbury, 31 Oct 2026: a customer booked Aromatherapy 90 min on Treatwell, the till showed 60.
- Cause: the import picked the shortest treatment name instead of the matching length; and every move/edit recomputed the end time from the menu length.
- Fix: 7aa70a8 — import matches the length first; a move or edit keeps the current length unless a DIFFERENT treatment is chosen.
- Check: test/regression/treatwell.test.js, test/regression/moves.test.js
- Words: 90 minutes, 1.5 hours, length, duration, Treatwell, moved, shorter

## SPA-ONLINE-PREPAID-DUE-001 — booking paid in full online, staff took the money again
- Shop said: Highbury, 30 Nov 2026: £65 paid online at booking, checkout showed "Total £65" with Cash under it, reception took £65 cash again.
- Cause: the screen, not the server: it did not say "already paid", and "Split" confused staff.
- Fix: 44b4ac7 — big green "Already paid online — nothing to take" box and a one-tap close.
- Check: test/regression/checkout.test.js
- Words: paid online, deposit, full prepay, took twice, website booking, nothing to take

## SPA-ADMIN-CLIENT-LIST-001 — Admin → Clients could not find an older client
- Shop said: Highbury, 29 Nov 2026: a client missing from Admin → Clients (the front Clients tab found them).
- Cause: the admin list stopped at the 500 most recent clients.
- Fix: 79447a5 — every client listed; the cap is gone.
- Check: test/regression/clients.test.js
- Words: client missing, can't find client, client list, search

## SPA-TW-PRICE-KEEP-001 — saving the edit pop-up re-priced a Treatwell booking to the shop price
- Shop said: Highbury, 28 Nov 2026: a Treatwell customer prepaid £75, moved to another therapist, price became the shop's £69.
- Cause: the pop-up always sends the treatment, and the server re-priced on "sent" instead of "changed".
- Fix: 4c8397a — only a DIFFERENT treatment re-prices.
- Check: test/regression/moves.test.js
- Words: price changed, Treatwell price, wrong price, edit, move

## SPA-ROOM-AUTO-001 — could not move a booking because of a room clash, and the message blamed a therapist
- Shop said: Highbury, 28 Nov 2026 (video): a booking could not move Nuan → Eakky; the pop-up blamed Money.
- Cause: the booking kept its auto-given Room 1, which another booking was using; the refusal named the therapist, not the room.
- Fix: e519268 — a move picks a free room unless staff chose the room; refused only when every room is in use, and says "room".
- Check: test/regression/moves.test.js
- Words: can't move, room, busy, refused, drag

---

### The six that needed a second fix (Sep–Nov 2026)

## SPA-ROTA-SEED-002 — every deploy put off-duty therapists back on the rota
- Shop said: Highbury, 28 Nov 2026: "every time you update, it affects the rota". Aoy and Cover (every day unticked) were back on 10:00–20:00.
- Same symptom before: SPA-ROTA-SEED-001 (1 Aug 2026, 977d472): the boot "fill missing days" seed overwrote days off.
- Cause: the first fix removed one boot seed but kept another ("no rota rows = new therapist, give them a week"). No rows is how the owner says "not working".
- Fix: a49952a — no rota seeding on boot at all; a new therapist gets the default week once, when created.
- Check: test/regression/restart.test.js, test/regression/repeat-bugs.test.js
- Words: rota, days off, off duty, working hours, after update, after deploy, 10–20

## SPA-TREATWELL-PREPAID-002 — an unpaid Treatwell booking showed PREPAID at checkout
- Shop said: Highbury, 15 Nov 2026: an unpaid Treatwell booking ("TW 45 mins unpaid") showed ✅ PREPAID.
- Same symptom before: SPA-TREATWELL-PREPAID-001 (8 Nov 2026, 4795630): the PREPAID badge was added, trusting a stored default.
- Cause: the import stored "prepaid" whenever the email said nothing about payment, and -001 showed that guess as fact.
- Fix: cf17171 — PREPAID only when the email says so; otherwise "Payment not confirmed — check Treatwell Connect"; guest name cleaned of "Repeat Open appointment".
- Check: test/regression/repeat-bugs.test.js, test/regression/treatwell.test.js
- Words: prepaid, unpaid, Treatwell, paid, collect, checkout, badge

## SPA-CLIENT-MERGE-002 — merging duplicate clients lost or mixed up details
- Shop said: Highbury, Aug 2026: receptionists' typos made twin client records that split one person's history. The first merge was rebuilt in Nov to the full ticket.
- Same symptom before: SPA-CLIENT-MERGE (3 Aug 2026, 6a9b774).
- Cause: -001 OR-ed consents (one "yes" switched marketing on), dropped a second phone/email, did not add loyalty stamps together, and did not work from the offline till.
- Fix: 75ebf28 — consent never switched on, unsubscribe sticks, stamps added, other phone/email kept, audit row, offline till upload, possible-duplicates review.
- Check: test/merge/merge-e2e.js, test/regression/repeat-bugs.test.js
- Words: merge, duplicate, twin client, same customer twice

## SPA-WIDGET-GROUP-002 — online booking showed one card per length (22 cards)
- Shop said: Korakot, 27 Sep 2026: Highbury customers scrolled through 22 treatment cards; Jinta showed one per massage.
- Same symptom before: f945079 (23 Jul 2026), which grouped only identical names.
- Cause: Highbury writes the length into the name ("Thai massage 60 mins"), so identical-name grouping never merged.
- Fix: 3c497d1 — group by the name minus a trailing length that matches the treatment's own length.
- Check: test/regression/repeat-bugs.test.js
- Words: booking widget, online booking, cards, scroll, treatment list, menu

## SPA-DEVICE-PAIR-002 — a shop could be locked out of its own tablet
- Shop said: Korakot, 20 Sep 2026, minutes after installing v1.4.0: the app asked for a setup code and the till had no code to give.
- Same symptom before: SPA-DEVICE-PAIR-001 (20 Sep 2026, 3b9ae52) removed the client list and made a code the only way in.
- Cause: a code can only be made by someone already signed in, so a tablet that lost its address had no way back.
- Fix: ff8ecb1 — "No code? Use your spa's address instead", health-checked before use.
- Check: test/regression/repeat-bugs.test.js
- Words: tablet, app, setup code, pairing, locked out, address
- Open (9 Dec 2026): the pairing service lives on spa-api.siamepos.co.uk, which was switched off on 10 Oct, so "Pair a new tablet" cannot make a code at any shop. The no-code route still works. Needs Korakot's decision.

## SPA-BLOCK-DRAG-002 — dragging to block time did nothing
- Shop said: Sep 2026, the day after -001: with a mouse it looked broken, and on tablets the drag did not work.
- Same symptom before: SPA-BLOCK-DRAG-001 (6 Sep 2026, 666ba62): press-and-hold 350 ms to block.
- Cause: mouse users did not know about the hold; on tablets the browser turned the finger movement into a scroll before the hold fired.
- Fix: a2e7a15 — mouse drags at once; on tablets the 🚫 Block button turns on Block mode (no scrolling) so the finger drags at once.
- Check: test/regression/repeat-bugs.test.js
- Words: block time, drag, hold, tablet, scroll, block
