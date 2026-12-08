# Manual test checklist

Use on a migrated Supabase environment with required env vars configured. Record build/commit, environment (local/staging), browser/device, and pass/fail with notes.

## 0. Automated checks (pre-merge / pre-release)
- [ ] `npm run typecheck` passes
- [ ] `npm run lint` at or below accepted baseline (record count)
- [ ] `npm run build` passes
- [ ] Unit tests pass: `node --experimental-strip-types --test tests/unit/h3.test.ts tests/unit/radius.test.ts` (11/11 expected)

## 1. Auth and session basics
- [ ] App loads without server/client crashes
- [ ] Anonymous/session flow works as configured (or sign-in flow where required)
- [ ] Protected actions prompt/fail gracefully when unauthenticated

## 2. Area setup and privacy (Nearby)
- [ ] `/nearby` shows consent/setup UI when no area is set
- [ ] **Use my area** (browser geolocation) resolves to an area and loads nearby view
- [ ] **Choose area manually** (search/pick) resolves and loads nearby view
- [ ] **Change area** works and updates shops/chat context
- [ ] Manual area pick shows the default-location banner with the exact prompt `Do you want to make this location your default, so your area updates stay current?`
- [ ] The default-location banner auto-hides after 15 seconds; **Yes** and **Not now** both dismiss it immediately
- [ ] After **Yes**, the nearby header and area chat show the picked search label (e.g. `Baner`) instead of the raw DB label (`Your locality`)
- [ ] The picked label survives a reload and is stored per locality in `localStorage` key `civiccircle-area-labels` (no new DB table)
- [ ] Manual pick switches the active area (header, map, shops, area chat) immediately; the default-location banner stays visible until answered
- [ ] **Not now** keeps the picked area for the session only; a reload returns the previously saved default
- [ ] **Yes** saves the picked area as the default and it survives a reload
- [ ] Manual area pick preview reads nearby by H3 cells (`h3r8`/`h3r7`/`originH3R10`/`city`) and never writes `profile_locations`
- [ ] **Clear area** removes saved area; returning to `/nearby` requires setup again
- [ ] No exact user lat/lng is stored in `profile_locations` (H3/area ids only); no location history
- [ ] Presence toggle defaults off; toggling on/off behaves correctly and is revocable
- [ ] Presence is shown only as aggregate/honest counts (no exact user location points)

## 3. Map and shops
- [ ] Map renders (OpenFreeMap tiles/style) for Chhatrapati Sambhajinagar bounds
- [ ] Radius circle and shop markers/labels render correctly (symbol layers must use supported font stack)
- [ ] Radius is limited to 500 m – 5 km (options 500 m, 1 km, 2 km, 5 km); API clamps missing, invalid, and out-of-range values
- [ ] Changing the radius refreshes the shop list immediately and the header reads `within <radius>`
- [ ] Empty state is honest when no shops/coverage in range
- [ ] Shop cards show available factual details only (no fake ratings/reviews/counts)
- [ ] English/Hindi label toggle works (where supported)
- [ ] Loading and error states display correctly

## 4. Area chat
- [ ] Locality/Ward/City tabs switch rooms within the user’s resolved hierarchy
- [ ] Initial load shows last messages; **Load older messages** (cursor pagination) works
- [ ] Send message works (optimistic UI) and confirms on server/realtime
- [ ] Retry works for failed sends; duplicate/idempotent retry does not create duplicates
- [ ] Offline banner/state shown when offline; reconnect resumes/polls appropriately
- [ ] Rate-limit (429) shows friendly message and recovers after wait
- [ ] Empty, loading, and error states are honest
- [ ] Room presence/count text is honest (aggregate only)
- [ ] Mute/unmute room works per scope
- [ ] Report message flow works (reason/details) and prevents invalid targets
- [ ] Block person flow works and hides blocked user’s messages in view as expected
- [ ] Realtime delivery works when available; polling fallback works when realtime unavailable

## 5. Moderation and safety APIs/UX
- [ ] Message body validation enforced server-side (length/links/blocked language) with clear errors
- [ ] Report/block/mute actions require auth and enforce same-origin/rate limits
- [ ] No service-role secrets exposed to client (`NEXT_PUBLIC_*` / built assets)

## 6. Legal and content
- [ ] Privacy Policy includes location data section (H3-only area, no exact lat/lng stored in profile location, clear area removes saved location, opt-in aggregate presence)
- [ ] Terms include area chat conduct section
- [ ] No fake stats/reviews/counters; copy remains factual

## 7. Responsive and accessibility basics
- [ ] `/nearby` usable on mobile viewport (map, bottom sheet, tabs, composer)
- [ ] Keyboard focus/labels for primary controls and dialogs
- [ ] Color/contrast and text remain readable in dark UI
- [ ] At 390px, tappable controls are at least 44px tall (home, nearby, forms, dialogs)
- [ ] Like/helpful/comment counts update inside polite live regions

## 8. Performance (point-in-time)
- [ ] Run Lighthouse mobile on `/nearby` (production build/server): record Performance, Accessibility, Best Practices, SEO and note environment/throttling
- [ ] Re-run if third-party tile/geocode services were degraded during test

## 9. Regression smoke
- [ ] Core existing flows (home/posts/chat/profile as applicable) still load without D6 regressions
- [ ] No console errors indicating broken assets/API contracts in tested flows

## 11. Area chat notifications (this release)
- [ ] Bell badge updates in real time via Supabase `messages` INSERT subscription (no 60s polling; digest fetched once on load/visibility)
- [ ] Badge increments on new area message from another user; own messages are not counted; deleted messages are not counted
- [ ] Badge works without the OS notification permission (alerts off still shows badge/toast)
- [ ] In-app toast shows for a new area message when the user is not reading the room: `<Area> mein naya message`; no sender/message body
- [ ] Toast auto-hides after 4s and is dismissible; no toast when the room is open or muted
- [ ] The realtime toast is tappable (`Tap to open chat`) and opens the area chat area (no message deep link)
- [ ] The notification panel lists item rows with `New reply to your post` / `New message in area chat` and a relative time; no sender, message body, or exact location
- [ ] Tapping a reply item opens Home; tapping an area-chat item opens the area chat (desktop drawer, mobile sheet)
- [ ] Seen item ids persist in `localStorage` key `civiccircle-notify-seen-items`; seen rows show `Seen` and are excluded from the unread badge after reload
- [ ] If the API returns an empty `items` list, the panel falls back to the aggregate reply/chat rows
- [ ] `/nearby?chat=1` opens the area chat and strips the query flag from the URL
- [ ] Tab title shows `(N) CivicCircle` when the tab is hidden with unread; resets on focus/visibility
- [ ] Mute now means “alerts muted for this room” (posting stays allowed); composer stays enabled, mute label/copy updated
- [ ] Muted room does not raise badge or toast
- [ ] Unmute re-enables badge/toast counting

## 10. Home feed UX (this release)
- [ ] Bottom nav and desktop sidebar both call the map tab **Nearby** and it opens `/nearby`
- [ ] Each post shows its comment count (`2 comments`); zero counts render the icon only
- [ ] Like, Helpful, and comment buttons label their counts and hide the label at zero
- [ ] Helpful shows its explanation on hover (desktop) and on tap (mobile)
- [ ] Signed out, tapping Like, Helpful, or sending a comment shows a `Sign in to …` toast and sends no request
- [ ] Like and Helpful update immediately (optimistic) and roll back with a Retry toast if the request fails
- [ ] Comments show skeleton rows while loading, an inline error with **Retry** on failure, and the page keeps its scroll position after posting
- [ ] A failed create post shows the error with **Retry**
- [ ] Compose pre-selects the board tag (Food & Dining → Food, Ask CivicCircle → Question) and **Ask Question** selects Question
- [ ] Compose shows a live **Preview** of the draft post
- [ ] An empty board shows `No posts in <Board> yet` with **Create post** and a secondary **See General** / **Explore nearby** action
- [ ] Post header shows the post's area and a granular time (`Just now`, `26m ago`, `3h ago`, `Yesterday`, `4d ago`)
- [ ] First visit shows the **How CivicCircle works** card; **Got it**/close hides it and stores `civiccircle-tour-seen=true`; **How it works** in the hero reopens it

## 12. Nearby redesign layout and discovery (this release)
- [x] Desktop (≥1024px) shows left sidebar + map in row 1 and chat strip in row 2; mobile keeps map + bottom sheet
- [x] Sidebar shows locality name, radius chips (500 m, 1 km, 2 km, 5 km), and `N places within <radius>` from the real `/api/area/nearby` payload; radius change updates count and map circle together
- [x] Sidebar styling uses existing dark tokens: canvas sidebar background, uppercase dateline, green active radius chip with black text, neutral inactive chips
- [x] Category chips use the in-radius shop counts from real data; count-0 chips are disabled; selected chip is green/black and unselected chips use dark card styling
- [x] Shop search input uses dark field styling with green focus ring; list shows name, category, distance, and real hours only
- [x] Shop cards use 8px radius, category icon thumbnail fallback, category/distance pills (green distance pill with black text), primary green Directions action, and icon actions
- [x] Map markers use category SVG icons (no emoji) with clustered member counts; represented pins match the list count for the visible radius
- [x] Out-of-radius shops are hidden; map fits the radius circle so pins and list contents stay in sync
- [x] Desktop chat strip shows a dark card with green accent, green/grey presence dot, `Area Chat · N online nearby` from real presence data, and falls back to `Join local chat` when nobody is active
- [x] Desktop chat opens in a right-side drawer; mobile chat stays in the bottom sheet
- [x] Visual QA: verified at 390px, 1024px, and 1440px for no horizontal overflow and key nearby styling; contrast checked (green on dark surfaces passes ≥4.5:1, black on green passes). Full data regression (real shops, map zoom/cluster, drawer interactions) still recommended before release

