"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import {
  FileText,
  LayoutGrid,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  SlidersHorizontal,
  Menu,
  X,
} from "lucide-react";

const NAV_ITEMS = [
  { href: "/ops", label: "Overview", icon: LayoutGrid, exact: true },
  { href: "/ops/conversations", label: "Conversations", icon: MessageSquare, exact: false },
  { href: "/ops/audit", label: "Audit & Outbox", icon: FileText, exact: false },
  { href: "/ops/brands", label: "Brand Configs", icon: SlidersHorizontal, exact: false },
] as const;

export function OpsShell({
  title,
  headerActions,
  fullBleed = false,
  children,
}: {
  title: string;
  headerActions?: ReactNode;
  fullBleed?: boolean;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [expanded, setExpanded] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);

  const isActive = (href: string, exact: boolean) =>
    exact ? pathname === href : pathname.startsWith(href);

  return (
    <div
      className={`flex bg-[#F4F5FF] text-[#1E2038] ${
        fullBleed ? "h-screen overflow-hidden" : "min-h-screen"
      }`}
    >
      {/* Desktop Sidebar — matches ops_template exact geometry & palette */}
      <aside
        className={`sticky top-0 left-0 hidden h-screen shrink-0 flex-col justify-between border-r border-[#E2E4F0] bg-white shadow-sm transition-all duration-200 sm:flex ${
          expanded ? "w-[220px]" : "w-[68px]"
        }`}
      >
        <div className="w-full">
          <div className="flex h-[60px] items-center justify-between border-b border-[#E2E4F0] px-3">
            <Link
              href="/ops"
              className={`flex items-center gap-2.5 ${expanded ? "" : "mx-auto"}`}
            >
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#5356FB] font-mono text-xs font-bold text-white shadow-sm">
                DL
              </div>
              {expanded && (
                <div className="flex flex-col leading-tight">
                  <span className="text-xs font-bold tracking-wide text-[#1E2038]">
                    Dellivery
                  </span>
                  <span className="text-[10px] font-semibold text-[#5356FB]">
                    NDR Rescue
                  </span>
                </div>
              )}
            </Link>

            {expanded && (
              <button
                type="button"
                onClick={() => setExpanded(false)}
                className="flex h-7 w-7 items-center justify-center rounded-md text-[#55597D] transition-colors hover:bg-[#F0F2FA] hover:text-[#1E2038]"
                aria-label="Collapse sidebar"
              >
                <PanelLeftClose className="h-4 w-4" />
              </button>
            )}
          </div>

          <nav className="mt-3 space-y-1 px-2">
            {NAV_ITEMS.map(({ href, label, icon: Icon, exact }) => {
              const active = isActive(href, exact);
              return (
                <Link
                  key={href}
                  href={href}
                  title={expanded ? undefined : label}
                  className={`flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors ${
                    active
                      ? "bg-[#EEF2FF] font-semibold text-[#5356FB]"
                      : "text-[#55597D] hover:bg-[#F4F5FF] hover:text-[#1E2038]"
                  } ${expanded ? "" : "justify-center"}`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  {expanded && <span>{label}</span>}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex w-full items-center justify-between border-t border-[#E2E4F0] p-3">
          <div className={`flex items-center gap-2 ${expanded ? "" : "mx-auto"}`}>
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#5356FB]" />
            {expanded && (
              <span className="text-[11px] font-medium text-[#64748B]">
                TMS sandbox connected
              </span>
            )}
          </div>
          {!expanded && (
            <button
              type="button"
              onClick={() => setExpanded(true)}
              className="hidden h-7 w-7 items-center justify-center rounded-md text-[#55597D] hover:bg-[#F0F2FA] hover:text-[#1E2038] sm:flex"
              aria-label="Expand sidebar"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
          )}
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex sm:hidden">
          <div
            className="fixed inset-0 bg-[#1E2038]/30"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative z-10 flex w-[240px] flex-col border-r border-[#E2E4F0] bg-white shadow-xl">
            <div className="flex h-[60px] items-center justify-between border-b border-[#E2E4F0] px-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#5356FB] font-mono text-xs font-bold text-white">
                  DL
                </div>
                <span className="text-sm font-bold text-[#1E2038]">
                  Dellivery NDR
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="rounded-md p-1 text-[#55597D] hover:bg-[#F0F2FA]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <nav className="mt-3 space-y-1 px-2">
              {NAV_ITEMS.map(({ href, label, icon: Icon, exact }) => {
                const active = isActive(href, exact);
                return (
                  <Link
                    key={href}
                    href={href}
                    onClick={() => setMobileOpen(false)}
                    className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium ${
                      active
                        ? "bg-[#EEF2FF] font-semibold text-[#5356FB]"
                        : "text-[#55597D] hover:bg-[#F4F5FF]"
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    <span>{label}</span>
                  </Link>
                );
              })}
            </nav>
          </div>
        </div>
      )}

      {/* Main Column */}
      <div
        className={`flex min-w-0 flex-1 flex-col ${
          fullBleed ? "h-screen min-h-0 overflow-hidden" : ""
        }`}
      >
        <header className="sticky top-0 z-10 flex h-[60px] w-full items-center justify-between border-b border-[#E2E4F0] bg-white/95 px-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] backdrop-blur-md sm:px-8">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="flex h-8 w-8 items-center justify-center rounded-md border border-[#E2E4F0] text-[#55597D] sm:hidden"
              aria-label="Open menu"
            >
              <Menu className="h-4 w-4" />
            </button>
            <h1 className="text-lg font-bold tracking-tight text-[#1E2038]">
              {title}
            </h1>
          </div>

          <div className="flex items-center gap-3">
            {headerActions}
            <div className="hidden items-center gap-2 border-l border-[#E2E4F0] pl-3 md:flex">
              <div className="flex h-7 w-7 items-center justify-center rounded-full bg-[#EEF2FF] text-[11px] font-bold text-[#5356FB]">
                RM
              </div>
              <div className="leading-tight">
                <div className="text-xs font-semibold text-[#1E2038]">Ops Desk</div>
                <div className="text-[10px] text-[#64748B]">Gurugram</div>
              </div>
            </div>
          </div>
        </header>

        <main
          className={
            fullBleed
              ? "flex min-h-0 w-full flex-1 flex-col overflow-hidden"
              : "mx-auto w-full max-w-[1440px] flex-1 px-5 py-6 sm:px-8"
          }
        >
          {children}
        </main>
      </div>
    </div>
  );
}
