"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { Bell, BellRing, CheckCheck, MapPin, MessageSquare, ShieldCheck, X } from "lucide-react";
import type { RealtimePostgresChangesPayload } from "@supabase/supabase-js";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

type AreaIds = { locality: string; ward: string; city: string };

type NotificationItem = {
  id: string;
  kind: "reply" | "area_chat";
  createdAt: string;
  href: string;
};

type Digest = {
  authRequired: boolean;
  replies: number;
  chatNew: number;
  chatRecent: number;
  chatBusy: boolean;
  localityName: string | null;
  items: NotificationItem[];
  areaIds: AreaIds | null;
  viewerId: string | null;
  serverTime: string | null;
};

const EMPTY_DIGEST: Digest = {
  authRequired: false,
  replies: 0,
  chatNew: 0,
  chatRecent: 0,
  chatBusy: false,
  localityName: null,
  items: [],
  areaIds: null,
  viewerId: null,
  serverTime: null,
};

const ENABLED_KEY = "civiccircle-notify-enabled";
const SEEN_KEY = "civiccircle-notify-seen";
const SEEN_ITEMS_KEY = "civiccircle-notify-seen-items";
const OPEN_CHAT_EVENT = "civiccircle:open-area-chat";

function parseItems(value: unknown): NotificationItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const row = entry as Record<string, unknown>;
    const kind = row.kind === "reply" || row.kind === "area_chat" ? row.kind : null;
    if (!kind || typeof row.id !== "string" || typeof row.createdAt !== "string") return [];
    if (typeof row.href !== "string" || !row.href.startsWith("/")) return [];
    return [{ id: row.id, kind, createdAt: row.createdAt, href: row.href }];
  });
}

function formatItemTime(iso: string) {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const minutes = Math.max(0, Math.round((Date.now() - ts) / 60000));
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

export function NotificationBell({ className = "" }: { className?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [supported, setSupported] = useState(true);
  const [permission, setPermission] = useState<NotificationPermission>("default");
  const [digest, setDigest] = useState<Digest>(EMPTY_DIGEST);
  const [liveIncoming, setLiveIncoming] = useState(0);
  const [status, setStatus] = useState<string | null>(null);
  const [fetching, setFetching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [seenItemIds, setSeenItemIds] = useState<Set<string>>(() => new Set());

  const openRef = useRef(false);
  const lastSeenRef = useRef<string | null>(null);
  const serverTimeRef = useRef<string | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const itemsRef = useRef<NotificationItem[]>([]);
  const enabledRef = useRef(false);
  const [toastText, setToastText] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const activeRoomRef = useRef<string | null>(null);
  const roomMutedRef = useRef(false);
  const localeNameRef = useRef<string | null>(null);
  const badgeRef = useRef(0);
  const [tabHidden, setTabHidden] = useState(false);
  const [isDesktop, setIsDesktop] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(min-width: 640px)").matches,
  );
  const [desktopPos, setDesktopPos] = useState<{ top: number; left: number } | null>(null);

  useEffect(() => {
    const id = window.setTimeout(() => {
      setSupported(typeof window !== "undefined" && "Notification" in window);
      if (typeof window !== "undefined" && "Notification" in window) {
        setPermission(Notification.permission);
      }
      try {
        setEnabled(window.localStorage.getItem(ENABLED_KEY) === "1");
        lastSeenRef.current = window.localStorage.getItem(SEEN_KEY);
        const rawSeenItems = window.localStorage.getItem(SEEN_ITEMS_KEY);
        if (rawSeenItems) {
          const parsed = JSON.parse(rawSeenItems) as unknown;
          if (Array.isArray(parsed)) {
            setSeenItemIds(new Set(parsed.filter((id): id is string => typeof id === "string")));
          }
        }
      } catch {
        // Storage can be unavailable in private modes.
      }
      setHydrated(true);
    }, 0);
    return () => window.clearTimeout(id);
  }, []);

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  const placePanel = useCallback(() => {
    const el = buttonRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const width = Math.min(336, window.innerWidth - 24);
    // Keep the desktop dropdown inside the viewport even though the bell is
    // not the rightmost header control.
    const left = Math.min(
      Math.max(12, rect.right - width),
      Math.max(12, window.innerWidth - width - 12),
    );
    setDesktopPos({ top: rect.bottom + 8, left });
  }, []);

  useEffect(() => {
    const mq = window.matchMedia("(min-width: 640px)");
    const syncViewport = () => {
      const desktop = mq.matches;
      setIsDesktop(desktop);
      // Re-anchor when growing to desktop while the panel is open.
      if (desktop && openRef.current) placePanel();
    };
    mq.addEventListener("change", syncViewport);
    return () => mq.removeEventListener("change", syncViewport);
  }, [placePanel]);

  useEffect(() => {
    if (!open || !isDesktop) return;
    const onReflow = () => placePanel();
    window.addEventListener("resize", onReflow);
    window.addEventListener("scroll", onReflow, true);
    return () => {
      window.removeEventListener("resize", onReflow);
      window.removeEventListener("scroll", onReflow, true);
    };
  }, [open, isDesktop, placePanel]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closePanel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    enabledRef.current = enabled;
  }, [enabled]);

  useEffect(() => {
    const onRoom = (event: Event) => {
      const detail = (event as CustomEvent<{ scope: string | null }>).detail;
      activeRoomRef.current = detail?.scope ?? null;
    };
    const onMute = (event: Event) => {
      const detail = (event as CustomEvent<{ scope: string; muted: boolean }>).detail;
      if (detail?.scope === "locality") roomMutedRef.current = Boolean(detail.muted);
    };
    window.addEventListener("civiccircle:area-room", onRoom);
    window.addEventListener("civiccircle:area-mute", onMute);
    return () => {
      window.removeEventListener("civiccircle:area-room", onRoom);
      window.removeEventListener("civiccircle:area-mute", onMute);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const dismissAreaToast = useCallback(() => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = null;
    setToastText(null);
  }, []);

  const showAreaToast = useCallback((text: string) => {
    setToastText(text);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToastText(null);
    }, 4000);
  }, []);

  const fetchDigest = useCallback(async () => {
    if (!hydrated) return;
    setFetching(true);
    try {
      const since =
        lastSeenRef.current ?? new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const res = await fetch(`/api/notifications?since=${encodeURIComponent(since)}`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error("Could not check activity.");
      const json = (await res.json()) as {
        authRequired?: boolean;
        replies?: { new?: number };
        chat?: { new?: number; recent?: number; busy?: boolean; localityName?: string | null };
        items?: unknown;
        areaIds?: AreaIds | null;
        viewerId?: string | null;
        serverTime?: string;
      };

      const next: Digest = {
        authRequired: Boolean(json.authRequired),
        replies: json.replies?.new ?? 0,
        chatNew: json.chat?.new ?? 0,
        chatRecent: json.chat?.recent ?? 0,
        chatBusy: Boolean(json.chat?.busy),
        localityName: json.chat?.localityName ?? null,
        items: parseItems(json.items),
        areaIds: json.areaIds ?? null,
        viewerId: json.viewerId ?? null,
        serverTime: json.serverTime ?? null,
      };
      itemsRef.current = next.items;
      setDigest(next);
      setLiveIncoming(0);
      serverTimeRef.current = next.serverTime;
      localeNameRef.current = next.localityName;
      setStatus(next.authRequired ? "Alerts need an active session. Reload the page and try again." : null);
    } catch {
      setStatus("Could not check activity right now. We will try again shortly.");
    } finally {
      setFetching(false);
    }
  }, [hydrated]);

  // Realtime area-chat badge. This runs regardless of the notification
  // permission, so the bell still counts new messages without OS alerts.
  const localityAreaId = digest.areaIds?.locality ?? null;
  const viewerId = digest.viewerId;

  useEffect(() => {
    if (!hydrated || !localityAreaId || !viewerId) return;
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    void (async () => {
      try {
        const muteRes = await fetch("/api/area/mute", { cache: "no-store" });
        const muteJson = (await muteRes.json().catch(() => null)) as
          | { muted?: Record<string, boolean> }
          | null;
        roomMutedRef.current = Boolean(muteJson?.muted?.locality);
      } catch {
        // Alerts default to unmuted when the mute state cannot be read.
      }
    })();

    const channel = supabase
      .channel(`area-alerts-${localityAreaId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "messages",
          filter: `area_id=eq.${localityAreaId}`,
        },
        (payload: RealtimePostgresChangesPayload<Record<string, unknown>>) => {
          const row = payload.new as Record<string, unknown> | null;
          if (!row) return;
          const id = String(row.id ?? "");
          if (!id || seenIdsRef.current.has(id)) return;
          seenIdsRef.current.add(id);
          if (row.deleted_at) return;
          if (String(row.author_id ?? "") === viewerId) return;

          // In-app toast + badge: only when the user is not reading this room
          // and the room alerts are not muted. Area name + generic text only —
          // never the sender, message body, or exact coordinates.
          if (activeRoomRef.current === "locality") return;
          if (roomMutedRef.current) return;

          setLiveIncoming((count) => count + 1);
          showAreaToast(`${localeNameRef.current ?? "Your area"} mein naya message`);

          if (
            enabledRef.current &&
            document.visibilityState === "hidden" &&
            typeof Notification !== "undefined" &&
            Notification.permission === "granted"
          ) {
            try {
              new Notification("CivicCircle", {
                body: "New area chat message",
                icon: "/icons/icon-192-v2.png",
                tag: "civiccircle-area-chat",
              });
            } catch {
              // Some browsers block page-created notifications.
            }
          }
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [hydrated, localityAreaId, viewerId, showAreaToast]);

  // One fetch on load and one when the tab becomes visible again. No periodic
  // polling: area chat updates arrive through the realtime subscription above.
  useEffect(() => {
    if (!hydrated) return;
    const initial = window.setTimeout(() => void fetchDigest(), 0);
    const onVisible = () => {
      if (document.visibilityState === "visible") void fetchDigest();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(initial);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [hydrated, fetchDigest]);

  // Tab title: when the tab is hidden and there is unread activity, prefix it
  // with the unread count. Reset as soon as the tab is visible again.
  useEffect(() => {
    const onVisibility = () => setTabHidden(document.visibilityState === "hidden");
    const onFocus = () => setTabHidden(false);
    document.addEventListener("visibilitychange", onVisibility);
    document.addEventListener("focus", onFocus);
    onVisibility();
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("focus", onFocus);
    };
  }, []);

  useEffect(() => {
    const base = document.title.replace(/^\([\d+]+\)\s*/, "");
    const unread = badgeRef.current;
    if (tabHidden && unread > 0) {
      document.title = `(${unread > 9 ? "9+" : unread}) ${base}`;
      return;
    }
    document.title = base;
  }, [tabHidden]);

  const markItemsSeen = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    setSeenItemIds((current) => {
      const next = new Set(current);
      let changed = false;
      for (const id of ids) {
        if (!next.has(id)) {
          next.add(id);
          changed = true;
        }
      }
      if (!changed) return current;
      try {
        window.localStorage.setItem(SEEN_ITEMS_KEY, JSON.stringify([...next]));
      } catch {
        // Storage can be unavailable in private modes.
      }
      return next;
    });
  }, []);

  function rememberSeen() {
    const stamp = new Date().toISOString();
    lastSeenRef.current = stamp;
    try {
      window.localStorage.setItem(SEEN_KEY, stamp);
    } catch {
      // Storage can be unavailable in private modes.
    }
    if (itemsRef.current.length > 0) markItemsSeen(itemsRef.current.map((item) => item.id));
    setDigest((current) => ({ ...current, replies: 0, chatNew: 0 }));
    setLiveIncoming(0);
  }

  function openChatArea() {
    if (window.location.pathname === "/nearby") {
      const detail = { handled: false };
      window.dispatchEvent(new CustomEvent(OPEN_CHAT_EVENT, { detail }));
      if (detail.handled) return;
    }
    router.push("/nearby?chat=1");
  }

  function openItem(item: NotificationItem) {
    markItemsSeen([item.id]);
    setOpen(false);
    if (item.kind === "area_chat") {
      openChatArea();
      return;
    }
    router.push(item.href);
  }

  function openPanel() {
    if (typeof window !== "undefined" && window.matchMedia("(min-width: 640px)").matches) {
      placePanel();
    }
    setOpen(true);
    setStatus(null);
    void fetchDigest();
  }

  function closePanel() {
    setOpen(false);
    rememberSeen();
  }

  async function enableNotifications() {
    setBusy(true);
    setStatus(null);
    try {
      if (!("Notification" in window)) {
        setSupported(false);
        setStatus("This browser does not support notifications.");
        return;
      }
      const result = await Notification.requestPermission();
      setPermission(result);
      if (result !== "granted") {
        setStatus("Notifications are blocked. You can allow them in your browser settings.");
        return;
      }
      setEnabled(true);
      try {
        window.localStorage.setItem(ENABLED_KEY, "1");
        window.localStorage.setItem(SEEN_KEY, new Date().toISOString());
      } catch {
        // Storage can be unavailable in private modes.
      }
      lastSeenRef.current = new Date().toISOString();
      await fetchDigest();
    } catch {
      setStatus("Could not turn on notifications. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  function disableNotifications() {
    setEnabled(false);
    setStatus(null);
    try {
      window.localStorage.setItem(ENABLED_KEY, "0");
    } catch {
      // Storage can be unavailable in private modes.
    }
  }

  const unseenItems = digest.items.filter((item) => !seenItemIds.has(item.id));
  const hasItems = digest.items.length > 0;
  const totalNew =
    (hasItems
      ? unseenItems.filter((item) => item.kind === "reply").length +
        unseenItems.filter((item) => item.kind === "area_chat").length
      : digest.replies + digest.chatNew) + liveIncoming;
  const badge = open ? 0 : totalNew;
  badgeRef.current = badge;
  const BellIcon = enabled ? BellRing : Bell;

  return (
    <div className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-label={enabled ? `Notifications, ${badge} new` : "Notification settings"}
        aria-expanded={open}
        onClick={() => (open ? closePanel() : openPanel())}
        className={`relative btn btn-icon btn-secondary text-[var(--mute)] ${className}`}
      >
        <BellIcon className="h-[18px] w-[18px]" strokeWidth={1.7} aria-hidden="true" />
        {badge > 0 ? (
          <span className="absolute -right-1 -top-1 flex min-w-[18px] items-center justify-center rounded-[4px] bg-[var(--accent-ember)] px-1 text-[11px] font-semibold leading-[17px] text-[var(--on-primary)]">
            {badge > 9 ? "9+" : badge}
          </span>
        ) : null}
      </button>

      {toastText ? (
        <div
          role="status"
          className="pointer-events-auto fixed bottom-[calc(96px+env(safe-area-inset-bottom))] left-1/2 z-[70 w-[calc(100vw-2rem)] max-w-sm -translate-x-1/2 rounded-[var(--radius-md)] border border-[var(--hairline)] bg-[var(--surface-elevated)] px-3 py-2.5 shadow-[0_12px_32px_rgba(0,0,0,0.35)]"
        >
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                dismissAreaToast();
                openChatArea();
              }}
              className="min-w-0 flex-1 text-left"
            >
              <span className="block break-words text-[13px] leading-snug text-[var(--ink)]">
                {toastText}
              </span>
              <span className="mt-0.5 block text-[11px] text-[var(--mute)]">Tap to open chat</span>
            </button>
            <button
              type="button"
              onClick={dismissAreaToast}
              aria-label="Dismiss area chat alert"
              className="flex h-8 w-8 flex-none items-center justify-center rounded-full text-[var(--mute)] transition-colors hover:text-[var(--ink)]"
            >
              <X className="h-4 w-4" strokeWidth={1.9} aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}

      {open && typeof document !== "undefined" && (!isDesktop || desktopPos)
        ? createPortal(
            <>
              <button
                type="button"
                aria-label="Close notifications"
                className="fixed inset-0 z-[55] cursor-default bg-black/60"
                onClick={closePanel}
              />
              <div
                role="dialog"
                aria-modal="true"
                aria-label="Notifications"
                style={
                  isDesktop && desktopPos
                    ? { top: desktopPos.top, left: desktopPos.left }
                    : undefined
                }
                className="fixed inset-x-4 bottom-4 z-[60] max-h-[85dvh] overflow-y-auto overscroll-contain rounded-[var(--radius-xl)] border border-[var(--hairline)] bg-[var(--surface)] px-4 pb-[max(env(safe-area-inset-bottom),16px)] pt-3 sm:inset-x-auto sm:bottom-auto sm:max-h-[min(80dvh,calc(100dvh-96px))] sm:w-[21rem] sm:p-3.5 sm:pb-3.5"
              >
                <span
                  className="mx-auto mb-2 block h-1 w-10 rounded-full bg-[var(--hairline-strong)] sm:hidden"
                  aria-hidden="true"
                />

                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="flex h-7 w-7 flex-none items-center justify-center rounded-[var(--radius-sm)] border border-[var(--hairline)] bg-[var(--surface-card)] text-[var(--accent-ember)]">
                      <BellRing className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-[13px] font-medium text-[var(--ink)]">Notifications</p>
                      <p className="break-words text-[12px] leading-snug text-[var(--mute)]">
                        {enabled ? (fetching ? "Checking activity..." : "Lightweight activity alerts") : "Opt in any time"}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label="Close notifications"
                    className="flex h-8 w-8 flex-none items-center justify-center rounded-[var(--radius-sm)] text-[var(--mute)] transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--ink)]"
                    onClick={closePanel}
                  >
                    <X className="h-4 w-4" strokeWidth={1.9} />
                  </button>
                </div>

                <div className="mt-3 flex items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--hairline)] bg-[var(--surface-elevated)] p-3">
                  <div className="min-w-0">
                    <p className="break-words text-[13px] font-medium text-[var(--ink)]">Alerts on this device</p>
                    <p className="mt-0.5 break-words text-[12px] leading-relaxed text-[var(--mute)]">
                      Replies and area chat spikes. No message contents.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={enabled}
                    aria-label={enabled ? "Turn off notifications" : "Turn on notifications"}
                    disabled={!hydrated || busy}
                    onClick={() => (enabled ? disableNotifications() : void enableNotifications())}
                    className={`relative h-6 w-11 flex-none rounded-full border transition-colors ${
                      enabled
                        ? "border-[var(--accent-ember)] bg-[var(--accent-ember-soft)]"
                        : "border-[var(--hairline-strong)] bg-[var(--surface-card)]"
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 h-5 w-5 rounded-full transition-transform ${
                        enabled
                          ? "translate-x-5 bg-[var(--accent-ember)]"
                          : "translate-x-0.5 bg-[var(--mute)]"
                      }`}
                    />
                  </button>
                </div>

                {!hydrated ? (
                  <p className="mt-3 break-words text-[12px] text-[var(--mute)]">Loading preferences...</p>
                ) : !supported ? (
                  <p className="mt-3 break-words text-[12px] leading-relaxed text-[var(--mute)]">
                    This browser does not support notifications. You can still check activity on Home and Nearby.
                  </p>
                ) : !enabled ? (
                  <div className="mt-3 space-y-2">
                    <button
                      type="button"
                      className="btn btn-primary min-h-[42px] w-full justify-center"
                      disabled={busy}
                      onClick={() => void enableNotifications()}
                    >
                      {busy ? "Turning on..." : "Turn on alerts"}
                    </button>
                    {permission === "denied" ? (
                      <p className="break-words text-[12px] leading-relaxed text-[var(--accent-yellow)]">
                        Notifications are blocked. Allow them in your browser settings, then try again.
                      </p>
                    ) : null}
                  </div>
                ) : (
                  <div className="mt-3 space-y-1.5">
                    {hasItems ? (
                      <ul className="space-y-1">
                        {digest.items.map((item) => {
                          const seen = seenItemIds.has(item.id);
                          const isReply = item.kind === "reply";
                          return (
                            <li key={item.id}>
                              <button
                                type="button"
                                onClick={() => openItem(item)}
                                className="flex w-full items-start gap-2.5 rounded-[var(--radius-sm)] px-1.5 py-2 text-left transition-colors hover:bg-[var(--surface-elevated)]"
                              >
                                <span className="mt-0.5 flex h-7 w-7 flex-none items-center justify-center rounded-[var(--radius-sm)] border border-[var(--hairline)] bg-[var(--surface-elevated)] text-[var(--mute)]">
                                  {isReply ? (
                                    <MessageSquare className="h-3.5 w-3.5" strokeWidth={1.8} />
                                  ) : (
                                    <MapPin className="h-3.5 w-3.5" strokeWidth={1.8} />
                                  )}
                                </span>
                                <span className="min-w-0 flex-1">
                                  <span className="block text-[12px] font-medium text-[var(--body-text)]">
                                    {isReply ? "New reply to your post" : "New message in area chat"}
                                  </span>
                                  <span className="mt-0.5 block text-[11px] text-[var(--ash)]">
                                    {formatItemTime(item.createdAt)}
                                    {seen ? " · Seen" : ""}
                                  </span>
                                </span>
                                {!seen ? (
                                  <span
                                    className="mt-1.5 h-2 w-2 flex-none rounded-full bg-[var(--accent-ember)]"
                                    aria-label="Unread"
                                  />
                                ) : null}
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    ) : (
                      <>
                        <ActivityRow
                          icon={<MessageSquare className="h-3.5 w-3.5" strokeWidth={1.8} />}
                          label="Replies to your posts"
                          count={digest.replies}
                        />
                        <ActivityRow
                          icon={<MapPin className="h-3.5 w-3.5" strokeWidth={1.8} />}
                          label={
                            digest.chatBusy
                              ? `Area chat is busy${digest.localityName ? ` in ${digest.localityName}` : ""}`
                              : "Area chat"
                          }
                          count={digest.chatNew}
                          detail={digest.chatRecent > 0 ? `${digest.chatRecent} messages in the last 30 minutes` : undefined}
                        />
                      </>
                    )}

                    {totalNew > 0 ? (
                      <button
                        type="button"
                        className="btn btn-sm btn-tertiary mt-2 w-full justify-center"
                        onClick={() => {
                          rememberSeen();
                          setStatus("Marked as seen.");
                        }}
                      >
                        <CheckCheck className="h-3.5 w-3.5" strokeWidth={1.8} />
                        Mark all seen
                      </button>
                    ) : (
                      <p className="break-words pt-1 text-center text-[12px] text-[var(--mute)]">You are all caught up.</p>
                    )}
                  </div>
                )}

                {status ? (
                  <p className="mt-2 break-words text-[11px] leading-relaxed text-[var(--accent-yellow)]" role="status">
                    {status}
                  </p>
                ) : null}

                <p className="mt-3 flex items-start gap-1.5 break-words border-t border-[var(--hairline)] pt-2.5 text-[12px] leading-relaxed text-[var(--ash)]">
                  <ShieldCheck className="mt-0.5 h-3 w-3 flex-none" strokeWidth={1.8} aria-hidden="true" />
                  Alerts stay on this device and only work while CivicCircle is open. No accounts, no exact location, no message contents.
                </p>
              </div>
            </>,
            document.body,
          )
        : null}
    </div>
  );
}

function ActivityRow({
  icon,
  label,
  count,
  detail,
}: {
  icon: ReactNode;
  label: string;
  count: number;
  detail?: string;
}) {
  return (
    <div className="flex items-start gap-2.5 rounded-[var(--radius-sm)] px-1.5 py-2">
      <span className="mt-0.5 flex h-7 w-7 flex-none items-center justify-center rounded-[var(--radius-sm)] border border-[var(--hairline)] bg-[var(--surface-elevated)] text-[var(--mute)]">
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[12px] font-medium text-[var(--body-text)]">{label}</p>
        {detail ? <p className="mt-0.5 text-[12px] text-[var(--ash)]">{detail}</p> : null}
      </div>
      <span
        className={`rounded-[4px] px-2 py-0.5 text-[11px] font-medium tabular-nums ${
          count > 0
            ? "bg-[var(--accent-ember-soft)] text-[var(--accent-ember-ink)]"
            : "bg-[var(--surface-card)] text-[var(--ash)]"
        }`}
      >
        {count}
      </span>
    </div>
  );
}
