"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  ExternalLink,
  Hand,
  RefreshCw,
  Search,
  Send,
  X,
} from "lucide-react";
import { OpsShell } from "@/components/ops/ops-shell";
import { StatusBadge, formatIstShort } from "@/components/ops/status-badge";

interface ConversationRow {
  id: string;
  awb: string;
  brand: string;
  state: string;
  language: string;
  outcomeAction: string | null;
  reasonCode: string;
  attemptNo: number;
  city: string;
  codAmount: number;
  customerName: string;
  customerPhoneMasked: string;
  updatedAt: string;
}

interface ConversationDetail {
  conversation: {
    id: string;
    state: string;
    language: string;
    channel: string;
    outcomeAction: string | null;
    reminderCount: number;
  };
  shipment: {
    awb: string;
    brandName: string;
    codAmount: number;
    currentPincode: string | null;
    optedOut: boolean;
  } | null;
  ndr: {
    ndrId: string;
    reasonCode: string;
    attemptNo: number;
    customerName: string;
    customerPhoneMasked: string;
    addressCity: string;
    addressPincode: string;
  } | null;
  messages: Array<{ id: string; role: string; text: string; createdAt: string }>;
  timeline: Array<{
    id: string;
    eventType: string;
    actor: string;
    metadataMasked: Record<string, unknown>;
    createdAt: string;
  }>;
  writeIntents: Array<{
    id: string;
    idempotencyKey: string;
    action: string;
    status: string;
    attempts: number;
    lastError: string | null;
  }>;
  costSummary: {
    calls: number;
    inputTokens: number;
    outputTokens: number;
    costInr: number;
  };
}

const TERMINAL_STATES = new Set([
  "RESOLVED",
  "OPTED_OUT",
  "CLOSED_POLITELY",
  "ESCALATED_OPS",
]);

function ConversationsInner() {
  const searchParams = useSearchParams();
  const initialId = searchParams.get("id");

  const [rows, setRows] = useState<ConversationRow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(initialId);
  const [detail, setDetail] = useState<ConversationDetail | null>(null);
  const [inspectorTab, setInspectorTab] = useState<"timeline" | "outbox">("timeline");

  const [stateFilter, setStateFilter] = useState("");
  const [reasonFilter, setReasonFilter] = useState("");
  const [langFilter, setLangFilter] = useState("");
  const [query, setQuery] = useState("");

  const [opsReply, setOpsReply] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    const qs = new URLSearchParams();
    if (stateFilter) qs.set("state", stateFilter);
    if (reasonFilter) qs.set("reason", reasonFilter);
    if (langFilter) qs.set("language", langFilter);
    if (query.trim()) qs.set("q", query.trim());
    const res = await fetch(`/api/ops/conversations?${qs.toString()}`);
    if (res.ok) {
      const d = (await res.json()) as { conversations: ConversationRow[] };
      setRows(d.conversations);
    }
  }, [stateFilter, reasonFilter, langFilter, query]);

  const loadDetail = useCallback(async (id: string) => {
    const res = await fetch(`/api/ops/conversations/${encodeURIComponent(id)}`);
    if (res.ok) setDetail((await res.json()) as ConversationDetail);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const qs = new URLSearchParams();
    if (stateFilter) qs.set("state", stateFilter);
    if (reasonFilter) qs.set("reason", reasonFilter);
    if (langFilter) qs.set("language", langFilter);
    if (query.trim()) qs.set("q", query.trim());

    fetch(`/api/ops/conversations?${qs.toString()}`)
      .then(async (res) => {
        if (!cancelled && res.ok) {
          const d = (await res.json()) as { conversations: ConversationRow[] };
          if (!cancelled) {
            setRows(d.conversations);
            setSelectedId((prev) => prev ?? d.conversations[0]?.id ?? null);
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [stateFilter, reasonFilter, langFilter, query]);

  useEffect(() => {
    if (!selectedId) return;
    let cancelled = false;
    fetch(`/api/ops/conversations/${encodeURIComponent(selectedId)}`)
      .then(async (res) => {
        if (!cancelled && res.ok) {
          const d = (await res.json()) as ConversationDetail;
          if (!cancelled) setDetail(d);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  async function runReminders() {
    setBusy("reminders");
    setNotice(null);
    try {
      const res = await fetch("/api/jobs/reminders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ staleMinutes: 30 }),
      });
      const d = (await res.json()) as {
        checked?: number;
        remindersSent?: number;
        escalatedOps?: number;
        error?: string;
      };
      setNotice(
        res.ok
          ? `Checked ${d.checked ?? 0} stale threads · ${d.remindersSent ?? 0} reminded · ${d.escalatedOps ?? 0} escalated.`
          : (d.error ?? "Reminder run failed.")
      );
      await loadList();
      if (selectedId) await loadDetail(selectedId);
    } finally {
      setBusy(null);
    }
  }

  async function runTakeoverAction(
    action: "takeover" | "reply" | "resolve",
    text?: string
  ) {
    if (!selectedId) return;
    setBusy(action);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/ops/conversations/${encodeURIComponent(selectedId)}/takeover`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(action === "reply" ? { action, text } : { action }),
        }
      );
      const d = (await res.json()) as { error?: string };
      if (!res.ok) {
        setNotice(d.error ?? "Action failed.");
        return;
      }
      if (action === "reply") setOpsReply("");
      await Promise.all([loadDetail(selectedId), loadList()]);
    } finally {
      setBusy(null);
    }
  }

  const activeFilterCount = [stateFilter, reasonFilter, langFilter, query.trim()].filter(
    Boolean
  ).length;

  return (
    <OpsShell
      title="Conversations"
      fullBleed
      headerActions={
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void runReminders()}
            disabled={busy !== null}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#D5D8EB] bg-white px-3 py-1.5 text-xs font-semibold text-[#1E2038] transition-colors hover:bg-[#F4F5FF] disabled:opacity-50"
          >
            Run Reminders
          </button>
          <button
            type="button"
            onClick={() => {
              void loadList();
              if (selectedId) void loadDetail(selectedId);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#D5D8EB] bg-white px-3 py-1.5 text-xs font-semibold text-[#1E2038] transition-colors hover:bg-[#F4F5FF]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>
      }
    >
      {notice && (
        <div className="flex shrink-0 items-center justify-between border-b border-[#C7D2FE] bg-[#EEF2FF] px-5 py-2 text-xs font-medium text-[#1E2038]">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="inline-flex items-center gap-1 font-semibold text-[#5356FB] hover:underline"
          >
            <X className="h-3.5 w-3.5" />
            Dismiss
          </button>
        </div>
      )}

      {/* Full-viewport 3-pane workspace: zero outer scroll, zero dead space below */}
      <div className="grid min-h-0 flex-1 grid-cols-1 divide-y divide-[#E2E4F0] overflow-hidden bg-white lg:grid-cols-[310px_minmax(0,1fr)_310px] lg:divide-x lg:divide-y-0">
        {/* LEFT PANE: Search + compact filters + Queue */}
        <section className="flex min-h-0 flex-col bg-white">
          <div className="shrink-0 space-y-2.5 border-b border-[#E2E4F0] p-3.5">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#8E92BC]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search AWB, brand, city..."
                className="w-full rounded-lg border border-[#D5D8EB] bg-[#F8F9FD] py-1.5 pr-3 pl-8 text-xs text-[#1E2038] placeholder-[#8E92BC] transition-colors focus:border-[#5356FB] focus:bg-white focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <select
                value={stateFilter}
                onChange={(e) => setStateFilter(e.target.value)}
                className="rounded-lg border border-[#D5D8EB] bg-[#F8F9FD] px-2.5 py-1.5 text-[11px] font-medium text-[#1E2038] focus:border-[#5356FB] focus:bg-white focus:outline-none"
              >
                <option value="">All states</option>
                <option value="OUTREACH_SENT">Outreach sent</option>
                <option value="REMINDER_SENT">Reminder sent</option>
                <option value="COLLECTING">Collecting</option>
                <option value="AWAITING_CONFIRMATION">Awaiting confirm</option>
                <option value="HUMAN_TAKEOVER">Human takeover</option>
                <option value="RESOLVED">Resolved</option>
                <option value="ESCALATED_OPS">Escalated ops</option>
                <option value="OPTED_OUT">Opted out</option>
                <option value="CLOSED_POLITELY">Closed politely</option>
              </select>

              <select
                value={reasonFilter}
                onChange={(e) => setReasonFilter(e.target.value)}
                className="rounded-lg border border-[#D5D8EB] bg-[#F8F9FD] px-2.5 py-1.5 text-[11px] font-medium text-[#1E2038] focus:border-[#5356FB] focus:bg-white focus:outline-none"
              >
                <option value="">All reasons</option>
                <option value="CUSTOMER_NOT_REACHABLE">Not reachable</option>
                <option value="ADDRESS_ISSUE">Address issue</option>
                <option value="FUTURE_DELIVERY_REQUESTED">Future delivery</option>
                <option value="COD_NOT_READY">COD not ready</option>
                <option value="CUSTOMER_REFUSED">Refused</option>
              </select>
            </div>

            <div className="flex items-center justify-between gap-2">
              <select
                value={langFilter}
                onChange={(e) => setLangFilter(e.target.value)}
                className="rounded-lg border border-[#D5D8EB] bg-[#F8F9FD] px-2.5 py-1 text-[11px] font-medium text-[#1E2038] focus:border-[#5356FB] focus:bg-white focus:outline-none"
              >
                <option value="">All languages</option>
                <option value="en">English</option>
                <option value="hinglish">Hinglish</option>
                <option value="hi">Hindi</option>
                <option value="ta">Tamil</option>
              </select>

              <div className="flex items-center gap-2 text-[11px] text-[#8F95B2]">
                <span>{rows.length} total</span>
                {activeFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setStateFilter("");
                      setReasonFilter("");
                      setLangFilter("");
                      setQuery("");
                    }}
                    className="font-semibold text-[#5356FB] hover:underline"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="min-h-0 flex-1 divide-y divide-[#EDF0F8] overflow-y-auto">
            {rows.length === 0 && (
              <div className="px-4 py-10 text-center text-xs text-[#8F95B2]">
                No conversations match these filters.
              </div>
            )}
            {rows.map((r) => {
              const selected = selectedId === r.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setSelectedId(r.id)}
                  className={`w-full border-l-[3px] px-4 py-3 text-left transition-colors ${
                    selected
                      ? "border-l-[#5356FB] bg-[#F4F5FF]"
                      : "border-l-transparent hover:bg-[#F9FAFE]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-xs font-semibold text-[#1E2038]">
                      {r.awb}
                    </span>
                    <StatusBadge status={r.state} showDot={false} />
                  </div>
                  <div className="mt-1.5 flex items-center justify-between gap-2 text-xs text-[#55597D]">
                    <span className="truncate">
                      {r.brand} · {r.city}
                    </span>
                    <span className="shrink-0 font-mono text-xs font-semibold text-[#1E2038]">
                      ₹{r.codAmount}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-[#8F95B2]">
                    <span className="truncate">{r.reasonCode.replaceAll("_", " ").toLowerCase()}</span>
                    <span className="shrink-0 rounded bg-[#F0F2FA] px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-[#55597D]">
                      {r.language}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* CENTER PANE: Clean spacious conversation transcript */}
        <section className="flex min-h-0 flex-col bg-[#F8F9FD]/50">
          {!detail ? (
            <div className="flex flex-1 items-center justify-center p-10 text-sm text-[#8F95B2]">
              Select a conversation from the left queue to inspect.
            </div>
          ) : (
            <>
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[#E2E4F0] bg-white px-5 py-3.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2.5">
                    <span className="font-mono text-sm font-bold text-[#1E2038]">
                      {detail.shipment?.awb}
                    </span>
                    <StatusBadge status={detail.conversation.state} />
                  </div>
                  <div className="mt-0.5 truncate text-xs text-[#55597D]">
                    {detail.shipment?.brandName} · {detail.ndr?.customerName} ({detail.ndr?.customerPhoneMasked}) · {detail.ndr?.addressCity}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {detail.shipment && (
                    <Link
                      href={`/chat/${encodeURIComponent(detail.shipment.awb)}`}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#D5D8EB] bg-white px-3 py-1.5 text-xs font-semibold text-[#1E2038] transition-colors hover:bg-[#F4F5FF]"
                    >
                      Open Chat <ExternalLink className="h-3.5 w-3.5" />
                    </Link>
                  )}
                  {!TERMINAL_STATES.has(detail.conversation.state) &&
                    detail.conversation.state !== "HUMAN_TAKEOVER" && (
                      <button
                        type="button"
                        onClick={() => void runTakeoverAction("takeover")}
                        disabled={busy !== null}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#5356FB] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#4346E8] disabled:opacity-50"
                      >
                        <Hand className="h-3.5 w-3.5" />
                        Take Over
                      </button>
                    )}
                  {detail.conversation.state === "HUMAN_TAKEOVER" && (
                    <button
                      type="button"
                      onClick={() => void runTakeoverAction("resolve")}
                      disabled={busy !== null}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E2038] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#313552] disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Mark Resolved
                    </button>
                  )}
                </div>
              </div>

              <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-5 py-4">
                {detail.messages.length === 0 && (
                  <div className="py-10 text-center text-xs text-[#8F95B2]">
                    No messages recorded in this conversation yet.
                  </div>
                )}
                {detail.messages.map((m) => {
                  const isCustomer = m.role === "customer";
                  const isHuman = m.role === "human_ops";
                  return (
                    <div
                      key={m.id}
                      className={`flex ${isCustomer ? "justify-start" : "justify-end"}`}
                    >
                      <div
                        className={`max-w-[74%] rounded-xl border px-3.5 py-2 text-[13px] leading-snug ${
                          isCustomer
                            ? "border-[#E2E4F0] bg-white text-[#1E2038]"
                            : isHuman
                              ? "border-[#FDE3B6] bg-[#FFF8EC] text-[#1E2038]"
                              : "border-[#D5D8EB] bg-[#EEF2FF] text-[#1E2038]"
                        }`}
                      >
                        <div
                          className={`mb-0.5 flex items-center justify-between gap-4 text-[10px] font-semibold uppercase tracking-wider ${
                            isCustomer
                              ? "text-[#64748B]"
                              : isHuman
                                ? "text-[#B45309]"
                                : "text-[#5356FB]"
                          }`}
                        >
                          <span>{m.role.replace("_", " ")}</span>
                          <span className="font-normal normal-case tracking-normal text-[#8F95B2]">
                            {formatIstShort(m.createdAt)}
                          </span>
                        </div>
                        <p className="whitespace-pre-wrap">{m.text}</p>
                      </div>
                    </div>
                  );
                })}
              </div>

              {detail.conversation.state === "HUMAN_TAKEOVER" ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (opsReply.trim()) void runTakeoverAction("reply", opsReply.trim());
                  }}
                  className="flex shrink-0 items-center gap-2.5 border-t border-[#FDE3B6] bg-[#FFF8EC] px-5 py-3"
                >
                  <input
                    value={opsReply}
                    onChange={(e) => setOpsReply(e.target.value)}
                    placeholder="Reply manually (AI is paused for this thread)..."
                    className="flex-1 rounded-lg border border-[#FDE3B6] bg-white px-3.5 py-2 text-xs text-[#1E2038] outline-none focus:border-[#B45309]"
                  />
                  <button
                    type="submit"
                    disabled={!opsReply.trim() || busy !== null}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#B45309] px-4 py-2 text-xs font-semibold text-white hover:bg-[#92400E] disabled:opacity-40"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Send
                  </button>
                </form>
              ) : (
                <div className="flex shrink-0 items-center justify-between border-t border-[#E2E4F0] bg-white px-5 py-2.5 text-xs text-[#64748B]">
                  <span>
                    {TERMINAL_STATES.has(detail.conversation.state)
                      ? `Conversation closed · ${detail.conversation.outcomeAction ?? detail.conversation.state}`
                      : "AI agent is actively handling this conversation."}
                  </span>
                  {detail.ndr && (
                    <span className="font-mono text-[11px] text-[#8F95B2]">
                      Attempt #{detail.ndr.attemptNo} · {detail.conversation.language.toUpperCase()}
                    </span>
                  )}
                </div>
              )}
            </>
          )}
        </section>

        {/* RIGHT PANE: Tabbed Inspector (Timeline | Outbox & Cost) — eliminates clutter & scroll */}
        <section className="flex min-h-0 flex-col bg-white">
          <div className="flex shrink-0 items-center gap-1 border-b border-[#E2E4F0] bg-[#F8F9FD] px-3 py-2.5">
            <button
              type="button"
              onClick={() => setInspectorTab("timeline")}
              className={`flex-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                inspectorTab === "timeline"
                  ? "bg-white text-[#5356FB] shadow-xs"
                  : "text-[#55597D] hover:text-[#1E2038]"
              }`}
            >
              Timeline ({detail?.timeline.length ?? 0})
            </button>
            <button
              type="button"
              onClick={() => setInspectorTab("outbox")}
              className={`flex-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                inspectorTab === "outbox"
                  ? "bg-white text-[#5356FB] shadow-xs"
                  : "text-[#55597D] hover:text-[#1E2038]"
              }`}
            >
              Outbox &amp; Cost ({detail?.writeIntents.length ?? 0})
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {!detail ? (
              <div className="py-8 text-center text-xs text-[#8F95B2]">
                Select a conversation to inspect details.
              </div>
            ) : inspectorTab === "timeline" ? (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-2 rounded-lg border border-[#E2E4F0] bg-[#F8F9FD] p-3 text-xs">
                  <div>
                    <div className="text-[10px] font-semibold uppercase text-[#8F95B2]">
                      COD Value
                    </div>
                    <div className="mt-0.5 font-mono font-bold text-[#1E2038]">
                      ₹{detail.shipment?.codAmount ?? 0}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-semibold uppercase text-[#8F95B2]">
                      Reminders
                    </div>
                    <div className="mt-0.5 font-mono font-bold text-[#1E2038]">
                      {detail.conversation.reminderCount} / 1
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-semibold uppercase text-[#8F95B2]">
                      Pincode
                    </div>
                    <div className="mt-0.5 font-mono font-semibold text-[#1E2038]">
                      {detail.ndr?.addressPincode ?? "-"}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-semibold uppercase text-[#8F95B2]">
                      Opted Out
                    </div>
                    <div className="mt-0.5 font-semibold text-[#1E2038]">
                      {detail.shipment?.optedOut ? "Yes" : "No"}
                    </div>
                  </div>
                </div>

                <ol className="space-y-3 border-l border-[#D5D8EB] pl-3.5">
                  {detail.timeline.map((t) => (
                    <li key={t.id} className="relative text-xs">
                      <span className="absolute top-1.5 -left-[19px] h-2 w-2 rounded-full border border-white bg-[#5356FB]" />
                      <div className="font-mono text-[11px] font-semibold text-[#1E2038]">
                        {t.eventType}
                      </div>
                      <div className="text-[10px] text-[#8F95B2]">
                        {t.actor} · {formatIstShort(t.createdAt)}
                      </div>
                      {Object.keys(t.metadataMasked).length > 0 && (
                        <dl className="mt-1.5 space-y-1 rounded-md border border-[#EDF0F8] bg-[#F8F9FD] px-2.5 py-1.5 text-[10px]">
                          {Object.entries(t.metadataMasked).map(([k, v]) => (
                            <div
                              key={k}
                              className="flex items-start justify-between gap-2"
                            >
                              <dt className="shrink-0 font-mono text-[#8F95B2]">
                                {k}
                              </dt>
                              <dd className="min-w-0 break-all text-right font-mono font-medium text-[#1E2038]">
                                {typeof v === "object" ? JSON.stringify(v) : String(v)}
                              </dd>
                            </div>
                          ))}
                        </dl>
                      )}
                    </li>
                  ))}
                </ol>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="rounded-lg border border-[#E2E4F0] bg-[#F8F9FD] p-3.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
                    LLM Cost Summary
                  </div>
                  <div className="mt-2.5 space-y-1.5 text-xs text-[#55597D]">
                    <div className="flex justify-between">
                      <span>Model calls</span>
                      <span className="font-mono font-semibold text-[#1E2038]">
                        {detail.costSummary.calls}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span>Input tokens</span>
                      <span className="font-mono text-[#1E2038]">
                        {detail.costSummary.inputTokens}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span>Output tokens</span>
                      <span className="font-mono text-[#1E2038]">
                        {detail.costSummary.outputTokens}
                      </span>
                    </div>
                    <div className="flex justify-between border-t border-[#E2E4F0] pt-1.5">
                      <span className="font-semibold text-[#1E2038]">Total LLM cost</span>
                      <span className="font-mono font-bold text-[#1E2038]">
                        ₹{detail.costSummary.costInr.toFixed(4)}
                      </span>
                    </div>
                  </div>
                </div>

                <div>
                  <div className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
                    Idempotent TMS Write Receipts
                  </div>
                  <div className="space-y-2">
                    {detail.writeIntents.length === 0 && (
                      <div className="rounded-lg border border-dashed border-[#D5D8EB] p-4 text-center text-xs text-[#8F95B2]">
                        No write-backs dispatched yet.
                      </div>
                    )}
                    {detail.writeIntents.map((w) => (
                      <div
                        key={w.id}
                        className="rounded-lg border border-[#E2E4F0] p-3 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-[#1E2038]">
                            {w.action}
                          </span>
                          <StatusBadge
                            status={w.status}
                            label={`${w.status} (${w.attempts}x)`}
                            showDot={false}
                          />
                        </div>
                        <div
                          className="mt-1.5 break-all rounded bg-[#F8F9FD] px-2 py-1 font-mono text-[10px] text-[#5356FB]"
                        >
                          {w.idempotencyKey}
                        </div>
                        {w.lastError && (
                          <div className="mt-1.5 text-[10px] text-[#D82A50]">
                            {w.lastError}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
    </OpsShell>
  );
}

export default function ConversationsPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#F4F5FF] text-sm text-[#55597D]">
          Loading conversations...
        </div>
      }
    >
      <ConversationsInner />
    </Suspense>
  );
}
