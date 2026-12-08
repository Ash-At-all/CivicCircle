import { NextResponse } from "next/server";
import { resolveAreaSchema } from "@/features/area/schema";
import { getCityConfig } from "@/features/area/cities";
import { cellCentroid, originBelongsToLocality, resolveOriginCentroid, validateAreaCell } from "@/features/area/h3";
import { fallbackAreaName } from "@/features/area/names";
import { buildProfileLocationUpsert } from "@/features/area/profile-location";
import { enforceSameOrigin } from "@/lib/server/origin";
import { readJsonBody } from "@/lib/server/json-body";
import { enforceRateLimit } from "@/lib/rate-limit";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { getSupabaseServerClient } from "@/lib/supabase/server";

const MAX_REQUEST_BYTES = 1024;

function badArea(message = "The selected area is not valid.") {
  return NextResponse.json({ error: message, code: "invalid_area" }, { status: 400 });
}

export async function POST(request: Request) {
  const originError = enforceSameOrigin(request);
  if (originError) return originError;

  const payload = await readJsonBody(request, MAX_REQUEST_BYTES);
  if (!payload.ok) return NextResponse.json({ error: payload.error, code: "invalid_request" }, { status: payload.status });

  const parsed = resolveAreaSchema.safeParse(payload.value);
  if (!parsed.success) return badArea();

  const { h3r8, h3r7, city: citySlug, save, name, originH3R10 } = parsed.data;
  const shouldSave = save !== false;
  const cityConfig = getCityConfig(citySlug);
  if (!cityConfig) return badArea("This city is not supported yet.");

  const h3r5 = cityConfig.h3r5;
  if (
    !validateAreaCell("locality", h3r8) ||
    !validateAreaCell("ward", h3r7) ||
    !validateAreaCell("city", h3r5)
  ) {
    return badArea();
  }

  // The origin must be a res-10 cell inside the selected locality. Rejecting a
  // mismatch keeps a stale/forged origin from shifting the nearby distances.
  if (originH3R10 && !originBelongsToLocality(originH3R10, h3r8)) {
    return badArea("The selected area origin is not valid.");
  }

  // Same origin the nearby route uses, so the response circle and distances
  // cannot drift apart.
  const originCentroid = resolveOriginCentroid(originH3R10, h3r8);

  try {
    const supabase = await getSupabaseServerClient();
    const { data: userResult } = await supabase.auth.getUser();
    if (!userResult?.user) {
      return NextResponse.json({ error: "Sign in to set your area.", code: "auth_required" }, { status: 401 });
    }

    const rateLimitResponse = await enforceRateLimit(supabase, "areaResolve");
    if (rateLimitResponse) return rateLimitResponse;

    const cityCentroid = cityConfig.centroid;
    const wardCentroid = cellCentroid(h3r7);
    const localityCentroid = cellCentroid(h3r8);

    const admin = getSupabaseAdminClient();

    const city = await admin.rpc("ensure_area", {
      p_kind: "city",
      p_h3: h3r5,
      p_name: cityConfig.name,
      p_name_hi: cityConfig.nameHi,
      p_city: citySlug,
      p_lat: cityCentroid.lat,
      p_lng: cityCentroid.lng,
      p_parent_id: null,
    });
    if (city.error || !city.data) {
      console.error("Area resolve ensure_area(city) failed:", city.error?.code, city.error?.message);
      return NextResponse.json({ error: "Could not resolve your area.", code: "server_error" }, { status: 502 });
    }
    const cityRow = Array.isArray(city.data) ? city.data[0] : city.data;

    const ward = await admin.rpc("ensure_area", {
      p_kind: "ward",
      p_h3: h3r7,
      p_name: fallbackAreaName("ward"),
      p_name_hi: null,
      p_city: citySlug,
      p_lat: wardCentroid.lat,
      p_lng: wardCentroid.lng,
      p_parent_id: cityRow.id,
    });
    if (ward.error || !ward.data) {
      console.error("Area resolve ensure_area(ward) failed:", ward.error?.code, ward.error?.message);
      return NextResponse.json({ error: "Could not resolve your area.", code: "server_error" }, { status: 502 });
    }
    const wardRow = Array.isArray(ward.data) ? ward.data[0] : ward.data;

    const locality = await admin.rpc("ensure_area", {
      p_kind: "locality",
      p_h3: h3r8,
      p_name: fallbackAreaName("locality"),
      p_name_hi: null,
      p_city: citySlug,
      p_lat: localityCentroid.lat,
      p_lng: localityCentroid.lng,
      p_parent_id: wardRow.id,
    });
    if (locality.error || !locality.data) {
      console.error("Area resolve ensure_area(locality) failed:", locality.error?.code, locality.error?.message);
      return NextResponse.json({ error: "Could not resolve your area.", code: "server_error" }, { status: 502 });
    }
    const localityRow = Array.isArray(locality.data) ? locality.data[0] : locality.data;

    if (shouldSave) {
      const upsertPayload = buildProfileLocationUpsert({
        userId: userResult.user.id,
        h3r8,
        areaIds: {
          locality: localityRow.id,
          ward: wardRow.id,
          city: cityRow.id,
        },
        originH3R10,
      });
      const { error: upsertError } = await supabase
        .from("profile_locations")
        .upsert(upsertPayload, { onConflict: "user_id" });

      if (upsertError) {
        console.error(
          "Area resolve profile_locations upsert failed:",
          (upsertError as { code?: string }).code,
          upsertError.message,
        );
        return NextResponse.json({ error: "Could not save your area.", code: "server_error" }, { status: 502 });
      }
    }

    return NextResponse.json(
      {
        saved: shouldSave,
        // The user-picked search label, echoed back so the client can keep
        // showing it. `areas.name` stays the canonical DB name.
        displayName: name || localityRow.name,
        area: {
          locality: { id: localityRow.id, name: localityRow.name, h3: h3r8 },
          ward: { id: wardRow.id, name: wardRow.name, h3: h3r7 },
          city: { id: cityRow.id, name: cityRow.name, h3: h3r5, slug: citySlug },
          centroid: originCentroid,
        },
      },
      { status: 200, headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    console.error("Area resolve failed:", error);
    return NextResponse.json({ error: "Could not resolve your area.", code: "server_error" }, { status: 503 });
  }
}
