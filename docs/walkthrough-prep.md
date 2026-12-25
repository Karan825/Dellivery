# Walkthrough Prep — Dellivery NDR Rescue

Prepared notes for the 3 walkthrough themes: **wrong-reschedule role-play with Ritu**, **scoping trade-offs**, and **week-1 rollout metrics**.

---

## 1. Role-Play: Explaining a Wrong Reschedule to Ritu Malhotra (Ops Head)

**Scenario:** A brand escalates that shipment `DLV-XXX` was rescheduled to the wrong slot/day (e.g., Sunday or wrong date).

**How to handle it in 60 seconds (own → evidence → fix → prevent):**
1. **Own it immediately (no excuses):**
   > "Ritu, that reschedule shouldn't have happened and we've already pulled the full shipment audit trail from `/ops/audit`."
2. **Show exact evidence (not hand-waving):**
   - Open `Shipment Timeline` + `Idempotent TMS Outbox` for that AWB.
   - Walk through exact UTC/IST timestamps: `NDR_INGESTED` → `OUTREACH_SENT` → customer message (masked) → `AWAITING_CONFIRMATION` (what our bot echoed back) → `TMS_WRITE_SUCCEEDED` + exact `idempotency_key` sent.
   - Check whether the error was (a) *duplicate write* (verify unique `idempotency_key` count in `tms_write_intents` — should be `1`), (b) *wrong date/timezone* (check `ist-dates.ts` IST conversion), or (c) *misunderstood slang/ambiguous reply* (customer said "kal" right before midnight or said "haan" before confirmation was specific).
3. **Fix immediately (today, < 15 min):**
   - Use **Take Over** in `/ops/conversations` to pause AI and call/message the customer directly to confirm the real slot.
   - Correct the TMS entry with a new `Idempotency-Key` (distinct payload hash!) and notify the hub/courier lead before dispatch cutoff so the courier isn't penalized.
4. **Systemic prevention (never happens twice):**
   - Add that exact anonymized transcript to `resources/sample_conversations.jsonl` / eval regression suite so CI catches it forever.
   - If the failure came from ambiguous phrasing, tighten the confirmation echo (explicit weekday + date + slot, e.g., *"Friday 26 Dec, 9 AM–1 PM"* — never just *"kal"*).
   - If it came from a brand/language edge case, track it under weekly wrong-reschedule rate per reason × language.

---

## 2. Scoping Trade-Offs (And Why Each Was the Right 5-Day Call)

| Decision | What We Chose | Why (Trade-Off) |
| :--- | :--- | :--- |
| **Architecture** | **Modular Monolith** (1 Next.js 16 app + Supabase Postgres + clean `domain/tms/agent/db` folders) | Same logical separation & testability as microservices with zero distributed-tx overhead; atomic DB outbox + 1-click deploy. |
| **Customer Channel** | **WhatsApp-style Web Chat** (`/chat/[awb]`) instead of live Meta WhatsApp Business API | Meta template/BSP verification takes 1–3 weeks; web chat proves the exact UX, multilingual scripts, and interactive buttons within 5 days. |
| **Ingestion** | **Paginated Polling (source of truth) + Webhook (fast lane)** | Karan warned webhooks drop events; both write to the same idempotent `ingestNdrEvent()` so we get low latency *and* zero missed NDRs. |
| **Agent Design** | **Deterministic FSM + Single Structured LLM Call** (instead of autonomous multi-agent / ReAct loop) | Guarantees confirmation before writes, max 1 reminder, zero post-`STOP` messages, lower latency, and **₹0.15/rescue** (66× below ₹10 ceiling). |
| **Opt-Out Detection** | **2-Stage (strict regex fast-path + semantic Gemini)** | Explicit `STOP` works at ₹0/0.1 ms even if Gemini is down; ambiguous phrasing (`"stop wasting my time"`) goes to Gemini so angry abuse maps to `close_politely`, not a wrong `/opt-out` write. |
| **Bonus Scope** | **Live pincode check + native Hindi/Tamil script** (deferred full PSTN voice dialer) | High-leverage for the core rescue rate; outbound voice needs telephony vendor/TRAI DLT setup better scoped as Phase 2 for `no_reply` cohorts. |
| **Auth / RBAC** | Out of scope for 5-day pilot (masked PII in ops APIs + env-gated eval hooks + AES-256-GCM eval keys) | Protects pilot data without burning 2 days on SSO/RBAC before proving rescue lift. |

---

## 3. What to Measure in Week 1 of a Real Rollout

**Rollout shape:** Shadow/canary **10% of NDRs across 2 pilot brands** (1 North Hinglish/Hindi-heavy, 1 South Tamil-heavy), compared side-by-side against the Gurugram manual desk baseline.

### North-Star & Operational KPIs (Daily Review)
1. **Reach & Contact Rate:** % of NDRs messaged within `< 30 min` (target `> 95%`), delivery/read rate, and customer reply rate (vs. manual `~35%` reach).
2. **Rescue % by Reason × Language:** `reattempt + address_update + prepaid` resolved without human intervention, sliced across `en`, `hinglish`, `hi`, `ta` (spots weak script/city pockets immediately!).
3. **Median Time to Resolve (TTR):** Ingestion → confirmed TMS outcome (target `< 2 hours`).
4. **Re-attempt Success Rate (Lagging):** % of AI-scheduled deliveries actually completed on the next courier run (target `> 70%` — catches "bad rescues" where the bot booked an unreachable slot!).
5. **Final RTO Rate (4-Week Target):** `31% → < 24%` on pilot brands.

### Safety, Quality & Trust Guardrails (Rollback Triggers)
- **Wrong-reschedule / courier complaint rate** (pause brand/reason if `> 1%`).
- **Duplicate TMS write count** (must stay **`0`** — verified via `tms_write_intents`).
- **False discount/refund promises** (must stay **`0`** — review every `PROMISE_GUARDRAIL_TRIGGERED` event).
- **Post-`STOP` message count** (must stay **`0`**).
- **Opt-out & abuse (`close_politely`) rate** (spike signals annoying copy or bad timing).
- **AI-to-human escalation %** (high rate indicates prompt gaps or unserviceable pincode clusters).

### Unit Economics (CFO Story for Ritu)
- **Measured LLM cost:** **₹0.15 / rescued shipment** (`gemini-2.5-flash`, including thinking tokens).
- **Estimated WhatsApp utility fee:** ~₹0.12 / conversation (~₹0.20 / rescue at 60% rescue rate).
- **Total estimated cost:** **~₹0.35–₹0.60 / rescued shipment** vs. **₹10 budget** and **₹150–₹200 RTO loss saved** per order!
