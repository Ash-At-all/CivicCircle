import test from "node:test";
import assert from "node:assert/strict";
import { latLngToCell } from "h3-js";
import {
  cellCentroid,
  isOriginCell,
  originBelongsToLocality,
  resolveOriginCentroid,
} from "../../src/features/area/h3.ts";
import { resolveAreaSchema, nearbyQuerySchema } from "../../src/features/area/schema.ts";

const LOKMAT = { lat: 19.8754883, lng: 75.3575326 };
const SCHOOL = { lat: 19.8758598, lng: 75.3653375 };
const PUNE = { lat: 18.5204, lng: 73.8567 };

const R = 6371008.8;
const rad = (deg: number) => (deg * Math.PI) / 180;

function haversine(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

const lokmatR8 = latLngToCell(LOKMAT.lat, LOKMAT.lng, 8);
const lokmatR10 = latLngToCell(LOKMAT.lat, LOKMAT.lng, 10);
const puneR10 = latLngToCell(PUNE.lat, PUNE.lng, 10);

test("res-10 origin belongs to the picked res-8 locality", () => {
  assert.equal(isOriginCell(lokmatR10), true);
  assert.equal(originBelongsToLocality(lokmatR10, lokmatR8), true);
  assert.equal(lokmatR8.length, 15);
  assert.match(lokmatR10, /^8a[0-9a-f]{13}$/);
});

test("rejects non-res-10 cells as origin", () => {
  assert.equal(isOriginCell(lokmatR8), false);
  assert.equal(isOriginCell("not-a-cell"), false);
  assert.equal(isOriginCell("8a123"), false);
  assert.equal(originBelongsToLocality(lokmatR8, lokmatR8), false);
});

test("rejects a res-10 origin from a different locality", () => {
  assert.equal(puneR10 === lokmatR10, false);
  assert.equal(originBelongsToLocality(puneR10, lokmatR8), false);
  // Mismatch must fall back, not shift the distances.
  assert.deepEqual(
    resolveOriginCentroid(puneR10, lokmatR8),
    cellCentroid(lokmatR8),
  );
});

test("res-10 centroid stays within 70 m of the picked point", () => {
  const origin = resolveOriginCentroid(lokmatR10, lokmatR8);
  const drift = haversine(LOKMAT, origin);
  assert.ok(drift <= 70, `drift was ${drift.toFixed(2)} m`);
});

test("Lokmat 500 m excludes St. Lawrence, 1 km includes it", () => {
  const origin = resolveOriginCentroid(lokmatR10, lokmatR8);
  const distance = haversine(origin, SCHOOL);
  assert.ok(distance > 500, `expected >500 m, got ${distance.toFixed(2)} m`);
  assert.ok(distance < 1000, `expected <1000 m, got ${distance.toFixed(2)} m`);
});

test("legacy null origin falls back to the res-8 centroid", () => {
  assert.deepEqual(resolveOriginCentroid(null, lokmatR8), cellCentroid(lokmatR8));
  const legacyDistance = haversine(cellCentroid(lokmatR8), SCHOOL);
  assert.ok(legacyDistance < 500, `legacy distance was ${legacyDistance.toFixed(2)} m`);
});

test("resolve response centroid uses the same res-10 origin as nearby", () => {
  const responseCentroid = resolveOriginCentroid(lokmatR10, lokmatR8);
  const nearbyOrigin = resolveOriginCentroid(lokmatR10, lokmatR8);

  assert.deepEqual(responseCentroid, nearbyOrigin);
  assert.deepEqual(responseCentroid, cellCentroid(lokmatR10));
  assert.notDeepEqual(responseCentroid, cellCentroid(lokmatR8));
});

test("resolve schema accepts a valid res-10 origin and rejects a malformed one", () => {
  const base = { h3r8: lokmatR8, h3r7: latLngToCell(LOKMAT.lat, LOKMAT.lng, 7), city: "sambhajinagar" };
  assert.equal(resolveAreaSchema.safeParse({ ...base, originH3R10: lokmatR10 }).success, true);
  assert.equal(resolveAreaSchema.safeParse(base).success, true);
  assert.equal(resolveAreaSchema.safeParse({ ...base, originH3R10: lokmatR8 }).success, false);
  assert.equal(resolveAreaSchema.safeParse({ ...base, originH3R10: "nope" }).success, false);
});

test("nearby preview schema accepts a picked area and rejects malformed cells", () => {
  const base = { h3r8: lokmatR8, h3r7: latLngToCell(LOKMAT.lat, LOKMAT.lng, 7), city: "sambhajinagar" };
  assert.equal(nearbyQuerySchema.safeParse({ ...base, originH3R10: lokmatR10 }).success, true);
  assert.equal(nearbyQuerySchema.safeParse(base).success, true);
  assert.equal(nearbyQuerySchema.safeParse({ ...base, h3r7: "nope" }).success, false);
  assert.equal(nearbyQuerySchema.safeParse({ ...base, originH3R10: lokmatR8 }).success, false);
});
