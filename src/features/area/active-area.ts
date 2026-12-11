export type AreaIdSet = {
  locality: string;
  ward: string;
  city: string;
  /**
   * Optional res-10 origin. Two picks can share the same locality/ward/city
   * while pointing at different spots, so the origin is part of the identity.
   */
  h3r10?: string | null;
};

export type AreaIdentity = {
  areaIds: AreaIdSet;
  localityName: string;
};

/**
 * Area state for the nearby screen.
 *
 * `saved` is the persisted default (profile_locations, delivered by
 * /api/area/nearby). `session` is the area the user picked by hand and is
 * active for this session only. `pendingDefault` is the banner question; it
 * never decides which area is active. Reloading drops `session` and
 * `pendingDefault`, so the saved default wins again.
 */
export type AreaSessionState<
  TSaved extends AreaIdentity,
  TSession extends AreaIdentity,
> = {
  saved: TSaved | null;
  session: TSession | null;
  pendingDefault: TSession | null;
};

export function createAreaSessionState<
  TSaved extends AreaIdentity,
  TSession extends AreaIdentity,
>(): AreaSessionState<TSaved, TSession> {
  return { saved: null, session: null, pendingDefault: null };
}

export function sameAreaIds(
  a: AreaIdSet | null | undefined,
  b: AreaIdSet | null | undefined,
) {
  if (!a || !b) return false;
  if (a.locality !== b.locality || a.ward !== b.ward || a.city !== b.city) return false;
  // A res-10 origin makes two picks in the same area distinct. A legacy saved
  // row without an origin never matches a known origin, so the banner can offer
  // to upgrade it; two legacy rows keep the old id-only behaviour.
  return (a.h3r10 ?? null) === (b.h3r10 ?? null);
}

/**
 * The nearby payload always describes the saved default, never the session
 * pick. Keeping the same state reference when nothing changed stops the nearby
 * loader from refetching in a loop.
 */
export function withSavedArea<TSaved extends AreaIdentity, TSession extends AreaIdentity>(
  state: AreaSessionState<TSaved, TSession>,
  saved: TSaved,
): AreaSessionState<TSaved, TSession> {
  if (
    state.saved &&
    sameAreaIds(state.saved.areaIds, saved.areaIds) &&
    state.saved.localityName === saved.localityName
  ) {
    return state;
  }
  return { ...state, saved };
}

/**
 * A manual pick becomes the active session area immediately. The banner is
 * only queued when the pick differs from the saved default, including a new
 * res-10 origin inside the same locality; picking the saved area at the saved
 * origin again just refreshes the session label and closes any open prompt.
 */
export function applyManualPick<TSaved extends AreaIdentity, TSession extends AreaIdentity>(
  state: AreaSessionState<TSaved, TSession>,
  picked: TSession,
): AreaSessionState<TSaved, TSession> {
  return {
    ...state,
    session: picked,
    pendingDefault: sameAreaIds(picked.areaIds, state.saved?.areaIds) ? null : picked,
  };
}

/** "Not now": keep the session area, drop only the default-save question. */
export function dismissPendingDefault<TSaved extends AreaIdentity, TSession extends AreaIdentity>(
  state: AreaSessionState<TSaved, TSession>,
): AreaSessionState<TSaved, TSession> {
  return state.pendingDefault ? { ...state, pendingDefault: null } : state;
}

/** Drop the session pick and return to the saved default. */
export function clearSession<TSaved extends AreaIdentity, TSession extends AreaIdentity>(
  state: AreaSessionState<TSaved, TSession>,
): AreaSessionState<TSaved, TSession> {
  return { ...state, session: null, pendingDefault: null };
}

/**
 * "Yes": the pending pick becomes the saved default. The session is cleared
 * because the active area is now the default itself, not a preview.
 */
export function commitPendingDefault<TSaved extends AreaIdentity, TSession extends AreaIdentity>(
  state: AreaSessionState<TSaved, TSession>,
  saved: TSaved,
): AreaSessionState<TSaved, TSession> {
  if (!state.pendingDefault) return state;
  return { saved, session: null, pendingDefault: null };
}

export function activeArea<TSaved extends AreaIdentity, TSession extends AreaIdentity>(
  state: AreaSessionState<TSaved, TSession>,
): TSaved | TSession | null {
  return state.session ?? state.saved;
}

/** True while the session area is a manual pick that is not the saved default. */
export function isPreviewArea<TSaved extends AreaIdentity, TSession extends AreaIdentity>(
  state: AreaSessionState<TSaved, TSession>,
): boolean {
  return Boolean(
    state.session && !sameAreaIds(state.session.areaIds, state.saved?.areaIds),
  );
}

export function hasPendingDefault<TSaved extends AreaIdentity, TSession extends AreaIdentity>(
  state: AreaSessionState<TSaved, TSession>,
): boolean {
  return state.pendingDefault !== null;
}
