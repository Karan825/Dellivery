"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowRight, MessageSquare, SlidersHorizontal } from "lucide-react";

export default function HomePage() {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [reason, setReason] = useState("CUSTOMER_NOT_REACHABLE");
  const [language, setLanguage] = useState("hinglish");
  const [error, setError] = useState<string | null>(null);

  async function launchDemoChat() {
    setCreating(true);
    setError(null);
    try {
      const res = await fetch("/api/ops/demo-ndr", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason_code: reason,
          language,
          customer_name: "Demo Customer",
        }),
      });
      const data = (await res.json()) as { awb?: string; error?: string };
      if (!res.ok || !data.awb) {
        setError(data.error ?? "Could not create demo NDR");
        return;
      }
      router.push(`/chat/${encodeURIComponent(data.awb)}`);
    } catch {
      setError("Network error while creating demo NDR");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#F4F5FF] text-[#1E2038]">
      <header className="border-b border-[#E2E4F0] bg-white">
        <div className="mx-auto flex h-[60px] max-w-5xl items-center justify-between px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#5356FB] font-mono text-xs font-bold text-white">
              DL
            </div>
            <span className="text-sm font-bold tracking-tight text-[#1E2038]">
              Dellivery <span className="font-medium text-[#64748B]">NDR Rescue</span>
            </span>
          </div>
          <Link
            href="/ops"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#D5D8EB] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#1E2038] transition-colors hover:bg-[#F4F5FF]"
          >
            Ops Console
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center px-6 py-12">
        <div>
          <h1 className="text-4xl font-bold tracking-tight text-[#1E2038]">
            Save failed COD deliveries
          </h1>
          <p className="mt-2.5 text-base text-[#55597D]">
            English, Hinglish, Hindi &amp; Tamil outreach with idempotent TMS write-backs and human takeover.
          </p>
        </div>

        <div className="mt-9 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-[#E2E4F0] bg-white p-5 shadow-sm">
            <div className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
              Eval Accuracy
            </div>
            <div className="mt-1.5 font-mono text-3xl font-bold text-[#1E2038]">
              300 / 300
            </div>
            <div className="mt-1 text-xs text-[#8F95B2]">9 outcomes · 4 languages</div>
          </div>

          <div className="rounded-xl border border-[#E2E4F0] bg-white p-5 shadow-sm">
            <div className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
              LLM Cost / Rescue
            </div>
            <div className="mt-1.5 font-mono text-3xl font-bold text-[#1E2038]">
              ₹0.15
            </div>
            <div className="mt-1 text-xs text-[#8F95B2]">Target &lt; ₹10</div>
          </div>

          <div className="rounded-xl border border-[#E2E4F0] bg-white p-5 shadow-sm">
            <div className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
              Safety Leaks
            </div>
            <div className="mt-1.5 font-mono text-3xl font-bold text-[#1E2038]">
              0
            </div>
            <div className="mt-1 text-xs text-[#8F95B2]">11/11 bad pincodes blocked</div>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-1 gap-5 md:grid-cols-2">
          <div className="flex flex-col justify-between rounded-xl border border-[#E2E4F0] bg-white p-6 shadow-sm">
            <div>
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#EEF2FF] text-[#5356FB]">
                <SlidersHorizontal className="h-4 w-4" />
              </div>
              <h2 className="mt-4 text-base font-bold text-[#1E2038]">
                Operations Console
              </h2>
              <p className="mt-1 text-sm text-[#55597D]">
                Queues, timelines, human takeover, and brand configs.
              </p>
            </div>
            <div className="mt-6 flex gap-2.5">
              <Link
                href="/ops"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#5356FB] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#4346E8]"
              >
                Open Console
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
              <Link
                href="/ops/conversations"
                className="inline-flex items-center rounded-lg border border-[#D5D8EB] bg-white px-4 py-2 text-xs font-semibold text-[#1E2038] transition-colors hover:bg-[#F4F5FF]"
              >
                Conversations
              </Link>
            </div>
          </div>

          <div className="flex flex-col justify-between rounded-xl border border-[#E2E4F0] bg-white p-6 shadow-sm">
            <div>
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#EEF2FF] text-[#5356FB]">
                <MessageSquare className="h-4 w-4" />
              </div>
              <h2 className="mt-4 text-base font-bold text-[#1E2038]">
                Customer Chat Demo
              </h2>
              <p className="mt-1 text-sm text-[#55597D]">
                Spawns a live sandbox NDR and opens WhatsApp-style chat.
              </p>

              <div className="mt-4 grid grid-cols-2 gap-2.5">
                <select
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="rounded-lg border border-[#D5D8EB] bg-[#F8F9FD] px-3 py-2 text-xs font-medium text-[#1E2038] focus:border-[#5356FB] focus:bg-white focus:outline-none"
                >
                  <option value="CUSTOMER_NOT_REACHABLE">Not Reachable</option>
                  <option value="ADDRESS_ISSUE">Address Issue</option>
                  <option value="FUTURE_DELIVERY_REQUESTED">Future Delivery</option>
                  <option value="COD_NOT_READY">COD Not Ready</option>
                  <option value="CUSTOMER_REFUSED">Refused</option>
                </select>
                <select
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                  className="rounded-lg border border-[#D5D8EB] bg-[#F8F9FD] px-3 py-2 text-xs font-medium text-[#1E2038] focus:border-[#5356FB] focus:bg-white focus:outline-none"
                >
                  <option value="hinglish">Hinglish</option>
                  <option value="en">English</option>
                  <option value="hi">Hindi</option>
                  <option value="ta">Tamil</option>
                </select>
              </div>
              {error && <p className="mt-2 text-xs text-[#B42343]">{error}</p>}
            </div>

            <div className="mt-6">
              <button
                type="button"
                onClick={launchDemoChat}
                disabled={creating}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#D5D8EB] bg-white px-4 py-2 text-xs font-semibold text-[#1E2038] transition-colors hover:bg-[#F4F5FF] disabled:opacity-50"
              >
                {creating ? "Creating NDR..." : "Launch Demo Chat"}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
