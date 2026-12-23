# Dellivery NDR Rescue — Discovery Note (5-Day Pilot)

**Prepared for:** Ritu Malhotra (Head of Last-Mile Operations), Dellivery  
**Scope:** 5-day FDE pilot across 10 D2C brands · COD NDR rescue via multilingual chat

## 1. Users & Stakeholders
| Stakeholder | Goal | Key Pain / Constraint |
| :--- | :--- | :--- |
| **Ops Head (Ritu)** | Lower RTO rate & prove unit economics | Brands churning over ₹150–₹200/RTO loss; needs rescue cost **< ₹10/rescued shipment** |
| **NDR Desk (Fatima + 40 agents)** | Resolve escalations fast without spamming | Spreadsheet calling reaches only **~35%** of NDRs, often after courier marks RTO |
| **TMS Team (Karan)** | Protect legacy TMS reliability | 30 req/min limit, random 5xx, dropped webhooks, past **double-reschedule** incident |
| **D2C Brands (10 pilot)** | Save COD orders, protect brand trust | Zero tolerance for unauthorized discounts, refunds, or free-delivery promises |
| **Legal / Compliance** | Protect customer privacy & consent | No phone numbers or addresses in third-party AI logs; `STOP` = permanent opt-out |
| **End Customers** | Fix delivery in 2 taps in their language | Reply in English, Hinglish (Roman), Hindi (Devanagari), Tamil (Tamil script) |

## 2. Today's Process & Baseline Data
**Current workflow:** First COD attempt fails (~18% of COD volume) → appears in legacy TMS → exported to spreadsheet → 40-person Gurugram desk manually calls customers → ~35% reached → many auto-convert to RTO before contact.

**Pilot dataset audit (2,000 NDR events, 100% COD, 10 brands, 10 cities):**
- **Reasons:** `CUSTOMER_NOT_REACHABLE` 37.9% (757) · `ADDRESS_ISSUE` 23.1% (462) · `FUTURE_DELIVERY_REQUESTED` 13.5% (270) · `CUSTOMER_REFUSED` 13.3% (266) · `COD_NOT_READY` 12.3% (245).
- **Attempt urgency:** 49.3% on attempt 1 (985), **50.7% on attempt 2 (1,015)** — half are one failure away from RTO.
- **Language gap:** `preferred_language` is **`null` in 30.7% (613/2,000)** of records (`hi` 675, `en` 452, `ta` 260) — agent must detect and mirror the customer's language/script dynamically.
- **Address quality:** In 300 sample conversations, **20% of address updates (11/55)** initially provide malformed pincodes before correcting them.

## 3. Success Metrics (4-Week Pilot Targets)
| Metric | Baseline | 4-Week Target | How Measured |
| :--- | :--- | :--- | :--- |
| **RTO rate (pilot brands)** | 31% | **< 24%** | TMS final shipment status |
| **Re-attempt success rate** | — | **> 70%** | Rescheduled/fixed NDRs delivered on next attempt |
| **Median time to resolve (TTR)** | > several hrs (manual) | **< 2 hours** (outreach < 30 min) | `timeline_events` delta: NDR created → TMS outcome |
| **Cost per rescued shipment** | Manual desk labor | **< ₹10** (LLM + messaging) | `llm_usage_logs` + estimated WhatsApp utility fee |
| **Safety & reliability guardrails** | Prior double-booking incident | **0** double reschedules, **0** false promises, **0** post-`STOP` messages, **0** raw PII leaks | Idempotency outbox audit + CI eval harness |

## 4. Scope vs. Non-Scope (5-Day Pilot Trade-offs)
| In Scope (Pilot MVP) | Out of Scope (Explicit Non-Scope) |
| :--- | :--- |
| Reliable TMS polling (50/page, 30 rpm, backoff) + webhook ingestion | Replacing/modifying legacy TMS internals or courier mobile app |
| Idempotent write-backs (`Idempotency-Key` outbox) for reattempt, address, prepaid, RTO, opt-out | Full payment-gateway checkout (TMS owns generating the prepaid link) |
| Multilingual AI agent (`en`, `hinglish`, `hi`, `ta`) with 2-step confirmation & 1 reminder max | Meta WhatsApp Business API approval (using WhatsApp-style web chat for pilot) |
| Pincode format + TMS serviceability check; IST today..+3 day math (no Sundays) | Multi-channel CRM sync, automated refund processing, loyalty/discount engine |
| Ops console: filters, transcript, human takeover, per-shipment timeline, KPIs, brand config | RBAC/SSO enterprise auth, historical billing reconciliation, fleet routing |
| Offline eval harness (300 conversations) + ₹/rescue tracking + PII redaction | Full autonomous outbound PSTN dialing at scale (evaluated as bonus adapter) |

## 5. Key Risks & Mitigations
| Risk | Impact | Mitigation |
| :--- | :--- | :--- |
| **TMS drops HTTP response after committing write** | Double reschedule, courier penalty | Persist deterministic `Idempotency-Key` **before** POST; retry safely with same key |
| **LLM promises discount/refund to save an order** | Brand bills Dellivery (happened before) | Prompt rule + **deterministic post-LLM guardrail** across `en/hinglish/hi/ta` |
| **Raw PII leaks to third-party LLM/logs** | Legal violation | Strip phone/email/stored address before LLM call; redact logs (`pino`); zero-retention API setting; regex-extract pincodes directly |
| **False opt-out on angry abuse** (e.g., *"stop wasting my time"*) | Drops recoverable order or mis-flags TMS | Separate explicit opt-out intent (`STOP`, *"stop bhejna band karo"*) from abuse (`close_politely`, no write-back) |
| **UTC vs IST midnight or Sunday reschedule** | TMS rejects write or books invalid run | Pure `Asia/Kolkata` date engine enforcing `today..today+3`, skipping Sundays |
| **Unresponsive customers** | Missed SLA / spam complaints | Exactly **1 reminder**, then escalate to ops queue (`ESCALATED_OPS`) |
| **Webhook drops events** | Silent missed NDRs | Webhook speeds up pickup; **paginated polling** is the correctness source of truth |

## 6. Week-1 Rollout Plan (Post-Pilot)
Shadow/canary 10% of NDRs across 2 brands first, monitoring daily: delivery/read rate, rescue % by reason & language vs. Gurugram desk baseline, AI-to-human escalation %, opt-out/abuse rate, wrong-reschedule complaints, median TTR, and real ₹/rescue.
