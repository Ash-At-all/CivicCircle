import test from "node:test";
import assert from "node:assert/strict";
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
} from "../../src/features/area/active-area.ts";

const SAVED_IDS = { locality: "aa111111111111111", ward: "aa211111111111111", city: "aa311111111111111" };
const PICKED_IDS = { locality: "bb111111111111111", ward: "bb211111111111111", city: "bb311111111111111" };
const SAVED_ORIGIN = "ac111111111111111";
const OTHER_ORIGIN = "ad111111111111111";

const savedArea = { areaIds: SAVED_IDS, localityName: "Old Mohalla" };
const savedAreaWithOrigin = {
  areaIds: { ...SAVED_IDS, h3r10: SAVED_ORIGIN },
  localityName: "Old Mohalla",
};
const pickedArea = {
  areaIds: PICKED_IDS,
  localityName: "Baner",
  displayName: "Baner",
  citySlug: "pune",
  h3r8: "bb111111111111111",
  h3r7: "bb211111111111111",
  h3r10: "bc111111111111111",
  centroid: { lat: 19.1, lng: 73.4 },
};

test("fresh session has no saved area, no session pick and no pending default", () => {
  const state = createAreaSessionState();
  assert.equal(state.saved, null);
  assert.equal(state.session, null);
  assert.equal(state.pendingDefault, null);
  assert.equal(activeArea(state), null);
  assert.equal(hasPendingDefault(state), false);
});

test("saved default becomes active until a manual pick overrides it", () => {
  const state = withSavedArea(createAreaSessionState(), savedArea);
  assert.equal(activeArea(state)?.localityName, "Old Mohalla");
  assert.equal(isPreviewArea(state), false);
  assert.equal(hasPendingDefault(state), false);
});

test("a fresh manual pick is previewed and opens the default question", () => {
  const next = applyManualPick(createAreaSessionState(), pickedArea);

  assert.equal(next.saved, null);
  assert.equal(next.session?.areaIds.locality, PICKED_IDS.locality);
  assert.equal(next.pendingDefault?.areaIds.locality, PICKED_IDS.locality);
  assert.equal(activeArea(next)?.areaIds.locality, PICKED_IDS.locality);
  assert.equal(isPreviewArea(next), true);
  assert.equal(hasPendingDefault(next), true);
});

test("a different origin in the same area is a new pick", () => {
  const state = withSavedArea(createAreaSessionState(), savedAreaWithOrigin);
  const next = applyManualPick(state, {
    ...pickedArea,
    areaIds: { ...SAVED_IDS, h3r10: OTHER_ORIGIN },
  });

  assert.equal(next.pendingDefault?.areaIds.h3r10, OTHER_ORIGIN);
  assert.equal(hasPendingDefault(next), true);
  assert.equal(isPreviewArea(next), true);
  assert.equal(activeArea(next)?.areaIds.h3r10, OTHER_ORIGIN);
});

test("the same area and origin does not reopen the default question", () => {
  const state = withSavedArea(createAreaSessionState(), savedAreaWithOrigin);
  const next = applyManualPick(state, {
    ...pickedArea,
    areaIds: { ...SAVED_IDS, h3r10: SAVED_ORIGIN },
  });

  assert.equal(next.pendingDefault, null);
  assert.equal(hasPendingDefault(next), false);
  assert.equal(isPreviewArea(next), false);
});

test("a different manual pick becomes the active area immediately and opens the default question", () => {
  const state = withSavedArea(createAreaSessionState(), savedArea);
  const next = applyManualPick(state, pickedArea);

  assert.equal(next.session?.areaIds.locality, PICKED_IDS.locality);
  assert.equal(next.pendingDefault?.areaIds.locality, PICKED_IDS.locality);
  assert.equal(activeArea(next)?.areaIds.locality, PICKED_IDS.locality);
  assert.equal(isPreviewArea(next), true);
  assert.equal(hasPendingDefault(next), true);
});

test("a pick of the saved default never opens a pending default", () => {
  const state = withSavedArea(createAreaSessionState(), savedArea);
  const next = applyManualPick(state, { ...savedArea, displayName: "Old Mohalla", citySlug: "pune", h3r8: SAVED_IDS.locality, h3r7: SAVED_IDS.ward, h3r10: "ac111111111111111", centroid: { lat: 19.1, lng: 73.4 } });

  assert.equal(next.pendingDefault, null);
  assert.equal(isPreviewArea(next), false);
  assert.equal(hasPendingDefault(next), false);
});

test("Not now keeps the session area and only drops the default question", () => {
  const state = applyManualPick(withSavedArea(createAreaSessionState(), savedArea), pickedArea);
  const withoutPending = dismissPendingDefault(state);

  assert.equal(withoutPending.session?.areaIds.locality, PICKED_IDS.locality);
  assert.equal(hasPendingDefault(withoutPending), false);
});

test("Yes promotes the pending pick and clears the session", () => {
  const state = applyManualPick(withSavedArea(createAreaSessionState(), savedArea), pickedArea);
  const committed = commitPendingDefault(state, { areaIds: PICKED_IDS, localityName: "Baner" });

  assert.equal(committed.saved?.localityName, "Baner");
  assert.equal(committed.session, null);
  assert.equal(committed.pendingDefault, null);
  assert.equal(activeArea(committed)?.areaIds.locality, PICKED_IDS.locality);
  assert.equal(isPreviewArea(committed), false);
});

test("clearing the session returns to the saved default", () => {
  const state = applyManualPick(withSavedArea(createAreaSessionState(), savedArea), pickedArea);
  const cleared = clearSession(state);

  assert.equal(cleared.session, null);
  assert.equal(cleared.saved?.localityName, "Old Mohalla");
  assert.equal(activeArea(cleared)?.areaIds.locality, SAVED_IDS.locality);
});

test("sameAreaIds compares locality/ward/city and the res-10 origin", () => {
  assert.equal(sameAreaIds(PICKED_IDS, PICKED_IDS), true);
  assert.equal(sameAreaIds({ ...PICKED_IDS, locality: "cc111111111111111" }, PICKED_IDS), false);
  assert.equal(sameAreaIds(null, PICKED_IDS), false);
  assert.equal(sameAreaIds({ ...PICKED_IDS, h3r10: SAVED_ORIGIN }, { ...PICKED_IDS, h3r10: SAVED_ORIGIN }), true);
  assert.equal(sameAreaIds({ ...PICKED_IDS, h3r10: SAVED_ORIGIN }, { ...PICKED_IDS, h3r10: OTHER_ORIGIN }), false);
  assert.equal(sameAreaIds({ ...PICKED_IDS, h3r10: SAVED_ORIGIN }, PICKED_IDS), false);
});
