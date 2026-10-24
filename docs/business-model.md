# NightLife: Business Model

*Updated 22 October 2026. Replaces the earlier `business-model.md` (7 October) and `business-model-2.md` (13 October). Prices are starting points to test with real users and venues, not researched figures. For the detailed done / to-do list, see `features.html`.*

---

## 1. Summary

NightLife connects **people who go out** with **venues that want them**. Money comes from both sides:

| Revenue | Who pays | How | Status |
|---|---|---|---|
| **Venue Pro** | Clubs, bars, lounges | 79 ₾ a month | Built (test payments) |
| **NightLife Plus** | Regular party-goers | 9.99 ₾ a month or 59.99 ₾ a year | Built (test payments) |
| Tickets and table bookings | Guests, through venues | 5–10% fee | Could do, later |
| Sponsored placements | Venues, promoters, drink brands | Per placement / per day | Could do, later |
| Tourist Pass | Tourists | One-time 3- or 7-day pass | Could do, not decided |

**Main rule:** seeing everything that's on is always free, for everyone: all events, all venues, the map, reviews, profiles, following and posts. A user who can't find places or talk to people leaves, and an empty app is worth nothing to venues. People pay for more connecting and extras; venues pay to be seen more and to know how they're doing.

---

## 2. Who pays and why

**People.** Local regulars (students, young professionals) want to know where to go tonight and to meet people with the same taste. They are price-sensitive, so Plus is cheap and only adds extras: more Connects and chat requests, longer chats, a few conveniences and a badge. Occasional goers usually pay nothing; they are the audience venues want to reach.

**Venues.** Venues already spend on Instagram ads, promoters and flyers. NightLife has to be a cheaper, measurable way to fill the room. They pay for being seen first (boosts), for proof (full stats) and for more room to show themselves (photos, posts).

---

## 3. People: Free vs NightLife Plus

**Price:** 9.99 ₾ a month, or 59.99 ₾ a year (about 4.99 ₾ a month, save 50%).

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

"A day" resets at midnight Tbilisi time. The paywall opens from the locked spot that was tapped, with that feature highlighted.

---

## 4. Venues: Free vs Venue Pro

**Price:** 79 ₾ a month.

| | Free | Venue Pro |
|---|---|---|
| Events | Unlimited | Unlimited |
| Gallery photos | 5 | 30 |
| Posts | 3 a week | Unlimited |
| Stats | Totals on the profile | Full stats screen: views per day (30 days), visitors, new followers and favorites, post likes, people going per event |
| Boosts | – | 7 a month |

**Boosts:** a boost puts the venue first in the venue list for **24 hours**, with a **"Trending"** label on its card. One can run at a time; each uses 1 of the 7, and they reset on the 1st of each month. Seven a month gives every Pro venue a fair turn at the top, which is why there's no paid "Featured" spot.

**Getting started:** offer Venue Pro free for 3 months to the first 20–30 venues, in exchange for feedback and help filling the app.

---

## 5. Always free (never limited)

- All events and all venues, including the "open now" filter
- The map
- Reading reviews and rating venues
- Profiles, following, posts, likes
- Favorites and the "going" button
- Discover and chat (within the Free limits above)
- Notifications, reporting and blocking

---

## 6. How payments work

| What | Paid through | Fee | Notes |
|---|---|---|---|
| NightLife Plus | Apple / Google in-app purchase | 15% (small business programs) | Required by the stores for digital features |
| Venue Pro | In-app purchase, or directly with you (invoice / bank transfer) | 15% in the stores; only the bank fee directly | Direct deals have their own agreement (in the Terms) |
| Tickets and tables (later) | A Georgian payment provider (TBC, Bank of Georgia) | About 2–3% | Real-world services don't have to go through the stores |

- **RevenueCat** handles Apple and Google subscriptions (renewals, cancellations, restores) and tells the server who has paid. Free until a set monthly revenue.
- **Today:** payments run in **test mode** (a pretend store sheet, no money). Real payments need a development build, RevenueCat and the store accounts.
- The Terms of Use and Privacy Policy already cover subscriptions, auto-renewal, cancelling, refunds and the payment services.

---

## 7. Selling to venues

1. **Before launch:** add the top venues in Tbilisi and Batumi so the map isn't empty, and invite the owners to take over their profiles.
2. **Pitch:** "We send you guests and show you the numbers. One extra table a week pays for Pro."
3. **Proof:** after a month, show each venue its stats (views, visitors, people going to its events, new followers).
4. **Boosts before big nights:** the clearest reason to stay on Pro.
5. **Watch for drops:** if a Pro venue's views fall, contact them before they cancel.

---

## 8. Launch order

| Phase | What | Goal |
|---|---|---|
| **1. Finish** | Domain and real emails, development build, push notifications, real payments, real Turnstile keys, business registration | Ready for the stores |
| **2. Free launch** | Everything free; the first 20–30 venues get Venue Pro free | Users, venues, first stats |
| **3. Venue Pro** | Start charging venues, monthly stats as proof | First steady income |
| **4. Plus** | Turn on Plus in the stores | User income |
| **5. Later, optional** | Tickets and tables, sponsored placements, Tourist Pass, partner perks | Extra income |

---

## 9. Example numbers (illustration only)

One city after about a year. This isn't a forecast; it shows which parts matter.

| Item | Assumption | Per month |
|---|---|---|
| Venue Pro | 50 venues × 79 ₾ | about 3,950 ₾ |
| NightLife Plus | 10,000 monthly users, 3% pay, about 7 ₾ on average (yearly discounts) | about 2,100 ₾ |
| **Before store fees, payment fees and tax** | | **about 6,000 ₾** |
| *If tickets are added* | *1,500 tickets × 30 ₾ × 7%* | *about +3,150 ₾* |

What this shows: **venues carry the income**, Plus matters more for keeping people active than for money, and tickets would be the biggest addition later.

---

## 10. Numbers to track

| Number | Why |
|---|---|
| Active users on Friday and Saturday nights | The core moment the app is for |
| Share of people who pay for Plus | Target 2–5% |
| Venue Pro venues and monthly cancellations | The steadiest income |
| Boosts used per Pro venue | Whether Pro feels worth it |
| Views and "going" per venue | The proof venues pay for |
| Chats started per user, and replies | Health of the social side |
| Reports and blocks per 1,000 users | Safety, and app store risk |

---

## 11. Risks and how to handle them

| Risk | What to do |
|---|---|
| Empty app at launch, users leave | Add top venues before launch; free Venue Pro for early partners |
| Paywall feels greedy, bad reviews | Discovery, replies and safety stay free; only extras cost money |
| Venues don't see value and cancel | Monthly stats, boosts before big nights, personal follow-up |
| Fake venues | Venue check at registration against rs.ge (planned) |
| Fake accounts and spam | Robot check and confirmed email at sign-up, speed limits, reports and blocks |
| Store rejection | Subscription rules on the paywall, restore purchases, report / block, 18+ for Discover and chat, real support email |
| Seasonality | Venue Pro and local Plus carry the quiet months; push events and festivals |
| Costs as the app grows | Workers paid plan ($5 a month) before launch; caching or splitting the database past about 50,000 daily users |
| Legal and tax mistakes | Register the business and talk to an accountant before the first payment |

---

## 12. Where things stand

**Done:** both plans with every limit enforced on the server; boosts and the stats screen; paywalls (test mode); subscription terms in the Terms of Use and Privacy Policy.

**Before launch:** buy a domain (real emails, support email), real store payments (RevenueCat), a real way to make a venue Pro (by hand first, admin screen later), the development build and push notifications, real Turnstile keys, the Workers paid plan, registering the business, the Georgian legal texts' grammar pass, and removing the test modes and the Discord webhook.

**Future features:** venue check at registration (rs.ge), push to followers about an event (Venue Pro).

**Could do (optional):** camera-only posting at the venue (top priority of these), Tourist Pass, partner perks, tickets and table bookings, sponsored placements, "see who wants to connect with you" (only if matching stops being blind).

**Dropped:** paid "who's going", paid "open now", a limit on venue events, replying to reviews, the verified badge, "Featured" placement (boosts replace it), "who viewed your profile", shrinking post photos.
