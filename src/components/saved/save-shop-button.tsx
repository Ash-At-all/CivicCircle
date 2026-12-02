"use client";

import { useEffect, useState } from "react";
import { Bookmark, BookmarkCheck } from "lucide-react";
import { isShopSaved, toggleSavedShop, type SavedShop } from "@/features/saved/store";

type SaveShopInput = Omit<SavedShop, "savedAt">;

export function SaveShopButton({
  shop,
  className = "",
  iconOnly = false,
}: {
  shop: SaveShopInput;
  className?: string;
  iconOnly?: boolean;
}) {
  const [saved, setSaved] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const id = window.setTimeout(() => {
      setSaved(isShopSaved(shop.id));
      setHydrated(true);
    }, 0);
    return () => window.clearTimeout(id);
  }, [shop.id]);

  const label = saved ? "Saved" : "Save";

  return (
    <button
      type="button"
      aria-pressed={hydrated ? saved : undefined}
      aria-label={iconOnly ? label : undefined}
      title={iconOnly ? label : undefined}
      className={`btn btn-sm btn-tertiary ${iconOnly ? "px-2" : "gap-1.5"} ${saved ? "text-[var(--accent-ember-ink)]" : ""} ${className}`}
      onClick={() => setSaved(toggleSavedShop(shop))}
    >
      {saved ? (
        <BookmarkCheck className="h-4 w-4" strokeWidth={1.9} />
      ) : (
        <Bookmark className="h-4 w-4" strokeWidth={1.8} />
      )}
      {iconOnly ? <span className="sr-only">{label}</span> : <span>{label}</span>}
    </button>
  );
}
