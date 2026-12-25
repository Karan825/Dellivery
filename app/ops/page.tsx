"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  ArrowRight,
  Clock,
  IndianRupee,
  MessageSquare,
  Plus,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { OpsShell } from "@/components/ops/ops-shell";
import { StatusBadge, formatIstShort } from "@/components/ops/status-badge";

interface MetricsData {
  totalConversations: number;
  contacted: number;
  resolved: number;
  rescued: number;
  rescuedPct: number;
  rtoConfirmed: number;
  optedOut: number;
  closedPolitely: number;
  escalatedOps: number;
  humanTakeover: number;
  medianTtrMinutes: number | null;
  totalLlmCostInr: number;
  llmCostPerRescueInr: number;
  estTotalCostPerRescueInr: number;
}

interface ConversationRow {
  id: string;
  awb: string;
  brand: string;
  state: string;
  language: string;
  reasonCode: string;
  attemptNo: number;
  city: string;
  codAmount: number;
  outcomeAction: string | null;
  updatedAt: string;
}

interface WriteIntentRow {
  id: string;
  awb: string;
  brandName: string;
  action: string;
  idempotencyKey: string;
  status: string;
  attempts: number;
  createdAt: string;
}

export default function OpsOverviewPage() {
  const [metrics, setMetrics] = useState<MetricsData | null>(null);
  const [conversations, setConversations] = useState<ConversationRow[]>([]);
  const [outbox, setOutbox] = useState<WriteIntentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<"sync" | "demo" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [mRes, cRes, aRes] = await Promise.all([
        fetch("/api/ops/metrics"),
        fetch("/api/ops/conversations"),
        fetch("/api/ops/audit"),
      ]);
      if (mRes.ok) setMetrics((await mRes.json()) as MetricsData);
      if (cRes.ok) {
        const d = (await cRes.json()) as { conversations: ConversationRow[] };
        setConversations(d.conversations.slice(0, 8));
      }
      if (aRes.ok) {
        const d = (await aRes.json()) as { writeIntents: WriteIntentRow[] };
        setOutbox(d.writeIntents.slice(0, 6));
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch("/api/ops/metrics"),
      fetch("/api/ops/conversations"),
      fetch("/api/ops/audit"),
    ])
      .then(async ([mRes, cRes, aRes]) => {
        if (cancelled) return;
        if (mRes.ok) setMetrics((await mRes.json()) as MetricsData);
        if (cRes.ok) {
          const d = (await cRes.json()) as { conversations: ConversationRow[] };
          if (!cancelled) setConversations(d.conversations.slice(0, 8));
        }
        if (aRes.ok) {
          const d = (await aRes.json()) as { writeIntents: WriteIntentRow[] };
          if (!cancelled) setOutbox(d.writeIntents.slice(0, 6));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleSync() {
    setBusy("sync");
    setNotice(null);
    try {
      const res = await fetch("/api/jobs/poll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ maxPages: 1, startConversations: true }),
      });
      const data = (await res.json()) as {
        fetched?: number;
        inserted?: number;
        startedConversations?: number;
        error?: string;
      };
      setNotice(
        res.ok
          ? `Synced ${data.fetched ?? 0} NDRs from TMS (${data.inserted ?? 0} new, ${data.startedConversations ?? 0} chats started).`
          : (data.error ?? "Sync failed.")
      );
      await loadAll();
    } finally {
      setBusy(null);
    }
  }

  async function handleCreateDemo() {
    setBusy("demo");
    setNotice(null);
    try {
      const res = await fetch("/api/ops/demo-ndr", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason_code: "CUSTOMER_NOT_REACHABLE",
          language: "hinglish",
          customer_name: "Demo Customer",
        }),
      });
      const data = (await res.json()) as { awb?: string; error?: string };
      setNotice(
        res.ok && data.awb
          ? `Created sandbox NDR ${data.awb}. Open it in Conversations or customer chat.`
          : (data.error ?? "Could not create sandbox NDR.")
      );
      await loadAll();
    } finally {
      setBusy(null);
    }
  }

  const needsOps = metrics
    ? metrics.escalatedOps + metrics.humanTakeover + metrics.closedPolitely
    : 0;

  return (
    <OpsShell
      title="Operations Overview"
      headerActions={
        <button
          type="button"
          onClick={() => void loadAll()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#D5D8EB] bg-white px-3 py-1.5 text-xs font-semibold text-[#1E2038] transition-colors hover:bg-[#F4F5FF]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      }
    >
      <div className="space-y-6">
        {/* Welcome Banner Card — matches ops_template/overview */}
        <div className="flex flex-col gap-4 rounded-xl border border-[#E2E4F0] bg-white p-6 shadow-sm md:flex-row md:items-center md:justify-between">
          <div>
            <h2 className="text-xl font-bold tracking-tight text-[#1E2038]">
              Dellivery NDR Rescue Desk
            </h2>
            <p className="mt-1 text-sm text-[#55597D]">
              Multilingual COD recovery orchestration, idempotent TMS write-backs, and live human takeover.
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5">
            <Link
              href="/ops/conversations"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#5356FB] px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-[#4346E8]"
            >
              <MessageSquare className="h-4 w-4" />
              Open Conversations
            </Link>
            <button
              type="button"
              onClick={() => void handleSync()}
              disabled={busy !== null}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#D5D8EB] bg-white px-3.5 py-2 text-xs font-semibold text-[#1E2038] transition-colors hover:bg-[#F4F5FF] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${busy === "sync" ? "animate-spin" : ""}`} />
              {busy === "sync" ? "Syncing..." : "Sync TMS (50)"}
            </button>
            <button
              type="button"
              onClick={() => void handleCreateDemo()}
              disabled={busy !== null}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#D5D8EB] bg-white px-3.5 py-2 text-xs font-semibold text-[#1E2038] transition-colors hover:bg-[#F4F5FF] disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              {busy === "demo" ? "Creating..." : "New Test NDR"}
            </button>
          </div>
        </div>

        {notice && (
          <div className="flex items-center justify-between rounded-xl border border-[#C7D2FE] bg-[#EEF2FF] px-4 py-2.5 text-xs font-medium text-[#1E2038]">
            <span>{notice}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="font-semibold text-[#5356FB] hover:underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* 4 Metric Cards — exact ops_template proportions */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-[#E2E4F0] bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
                Rescued Shipments
              </span>
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#EEF2FF] text-[#5356FB]">
                <ShieldCheck className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-3 flex items-baseline gap-2">
              <span className="text-2xl font-bold text-[#1E2038]">
                {metrics ? `${metrics.rescued} / ${metrics.contacted}` : "-"}
              </span>
              <span className="text-xs font-semibold text-[#5356FB]">
                {metrics ? `${metrics.rescuedPct}%` : ""}
              </span>
            </div>
            <p className="mt-1 text-xs text-[#8F95B2]">
              {metrics ? `${metrics.rtoConfirmed} RTO · ${metrics.optedOut} opted out` : "Loading metrics"}
            </p>
          </div>

          <div className="rounded-xl border border-[#E2E4F0] bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
                Active &amp; Needs Ops
              </span>
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#EEF2FF] text-[#5356FB]">
                <Activity className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-3 flex items-baseline gap-2">
              <span className="text-2xl font-bold text-[#1E2038]">
                {metrics ? metrics.resolved : "-"}
              </span>
              <span className="text-xs font-semibold text-[#5356FB]">resolved</span>
            </div>
            <p className="mt-1 text-xs text-[#8F95B2]">
              {needsOps} awaiting ops review or takeover
            </p>
          </div>

          <div className="rounded-xl border border-[#E2E4F0] bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
                Median Time to Resolve
              </span>
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#FFF8EC] text-[#B45309]">
                <Clock className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-3 flex items-baseline gap-2">
              <span className="text-2xl font-bold text-[#1E2038]">
                {metrics && metrics.medianTtrMinutes !== null
                  ? `${metrics.medianTtrMinutes} min`
                  : "-"}
              </span>
              <span className="text-xs font-semibold text-[#64748B]">target &lt; 120m</span>
            </div>
            <p className="mt-1 text-xs text-[#8F95B2]">
              Measured from NDR ingestion to final state
            </p>
          </div>

          <div className="rounded-xl border border-[#E2E4F0] bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
                LLM Cost / Rescue
              </span>
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#F5F3FF] text-[#7C3AED]">
                <IndianRupee className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-3 flex items-baseline gap-2">
              <span className="text-2xl font-bold text-[#1E2038]">
                {metrics ? `₹${metrics.llmCostPerRescueInr.toFixed(2)}` : "-"}
              </span>
              <span className="text-xs font-semibold text-[#64748B]">budget &lt; ₹10</span>
            </div>
            <p className="mt-1 text-xs text-[#8F95B2]">
              {metrics
                ? `Est. w/ WhatsApp fee: ₹${metrics.estTotalCostPerRescueInr.toFixed(2)}`
                : "Token usage tracked per turn"}
            </p>
          </div>
        </div>

        {/* Recent NDR Conversations Table */}
        <div className="overflow-hidden rounded-xl border border-[#E2E4F0] bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-[#E2E4F0] p-5">
            <div>
              <h3 className="font-bold text-[#1E2038]">Recent NDR Conversations</h3>
              <p className="text-xs text-[#55597D]">
                Latest failed COD shipments ingested from the TMS sandbox with masked customer metadata.
              </p>
            </div>
            <Link
              href="/ops/conversations"
              className="flex items-center gap-1 text-xs font-semibold text-[#5356FB] hover:underline"
            >
              View All <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#E2E4F0] bg-[#F8F9FD] text-xs font-semibold uppercase text-[#64748B]">
                <tr>
                  <th className="px-5 py-3.5">AWB / Brand</th>
                  <th className="px-5 py-3.5">Status</th>
                  <th className="px-5 py-3.5">Failure Reason</th>
                  <th className="px-5 py-3.5">Language</th>
                  <th className="px-5 py-3.5">COD</th>
                  <th className="px-5 py-3.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EDF0F8]">
                {conversations.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-5 py-8 text-center text-xs text-[#64748B]">
                      No conversations yet. Click Sync TMS (50) or New Test NDR above.
                    </td>
                  </tr>
                )}
                {conversations.map((c) => (
                  <tr key={c.id} className="transition-colors hover:bg-[#F9FAFE]">
                    <td className="px-5 py-3.5">
                      <div className="font-mono text-xs font-semibold text-[#1E2038]">
                        {c.awb}
                      </div>
                      <div className="text-xs text-[#8F95B2]">
                        {c.brand} · {c.city}
                      </div>
                    </td>
                    <td className="px-5 py-3.5">
                      <StatusBadge status={c.state} />
                    </td>
                    <td className="px-5 py-3.5 font-mono text-xs text-[#55597D]">
                      {c.reasonCode}
                      <span className="ml-1.5 text-[#8F95B2]">#{c.attemptNo}</span>
                    </td>
                    <td className="px-5 py-3.5">
                      <span className="rounded bg-[#F0F2FA] px-2 py-0.5 font-mono text-[11px] font-bold uppercase text-[#55597D]">
                        {c.language}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 font-mono text-xs font-semibold text-[#1E2038]">
                      ₹{c.codAmount}
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <Link
                        href={`/ops/conversations?id=${encodeURIComponent(c.id)}`}
                        className="text-xs font-semibold text-[#5356FB] hover:underline"
                      >
                        Inspect
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Write-Ahead Outbox Activity Table — matches ops_template bottom table */}
        <div className="overflow-hidden rounded-xl border border-[#E2E4F0] bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-[#E2E4F0] p-5">
            <div>
              <h3 className="font-bold text-[#1E2038]">Write-Ahead TMS Outbox</h3>
              <p className="text-xs text-[#55597D]">
                Idempotency receipts persisted in PostgreSQL before dispatching write calls to Dellivery TMS.
              </p>
            </div>
            <Link
              href="/ops/audit"
              className="flex items-center gap-1 text-xs font-semibold text-[#5356FB] hover:underline"
            >
              View Full Audit Log <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#E2E4F0] bg-[#F8F9FD] text-xs font-semibold uppercase text-[#64748B]">
                <tr>
                  <th className="px-5 py-3.5">Time (IST)</th>
                  <th className="px-5 py-3.5">AWB</th>
                  <th className="px-5 py-3.5">Action</th>
                  <th className="px-5 py-3.5">Idempotency Key</th>
                  <th className="px-5 py-3.5">Attempts</th>
                  <th className="px-5 py-3.5 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EDF0F8]">
                {outbox.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-5 py-8 text-center text-xs text-[#64748B]">
                      No TMS write-backs dispatched yet.
                    </td>
                  </tr>
                )}
                {outbox.map((w) => (
                  <tr key={w.id} className="transition-colors hover:bg-[#F9FAFE]">
                    <td className="px-5 py-3 text-xs text-[#64748B]">
                      {formatIstShort(w.createdAt)}
                    </td>
                    <td className="px-5 py-3 font-mono text-xs font-semibold text-[#1E2038]">
                      {w.awb}
                    </td>
                    <td className="px-5 py-3">
                      <span className="rounded bg-[#F0F2FA] px-2 py-0.5 font-mono text-[11px] font-bold uppercase text-[#55597D]">
                        {w.action}
                      </span>
                    </td>
                    <td
                      className="max-w-xs truncate px-5 py-3 font-mono text-xs text-[#5356FB]"
                      title={w.idempotencyKey}
                    >
                      {w.idempotencyKey}
                    </td>
                    <td className="px-5 py-3 font-mono text-xs text-[#64748B]">
                      {w.attempts}
                    </td>
                    <td className="px-5 py-3 text-right">
                      <StatusBadge status={w.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </OpsShell>
  );
}
