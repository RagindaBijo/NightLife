// Free / Plus: the plan endpoint, mock purchases, and the features moved to Plus
module.exports = async ({ call, check, sql, uploadImage, registerUser, registerVenue }) => {
  const A = await registerUser("pla");
  const B = await registerUser("plb");
  const V = await registerVenue("plv");

  const plan = async (who) => (await call("/api/me/plan", { token: who.token })).data;
  const buy = (who, product) => call("/api/me/plan/mock-purchase", { method: "POST", token: who.token, body: { product } });
  const likes = async (who) => (await call("/api/notifications", { token: who.token })).data.items.filter((n) => n.type === "like");
  const review = (who) =>
    call(`/api/venues/${V.userId}/review`, { method: "PUT", token: who.token, body: { body: "great ".repeat(40) } });

  // ── Everyone starts on Free ──
  const start = await plan(A);
  check("new account is Free", [start.plan, start.features.who_liked, start.features.write_review], ["free", false, false]);
  check("Free limits", start.limits, { connects_per_day: 20, chat_requests_per_day: 5, chat_hours: 24, kept_chats: 0, distance_km: 5 });
  check("test mode is on", start.mock_payments, true);
  check("no token → 401", (await call("/api/me/plan")).status, 401);

  // ── Features moved to Plus, as a Free user ──
  const post = (await call("/api/posts", { method: "POST", token: A.token, body: { user_id: A.userId, photo_id: await uploadImage(A.token) } })).data.id;
  await call(`/api/posts/${post}/like`, { method: "PUT", token: B.token });
  // Like notifications wait 10 minutes; make this one old enough
  sql(`UPDATE post_likes SET create_date = datetime('now', '-11 minutes') WHERE post_id = ${post}`);
  const freeLike = (await likes(A))[0];
  check("Free: like without the person", [freeLike.user, freeLike.locked, freeLike.post_id], [null, true, post]);
  check("Free: the like still counts as unread", (await call("/api/notifications/unread", { token: A.token })).data.count, 1);
  check("Free: can't write reviews", (await review(A)).data.code, "plus_required");

  // ── Mock purchase ──
  check("unknown product → invalid_product", (await buy(A, "gold_forever")).data.code, "invalid_product");
  check("venues can't buy Plus", (await buy(V, "plus_monthly")).data.code, "users_only");
  const bought = (await buy(A, "plus_monthly")).data;
  check("bought Plus", [bought.plan, bought.source, bought.product_id], ["plus", "mock", "plus_monthly"]);
  const days = (date) => Math.round((new Date(date) - Date.now()) / 86400000);
  check("monthly lasts 30 days", days(bought.expires_at), 30);
  check("buying again extends it", days((await buy(A, "plus_yearly")).data.expires_at), 395);

  // ── Plus unlocks them ──
  const plusLike = (await likes(A))[0];
  check("Plus: like shows who", [plusLike.user?.id, plusLike.locked], [B.userId, undefined]);
  check("Plus: can write reviews", (await review(A)).status, 200);

  // ── Expiry and cancelling ──
  sql(`UPDATE subscriptions SET expires_at = '2020-01-01T00:00:00.000Z' WHERE user_id = ${A.userId}`);
  check("expired → Free again (no job needed)", (await plan(A)).plan, "free");
  check("…and the review gate is back", (await review(A)).data.code, "plus_required");
  check("own review can still be deleted on Free", (await call(`/api/venues/${V.userId}/review`, { method: "DELETE", token: A.token })).status, 200);
  await buy(B, "plus_monthly");
  await call("/api/me/plan/mock-cancel", { method: "POST", token: B.token });
  check("mock cancel → Free right away", (await plan(B)).plan, "free");
};
