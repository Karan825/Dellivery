"use client";

import { useCallback, useEffect, useState } from "react";
import { Filter, RefreshCw, X } from "lucide-react";
import { OpsShell } from "@/components/ops/ops-shell";
import { StatusBadge, formatIstShort } from "@/components/ops/status-badge";

interface AuditEvent {
  id: string;
  awb: string;
  brandName: string;
  eventType: string;
  actor: string;
  metadataMasked: Record<string, unknown>;
  createdAt: string;
}

interface OutboxRow {
  id: string;
  awb: string;
  brandName: string;
  action: string;
  endpoint: string;
  idempotencyKey: string;
  status: string;
  attempts: number;
  lastError: string | null;
  createdAt: string;
}

export default function AuditPage() {
  const [tab, setTab] = useState<"events" | "outbox">("events");
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [outbox, setOutbox] = useState<OutboxRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [autoRefresh, setAutoRefresh] = useState(true);

  const [q, setQ] = useState("");
  const [actorFilter, setActorFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");

  const [selected, setSelected] = useState<AuditEvent | OutboxRow | null>(null);

  const fetchAudit = useCallback(async () => {
    const qs = new URLSearchParams();
    if (q.trim()) qs.set("q", q.trim());
    if (actorFilter) qs.set("actor", actorFilter);
    if (statusFilter) qs.set("status", statusFilter);
    try {
      const res = await fetch(`/api/ops/audit?${qs.toString()}`);
      if (res.ok) {
        const d = (await res.json()) as {
          events: AuditEvent[];
          writeIntents: OutboxRow[];
        };
        setEvents(d.events);
        setOutbox(d.writeIntents);
      }
    } finally {
      setLoading(false);
    }
  }, [q, actorFilter, statusFilter]);

  useEffect(() => {
    let cancelled = false;
    const qs = new URLSearchParams();
    if (q.trim()) qs.set("q", q.trim());
    if (actorFilter) qs.set("actor", actorFilter);
    if (statusFilter) qs.set("status", statusFilter);

    fetch(`/api/ops/audit?${qs.toString()}`)
      .then(async (res) => {
        if (!cancelled && res.ok) {
          const d = (await res.json()) as {
            events: AuditEvent[];
            writeIntents: OutboxRow[];
          };
          if (!cancelled) {
            setEvents(d.events);
            setOutbox(d.writeIntents);
          }
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [q, actorFilter, statusFilter]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = setInterval(() => {
      void fetchAudit();
    }, 5_000);
    return () => clearInterval(timer);
  }, [autoRefresh, fetchAudit]);

  return (
    <OpsShell title="Audit & Outbox">
      <div className="space-y-6">
        {/* Banner Card — exact ops_template/audit layout */}
        <div className="flex flex-col gap-4 rounded-xl border border-[#E2E4F0] bg-white p-6 shadow-sm sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-xl font-bold tracking-tight text-[#1E2038]">
              Write-Ahead Audit Trail
            </h2>
            <p className="mt-1 text-sm text-[#55597D]">
              Immutable, PII-masked shipment timeline and idempotent TMS write receipts persisted in PostgreSQL.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <label className="flex cursor-pointer select-none items-center gap-2 text-xs font-medium text-[#55597D]">
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(e) => setAutoRefresh(e.target.checked)}
                className="h-4 w-4 rounded border-[#D5D8EB] text-[#5356FB]"
              />
              Auto-refresh (5s)
            </label>
            <button
              type="button"
              onClick={() => void fetchAudit()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#D5D8EB] bg-white px-3.5 py-2 text-xs font-semibold text-[#1E2038] transition-colors hover:bg-[#F4F5FF]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[#E2E4F0] bg-white p-4 shadow-sm">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#55597D]">
            <Filter className="h-4 w-4 text-[#5356FB]" />
            Filters:
          </div>

          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search AWB, brand, event, key..."
            className="w-60 rounded-lg border border-[#D5D8EB] bg-[#F8F9FD] px-3 py-1.5 text-xs text-[#1E2038] placeholder-[#8E92BC] focus:border-[#5356FB] focus:bg-white focus:outline-none"
          />

          {tab === "events" ? (
            <select
              value={actorFilter}
              onChange={(e) => setActorFilter(e.target.value)}
              className="rounded-lg border border-[#D5D8EB] bg-[#F8F9FD] px-3 py-1.5 text-xs text-[#1E2038] focus:border-[#5356FB] focus:bg-white focus:outline-none"
            >
              <option value="">All actors</option>
              <option value="system">system</option>
              <option value="agent">agent</option>
              <option value="tms">tms</option>
              <option value="human_ops">human_ops</option>
            </select>
          ) : (
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-lg border border-[#D5D8EB] bg-[#F8F9FD] px-3 py-1.5 text-xs text-[#1E2038] focus:border-[#5356FB] focus:bg-white focus:outline-none"
            >
              <option value="">All statuses</option>
              <option value="SUCCEEDED">SUCCEEDED</option>
              <option value="PENDING">PENDING</option>
              <option value="FAILED">FAILED</option>
            </select>
          )}

          <div className="ml-auto flex rounded-lg border border-[#D5D8EB] bg-[#F8F9FD] p-0.5 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setTab("events")}
              className={`rounded-md px-3 py-1 transition-colors ${
                tab === "events"
                  ? "bg-white text-[#5356FB] shadow-xs"
                  : "text-[#55597D] hover:text-[#1E2038]"
              }`}
            >
              Timeline Events ({events.length})
            </button>
            <button
              type="button"
              onClick={() => setTab("outbox")}
              className={`rounded-md px-3 py-1 transition-colors ${
                tab === "outbox"
                  ? "bg-white text-[#5356FB] shadow-xs"
                  : "text-[#55597D] hover:text-[#1E2038]"
              }`}
            >
              TMS Write Outbox ({outbox.length})
            </button>
          </div>
        </div>

        {/* Table */}
        <div className="overflow-hidden rounded-xl border border-[#E2E4F0] bg-white shadow-sm">
          <div className="overflow-x-auto">
            {tab === "events" ? (
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[#E2E4F0] bg-[#F8F9FD] text-xs font-semibold uppercase text-[#64748B]">
                  <tr>
                    <th className="px-5 py-3.5">Time (IST)</th>
                    <th className="px-5 py-3.5">AWB</th>
                    <th className="px-5 py-3.5">Actor</th>
                    <th className="px-5 py-3.5">Event Type</th>
                    <th className="px-5 py-3.5">Masked Metadata</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDF0F8]">
                  {events.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-5 py-8 text-center text-xs text-[#64748B]">
                        No timeline events found.
                      </td>
                    </tr>
                  )}
                  {events.map((e) => (
                    <tr
                      key={e.id}
                      onClick={() => setSelected(e)}
                      className="cursor-pointer transition-colors hover:bg-[#F9FAFE]"
                    >
                      <td className="px-5 py-3 text-xs text-[#64748B]">
                        {formatIstShort(e.createdAt)}
                      </td>
                      <td className="px-5 py-3 font-mono text-xs font-semibold text-[#1E2038]">
                        {e.awb}
                      </td>
                      <td className="px-5 py-3">
                        <span className="rounded bg-[#F0F2FA] px-2 py-0.5 font-mono text-[11px] font-bold uppercase text-[#55597D]">
                          {e.actor}
                        </span>
                      </td>
                      <td className="px-5 py-3 font-mono text-xs font-semibold text-[#5356FB]">
                        {e.eventType}
                      </td>
                      <td className="max-w-md truncate px-5 py-3 font-mono text-xs text-[#64748B]">
                        {JSON.stringify(e.metadataMasked)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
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
                        No TMS write intents recorded yet.
                      </td>
                    </tr>
                  )}
                  {outbox.map((w) => (
                    <tr
                      key={w.id}
                      onClick={() => setSelected(w)}
                      className="cursor-pointer transition-colors hover:bg-[#F9FAFE]"
                    >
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
            )}
          </div>
        </div>
      </div>

      {/* Inspector Modal */}
      {selected && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1E2038]/30 p-4"
          onClick={() => setSelected(null)}
        >
          <div
            className="w-full max-w-xl rounded-xl border border-[#E2E4F0] bg-white p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#E2E4F0] pb-3">
              <h3 className="text-sm font-bold text-[#1E2038]">Record Detail</h3>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="rounded-md p-1 text-[#55597D] hover:bg-[#F0F2FA]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <pre className="mt-4 max-h-96 overflow-auto rounded-lg border border-[#E2E4F0] bg-[#F8F9FD] p-3 font-mono text-xs text-[#1E2038]">
              {JSON.stringify(selected, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </OpsShell>
  );
}
