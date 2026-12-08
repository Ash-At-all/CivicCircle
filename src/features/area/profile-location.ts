export type ProfileLocationUpsert = {
  user_id: string;
  h3_r8: string;
  locality_area_id: string;
  ward_area_id: string;
  city_area_id: string;
  origin_h3_r10?: string;
};

/**
 * Builds the `profile_locations` upsert payload.
 *
 * `origin_h3_r10` is only included when a picked origin was provided, so an
 * older client that omits it does not wipe the origin saved by a newer client.
 */
export function buildProfileLocationUpsert(input: {
  userId: string;
  h3r8: string;
  areaIds: { locality: string; ward: string; city: string };
  originH3R10?: string;
}): ProfileLocationUpsert {
  const payload: ProfileLocationUpsert = {
    user_id: input.userId,
    h3_r8: input.h3r8,
    locality_area_id: input.areaIds.locality,
    ward_area_id: input.areaIds.ward,
    city_area_id: input.areaIds.city,
  };

  if (input.originH3R10 !== undefined) {
    payload.origin_h3_r10 = input.originH3R10;
  }

  return payload;
}
