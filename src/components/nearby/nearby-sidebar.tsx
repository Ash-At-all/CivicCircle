"use client";

import type { ReactNode } from "react";
import { MapPin } from "lucide-react";
import { formatRadiusLabel } from "@/features/area/radius";
import { RadiusChips } from "./radius-chips";

export function NearbySidebar({
  localityName,
  cityName,
  radiusM,
  onRadiusChange,
  placeCount,
  peopleText,
  children,
  footer,
}: {
  localityName: string;
  cityName: string;
  radiusM: number;
  onRadiusChange: (radiusM: number) => void;
  placeCount: number;
  peopleText: string | null;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <aside
      aria-label="Nearby places"
      className="hidden min-h-0 flex-col border-r border-[var(--hairline)] bg-[var(--canvas)] lg:flex"
    >
      <div className="flex items-start justify-between gap-3 border-b border-[var(--hairline)] px-4 py-4">
        <div className="min-w-0">
          <p className="dateline mb-2 uppercase">
            <span className="dateline-mark" aria-hidden="true" />
            Nearby
          </p>
          <h1 className="truncate font-display text-[24px] leading-tight text-[var(--ink)]">
            {localityName}
          </h1>
          <p className="mt-1 truncate text-[12px] text-[var(--mute)]">{cityName}</p>
        </div>
        <span className="flex h-10 w-10 flex-none items-center justify-center rounded-[var(--radius-md)] border border-[var(--hairline)] bg-[var(--surface-elevated)] text-[var(--ink)]">
          <MapPin className="h-5 w-5" strokeWidth={1.7} aria-hidden="true" />
        </span>
      </div>

      <div className="border-b border-[var(--hairline)] px-4 py-3">
        <RadiusChips value={radiusM} onChange={onRadiusChange} />
        <p className="mt-2 text-[12px] text-[var(--mute)]" aria-live="polite">
          {placeCount} {placeCount === 1 ? "place" : "places"} within {formatRadiusLabel(radiusM)}
        </p>
        {peopleText ? (
          <p className="mt-1 text-[12px] text-[var(--ash)]">{peopleText}</p>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">{children}</div>

      {footer ? (
        <div className="border-t border-[var(--hairline)] px-4 py-3 text-[11px] leading-relaxed tracking-[0.2px] text-[var(--ash)]">
          {footer}
        </div>
      ) : null}
    </aside>
  );
}
