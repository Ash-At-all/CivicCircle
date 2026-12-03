"use client";

import { useEffect, useState } from "react";
import { Download, Share } from "lucide-react";

const DISMISS_KEY = "civiccircle-install-dismissed";

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
};

type BannerMode = "android" | "ios";

function readDismissed() {
  try {
    return window.localStorage.getItem(DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

function rememberDismissed() {
  try {
    window.localStorage.setItem(DISMISS_KEY, "1");
  } catch {
    // Storage can be unavailable in private mode; the banner still closes.
  }
}

export function InstallBanner() {
  const [mode, setMode] = useState<BannerMode | null>(null);
  const [promptEvent, setPromptEvent] = useState<InstallPromptEvent | null>(null);

  useEffect(() => {
    const dismissed = readDismissed();
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true;
    if (dismissed || standalone) return;

    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      setPromptEvent(event as InstallPromptEvent);
      setMode("android");
    };

    const onInstalled = () => {
      rememberDismissed();
      setPromptEvent(null);
      setMode(null);
    };

    const displayMode = window.matchMedia("(display-mode: standalone)");
    const onDisplayModeChange = (event: MediaQueryListEvent) => {
      if (event.matches) setMode(null);
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    displayMode.addEventListener("change", onDisplayModeChange);

    let cancelled = false;
    const ua = navigator.userAgent;
    const isIos =
      /iphone|ipad|ipod/i.test(ua) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const isSafari = /safari/i.test(ua) && !/chrome|chromium|crios|fxios|edgios/i.test(ua);
    if (isIos && isSafari) {
      queueMicrotask(() => {
        if (!cancelled) setMode((current) => current ?? "ios");
      });
    }

    return () => {
      cancelled = true;
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
      displayMode.removeEventListener("change", onDisplayModeChange);
    };
  }, []);

  const dismiss = () => {
    rememberDismissed();
    setPromptEvent(null);
    setMode(null);
  };

  const install = async () => {
    if (!promptEvent) return;
    await promptEvent.prompt().catch(() => undefined);
    await promptEvent.userChoice.catch(() => null);
    dismiss();
  };

  if (!mode) return null;

  return (
    <section
      aria-label="Install CivicCircle"
      className="fixed inset-x-0 bottom-[calc(84px+env(safe-area-inset-bottom))] z-30 md:hidden"
    >
      <div className="mx-auto w-full max-w-md px-3">
        <div className="rounded-[var(--radius-xl)] border border-[var(--hairline)] bg-[var(--surface-elevated)] p-3 shadow-[0_18px_40px_rgba(0,0,0,0.45)]">
          <div className="flex items-start gap-3">
            <span
              aria-hidden="true"
              className="grid h-10 w-10 flex-none place-items-center rounded-[var(--radius-lg)] bg-[var(--accent-ember-soft)] text-[var(--primary)]"
            >
              {mode === "ios" ? (
                <Share className="h-5 w-5" strokeWidth={1.8} />
              ) : (
                <Download className="h-5 w-5" strokeWidth={1.8} />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-semibold leading-snug text-[var(--ink)]">
                CivicCircle ko home screen par add karo
              </p>
              <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--mute)]">
                {mode === "ios"
                  ? "Safari mein Share → Add to Home Screen chuno."
                  : "Ek tap mein kholo, offline bhi chalta hai."}
              </p>
            </div>
          </div>

          <div className="mt-3 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={dismiss}
              className="min-h-[40px] rounded-[var(--radius-full)] px-4 text-[13px] font-semibold text-[var(--mute)] transition-colors hover:text-[var(--ink)]"
            >
              Not now
            </button>
            {mode === "android" ? (
              <button
                type="button"
                onClick={() => void install()}
                className="min-h-[40px] rounded-[var(--radius-full)] bg-[var(--primary)] px-5 text-[13px] font-bold text-[var(--on-primary)] transition-colors hover:bg-[var(--primary-pressed)] active:scale-[0.985]"
              >
                Install
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}
