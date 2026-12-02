"use client";

import { useEffect, useMemo, useState } from "react";
import { ShopCard, type ShopLanguage } from "./ShopCard";
import {
  SHOP_CATEGORIES,
  SHOP_CATEGORY_LABELS,
  type ShopCategory,
} from "@/features/shops/categories";
import { filterNearbyShops } from "@/features/shops/filter";
import type { NearbyShop } from "@/features/shops/types";

type SortMode = "nearest" | "name";

const RECENT_SHOP_SEARCHES_KEY = "civiccircle-shop-searches";

const CHIP_BASE =
  "inline-flex min-h-8 flex-none items-center gap-1.5 rounded-[var(--radius-full)] border px-3 text-[12px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40";
const CHIP_ACTIVE =
  "border-[var(--hairline-strong)] bg-[var(--surface-card)] text-[var(--ink)]";
const CHIP_IDLE =
  "border-[var(--hairline)] bg-[var(--surface-elevated)] text-[var(--mute)] hover:text-[var(--ink)]";

export function ShopsList({
  shops,
  language = "en",
  selectedShopId,
  reviewsSignal = 0,
  category,
  onCategoryChange,
  query,
  onQueryChange,
}: {
  shops: NearbyShop[];
  language?: ShopLanguage;
  selectedShopId?: string | null;
  reviewsSignal?: number;
  category: ShopCategory | "all";
  onCategoryChange: (category: ShopCategory | "all") => void;
  query: string;
  onQueryChange: (query: string) => void;
}) {
  const [sort, setSort] = useState<SortMode>("nearest");
  const [recentSearches, setRecentSearches] = useState<string[]>([]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      try {
        const raw = window.localStorage.getItem(RECENT_SHOP_SEARCHES_KEY);
        const parsed = raw ? (JSON.parse(raw) as unknown) : [];
        if (Array.isArray(parsed)) {
          setRecentSearches(parsed.filter((v): v is string => typeof v === "string").slice(0, 5));
        }
      } catch {}
    }, 0);
    return () => window.clearTimeout(id);
  }, []);

  // A marker click selects a shop, so clear filters that could hide its card.
  useEffect(() => {
    if (!selectedShopId) return;
    const id = window.setTimeout(() => {
      onCategoryChange("all");
      onQueryChange("");
    }, 0);
    return () => window.clearTimeout(id);
  }, [selectedShopId, onCategoryChange, onQueryChange]);

  const categoryCounts = useMemo(() => {
    const counts = Object.fromEntries(
      SHOP_CATEGORIES.map((c) => [c, 0]),
    ) as Record<ShopCategory, number>;
    for (const shop of shops) {
      if (shop.category in counts) counts[shop.category as ShopCategory] += 1;
    }
    return counts;
  }, [shops]);

  // A radius change can empty the selected category; fall back to all so the
  // list never sits on a disabled chip with no way back.
  useEffect(() => {
    if (category !== "all" && categoryCounts[category] === 0) {
      onCategoryChange("all");
    }
  }, [category, categoryCounts, onCategoryChange]);

  function rememberSearch(value: string) {
    const q = value.trim();
    if (q.length < 2) return;
    setRecentSearches((prev) => {
      const next = [q, ...prev.filter((s) => s.toLowerCase() !== q.toLowerCase())].slice(0, 5);
      try {
        window.localStorage.setItem(RECENT_SHOP_SEARCHES_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  }

  const filtered = useMemo(() => {
    const list = filterNearbyShops(shops, category, query);
    return [...list].sort((a, b) => {
      if (sort === "name") {
        const aName = language === "hi" && a.name_hi ? a.name_hi : a.name;
        const bName = language === "hi" && b.name_hi ? b.name_hi : b.name;
        return aName.localeCompare(bName);
      }
      return a.distance_m - b.distance_m;
    });
  }, [shops, category, sort, query, language]);

  return (
    <section aria-label="Nearby shops">
      <div
        role="group"
        aria-label="Shop categories"
        className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1"
      >
        <button
          type="button"
          aria-pressed={category === "all"}
          onClick={() => onCategoryChange("all")}
          className={`${CHIP_BASE} ${category === "all" ? CHIP_ACTIVE : CHIP_IDLE}`}
        >
          All
          <span className="tabular-nums text-[11px] text-[var(--ash)]">{shops.length}</span>
        </button>
        {SHOP_CATEGORIES.map((c) => {
          const count = categoryCounts[c];
          const active = category === c;
          return (
            <button
              key={c}
              type="button"
              aria-pressed={active}
              disabled={count === 0}
              onClick={() => onCategoryChange(c)}
              className={`${CHIP_BASE} ${active ? CHIP_ACTIVE : CHIP_IDLE}`}
            >
              {SHOP_CATEGORY_LABELS[c]}
              <span className="tabular-nums text-[11px] text-[var(--ash)]">{count}</span>
            </button>
          );
        })}
      </div>

      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <label className="block text-[12px] text-[var(--mute)]">
          Sort
          <select
            className="field mt-1 text-[var(--ink)]"
            value={sort}
            onChange={(e) => setSort(e.target.value as SortMode)}
          >
            <option value="nearest" className="bg-[var(--surface-elevated)] text-[var(--ink)]">Nearest first</option>
            <option value="name" className="bg-[var(--surface-elevated)] text-[var(--ink)]">Name A to Z</option>
          </select>
        </label>
        <label className="block text-[12px] text-[var(--mute)]">
          Search
          <input
            type="search"
            className="field mt-1"
            placeholder="Search name or address"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") rememberSearch(query);
            }}
            onBlur={() => rememberSearch(query)}
          />
        </label>
      </div>

      {recentSearches.length > 0 && !query.trim() ? (
        <div className="mt-3">
          <p className="mb-2 text-[12px] font-medium text-[var(--mute)]">Recent searches</p>
          <div className="flex flex-wrap gap-2">
            {recentSearches.map((term) => (
              <button
                key={term}
                type="button"
                className="inline-flex min-h-8 items-center rounded-[var(--radius-sm)] border border-[var(--hairline)] bg-[var(--surface-elevated)] px-3 text-[12px] text-[var(--body-text)] transition-colors hover:border-[var(--hairline-strong)]"
                onClick={() => onQueryChange(term)}
              >
                {term}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <p className="mt-3 text-[12px] text-[var(--mute)]" aria-live="polite">
        {filtered.length} of {shops.length} shop{shops.length === 1 ? "" : "s"} shown
      </p>

      {shops.length === 0 && category === "all" ? (
        <div className="mt-3 rounded-[var(--radius-lg)] border border-[var(--hairline)] bg-[var(--surface)] p-4 text-center">
          <p className="text-[14px] font-medium text-[var(--ink)]">No shops in this radius yet</p>
          <p className="mt-1 text-[13px] text-[var(--mute)]">
            Try increasing the search radius in map settings or check again later.
          </p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="mt-3 rounded-[var(--radius-lg)] border border-[var(--hairline)] bg-[var(--surface)] p-4 text-center">
          <p className="text-[14px] font-medium text-[var(--ink)]">No shops match your filters</p>
          <p className="mt-1 text-[13px] text-[var(--mute)]">
            Try a different name, category, or sort option.
          </p>
          <button
            type="button"
            className="btn btn-sm btn-tertiary mx-auto mt-3"
            onClick={() => {
              onQueryChange("");
              onCategoryChange("all");
              setSort("nearest");
            }}
          >
            Clear filters
          </button>
        </div>
      ) : (
        <div className="mt-3 grid gap-2.5">
          {filtered.map((shop) => (
            <ShopCard
              key={shop.id}
              shop={shop}
              language={language}
              highlighted={selectedShopId === shop.id}
              reviewsSignal={selectedShopId === shop.id ? reviewsSignal : 0}
            />
          ))}
        </div>
      )}
    </section>
  );
}
