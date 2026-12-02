"use client";

import { useSyncExternalStore } from "react";

/**
 * Subscribe to a CSS media query. Returns false during server rendering and
 * the first client snapshot, then the real match after hydration.
 */
export function useMediaQuery(query: string) {
  const subscribe = (onChange: () => void) => {
    const media = window.matchMedia(query);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  };

  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
}
