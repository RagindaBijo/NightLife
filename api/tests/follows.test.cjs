// Follow requests (accept / decline / take back, follow back, venues) and notifications
module.exports = async ({ call, check, sql, sleep, uploadImage, registerUser, registerVenue }) => {
  const X = await registerUser("fx");
  const Y = await registerUser("fy");
  const Z = await registerUser("fz");
  const V = await registerVenue("fv");

  const follow = (who, target) => call(`/api/users/${target.userId}/follow`, { method: "PUT", token: who.token });
  const unfollow = (who, target) => call(`/api/users/${target.userId}/follow`, { method: "DELETE", token: who.token });
  const answer = (who, requester, accept) =>
    call(`/api/follow-requests/${requester.userId}`, { method: "PUT", token: who.token, body: { accept } });
  const profile = async (who, of) => (await call(`/api/user/${of.userId}`, { token: who.token })).data;
  const notifications = async (who) => (await call("/api/notifications", { token: who.token })).data;
  const unread = async (who) => (await call("/api/notifications/unread", { token: who.token })).data.count;

  // ── Requests ──
  check("following a person sends a request", (await follow(X, Y)).data.status, "requested");
  const xSeesY = await profile(X, Y);
  check("…shown as requested, not counted yet", [xSeesY.follow_status, xSeesY.followers_count], ["requested", 0]);
  check("the other person sees the request on the profile", (await profile(Y, X)).requested_you, true);
  const first = (await notifications(Y)).items[0];
  check("request in notifications", [first.type, first.user.id, first.unread], ["follow_request", X.userId, true]);
  check("unread count", await unread(Y), 1);

  check("decline", (await answer(Y, X, false)).data.accepted, false);
  check("…nothing left", [(await profile(X, Y)).follow_status, (await notifications(Y)).items.length], ["none", 0]);
  check("answering again → request_not_found", (await answer(Y, X, true)).data.code, "request_not_found");

  await follow(X, Y);
  check("take a request back", (await unfollow(X, Y)).data.status, "none");
  check("…gone from their notifications", (await notifications(Y)).items.length, 0);

  // ── Accept, then follow back ──
  await follow(X, Y);
  const accepted = (await answer(Y, X, true)).data;
  check("accept", [accepted.accepted, accepted.followers_count, accepted.mutual], [true, 1, false]);
  const ySeesX = await profile(Y, X);
  check("accepted person shows 'follow back'", [ySeesX.follows_you, ySeesX.follow_status], [true, "none"]);
  check("follow back needs no request", (await follow(Y, X)).data.status, "following");
  check("X is told: accepted + followed", (await notifications(X)).items.map((n) => n.type).sort(), ["follow", "follow_accepted"]);
  check("follow notification offers nothing more (already following back)", (await notifications(X)).items.find((n) => n.type === "follow").is_following, true);

  // Accepting someone you already follow makes it mutual
  await follow(Z, Y);
  await follow(Y, Z);
  await answer(Z, Y, true); // Y now follows Z
  check("accepting someone you follow → mutual", (await answer(Y, Z, true)).data.mutual, true);

  // ── Venues are followed straight away ──
  check("venue: no request", (await follow(X, V)).data.status, "following");
  check("venue gets a follow notification", (await notifications(V)).items[0].type, "follow");

  // ── Likes ──
  const post = (await call("/api/posts", { method: "POST", token: Y.token, body: { user_id: Y.userId, photo_id: await uploadImage(Y.token) } })).data.id;
  await call(`/api/posts/${post}/like`, { method: "PUT", token: Y.token }); // own like: no notification
  await call(`/api/posts/${post}/like`, { method: "PUT", token: X.token });
  // Seeing who liked is a Plus feature (the Free version is tested in plans.test.cjs)
  await call("/api/me/plan/mock-purchase", { method: "POST", token: Y.token, body: { product: "plus_monthly" } });
  // A like only notifies once it's 10 minutes old
  check("a fresh like doesn't notify yet", (await notifications(Y)).items.some((n) => n.type === "like"), false);
  sql(`UPDATE post_likes SET create_date = datetime('now', '-11 minutes') WHERE post_id = ${post}`);
  await sleep(1000);
  const likes = (await notifications(Y)).items.filter((n) => n.type === "like");
  check("like notification with the post", [likes.length, likes[0].user.id, likes[0].post_id, typeof likes[0].post_image], [1, X.userId, post, "string"]);
  await call(`/api/posts/${post}/like`, { method: "DELETE", token: X.token });
  check("unlike removes it", (await notifications(Y)).items.some((n) => n.type === "like"), false);
  // Like and unlike within 10 minutes: the owner is never told
  await call(`/api/posts/${post}/like`, { method: "PUT", token: X.token });
  await call(`/api/posts/${post}/like`, { method: "DELETE", token: X.token });
  sql(`UPDATE post_likes SET create_date = datetime('now', '-11 minutes') WHERE post_id = ${post}`);
  await sleep(1000);
  check("quick like + unlike: never a notification", (await notifications(Y)).items.some((n) => n.type === "like"), false);
  // Liking again starts the 10 minutes over
  await call(`/api/posts/${post}/like`, { method: "PUT", token: X.token });
  check("liking again starts the 10 minutes over", (await notifications(Y)).items.some((n) => n.type === "like"), false);
  await call(`/api/posts/${post}/like`, { method: "DELETE", token: X.token });

  // ── Speed limit: 30 like / unlike actions a minute per person ──
  const spammer = await registerUser("fsp", { complete: false });
  const statuses = [];
  for (let i = 0; i < 32; i++) {
    statuses.push((await call(`/api/posts/${post}/like`, { method: i % 2 ? "DELETE" : "PUT", token: spammer.token })).status);
  }
  check("31st like / unlike in a minute → too many", [statuses.slice(0, 30).every((st) => st === 200), statuses[30]], [true, 429]);

  // ── New posts by people you follow ──
  const posted = (await notifications(X)).items.filter((n) => n.type === "post");
  check("follower told about the new post", [posted.length, posted[0]?.user.id, posted[0]?.post_id, typeof posted[0]?.post_image], [1, Y.userId, post, "string"]);
  check("not told about your own post", (await notifications(Y)).items.some((n) => n.type === "post"), false);
  check("non-followers aren't told", (await notifications(V)).items.some((n) => n.type === "post"), false);
  const venuePost = (await call("/api/posts", { method: "POST", token: V.token, body: { user_id: V.userId, photo_id: await uploadImage(V.token) } })).data.id;
  check("venue posts reach their followers too", (await notifications(X)).items.some((n) => n.type === "post" && n.post_id === venuePost), true);

  // ── Seen ──
  await call("/api/notifications/seen", { method: "PUT", token: Y.token });
  check("all read after opening", await unread(Y), 0);
  // A like counts once it's 10 minutes old: "read" 20 minutes ago, then the like
  // turns 11 minutes old, so exactly one more is unread
  await call(`/api/posts/${post}/like`, { method: "PUT", token: Z.token });
  sql(`UPDATE login_data SET notifications_seen_at = datetime('now', '-20 minutes') WHERE id = ${Y.userId}`);
  await sleep(1000);
  const before = await unread(Y);
  sql(`UPDATE post_likes SET create_date = datetime('now', '-11 minutes') WHERE post_id = ${post} AND user_id = ${Z.userId}`);
  await sleep(1000);
  check("a new one is unread again", (await unread(Y)) - before, 1);

  // ── Blocking hides them ──
  await call(`/api/users/${Z.userId}/block`, { method: "PUT", token: Y.token });
  check("blocked person's notifications hidden", (await notifications(Y)).items.some((n) => n.user.id === Z.userId), false);
};
