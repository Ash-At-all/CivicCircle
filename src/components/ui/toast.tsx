"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";

export type ToastOptions = {
  tone?: "default" | "error";
  actionLabel?: string;
  onAction?: () => void;
  durationMs?: number;
};

export type ToastState = {
  id: number;
  message: string;
  tone: "default" | "error";
  actionLabel?: string;
  onAction?: () => void;
};

export function useToast() {
  const [toast, setToast] = useState<ToastState | null>(null);
  const timer = useRef<number | null>(null);

  const dismiss = useCallback(() => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    setToast(null);
  }, []);

  const showToast = useCallback((message: string, options: ToastOptions = {}) => {
    if (timer.current) window.clearTimeout(timer.current);
    const next: ToastState = {
      id: Date.now(),
      message,
      tone: options.tone ?? "default",
      actionLabel: options.actionLabel,
      onAction: options.onAction,
    };
    setToast(next);
    const duration = options.durationMs ?? (options.actionLabel ? 6000 : 3500);
    timer.current = window.setTimeout(() => {
      setToast((current) => (current?.id === next.id ? null : current));
    }, duration);
  }, []);

  useEffect(() => {
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, []);

  return { toast, showToast, dismiss };
}

export function ToastViewport({
  toast,
  onDismiss,
}: {
  toast: ToastState | null;
  onDismiss: () => void;
}) {
  if (!toast) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-[calc(96px+env(safe-area-inset-bottom))] z-50 flex justify-center px-4 md:bottom-6"
    >
      <div
        className={`pointer-events-auto flex w-full max-w-sm items-center gap-3 rounded-[var(--radius-md)] border px-3 py-2.5 shadow-[0_12px_32px_rgba(0,0,0,0.35)] ${
          toast.tone === "error"
            ? "border-[rgba(217,106,96,0.4)] bg-[var(--surface-elevated)]"
            : "border-[var(--hairline)] bg-[var(--surface-elevated)]"
        }`}
      >
        <p
          className={`min-w-0 flex-1 text-[13px] leading-snug ${
            toast.tone === "error" ? "text-[var(--accent-red)]" : "text-[var(--ink)]"
          }`}
        >
          {toast.message}
        </p>
        {toast.actionLabel && toast.onAction ? (
          <button
            type="button"
            onClick={() => {
              toast.onAction?.();
              onDismiss();
            }}
            className="flex-none text-[13px] font-semibold text-[var(--accent)]"
          >
            {toast.actionLabel}
          </button>
        ) : null}
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss notification"
          className="flex h-8 w-8 flex-none items-center justify-center rounded-full text-[var(--mute)] transition-colors hover:text-[var(--ink)]"
        >
          <X className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
