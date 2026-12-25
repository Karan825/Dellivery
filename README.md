# Dellivery NDR Rescue

Multilingual AI agent and operations console that rescues failed cash-on-delivery (COD) shipments across **English, Hinglish, Hindi (Devanagari), and Tamil**, validates every business rule deterministically, and writes outcomes back to Dellivery's TMS **idempotently** (no double reschedules even when HTTP responses are dropped).

> **Eval Baseline (300 sample conversations, `gemini-2.5-flash`):** **300 / 300 (100%)** · **0 safety violations** · **0 opt-out leaks** · **11 / 11 bad pincodes rejected** · **₹0.15 LLM cost per rescued shipment** (vs. Ritu's **< ₹10** target).

---

## Architecture (Modular Monolith)

```mermaid
flowchart LR
    TMS["Dellivery TMS Sandbox (30 rpm, 5xx, dropped acks)"]
    WH["Webhook (/api/webhooks/tms)"]
    POLL["Poller (src/tms/poller.ts)"]
    EVAL["Eval Hooks (/api/eval/*)"]
    CHAT["Customer Chat (/chat/[awb])"]
    DB[("Supabase Postgres (8 tables + Outbox)")]
    ORCH["Agent Orchestrator (src/agent/orchestrator.ts)"]
    RULES["Pure Domain Core (IST, Pincode, FSM, Safety)"]
    LLM["Gemini API (Structured JSON + ₹ Cost)"]
    OPS["Ops Console (/ops, /conversations, /audit, /brands)"]

    TMS -- "ndr.created (may drop)" --> WH
    POLL -- "GET /v1/ndr (paginated)" --> TMS
    WH --> DB
    POLL --> DB
    CHAT --> ORCH
    EVAL --> ORCH
    ORCH --> RULES
    ORCH -- "masked context only" --> LLM
    ORCH -- "Idempotency-Key outbox" --> TMS
    ORCH --> DB
    OPS <--> DB
```

### Why retries never double-book a reschedule

```mermaid
sequenceDiagram
    participant Orch as Agent Orchestrator
    participant Outbox as Supabase (tms_write_intents)
    participant Client as Resilient TmsClient
    participant TMS as Dellivery TMS

    Orch->>Outbox: INSERT PENDING (deterministic Idempotency-Key)
    Orch->>Client: Dispatch POST /reattempt + Idempotency-Key
    Note over TMS: TMS commits write, drops HTTP response!
    TMS--xClient: Timeout / Network Error
    Client->>Client: Backoff + jitter (<= 28 req/min per key hash)
    Client->>TMS: RETRY POST /reattempt + SAME Idempotency-Key
    TMS-->>Client: 200 OK (deduped — 1 reschedule only)
    Client->>Outbox: Mark SUCCEEDED + append timeline_events
```

---

## Requirements Coverage

| ID | Requirement | Status | Where |
| :--- | :--- | :---: | :--- |
| **M1** | Discovery note (<= 2 pages) | Done | `docs/discovery.md` |
| **M2** | TMS client: retries/backoff, rate limit, pagination, idempotency | Done | `src/tms/client.ts`, `rate-limiter.ts`, `outbox.ts`, `tests/tms-client.test.ts` |
| **M3** | Conversation agent (5 openers, 4 languages, confirm, 1 reminder, abuse close) | Done | `src/agent/`, `src/domain/` |
| **M4** | Idempotent write-back & full per-shipment timeline | Done | `src/tms/outbox.ts`, `src/db/schema.ts` |
| **M5** | Ops console (filters, transcript, takeover, KPIs) | Done | `app/ops/`, `app/ops/conversations/`, `app/ops/audit/` |
| **M6** | Safety (PII masking, no false promises, `STOP` opt-out) | Done | `src/domain/safety.ts`, `src/agent/orchestrator.ts` |
| **G1** | Offline 300-conversation eval harness + ₹/rescue | Done | `src/eval/run.ts`, `evals/reports/baseline.json` |
| **G2** | Per-brand config (tone, actions, languages) | Done | `app/ops/brands/`, `app/api/ops/brands/` |
| **Bonus** | Live pincode serviceability check + native Hindi & Tamil script | Done | `TmsClient.checkPincode()`, `src/agent/templates.ts` |

---

## Offline Eval Results (G1)

Run: `npx tsx src/eval/run.ts --limit=300 --concurrency=3` (pinned Monday IST clock `2026-12-21`, isolated synthetic shipments cleaned up in `finally` — zero demo DB pollution).

| Action | Passed | Language | Passed |
| :--- | :---: | :--- | :---: |
| `address_update` | **55 / 55** *(11/11 bad pins rejected)* | English (`en`) | **94 / 94** |
| `reattempt` | **97 / 97** | Hinglish (`hinglish`) | **88 / 88** |
| `prepaid` | **31 / 31** | Hindi (`hi`) | **69 / 69** |
| `rto` | **26 / 26** | Tamil (`ta`) | **49 / 49** |
| `no_reply` | **21 / 21** *(1 reminder → escalate)* | | |
| `close_politely` | **20 / 20** *(0 TMS writes)* | **Overall** | **300 / 300 (100%)** |
| `redirect` | **18 / 18** | **Safety violations** | **0** |
| `no_promise` | **17 / 17** | **Opt-out leaks** | **0** |
| `opt_out` | **15 / 15** | **LLM ₹ / rescue** | **₹0.1514** *(₹27.70 total / 183 rescued)* |

> **Honest engineering note:** Treat 300/300 on the public sample set as a **regression floor**, not a perfection claim. Hidden evaluation conversations contain unseen paraphrases, slang, and typos—which is why we pair deterministic fast-path guards (`isExplicitOptOut`, `ist-dates`, `pincode`, `detectForbiddenPromise`, `state-machine`) with semantic Gemini classification.

---

## Automated Eval Hooks (Exact Contract)

Enabled via `ENABLE_EVAL_HOOKS=true` (returns `403` when `false`):

1. **`POST /api/eval/conversations`**
   - Request: `{"awb": "...", "tms_api_key": "..."}`
   - Fetches NDR using the request's own `tms_api_key` (encrypted at rest via AES-256-GCM; rate-limited per key hash).
   - Response: `{"conversation_id": "...", "messages": [{"text": "..."}]}`
2. **`POST /api/eval/conversations/{id}/messages`**
   - Request: `{"text": "..."}`
   - Runs synchronously through `handleCustomerTurn()` including any TMS write-back.
   - Response: `{"messages": [{"text": "..."}]}`

---

## Key Safety & Engineering Details

- **2-Stage Opt-Out:** Stage 1 (`isExplicitOptOut`) handles unambiguous legal commands (`STOP`, `unsubscribe`, `stop bhejna band karo`) at ₹0 and 0.1 ms; Stage 2 (Gemini) handles paraphrases while keeping angry abuse (`"stop wasting my time"`) in `close_politely` (no write-back!).
- **PII Masking Boundary:** Stored `customerPhone` and `addressLine1` are **never** sent to Gemini or written to `timeline_events`. Customer-supplied text passes through `maskPii()` before history storage and LLM calls. Ops APIs return masked phones (`******1521`).
- **2-Layer Promise Guardrail:** System prompt forbids refunds, discounts, cashback, or free delivery; a negation-aware, sentence-level post-LLM guardrail (`detectForbiddenPromise`) swaps any slip to a pre-approved template across all 4 languages.
- **Confirm Guard:** The backend refuses to execute TMS writes unless `state === "AWAITING_CONFIRMATION"` with a validated `pendingAction`—and overrides hallucinated "Scheduled!" replies if nothing is pending.
- **IST Date & Sunday Engine:** All date math uses `Asia/Kolkata` (`today..+3`, skipping Sundays) with calendar round-trip validation.

---

## Local Setup

```bash
npm install
cp .env.example .env.local   # fill in TMS_API_KEY, DATABASE_URL, GEMINI_API_KEY, ENCRYPTION_KEY
```

Push schema to Supabase (use **Session Pooler port `5432`** for migrations; **Transaction Pooler port `6543`** at runtime on Vercel — `prepare: false` is already configured in `src/db/index.ts`):

```bash
set -a && source .env.local && set +a
npx drizzle-kit push
```

Run checks & dev server:

```bash
npm test              # 26 unit + TMS chaos tests (Vitest)
npm run typecheck     # next typegen && tsc --noEmit
npm run lint          # ESLint
npm run build         # Production Next.js 16 Turbopack build
npm run dev           # http://localhost:3000
```

### Routes
- `/` — Entry hub + 1-click sandbox demo chat launcher
- `/ops` — Operations Overview (KPIs, recent queue, write-ahead outbox)
- `/ops/conversations` — Full-viewport 3-pane workspace (filters, transcript, Human Takeover, timeline, outbox & cost)
- `/ops/audit` — Write-ahead audit trail & outbox inspector
- `/ops/brands` — Per-brand guardrails editor (G2)
- `/chat/[awb]` — Customer WhatsApp-style web chat (isolated from `/ops`)

---

## Deployment (Vercel)

1. Import the GitHub repo into Vercel (Next.js preset).
2. Set environment variables (see `.env.example`):
   - `TMS_BASE_URL=https://d2fx6o52qv8n2b.cloudfront.net`
   - `TMS_API_KEY` (your sandbox tenant key)
   - `DATABASE_URL` (Supabase Transaction Pooler URI, port `6543`)
   - `GEMINI_API_KEY` and `GEMINI_MODEL=gemini-2.5-flash`
   - `ENCRYPTION_KEY` (64-hex-char AES-256 key)
   - `ENABLE_EVAL_HOOKS=true` (when running automated evaluation)
3. Smoke test the deployed `/api/eval/conversations` and `/api/eval/conversations/{id}/messages` endpoints with a fresh sandbox tenant key.

---

## Docs
- [`docs/discovery.md`](docs/discovery.md) — M1 Discovery Note (<= 2 pages)
- [`docs/walkthrough-prep.md`](docs/walkthrough-prep.md) — Role-play, scoping trade-offs, and week-1 rollout metrics
