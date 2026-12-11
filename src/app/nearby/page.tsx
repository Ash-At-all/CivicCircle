"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MapPin, RotateCcw, SlidersHorizontal, Store, MessageCircle, X, ChevronDown } from "lucide-react";
import { AreaConsent, PresenceOptIn } from "@/components/area/area-consent";
import { AreaPicker } from "@/components/area/area-picker";
import { AreaChat } from "@/components/area/area-chat";
import { DefaultLocationBanner } from "@/components/area/default-location-banner";
import { ShopsList } from "@/components/shops/ShopsList";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { HighlightsStrip, type HighlightItem } from "@/components/highlights/highlights-strip";
import { NearbySidebar } from "@/components/nearby/nearby-sidebar";
import { RadiusChips } from "@/components/nearby/radius-chips";
import { useMediaQuery } from "@/lib/use-media-query";
import type { MapLanguage } from "@/components/map/NearbyMap";
import {
  DEFAULT_RADIUS_M,
  RADIUS_STEPS_M,
  choosePeopleRadius,
  clampRadiusM,
  formatRadiusLabel,
  peopleMessage,
} from "@/features/area/radius";
import type { HighlightsResponse } from "@/features/highlights/types";
import type { NearbyResponse } from "@/features/shops/types";
import type { ShopCategory } from "@/features/shops/categories";
import { filterNearbyShops } from "@/features/shops/filter";
import {
  activeArea,
  applyManualPick,
  clearSession,
  commitPendingDefault,
  createAreaSessionState,
  dismissPendingDefault,
  hasPendingDefault,
  isPreviewArea,
  sameAreaIds,
  withSavedArea,
  type AreaSessionState,
} from "@/features/area/active-area";
import { findCityForCoords } from "@/features/area/cities";

const NearbyMap = dynamic(() => import("@/components/map/NearbyMap").then((m) => m.NearbyMap), {
  ssr: false,
  loading: () => (
    <div
      className="h-full w-full animate-pulse bg-[var(--surface)]"
      aria-label="Loading map"
      role="status"
    />
  ),
});

type Mode = "consent" | "pick";
type SheetSnap = "peek" | "mid" | "full";
type AreaIds = { locality: string; ward: string; city: string; h3r10?: string | null };
type SavedArea = { areaIds: AreaIds; localityName: string };
type PreviewArea = SavedArea & {
  displayName: string;
  citySlug: string;
  h3r8: string;
  h3r7: string;
  h3r10: string;
  centroid: { lat: number; lng: number };
};
type PickedArea = {
  name: string;
  label: string;
  lat: number;
  lng: number;
  city: string;
  cityName?: string;
};
type ResolveAreaResponse = {
  saved?: boolean;
  displayName?: string;
  area?: {
    locality: { id: string; name: string; h3: string };
    ward: { id: string; name: string; h3: string };
    city: { id: string; name: string; h3: string; slug: string };
    centroid: { lat: number; lng: number };
  };
  error?: string;
};

const SNAP_HEIGHTS: Record<SheetSnap, number> = {
  peek: 22,
  mid: 52,
  full: 90,
};

const NEARBY_PREF_KEYS = {
  radius: "civiccircle-nearby-radius",
  language: "civiccircle-nearby-lang",
  tab: "civiccircle-nearby-tab",
  snap: "civiccircle-nearby-snap",
} as const;

// The picked search label is not stored in `areas` (that table keeps the
// canonical DB name). Keep the label per locality in localStorage so a reload
// still shows the name the user chose.
const AREA_LABEL_KEY = "civiccircle-area-labels";

function readAreaLabels(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(AREA_LABEL_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).filter(
        ([key, value]) => typeof key === "string" && typeof value === "string",
      ),
    ) as Record<string, string>;
  } catch {
    return {};
  }
}

function readAreaLabel(localityId: string | null | undefined): string | null {
  if (!localityId) return null;
  const label = readAreaLabels()[localityId];
  return typeof label === "string" && label.trim() ? label.trim() : null;
}

function writeAreaLabel(localityId: string, name: string) {
  if (typeof window === "undefined") return;
  const trimmed = name.trim();
  if (!trimmed) return;
  try {
    const labels = readAreaLabels();
    labels[localityId] = trimmed.slice(0, 80);
    window.localStorage.setItem(AREA_LABEL_KEY, JSON.stringify(labels));
  } catch {
    // Storage can be unavailable in private modes.
  }
}

function readStoredRadius(): number | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(NEARBY_PREF_KEYS.radius);
    if (raw == null) return null;
    const value = clampRadiusM(raw);
    return RADIUS_STEPS_M.includes(value as (typeof RADIUS_STEPS_M)[number])
      ? value
      : DEFAULT_RADIUS_M;
  } catch {
    return null;
  }
}

function nearestSnap(height: number): SheetSnap {
  const entries = (Object.entries(SNAP_HEIGHTS) as [SheetSnap, number][]).sort(
    (a, b) => Math.abs(a[1] - height) - Math.abs(b[1] - height),
  );
  return entries[0][0];
}

const SNAP_ORDER: readonly SheetSnap[] = ["peek", "mid", "full"];
const FAST_SWIPE_VELOCITY_PX_PER_MS = 0.08;
const AREA_RESOLVE_STEPS = [
  "Setting up your area...",
  "Finding your locality...",
  "Loading nearby places...",
  "Almost there...",
] as const;

function resolveSheetSnap(finalHeight: number, velocityPxPerMs: number, currentSnap: SheetSnap): SheetSnap {
  const fast = Math.abs(velocityPxPerMs) >= FAST_SWIPE_VELOCITY_PX_PER_MS;
  const snapped = nearestSnap(finalHeight);
  if (!fast) return snapped;
  const currentIndex = SNAP_ORDER.indexOf(currentSnap);
  const nextIndex =
    velocityPxPerMs > 0 ? Math.min(currentIndex + 1, SNAP_ORDER.length - 1) : Math.max(currentIndex - 1, 0);
  return SNAP_ORDER[nextIndex];
}

export default function NearbyPage() {
  const [data, setData] = useState<NearbyResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [isMapLoading, setIsMapLoading] = useState(true);
  const [isResolvingArea, setIsResolvingArea] = useState(false);
  const [areaProgressStep, setAreaProgressStep] = useState(-1);
  const areaProgressTimers = useRef<number[]>([]);
  const [mode, setMode] = useState<Mode>("consent");
  const [selectedRadius, setSelectedRadius] = useState<number | null>(DEFAULT_RADIUS_M);
  const [language, setLanguage] = useState<MapLanguage>("en");
  const [snap, setSnap] = useState<SheetSnap>("peek");
  const [selectedShopId, setSelectedShopId] = useState<string | null>(null);
  const [shopReviewSignal, setShopReviewSignal] = useState(0);
  const [tab, setTab] = useState<"shops" | "chat">("shops");
  const [chatOpen, setChatOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showRadiusPrompt, setShowRadiusPrompt] = useState(false);
  const [dragHeight, setDragHeight] = useState<number | null>(null);
  const [prefsHydrated, setPrefsHydrated] = useState(false);
  const [activity, setActivity] = useState<HighlightsResponse | null>(null);
  const [category, setCategory] = useState<ShopCategory | "all">("all");
  const [query, setQuery] = useState("");
  const [areaState, setAreaState] = useState<AreaSessionState<SavedArea, PreviewArea>>(
    createAreaSessionState,
  );
  const [bannerNonce, setBannerNonce] = useState(0);
  const [bannerBusy, setBannerBusy] = useState(false);
  const [saveToast, setSaveToast] = useState<{ kind: "ok" | "error"; text: string; nonce: number } | null>(null);
  const dragRef = useRef<{
    startY: number;
    startHeight: number;
    pointerId: number;
    moved: boolean;
    velocityPxPerMs: number;
    lastMoveTs: number;
  } | null>(null);
  const suppressClickRef = useRef(false);
  const openChatOnLoadRef = useRef(false);
  const effectiveSnap: SheetSnap = tab === "chat" && snap === "peek" ? "mid" : snap;
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const handleSheetActive = useCallback(() => {
    setSnap("full");
  }, []);

  const effectiveRadius = selectedRadius ?? DEFAULT_RADIUS_M;

  const activeSelection = activeArea(areaState);
  const activeAreaIds = activeSelection?.areaIds ?? null;
  const activeLocalityName = activeSelection?.localityName ?? "Your area";
  // `previewMode` is true only while the session pick is not the saved default.
  // It drives the read-only chat and the "not your default" post guard.
  const previewMode = isPreviewArea(areaState);
  const bannerOpen = hasPendingDefault(areaState);

  // The preview effect reads map/shop data for the picked area, so the whole
  // active view follows the pick. `saved` stays untouched until "Yes".
  const previewSelection =
    previewMode && activeSelection && "h3r8" in activeSelection
      ? (activeSelection as PreviewArea)
      : null;
  const previewH3r8 = previewSelection?.h3r8 ?? null;
  const previewH3r7 = previewSelection?.h3r7 ?? null;
  const previewH3r10 = previewSelection?.h3r10 ?? null;
  const previewCitySlug = previewSelection?.citySlug ?? null;
  const previewLabel = previewSelection?.localityName ?? null;
  const previewKey =
    previewH3r8 && previewH3r7 && previewH3r10 && previewCitySlug
      ? `${previewH3r8}:${previewH3r10}:${previewCitySlug}`
      : "";

  // The notification bell sends users here with `?chat=1` (or a custom event
  // when already on this page) to open the chat area without a message deep
  // link. Read the flag once and strip it from the URL.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("chat") !== "1") return;
    openChatOnLoadRef.current = true;
    params.delete("chat");
    const query = params.toString();
    window.history.replaceState(
      {},
      "",
      `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`,
    );
  }, []);

  useEffect(() => {
    const onOpenChat = (event: Event) => {
      const detail = (event as CustomEvent<{ handled?: boolean }>).detail;
      if (detail) detail.handled = true;
      setTab("chat");
      setSnap("full");
      // Desktop uses the side overlay; mobile keeps chat inside the sheet.
      setChatOpen(window.matchMedia("(min-width: 1024px)").matches);
    };
    window.addEventListener("civiccircle:open-area-chat", onOpenChat);
    return () => window.removeEventListener("civiccircle:open-area-chat", onOpenChat);
  }, []);

  useEffect(() => {
    const id = window.setTimeout(() => {
      try {
        const storedRadius = readStoredRadius();
        if (storedRadius != null) setSelectedRadius(storedRadius);

        const storedLang = window.localStorage.getItem(NEARBY_PREF_KEYS.language);
        if (storedLang === "en" || storedLang === "hi") setLanguage(storedLang);

        if (openChatOnLoadRef.current) {
          setTab("chat");
          setSnap("full");
          setChatOpen(window.matchMedia("(min-width: 1024px)").matches);
        } else {
          const storedTab = window.localStorage.getItem(NEARBY_PREF_KEYS.tab);
          if (storedTab === "shops" || storedTab === "chat") setTab(storedTab);

          const storedSnap = window.localStorage.getItem(NEARBY_PREF_KEYS.snap);
          if (storedSnap === "peek" || storedSnap === "mid" || storedSnap === "full") setSnap(storedSnap);
        }
      } catch {
        // ignore storage errors
      }
      setPrefsHydrated(true);
    }, 0);
    return () => window.clearTimeout(id);
  }, []);

  useEffect(() => {
    if (!prefsHydrated) return;
    try {
      window.localStorage.setItem(NEARBY_PREF_KEYS.radius, String(selectedRadius ?? DEFAULT_RADIUS_M));
    } catch {}
  }, [selectedRadius, prefsHydrated]);

  useEffect(() => {
    if (!prefsHydrated) return;
    try {
      window.localStorage.setItem(NEARBY_PREF_KEYS.language, language);
    } catch {}
  }, [language, prefsHydrated]);

  useEffect(() => {
    if (!prefsHydrated) return;
    try {
      window.localStorage.setItem(NEARBY_PREF_KEYS.tab, tab);
    } catch {}
  }, [tab, prefsHydrated]);

  useEffect(() => {
    if (!prefsHydrated) return;
    try {
      window.localStorage.setItem(NEARBY_PREF_KEYS.snap, snap);
    } catch {}
  }, [snap, prefsHydrated]);

  const loadNearby = useCallback(async (radiusM: number) => {
    const res = await fetch(`/api/area/nearby?radius=${radiusM}`);
    if (!res.ok) {
      setData(null);
      return null;
    }
    const json = (await res.json()) as NearbyResponse;
    const label = readAreaLabel(json.areaIds?.locality);
    setData(label ? { ...json, localityName: label } : json);
    if (json.areaIds) {
      const areaIds: AreaIds = json.areaIds;
      setAreaState((state) =>
        withSavedArea(state, {
          areaIds,
          localityName: label || json.localityName || "Your area",
        }),
      );
    }
    return json;
  }, []);

  // Saved default: read map/shop data for the saved area. While a session pick
  // is open the preview effect below owns the data instead.
  useEffect(() => {
    if (!prefsHydrated) return;
    if (previewKey) return;
    const controller = new AbortController();
    (async () => {
      try {
        const radiusM = selectedRadius ?? DEFAULT_RADIUS_M;
        const res = await fetch(`/api/area/nearby?radius=${radiusM}`, {
          signal: controller.signal,
        });
        if (!res.ok) {
          setData(null);
          return;
        }
        const json = (await res.json()) as NearbyResponse;
        const label = readAreaLabel(json.areaIds?.locality);
        setData(label ? { ...json, localityName: label } : json);
        if (json.areaIds) {
          const areaIds: AreaIds = json.areaIds;
          setAreaState((state) =>
            withSavedArea(state, {
              areaIds,
              localityName: label || json.localityName || "Your area",
            }),
          );
        }
      } catch {
        if (!controller.signal.aborted) setData(null);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => {
      controller.abort();
    };
  }, [prefsHydrated, selectedRadius, previewKey]);

  // Manual pick preview: read the picked area without saving it as the default.
  // The picked area becomes the active area immediately; the banner later
  // decides whether this state should be promoted to the saved default.
  useEffect(() => {
    if (!prefsHydrated || !previewKey) return;
    if (!previewH3r8 || !previewH3r7 || !previewH3r10 || !previewCitySlug) return;
    const controller = new AbortController();
    const radiusM = selectedRadius ?? DEFAULT_RADIUS_M;
    (async () => {
      try {
        const params = new URLSearchParams({
          radius: String(radiusM),
          h3r8: previewH3r8,
          h3r7: previewH3r7,
          origin: previewH3r10,
          city: previewCitySlug,
        });
        const res = await fetch(`/api/area/nearby?${params.toString()}`, {
          signal: controller.signal,
        });
        if (!res.ok) {
          if (!controller.signal.aborted) {
            setPreviewError("Could not load this area. Try again.");
          }
          return;
        }
        const json = (await res.json()) as NearbyResponse;
        if (controller.signal.aborted) return;
        setPreviewError(null);
        setData({
          ...json,
          localityName: previewLabel || json.localityName || "Your area",
          showPresence: false,
        });
      } catch {
        if (!controller.signal.aborted) {
          setPreviewError("Could not load this area. Try again.");
        }
      }
    })();
    return () => {
      controller.abort();
    };
  }, [prefsHydrated, selectedRadius, previewKey, previewH3r8, previewH3r7, previewH3r10, previewCitySlug, previewLabel]);

  useEffect(() => {
    let active = true;
    fetch("/api/highlights")
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (active && json) setActivity(json as HighlightsResponse);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!saveToast) return;
    const id = window.setTimeout(() => setSaveToast(null), 4500);
    return () => window.clearTimeout(id);
  }, [saveToast]);

  const shopsInRadius = useMemo(() => {
    if (!data) return [];
    return [...data.shops]
      .filter((s) => s.distance_m <= effectiveRadius)
      .sort((a, b) => a.distance_m - b.distance_m);
  }, [data, effectiveRadius]);

  const displayedShops = useMemo(
    () => filterNearbyShops(shopsInRadius, category, query),
    [shopsInRadius, category, query],
  );

  const peopleChoice = useMemo(() => {
    if (!data) return null;
    return choosePeopleRadius(data.people || []);
  }, [data]);

  const onlineNearby = useMemo(() => {
    if (!data) return 0;
    return data.people.find((bucket) => bucket.radius_m === effectiveRadius)?.active_people ?? 0;
  }, [data, effectiveRadius]);

  const nearbyHighlights = useMemo<HighlightItem[]>(() => {
    const items: HighlightItem[] = [];

    if (shopsInRadius.length > 0) {
      items.push({
        id: "places",
        title: `${shopsInRadius.length} ${shopsInRadius.length === 1 ? "place" : "places"} nearby`,
        detail: `Within ${formatRadiusLabel(effectiveRadius)} of your area centre`,
        icon: "store",
        accent: "blue",
        href: undefined,
      });
    }

    if (activity?.chat.busy) {
      items.push({
        id: "chat",
        title: `Chat is live${data?.localityName ? ` in ${data.localityName}` : " nearby"}`,
        detail: `${activity.chat.recent} messages in the last 30 minutes`,
        icon: "chat",
        accent: "green",
      });
    }

    if (activity?.posts.topTag) {
      items.push({
        id: "tag",
        title: `#${activity.posts.topTag.tag} is trending`,
        detail: `${activity.posts.topTag.count} recent ${activity.posts.topTag.count === 1 ? "post" : "posts"} citywide`,
        icon: "trend",
        accent: "yellow",
      });
    }

    return items;
  }, [shopsInRadius, effectiveRadius, activity, data]);

  function clearAreaProgress() {
    for (const t of areaProgressTimers.current) window.clearTimeout(t);
    areaProgressTimers.current = [];
  }

  function runAreaProgress() {
    clearAreaProgress();
    AREA_RESOLVE_STEPS.forEach((_, i) => {
      areaProgressTimers.current.push(window.setTimeout(() => setAreaProgressStep(i), 900 * i));
    });
  }

  function finishAreaProgress() {
    clearAreaProgress();
    setAreaProgressStep(-1);
    setIsResolvingArea(false);
  }

  async function resolveFromCoords(
    lat: number,
    lng: number,
    citySlug: string,
    options: { save: boolean },
    displayName?: string,
  ) {
    const h3 = await import("h3-js");
    const h3r8 = h3.latLngToCell(lat, lng, 8);
    const h3r7 = h3.cellToParent(h3r8, 7);
    // Res 10 keeps the picked point (~35-70 m) without storing raw lat/lng.
    const h3r10 = h3.latLngToCell(lat, lng, 10);
    const res = await fetch("/api/area/resolve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        h3r8,
        h3r7,
        originH3R10: h3r10,
        city: citySlug,
        save: options.save,
        ...(displayName ? { name: displayName } : {}),
      }),
    });
    const json = (await res.json().catch(() => ({}))) as ResolveAreaResponse;
    if (!res.ok) throw new Error(json.error || "Could not set your area.");
    if (options.save) {
      // Remember the picked label for this locality so reloads keep it.
      if (displayName && json.area?.locality?.id) {
        writeAreaLabel(json.area.locality.id, displayName);
      }
      await loadNearby(selectedRadius ?? DEFAULT_RADIUS_M);
    }
    return { json, h3r8, h3r7, h3r10, citySlug };
  }

  function previewFromResult(
    result: Awaited<ReturnType<typeof resolveFromCoords>>,
    localityName: string,
  ): PreviewArea | null {
    const area = result.json.area;
    if (!area) return null;
    const centroid = area.centroid;
    if (!area.locality?.id || !area.ward?.id || !area.city?.id) return null;
    const displayName =
      result.json.displayName || localityName || area.locality.name || "Your area";
    return {
      areaIds: {
        locality: area.locality.id,
        ward: area.ward.id,
        city: area.city.id,
        h3r10: result.h3r10,
      },
      displayName,
      localityName: displayName,
      citySlug: result.citySlug,
      h3r8: result.h3r8,
      h3r7: result.h3r7,
      h3r10: result.h3r10,
      centroid: { lat: centroid.lat, lng: centroid.lng },
    };
  }

  async function locateFromGeolocation() {
    setBusy(true);
    setIsResolvingArea(true);
    setError(null);
    setPreviewError(null);
    try {
      if (!("geolocation" in navigator)) throw new Error("Location is not available in this browser.");
      const position = await new Promise<GeolocationPosition>((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: false,
          timeout: 10000,
          maximumAge: 60000,
        }),
      );
      const city = findCityForCoords(position.coords.latitude, position.coords.longitude);
      if (!city) {
        throw new Error("CivicCircle is not available in this city yet.");
      }
      await resolveFromCoords(position.coords.latitude, position.coords.longitude, city.slug, {
        save: true,
      });
      // GPS/automatic saves become the saved default immediately; there is no
      // pending default question for this path.
      setAreaState((state) => clearSession(state));
      setShowRadiusPrompt(true);
    } catch (e) {
      const message =
        e instanceof GeolocationPositionError
          ? "Could not access your location. You can choose an area manually."
          : e instanceof Error
            ? e.message
            : "Could not set your area.";
      setError(message);
    } finally {
      setBusy(false);
      finishAreaProgress();
    }
  }

  function handleNearbyLocate() {
    void locateFromGeolocation();
  }

  async function clearArea() {
    setBusy(true);
    setError(null);
    try {
      await fetch("/api/area/location", { method: "DELETE" });
      setData(null);
      setAreaState(createAreaSessionState());
      setSelectedRadius(DEFAULT_RADIUS_M);
      setSelectedShopId(null);
      setShowRadiusPrompt(false);
      setSettingsOpen(false);
      setMode("consent");
    } catch {
      setError("Could not clear your area.");
    } finally {
      setBusy(false);
    }
  }

  async function togglePresence(next: boolean) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/area/location", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ showPresence: next }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Could not update presence preference.");
      setData((prev) => (prev ? { ...prev, showPresence: next } : prev));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update presence preference.");
    } finally {
      setBusy(false);
    }
  }

  async function handleManualPick(result: PickedArea) {
    setBusy(true);
    setIsResolvingArea(true);
    setError(null);
    setPreviewError(null);
    runAreaProgress();
    const isFirstPick = !areaState.saved;
    try {
      // Every manual pick is a preview first. The first-time user has no saved
      // default to preserve, but still gets the same question: "Yes" is the
      // only place a default is written.
      const resolved = await resolveFromCoords(
        result.lat,
        result.lng,
        result.city,
        { save: false },
        result.name,
      );
      const next = previewFromResult(resolved, result.name);
      if (!next) throw new Error("Could not set your area.");

      // The pick becomes the active area immediately; the banner later decides
      // whether it becomes the saved default. The chat (and, once its preview
      // read lands, the map/shops) follow the session area right away.
      setMode("consent");
      setAreaState((state) => applyManualPick(state, next));
      if (isFirstPick) setShowRadiusPrompt(true);

      if (areaState.saved && sameAreaIds(next.areaIds, areaState.saved.areaIds)) {
        // Re-picking the saved default returns the view to saved data.
        await loadNearby(selectedRadius ?? DEFAULT_RADIUS_M);
      } else {
        // The picked area differs from the saved default: the banner question
        // stays pending and never blocks the switch.
        setBannerNonce((nonce) => nonce + 1);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not set your area.");
    } finally {
      setBusy(false);
      finishAreaProgress();
    }
  }

  async function confirmDefaultLocation() {
    const pending = areaState.pendingDefault;
    if (!pending || bannerBusy) return;
    // Any button press dismisses the banner immediately; saving continues in
    // the background and reports through the toast on failure.
    setBannerBusy(true);
    try {
      const res = await fetch("/api/area/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          h3r8: pending.h3r8,
          h3r7: pending.h3r7,
          originH3R10: pending.h3r10,
          city: pending.citySlug,
          save: true,
          name: pending.displayName,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Could not save default location.");

      // Promote the picked area to the saved default; the session is cleared so
      // the active area becomes the saved one (presence, post guard, chat).
      setAreaState((state) => commitPendingDefault(state, {
        areaIds: pending.areaIds,
        localityName: pending.localityName,
      }));
      // Keep the picked label (e.g. "Baner") instead of the raw DB name.
      writeAreaLabel(pending.areaIds.locality, pending.displayName);
      await loadNearby(selectedRadius ?? DEFAULT_RADIUS_M);
      setSaveToast({
        kind: "ok",
        text: "Default location saved.",
        nonce: Date.now(),
      });
    } catch {
      // Roll back to the last saved default and tell the user.
      setAreaState((state) => clearSession(state));
      await loadNearby(selectedRadius ?? DEFAULT_RADIUS_M).catch(() => null);
      setSaveToast({
        kind: "error",
        text: "Could not save default location. Please try again.",
        nonce: Date.now(),
      });
    } finally {
      setBannerBusy(false);
    }
  }

  function dismissDefaultBanner() {
    setAreaState((state) => dismissPendingDefault(state));
  }

  function selectShopFromMap(id: string) {
    setSelectedShopId(id);
    setShopReviewSignal((n) => n + 1);
    setTab("shops");
    setSnap("mid");
    // The desktop sidebar and the mobile sheet both render every shop, so the
    // card id must be scoped to the copy that is actually visible (lg = 1024px).
    const idPrefix = window.matchMedia("(min-width: 1024px)").matches
      ? "shop"
      : "shop-mobile";
    window.setTimeout(() => {
      const card = document.getElementById(`${idPrefix}-${id}`);
      card?.scrollIntoView({ behavior: "smooth", block: "center" });
      card?.focus({ preventScroll: true });
    }, 120);
  }

  function onTabChange(next: "shops" | "chat") {
    setTab(next);
    if (next === "chat") setSnap("full");
    else if (snap === "peek") setSnap("mid");
  }

  function openChat() {
    setTab("chat");
    setSnap("full");
    setChatOpen(true);
  }

  function beginSheetDrag(e: React.PointerEvent) {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('[role="tablist"]')) return;
    const currentHeight = dragHeight ?? SNAP_HEIGHTS[effectiveSnap];
    dragRef.current = {
      startY: e.clientY,
      startHeight: currentHeight,
      pointerId: e.pointerId,
      moved: false,
      velocityPxPerMs: 0,
      lastMoveTs: 0,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    suppressClickRef.current = false;
  }

  function moveSheetDrag(e: React.PointerEvent) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const deltaPx = drag.startY - e.clientY;
    if (!drag.moved && Math.abs(deltaPx) < 6) return;
    drag.moved = true;
    const now = e.timeStamp;
    const deltaMs = now - drag.lastMoveTs;
    if (deltaMs > 0) drag.velocityPxPerMs = deltaPx / deltaMs;
    drag.lastMoveTs = now;
    const deltaVh = (deltaPx / window.innerHeight) * 100;
    const next = Math.max(16, Math.min(94, drag.startHeight + deltaVh));
    setDragHeight(next);
  }

  function endSheetDrag(e: React.PointerEvent) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    if (!drag.moved) {
      setDragHeight(null);
      return;
    }
    // Compute from the drag ref, not from render-scoped state, so a stale
    // render cannot resolve the snap from an old height.
    const finalHeight = Math.max(16, Math.min(94, drag.startHeight + ((drag.startY - e.clientY) / window.innerHeight) * 100));
    setDragHeight(null);
    const nextSnap = resolveSheetSnap(finalHeight, drag.velocityPxPerMs, effectiveSnap);
    setSnap(tab === "chat" && nextSnap === "peek" ? "mid" : nextSnap);
    // A swipe that moved should not also fire a click on the grabber toggle.
    suppressClickRef.current = true;
  }

  if (loading) {
    return (
      <main className="grid min-h-[100dvh] place-items-center bg-[var(--canvas)] p-4">
        <div className="flex flex-col items-center gap-3 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-[var(--radius-md)] border border-[var(--hairline)] bg-[var(--surface)]">
            <MapPin className="h-6 w-6 text-[var(--mute)]" strokeWidth={1.7} aria-hidden="true" />
          </span>
          <p className="text-sm font-medium text-[var(--ink)]">Loading area…</p>
        </div>
      </main>
    );
  }

  if (!data) {
    return (
      <main className="relative min-h-[100dvh] overflow-hidden bg-[var(--canvas)]">
        {bannerOpen ? (
          <DefaultLocationBanner
            nonce={bannerNonce}
            busy={bannerBusy}
            onYes={() => void confirmDefaultLocation()}
            onNotNow={dismissDefaultBanner}
          />
        ) : null}
        <div className="relative mx-auto flex min-h-[100dvh] w-full max-w-2xl flex-col px-4 pb-8 pt-[max(env(safe-area-inset-top),16px)]">
          <header className="flex items-center gap-3 py-2">
            <span className="flex h-10 w-10 items-center justify-center rounded-[var(--radius-md)] border border-[var(--hairline)] bg-[var(--surface)]">
              <MapPin className="h-5 w-5 text-[var(--ink)]" strokeWidth={1.7} aria-hidden="true" />
            </span>
            <div>
              <h1 className="text-[15px] font-medium text-[var(--ink)]">Nearby</h1>
              <p className="text-[12px] text-[var(--mute)]">Maharashtra</p>
            </div>
          </header>

          <div className="flex flex-1 flex-col justify-center py-6">
            <div className="mb-5">
              <p className="dateline mb-3">
                <span className="dateline-mark" aria-hidden="true" />
                Around you
              </p>
              <h2 className="max-w-[16ch] text-balance font-display text-[clamp(1.9rem,5vw,2.6rem)] leading-[1.06] text-[var(--ink)]">
                Shops, chat, and reviews nearby
              </h2>
              <p className="mt-2 max-w-md text-[14px] leading-relaxed text-[var(--body-text)]">
                Set an approximate area. Your exact location isn&apos;t stored.
              </p>
            </div>

            {mode === "consent" ? (
              <AreaConsent
                onUseLocation={locateFromGeolocation}
                onChooseManually={() => setMode("pick")}
                busy={busy}
                error={previewError ?? error}
              />
            ) : (
              <>
                {previewError ? (
                  <p className="mb-3 text-[13px] text-[var(--accent-red)]" role="alert">
                    {previewError}
                  </p>
                ) : null}
                <AreaPicker
                  onCancel={() => setMode("consent")}
                  onPick={handleManualPick}
                />
              </>
            )}
          </div>
        </div>
      </main>
    );
  }

  const sheetHeight = dragHeight ?? SNAP_HEIGHTS[effectiveSnap];
  const isPeek = effectiveSnap === "peek" && !dragHeight;

  const peekSummary =
    tab === "shops"
      ? `${shopsInRadius.length} ${shopsInRadius.length === 1 ? "place" : "places"} within ${formatRadiusLabel(effectiveRadius)}`
      : `Chat in ${activeLocalityName}`;

  return (
    <main className="relative h-[100dvh] w-full overflow-hidden bg-[var(--canvas)] lg:grid lg:grid-cols-[380px_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)_auto]">
      {bannerOpen ? (
        <DefaultLocationBanner
          nonce={bannerNonce}
          busy={bannerBusy}
          onYes={() => void confirmDefaultLocation()}
          onNotNow={dismissDefaultBanner}
        />
      ) : null}

      {saveToast ? (
        <div
          role="status"
          className={`pointer-events-none fixed inset-x-0 top-[max(env(safe-area-inset-top),12px)] z-[76] flex justify-center px-3 sm:px-6`}
        >
          <div
            className={`pointer-events-auto rounded-[var(--radius-md)] border px-3 py-2 text-[13px] shadow-[0_10px_28px_rgba(0,0,0,0.24)] ${
              saveToast.kind === "error"
                ? "border-[rgba(217,106,96,0.28)] bg-[var(--accent-red-soft)] text-[var(--accent-red)]"
                : "border-[var(--hairline)] bg-[var(--surface)] text-[var(--ink)]"
            }`}
          >
            {saveToast.text}
          </div>
        </div>
      ) : null}

      <NearbySidebar
        localityName={activeLocalityName}
        cityName={data.cityName}
        radiusM={effectiveRadius}
        onRadiusChange={setSelectedRadius}
        placeCount={shopsInRadius.length}
        peopleText={
          peopleChoice
            ? peopleMessage(peopleChoice, Boolean(data.showPresence))
            : "Checking nearby activity..."
        }
        footer={
          <>
            <button
              type="button"
              className="btn btn-secondary mb-3 min-h-[40px] w-full justify-center text-[13px]"
              onClick={openChat}
            >
              <MessageCircle className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
              Open area chat
            </button>
            Distances are approximate from your area centre. Map data © OpenStreetMap contributors.
          </>
        }
      >
        <ShopsList
          shops={shopsInRadius}
          language={language}
          selectedShopId={selectedShopId}
          reviewsSignal={shopReviewSignal}
          category={category}
          onCategoryChange={setCategory}
          query={query}
          onQueryChange={setQuery}
          idPrefix="shop"
        />
      </NearbySidebar>

      <div className="nearby-map absolute inset-0 lg:relative lg:col-start-2 lg:row-start-1 lg:inset-auto">
        <NearbyMap
          centroid={previewMode && previewSelection ? previewSelection.centroid : data.centroid}
          citySlug={data.citySlug}
          radiusM={effectiveRadius}
          shops={displayedShops}
          language={language}
          onSelectShop={selectShopFromMap}
          onLocate={handleNearbyLocate}
          onMapStatusChange={(status) => setIsMapLoading(status !== "ready")}
        />

        {isResolvingArea ? (
          <div
            className="absolute inset-0 z-40 flex items-center justify-center bg-black/40"
            role="status"
            aria-live="polite"
          >
            <div className="w-[min(22rem,calc(100vw-2rem))] rounded-[var(--radius-xl)] border border-[var(--hairline)] bg-[var(--surface)] p-4 text-center">
              <span className="mx-auto flex h-10 w-10 items-center justify-center rounded-[var(--radius-md)] border border-[var(--hairline)] bg-[var(--surface-elevated)]">
                <span className="h-5 w-5 animate-spin rounded-full border-2 border-[var(--hairline-strong)] border-t-[var(--accent-ember)]" />
              </span>
              <p className="mt-2.5 text-[13px] font-medium text-[var(--ink)]">{AREA_RESOLVE_STEPS[areaProgressStep] ?? "Setting up your area..."}</p>
            </div>
          </div>
        ) : null}

        {isMapLoading ? (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-[var(--canvas)]" role="status" aria-label="Loading map tiles">
            <span className="h-10 w-10 animate-spin rounded-full border-2 border-[var(--hairline)] border-t-[var(--accent-ember)]" />
          </div>
        ) : null}

      {/* Floating top bar */}
      <header className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between gap-2 bg-gradient-to-b from-black/70 via-black/20 to-transparent px-3 pb-16 pt-[max(env(safe-area-inset-top),12px)] lg:justify-end">
        <button
          type="button"
          className="pointer-events-auto flex min-w-0 max-w-[68%] items-center gap-2 rounded-[var(--radius-md)] border border-[var(--hairline-strong)] bg-[var(--surface-card)] p-1.5 pr-3 text-left transition-transform active:scale-[0.99] lg:hidden"
          onClick={() => setSnap((s) => (s === "peek" ? "mid" : s))}
          aria-label={`Area ${activeLocalityName}. ${shopsInRadius.length} ${shopsInRadius.length === 1 ? "place" : "places"} within ${formatRadiusLabel(effectiveRadius)}. Tap to show details.`}
        >
          <span className="flex h-9 w-9 flex-none items-center justify-center rounded-[var(--radius-sm)] border border-[var(--hairline)] bg-[var(--surface-elevated)] text-[var(--ink)]">
            <MapPin className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-[13px] font-medium text-[var(--ink)]">
              {activeLocalityName}
            </span>
            <span className="block truncate text-[12px] text-[var(--mute)]">
              {data.cityName} · {shopsInRadius.length} {shopsInRadius.length === 1 ? "place" : "places"} · within {formatRadiusLabel(effectiveRadius)}
            </span>
          </span>
        </button>

        <div className="pointer-events-auto relative flex items-center gap-2">
          <NotificationBell />
          <button
            type="button"
            className={`flex h-11 w-11 items-center justify-center rounded-[var(--radius-md)] border border-[var(--hairline-strong)] bg-[var(--surface-card)] text-[var(--ink)] transition-colors ${settingsOpen ? "bg-[var(--surface-elevated)]" : "hover:bg-[var(--surface-elevated)]"}`}
            aria-label={settingsOpen ? "Close map settings" : "Map and area settings"}
            aria-expanded={settingsOpen}
            onClick={() => setSettingsOpen((v) => !v)}
          >
            <SlidersHorizontal className="h-[18px] w-[18px]" strokeWidth={1.7} aria-hidden="true" />
          </button>

          {settingsOpen ? (
            <div className="absolute right-0 top-[calc(100%+8px)] z-30 w-[min(19rem,calc(100vw-1.5rem))] rounded-[var(--radius-xl)] border border-[var(--hairline)] bg-[var(--surface)] p-3">
              <div className="mb-2 flex items-center justify-between gap-2 px-1">
                <p className="text-[13px] font-medium text-[var(--ink)]">Map settings</p>
                <button
                  type="button"
                  className="flex h-8 w-8 items-center justify-center rounded-[var(--radius-sm)] text-[var(--mute)] transition-colors hover:bg-[var(--surface-card)] hover:text-[var(--ink)]"
                  aria-label="Close settings"
                  onClick={() => setSettingsOpen(false)}
                >
                  <X className="h-4 w-4" strokeWidth={1.9} />
                </button>
              </div>

              <div className="space-y-3">
                <div className="rounded-[var(--radius-md)] border border-[var(--hairline)] bg-[var(--surface-elevated)] p-2.5">
                  <p className="mb-2 text-[12px] font-medium text-[var(--mute)]">Map labels</p>
                  <div className="grid grid-cols-2 gap-1 rounded-[var(--radius-sm)] bg-[var(--surface)] p-1" role="group" aria-label="Map label language">
                    <button
                      type="button"
                      className={`min-h-[38px] rounded-[var(--radius-sm)] px-3 text-[13px] font-medium transition-colors ${language === "en" ? "bg-[var(--surface-card)] text-[var(--ink)]" : "text-[var(--mute)]"}`}
                      aria-pressed={language === "en"}
                      onClick={() => setLanguage("en")}
                    >
                      English
                    </button>
                    <button
                      type="button"
                      className={`min-h-[38px] rounded-[var(--radius-sm)] px-3 text-[13px] font-medium transition-colors ${language === "hi" ? "bg-[var(--surface-card)] text-[var(--ink)]" : "text-[var(--mute)]"}`}
                      aria-pressed={language === "hi"}
                      onClick={() => setLanguage("hi")}
                    >
                      हिंदी
                    </button>
                  </div>
                </div>

                <label className="block rounded-[var(--radius-md)] border border-[var(--hairline)] bg-[var(--surface-elevated)] p-2.5">
                  <span className="mb-2 block text-[12px] font-medium text-[var(--mute)]">Search radius</span>
                  <select
                    className="field min-h-[42px] w-full text-[14px] text-[var(--ink)]"
                    value={effectiveRadius}
                    onChange={(e) => setSelectedRadius(clampRadiusM(e.target.value))}
                  >
                    {RADIUS_STEPS_M.map((r) => (
                      <option key={r} value={r} className="bg-[var(--surface-elevated)] text-[var(--ink)]">
                        {formatRadiusLabel(r)}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="rounded-[var(--radius-md)] border border-[var(--hairline)] bg-[var(--surface-elevated)] p-2.5">
                  <PresenceOptIn
                    checked={Boolean(data.showPresence)}
                    onChange={(next) => void togglePresence(next)}
                    disabled={busy}
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    className="btn btn-tertiary min-h-[42px] justify-center text-[13px]"
                    onClick={() => {
                      setSettingsOpen(false);
                      setData(null);
                      setAreaState((state) => clearSession(state));
                      setSelectedRadius(DEFAULT_RADIUS_M);
                      setSelectedShopId(null);
                      setShowRadiusPrompt(false);
                      setSnap("peek");
                      setMode("consent");
                    }}
                  >
                    Change area
                  </button>
                  <button
                    type="button"
                    className="btn btn-tertiary min-h-[42px] justify-center text-[13px] text-[var(--accent-red)]"
                    onClick={() => {
                      setSettingsOpen(false);
                      void clearArea();
                    }}
                    disabled={busy}
                  >
                    <RotateCcw className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
                    Clear
                  </button>
                </div>

                {error ? (
                  <p className="px-1 text-[12px] text-[var(--accent-red)]" role="alert">
                    {error}
                  </p>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      </header>

      {settingsOpen ? (
        <button
          type="button"
          aria-label="Close settings"
          className="absolute inset-0 z-[15] cursor-default bg-transparent"
          onClick={() => setSettingsOpen(false)}
        />
      ) : null}

      <section
        id="nearby-sheet"
        aria-label="Nearby area"
        className="absolute inset-x-0 bottom-0 z-20 mx-auto flex w-full max-w-3xl flex-col rounded-t-[var(--radius-2xl)] border border-b-0 border-[var(--hairline)] bg-[var(--surface)] lg:hidden"
        style={{
          height: `${sheetHeight}dvh`,
          transition: dragHeight != null ? "none" : "height 280ms cubic-bezier(0.22, 1, 0.36, 1)",
        }}
      >
        <div
          className="touch-none select-none px-4 pb-1 pt-2"
          onPointerDown={beginSheetDrag}
          onPointerMove={moveSheetDrag}
          onPointerUp={endSheetDrag}
          onPointerCancel={endSheetDrag}
        >
          <button
            type="button"
            className="mx-auto flex h-7 w-full items-center justify-center"
            aria-expanded={!isPeek}
            aria-controls="nearby-sheet-content"
            onClick={() => {
              if (suppressClickRef.current) {
                suppressClickRef.current = false;
                return;
              }
              setSnap((s) => {
                if (s === "peek") return "mid";
                if (s === "mid") return tab === "chat" ? "full" : "full";
                return "mid";
              });
            }}
          >
            <span className="h-1.5 w-12 rounded-full bg-[var(--hairline-strong)]" aria-hidden="true" />
            <span className="sr-only">{isPeek ? "Expand panel" : "Change panel size"}</span>
          </button>

          <button
            type="button"
            className="flex w-full items-center justify-between gap-3 rounded-[var(--radius-sm)] px-1 pb-2 pt-1 text-left"
            onClick={() => {
              if (suppressClickRef.current) {
                suppressClickRef.current = false;
                return;
              }
              setSnap((s) => (s === "peek" ? "mid" : s));
            }}
          >
            <span className="min-w-0">
              <span className="block truncate font-display text-[21px] leading-tight text-[var(--ink)]">
                {tab === "shops" ? "Nearby places" : "Area chat"}
              </span>
              <span className="block truncate text-[12px] text-[var(--mute)]">{peekSummary}</span>
            </span>
            <span className={`flex h-8 w-8 flex-none items-center justify-center rounded-[var(--radius-sm)] bg-[var(--surface-elevated)] text-[var(--mute)] transition-transform ${isPeek ? "" : "rotate-180"}`}>
              <ChevronDown className="h-4 w-4" strokeWidth={1.9} aria-hidden="true" />
            </span>
          </button>

          <div
            role="tablist"
            aria-label="Nearby sections"
            className="grid grid-cols-2 gap-1.5 rounded-[var(--radius-md)] border border-[var(--hairline)] bg-[var(--surface-elevated)] p-1.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === "shops"}
              className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-[var(--radius-sm)] px-2 text-[13px] font-medium transition-colors ${tab === "shops" ? "bg-[var(--surface-card)] text-[var(--ink)]" : "text-[var(--mute)] hover:text-[var(--ink)]"}`}
              onClick={() => onTabChange("shops")}
            >
              <Store className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
              Shops
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "chat"}
              className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-[var(--radius-sm)] px-2 text-[13px] font-medium transition-colors ${tab === "chat" ? "bg-[var(--surface-card)] text-[var(--ink)]" : "text-[var(--mute)] hover:text-[var(--ink)]"}`}
              onClick={() => onTabChange("chat")}
            >
              <MessageCircle className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
              Chat
            </button>
          </div>
        </div>

        <div
          id="nearby-sheet-content"
          className={`flex-1 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] ${
            isPeek ? "overflow-hidden" : tab === "chat" ? "overflow-hidden" : "overflow-y-auto"
          }`}
        >
          {isPeek ? (
            <div className="pt-2">
              <p className="text-[13px] text-[var(--mute)]">
                {tab === "shops"
                  ? "Swipe up to browse places and details."
                  : "Open chat to talk with people in this area."}
              </p>
            </div>
          ) : tab === "shops" && !isResolvingArea ? (
            <>
              <div className="mt-2">
                <RadiusChips value={effectiveRadius} onChange={setSelectedRadius} />
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center rounded-[var(--radius-sm)] border border-[var(--hairline)] bg-[var(--surface-elevated)] px-3 py-1.5 text-[12px] text-[var(--body-text)]">
                    {data
                      ? `${shopsInRadius.length} ${shopsInRadius.length === 1 ? "place" : "places"} within ${formatRadiusLabel(effectiveRadius)}`
                      : "Loading shops..."}
                  </span>
                  <button
                    type="button"
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--hairline)] bg-[var(--surface-elevated)] px-3 text-[12px] font-medium text-[var(--ink)] transition-colors hover:border-[var(--hairline-strong)]"
                    onClick={() => setSettingsOpen(true)}
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
                    Radius &amp; area
                  </button>
                </div>
              </div>
              <p className="mt-2 text-[12px] tracking-[0.2px] text-[var(--mute)]">
                {peopleChoice ? peopleMessage(peopleChoice, Boolean(data.showPresence)) : "Checking nearby activity..."}
              </p>

              <div className="mt-4">
                <HighlightsStrip items={nearbyHighlights} glass />
              </div>

              <div className="mt-4">
                <ShopsList
                  shops={shopsInRadius}
                  language={language}
                  selectedShopId={selectedShopId}
                  reviewsSignal={shopReviewSignal}
                  category={category}
                  onCategoryChange={setCategory}
                  query={query}
                  onQueryChange={setQuery}
                  idPrefix="shop-mobile"
                />
              </div>

              <p className="mt-4 pb-2 text-[11px] leading-relaxed tracking-[0.2px] text-[var(--ash)]">
                Distances are approximate from your area centre. Map data © OpenStreetMap contributors.
              </p>
            </>
          ) : tab === "shops" && isResolvingArea ? (
            <div className="space-y-3" role="status" aria-label="Loading nearby places">
              {[0, 1, 2].map((i) => (
                <div key={i} className="rounded-[var(--radius-lg)] border border-[var(--hairline)] bg-[var(--surface-elevated)] p-4">
                  <div className="h-3 w-2/3 rounded-full bg-[var(--surface-card)] shimmer" />
                  <div className="mt-2 h-3 w-1/3 rounded-full bg-[var(--surface-card)] shimmer" />
                  <div className="mt-3 h-3 w-full rounded-full bg-[var(--surface-elevated)] shimmer" />
                </div>
              ))}
            </div>
          ) : tab === "chat" && !chatOpen && activeAreaIds ? (
            <div className="mt-2 h-full min-h-0 pb-2">
              <AreaChat
                key={`${activeAreaIds.locality}-${activeAreaIds.ward}-${activeAreaIds.city}`}
                areaIds={activeAreaIds}
                localityName={activeLocalityName}
                showPresence={previewMode ? false : Boolean(data.showPresence)}
                preview={previewMode}
                onPresenceChange={async (next) => {
                  await togglePresence(next);
                }}
                onSheetActive={handleSheetActive}
                onClearArea={() => {
                  setSettingsOpen(false);
                  void clearArea();
                }}
              />
            </div>
          ) : (
            <p className="mt-4 text-[13px] text-[var(--mute)]">Set your area to use chat.</p>
          )}
        </div>
      </section>
      </div>

      <div className="hidden items-center justify-between gap-4 border-t border-[var(--primary)] bg-[var(--surface-card)] px-4 py-2.5 lg:col-span-2 lg:row-start-2 lg:flex">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="relative flex h-8 w-8 flex-none items-center justify-center rounded-[var(--radius-sm)] border border-[var(--hairline)] bg-[var(--surface-elevated)] text-[var(--ink)]">
            <MessageCircle className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
            <span
              className={`absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-[var(--surface-card)] ${onlineNearby > 0 ? "bg-[var(--primary)]" : "bg-[var(--ash)]"}`}
              aria-hidden="true"
            />
          </span>
          <p className="truncate text-[13px] text-[var(--mute)]">
            <span className="font-medium text-[var(--ink)]">Area Chat</span>
            {onlineNearby > 0 ? (
              <>
                {" · "}
                <span className="text-[var(--primary)]">{onlineNearby} online nearby</span>
              </>
            ) : null}
          </p>
        </div>
        <button
          type="button"
          onClick={openChat}
          className="btn btn-primary min-h-[36px] flex-none justify-center px-4 text-[13px]"
        >
          {onlineNearby > 0 ? "Open chat" : "Join local chat"}
        </button>
      </div>

      {chatOpen && isDesktop ? (
      <aside
        aria-label="Area chat"
        className="fixed inset-y-0 right-0 z-30 hidden w-[380px] max-w-[calc(100vw-2rem)] flex-col border-l border-[var(--hairline)] bg-[var(--surface)] lg:flex"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--hairline)] px-4 py-4">
          <div className="min-w-0">
            <p className="dateline mb-2">
              <span className="dateline-mark" aria-hidden="true" />
              Area chat
            </p>
            <h2 className="truncate font-display text-[22px] leading-tight text-[var(--ink)]">
              {activeLocalityName}
            </h2>
          </div>
          <button
            type="button"
            className="flex h-9 w-9 flex-none items-center justify-center rounded-[var(--radius-sm)] text-[var(--mute)] transition-colors hover:bg-[var(--surface-card)] hover:text-[var(--ink)]"
            aria-label="Close area chat"
            onClick={() => setChatOpen(false)}
          >
            <X className="h-4 w-4" strokeWidth={1.9} aria-hidden="true" />
          </button>
        </div>
        <div className="min-h-0 flex-1 px-4 pb-4 pt-2">
          {activeAreaIds ? (
            <AreaChat
              key={`${activeAreaIds.locality}-${activeAreaIds.ward}-${activeAreaIds.city}`}
              areaIds={activeAreaIds}
              localityName={activeLocalityName}
              showPresence={previewMode ? false : Boolean(data.showPresence)}
              preview={previewMode}
              onPresenceChange={async (next) => {
                await togglePresence(next);
              }}
              onSheetActive={handleSheetActive}
              onClearArea={() => {
                setSettingsOpen(false);
                setChatOpen(false);
                void clearArea();
              }}
            />
          ) : (
            <p className="mt-4 text-[13px] text-[var(--mute)]">Set your area to use chat.</p>
          )}
        </div>
      </aside>
      ) : null}

      {showRadiusPrompt ? (
        <div
          className="absolute inset-0 z-50 flex items-end justify-center bg-black/45 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]  sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-labelledby="radius-prompt-title"
        >
          <div className="w-full max-w-sm rounded-[var(--radius-xl)] border border-[var(--hairline)] bg-[var(--surface)] p-4">
            <h2 id="radius-prompt-title" className="font-display text-[22px] leading-tight text-[var(--ink)]">
              Area set
            </h2>
            <p className="mt-1.5 text-[14px] leading-relaxed text-[var(--body-text)]">
              Want to change the search radius? You can pick 500 m to 5 km.
            </p>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button
                type="button"
                className="btn btn-tertiary min-h-[44px] justify-center"
                onClick={() => setShowRadiusPrompt(false)}
              >
                Keep {formatRadiusLabel(effectiveRadius)}
              </button>
              <button
                type="button"
                className="btn btn-primary min-h-[44px] justify-center"
                onClick={() => {
                  setShowRadiusPrompt(false);
                  setSettingsOpen(true);
                }}
              >
                Change radius
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}
