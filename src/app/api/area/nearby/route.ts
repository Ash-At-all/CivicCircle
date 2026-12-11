import { NextResponse } from "next/server";
import {
  inCityBounds,
  originBelongsToLocality,
  resolveOriginCentroid,
  validateAreaCell,
} from "@/features/area/h3";
import { DEFAULT_CITY_SLUG, getCityConfig } from "@/features/area/cities";
import { clampRadiusM } from "@/features/area/radius";
import { nearbyQuerySchema } from "@/features/area/schema";
import { enforceRateLimit } from "@/lib/rate-limit";
import { getSupabaseServerClient } from "@/lib/supabase/server";

function relatedName(value: unknown): string | undefined {
  if (!value || typeof value !== "object") return undefined;
  if ("name" in value && typeof (value as { name?: unknown }).name === "string") {
    return (value as { name?: string }).name;
  }
  return undefined;
}

function relatedCitySlug(value: unknown): string | undefined {
  if (!value || typeof value !== "object") return undefined;
  if ("city_slug" in value && typeof (value as { city_slug?: unknown }).city_slug === "string") {
    return (value as { city_slug?: string }).city_slug;
  }
  return undefined;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const radiusM = clampRadiusM(url.searchParams.get("radius"));

  // A manually picked area can be read back without being saved as the user's
  // default: the h3 cells identify the preview area and the res-10 origin keeps
  // the read circle on the picked point. Without h3r8 the lookup falls back to
  // the saved profile area.
  const previewCell = url.searchParams.get("h3r8");
  let previewArea: { h3r8: string; h3r7: string; originH3R10?: string; city: string } | null =
    null;
  if (previewCell) {
    const parsed = nearbyQuerySchema.safeParse({
      h3r8: previewCell,
      h3r7: url.searchParams.get("h3r7") ?? undefined,
      originH3R10: url.searchParams.get("origin") ?? undefined,
      city: url.searchParams.get("city") ?? undefined,
    });
    if (!parsed.success) {
      return NextResponse.json({ error: "That area is not valid.", code: "invalid_area" }, { status: 400 });
    }
    const area = parsed.data;
    const cityConfig = getCityConfig(area.city);
    if (
      !cityConfig ||
      !validateAreaCell("locality", area.h3r8) ||
      !validateAreaCell("ward", area.h3r7) ||
      (area.originH3R10 && !originBelongsToLocality(area.originH3R10, area.h3r8))
    ) {
      return NextResponse.json({ error: "That area is not valid.", code: "invalid_area" }, { status: 400 });
    }
    const centroid = resolveOriginCentroid(area.originH3R10, area.h3r8);
    if (!inCityBounds(centroid.lat, centroid.lng, area.city)) {
      return NextResponse.json({ error: "That area is not supported yet.", code: "invalid_area" }, { status: 400 });
    }
    previewArea = {
      h3r8: area.h3r8,
      h3r7: area.h3r7,
      originH3R10: area.originH3R10,
      city: area.city,
    };
  }

  try {
    const supabase = await getSupabaseServerClient();
    const { data: userResult } = await supabase.auth.getUser();
    if (!userResult?.user) {
      return NextResponse.json({ error: "Sign in to load nearby places.", code: "auth_required" }, { status: 401 });
    }

    const rateLimitResponse = await enforceRateLimit(supabase, "areaNearby");
    if (rateLimitResponse) return rateLimitResponse;

    let centroid: { lat: number; lng: number };
    let localityName: string;
    let citySlug: string;
    let cityName: string;
    let showPresence: boolean;
    let areaIds: {
      locality: string;
      ward: string;
      city: string;
      h3r10?: string | null;
    } | undefined;

    if (previewArea) {
      // Manual pick preview: no saved row is read and presence stays off.
      centroid = resolveOriginCentroid(previewArea.originH3R10, previewArea.h3r8);
      citySlug = previewArea.city;
      const cityConfig = getCityConfig(citySlug);
      cityName = cityConfig?.name ?? "Your city";
      localityName = "Your area";
      showPresence = false;
    } else {
      const { data: location, error: locationError } = await supabase
        .from("profile_locations")
        .select(
          `h3_r8, origin_h3_r10, locality_area_id, ward_area_id, city_area_id, show_presence,
           locality:areas!profile_locations_locality_area_id_fkey(name),
           city:areas!profile_locations_city_area_id_fkey(name, city_slug)`,
        )
        .eq("user_id", userResult.user.id)
        .maybeSingle();

      if (locationError) {
        return NextResponse.json({ error: "Could not load your area.", code: "server_error" }, { status: 502 });
      }
      if (!location || !validateAreaCell("locality", location.h3_r8)) {
        return NextResponse.json({ error: "Set your area to continue.", code: "invalid_area" }, { status: 400 });
      }

      // Picked point centroid when saved; legacy rows keep the res-8 centroid.
      centroid = resolveOriginCentroid(location.origin_h3_r10, location.h3_r8);
      localityName = relatedName(location.locality) || "Your area";
      citySlug = relatedCitySlug(location.city) || DEFAULT_CITY_SLUG;
      cityName = relatedName(location.city) || getCityConfig(citySlug)?.name || "Your city";
      showPresence = Boolean(location.show_presence);
      areaIds = {
        locality: location.locality_area_id,
        ward: location.ward_area_id,
        city: location.city_area_id,
        // The client compares this against a new pick so a different point in
        // the same locality still opens the default question.
        h3r10: location.origin_h3_r10 ?? null,
      };
    }

    const [{ data: shops, error: shopsError }, { data: people, error: peopleError }] = await Promise.all([
      supabase.rpc("nearby_shops", { p_lat: centroid.lat, p_lng: centroid.lng, p_max_m: radiusM }),
      supabase.rpc("nearby_people", { p_lat: centroid.lat, p_lng: centroid.lng }),
    ]);

    if (shopsError || peopleError) {
      return NextResponse.json({ error: "Could not load nearby places.", code: "server_error" }, { status: 502 });
    }

    const response: Record<string, unknown> = {
      centroid,
      radiusM,
      localityName,
      citySlug,
      cityName,
      shops: shops ?? [],
      people: people ?? [],
      showPresence,
    };
    if (areaIds) response.areaIds = areaIds;
    if (previewArea) response.preview = true;
    return NextResponse.json(response);
  } catch (error) {
    console.error("Nearby load failed:", error);
    return NextResponse.json({ error: "Could not load nearby places.", code: "server_error" }, { status: 503 });
  }
}
