"use client";

interface BadgeStyle {
  bg: string;
  text: string;
  border: string;
}

const RESOLVED: BadgeStyle = {
  bg: "bg-[#EEF2FF]",
  text: "text-[#3730A3]",
  border: "border-[#C7D2FE]",
};

const ACTIVE: BadgeStyle = {
  bg: "bg-[#F8F9FD]",
  text: "text-[#55597D]",
  border: "border-[#E2E4F0]",
};

const WARNING: BadgeStyle = {
  bg: "bg-[#FFF8EC]",
  text: "text-[#92400E]",
  border: "border-[#FDE3B6]",
};

const ERROR: BadgeStyle = {
  bg: "bg-[#FDECEF]",
  text: "text-[#B42343]",
  border: "border-[#F8BCC7]",
};

const NEUTRAL: BadgeStyle = {
  bg: "bg-[#F4F5F8]",
  text: "text-[#64748B]",
  border: "border-[#E2E8F0]",
};

const STATUS_MAP: Record<string, BadgeStyle> = {
  RESOLVED,
  SUCCEEDED: RESOLVED,
  OUTREACH_SENT: ACTIVE,
  REMINDER_SENT: ACTIVE,
  COLLECTING: ACTIVE,
  PENDING: ACTIVE,
  AWAITING_CONFIRMATION: WARNING,
  EXECUTING_WRITEBACK: WARNING,
  HUMAN_TAKEOVER: WARNING,
  ESCALATED_OPS: ERROR,
  CLOSED_POLITELY: ERROR,
  FAILED: ERROR,
  OPTED_OUT: NEUTRAL,
  OPEN: NEUTRAL,
};

/** Clean flat status badge — no green, no dots, no glow. */
export function StatusBadge({
  status,
  label,
}: {
  status: string;
  label?: string;
  showDot?: boolean;
}) {
  const style = STATUS_MAP[status] ?? NEUTRAL;
  const display = label ?? status.replaceAll("_", " ");

  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium tracking-tight whitespace-nowrap ${style.bg} ${style.text} ${style.border}`}
    >
      {display}
    </span>
  );
}

export function formatIstShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Kolkata",
  });
}

export function formatIstTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Kolkata",
  });
}
