import type { ShopCategory } from "./categories";
import type { NearbyShop } from "./types";

/**
 * Shared shop filter so the list and the map always show the same places.
 * `category` narrows by the shop taxonomy; `query` matches name, Hindi name,
 * or address (case-insensitive).
 */
export function filterNearbyShops(
  shops: NearbyShop[],
  category: ShopCategory | "all",
  query: string,
) {
  const q = query.trim().toLowerCase();
  return shops.filter((shop) => {
    if (category !== "all" && shop.category !== category) return false;
    if (!q) return true;
    const haystack = `${shop.name} ${shop.name_hi || ""} ${shop.address || ""}`.toLowerCase();
    return haystack.includes(q);
  });
}
