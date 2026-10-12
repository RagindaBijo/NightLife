# NightLife — Business Model 2

*Updated 13 October 2026. Replaces the plan parts of `business-model.md`. Prices are starting points to test with real users and venues.*

---

## 1. The idea in one paragraph

NightLife earns money from both sides: **people who go out** (NightLife Plus) and **venues** (Venue Pro). Seeing everything that's on is always free, for everyone: all events, all venues, the map, reviews, profiles, following and posts. People pay for more connecting and extras. Venues pay to be seen more and to know how they're doing.

---

## 2. People: Free vs NightLife Plus

**Price:** 9.99 ₾ a month, or 59.99 ₾ a year (≈ 4.99 ₾ a month, save 50%).

| | Free | Plus |
|---|---|---|
| Connects in Discover | 20 a day | Unlimited |
| Chat requests | 5 a day (refunded if taken back) | Unlimited |
| How long chats last | 24 hours | 72 hours (for both people) |
| Keep chats so they don't disappear | – | Up to 3 |
| Undo a Skip in Discover | – | ✓ |
| See who liked your photos | "Someone liked your photo" | Names and photos |
| Write venue reviews | Read only | ✓ |
| "Tonight" filter on events | – | ✓ |
| Distance filter on the map | Up to 5 km | Any distance |
| Plus badge next to your name | – | ✓ |

"A day" resets at midnight Tbilisi time.

---

## 3. Venues: Free vs Venue Pro

**Price:** 79 ₾ a month.

| | Free | Venue Pro |
|---|---|---|
| Events | Unlimited | Unlimited |
| Gallery photos | 5 | 30 |
| Posts | 3 a week | Unlimited |
| Stats | Totals on the profile | Full stats screen: views per day (30 days), visitors, new followers and favorites, post likes, people going per event |
| Boosts | – | 7 a month |

**Boosts:**
- A boost puts the venue **first in the venue list for that day**, with a **"Trending"** label on its card.
- One boost a day; each one uses up 1 of the 7.
- Boosts reset on the 1st of each month. Seven a month gives every Pro venue a fair turn at the top.

---

## 4. Always free (never limited)

- Seeing all events and all venues, including the "open now" filter
- The map
- Reading reviews
- Profiles, following, posts, likes
- Favorites and the "going" button
- Discover and chat (within the Free limits above)
- Notifications, reporting and blocking

---

## 5. What's done

- The plan system: who is on Free, Plus or Venue Pro. The server enforces every limit; the app shows locks and the paywall.
- Every Plus feature and limit in §2 is live.
- Every Venue Pro feature in §3, including boosts and the stats screen, is built. The live database is ready. **The server still has to be deployed** before venues can use it.
- Paywalls for Plus and Venue Pro, in **test mode** (pretend payment, no real money).

---

## 6. What's left

**Before charging real money**
- Replace the test payments with real store payments (RevenueCat + Apple / Google). This needs a development build.
- A real way to make a venue Pro: switch it on by hand first, add an admin screen later.
- Register a business, and add subscription, renewal and refund terms to the Terms of Use and the Privacy Policy.
- Replace the placeholder support email.

**Future features**
- **Venue verification at registration:** venues enter real business data, cross-checked with Georgia's Revenue Service (rs.ge).
- **Push to followers about an event** (Venue Pro). This needs push notifications, which need a development build.
- **Tourist Pass:** a 3- or 7-day pass with no auto-renew. Not decided yet.
- **Partner venue perks:** free entry, welcome drink. These need venues on board.
- **"See who wants to connect with you"** in Discover. To be rethought, so the app doesn't feel like Tinder.
- **Tickets and table bookings** with a 5–10% fee. Later, once payments work.
- **Sponsored placements.** Later, once there is steady traffic.

**Dropped (not coming back)**
- Paid "who's going" list
- Paid "open now"
- A limit on venue events
- Replying to reviews
- Verified badge
- "Featured" placement (boosts replace it)
- "Who viewed your profile"
