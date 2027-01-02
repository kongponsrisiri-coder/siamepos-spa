# SiamEPOS Spa — บันทึกการอัปเดต (Patch Notes)

เอกสารนี้สรุปว่าแต่ละรุ่นมีอะไรใหม่ เขียนสำหรับเจ้าของร้านและพนักงาน
ไม่ต้องมีความรู้ทางเทคนิคก็อ่านเข้าใจได้ (รุ่นใหม่สุดอยู่บนสุด)

---

## อัปเดต — 2 มกราคม 2027 — ลูกค้าจองผ่านแชทหน้าเว็บและจ่ายมัดจำแล้ว การจองเข้าระบบแน่นอน

* เดิม: ลูกค้าจองผ่านแชทหน้าเว็บ จ่ายมัดจำเรียบร้อย แต่การจองไม่ขึ้นในตาราง เพราะระบบรอสัญญาณแจ้งจาก Stripe อย่างเดียว ถ้าสัญญาณไม่มา ระบบจะปล่อยคิวที่กันไว้หลัง 30 นาที ทั้งที่ลูกค้าจ่ายแล้ว
* ตอนนี้ระบบ **ถาม Stripe เองโดยตรง** ว่าจ่ายแล้วหรือยัง: ทันทีที่ลูกค้าเห็นหน้า "Payment received" และตรวจซ้ำทุก 1 นาที
* ก่อนจะปล่อยคิวที่กันไว้ ระบบจะเช็กกับ Stripe ก่อนทุกครั้ง ถ้าจ่ายแล้วจะยืนยันการจองให้ ไม่ยกเลิก
* เมื่อยืนยันแล้ว การจองขึ้นในตาราง ร้านได้รับแจ้งเตือน และลูกค้าได้อีเมล/SMS ยืนยันตามปกติ

**สิ่งที่ร้านต้องทำ:** ไม่ต้องทำอะไร (ถ้ามีลูกค้าที่จ่ายมัดจำผ่านแชทก่อนการอัปเดตนี้แล้วไม่มีการจองในระบบ ให้ลงจองให้ลูกค้าที่หน้าร้านและแจ้งเรา)

### English

* Before: a customer booked in the website chat and paid the deposit, but the booking did not appear on the timetable. The system only waited for a signal from Stripe; when it did not come, the held slot was released after 30 minutes even though the customer had paid.
* Now the system **asks Stripe directly** whether the deposit was paid: as soon as the customer sees "Payment received", and again every minute.
* Before releasing any held slot it checks with Stripe first. A paid hold is confirmed, never cancelled.
* Once confirmed, the booking is on the timetable, the shop gets its alert, and the customer gets the usual email/SMS.

**What you need to do:** nothing. (If a customer paid a chat deposit before this update and has no booking, book them in at the till and tell us.)

---

## อัปเดต — 26 ธันวาคม 2026 — บัตรส่วนลด/บัตรฟรี (ยอด £0) กดใช้ที่หน้าเช็คเอาต์ได้แล้ว

* บัตรกำนัลแบบ **Comp (free)** ที่ร้านออกให้ลูกค้าโดยไม่มียอดเงิน (£0) เช่น บัตรลด 50% หรือบัตรนวดฟรี เดิมกด Redeem ไม่ได้ เพราะปุ่มขึ้น "Redeem £0.00" เป็นสีเทา
* ตอนนี้เมื่อใส่รหัสบัตรแบบนี้ จะมีปุ่ม **Mark voucher as used** ให้กด
* วิธีใช้: (1) ใส่ส่วนลดในช่อง **Discount** ก่อน เช่น 50% ของราคา (2) กด Voucher ใส่รหัส กด Check (3) กด **Mark voucher as used** (4) เก็บเงินส่วนที่เหลือด้วย Cash / Card ตามปกติ
* ถ้าลดจนบิลเหลือ £0 (นวดฟรี) ปุ่มจะปิดบิลให้เลย
* บัตรที่กดใช้แล้วจะขึ้นสถานะ **used** ใช้ซ้ำไม่ได้ และชื่อรหัสบัตรจะอยู่ในบรรทัดส่วนลดของบิล

**สิ่งที่ร้านต้องทำ:** ไม่ต้องทำอะไร

### English

* A **Comp (free)** voucher the shop gives away with no money on it (£0), e.g. a 50%-off or free-massage voucher, could not be redeemed: the button showed "Redeem £0.00" greyed out.
* Entering such a code now shows a **Mark voucher as used** button.
* How: (1) type the discount in the **Discount** box first, (2) Voucher → enter the code → Check, (3) press **Mark voucher as used**, (4) take what is left by Cash / Card as usual.
* If the discount takes the bill to £0 (a free treatment), the button closes the bill.
* A used voucher shows **used** and cannot be used twice; its code is written on the bill's discount line.

**What you need to do:** nothing.

---

## อัปเดต — 4 ธันวาคม 2026 — ต่อเวลาแล้วเปลี่ยนทรีตเมนต์ เวลาที่ต่อไม่หายอีก

* ถ้ากด **ต่อเวลา** (เช่น +15 นาที) แล้วมาเปลี่ยนทรีตเมนต์ของการจองนั้นทีหลัง ระบบเคยตั้งเวลาจบกลับไปเท่าความยาวในเมนู เวลาที่ต่อจึงหายไป และรายงาน **ชั่วโมงทำงานของหมอ** ก็ขาดไปด้วย (Kimmy 4 ธ.ค. ต่อ 15 นาที แต่รายงานนับแค่ 1 ชม.)
* ตอนนี้เปลี่ยนทรีตเมนต์แล้ว เวลาที่ต่อ (และค่าต่อเวลา) ยังอยู่ครบ เช่น 60 นาที + ต่อ 15 = 75 นาที
* การจองที่เกิดปัญหาไปแล้วก่อนอัปเดตนี้ ต้องแก้เวลาจบให้เป็นรายการ ๆ
* **ต่อเวลาแบบให้หมออีกคนทำต่อ:** ถ้าย้ายการจองหลักไปเวลาอื่น หรือเปลี่ยนความยาว ช่วงต่อเวลาของหมออีกคนจะ**ย้ายตามไปด้วย**อัตโนมัติ (เดิมค้างอยู่ที่เวลาเก่า) ถ้าหมอคนนั้นไม่ว่างในเวลาใหม่ ระบบจะไม่ให้ย้ายและบอกเหตุผล
* เพิ่มการตรวจอัตโนมัติ 27 ข้อ ครอบคลุมทุกอย่างที่ทำกับการจองที่ต่อเวลาแล้ว (แก้ไข ย้าย สลับหมอ เปลี่ยนทรีตเมนต์ ยกเลิกช่วงต่อ จ่ายเงิน แก้บิล) เพื่อให้ชั่วโมงทำงานในรายงานตรงกับเวลาที่ทำจริงเสมอ

**สิ่งที่ร้านต้องทำ:** ไม่ต้องทำอะไร

### English

* If you pressed **Extend** (e.g. +15 min) and later changed the booking's treatment, the end time snapped back to the menu length. The extra time disappeared, and the therapist's **Hours worked** came up short (Kimmy, 4 Dec: extended 15 min, report counted 1h).
* Now a treatment change keeps the extended time (and its charge) on top, e.g. 60 min + 15 = 75 min.
* Bookings already affected before this update need their end time corrected one by one.
* **Hand-over extensions (another therapist does the extra time):** when the main booking is moved or its length changes, the hand-over part now **follows it** automatically (it used to stay at the old time). If that therapist is busy at the new time, the move is refused with the reason.
* 27 new automatic checks cover everything staff can do to an extended booking (edit, move, swap, change treatment, cancel the extra part, pay, amend the bill), so Hours worked always matches the time really worked.

**What you need to do:** nothing.

---

## อัปเดต — 1 ธันวาคม 2026 — จองออนไลน์จ่ายครบแล้ว หน้าเช็คเอาต์บอกชัดว่า "ไม่ต้องเก็บเงิน"

* ลูกค้าที่จองผ่านเว็บร้านจ่าย**เต็มจำนวน**ตอนจอง (เช่น £65) พอมาถึงร้าน หน้าเช็คเอาต์เคยโชว์ **Total £65** ตัวใหญ่ แล้วมีบรรทัดเล็ก "Deposit paid online − £65" กับ "To pay at till £0.00" อยู่ข้างล่าง พนักงานอ่านไม่ทัน กด Cash แล้วเก็บ £65 อีกรอบ — ระบบไม่นับเงินสดนั้น (ถูกแล้ว เพราะไม่มีอะไรค้าง) แต่ลูกค้าจ่ายซ้ำ และบิลขึ้นว่า "Split" ทำให้งง
* ตอนนี้ถ้าจ่ายออนไลน์ครบแล้ว จะมี**กล่องเขียวใหญ่** "✓ Already paid £65 online when they booked — Nothing to take at the till" และปุ่มเขียว **"Close bill — nothing to take (paid online)"** กดครั้งเดียวปิดบิล เหมือนกรณี Treatwell จ่ายล่วงหน้า
* ถ้าพนักงานกด Cash หรือ Card อยู่ดี ข้อความยืนยันจะบอกว่า "Nothing to take at the till — £65 was paid online when they booked. If the customer has handed you money, give it back." แทนคำเดิม "take £0.00 by CASH"
* บรรทัดใต้ยอดรวมเปลี่ยนจาก "Deposit paid online" เป็น **"Paid online IN FULL"** เมื่อจ่ายครบ (คำว่า deposit ฟังเหมือนมัดจำบางส่วน)
* ใน Admin → Bills บิลแบบนี้ขึ้นว่า **"🌐 Paid online"** แทน "🔀 Split"
* ไม่มีการเปลี่ยนวิธีคิดเงินหรือรายงาน — เงินสดที่เก็บซ้ำเมื่อวาน (£65) ต้องคืนลูกค้า

**สิ่งที่ร้านต้องทำ:** กด Ctrl + Shift + R หนึ่งครั้ง และคืนเงินสด £65 ให้ลูกค้าที่จ่ายซ้ำ

### English

* A customer who books on the shop's website pays the **full price** when booking (e.g. £65). At checkout the screen showed **Total £65** in bold, with a small "Deposit paid online − £65" and "To pay at till £0.00" underneath. Staff pressed Cash and took £65 again. The till correctly recorded no cash (nothing was owed), but the customer paid twice and the bill read "Split", which confused everyone.
* Now, when the online payment covers the whole bill, a **big green box** says "✓ Already paid £65 online when they booked — Nothing to take at the till", with a green **"Close bill — nothing to take (paid online)"** button. One tap closes it, just like a Treatwell prepaid booking.
* If staff press Cash or Card anyway, the confirm reads "Nothing to take at the till — £65 was paid online when they booked. If the customer has handed you money, give it back." instead of "take £0.00 by CASH".
* The line under the total now reads **"Paid online IN FULL"** when it covers everything ("Deposit" sounded like a part payment).
* Admin → Bills shows such a bill as **"🌐 Paid online"** instead of "🔀 Split".
* No change to how money is counted or reported. Yesterday's £65 cash belongs to the customer and should be refunded.

**What you need to do:** press Ctrl + Shift + R once, and refund the £65 cash to the customer who paid twice.

---

## อัปเดต — 30 พฤศจิกายน 2026 — รายงาน "Hours worked" นับเวลาที่ทำจริง รวมต่อเวลา

* รายงานชั่วโมงทำงานของหมอนวด (Admin → Reports → Therapist performance) เคยนับจาก**เวลาตามเมนู**ของทรีตเมนต์ (เช่น 60 นาที) ไม่ใช่เวลาที่ทำจริง — ลูกค้า**ต่อเวลา** 30 นาที รายงานจึงไม่เพิ่ม (ของพี่นวลขึ้น 3h 30m แทนที่จะเป็น 4h)
* ตอนนี้นับจาก**เวลาเริ่ม–จบจริง**ของการจอง การต่อเวลารวมอยู่ด้วย และถ้าส่งต่อให้หมอนวดอีกคนทำช่วงต่อเวลา ช่วงนั้นจะนับให้คนที่ทำจริง
* การจองจาก Treatwell ที่ยาวกว่าเมนู (เช่น 90 นาทีบนทรีตเมนต์ 60 นาที) ก็นับเต็ม 90 นาทีแล้ว
* ตัวเลขย้อนหลังในรายงานเปลี่ยนตามทันที ไม่ต้องทำอะไรกับบิลเก่า

**สิ่งที่ร้านต้องทำ:** ไม่ต้องทำอะไร เปิดรายงานใหม่ตัวเลขจะถูกต้อง (ถ้ายังเห็นค่าเก่า กด Ctrl + Shift + R)

### English

* The therapist "Hours worked" report (Admin → Reports → Therapist performance) added up each treatment's **menu** duration (e.g. 60 min), not the time actually worked, so a 30-minute **extension** never showed (Nuan read 3h 30m instead of 4h).
* It now uses each booking's **real start and end time**. Extensions are included, and a hand-over extension done by another therapist is credited to the person who did it.
* A Treatwell booking longer than the menu (e.g. 90 min on a 60-min treatment) now counts the full 90 min.
* Past days in the report change immediately. Nothing to do with old bills.

**What you need to do:** nothing. Reopen the report (Ctrl + Shift + R if you still see the old figures).

---

## อัปเดต — 29 พฤศจิกายน 2026 — Admin → Clients แสดงลูกค้าทุกคน

* หน้า Admin → Clients เคยโหลดเฉพาะลูกค้า **500 คนล่าสุด** — ลูกค้าที่มาครั้งสุดท้ายนานแล้ว (เช่น Andrew Clark) จึงไม่อยู่ในรายการและค้นหาไม่เจอ ทั้งที่แท็บ Clients ด้านหน้าหาเจอ ตัวเลข VIP/Regular/New/Lapsed ก็รวมได้แค่ 500 ด้วย
* ตอนนี้ไม่มีเพดานแล้ว รายการและตัวเลขรวม**ลูกค้าทุกคน** ค้นหาเจอทุกคน
* หน้าต่างรวมโปรไฟล์: เปลี่ยนคำจาก "Duplicate — removed" เป็น **"Duplicate — moves into the main profile"** เพราะคำเดิมอ่านเหมือนข้อมูลลูกค้าจะถูกลบ (ไม่มีอะไรหาย ทุกอย่างย้ายไปโปรไฟล์หลัก)

**สิ่งที่ร้านต้องทำ:** กด Ctrl + Shift + R หนึ่งครั้ง

### English

* Admin → Clients loaded only the **500 most recent clients**, so a client whose last visit was a while ago (Andrew Clark) was not in the list and could not be found there, even though the front Clients tab found him. The VIP/Regular/New/Lapsed numbers only added up to 500 too.
* The cap is gone. The list and the numbers now cover **every client**, and search finds everyone.
* Merge window: "Duplicate — removed" now reads **"Duplicate — moves into the main profile"**. The old wording read as if the customer's data were deleted. Nothing is lost; everything moves to the main profile.

**What you need to do:** press Ctrl + Shift + R once.

---

## อัปเดต — 29 พฤศจิกายน 2026 — บัตรสะสมแต้ม: นับการมาใช้บริการย้อนหลังได้ (Count past visits)

* เดิมบัตรสะสมแต้มเริ่มนับจาก **0 ในวันที่เปิดใช้** — ลูกค้าประจำที่มาก่อนหน้านั้นไม่ได้แต้ม
* ตอนนี้เจ้าของร้าน (admin) ไปที่ **Admin → Settings → ⭐ Loyalty card → Count past visits** เลือกวันที่เริ่มนับ กด **Preview** ระบบจะบอกก่อนว่าจะเพิ่มกี่ครั้ง ให้ลูกค้ากี่คน และมีกี่คนที่จะได้รางวัลทันที แล้วค่อยกด **✓ Add … stamps now**
* กติกาเหมือนการนับปกติ: นับเฉพาะ**บิลที่จ่ายแล้ว** ของการจอง**ตรงกับร้าน** (ไม่นับ Treatwell/Fresha) และยอดถึงขั้นต่ำที่ตั้งไว้ — บิลหนึ่งนับได้ครั้งเดียว กดซ้ำไม่เพิ่ม
* ลูกค้าจะ**ไม่ได้รับอีเมล**จากแต้มย้อนหลัง (ไม่งั้นลูกค้าประจำจะได้อีเมล 12 ฉบับรวด)

**สิ่งที่ร้านต้องทำ:** กด Ctrl + Shift + R หนึ่งครั้ง แล้วให้เจ้าของร้านเข้าไปกด Preview ที่ Settings

### English

* The loyalty card used to start counting from **zero on the day it was turned on**, so regulars from before got no stamps.
* Now the owner (admin) goes to **Admin → Settings → ⭐ Loyalty card → Count past visits**, picks a start date and presses **Preview**. The till says how many visits it would add, for how many customers, and how many would have a reward waiting straight away. Then press **✓ Add … stamps now**.
* Same rules as a live visit: only **paid bills** on **direct bookings** (not Treatwell/Fresha), at or above the minimum spend. Each bill counts once; pressing it twice adds nothing.
* Customers get **no email** for these stamps.

**What you need to do:** press Ctrl + Shift + R once, then the owner presses Preview in Settings.

---

## อัปเดต — 29 พฤศจิกายน 2026 — ลูกค้า Treatwell ที่จ่ายล่วงหน้า หน้าชำระเงินบอกชัดว่า "ไม่ต้องเก็บเงิน £0"

* ลูกค้าที่**จ่ายเต็มบน Treatwell แล้ว** หน้าชำระเงินเคยโชว์ยอดเต็ม (เช่น £45) เป็น Total ทำให้พนักงานไม่กล้าปิดบิล
* ตอนนี้: แสดงบรรทัด **"Paid on Treatwell −£45"** และกล่องสีเขียว **"To pay at till £0.00"** พร้อมปุ่มใหญ่ **"✓ Close bill — nothing to take"** กดครั้งเดียวจบ
* ถ้ามีของเพิ่ม (สินค้า/ทิป) ระบบเก็บเฉพาะส่วนเพิ่มด้วยเงินสด/บัตร และหักส่วนที่ Treatwell จ่ายให้อัตโนมัติ — ยอด £45 ยังอยู่ในรายงานช่อง Treatwell
* ไม่ต้องเปลี่ยนทรีตเมนต์เป็น "TW prepaid … £0" อีกแล้ว ปล่อยราคาจาก Treatwell ไว้ตามเดิม

**สิ่งที่ร้านต้องทำ:** กด Ctrl + Shift + R หนึ่งครั้ง

### English

* For a customer who **paid in full on Treatwell**, checkout used to show the full amount (e.g. £45) as the Total, so staff didn't dare close the bill.
* Now it shows **"Paid on Treatwell −£45"** and a green **"To pay at till £0.00"** box, with one big **"✓ Close bill — nothing to take"** button.
* If there are extras (a product, a tip), the till takes only the extra by cash/card and credits the Treatwell part automatically. The £45 still shows under Treatwell in the reports.
* No need to switch the treatment to "TW prepaid … £0" any more; leave the Treatwell price as it is.

**What you need to do:** press Ctrl + Shift + R once.

---

## อัปเดต — 28 พฤศจิกายน 2026 — ราคา Treatwell ไม่เปลี่ยนเป็นราคาร้านเมื่อแก้ไขการจอง

* การจองจาก Treatwell ใช้ราคาที่ลูกค้าจ่ายบน Treatwell (เช่น £75) — แต่ถ้าพนักงาน**แก้ไขการจอง**ในหน้าต่าง Edit (เช่น เปลี่ยนหมอนวด) ระบบเปลี่ยนราคาเป็น**ราคาของร้าน** (£69) โดยไม่ตั้งใจ
* แก้แล้ว: ราคาจะเปลี่ยนเฉพาะเมื่อ**เปลี่ยนทรีตเมนต์**เท่านั้น

**สิ่งที่ร้านต้องทำ:** กด Ctrl + Shift + R หนึ่งครั้ง — การจองของ Georgia King วันนี้ยังแสดง £69 (ลูกค้าจ่ายบน Treatwell แล้ว ไม่ต้องเก็บเงินที่ร้าน — กดปุ่ม Treatwell เพื่อปิดบิลตามปกติ)

### English

* Treatwell bookings use the price the customer paid on Treatwell (e.g. £75). But **editing the booking** in the Edit window (e.g. changing therapist) accidentally switched it to the **shop's own price** (£69).
* Fixed: the price only changes when you **choose a different treatment**.

**What you need to do:** press Ctrl + Shift + R once. Georgia King's booking today still shows £69. She has paid on Treatwell, so take no money: press the Treatwell button to close the bill as usual.

---

## อัปเดต — 28 พฤศจิกายน 2026 — ตารางงานไม่เปลี่ยนเองหลังอัปเดตอีกแล้ว

* หมอนวดที่ปิดทุกวันในตารางงาน (เช่น Aoy, Cover) ถูกระบบใส่กลับเป็น **10:00–20:00 ทุกวัน** ทุกครั้งที่เราอัปเดตระบบ — นี่คือสาเหตุที่ "อัปเดตแล้วตารางงานเพี้ยน"
* แก้แล้ว: ตารางงานที่ร้านตั้งไว้จะไม่ถูกเปลี่ยนตอนอัปเดตอีก หมอนวดคนใหม่ได้ 10:00–20:00 แค่ครั้งแรกที่เพิ่มเข้าระบบ

**สิ่งที่ร้านต้องทำ (ครั้งเดียว):** Admin → Rota → ปิดทุกวันของ Aoy และ Cover แล้วกด Save — ครั้งนี้จะไม่กลับมาอีก

### English

* Therapists with every day switched off on the rota (e.g. Aoy, Cover) were put back on **10:00–20:00 every day** each time we updated the system. That is why "every update messes up the rota".
* Fixed: updates never change the shop's rota again. A brand-new therapist gets 10:00–20:00 only once, when first added.

**What you need to do (once):** Admin → Rota → switch off every day for Aoy and Cover and press Save. This time it stays.

---

## อัปเดต — 28 พฤศจิกายน 2026 — ย้ายการจองไปหมอนวดคนอื่นได้แล้ว แม้ห้องเดิมไม่ว่าง

* การจองจาก Treatwell / Fresha ได้ห้องอัตโนมัติ (เช่น Room 1) — ถ้าตอนนั้นมีลูกค้าอีกคนอยู่ในห้องเดียวกัน ระบบ**ไม่ยอมให้ย้าย**ไปหมอนวดคนอื่น และข้อความยังโทษหมอนวดอีกคน (เช่น "Money is booked") ทั้งที่ปัญหาคือ**ห้อง**
* ตอนนี้ ถ้าห้องเดิมไม่ว่าง ระบบจะ**เลือกห้องที่ว่างให้อัตโนมัติ**แล้วย้ายได้เลย
* ถ้า**ทุกห้อง**เต็มจริง ๆ ข้อความจะบอกตรง ๆ ว่าห้องไหนไม่ว่าง

**สิ่งที่ร้านต้องทำ:** กด Ctrl + Shift + R หนึ่งครั้งบนคอมพิวเตอร์

### English

* Treatwell / Fresha bookings are given a room automatically (e.g. Room 1). If another client was in that room at the same time, the till **refused to move** the booking to a different therapist, and the message blamed the other therapist ("Money is booked") when the real problem was the **room**.
* Now, if the room is taken, the till **picks a free room automatically** and the move goes through.
* If **every** room is genuinely full, the message says which room is in use.

**What you need to do:** press Ctrl + Shift + R once on the computer.

---

## แอปมือถือ Android รุ่น 1.5.3 — 27 พฤศจิกายน 2026

แอปบนโทรศัพท์/แท็บเล็ตมีสำเนาหน้าจอของตัวเอง ต้อง**อัปเดตแอป**ถึงจะได้ของใหม่ (เว็บบนคอมพิวเตอร์ได้ทันที)
รุ่นนี้รวมทุกอย่างตั้งแต่เดือนตุลาคม:

* **🏦 Bank transfer (โอนเงิน)** — ตอนชำระเงิน, แบ่งจ่าย, รับมัดจำ, ขายบัตรกำนัล/แพ็กเกจ
* **รวมโปรไฟล์ลูกค้าที่ซ้ำ** (ผู้จัดการ/แอดมิน) และพนักงานต้อนรับแจ้งว่าน่าจะซ้ำได้ — **ค้นหาลูกค้า**พิมพ์ผิดก็ยังเจอ
* **Treatwell** บอกชัดว่า **จ่ายแล้ว (PREPAID)**, มัดจำ หรือ **ยังไม่จ่าย**
* **ตารางนัดบนโทรศัพท์** แสดงการจองครบ แม้หมอนวดคนนั้นตารางบอกว่า Off
* **เวลาที่บล็อกไว้** ไม่นับเป็นการจองแล้ว (เช่น Nam 3✓ → 1✓)
* **บัตรกำนัล:** แบ่งจ่ายได้, แก้ไขรายละเอียด, ส่งอีเมลซ้ำ, และบอกเหตุผลถ้าบิลเป็น £0

**สิ่งที่ร้านต้องทำ:** เปิด **Play Store** → ค้นหา SiamEPOS Spa → กด **Update** (หรือถ้าติดตั้งจากลิงก์ เปิดลิงก์ใหม่แล้วติดตั้งทับ — การเข้าสู่ระบบยังอยู่เหมือนเดิม)

### English

The phone/tablet app has its own copy of the screens, so it needs an **app update** to get new features (the website on the computer updates straight away). This version includes everything since October:

* **🏦 Bank transfer** — checkout, split, deposits, voucher/package sales
* **Merge duplicate client profiles** (managers/admins); reception can flag a possible duplicate. **Client search** finds people even with typos
* **Treatwell** bookings say clearly: **PREPAID**, deposit or **NOT paid**
* **Phone timetable** shows every booking, even for a therapist the rota marks Off
* **Blocked time** no longer counts as bookings (e.g. Nam 3✓ → 1✓)
* **Gift vouchers:** split payment, edit details, resend email, and a clear message on a £0 bill

**What you need to do:** open the **Play Store** → SiamEPOS Spa → **Update** (or, if you installed from the link, open the link and install over the old app — you stay signed in).

---

## อัปเดต — 27 พฤศจิกายน 2026 — การจองของหมอนวดที่ "Off" ไม่หายจากหน้าจอโทรศัพท์อีกแล้ว

* บนโทรศัพท์ หมอนวดที่ตารางงานบอกว่า **Off** จะถูกพับเก็บเพื่อให้หน้าจอพอดี — แต่ถ้าคนนั้นมี**การจอง**ในวันนั้น การจองจะหายไปด้วย (เช่น Tim มีลูกค้า 10:15 แต่บนโทรศัพท์มองไม่เห็น)
* ตอนนี้ หมอนวดที่ Off แต่**มีการจอง** จะแสดงคอลัมน์เสมอ — โทรศัพท์กับคอมพิวเตอร์เห็นการจองตรงกัน

**สิ่งที่ร้านต้องทำ:** ถ้าหมอนวดมาทำงานจริงในวันที่ตารางบอกว่า Off ให้แก้ตารางงานวันนั้นใน Admin → Rota เพื่อให้ชั่วโมงทำงานถูกต้อง

### English

* On a phone, therapists the rota marks **Off** fold away to save space — but if they had a **booking** that day, the booking vanished with them (Tim's 10:15 client didn't show on the phone).
* Now an Off therapist who has a booking always keeps their column, so the phone and the till show the same bookings.

**What you need to do:** if a therapist is actually working on a day the rota says Off, update that day in Admin → Rota so their hours are right.

---

## อัปเดต — 25 พฤศจิกายน 2026 — เพิ่มวิธีชำระเงิน "โอนเงินผ่านธนาคาร"

* **🏦 Bank transfer (โอนเงิน)** — ปุ่มใหม่ตอนชำระเงิน (ถัดจาก Card) กดแล้วระบบจะถามยืนยันว่าเงินเข้าบัญชีร้านแล้ว จึงปิดบิล
* ใช้ได้ทุกที่ที่เลือกวิธีจ่าย: **Split (แบ่งจ่าย)**, **รับมัดจำ** ในหน้าการจอง (ปุ่ม 🏦 Bank), **ขายบัตรกำนัล / แพ็กเกจ** และ **แก้วิธีจ่าย** ของบิลที่ปิดแล้ว
* รายงาน Trading, Z Report, Bills และใบเสร็จ แสดงยอด **Bank transfer** แยกจากเงินสดและบัตร — ปิดยอดเงินสดและเครื่องรูดบัตรได้ตรง
  บนตารางนัด บิลที่จ่ายด้วยการโอนเป็นสีเขียวมะกอก (เปลี่ยนสีได้ที่ Admin → Colour Codes)

**สิ่งที่ร้านต้องทำ:** ตรวจในแอปธนาคารว่าเงินเข้าแล้วก่อนกด OK ทุกครั้ง (ถ้าเปิดหน้าทิ้งไว้นาน กด Ctrl + Shift + R หนึ่งครั้ง)

### English

* **🏦 Bank transfer** — a new payment button at checkout (next to Card). It asks you to confirm the money has arrived in the shop's account before closing the bill.
* Also available in **Split**, **deposits** on a booking (🏦 Bank), **gift voucher / package sales**, and when **changing the method** on a closed bill.
* Trading, Z Report, Bills and receipts show **Bank transfer** as its own line, so cash and card-machine totals still reconcile. Paid-by-transfer bookings are olive green on the timetable (changeable in Admin → Colour Codes).

**What you need to do:** check your banking app shows the money before pressing OK. If the till page has been open a long time, press Ctrl + Shift + R once.

---

## อัปเดต — 15 พฤศจิกายน 2026 (ค่ำ) — รวมประวัติลูกค้าที่ซ้ำกันเป็นคนเดียว

* **🔗 รวมโปรไฟล์ลูกค้าที่ซ้ำ** — Admin → Clients → **🔍 Possible duplicates** ระบบจะหาคู่ที่น่าจะเป็นคนเดียวกัน
  (เบอร์เดียวกัน อีเมลเดียวกัน หรือชื่อคล้ายกัน) กด **Review & merge** จะเห็นทั้งสองโปรไฟล์ก่อน และเห็นว่ารวมแล้วจะได้อะไร
  ประวัติการจอง บิล บัตรกำนัล แพ็กเกจ แต้มสะสม และแบบฟอร์มสุขภาพ จะย้ายมารวมที่โปรไฟล์หลักทั้งหมด
  ถ้าเบอร์หรืออีเมลต่างกัน ระบบเก็บไว้ทั้งสองอัน
* **📧 ความยินยอมรับการตลาด ไม่ถูกเปิดเองเด็ดขาด** — ถ้ามีโปรไฟล์ใดไม่ยินยอม หรือเคยยกเลิกรับข่าวสาร โปรไฟล์ที่รวมแล้วจะไม่ได้รับอีเมลการตลาด
* **🚩 พนักงานต้อนรับแจ้งว่า "น่าจะซ้ำ" ได้** — ในหน้าลูกค้า กด **🚩 Duplicate?** แล้วเลือกอีกโปรไฟล์ ผู้จัดการจะเห็นคู่นี้อยู่บนสุดของรายการ
  การรวมจริงทำได้เฉพาะผู้จัดการและแอดมิน (เจ้าของร้านเปลี่ยนสิทธิ์ได้ที่ Staff → Roles)
* ระบบบันทึกไว้เสมอว่าใครรวม เมื่อไร และรวมโปรไฟล์ไหน

**สิ่งที่ร้านต้องทำ:** ผู้จัดการเปิด Admin → Clients → 🔍 Possible duplicates แล้วตรวจทีละคู่ — รวมเฉพาะเมื่อแน่ใจว่าเป็นคนเดียวกัน
ถ้าไม่ใช่ กด "Not the same person" ระบบจะไม่เสนอคู่นี้อีก

### English

* **Merge duplicate client profiles** — Admin → Clients → **🔍 Possible duplicates** lists pairs that look like the same person (same phone, same email or a similar name). **Review & merge** shows both profiles and exactly what the merged one will have. Bookings, bills, vouchers, packages, loyalty stamps and the medical form all move to the main profile; a different phone or email is kept as well.
* **Marketing consent is never switched on by a merge** — if either profile hadn't agreed or had unsubscribed, the merged profile gets no marketing emails.
* **Reception can flag a duplicate** — on a client's page tap **🚩 Duplicate?** and pick the other profile; it goes to the top of the manager's list. Only managers and admins can merge (the owner can change this in Staff → Roles).
* Every merge is recorded: who, when, and which profiles.

**What you need to do:** a manager opens Admin → Clients → 🔍 Possible duplicates and goes through the pairs — merge only when you're sure it's the same person. If it isn't, tap "Not the same person" and the pair won't be suggested again.

---

## อัปเดต — 15 พฤศจิกายน 2026 — ค้นหาลูกค้าได้แม้พิมพ์ชื่อผิด + เตือนก่อนสร้างลูกค้าซ้ำ

* **🔎 ค้นหาลูกค้าได้ แม้สะกดชื่อผิด** — พิมพ์ "Somchay" ก็เจอ Somchai, "jon smyth" ก็เจอ John Smith,
  พิมพ์นามสกุลก่อนก็ได้ ("Smith John"), ไม่สนตัวพิมพ์เล็ก-ใหญ่ ช่องว่าง หรือเครื่องหมาย ใช้ได้ทั้งชื่อไทยและอังกฤษ
  ผลที่ "ใกล้เคียง" จะขึ้นใต้ป้ายสีเหลือง **Possible matches — ชื่อใกล้เคียง โปรดตรวจสอบ** ให้ดูก่อนเลือก
* **📞 ค้นด้วยเบอร์บางส่วนได้** — พิมพ์ "07911 123" ก็เจอลูกค้าที่บันทึกเบอร์ไว้เป็น +44 7911 123456
* **⚠️ เตือนก่อนสร้างลูกค้าซ้ำ** — ตอนกด Save ลูกค้าใหม่ ถ้าเบอร์ อีเมล หรือชื่อเต็มตรงกับคนที่มีอยู่แล้ว
  ระบบจะถามว่า **"This looks like … ใช้ประวัติเดิมไหม?"** กด **Use this · ใช้คนนี้** เพื่อใช้ประวัติเดิม
  หรือกด "different person" ถ้าเป็นคนละคนจริง ๆ — ประวัติ บัตรกำนัล และแต้มสะสมจะไม่กระจายไปหลายชื่ออีก

**สิ่งที่ร้านต้องทำ:** ไม่ต้องทำอะไร — ใช้ได้ทันทีบนหน้าเว็บ (ถ้าเปิดหน้าทิ้งไว้นาน กด Ctrl + Shift + R หนึ่งครั้ง)
แอป Android / Mac / Windows / iPad จะได้ในการอัปเดตแอปครั้งถัดไป

### English

* **Find clients even when the name is misspelt** — "Somchay" finds Somchai, "jon smyth" finds John Smith, surname-first works, Thai and English names. Close-but-not-exact results sit under a yellow **Possible matches** label so you check before picking.
* **Search by part of a phone number** — "07911 123" finds a client saved as +44 7911 123456.
* **A warning before creating a duplicate** — when a new client's phone, email or full name matches someone already on file, you're asked "This looks like … Use the existing profile?", so one person's history, vouchers and points stay in one place.

**What you need to do:** nothing — it's live on the web till now (if the page has been open a long time, press Ctrl + Shift + R once). The Android, Mac, Windows and iPad apps get it with their next update.

---

## อัปเดต — 23 ตุลาคม 2026 — เวลาบล็อกไม่นับเป็นงานนวด (แอป Android v1.5.2)

* **🚫 เวลาที่บล็อกไว้ ไม่นับเป็นคิวนวดอีกแล้ว** — ตัวเลข **N✓** ใต้ชื่อหมอนวดบนตาราง นับเฉพาะลูกค้าจริง
  (เดิมนับบล็อกรวมไปด้วย เช่น มีแค่บล็อก 1 อันก็ขึ้น 1✓) ชั่วโมง "booked" ไม่นับบล็อกอยู่แล้ว
* แอป Android **v1.5.2** — **ติดตั้งทับแอปเดิมได้เลย ห้ามถอนการติดตั้งก่อน**

---

## อัปเดต — 18 ตุลาคม 2026 — บัตรกำนัล: แบ่งจ่าย, แก้ไขรายละเอียดภายหลัง, ส่งอีเมลซ้ำ (แอป Android v1.5.1)

* **ขายบัตรกำนัลแบบ Split (แบ่งจ่าย)** — กด Split แล้วจะมีช่อง **เงินสด £** และ **บัตร £** ให้กรอก
  พิมพ์ช่องหนึ่ง อีกช่องจะเติมยอดที่เหลือให้อัตโนมัติ ต้องรวมกันได้เท่าราคาจึงจะออกบัตรได้
  รายงาน Trading และ Z Report จะแยกยอดเงินสดกับบัตรให้ถูกต้อง ปิดยอดได้ตรง
* **แก้ไขรายละเอียดบัตรกำนัล / แพ็กเกจครั้ง ภายหลังได้** — Admin → Vouchers → แตะบัตร → **✏️ Edit details**
  - ชื่อผู้ซื้อ, ชื่อผู้รับ, อีเมล, โน้ต — พนักงานทุกคนแก้ได้ (เวลาร้านยุ่ง กรอกทีหลังได้)
  - ราคา, วิธีจ่าย, ทรีตเมนต์ และจำนวนครั้งของแพ็กเกจ — ผู้จัดการ/แอดมินเท่านั้น
  - ส่วนที่ใช้ไปแล้วจะไม่หาย (เช่น ใช้ไป 2 ครั้ง จะตั้งให้น้อยกว่า 2 ไม่ได้)
* **📧 ส่ง / ส่งบัตรกำนัลทางอีเมลซ้ำ** — ในหน้าบัตรจะเห็นว่า "ส่งแล้ววันที่…" หรือ "ยังไม่ได้ส่ง" พร้อมปุ่มส่ง
  ถ้ายังไม่มีอีเมล พิมพ์อีเมลแล้วกดส่งได้เลย
* แอป Android **v1.5.1** — **ติดตั้งทับแอปเดิมได้เลย ห้ามถอนการติดตั้งก่อน**

---

## อัปเดต — 4 ตุลาคม 2026 — แอป Android v1.5.0: สแกน QR บัตรกำนัลด้วยกล้อง

* ตอนชำระเงิน กด **🎁 Voucher → 📷 Scan** แล้วส่องกล้องแท็บเล็ตไปที่ QR บนบัตรกำนัลของลูกค้า
  (ใน Apple/Google Wallet หรือในอีเมล) ระบบจะกรอกรหัสและตรวจบัตรให้ทันที
* ครั้งแรกที่สแกน แท็บเล็ตจะถามขออนุญาตใช้กล้อง — กด **Allow (อนุญาต)**
* **ติดตั้งทับแอปเดิมได้เลย ห้ามถอนการติดตั้งก่อน** (ถ้าถอนก่อน ข้อมูลร้านและการจับคู่แท็บเล็ตจะหายไป)
* บนหน้าเว็บ (เบราว์เซอร์) สแกนได้ตั้งแต่ 25 ก.ย. และเครื่องสแกนบาร์โค้ดแบบ USB ใช้ได้เลยโดยไม่ต้องตั้งค่า

---

## อัปเดต — 27 กันยายน 2026 — หน้าจองออนไลน์: 1 การ์ดต่อ 1 ทรีตเมนต์

* ในหน้าจองออนไลน์ แต่ละทรีตเมนต์เป็น**การ์ดเดียว** มีปุ่มเลือกความยาว (เช่น 45 / 60 / 90 / 120 นาที) พร้อมราคาอยู่ในการ์ดนั้น
  ลูกค้าไม่ต้องเลื่อนหาอีกต่อไป (Highbury จาก 22 การ์ด เหลือ 6)
* ชื่อทรีตเมนต์ในระบบไม่เปลี่ยน — ใบเสร็จ รายงาน และ Treatwell ยังเหมือนเดิม

---

## อัปเดต — 25 กันยายน 2026 — ชี้เมาส์ที่การ์ดนัด เห็นเบอร์โทรลูกค้า

* บนคอมพิวเตอร์ เอาเมาส์ชี้ที่การ์ดนัดในตาราง จะเห็น**ชื่อและเบอร์โทรลูกค้า** (และโน้ตถ้ามี) โดยไม่ต้องเปิดนัด
  เหมือนที่แอปบนแท็บเล็ตแสดงตอนแตะการ์ด

---

## อัปเดต — 20 กันยายน 2026 — แก้วันหมดอายุของบัตร/แพ็กเกจได้เอง

* เปิดบัตรหรือแพ็กเกจคอร์สใน Admin → Vouchers แล้วกด **"Change date"** ข้างวันหมดอายุ
  มีปุ่มลัด **+6 เดือน / +1 ปี / +2 ปี นับจากวันที่ขาย**
* ถ้าบัตรขึ้นว่า **Expired** เพราะใส่วันผิด พอแก้เป็นวันในอนาคต ระบบจะ**กลับมาเป็น Active ให้อัตโนมัติ**
* แพ็กเกจคอร์ส (session package) ยังจำกัดสิทธิ์เฉพาะ Admin ตามเดิม

---

## อัปเดต — 20 กันยายน 2026 (ดึก) — เมนู Admin บนมือถือใช้งานได้จริง

* เดิมเมนู Admin บนมือถือเป็นแถบเลื่อนซ้าย-ขวา เห็นแค่ 4–5 หัวข้อแรก ที่เหลือหลุดขอบจอ
  และหัวข้อที่เลือกอยู่สีกลืนกับพื้นจนอ่านไม่ออก
* ตอนนี้เป็น**ปุ่มเดียวบอกว่าอยู่หน้าไหน** กดแล้วเปิดรายการหัวข้อทั้งหมด**แยกเป็นหมวด**
  (Revenue / Clients / Spa / Settings) เลือกได้ในแตะเดียว หัวข้อปัจจุบันเป็นปุ่มสีขาวขอบทอง เห็นชัดเจน

---

## อัปเดต — 20 กันยายน 2026 (ค่ำ) — ย่อ-ขยายตารางนัดได้ + แก้แถบบนทับนาฬิกาในแอป

* **ย่อ-ขยายตารางนัดได้แล้ว** — ใช้**สองนิ้วหยิบ (pinch)** บนตาราง หรือกดปุ่ม **− / +** มุมขวาบนของตาราง
  * ย่อ (70%) = เห็นพนักงานครบทุกคนและเห็นหลายชั่วโมงพร้อมกัน เหมาะกับดูภาพรวมทั้งวัน
  * ขยาย (150–250%) = ช่องใหญ่ขึ้น อ่านชื่อลูกค้าได้เต็ม และลากย้ายนัดแม่นขึ้น
  * ตัวหนังสือยังคมชัด (ไม่ใช่การซูมภาพ) และระบบ**จำระดับซูมของเครื่องนั้นไว้** กดเลข % เพื่อกลับเป็น 100%
* **แก้แถบเมนูด้านบนถูกนาฬิกา/แบตเตอรี่ของเครื่องทับ** ในแอป Android (ตอนนี้เว้นระยะให้พอดีแล้ว)

---

## อัปเดตหน้าจอ — 20 กันยายน 2026 — ตารางนัดพอดีหน้าจอ (มือถือ/แท็บเล็ต/แอป)

* **ความกว้างคอลัมน์ปรับตามหน้าจออัตโนมัติ** เดิมคอลัมน์กว้างคงที่ (110px มือถือ / 154px คอม)
  ทำให้บนมือถือเห็นแค่ 2–3 คอลัมน์ ที่เหลือหลุดขอบจอ ตอนนี้คอลัมน์จะหารความกว้างที่มีให้พอดี
* **พนักงานที่หยุด (Off) จะถูกพับเก็บ** เมื่อหน้าจอแคบ เดิมคอลัมน์ "Off" 2 คอลัมน์แรกกินพื้นที่
  จนพนักงานที่ทำงานจริงหลุดออกนอกจอ · กดปุ่ม **"+ N off today"** เพื่อแสดงกลับได้ทุกเมื่อ
* ผลคือบนมือถือเห็นพนักงานที่ทำงานครบทุกคนในหน้าเดียว ไม่ต้องเลื่อนซ้าย-ขวา

---

## อัปเดต — 19 กันยายน 2026 — ชุดปรับปรุงตามคำขอลูกค้า (5 ข้อ)

### 🔎 ค้นหาลูกค้าเร็วขึ้น พิมพ์ตัวเดียวก็เจอ
* พิมพ์ตัวอักษรแรก รายชื่อจะกรองทันที (เดิมต้องรอ) ค้นได้ทั้ง **ชื่อ, ชื่อเล่น, เบอร์โทร, อีเมล** ไม่สนตัวพิมพ์เล็ก-ใหญ่
* ชื่อที่ **ขึ้นต้น** ด้วยตัวที่พิมพ์จะมาก่อนเสมอ เช่น พิมพ์ "S" → Smith, Sara มาก่อน
* เพิ่มช่อง **ชื่อเล่น (Nickname/alias)** ในข้อมูลลูกค้า ใช้ค้นหาได้ และแสดงข้างชื่อจริง

### 🚫 ลาก/ยืด-หดเวลาที่บล็อกได้โดยตรง
* **ย้าย:** ลากบล็อกไปเวลา/พนักงานอื่นได้เลย (เดิมต้องลบแล้วสร้างใหม่)
* **ยืด-หด:** ลากขอบบน-ล่างของบล็อกเพื่อแก้เวลาเริ่ม/สิ้นสุด ระบบบันทึกให้อัตโนมัติ ถ้าชนคิวอื่นจะเตือน

### 🔐 สร้าง "ตำแหน่ง" เองได้ + กำหนดสิทธิ์การกระทำ
* Admin → Roles & Permissions: **เพิ่มตำแหน่งใหม่เองได้** (เช่น Senior Therapist) แล้วเลือกให้เห็นเมนูไหน (ซ่อน/ดู/แก้ไข)
* เพิ่มสิทธิ์**การกระทำ**: เพิ่ม-ย้าย-ยกเลิกนัด, คืนเงิน, ลบบิล, ขาย/แก้ไขแพ็กเกจคอร์ส
* นำไปผูกกับพนักงานได้ที่ Admin → Staff · Admin มีสิทธิ์เต็มเสมอ · ค่าเริ่มต้นเหมือนเดิมทุกอย่าง

### 🎟 แพ็กเกจคอร์ส (Session package) = Admin เท่านั้น
* ขาย/แก้ไข/ยกเลิกแพ็กเกจคอร์ส สงวนไว้สำหรับ Admin พนักงานอื่นจะไม่เห็นปุ่มและระบบจะปฏิเสธที่เซิร์ฟเวอร์ด้วย
* เจ้าของร้านเปิดสิทธิ์ให้ตำแหน่งอื่นได้ที่หน้า Roles & Permissions · **บัตรของขวัญ (gift voucher) ไม่กระทบ**

### 💳 แยกเงินออนไลน์ออกจากยอดหน้าร้าน
* ยอด **Card / Cash** ในรายงานประจำวัน = เงินที่รับ**ที่ร้าน**เท่านั้น (เครื่องรูดบัตร + เงินสด) ปิดยอดแล้วตรงกับเครื่องรูดบัตร
* บัตรของขวัญ/แพ็กเกจที่ลูกค้า**ซื้อผ่านเว็บไซต์** และเงินมัดจำออนไลน์ จะไปอยู่บรรทัด **"Online (website)"** แยกต่างหาก

---

## อัปเดตหน้าจอ — 9 กันยายน 2026 — ซูมได้ตามปกติ

* **ซูมเข้า-ออกได้ทุกที่** (หยิกหรือแตะสองครั้ง) สำหรับร้านที่เปิดโหมด "เว็บไซต์เดสก์ท็อป" บนมือถือแล้วซูมดูตารางนัด
  — ระบบเคยล็อกการซูมไว้ชั่วครู่ในเช้าวันนี้ ยกเลิกแล้ว
* ช่องกรอกข้อความเป็น 16px เพื่อไม่ให้ iPad ซูมเองเวลาแตะช่อง (อันนี้ยังคงไว้)

---

## อัปเดต — 8 กันยายน 2026 — โปรโมชันตามช่วงเวลา (เช่น 10:00–16:00 ลด 5%)

* ตั้งค่าที่ **Admin → Booking → Time-based promotions**: ตั้งชื่อโปร, % ส่วนลด, เวลาเริ่ม-สิ้นสุด, วันในสัปดาห์, และใช้กับ "ออนไลน์ + หน้าร้าน / ออนไลน์เท่านั้น / หน้าร้านเท่านั้น"
* ยึดตาม**เวลาเริ่มนัด**ของลูกค้า (ไม่ใช่เวลาที่กดจอง) นัดที่จองไว้ก่อนตั้งโปรจะไม่เปลี่ยนราคา
* **จองออนไลน์:** ช่องเวลาที่เข้าโปรจะมีป้าย "-5%" และหน้าชำระเงินแสดงส่วนลดเป็นบรรทัดแยก มัดจำ/ยอดจ่ายคิดจากราคาหลังลด
* **แชทบอท Tara:** จะบอกลูกค้าเองว่าช่วงเวลานั้นมีส่วนลด
* **หน้าร้าน:** ตอนเช็กเอาต์ บิลจะมีบรรทัดส่วนลดพร้อมชื่อโปรอัตโนมัติ และพิมพ์ลงใบเสร็จ
* ยังไม่ได้ตั้งค่าให้ร้านใดทั้งสิ้น เปิดใช้ได้เองเมื่อพร้อม

---

## อัปเดต — 7 กันยายน 2026 (บ่าย) — ลากเพื่อบล็อกเวลา + ล็อกแก้ไขข้อมูลย้อนหลัง

### 🚫 ลากเพื่อบล็อกเวลา (ทำใหม่)
* **เมาส์:** กดที่ช่องว่างบนตารางแล้วลากลงได้ทันที (ไม่ต้องกดค้าง) ปล่อยแล้วหน้าต่าง Block Time เปิดพร้อมเวลาเริ่ม-จบ
* **แท็บเล็ต:** แตะปุ่ม **🚫 Block** ให้เข้าโหมดบล็อก (แถบสีเทาขึ้นด้านบน) แล้วใช้นิ้วลากบนตารางได้เลย
  ตารางจะไม่เลื่อนระหว่างลาก แตะ **Done** เมื่อเสร็จ — เดิมเบราว์เซอร์แย่งท่าทางไปเป็นการเลื่อนหน้าจอ จึงลากไม่ติด

### 🔒 ห้ามแก้ไขข้อมูลย้อนหลัง (ตั้งค่าได้ต่อบทบาท)
* Admin → Roles & Permissions → แถว **Prevent editing past records** ติ๊กให้บทบาทที่ต้องการ (เช่น Reception)
* เมื่อเปิด บทบาทนั้น**ดู**ข้อมูลเก่าได้ตามปกติ แต่**แก้ไขไม่ได้**: นัดของวันที่ผ่านมา (แก้/ย้าย/ยกเลิก/ต่อเวลา/มัดจำ),
  ตารางเวรวันที่ผ่านมา, บิลของวันที่ผ่านมา (จ่าย/ส่วนลด/คืนเงิน/ลบ), และ petty cash ที่ลงวันที่ย้อนหลัง
* วันนี้และอนาคตแก้ได้ตามปกติ · Admin ไม่ถูกล็อกเสมอ · ระบบบังคับทั้งหน้าจอและเซิร์ฟเวอร์

---

## อัปเดตคลาวด์ — 7 กันยายน 2026 — แก้แชทบอท Tara (จองผิดวัน / ลิงก์ชำระเงินใช้ไม่ได้)

* **วันที่ถูกต้องแน่นอน** — เดิมบอทได้รับแค่วันที่แบบ UTC ไม่มีชื่อวัน และเวลาว่างเป็นรหัส UTC ต้องแปลงเอง
  จึงมีโอกาสตอบ "เสาร์" ทั้งที่ลูกค้าขอ "ศุกร์" ตอนนี้บอทได้รับปฏิทิน 8 วันข้างหน้า (ชื่อวัน + วันที่ เวลาอังกฤษ)
  และทุกช่องเวลามีป้ายอ่านง่าย เช่น "Friday 11 September, 15:00" ซึ่งบอทต้องใช้อ่านยืนยันเสมอ
* **ลิงก์ชำระเงินใช้ได้ 30 นาที** — เดิมระบบจองล่วงหน้าให้ 15 นาทีแล้วยกเลิกลิงก์ทันที ลูกค้าที่กดช้ากว่านั้นจะเจอลิงก์หมดอายุ
  ตอนนี้การถือคิวและลิงก์หมดอายุพร้อมกันที่ 30 นาที
* **แชทบนเว็บไซต์ถามเบอร์/อีเมลก่อนจอง** — เดิมบอทบอกว่า "จะใช้เบอร์ WhatsApp นี้" ทั้งที่คุยผ่านเว็บ (ไม่มีเบอร์)
  และลูกค้าที่จ่ายเงินแล้ว**ไม่ได้รับการยืนยันใด ๆ** ตอนนี้ลูกค้าเว็บจะได้อีเมลยืนยัน + SMS หลังชำระเงิน
* **บอทไม่ "ล่ม" กลางบทสนทนา** — แก้บั๊กหน่วยความจำแชทที่ทำให้บอทตอบว่า "I'm having a little trouble" แล้วส่งต่อให้พนักงานเอง

---

## อัปเดตหน้าจอ — 7 กันยายน 2026 — ปรับให้ใช้บน iPad/แท็บเล็ตได้ดีขึ้น

* **ตารางนัดไม่บี้อีกต่อไป** — เดิมระบบพยายามยัดทั้งวัน (09:00–22:00) ให้พอดีจอ ทำให้บน iPad
  ช่อง 1 ชั่วโมงสูงแค่ ~35px นัด 30 นาทีเหลือ ~17px กดไม่ถูก ตอนนี้ช่องชั่วโมงบนจอสัมผัสสูงอย่างน้อย 56px
  แล้วเลื่อนขึ้นลงแทน (บนคอม 40px)
* **ลากนัดด้วยนิ้วได้แล้ว** — กดค้างที่นัด ~0.3 วินาที (เครื่องสั่นเบา ๆ) แล้วลากไปช่อง/พนักงานที่ต้องการ ปล่อยแล้วระบบถามยืนยันก่อนย้าย
* **↔ Move — ย้ายนัดด้วยการแตะ** — บนจอสัมผัสลากนัดไม่ได้ (ข้อจำกัดของเบราว์เซอร์) ตอนนี้แตะนัด → ปุ่ม **↔ Move** →
  แตะช่องเวลา/พนักงานปลายทาง → ระบบถามยืนยันก่อนย้าย (บนคอมใช้ได้เหมือนกัน)
* **ปุ่มและช่องกรอกใหญ่ขึ้นบนจอสัมผัส** (สูงอย่างน้อย 44px ตามมาตรฐาน Apple) ตัวอักษรในช่องกรอก 16px
  จึงไม่ถูก iPad ซูมเองเวลาแตะ และไม่ต้องรอ 0.3 วินาทีหลังแตะปุ่ม
* **กดค้างบนตารางไม่เด้งเมนูคัดลอกข้อความของ iPad** อีกต่อไป (เกี่ยวกับฟีเจอร์กดค้างเพื่อบล็อกเวลา)
* **ใส่ PIN ผิด** จะขึ้นว่า "Wrong PIN — try again" (เดิมขึ้น "unauthenticated" ซึ่งอ่านไม่รู้เรื่อง)

---

## อัปเดตคลาวด์ — 6 กันยายน 2026 — ชุดปรับปรุงตามคำขอลูกค้า (7 ข้อ)

### 🔔 แจ้งเตือนจองใหม่แบบเรียลไทม์
* เมื่อมีการจองเข้ามาจาก**เว็บไซต์ / Treatwell / Fresha** หน้าจอเครื่องขายจะเด้งการ์ดมุมขวาบน
  "New booking received — ชื่อลูกค้า" พร้อมเสียงเตือนสั้น ๆ และปุ่ม **View** กดแล้วกระโดดไปวันนั้นบนตารางนัดทันที
* การจองที่พนักงานคีย์เองที่เครื่อง (โทร/วอล์กอิน) จะไม่เด้ง
* หมายเหตุ: เบราว์เซอร์จะยอมเล่นเสียงหลังจากมีการแตะหน้าจอครั้งแรกของวัน (กฎของเบราว์เซอร์ ไม่ใช่ของระบบ)

### 💳 ส่งลิงก์ชำระเงินทางอีเมล / SMS
* หน้า Admin → Payments สร้างลิงก์แล้วเลือกได้ว่า **✉️ ส่งอีเมล**, **📱 ส่ง SMS** หรือ **📋 คัดลอกลิงก์**
* ลิงก์ที่ส่งเป็นลิงก์สั้นของร้าน (เช่น `…/pay/AB23CD45`) SMS จึงเป็น 1 ข้อความ (~4p)
* รายการลิงก์ล่าสุดจะบอกว่าส่งทางไหนไปแล้ว

### ⏱ ต่อเวลานวด (Extend booking)
* เลือกนัดที่กำลังทำอยู่ → ปุ่ม **⏱ Extend** → เลือก +15 / +30 / +45 / +60 นาที
* ระบบคิดราคาเพิ่มให้อัตโนมัติ (อัตราเดียวกับทรีตเมนต์ แก้ตัวเลขได้) และเพิ่มบรรทัด "Extended time" ลงบิลถ้าเปิดบิลแล้ว
* ถ้าพนักงานคนเดิม**มีคิวถัดไป** ระบบจะเตือนและเสนอ**พนักงานคนอื่นที่ว่าง**ให้รับช่วงต่อ กดชื่อได้เลย
* นัดที่ต่อเวลาจะมีดาว ⭐ บนตาราง

### 🖱 ลากย้ายนัดแม่นยำขึ้น
* ขณะลาก จะเห็นกรอบสีทองบอกเวลาและพนักงานปลายทางล่วงหน้า (สแนปทุก 15 นาที)
* ปล่อยแล้วระบบถาม "Move appointment to 14:15 with Aoy?" ก่อนย้ายจริง ป้องกันการลากพลาด

### 🚫 กดค้างแล้วลากเพื่อบล็อกเวลา
* กดค้างช่องว่างบนตาราง ~0.4 วินาที แล้วลากลงเพื่อเลือกเวลาสิ้นสุด ปล่อยแล้วหน้าต่าง Block Time จะเปิดพร้อมเวลาเริ่ม-จบให้เลย

### 🔐 กำหนดสิทธิ์ตามบทบาท (Roles & Permissions)
* Admin → Settings → **Roles & Permissions**: ตารางเลือกได้ว่า Manager / Reception / Therapist เห็นเมนูไหน
  เป็น **ซ่อน / ดูอย่างเดียว / ดูและแก้ไข** รวมถึง**สิทธิ์ให้ส่วนลด**ที่หน้าชำระเงิน
* Admin มีสิทธิ์เต็มเสมอ ค่าเริ่มต้นเหมือนเดิมทุกอย่าง (Manager เต็ม, Reception/Therapist ไม่เห็นเมนู Admin)
* ระบบบังคับสิทธิ์ทั้งที่หน้าจอและที่เซิร์ฟเวอร์

### 🔎 Treatwell
* ตรวจสอบตัวอ่านอีเมล Treatwell แล้ว ผ่านทั้ง 35 กรณีทดสอบ (ชื่อ, เบอร์, ทรีตเมนต์, เวลา, ราคาที่จ่าย, สถานะจ่ายแล้ว/ยังไม่จ่าย)
* ⚠️ Treatwell ไม่มี API และอีเมลของ Treatwell**ไม่มีช่องโน้ตลูกค้า** จึงซิงก์โน้ตไม่ได้
* ถ้าพบเคสที่ข้อมูลไม่ตรง กรุณาส่งอีเมล Treatwell ฉบับนั้นพร้อมภาพหน้าจอจากเครื่อง จะแก้ให้ตรงจุด

---

## อัปเดตคลาวด์ — 1 กันยายน 2026 (ค่ำ)

### SMS ยืนยันการจอง — สั้นลง ถูกลง 3 เท่า

* ข้อความ SMS ยืนยันการจองที่ส่งให้ลูกค้าถูกเขียนใหม่ให้**สั้นและใช้เฉพาะตัวอักษรมาตรฐาน**
  ตัวอย่าง: `Highbury Thai Massage: booking confirmed - Thai Massage 60 min, Tue 1 Sept, 14:00. Ref #1234.`
* เดิมข้อความมีเครื่องหมาย "—" (ขีดยาว) ซึ่งทำให้ระบบ SMS นับเป็นข้อความพิเศษ
  1 ข้อความถูกคิดเงินเป็น 3 ข้อความ (≈ 13p แทนที่จะเป็น 4p) — ตอนนี้คิด 1 ข้อความเสมอ
* ชื่อทรีตเมนต์ที่ยาวมากจะถูกตัดให้พอดี แต่วัน-เวลาและเลขอ้างอิงจะอยู่ครบเสมอ
* ลูกค้าที่**ตอบกลับ** SMS จะไม่ได้รับข้อความอัตโนมัติภาษาอังกฤษจากระบบ SMS อีกต่อไป
  (เดิมมีข้อความหุ่นยนต์ตอบกลับและคิดเงินร้านทุกครั้ง) — ตอนนี้เงียบและไม่มีค่าใช้จ่าย
  > หมายเหตุ: เบอร์ SMS เป็นเบอร์ส่งอย่างเดียว ร้านจะ**ไม่เห็น**ข้อความที่ลูกค้าตอบกลับ
  > ลูกค้าที่ต้องการเลื่อนนัดต้องโทรหรือใช้ลิงก์ในอีเมลยืนยันเหมือนเดิม

---

## อัปเดตคลาวด์ — 1 กันยายน 2026

### พนักงานที่ไม่มีตารางเวร = หยุด (ไม่โชว์บนตารางนัดอีกต่อไป)

เดิมพนักงานที่**ยังไม่ได้ใส่ตารางเวรเลย**จะถูกระบบถือว่า "ทำงานทุกวันเต็มวัน"
(กติกาเก่าจากสมัยก่อนมีระบบเวร) ทำให้ชื่อโผล่บนตารางนัดทั้งที่วันนั้นหยุด
ตอนนี้: ร้านที่ใช้ระบบเวรอยู่แล้ว พนักงานที่เวรว่างเปล่าจะแสดงเป็น **Off**
และจองคิวให้ไม่ได้ จนกว่าจะใส่เวรใน Admin → Rota (หรือใส่ override
รายวันสำหรับวันที่มาทำงานพิเศษ)

> ⚠️ เช็กหน้า Admin → Rota สักครั้ง: พนักงานที่**มาทำงานจริง**ทุกคน
> ต้องมีตารางเวร ไม่งั้นจะรับคิวไม่ได้

---

## อัปเดตคลาวด์ — 31 สิงหาคม 2026

### ระบบบันทึกคนลงคิว (Booking Audit Trail)

* ทุกการจองบันทึกอัตโนมัติว่า**ใครเป็นคนลงคิว** และ**ใครแก้ไขล่าสุด**
  (จากบัญชีที่ล็อกอินอยู่) — เปิดดูได้ในหน้าต่างแก้ไขนัด:
  "Created by … — last edited by …"
* การจองจากเว็บ/Treatwell/Fresha แสดงเป็น System พร้อมระบุช่องทาง
* หน้า Reports มีแท็บใหม่ **📝 Booking audit** — ดูยอดการลงคิวของพนักงาน
  แต่ละคน กรองตามชื่อได้ (เฉพาะ Admin/Manager) — ถ้าลงคิวผิดเวลา ผิดหมอนวด
  หรือจองซ้ำ ตรวจย้อนได้ทันทีว่าใครเป็นคนทำ
* รายงานประจำวันแสดง **"🛎 On-duty reception"** (จากตารางเวร) และ
  สรุปว่าใครลงคิวไปกี่รายการในวันนั้น
* แถบ 🛎 บนหน้าตารางนัดนับรวมพนักงานต้อนรับที่ล็อกอินอยู่บนเครื่องด้วย
  (แม้ไม่ได้อยู่ในตารางเวร)

> เริ่มบันทึกตั้งแต่ 31 ส.ค. 2026 — การจองก่อนหน้านั้นแสดงเป็น System

---

## อัปเดตคลาวด์ — 30 สิงหาคม 2026 (ชุดคำขอจากลูกค้า)

### ไอคอนบนตารางนัด
* **❤️ ลูกค้าเจาะจงหมอนวด** (เปลี่ยนจาก ⭐ เดิม)
* **⭐ ต่อเวลา** — ขึ้นอัตโนมัติเมื่อคิวยาวกว่าเวลามาตรฐานของทรีตเมนต์
* **🤰 ลูกค้าตั้งครรภ์** — อ่านจากแบบสอบถามสุขภาพอัตโนมัติ พร้อมเช็กว่า
  หมอนวดที่ได้รับมอบหมายมีความเชี่ยวชาญนวดคนท้องหรือไม่ (เขียว = มี,
  แดง = ต้องตรวจสอบ) ทั้งบนตารางนัดและฟอร์มจอง — ตั้งความเชี่ยวชาญได้ที่
  Admin → Therapists → specialisms

### วอเชอร์อภินันทนาการ (Complimentary)
ขายวอเชอร์แบบ **🎁 Comp (ให้ฟรี)** ได้แล้ว — ใส่มูลค่า 0 ได้
ระบบแยกบัญชีให้อัตโนมัติ ไม่ปนกับรายได้ทุกรายงาน และมีตารางสรุป
"Complimentary vouchers" ของตัวเองในหน้า Reports

### บล็อกเวลา
* ตัวเลือกละเอียดขึ้น: **15 / 30 / 45 นาที / 1 ชม. / 1½ ชม. / 2 ชม.**
* เอา Half day และ Rest of day ออก — วันหยุดทั้งวันให้ตั้งที่
  Admin → Rota (day off) ซึ่งระบบคิดถูกต้องกว่า
* **เวลาที่ถูกบล็อกไม่นับรวมในชั่วโมงทำงาน** ("Xh booked") อีกต่อไป

### สิทธิ์การเข้าใช้งาน (Reception แยกจาก Admin)
* สร้างบัญชี Receptionist แยกได้ที่ Admin → Staff (มี PIN ของตัวเอง —
  มีอยู่แล้ว แนะนำให้ใช้)
* เข้มขึ้นฝั่งเซิร์ฟเวอร์: พนักงานต้อนรับ**เปิดรายงานเงินไม่ได้แล้ว**
  (Trading / Z Report / ยอดหมอนวด / วอเชอร์) แก้เมนูทรีตเมนต์ไม่ได้
  ส่งอีเมลแคมเปญไม่ได้ — งานหน้าร้าน (จอง, ลูกค้า, เก็บเงิน, ขายวอเชอร์)
  ทำได้ครบเหมือนเดิม

### ตารางเวรพนักงานต้อนรับ
ใส่เวรของ Receptionist ในหน้า Admin → Rota ได้แล้ว (มีป้าย 🛎)
และหน้าตารางนัดจะแสดง **"🛎 Reception: ชื่อ (เวลา)"** ให้เห็นทุกวัน
ว่าใครประจำหน้าร้าน

> หมายเหตุ: เรื่องราคา Treatwell ไม่ตรงกับอีเมล — ตรวจระบบแล้วพบว่าบิล
> คิดตามราคาในอีเมลถูกต้อง (ราคาบนเมนูร้านกับราคา Treatwell ต่างกันเพราะ
> Treatwell บวกค่าคอมมิชชัน) ถ้าเจอเคสที่ราคาผิดจริง รบกวนส่งเลข
> booking ref มา 1 ตัวอย่างเพื่อตามต่อ

---

## อัปเดตคลาวด์ — 29 สิงหาคม 2026

### 🔴 กันเงินหายจากการจอง Treatwell แบบ "ยังไม่จ่าย"

Treatwell ส่งการจองของ**ลูกค้าเก่า (repeat customer)** มาแบบไม่หักค่าคอมมิชชัน
แต่ก็**ไม่เก็บเงินให้ด้วย** — อีเมลจะเขียนว่า "Status: Unpaid" และร้านต้องเก็บ
เงินเต็มจำนวนเองที่หน้าร้าน เดิมระบบถือว่าการจองจาก Treatwell จ่ายครบแล้ว
ทุกใบ ถ้าพนักงานกดปิดบิลด้วยปุ่ม Treatwell (รับ £0) เงินจะหายเงียบ ๆ ตอนนี้:

- ระบบอ่านสถานะจากอีเมลเอง: จองแบบ "Unpaid" จะขึ้น**แถบแดงที่หน้าชำระเงิน**
  "ลูกค้ายังไม่จ่าย — เก็บ £XX ด้วยเงินสดหรือบัตร"
- ปุ่ม Treatwell/Fresha จะไม่ยอมปิดบิล £0 สำหรับการจองแบบนี้ และเซิร์ฟเวอร์
  ก็ปฏิเสธด้วย (เครื่องที่ยังไม่อัปเดตก็ปิดข้ามไม่ได้ — เงินร้านไม่หาย)
- ถ้า Treatwell เก็บเงินให้จริง พนักงานเปลี่ยนประเภทการจ่ายเป็น "Full"
  ในหน้าแก้ไขนัดได้ แล้วปิดบิลตามปกติ (มีตัวเลือกใหม่ 🔴 Unpaid ด้วย)
- การจองแบบจ่ายครบ (Prepaid) ใช้งานเหมือนเดิมทุกอย่าง

### ⏱ บล็อกเวลาเริ่มที่ 15 นาที

ปุ่ม 🚫 Block เพิ่มตัวเลือก **15 นาที** (จากเดิมเริ่มที่ 30 นาที)
เหมาะกับพักสั้น ๆ หรือกันเวลาเก็บกวาดห้อง

---

## เวอร์ชัน 0.2.50 — 27 สิงหาคม 2026

### 🎟 วอเชอร์แบบคอร์ส ใช้กับทรีตเมนต์ต่างเวลาได้แล้ว (จ่ายส่วนต่าง)

เดิมวอเชอร์แบบคอร์ส (เช่น "นวดไทย 60 นาที 5 ครั้ง") ใช้ได้เฉพาะ
ทรีตเมนต์ที่นาทีตรงกันเท่านั้น — ถ้าลูกค้าอยากนวด 90 นาที ระบบจะปฏิเสธ
ตอนนี้:

- **ลูกค้าเลือกทรีตเมนต์ที่นานกว่าคอร์ส** (เช่น มีคอร์ส 60 นาที แต่วันนี้
  อยากนวด 90 นาที): หน้าจอชำระเงินจะแจ้งว่า 1 ครั้งของคอร์สมีมูลค่ากี่ปอนด์
  (ราคาคอร์ส ÷ จำนวนครั้ง) พนักงานกดยืนยัน ระบบจะตัดคอร์ส 1 ครั้ง
  เป็นส่วนลดตามมูลค่านั้น แล้วแสดง**ส่วนต่างที่ลูกค้าต้องจ่ายเพิ่ม**
  ให้เก็บเป็นเงินสดหรือบัตรตามปกติ
- **ลูกค้าเลือกทรีตเมนต์ที่สั้นกว่าคอร์ส** (เช่น มีคอร์ส 90 นาที แต่วันนี้
  นวดแค่ 60 นาที): ระบบจะเตือนก่อนว่า "จะถูกตัดเต็ม 1 ครั้ง ไม่มีเงินทอน"
  ถ้าพนักงานยืนยัน บิลจะปิดตามปกติ
- นาทีตรงกันเหมือนเดิม → ใช้งานเหมือนเดิมทุกอย่าง ไม่มีอะไรเปลี่ยน

### 🔒 กันปิดบิลผิดโดยไม่ตั้งใจ

ฝั่งเซิร์ฟเวอร์มีด่านตรวจใหม่: ถ้าวอเชอร์ที่ใช้ครอบคลุมแค่บางส่วนของบิล
ระบบจะ**ไม่ยอมให้ปิดบิลทั้งใบเป็น "วอเชอร์"** และจะบอกยอดที่ยังค้างชัดเจน
— แม้เครื่องที่ยังไม่ได้อัปเดตก็ปิดข้ามส่วนต่างไม่ได้ เงินร้านไม่หายแน่นอน
(วอเชอร์จากระบบเก่า / "Already paid" ยังใช้ได้ตามปกติ)

### 🚫 ปุ่มบล็อกเวลาแบบกดเดียว

บล็อกเวลาในตารางนัดง่ายขึ้นมาก — ไม่ต้องเลือกทรีตเมนต์ ไม่ต้องเลือกลูกค้า:

- ปุ่ม **🚫 Block** ใหม่บนหน้าตารางนัด: เลือกพนักงาน เวลาเริ่ม
  กดเลือกระยะเวลา (ปุ่มลัด 30 นาที / 1 ชม. / ครึ่งวัน ฯลฯ)
  ใส่เหตุผลได้ถ้าต้องการ แล้วกดบันทึก — จบ
- ในฟอร์มจองปกติมีทางลัด "แค่บล็อกเวลานี้" ด้วย
- ช่วงที่บล็อกจะแสดงเป็นแถบสีเทา ลบได้ด้วยปุ่ม 🗑 อย่างเดียว
  เก็บเงินไม่ได้ (กันกดผิด) และไม่ส่งอีเมล/การแจ้งเตือนหาใคร

### การอัปเดตนี้มีผลที่ไหนบ้าง

- ✅ ระบบคลาวด์และหน้าจอทิลของทุกร้านอัปเดตแล้วอัตโนมัติ (27 ส.ค. 2026)
- 🖥 โปรแกรมทิลบนเครื่อง (desktop) รุ่น v0.2.50 — รอไฟล์ติดตั้งชุดใหม่
  แล้วค่อยอัปเดตที่หน้าร้าน

---

## เวอร์ชันก่อนหน้า (สรุปย่อ)

- **19 ส.ค. 2026** — การแจ้งเตือนอีเมล/SMS แยกตามช่องทางการจอง,
  รองรับการชำระผ่าน Fresha marketplace, บล็อกเวลาแบบผูกทรีตเมนต์
- **16 ส.ค. 2026** — รายงานเงินมัดจำ 100% แสดงยอดชัดเจนไม่กำกวม
- **14 ส.ค. 2026** — เรียงลำดับรายชื่อลูกค้า + ปุ่มกลับขึ้นบนสุด,
  วิดเจ็ตจองออนไลน์ทนต่อ CSS ของเว็บไซต์ร้านมากขึ้น,
  แก้ปุ่มในหน้าต่างป๊อปอัปถูกแถบเมนูล่างบังบนมือถือ
- **13 ส.ค. 2026** — บันทึกค่าใช้จ่ายเงินสดย่อย (petty cash)
  ในแท็บ Trading และ Reports

## 20 ก.ย. 2026 — ปุ่ม "เชื่อมต่อ LINE" ย้ายมาอยู่หน้าแอปมือถือด้วย

**ปัญหา** สวิตช์ "แจ้งเตือนทาง LINE" อยู่ที่ **แอดมิน → แอปมือถือ** แต่ปุ่มที่ใช้เชื่อมต่อจริง ๆ
อยู่คนละหน้า คือ **แอดมิน → ตั้งค่า** เจ้าของร้านจึงหาไม่เจอ

**แก้แล้ว**
- การ์ด "แจ้งเตือนการจองทาง LINE" แสดงทั้งสองหน้า อยู่ตรงไหนก็กดเชื่อมต่อได้ทันที
- บอกชื่อบัญชีที่ต้องแอดชัดเจน: **SiamEPOS Spa (@581wkiqk)** พร้อมลิงก์เปิด LINE ให้เลย
- ช่องกรอกไอดีเองเขียนกำกับว่า ไอดีที่ระบบใช้คือรหัสขึ้นต้นด้วย **U** ยาว 33 ตัว
  **ไม่ใช่ชื่อที่ใช้ค้นหาใน LINE** เช่น `maprang_life` (สองอย่างนี้แปลงกันไม่ได้)

**วิธีเชื่อมต่อ** แอดมิน → แอปมือถือ (หรือ ตั้งค่า) → กด **Connect LINE** → ได้รหัส `SPA-XXXX`
→ แอด **SiamEPOS Spa** ใน LINE แล้วส่งรหัสนั้นไป → หน้าจอขึ้น "เชื่อมต่อแล้ว" เอง

## 20 ก.ย. 2026 — เห็นโน้ตของการจองได้เลย ไม่ต้องกดเข้าไปดู

**ปัญหา** ถ้าการจองมีหมายเหตุ พนักงานต้องกดเปิดการ์ดทีละใบถึงจะรู้ว่ามีหรือไม่มี

**แก้แล้ว** บนตารางเวลา (เวอร์ชันเว็บ)
- การ์ดที่มีหมายเหตุจะมีแถบสีเหลืองเล็ก ๆ ที่ขอบล่าง ขึ้นไอคอน 📝 พร้อมข้อความเท่าที่พอดีความกว้าง
- **เอาเมาส์ชี้ที่การ์ด** จะขึ้นกล่องแสดงหมายเหตุทั้งหมด (ใช้ได้กับคอมพิวเตอร์/เมาส์)
- บนจอสัมผัสที่ไม่มีเมาส์ ยังเห็นแถบล่างได้ และกดเข้าไปอ่านเต็มได้เหมือนเดิม
- เพิ่ม 📝 ในคำอธิบายสัญลักษณ์ด้านล่างตาราง
- เวลาที่ถูกบล็อก (🚫) ไม่เปลี่ยน เพราะเหตุผลของการบล็อกแสดงเป็นชื่อการ์ดอยู่แล้ว

**หมายเหตุ** แอป Android ต้องรอเวอร์ชันถัดไปถึงจะได้ฟีเจอร์นี้

## 20 ก.ย. 2026 — แก้บั๊ก: วอชเชอร์ขึ้น "server error" ตอนจะรับเงิน

**อาการ** ที่ไฮบิวรี่ กรอกโค้ดวอชเชอร์แล้วขึ้น **server error** สีแดง รับเงินลูกค้าไม่ได้

**สาเหตุ** ตอนแก้วันหมดอายุของวอชเชอร์ใบนั้น มีการพิมพ์ **ปีเกินไปหนึ่งหลัก**
(ช่องกรอกวันที่ของเบราว์เซอร์ยอมรับปีได้ถึง 275760) ระบบจึงบันทึกปีเป็น 202666
พอจะเช็กว่าหมดอายุหรือยัง โปรแกรมอ่านปีที่ยาวขนาดนั้นไม่ได้ จึงพังทุกครั้งที่ค้นหาวอชเชอร์ใบนี้
**เงินและวอชเชอร์ของลูกค้าไม่ได้มีปัญหาอะไร**

**แก้แล้ว 3 ชั้น**
- การเช็กวันหมดอายุไม่พังอีกแล้ว ไม่ว่าในช่องจะมีอะไรอยู่ ถ้าอ่านวันที่ไม่ได้
  ระบบจะถือว่า **ยังไม่หมดอายุ** (ปฏิเสธวอชเชอร์ดี ๆ เพราะพิมพ์วันผิด แย่กว่า)
- ตอนบันทึกวันหมดอายุ ถ้าปีผิดปกติ ระบบจะ **ไม่บันทึกและแจ้งเตือน** ทันที
- ช่องกรอกวันที่จำกัดไม่เกินปี 2100 แล้ว พิมพ์ปี 6 หลักไม่ได้อีก

**สิ่งที่ต้องทำ** แก้วันหมดอายุของวอชเชอร์ `SPA-S3DJU3NJ` ให้เป็นวันที่ต้องการจริง ๆ
ที่ แอดมิน → วอชเชอร์ → ค้นหาโค้ด → แก้วันหมดอายุ

## 20 ก.ย. 2026 — แอป v1.3.0: ล็อกอินด้วย PIN อย่างเดียว + ออกจากระบบอัตโนมัติ

**1. ล็อกอินด้วย PIN อย่างเดียว** ไม่ต้องกดชื่อตัวเองก่อนแล้ว พิมพ์ PIN แล้วระบบรู้เองว่าเป็นใคร
- **PIN ของแต่ละคนต้องไม่ซ้ำกัน** ถ้ามีคนใช้ PIN ซ้ำกัน ระบบจะ **ไม่ให้เข้า** และบอกให้เจ้าของร้านแก้ที่ แอดมิน → พนักงาน
  (ระบบเลือกที่จะไม่เดา ดีกว่าให้เข้าระบบเป็นชื่อคนอื่นโดยไม่รู้ตัว)
- หน้าล็อกอินไม่แสดงรายชื่อพนักงานให้ลูกค้าที่ยืนอยู่หน้าเคาน์เตอร์เห็นอีกต่อไป

**2. ออกจากระบบอัตโนมัติเมื่อไม่มีคนใช้** ค่าเริ่มต้น 2 นาที
- มีคำเตือนนับถอยหลัง 20 วินาทีก่อน แตะหน้าจอที่ไหนก็ได้เพื่อใช้งานต่อ
- ตั้งเวลาหรือปิดได้ที่ แอดมิน → ตั้งค่า → "ออกจากระบบเมื่อไม่ได้ใช้งาน" (1 / 2 / 5 / 10 / 30 นาที / ไม่ต้อง)

**3. ลากย้ายการจองชัดขึ้น** เดิมมีกล่องเส้นประขึ้นมาดูเหมือนการจองอีกใบ ทำให้พนักงานสับสน
ตอนนี้เป็นเส้นบอกตำแหน่งพร้อมเวลาที่จะไปลง

**4. โน้ตของการจองเห็นบนตาราง** (เหมือนเวอร์ชันเว็บ)

**5. ปุ่มเชื่อมต่อ LINE อยู่ที่หน้าแอปมือถือด้วย**

**6. ไอคอนแอปใหม่** โลโก้ SiamEPOS พร้อมคำว่า SPA

**ติดตั้งทับ v1.2.0 ได้เลย** ข้อมูลร้านและการล็อกอินยังอยู่เหมือนเดิม
**สำคัญ: ต้องอัปเดตคลาวด์ของร้านก่อน แล้วค่อยอัปเดตแอป**

## 20 ก.ย. 2026 — แอป v1.4.0: ลากย้ายการจองแม่นขึ้น + ตั้งค่าแท็บเล็ตต้องมีรหัส

**1. ลากย้ายการจอง — เส้นบอกตำแหน่งอยู่ที่ "หัวการ์ด" แล้ว**
เดิมระบบคิดเวลาใหม่จากตำแหน่ง "นิ้ว/เมาส์" ไม่ใช่จากตัวการ์ด ถ้าจับการ์ดยาว ๆ ตรงกลาง
การจองจะไปลงต่ำกว่าที่เห็นเป็นชั่วโมง ๆ และตัวเลขที่ขึ้นก็ไม่ตรงกับการ์ด
ตอนนี้จับตรงไหนก็ได้ เส้นจะอยู่ที่ **หัวการ์ด** เสมอ และมีเส้นจาง ๆ บอกเวลาจบด้วย
จะได้ดูออกว่า "ลงช่องนี้พอไหม"

**2. ตั้งค่าแท็บเล็ตใหม่ต้องใช้รหัส (สำคัญเรื่องความปลอดภัย)**
เดิมแอปแสดง **รายชื่อร้านลูกค้า** ให้เลือกตอนเปิดครั้งแรก ใครโหลดแอปไปก็กดเข้าหน้า
ล็อกอินของร้านได้ (ถึงจะยังต้องมี PIN ก็ตาม) — ตอนนี้เอารายชื่อออกแล้ว
- แท็บเล็ตใหม่ต้องใส่ **รหัส 6 ตัว** ที่ขอจากเครื่องที่ล็อกอินเป็นแอดมินอยู่แล้ว
- ขอรหัสที่ **แอดมิน → แอปมือถือ → จับคู่แท็บเล็ตใหม่**
- รหัสใช้ได้ **15 นาที** และ **ใช้ได้ครั้งเดียว**

**⚠️ เครื่องที่ใช้อยู่แล้วไม่ต้องทำอะไร** ให้ **ติดตั้งทับของเดิม** ได้เลย ข้อมูลร้านและการล็อกอินยังอยู่
**ห้ามถอนการติดตั้ง (uninstall) ก่อน** เพราะจะลบที่อยู่ร้านออก แล้วต้องขอรหัสใหม่
