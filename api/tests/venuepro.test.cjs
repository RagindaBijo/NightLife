// Venue Free vs Venue Pro: gallery size, posts per week, stats dashboard, boosts
module.exports = async ({ call, check, sql, sleep, uploadImage, registerUser, registerVenue }) => {
  const V = await registerVenue("vpa");
  const W = await registerVenue("vpb");
  const A = await registerUser("vpu");

  const plan = async (who) => (await call("/api/me/plan", { token: who.token })).data;
  const buy = (who, product) => call("/api/me/plan/mock-purchase", { method: "POST", token: who.token, body: { product } });
  const post = async (who) =>
    call("/api/posts", { method: "POST", token: who.token, body: { user_id: who.userId, photo_id: await uploadImage(who.token) } });
  const setPhotos = (who, keys) => call(`/api/venue/${who.userId}`, { method: "PUT", token: who.token, body: { photo_ids: keys } });
  const photos = async (who, n) => {
    const keys = [];
    for (let i = 0; i < n; i++) keys.push(await uploadImage(who.token, "venue"));
    return keys;
  };

  // ── Free venue ──
  const start = await plan(V);
  check("venue starts Free", [start.plan, start.venue.limits], ["free", { photos: 5, posts_per_week: 3, boosts_per_month: 0, stats_dashboard: false }]);
  check("Free: no boosts", [start.venue.boosts.limit, start.venue.boosts.left], [0, 0]);
  check("people can't buy Venue Pro", (await buy(A, "venue_pro_monthly")).data.code, "venues_only");
  check("venues can't buy Plus", (await buy(V, "plus_monthly")).data.code, "users_only");

  const six = await photos(V, 6);
  check("Free: 5 photos are fine", (await setPhotos(V, six.slice(0, 5))).status, 200);
  const tooMany = (await setPhotos(V, six)).data;
  check("Free: a 6th photo → photo_limit (5)", [tooMany.code, tooMany.limit], ["photo_limit", 5]);

  for (let i = 0; i < 3; i++) await post(V);
  check("posts this week counted", (await plan(V)).venue.posts_this_week, 3);
  const fourth = (await post(V)).data;
  check("Free: a 4th post this week → weekly_post_limit (3)", [fourth.code, fourth.limit], ["weekly_post_limit", 3]);

  check("Free: stats dashboard → pro_required", (await call("/api/venue/me/stats", { token: V.token })).data.code, "pro_required");
  check("Free: boost → pro_required", (await call("/api/venue/me/boost", { method: "POST", token: V.token })).data.code, "pro_required");
  check("people can't open venue stats", (await call("/api/venue/me/stats", { token: A.token })).data.code, "venues_only");

  // ── Venue Pro ──
  check("buy Venue Pro", (await buy(V, "venue_pro_monthly")).data.plan, "venue_pro");
  check("Pro: 6 photos fine", (await setPhotos(V, six)).status, 200);
  check("Pro: no weekly post limit", (await post(V)).status, 201);

  await call(`/api/venue/${V.userId}`, { token: A.token }); // a view
  await call(`/api/venues/${V.userId}/favorite`, { method: "PUT", token: A.token });
  await call(`/api/users/${V.userId}/follow`, { method: "PUT", token: A.token });
  await sleep(500); // views are saved after the response
  const stats = (await call("/api/venue/me/stats", { token: V.token })).data;
  check("Pro: dashboard totals", [stats.views_30d, stats.visitors_30d, stats.favorites, stats.followers, stats.followers_30d], [1, 1, 1, 1, 1]);
  check("Pro: 30 days of views, one per day", [stats.views_by_day.length, stats.views_by_day.at(-1).views], [30, 1]);
  check("Pro: posts in the last 30 days", stats.posts_30d, 4);

  // ── Boosts ──
  const firstList = (await call("/api/venues", { token: A.token })).data;
  check("before boosting: nobody trending", firstList.some((v) => v.boosted), false);
  const boosted = (await call("/api/venue/me/boost", { method: "POST", token: V.token })).data;
  check("boost: 7 a month, 1 used", [boosted.limit, boosted.used_this_month, boosted.left, boosted.active], [7, 1, 6, true]);
  const list = (await call("/api/venues", { token: A.token })).data;
  check("boosted venue is first and trending", [list[0].id, list[0].boosted], [V.userId, true]);
  check("other venues aren't trending", list.find((v) => v.id === W.userId).boosted, false);
  check("only once a day", (await call("/api/venue/me/boost", { method: "POST", token: V.token })).data.code, "already_boosted");

  // Used up this month (pretend 6 more days earlier this month)
  const month = new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 7);
  sql(
    `DELETE FROM venue_boosts WHERE venue_id = ${V.userId}; INSERT INTO venue_boosts (venue_id, day, created_at) VALUES ${[1, 2, 3, 4, 5, 6, 7]
      .map((d) => `(${V.userId}, '${month}-0${d}x', '2026-01-01')`)
      .join(", ")}`,
  );
  await sleep(500);
  check("no boosts left this month", (await call("/api/venue/me/boost", { method: "POST", token: V.token })).data.code, "no_boosts_left");

  // Pro ends → Free limits again (existing extra photos stay, can't add more)
  await call("/api/me/plan/mock-cancel", { method: "POST", token: V.token });
  check("after Pro: back to Free", (await plan(V)).plan, "free");
  check("after Pro: keeps its 6 photos (removing works)", (await setPhotos(V, six.slice(0, 5))).status, 200);
  check("after Pro: can't go over 5 again", (await setPhotos(V, six)).data.code, "photo_limit");
};
