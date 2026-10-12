// Written venue reviews: who can write, length limits, one per venue, listing, blocking
module.exports = async ({ call, check, registerUser, registerVenue }) => {
  const A = await registerUser("ra");
  const B = await registerUser("rb");
  const incomplete = await registerUser("ri", { complete: false });
  const V = await registerVenue("rv");
  const W = await registerVenue("rw");

  // Writing reviews is a Plus feature (the Free side is tested in plans.test.cjs)
  for (const person of [A, B, incomplete]) {
    await call("/api/me/plan/mock-purchase", { method: "POST", token: person.token, body: { product: "plus_monthly" } });
  }

  const write = (who, venue, body) => call(`/api/venues/${venue.userId}/review`, { method: "PUT", token: who.token, body: { body } });
  const list = async (who, venue) => (await call(`/api/venues/${venue.userId}/reviews`, { token: who.token })).data;
  const longText = (n, word = "great") => `${word} `.repeat(Math.ceil(n / (word.length + 1))).slice(0, n);

  check("under 200 characters → review_too_short", (await write(A, V, longText(199))).data.code, "review_too_short");
  check("spaces don't count towards the minimum", (await write(A, V, `${longText(150)}${" ".repeat(60)}`)).data.code, "review_too_short");
  check("over 2000 → too_long", (await write(A, V, longText(2001))).data.code, "too_long");
  check("venues can't write reviews", (await write(W, V, longText(250))).data.code, "users_only");
  check("incomplete profile can't write", (await write(incomplete, V, longText(250))).data.code, "profile_incomplete");
  check("unknown venue → 404", (await call("/api/venues/999999/review", { method: "PUT", token: A.token, body: { body: longText(250) } })).status, 404);

  check("200 characters is enough", (await write(A, V, longText(200))).status, 200);
  await call(`/api/venues/${V.userId}/rating`, { method: "PUT", token: A.token, body: { rating: 4 } });
  const first = await list(B, V);
  check("listed with writer and their rating", [first.length, first[0].user.id, first[0].rating, first[0].is_mine], [1, A.userId, 4, false]);
  check("own review marked", (await list(A, V))[0].is_mine, true);

  await write(A, V, longText(300, "updated"));
  const edited = await list(B, V);
  check("one review per venue: writing again edits it", [edited.length, edited[0].body.startsWith("updated")], [1, true]);

  await write(B, V, longText(220, "fine"));
  check("newest first", (await list(A, V)).map((r) => r.user.id), [B.userId, A.userId]);

  await call(`/api/users/${B.userId}/block`, { method: "PUT", token: A.token });
  check("blocked person's review hidden", (await list(A, V)).some((r) => r.user.id === B.userId), false);

  check("delete own review", (await call(`/api/venues/${V.userId}/review`, { method: "DELETE", token: A.token })).status, 200);
  check("…gone", (await list(W, V)).map((r) => r.user.id), [B.userId]);
};
