"use client";

import { RADIUS_STEPS_M, formatRadiusLabel } from "@/features/area/radius";

export function RadiusChips({
  value,
  onChange,
  className = "",
}: {
  value: number;
  onChange: (radiusM: number) => void;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label="Search radius"
      className={`flex flex-wrap gap-1.5 ${className}`}
    >
      {RADIUS_STEPS_M.map((radius) => {
        const active = value === radius;
        return (
          <button
            key={radius}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(radius)}
            className={`inline-flex min-h-8 items-center rounded-[var(--radius-full)] border px-3 text-[12px] font-medium transition-colors ${
              active
                ? "border-[var(--hairline-strong)] bg-[var(--surface-card)] text-[var(--ink)]"
                : "border-[var(--hairline)] bg-[var(--surface-elevated)] text-[var(--mute)] hover:text-[var(--ink)]"
            }`}
          >
            {formatRadiusLabel(radius)}
          </button>
        );
      })}
    </div>
  );
}
