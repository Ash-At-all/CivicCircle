import test from "node:test";
import assert from "node:assert/strict";
import { buildProfileLocationUpsert } from "../../src/features/area/profile-location.ts";

const AREA_IDS = {
  locality: "450c179e-1f00-4e5a-b6d5-2b0122d2219c",
  ward: "a8963ede-ffc9-49f1-bf36-5440e2e1624e",
  city: "411aaba0-3cbc-41a7-90b0-9720a8ff40da",
};
const H3_R8 = "88609c36c9fffff";
const H3_R10 = "8a609c36c84ffff";

test("old client payload omits origin_h3_r10 so the saved origin is preserved", () => {
  const payload = buildProfileLocationUpsert({
    userId: "user-1",
    h3r8: H3_R8,
    areaIds: AREA_IDS,
  });

  assert.equal(Object.hasOwn(payload, "origin_h3_r10"), false);
  assert.deepEqual(payload, {
    user_id: "user-1",
    h3_r8: H3_R8,
    locality_area_id: AREA_IDS.locality,
    ward_area_id: AREA_IDS.ward,
    city_area_id: AREA_IDS.city,
  });
});

test("new client payload includes the picked res-10 origin", () => {
  const payload = buildProfileLocationUpsert({
    userId: "user-1",
    h3r8: H3_R8,
    areaIds: AREA_IDS,
    originH3R10: H3_R10,
  });

  assert.equal(payload.origin_h3_r10, H3_R10);
});
