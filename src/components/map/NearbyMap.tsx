"use client";

import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import { setWorkerUrl } from "maplibre-gl";
import type { ErrorEvent as MapErrorEvent, LayerSpecification, StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";

// MapLibre GL JS v6: configure the web worker before the first Map instance is
// created. The worker module is derived from the bundler path by default, which
// does not resolve under the Next.js/Turbopack production build (module script
// fails with a non-JS MIME type, then the worker errors and the map cannot load
// tiles). Setting the worker URL explicitly keeps MapLibre on a resolvable
// module worker before the first map is instantiated. This runs once per module
// instance (client only) so React Strict Mode / hot reload are unaffected.
if (typeof window !== "undefined") {
  setWorkerUrl(
    new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).toString(),
  );
}
import type { FeatureCollection } from "geojson";
import type { NearbyShop } from "@/features/shops/types";
import {
  DEFAULT_CITY_SLUG,
  cityBoundsTuple,
  getCityConfig,
} from "@/features/area/cities";

export type MapLanguage = "en" | "hi";

const STYLE_URL = "https://tiles.openfreemap.org/styles/dark";
const MAP_BACKGROUND_COLOR = "#121212";
const WATER_COLOR = "#1a2330";

const OSM_ATTRIBUTION =
  '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

// Raster fallbacks for browsers that drop the primary vector tiles
// (Brave Shields, ad blockers, corporate proxies). Both are keyless.
const CARTO_DARK_STYLE: StyleSpecification = {
  version: 8,
  sources: {
    "carto-dark": {
      type: "raster",
      tiles: [
        "https://a.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png",
        "https://b.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png",
        "https://c.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png",
      ],
      tileSize: 256,
      maxzoom: 20,
      attribution: `${OSM_ATTRIBUTION}, © <a href="https://carto.com/attributions">CARTO</a>`,
    },
  },
  layers: [
    {
      id: "background",
      type: "background",
      paint: { "background-color": MAP_BACKGROUND_COLOR },
    },
    {
      id: "carto-dark-tiles",
      type: "raster",
      source: "carto-dark",
      minzoom: 0,
      maxzoom: 22,
    },
  ],
};

const OSM_RASTER_STYLE: StyleSpecification = {
  version: 8,
  sources: {
    osm: {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      maxzoom: 19,
      attribution: OSM_ATTRIBUTION,
    },
  },
  layers: [
    {
      id: "background",
      type: "background",
      paint: { "background-color": MAP_BACKGROUND_COLOR },
    },
    {
      id: "osm-tiles",
      type: "raster",
      source: "osm",
      minzoom: 0,
      maxzoom: 19,
      paint: { "raster-saturation": -0.7, "raster-brightness-max": 0.72 },
    },
  ],
};

type MapStyleOption = {
  id: "openfreemap" | "carto" | "osm";
  style: string | StyleSpecification;
};

const MAP_STYLE_CHAIN: MapStyleOption[] = [
  { id: "openfreemap", style: STYLE_URL },
  { id: "carto", style: CARTO_DARK_STYLE },
  { id: "osm", style: OSM_RASTER_STYLE },
];

const STYLE_TIMEOUT_MS = 8000;

function mapBlockedMessage(language: MapLanguage) {
  return language === "hi"
    ? "Map tiles browser ne block kar di hain. Is site ke liye Brave Shields ya ad blocker band karo, phir retry karo."
    : "Map tiles are blocked by your browser. Turn off Brave Shields or any ad blocker for this site, then retry.";
}

const SHOP_CATEGORY_INDEX: Record<string, number> = {
  food: 0,
  grocery: 1,
  pharmacy: 2,
  health: 3,
  education: 4,
  services: 5,
  repair: 6,
  salon: 7,
  hardware: 8,
  clothing: 9,
  electronics: 10,
  transport: 11,
  other: 12,
};

function toFeatureCollection(shops: NearbyShop[]) {
  return {
    type: "FeatureCollection" as const,
    features: shops.map((shop) => ({
      type: "Feature" as const,
      properties: {
        id: shop.id,
        name: shop.name,
        name_hi: shop.name_hi || shop.name,
        category: shop.category,
        categoryIndex: SHOP_CATEGORY_INDEX[shop.category] ?? 0,
      },
      geometry: {
        type: "Point" as const,
        coordinates: [shop.lng, shop.lat],
      },
    })),
  };
}

function circleGeoJSON(center: { lat: number; lng: number }, radiusM: number, steps = 64) {
  const coords: [number, number][] = [];
  const earth = 6371008.8;
  const lat = (center.lat * Math.PI) / 180;
  const lng = (center.lng * Math.PI) / 180;
  const d = radiusM / earth;
  for (let i = 0; i <= steps; i++) {
    const bearing = (i / steps) * Math.PI * 2;
    const lat2 = Math.asin(
      Math.sin(lat) * Math.cos(d) + Math.cos(lat) * Math.sin(d) * Math.cos(bearing),
    );
    const lng2 =
      lng +
      Math.atan2(
        Math.sin(bearing) * Math.sin(d) * Math.cos(lat),
        Math.cos(d) - Math.sin(lat) * Math.sin(lat2),
      );
    coords.push([(lng2 * 180) / Math.PI, (lat2 * 180) / Math.PI]);
  }
  return {
    type: "FeatureCollection" as const,
    features: [
      {
        type: "Feature" as const,
        properties: {},
        geometry: { type: "Polygon" as const, coordinates: [coords] },
      },
    ],
  };
}

function labelExpression(language: MapLanguage) {
  return language === "hi"
    ? ["coalesce", ["get", "name_hi"], ["get", "name"]]
    : ["get", "name"];
}

const CLUSTER_PIXEL_RADIUS = 42;

type CategoryIconNode =
  | ["path", { d: string }]
  | ["circle", { cx: string; cy: string; r: string }]
  | ["rect", { width: string; height: string; x: string; y: string; rx: string; ry?: string }];

// Lucide outline paths (ISC) so map pins use the same icon language as the
// rest of the app instead of emoji.
const CATEGORY_ICONS: Record<string, CategoryIconNode[]> = {
  food: [
    ["path", { d: "M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2" }],
    ["path", { d: "M7 2v20" }],
    ["path", { d: "M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7" }],
  ],
  grocery: [
    ["path", { d: "m15 11-1 9" }],
    ["path", { d: "m19 11-4-7" }],
    ["path", { d: "M2 11h20" }],
    ["path", { d: "m3.5 11 1.6 7.4a2 2 0 0 0 2 1.6h9.8a2 2 0 0 0 2-1.6l1.7-7.4" }],
    ["path", { d: "M4.5 15.5h15" }],
    ["path", { d: "m5 11 4-7" }],
    ["path", { d: "m9 11 1 9" }],
  ],
  pharmacy: [
    ["path", { d: "m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z" }],
    ["path", { d: "m8.5 8.5 7 7" }],
  ],
  health: [
    ["path", { d: "M11 2v2" }],
    ["path", { d: "M5 2v2" }],
    ["path", { d: "M5 3H4a2 2 0 0 0-2 2v4a6 6 0 0 0 12 0V5a2 2 0 0 0-2-2h-1" }],
    ["path", { d: "M8 15a6 6 0 0 0 12 0v-3" }],
    ["circle", { cx: "20", cy: "10", r: "2" }],
  ],
  education: [
    ["path", { d: "M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0z" }],
    ["path", { d: "M22 10v6" }],
    ["path", { d: "M6 12.5V16a6 3 0 0 0 12 0v-3.5" }],
  ],
  services: [
    ["path", { d: "M10 18v-7" }],
    ["path", { d: "M11.119 2.205a2 2 0 0 1 1.762 0l7.84 3.846A.5.5 0 0 1 20.5 7h-17a.5.5 0 0 1-.22-.949z" }],
    ["path", { d: "M14 18v-7" }],
    ["path", { d: "M18 18v-7" }],
    ["path", { d: "M3 22h18" }],
    ["path", { d: "M6 18v-7" }],
  ],
  repair: [
    ["path", { d: "M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.106-3.105c.32-.322.863-.22.983.218a6 6 0 0 1-8.259 7.057l-7.91 7.91a1 1 0 0 1-2.999-3l7.91-7.91a6 6 0 0 1 7.057-8.259c.438.12.54.662.219.984z" }],
  ],
  salon: [
    ["circle", { cx: "6", cy: "6", r: "3" }],
    ["path", { d: "M8.12 8.12 12 12" }],
    ["path", { d: "M20 4 8.12 15.88" }],
    ["circle", { cx: "6", cy: "18", r: "3" }],
    ["path", { d: "M14.8 14.8 20 20" }],
  ],
  hardware: [
    ["path", { d: "m15 12-9.373 9.373a1 1 0 0 1-3.001-3L12 9" }],
    ["path", { d: "m18 15 4-4" }],
    ["path", { d: "m21.5 11.5-1.914-1.914A2 2 0 0 1 19 8.172v-.344a2 2 0 0 0-.586-1.414l-1.657-1.657A6 6 0 0 0 12.516 3H9l1.243 1.243A6 6 0 0 1 12 8.485V10l2 2h1.172a2 2 0 0 1 1.414.586L18.5 14.5" }],
  ],
  clothing: [
    ["path", { d: "M20.38 3.46 16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23z" }],
  ],
  electronics: [
    ["rect", { width: "14", height: "20", x: "5", y: "2", rx: "2", ry: "2" }],
    ["path", { d: "M12 18h.01" }],
  ],
  transport: [
    ["path", { d: "M8 6v6" }],
    ["path", { d: "M15 6v6" }],
    ["path", { d: "M2 12h19.6" }],
    ["path", { d: "M18 18h3s.5-1.7.8-2.8c.1-.4.2-.8.2-1.2 0-.4-.1-.8-.2-1.2l-1.4-5C20.1 6.8 19.1 6 18 6H4a2 2 0 0 0-2 2v10h3" }],
    ["circle", { cx: "7", cy: "18", r: "2" }],
    ["path", { d: "M9 18h5" }],
    ["circle", { cx: "16", cy: "18", r: "2" }],
  ],
  other: [
    ["path", { d: "M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0" }],
    ["circle", { cx: "12", cy: "10", r: "3" }],
  ],
};

function createCategoryIcon(category: string, size: number): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const [tag, attrs] of CATEGORY_ICONS[category] ?? CATEGORY_ICONS.other) {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    svg.appendChild(node);
  }
  return svg;
}

function circleBounds(center: { lat: number; lng: number }, radiusM: number) {
  const dLat = radiusM / 111320;
  const dLng = radiusM / (111320 * Math.cos((center.lat * Math.PI) / 180));
  return [
    [center.lng - dLng, center.lat - dLat],
    [center.lng + dLng, center.lat + dLat],
  ] as [[number, number], [number, number]];
}

function groupShopsIntoClusters(shops: NearbyShop[], map: maplibregl.Map): NearbyShop[][] {
  const clusters: NearbyShop[][] = [];
  const reps: { x: number; y: number }[] = [];
  for (const shop of shops) {
    const point = map.project([shop.lng, shop.lat]);
    let index = -1;
    for (let i = 0; i < clusters.length; i++) {
      const rep = reps[i];
      // Cluster by on-screen distance so the 44px touch targets never
      // overlap, no matter the zoom level.
      if (Math.hypot(rep.x - point.x, rep.y - point.y) < CLUSTER_PIXEL_RADIUS) {
        index = i;
        break;
      }
    }
    if (index >= 0) clusters[index].push(shop);
    else {
      clusters.push([shop]);
      reps.push({ x: point.x, y: point.y });
    }
  }
  return clusters;
}

function createShopMarkerElement(category: string): HTMLDivElement {
  const el = document.createElement("div");
  // 44px transparent hit area for touch. MapLibre owns the root transform.
  el.style.width = "44px";
  el.style.height = "44px";
  el.style.display = "flex";
  el.style.alignItems = "center";
  el.style.justifyContent = "center";
  el.style.background = "transparent";
  el.style.border = "0";
  el.style.padding = "0";
  el.style.cursor = "pointer";
  el.style.touchAction = "manipulation";

  const pin = document.createElement("span");
  pin.style.display = "flex";
  pin.style.alignItems = "center";
  pin.style.justifyContent = "center";
  pin.style.width = "30px";
  pin.style.height = "30px";
  pin.style.borderRadius = "999px";
  pin.style.background = "var(--surface-card)";
  pin.style.border = "1px solid var(--hairline-strong)";
  pin.style.color = "var(--ink)";
  pin.style.boxShadow = "0 2px 8px rgba(0, 0, 0, 0.55)";
  pin.style.pointerEvents = "none";
  pin.style.transition = "transform 120ms ease-out";
  pin.appendChild(createCategoryIcon(category, 16));
  el.appendChild(pin);

  const grow = () => {
    pin.style.transform = "scale(1.12)";
  };
  const shrink = () => {
    pin.style.transform = "scale(1)";
  };
  el.addEventListener("mouseenter", grow);
  el.addEventListener("mouseleave", shrink);
  el.addEventListener("focus", grow);
  el.addEventListener("blur", shrink);
  return el;
}

function createClusterMarkerElement(category: string, count: number): HTMLDivElement {
  const el = document.createElement("div");
  el.style.width = "44px";
  el.style.height = "44px";
  el.style.display = "flex";
  el.style.alignItems = "center";
  el.style.justifyContent = "center";
  el.style.background = "transparent";
  el.style.border = "0";
  el.style.padding = "0";
  el.style.cursor = "pointer";
  el.style.touchAction = "manipulation";

  const pill = document.createElement("div");
  pill.style.display = "inline-flex";
  pill.style.alignItems = "center";
  pill.style.gap = "4px";
  pill.style.height = "26px";
  pill.style.padding = "0 8px";
  pill.style.borderRadius = "999px";
  pill.style.backgroundColor = "var(--surface-card)";
  pill.style.border = "1px solid var(--hairline-strong)";
  pill.style.boxShadow = "0 2px 8px rgba(0, 0, 0, 0.55)";
  pill.style.color = "var(--ink)";
  pill.style.fontSize = "12px";
  pill.style.fontWeight = "700";
  pill.style.lineHeight = "1";
  pill.style.whiteSpace = "nowrap";
  pill.style.pointerEvents = "none";
  pill.style.transition = "transform 120ms ease-out";

  const countEl = document.createElement("span");
  countEl.textContent = String(count);
  countEl.style.fontVariantNumeric = "tabular-nums";
  pill.append(createCategoryIcon(category, 13), countEl);
  el.appendChild(pill);

  el.addEventListener("mouseenter", () => {
    pill.style.transform = "scale(1.08)";
  });
  el.addEventListener("mouseleave", () => {
    pill.style.transform = "scale(1)";
  });
  el.addEventListener("focus", () => {
    pill.style.transform = "scale(1.08)";
  });
  el.addEventListener("blur", () => {
    pill.style.transform = "scale(1)";
  });
  return el;
}

class MapFloatControl implements maplibregl.IControl {
  private containerEl: HTMLDivElement | null = null;

  constructor(private readonly onLocate: (() => void) | null) {}

  onAdd(map: maplibregl.Map): HTMLElement {
    const el = document.createElement("div");
    el.style.position = "absolute";
    el.style.top = "12px";
    el.style.right = "12px";
    el.style.display = "flex";
    el.style.flexDirection = "column";
    el.style.gap = "8px";
    el.style.zIndex = "4";

    const button = (ariaLabel: string, onPress: () => void) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute("aria-label", ariaLabel);
      btn.style.width = "38px";
      btn.style.height = "38px";
      btn.style.borderRadius = "8px";
      btn.style.border = "1px solid rgba(242,236,225,0.14)";
      btn.style.backgroundColor = "#282828";
      
      btn.style.color = "#f2ece1";
      btn.style.display = "flex";
      btn.style.alignItems = "center";
      btn.style.justifyContent = "center";
      btn.style.cursor = "pointer";
      btn.style.padding = "0";
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("width", "18");
      svg.setAttribute("height", "18");
      svg.setAttribute("viewBox", "0 0 24 24");
      svg.setAttribute("fill", "none");
      svg.setAttribute("stroke", "currentColor");
      svg.setAttribute("stroke-width", "2");
      svg.setAttribute("strokeLinecap", "round");
      svg.setAttribute("aria-hidden", "true");
      svg.innerHTML = '<path d="M12 5v14M5 12h14"></path>';
      btn.appendChild(svg);
      btn.addEventListener("click", onPress);
      el.appendChild(btn);
    };

    button("Zoom in", () => {
      map.easeTo({ zoom: Math.min(map.getMaxZoom(), map.getZoom() + 1), duration: 180 });
    });
    button("Zoom out", () => {
      map.easeTo({ zoom: Math.max(map.getMinZoom(), map.getZoom() - 1), duration: 180 });
    });
    button("Center map on your area", () => {
      this.onLocate?.();
    });

    this.containerEl = el;
    return el;
  }

  onRemove(): void {
    this.containerEl?.remove();
    this.containerEl = null;
  }
}

export function NearbyMap({
  centroid,
  citySlug = DEFAULT_CITY_SLUG,
  radiusM,
  shops,
  language = "en",
  onSelectShop,
  onLocate,
  onMapStatusChange,
}: {
  centroid: { lat: number; lng: number };
  citySlug?: string;
  radiusM: number;
  shops: NearbyShop[];
  language?: MapLanguage;
  onSelectShop?: (id: string) => void;
  onLocate?: () => void;
  onMapStatusChange?: (status: "loading" | "ready") => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const loadedRef = useRef(false);
  const initialLoadDoneRef = useRef(false);
  const languageRef = useRef<MapLanguage>(language);
  const dataRef = useRef({ centroid, radiusM, shops });
  const onLocateRef = useRef<(() => void) | null>(null);
  const onMapStatusChangeRef = useRef<((status: "loading" | "ready") => void) | null>(null);
  const markersRef = useRef<Map<string, maplibregl.Marker>>(new Map());
  const onSelectShopRef = useRef<((id: string) => void) | null>(null);
  const [status, setStatus] = useState<"loading" | "ready">("loading");
  const [mapError, setMapError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  function retryMap() {
    initialLoadDoneRef.current = false;
    setMapError(null);
    setStatus("loading");
    onMapStatusChangeRef.current?.("loading");
    setRetryNonce((n) => n + 1);
  }

  useEffect(() => {
    onLocateRef.current = onLocate ?? null;
  }, [onLocate]);

  useEffect(() => {
    onMapStatusChangeRef.current = onMapStatusChange ?? null;
  }, [onMapStatusChange]);

  useEffect(() => {
    onSelectShopRef.current = onSelectShop ?? null;
  }, [onSelectShop]);

  useEffect(() => {
    languageRef.current = language;
  }, [language]);

  useEffect(() => {
    dataRef.current = { centroid, radiusM, shops };
  }, [centroid, radiusM, shops]);

  const syncShopMarkers = (shops: NearbyShop[]) => {
    const map = mapRef.current;
    if (!map || !loadedRef.current) return;
    for (const marker of Array.from(markersRef.current.values())) {
      marker.remove();
    }
    markersRef.current.clear();

    const bounds = map.getBounds();
    const visibleShops = shops.filter((shop) => bounds.contains({ lat: shop.lat, lng: shop.lng }));
    const clusters = groupShopsIntoClusters(visibleShops, map);

    for (const cluster of clusters) {
      const dominant = cluster[0];
      const isCluster = cluster.length > 1;
      const center = isCluster
        ? {
            lat: cluster.reduce((sum, s) => sum + s.lat, 0) / cluster.length,
            lng: cluster.reduce((sum, s) => sum + s.lng, 0) / cluster.length,
          }
        : { lat: dominant.lat, lng: dominant.lng };
      const element = isCluster
        ? createClusterMarkerElement(dominant.category, cluster.length)
        : createShopMarkerElement(dominant.category);

      element.setAttribute("role", "button");
      element.tabIndex = 0;

      const activate = () => {
        if (isCluster) {
          map.easeTo({
            center: [center.lng, center.lat],
            zoom: Math.min(map.getZoom() + 1.6, 18),
            duration: 450,
          });
          return;
        }
        onSelectShopRef.current?.(dominant.id);
      };

      // MapLibre markers have no "click" event; listen on the DOM element.
      element.addEventListener("click", (event) => {
        event.stopPropagation();
        activate();
      });
      element.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          activate();
        }
      });

      const marker = new maplibregl.Marker({ element, anchor: "center" });
      marker.setLngLat([center.lng, center.lat]).addTo(map);
      // Marker.addTo resets aria-label to "Map marker", so set ours after.
      element.setAttribute(
        "aria-label",
        isCluster
          ? `${cluster.length} places here. Zoom in to see them.`
          : `${dominant.name}. Open reviews and rating.`,
      );
      markersRef.current.set(isCluster ? `cluster:${dominant.id}` : `shop:${dominant.id}`, marker);
    }
  };

  useEffect(() => {
    syncShopMarkers(shops);
  }, [shops]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const container = containerRef.current;
    const markers = markersRef.current;
    const cityConfig = getCityConfig(citySlug) ?? getCityConfig(DEFAULT_CITY_SLUG);
    const maxBounds = cityBoundsTuple(cityConfig?.slug ?? DEFAULT_CITY_SLUG);

    let disposed = false;
    let map: maplibregl.Map | null = null;
    let styleIndex = 0;
    let styleReady = false;
    let styleSwapAt = 0;
    let watchdogId: number | null = null;
    let interactionsBound = false;
    let resizeObserver: ResizeObserver | null = null;

    function clearWatchdog() {
      if (watchdogId !== null) {
        window.clearTimeout(watchdogId);
        watchdogId = null;
      }
    }

    function markMapReady() {
      initialLoadDoneRef.current = true;
      setStatus("ready");
      onMapStatusChangeRef.current?.("ready");
    }

    function showBlockedNotice() {
      clearWatchdog();
      console.error("[nearby-map] every tile source failed to load");
      setMapError(mapBlockedMessage(languageRef.current));
      markMapReady();
    }

    function armWatchdog() {
      clearWatchdog();
      watchdogId = window.setTimeout(() => {
        if (disposed || styleReady) return;
        applyStyle(styleIndex + 1, `${MAP_STYLE_CHAIN[styleIndex].id} timed out`);
      }, STYLE_TIMEOUT_MS);
    }

    // Walk down the style chain instead of spinning forever when a browser
    // (Brave Shields, ad blockers, proxies) drops the tile requests.
    function applyStyle(index: number, reason: string) {
      if (disposed || !map || mapRef.current !== map) return;
      if (index >= MAP_STYLE_CHAIN.length) {
        showBlockedNotice();
        return;
      }
      styleIndex = index;
      styleReady = false;
      styleSwapAt = Date.now();
      if (index > 0) {
        console.warn(`[nearby-map] falling back to ${MAP_STYLE_CHAIN[index].id} tiles: ${reason}`);
      }
      try {
        map.setStyle(MAP_STYLE_CHAIN[index].style, { diff: false });
      } catch (err) {
        console.error("[nearby-map] setStyle failed:", err);
        applyStyle(index + 1, "setStyle failed");
        return;
      }
      armWatchdog();
    }

    function addLayers() {
      if (!map || mapRef.current !== map) return;
      const latest = dataRef.current;

      if (!map.getSource("radius")) {
        map.addSource("radius", {
          type: "geojson",
          data: circleGeoJSON(latest.centroid, latest.radiusM),
        });
        map.addLayer({
          id: "radius-fill",
          type: "fill",
          source: "radius",
          paint: { "fill-color": "#1db954", "fill-opacity": 0.07 },
        });
        map.addLayer({
          id: "radius-line",
          type: "line",
          source: "radius",
          paint: { "line-color": "#1db954", "line-width": 2, "line-opacity": 0.5 },
        });
      }
      if (!map.getSource("shops")) {
        map.addSource("shops", {
          type: "geojson",
          data: toFeatureCollection(latest.shops),
        });
        // Raster fallback styles ship no glyphs, so the symbol layer is only
        // added when the active style provides a font stack.
        if (map.getStyle().glyphs) {
          map.addLayer({
            id: "shop-labels",
            type: "symbol",
            source: "shops",
            filter: ["!", ["has", "point_count"]],
            layout: {
              "text-field": labelExpression(languageRef.current) as maplibregl.ExpressionSpecification,
              "text-size": 12,
              "text-font": ["Noto Sans Regular"],
              "text-offset": [0, 1.1],
              "text-anchor": "top",
              "text-allow-overlap": false,
              "text-optional": true,
            },
            paint: {
              "text-color": "#f2ece1",
              "text-halo-color": "#121212",
              "text-halo-width": 2,
            },
          });
        }
      }

      if (interactionsBound) return;
      interactionsBound = true;
    }

    function createMap(initialStyle: string | StyleSpecification, startIndex: number) {
      if (disposed || mapRef.current) return;

      // The UMD build in maplibre-gl@4 already creates its worker from an
      // inline blob. Do not override it with a bundler-relative URL: that path
      // resolves to a missing file under Next/Turbopack and the map stays blank.
      const instance = new maplibregl.Map({
        container,
        style: initialStyle,
        center: [centroid.lng, centroid.lat],
        zoom: 14,
        minZoom: 11,
        maxZoom: 18,
        maxBounds,
        renderWorldCopies: false,
        fadeDuration: 0,
        attributionControl: false,
      });
      instance.addControl(new maplibregl.AttributionControl({ compact: true }));
      instance.addControl(new MapFloatControl(() => onLocateRef.current?.()), "top-right");
      instance.dragRotate.disable();
      instance.touchZoomRotate.disableRotation();
      map = instance;
      styleIndex = startIndex;
      mapRef.current = instance;

      instance.on("dataloading", () => {
        // Only enter the loading state during initial map initialization.
        // Once ready, tile loading / data updates must not re-trigger the
        // full-screen overlay (zoom, pan, tiles, etc.).
        if (initialLoadDoneRef.current) return;
        setStatus("loading");
        onMapStatusChangeRef.current?.("loading");
      });

      // Keep the dark map calm and lighter on low-end phones: hide POI,
      // transit, and airport layers that add tiles and visual noise.
      instance.on("style.load", () => {
        styleReady = true;
        clearWatchdog();
        setMapError(null);
        try {
          const style = instance.getStyle();
          const backgroundLayer = style.layers?.find((layer: LayerSpecification) => layer.id === "background");
          if (backgroundLayer) {
            instance.setPaintProperty("background", "background-color", MAP_BACKGROUND_COLOR);
          }
          const waterLayer = style.layers?.find((layer: LayerSpecification) => layer.id === "water");
          if (waterLayer) {
            try {
              instance.setPaintProperty("water", "fill-color", WATER_COLOR);
            } catch {
              // Non-fill water layers keep their default styling.
            }
          }
          for (const layer of (style.layers ?? []) as LayerSpecification[]) {
            if (/(^|[-_])(poi|transit|airport|rail)([-_]|$)/i.test(layer.id)) {
              instance.setLayoutProperty(layer.id, "visibility", "none");
            }
          }
        } catch (err) {
          console.error("[nearby-map] style tweaks failed:", err);
        }

        loadedRef.current = true;
        console.log("[nearby-map] style loaded");
        try {
          addLayers();
        } catch (err) {
          console.error("[nearby-map] layer setup failed:", err);
        }
        try {
          syncShopMarkers(dataRef.current.shops);
        } catch (err) {
          console.error("[nearby-map] marker sync failed:", err);
        }
        try {
          const latest = dataRef.current;
          instance.fitBounds(circleBounds(latest.centroid, latest.radiusM), {
            padding: 56,
            duration: 0,
            maxZoom: 15,
          });
        } catch (err) {
          console.error("[nearby-map] radius fit failed:", err);
        }
        instance.resize();
        markMapReady();
      });

      instance.on("move", () => {
        const bounds = instance.getBounds();
        for (const marker of Array.from(markersRef.current.values())) {
          const lngLat = marker.getLngLat();
          if (bounds.contains({ lat: lngLat.lat, lng: lngLat.lng })) {
            marker.getElement().style.display = "";
          } else {
            marker.getElement().style.display = "none";
          }
        }
      });

      // Re-cluster after panning or zooming so clusters split apart and
      // markers appear for the area that just came into view.
      instance.on("moveend", () => {
        try {
          syncShopMarkers(dataRef.current.shops);
        } catch (err) {
          console.error("[nearby-map] marker sync failed:", err);
        }
      });

      instance.on("load", () => {
        loadedRef.current = true;
        console.log("[nearby-map] map loaded");
        instance.resize();
        markMapReady();
      });

      instance.on("error", (event: MapErrorEvent & { sourceId?: string }) => {
        const message = event?.error?.message ?? "unknown error";
        console.error("[nearby-map] map error:", event);
        // Style level failures (blocked style JSON, CSP, DNS) arrive without a
        // sourceId. Per-tile errors carry one and should not swap the style.
        const sourceId = event.sourceId;
        if (!sourceId && !styleReady && Date.now() - styleSwapAt > 800) {
          applyStyle(styleIndex + 1, `style error: ${message}`);
        }
      });

      instance.on("idle", () => {
        console.log("[nearby-map] map idle");
        markMapReady();
      });

      let firstRenderLogged = false;
      instance.on("render", () => {
        if (firstRenderLogged) return;
        firstRenderLogged = true;
        console.log("[nearby-map] first render");
      });

      // The sheet above the map changes height while the user drags it, and the
      // desktop layout can settle after the first paint. Keep the canvas sized.
      resizeObserver = new ResizeObserver(() => {
        instance.resize();
      });
      resizeObserver.observe(container);

      armWatchdog();
    }

    // Probe the style JSON before creating the map. Brave Shields and ad
    // blockers drop this request, and MapLibre cannot swap to an inline
    // fallback style after a failed style URL load, so start on raster tiles
    // instead of leaving the spinner up forever.
    async function boot() {
      let primaryOk = true;
      try {
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), 5000);
        const response = await fetch(STYLE_URL, { signal: controller.signal, cache: "force-cache" });
        window.clearTimeout(timer);
        primaryOk = response.ok;
      } catch {
        primaryOk = false;
      }
      if (disposed) return;
      if (!primaryOk) {
        console.warn("[nearby-map] primary style unreachable, starting on raster fallback");
      }
      const index = primaryOk ? 0 : 1;
      createMap(MAP_STYLE_CHAIN[index].style, index);
    }

    void boot();

    return () => {
      disposed = true;
      clearWatchdog();
      resizeObserver?.disconnect();
      loadedRef.current = false;
      for (const marker of Array.from(markers.values())) {
        marker.remove();
      }
      markers.clear();
      map?.remove();
      map = null;
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [retryNonce, citySlug]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current) return;
    const radiusSource = map.getSource("radius") as maplibregl.GeoJSONSource | undefined;
    if (radiusSource) radiusSource.setData(circleGeoJSON(centroid, radiusM) as FeatureCollection);
    const shopsSource = map.getSource("shops") as maplibregl.GeoJSONSource | undefined;
    if (shopsSource) shopsSource.setData(toFeatureCollection(shops) as FeatureCollection);
  }, [centroid, radiusM, shops]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current || !map.getLayer("shop-labels")) return;
    map.setLayoutProperty(
      "shop-labels",
      "text-field",
      labelExpression(language) as maplibregl.ExpressionSpecification,
    );
  }, [language]);

  const centroidLat = centroid.lat;
  const centroidLng = centroid.lng;

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current) return;
    // Keep the whole radius (and every shop inside it) in view, so the map
    // pins always represent the same places as the list.
    map.fitBounds(circleBounds({ lat: centroidLat, lng: centroidLng }, radiusM), {
      padding: 56,
      duration: 450,
      maxZoom: 15,
    });
  }, [centroidLat, centroidLng, radiusM]);

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full overflow-hidden"
      style={{ opacity: status === "ready" ? 1 : 0, transition: "opacity 600ms ease-out" }}
      aria-label="Map showing nearby shops and your area"
      role="region"
    >
      {mapError ? (
        <div
          className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-4 bg-[var(--canvas)] px-6 text-center"
          role="alert"
        >
          <span
            className="flex h-11 w-11 items-center justify-center rounded-full border border-[var(--hairline-strong)] bg-[var(--surface-elevated)] text-[18px] font-semibold text-[var(--accent-ember)]"
            aria-hidden="true"
          >
            !
          </span>
          <div>
            <p className="text-[14px] font-medium text-[var(--ink)]">Map tiles unavailable</p>
            <p className="mt-1 max-w-[32ch] text-[13px] leading-relaxed text-[var(--body-text)]">
              {mapError}
            </p>
          </div>
          <button
            type="button"
            onClick={retryMap}
            className="min-h-11 rounded-full bg-[var(--accent-ember)] px-5 text-[13px] font-semibold text-[var(--on-primary)] transition-transform active:scale-[0.98]"
          >
            Retry map
          </button>
        </div>
      ) : status === "loading" ? (
        <div
          className="absolute inset-0 z-10 flex items-center justify-center bg-[var(--canvas)]"
          role="status"
          aria-label="Loading map tiles"
        >
          <span className="h-10 w-10 animate-spin rounded-full border-2 border-[var(--hairline)] border-t-[var(--accent-ember)]" />
        </div>
      ) : null}
    </div>
  );
}
