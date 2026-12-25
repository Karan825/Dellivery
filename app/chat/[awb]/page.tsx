"use client";

import { useParams, useRouter } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCheck,
  Plus,
  Search,
  SendHorizontal,
} from "lucide-react";
import { StatusBadge, formatIstTime } from "@/components/ops/status-badge";

interface ChatMessage {
  id: string;
  role: "customer" | "assistant" | "human_ops" | "system";
  text: string;
  createdAt: string;
}

interface ChatPayload {
  conversationId: string;
  awb: string;
  brand: string;
  codAmount: number;
  reasonCode: string;
  attemptNo: number;
  city: string;
  state: string;
  language: string;
  outcomeAction: string | null;
  optedOut: boolean;
  messages: ChatMessage[];
}

interface QuickReply {
  label: string;
  text: string;
}

const TERMINAL_STATES = new Set([
  "RESOLVED",
  "OPTED_OUT",
  "CLOSED_POLITELY",
  "ESCALATED_OPS",
]);

// Static personal chats so the left rail reads like a real customer's WhatsApp
// (and avoids exposing other customers' orders in the customer-facing view).
const DUMMY_CONTACTS = [
  { id: "c1", name: "Mom", initials: "M", preview: "Reached home safely?", time: "12:18 pm", unread: 0 },
  { id: "c2", name: "Rohan Verma", initials: "RV", preview: "Match starts at 7:30 tonight", time: "11:45 am", unread: 2 },
  { id: "c3", name: "Priya Nair", initials: "PN", preview: "Sent you the photos on Drive", time: "10:30 am", unread: 0 },
  { id: "c4", name: "Flatmates", initials: "FM", preview: "Vikram: milk khatam ho gaya", time: "9:52 am", unread: 4 },
  { id: "c5", name: "Ananya Kapoor", initials: "AK", preview: "Weekend plan confirmed", time: "Yesterday", unread: 0 },
  { id: "c6", name: "Arjun Mehta", initials: "AM", preview: "Call me after 6", time: "Yesterday", unread: 0 },
  { id: "c7", name: "Society Group", initials: "SG", preview: "Water supply back at 4 PM", time: "Yesterday", unread: 0 },
] as const;

function getContextualReplies(chat: ChatPayload): QuickReply[] {
  const lang = chat.language;

  if (chat.state === "AWAITING_CONFIRMATION") {
    if (lang === "hinglish") {
      return [
        { label: "Haan, sahi hai", text: "Haan sahi hai" },
        { label: "Change karna hai", text: "Mujhe details change karni hain" },
      ];
    }
    if (lang === "hi") {
      return [
        { label: "हाँ, सही है", text: "हाँ, सही है" },
        { label: "बदलना है", text: "मुझे विवरण बदलना है" },
      ];
    }
    if (lang === "ta") {
      return [
        { label: "ஆம், சரி", text: "ஆம், சரி" },
        { label: "மாற்ற வேண்டும்", text: "விவரங்களை மாற்ற வேண்டும்" },
      ];
    }
    return [
      { label: "Yes, confirm", text: "Yes, correct" },
      { label: "Change details", text: "I want to change the details" },
    ];
  }

  switch (chat.reasonCode) {
    case "ADDRESS_ISSUE":
      // Customers must type their own real address — never suggest fake addresses or typos.
      return [];
    case "COD_NOT_READY":
      return [
        { label: "Pay online (Prepaid)", text: "Can I pay online instead of cash?" },
        { label: "Re-attempt tomorrow", text: "Tomorrow morning works please" },
        { label: "Stop messages", text: "STOP" },
      ];
    case "CUSTOMER_REFUSED":
      return [
        { label: "Re-attempt delivery", text: "Please re-attempt tomorrow morning" },
        { label: "Cancel / Return", text: "I don't want it anymore, return it" },
        { label: "Stop messages", text: "STOP" },
      ];
    default:
      return [
        { label: "Tomorrow morning", text: "Tomorrow morning works please" },
        { label: "Tomorrow evening", text: "Tomorrow evening works please" },
        { label: "Stop messages", text: "STOP" },
      ];
  }
}

function ChatWorkspace() {
  const params = useParams<{ awb: string }>();
  const router = useRouter();
  const awb = decodeURIComponent(params.awb ?? "");

  const [search, setSearch] = useState("");
  const [chat, setChat] = useState<ChatPayload | null>(null);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sendingRef = useRef(false);
  const tempSeqRef = useRef(0);
  const endRef = useRef<HTMLDivElement | null>(null);

  // Load active order conversation.
  useEffect(() => {
    if (!awb) return;
    let cancelled = false;

    fetch(`/api/chat/${encodeURIComponent(awb)}`)
      .then(async (res) => {
        const data = (await res.json()) as ChatPayload & { error?: string };
        if (cancelled) return;
        if (!res.ok) {
          setError(data.error ?? "Failed to load conversation");
          return;
        }
        setChat(data);
        setError(null);
      })
      .catch(() => {
        if (!cancelled) setError("Network error loading conversation");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [awb]);

  // Background poll for human-ops replies (paused while sending).
  useEffect(() => {
    if (!awb || !chat || TERMINAL_STATES.has(chat.state)) return;
    const timer = setInterval(() => {
      if (sendingRef.current) return;
      fetch(`/api/chat/${encodeURIComponent(awb)}`)
        .then(async (res) => {
          if (!res.ok || sendingRef.current) return;
          const data = (await res.json()) as ChatPayload;
          setChat(data);
        })
        .catch(() => {});
    }, 5_000);
    return () => clearInterval(timer);
  }, [awb, chat]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chat?.messages.length, sending]);

  const filteredContacts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return DUMMY_CONTACTS;
    return DUMMY_CONTACTS.filter(
      (c) =>
        c.name.toLowerCase().includes(q) || c.preview.toLowerCase().includes(q)
    );
  }, [search]);

  const lastMessage = chat?.messages[chat.messages.length - 1] ?? null;
  const latestPreview = lastMessage
    ? lastMessage.text
    : chat
      ? `${chat.brand} · ${chat.awb}`
      : "Connecting...";
  const latestTime = lastMessage ? formatIstTime(lastMessage.createdAt) : "Now";

  const showPrimaryMatch = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      "dellivery support".includes(q) ||
      (chat?.brand.toLowerCase().includes(q) ?? false) ||
      awb.toLowerCase().includes(q)
    );
  }, [search, chat?.brand, awb]);

  const isClosed = chat ? TERMINAL_STATES.has(chat.state) : false;
  const quickReplies = useMemo(
    () => (chat && !isClosed && chat.state !== "HUMAN_TAKEOVER" ? getContextualReplies(chat) : []),
    [chat, isClosed]
  );

  // Attach interactive reply buttons to the last assistant message (real WhatsApp Business UX).
  const lastAssistantIdx = useMemo(() => {
    if (!chat) return -1;
    for (let i = chat.messages.length - 1; i >= 0; i--) {
      if (chat.messages[i].role === "assistant") return i;
    }
    return -1;
  }, [chat]);

  async function handleSend(textOverride?: string) {
    const text = (textOverride ?? input).trim();
    if (!text || sendingRef.current || !awb) return;

    sendingRef.current = true;
    setSending(true);
    setInput("");
    setError(null);

    tempSeqRef.current += 1;
    const tempId = `temp-${tempSeqRef.current}`;
    const optimisticMsg: ChatMessage = {
      id: tempId,
      role: "customer",
      text,
      createdAt: new Date().toISOString(),
    };
    setChat((prev) =>
      prev ? { ...prev, messages: [...prev.messages, optimisticMsg] } : prev
    );

    try {
      const res = await fetch(`/api/chat/${encodeURIComponent(awb)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      const data = (await res.json()) as Partial<ChatPayload> & { error?: string };
      if (!res.ok) {
        setError(data.error ?? "Failed to send message");
        setChat((prev) =>
          prev
            ? { ...prev, messages: prev.messages.filter((m) => m.id !== tempId) }
            : prev
        );
        return;
      }

      setChat((prev) =>
        prev
          ? {
              ...prev,
              state: data.state ?? prev.state,
              language: data.language ?? prev.language,
              outcomeAction: data.outcomeAction ?? prev.outcomeAction,
              messages: data.messages ?? prev.messages,
            }
          : prev
      );
    } catch {
      setError("Network error sending message");
      setChat((prev) =>
        prev
          ? { ...prev, messages: prev.messages.filter((m) => m.id !== tempId) }
          : prev
      );
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  async function handleNewDemoChat() {
    if (creating) return;
    setCreating(true);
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
      const data = (await res.json()) as { awb?: string };
      if (res.ok && data.awb) {
        router.push(`/chat/${encodeURIComponent(data.awb)}`);
      }
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="relative flex h-screen w-screen items-center justify-center overflow-hidden bg-[#E8EAF2]">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[120px] bg-[#5356FB]" />

      {/* Centered 2-pane WhatsApp Web frame */}
      <div className="relative z-10 flex h-full w-full max-w-[1400px] overflow-hidden bg-white shadow-lg sm:h-[calc(100vh-36px)] sm:rounded-lg sm:border sm:border-[#D5D8EB]">
        {/* LEFT RAIL: Customer's personal chat list (Dellivery active + realistic dummy contacts) */}
        <aside className="hidden w-[340px] shrink-0 flex-col border-r border-[#E2E4F0] bg-white md:flex">
          <div className="flex h-[60px] shrink-0 items-center justify-between border-b border-[#E2E4F0] bg-[#F4F5FA] px-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[#1E2038] text-xs font-bold text-white">
                DC
              </div>
              <div className="leading-tight">
                <div className="text-[13px] font-bold text-[#1E2038]">Chats</div>
                <div className="text-[11px] text-[#64748B]">Customer view</div>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => void handleNewDemoChat()}
                disabled={creating}
                title="Start new demo order chat"
                className="flex h-8 w-8 items-center justify-center rounded-full text-[#55597D] transition-colors hover:bg-[#E8EAF2] hover:text-[#1E2038] disabled:opacity-40"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="shrink-0 border-b border-[#EDF0F8] bg-white px-3 py-2">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#8E92BC]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search or start new chat"
                className="w-full rounded-lg bg-[#F4F5FA] py-1.5 pr-3 pl-9 text-xs text-[#1E2038] placeholder-[#8E92BC] outline-none focus:ring-1 focus:ring-[#5356FB]/40"
              />
            </div>
          </div>

          <div className="min-h-0 flex-1 divide-y divide-[#F0F2FA] overflow-y-auto">
            {/* Active Dellivery business thread */}
            {showPrimaryMatch && (
              <div className="flex items-center gap-3 bg-[#EEF2FF] px-3.5 py-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#5356FB] font-mono text-xs font-bold text-white">
                  DL
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[13px] font-bold text-[#1E2038]">
                      Dellivery · {chat?.brand ?? "Order"}
                    </span>
                    <span className="shrink-0 text-[10px] font-medium text-[#5356FB]">
                      {latestTime}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-[11.5px] text-[#55597D]">
                    {latestPreview}
                  </p>
                </div>
              </div>
            )}

            {/* Realistic personal contacts (visual context only — no other customers' data) */}
            {filteredContacts.map((c) => (
              <div
                key={c.id}
                className="flex cursor-default items-center gap-3 px-3.5 py-3 transition-colors hover:bg-[#F8F9FD]"
              >
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#F0F2FA] text-xs font-semibold text-[#55597D]">
                  {c.initials}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[13px] font-semibold text-[#1E2038]">
                      {c.name}
                    </span>
                    <span className="shrink-0 text-[10px] text-[#8F95B2]">
                      {c.time}
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-center justify-between gap-2">
                    <span className="truncate text-[11.5px] text-[#64748B]">
                      {c.preview}
                    </span>
                    {c.unread > 0 && (
                      <span className="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-[#5356FB] px-1 text-[10px] font-semibold text-white">
                        {c.unread}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </aside>

        {/* RIGHT PANE: Full-width active Dellivery chat */}
        <section className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-[60px] shrink-0 items-center justify-between border-b border-[#E2E4F0] bg-[#F4F5FA] px-5">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#5356FB] font-mono text-xs font-bold text-white">
                DL
              </div>
              <div className="min-w-0 leading-tight">
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm font-semibold text-[#1E2038]">
                    Dellivery · {chat?.brand ?? "Support"}
                  </span>
                  {chat && <StatusBadge status={chat.state} />}
                </div>
                <div className="truncate font-mono text-[11px] text-[#64748B]">
                  {chat
                    ? `${chat.awb} · ₹${chat.codAmount} COD · ${chat.city}`
                    : "Connecting..."}
                </div>
              </div>
            </div>
          </header>

          {chat?.state === "HUMAN_TAKEOVER" && (
            <div className="shrink-0 border-b border-[#FDE3B6] bg-[#FFF8EC] px-4 py-1.5 text-center text-xs font-medium text-[#92400E]">
              A Dellivery operations specialist has joined this chat.
            </div>
          )}

          {/* Edge-to-edge message canvas (no awkward centered middle column!) */}
          <main
            className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-7"
            style={{
              backgroundColor: "#F4F5FA",
              backgroundImage: "radial-gradient(#D8DCEA 0.85px, transparent 0.85px)",
              backgroundSize: "18px 18px",
            }}
          >
            {loading && (
              <div className="py-10 text-center text-xs text-[#64748B]">
                Loading conversation...
              </div>
            )}
            {error && (
              <div className="mx-auto mb-3 max-w-sm rounded-lg border border-[#F8BCC7] bg-[#FDECEF] px-3 py-2 text-center text-xs text-[#B42343]">
                {error}
              </div>
            )}

            <div className="flex flex-col gap-2.5">
              {chat?.messages.map((m, idx) => {
                const isCustomer = m.role === "customer";
                const isHuman = m.role === "human_ops";
                const showAttachedReplies =
                  idx === lastAssistantIdx &&
                  quickReplies.length > 0 &&
                  !sending;

                return (
                  <div
                    key={m.id}
                    className={`flex ${isCustomer ? "justify-end" : "justify-start"}`}
                  >
                    <div
                      className={`max-w-[78%] overflow-hidden rounded-lg border shadow-[0_1px_1px_rgba(30,32,56,0.06)] sm:max-w-[60%] ${
                        isCustomer
                          ? "rounded-tr-none border-[#C7D2FE] bg-[#EEF2FF] text-[#1E2038]"
                          : isHuman
                            ? "rounded-tl-none border-[#FDE3B6] bg-[#FFF8EC] text-[#1E2038]"
                            : "rounded-tl-none border-[#E2E4F0] bg-white text-[#1E2038]"
                      }`}
                    >
                      <div className="px-3.5 py-2 text-[13.5px] leading-snug">
                        {isHuman && (
                          <div className="mb-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#92400E]">
                            Ops Specialist
                          </div>
                        )}
                        <span className="whitespace-pre-wrap">{m.text}</span>
                        <span className="ml-3 inline-flex translate-y-0.5 items-center gap-1 align-bottom text-[10px] text-[#8F95B2]">
                          {formatIstTime(m.createdAt)}
                          {isCustomer && (
                            <CheckCheck className="h-3 w-3 text-[#5356FB]" />
                          )}
                        </span>
                      </div>

                      {/* WhatsApp-Business-style quick reply buttons attached inside the bubble */}
                      {showAttachedReplies && (
                        <div className="divide-y divide-[#EDF0F8] border-t border-[#E2E4F0] bg-[#F8F9FD]/60">
                          {quickReplies.map((q) => (
                            <button
                              key={q.label}
                              type="button"
                              onClick={() => void handleSend(q.text)}
                              className="block w-full px-3.5 py-2 text-center text-xs font-semibold text-[#5356FB] transition-colors hover:bg-[#EEF2FF]"
                            >
                              {q.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}

              {sending && (
                <div className="flex justify-start">
                  <div className="rounded-lg rounded-tl-none border border-[#E2E4F0] bg-white px-3.5 py-2 text-xs text-[#8F95B2] shadow-[0_1px_1px_rgba(30,32,56,0.06)]">
                    Typing...
                  </div>
                </div>
              )}
              <div ref={endRef} />
            </div>
          </main>

          {/* Pure minimal bottom composer — no extra chip bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSend();
            }}
            className="flex h-[62px] shrink-0 items-center gap-3 border-t border-[#E2E4F0] bg-[#F4F5FA] px-4"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={sending || isClosed || loading}
              placeholder={
                isClosed
                  ? "This conversation is closed"
                  : "Type a message"
              }
              className="flex-1 rounded-full border border-[#E2E4F0] bg-white px-4 py-2.5 text-sm text-[#1E2038] placeholder-[#8E92BC] outline-none focus:border-[#5356FB] disabled:bg-[#F1F3F9]"
            />
            <button
              type="submit"
              disabled={sending || isClosed || !input.trim()}
              aria-label="Send message"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#5356FB] text-white transition-colors hover:bg-[#4346E8] disabled:opacity-40"
            >
              <SendHorizontal className="h-4 w-4" />
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}

export default function ChatPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-screen items-center justify-center bg-[#E8EAF2] text-sm text-[#55597D]">
          Loading chat...
        </div>
      }
    >
      <ChatWorkspace />
    </Suspense>
  );
}
