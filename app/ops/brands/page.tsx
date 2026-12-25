"use client";

import { useEffect, useState } from "react";
import { Check, RefreshCw } from "lucide-react";
import { OpsShell } from "@/components/ops/ops-shell";

interface BrandConfig {
  id: string;
  brandName: string;
  tone: string;
  allowedActions: string[];
  allowedLanguages: string[];
  supportContact: string;
}

const ALL_ACTIONS = ["reattempt", "address_update", "prepaid", "rto"] as const;
const ALL_LANGUAGES = ["en", "hinglish", "hi", "ta"] as const;

export default function BrandsPage() {
  const [brands, setBrands] = useState<BrandConfig[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingBrand, setSavingBrand] = useState<string | null>(null);
  const [savedBrand, setSavedBrand] = useState<string | null>(null);

  const loadBrands = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/ops/brands");
      if (res.ok) {
        const d = (await res.json()) as { brands: BrandConfig[] };
        setBrands(d.brands);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    fetch("/api/ops/brands")
      .then(async (res) => {
        if (!cancelled && res.ok) {
          const d = (await res.json()) as { brands: BrandConfig[] };
          if (!cancelled) setBrands(d.brands);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const toggleItem = (
    brandName: string,
    field: "allowedActions" | "allowedLanguages",
    item: string
  ) => {
    setBrands((prev) =>
      prev.map((b) => {
        if (b.brandName !== brandName) return b;
        const set = new Set(b[field]);
        if (set.has(item)) {
          if (set.size > 1) set.delete(item);
        } else {
          set.add(item);
        }
        return { ...b, [field]: Array.from(set) };
      })
    );
  };

  async function saveBrand(b: BrandConfig) {
    setSavingBrand(b.brandName);
    setSavedBrand(null);
    try {
      const res = await fetch("/api/ops/brands", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brandName: b.brandName,
          tone: b.tone,
          allowedActions: b.allowedActions,
          allowedLanguages: b.allowedLanguages,
          supportContact: b.supportContact,
        }),
      });
      if (res.ok) {
        setSavedBrand(b.brandName);
        setTimeout(() => setSavedBrand(null), 2_500);
      }
    } finally {
      setSavingBrand(null);
    }
  }

  return (
    <OpsShell
      title="Brand Configs"
      headerActions={
        <button
          type="button"
          onClick={() => void loadBrands()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#D5D8EB] bg-white px-3 py-1.5 text-xs font-semibold text-[#1E2038] hover:bg-[#F4F5FF]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      }
    >
      <div className="space-y-6">
        <div className="rounded-xl border border-[#E2E4F0] bg-white p-6 shadow-sm">
          <h2 className="text-xl font-bold tracking-tight text-[#1E2038]">
            Per-Brand Agent Guardrails (G2)
          </h2>
          <p className="mt-1 text-sm text-[#55597D]">
            Control conversation tone, allowed TMS recovery actions, supported languages, and escalation support contacts per D2C brand.
          </p>
        </div>

        {brands.length === 0 && !loading && (
          <div className="rounded-xl border border-[#E2E4F0] bg-white p-8 text-center text-sm text-[#64748B] shadow-sm">
            No brands seeded yet. Sync NDRs from the Overview page to populate brand configs automatically.
          </div>
        )}

        <div className="grid gap-4 md:grid-cols-2">
          {brands.map((b) => {
            const isSaving = savingBrand === b.brandName;
            const isSaved = savedBrand === b.brandName;
            return (
              <div
                key={b.id}
                className="rounded-xl border border-[#E2E4F0] bg-white p-5 shadow-sm"
              >
                <div className="flex items-center justify-between border-b border-[#EDF0F8] pb-3">
                  <div>
                    <h3 className="text-sm font-bold text-[#1E2038]">{b.brandName}</h3>
                    <p className="text-[11px] text-[#8F95B2]">Active pilot configuration</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void saveBrand(b)}
                    disabled={isSaving}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 ${
                      isSaved
                        ? "border border-[#C7D2FE] bg-[#EEF2FF] text-[#3730A3]"
                        : "bg-[#5356FB] text-white hover:bg-[#4346E8]"
                    }`}
                  >
                    {isSaved ? (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        Saved
                      </>
                    ) : isSaving ? (
                      "Saving..."
                    ) : (
                      "Save Config"
                    )}
                  </button>
                </div>

                <div className="mt-4 space-y-3 text-xs">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block">
                      <span className="font-semibold text-[#55597D]">Tone</span>
                      <input
                        value={b.tone}
                        onChange={(e) =>
                          setBrands((prev) =>
                            prev.map((x) =>
                              x.brandName === b.brandName
                                ? { ...x, tone: e.target.value }
                                : x
                            )
                          )
                        }
                        className="mt-1 w-full rounded-lg border border-[#D5D8EB] bg-[#F8F9FD] px-3 py-1.5 text-[#1E2038] focus:border-[#5356FB] focus:bg-white focus:outline-none"
                      />
                    </label>
                    <label className="block">
                      <span className="font-semibold text-[#55597D]">Support Contact</span>
                      <input
                        value={b.supportContact}
                        onChange={(e) =>
                          setBrands((prev) =>
                            prev.map((x) =>
                              x.brandName === b.brandName
                                ? { ...x, supportContact: e.target.value }
                                : x
                            )
                          )
                        }
                        className="mt-1 w-full rounded-lg border border-[#D5D8EB] bg-[#F8F9FD] px-3 py-1.5 text-[#1E2038] focus:border-[#5356FB] focus:bg-white focus:outline-none"
                      />
                    </label>
                  </div>

                  <div>
                    <div className="mb-1.5 font-semibold text-[#55597D]">
                      Allowed Actions
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {ALL_ACTIONS.map((act) => {
                        const enabled = b.allowedActions.includes(act);
                        return (
                          <button
                            key={act}
                            type="button"
                            onClick={() => toggleItem(b.brandName, "allowedActions", act)}
                            className={`rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold transition-colors ${
                              enabled
                                ? "border-[#C7D2FE] bg-[#EEF2FF] text-[#5356FB]"
                                : "border-[#E2E8F0] bg-[#F8F9FD] text-[#8F95B2]"
                            }`}
                          >
                            {act}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <div className="mb-1.5 font-semibold text-[#55597D]">
                      Allowed Languages
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {ALL_LANGUAGES.map((lang) => {
                        const enabled = b.allowedLanguages.includes(lang);
                        return (
                          <button
                            key={lang}
                            type="button"
                            onClick={() => toggleItem(b.brandName, "allowedLanguages", lang)}
                            className={`rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase transition-colors ${
                              enabled
                                ? "border-[#C7D2FE] bg-[#EEF2FF] text-[#3730A3]"
                                : "border-[#E2E8F0] bg-[#F8F9FD] text-[#8F95B2]"
                            }`}
                          >
                            {lang}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </OpsShell>
  );
}
