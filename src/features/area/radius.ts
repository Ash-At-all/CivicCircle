export const MIN_RADIUS_M = 500;
export const MAX_RADIUS_M = 5000;
export const DEFAULT_RADIUS_M = 1000;
export const RADIUS_STEPS_M = [500, 1000, 2000, 5000] as const;
export const MIN_SHOPS = 5;
export const MIN_ACTIVE_PEOPLE = 1;
export const MAX_SHOPS = 200;

export type RadiusStep = (typeof RADIUS_STEPS_M)[number];

/**
 * Clamp a radius coming from a query string, storage, or UI control.
 * Missing or non-numeric values fall back to the default; numeric values
 * outside the supported range are pinned to the nearest limit.
 */
export function clampRadiusM(value: unknown): number {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : Number.NaN;

  if (!Number.isFinite(parsed)) return DEFAULT_RADIUS_M;
  return Math.min(MAX_RADIUS_M, Math.max(MIN_RADIUS_M, Math.round(parsed)));
}

type ShopWithDistance = { id: string; distance_m: number };

export function chooseShopRadius(shops: ShopWithDistance[]) {
  const sorted = [...shops].sort((a, b) => a.distance_m - b.distance_m);
  let previousCount = 0;

  for (let i = 0; i < RADIUS_STEPS_M.length; i++) {
    const step = RADIUS_STEPS_M[i];
    const inStep = sorted.filter((shop) => shop.distance_m <= step);
    if (inStep.length >= MIN_SHOPS) {
      const previousRadius = RADIUS_STEPS_M[Math.max(0, i - 1)];
      return {
        radius: step,
        shops: inStep,
        expanded: step > RADIUS_STEPS_M[0] && previousCount < MIN_SHOPS,
        previousCount,
        previousRadius,
        exhausted: false,
      };
    }
    previousCount = inStep.length;
  }

  return {
    radius: MAX_RADIUS_M as RadiusStep,
    shops: sorted.filter((shop) => shop.distance_m <= MAX_RADIUS_M),
    expanded: true,
    previousCount,
    previousRadius: RADIUS_STEPS_M[RADIUS_STEPS_M.length - 2],
    exhausted: true,
  };
}

export function choosePeopleRadius(
  counts: { radius_m: number; active_people: number }[],
) {
  const sorted = [...counts]
    .filter((item) => item.radius_m <= MAX_RADIUS_M)
    .sort((a, b) => a.radius_m - b.radius_m);

  for (const item of sorted) {
    if (item.active_people >= MIN_ACTIVE_PEOPLE) {
      return { radius: item.radius_m, count: item.active_people, exhausted: false };
    }
  }

  return { radius: MAX_RADIUS_M, count: 0, exhausted: true };
}

export function formatRadiusLabel(meters: number) {
  if (meters < 1000) return `${meters} m`;
  return `${meters / 1000} km`;
}

export function shopRadiusMessage(result: ReturnType<typeof chooseShopRadius>) {
  if (result.shops.length === 0) {
    return `No shops are listed within ${formatRadiusLabel(MAX_RADIUS_M)} yet. Add the first one.`;
  }
  if (!result.expanded && result.radius === RADIUS_STEPS_M[0]) {
    return `Showing shops within ${formatRadiusLabel(result.radius)}.`;
  }
  if (result.exhausted) {
    return `Showing the closest ${result.shops.length} shops within ${formatRadiusLabel(MAX_RADIUS_M)}.`;
  }
  return `Only ${result.previousCount} shops within ${formatRadiusLabel(
    result.previousRadius,
  )}, so we expanded to ${formatRadiusLabel(result.radius)}.`;
}

export function peopleMessage(
  choice: ReturnType<typeof choosePeopleRadius>,
  youAreActive: boolean,
) {
  if (choice.exhausted || choice.count === 0) {
    return youAreActive
      ? "You are the only one active here right now."
      : "No one is active nearby right now.";
  }
  const noun = choice.count === 1 ? "other person" : "other people";
  return `${choice.count} ${noun} active within ${formatRadiusLabel(choice.radius)}.`;
}
