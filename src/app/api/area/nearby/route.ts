import { NextResponse } from "next/server";
import { resolveOriginCentroid, validateAreaCell } from "@/features/area/h3";
import { DEFAULT_CITY_SLUG, getCityConfig } from "@/features/area/cities";
import { clampRadiusM } from "@/features/area/radius";
import { enforceRateLimit } from "@/lib/rate-limit";
import { getSupabaseServerClient } from "@/lib/supabase/server";

function relatedName(value: unknown): string | undefined {
  if (!value || typeof value !== "object") return undefined;
  if ("name" in value && typeof (value as { name?: unknown }).name === "string") {
    return (value as { name: string }).name;
  }
  return undefined;
}

function relatedCitySlug(value: unknown): string | undefined {
  if (!value || typeof value !== "object") return undefined;
  if ("city_slug" in value && typeof (value as { city_slug?: unknown }).city_slug === "string") {
    return (value as { city_slug: string }).city_slug;
  }
  return undefined;
}

export async function GET(request: Request) {
  const radiusM = clampRadiusM(new URL(request.url).searchParams.get("radius"));

  try {
    const supabase = await getSupabaseServerClient();
    const { data: userResult } = await supabase.auth.getUser();
    if (!userResult?.user) {
      return NextResponse.json({ error: "Sign in to load nearby places.", code: "auth_required" }, { status: 401 });
    }

    const rateLimitResponse = await enforceRateLimit(supabase, "areaNearby");
    if (rateLimitResponse) return rateLimitResponse;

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
    const centroid = resolveOriginCentroid(location.origin_h3_r10, location.h3_r8);

    const [{ data: shops, error: shopsError }, { data: people, error: peopleError }] = await Promise.all([
      supabase.rpc("nearby_shops", { p_lat: centroid.lat, p_lng: centroid.lng, p_max_m: radiusM }),
      supabase.rpc("nearby_people", { p_lat: centroid.lat, p_lng: centroid.lng }),
    ]);

    if (shopsError || peopleError) {
      return NextResponse.json({ error: "Could not load nearby places.", code: "server_error" }, { status: 502 });
    }

    const localityName = relatedName(location.locality) || "Your area";
    const citySlug = relatedCitySlug(location.city) || DEFAULT_CITY_SLUG;
    const cityConfig = getCityConfig(citySlug);
    const cityName = relatedName(location.city) || cityConfig?.name || "Your city";

    return NextResponse.json({
      centroid,
      radiusM,
      localityName,
      citySlug,
      cityName,
      shops: shops ?? [],
      people: people ?? [],
      showPresence: Boolean(location.show_presence),
      areaIds: {
        locality: location.locality_area_id,
        ward: location.ward_area_id,
        city: location.city_area_id,
      },
    });
  } catch (error) {
    console.error("Nearby load failed:", error);
    return NextResponse.json({ error: "Could not load nearby places.", code: "server_error" }, { status: 503 });
  }
}
