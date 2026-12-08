export type AreaIdSet = { locality: string; ward: string; city: string };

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
  return a.locality === b.locality && a.ward === b.ward && a.city === b.city;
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
 * only queued when the pick differs from the saved default; picking the saved
 * area again just refreshes the session label and closes any open prompt.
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
