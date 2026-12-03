"use client";

import { useEffect, useRef } from "react";
import { MapPin } from "lucide-react";

const AUTO_HIDE_MS = 4500;

export const DEFAULT_LOCATION_PROMPT =
  "Do you want to make this location your default, so your area updates stay current?";

type Props = {
  /** Changes on every manual area change so the timer restarts. */
  nonce: number;
  busy?: boolean;
  onYes: () => void;
  onNotNow: () => void;
};

/**
 * Small non-modal banner shown after a manual area pick. It auto-hides after
 * 4.5 seconds; any button dismisses it immediately.
 */
export function DefaultLocationBanner({ nonce, busy = false, onYes, onNotNow }: Props) {
  const onNotNowRef = useRef(onNotNow);
  useEffect(() => {
    onNotNowRef.current = onNotNow;
  }, [onNotNow]);

  useEffect(() => {
    const id = window.setTimeout(() => onNotNowRef.current(), AUTO_HIDE_MS);
    return () => window.clearTimeout(id);
  }, [nonce]);

  return (
    <div
      role="region"
      aria-label="Save default location"
      className="pointer-events-none fixed inset-x-0 top-0 z-[75] flex justify-center px-3 pt-[max(env(safe-area-inset-top),12px)] sm:px-6"
    >
      <div className="pointer-events-auto flex w-full max-w-2xl flex-col gap-2 rounded-[var(--radius-lg)] border border-[var(--hairline)] bg-[var(--surface)] p-3 shadow-[0_14px_40px_rgba(0,0,0,0.28)] sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-2.5">
          <span className="mt-0.5 flex h-7 w-7 flex-none items-center justify-center rounded-[var(--radius-sm)] border border-[var(--hairline)] bg-[var(--surface-elevated)] text-[var(--accent-ember)]">
            <MapPin className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
          </span>
          <p className="text-[13px] leading-relaxed text-[var(--ink)]">
            {DEFAULT_LOCATION_PROMPT}
          </p>
        </div>
        <div className="flex flex-none items-center gap-2 pl-9 sm:pl-0">
          <button
            type="button"
            className="btn btn-sm btn-primary min-h-[34px] justify-center"
            onClick={onYes}
            disabled={busy}
          >
            {busy ? "Saving..." : "Yes"}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-tertiary min-h-[34px] justify-center"
            onClick={onNotNow}
            disabled={busy}
          >
            Not now
          </button>
        </div>
      </div>
    </div>
  );
}
