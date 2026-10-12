// Free-plan limits and the matching Plus features: daily Connects, daily chat
// requests (taking one back gives it back), 24 h / 72 h chats, kept chats, undo Skip
module.exports = async ({ BASE, call, check, sql, query, sleep, registerUser }) => {
  const A = await registerUser("lma");
  const B = await registerUser("lmb");
  const C = await registerUser("lmc");
  const D = await registerUser("lmd");
  const E = await registerUser("lme");
  const G = await registerUser("lmg"); // will have Plus
  const H = await registerUser("lmh");

  const buy = (who) => call("/api/me/plan/mock-purchase", { method: "POST", token: who.token, body: { product: "plus_monthly" } });
  const plan = async (who) => (await call("/api/me/plan", { token: who.token })).data;
  const swipe = (who, target, like) =>
    call("/api/discover/swipe", { method: "POST", token: who.token, body: { target_id: target.userId, like } });
  const ask = (who, target) => call("/api/chat-requests", { method: "POST", token: who.token, body: { to_id: target.userId } });
  const takeBack = (who, target) => call(`/api/chat-requests/to/${target.userId}`, { method: "DELETE", token: who.token });
  // Pretend `n` uses happened earlier today (one statement, so the test server isn't disturbed)
  const fakeUse = (who, kind, n) => {
    const at = new Date().toISOString();
    const rows = Array.from({ length: n }, () => `(${who.userId}, '${kind}', 0, '${at}')`).join(", ");
    sql(`INSERT INTO usage_log (user_id, kind, target_id, created_at) VALUES ${rows}`);
  };
  const hoursLeft = (iso) => Math.round((new Date(iso) - Date.now()) / 3600000);

  // ── Connects per day ──
  fakeUse(A, "connect", 19);
  check("20th Connect is fine", (await swipe(A, B, true)).status, 200);
  check("used today counts it", (await plan(A)).used_today.connects, 20);
  const over = (await swipe(A, C, true)).data;
  check("21st → daily_limit (limit 20)", [over.code, over.limit], ["daily_limit", 20]);
  check("Skips are never limited", (await swipe(A, D, false)).status, 200);
  await buy(A);
  check("Plus: unlimited Connects", (await swipe(A, C, true)).status, 200);

  // ── Undo Skip ──
  check("Free: undo → plus_required", (await call("/api/discover/undo", { method: "POST", token: B.token, body: { target_id: A.userId } })).data.code, "plus_required");
  check("Plus: undo the Skip", (await call("/api/discover/undo", { method: "POST", token: A.token, body: { target_id: D.userId } })).data.undone, D.userId);
  check("…nothing left to undo", (await call("/api/discover/undo", { method: "POST", token: A.token, body: { target_id: D.userId } })).data.code, "nothing_to_undo");

  // ── Chat requests per day, with refunds ──
  fakeUse(C, "chat_request", 4);
  check("5th request is fine", (await ask(C, D)).data.status, "requested");
  check("6th → daily_limit (limit 5)", (await ask(C, E)).data.limit, 5);
  check("take one back", (await takeBack(C, D)).data.status, "none");
  check("…the request is gone", (await call(`/api/user/${D.userId}`, { token: C.token })).data.chat_status, "none");
  check("…and it was given back", (await plan(C)).used_today.chat_requests, 4);
  check("so a new one works", (await ask(C, E)).data.status, "requested");
  check("then the limit is reached again", (await ask(C, D)).data.code, "daily_limit");

  // ── Chat length: 24 h Free, 72 h when either person has Plus ──
  const accept = async (who, from) => {
    const req = (await call("/api/chat-requests", { token: who.token })).data.find((r) => r.user_id === from.userId);
    return (await call(`/api/chat-requests/${req.id}`, { method: "PUT", token: who.token, body: { accept: true } })).data.chat_id;
  };
  const freeChat = await accept(E, C);
  check("two Free people: 24 h", hoursLeft((await call(`/api/chats/${freeChat}`, { token: C.token })).data.expires_at), 24);
  await buy(G);
  await ask(G, H);
  const plusChat = await accept(H, G);
  check("one has Plus: 72 h for both", hoursLeft((await call(`/api/chats/${plusChat}`, { token: H.token })).data.expires_at), 72);

  // ── Keeping chats ──
  check("Free: keep → plus_required", (await call(`/api/chats/${plusChat}/keep`, { method: "PUT", token: H.token })).data.code, "plus_required");
  check("Plus: keep a chat", (await call(`/api/chats/${plusChat}/keep`, { method: "PUT", token: G.token })).data.kept, true);
  const listed = (await call("/api/chats", { token: H.token })).data.find((c) => c.id === plusChat);
  check("kept chat shows as kept for both", [listed.kept, listed.kept_by_me], [true, false]);
  check("the other person can't un-keep it", (await call(`/api/chats/${plusChat}/keep`, { method: "DELETE", token: H.token })).data.kept, true);
  // Fill up to 3 kept chats with made-up ones
  const now = new Date().toISOString();
  // (3 kept ones with A, B, C, and an ordinary one with D)
  const inAWeek = new Date(Date.now() + 7 * 86400000).toISOString();
  const madeUp = [A, B, C, D].map((other) => {
    const [x, y] = [G.userId, other.userId].sort((p, q) => p - q);
    return other === D
      ? `(${x}, ${y}, 'match', '${now}', '${inAWeek}', NULL)`
      : `(${x}, ${y}, 'match', '${now}', '9999-12-31T00:00:00.000Z', ${G.userId})`;
  });
  sql(`INSERT INTO chats (user_a, user_b, source, created_at, expires_at, kept_by) VALUES ${madeUp.join(", ")}`);
  await sleep(500);
  const withD = query(`SELECT id FROM chats WHERE kept_by IS NULL AND ${G.userId} IN (user_a, user_b) AND ${D.userId} IN (user_a, user_b)`)[0].id;
  const tooMany = (await call(`/api/chats/${withD}/keep`, { method: "PUT", token: G.token })).data;
  check("4th kept chat → kept_limit (3)", [tooMany.code, tooMany.limit], ["kept_limit", 3]);
  const unkept = (await call(`/api/chats/${plusChat}/keep`, { method: "DELETE", token: G.token })).data;
  check("stop keeping → normal countdown again", [unkept.kept, hoursLeft(unkept.expires_at)], [false, 72]);

  // Keeper loses Plus → the hourly job puts their kept chats back on a countdown
  sql(`DELETE FROM chats WHERE ${G.userId} IN (user_a, user_b) AND id != ${plusChat}`);
  await sleep(500);
  check("keep it again", (await call(`/api/chats/${plusChat}/keep`, { method: "PUT", token: G.token })).data.kept, true);
  await call("/api/me/plan/mock-cancel", { method: "POST", token: G.token });
  await fetch(`${BASE}/__scheduled?cron=0+*+*+*+*`);
  await sleep(1000);
  const after = query(`SELECT kept_by, expires_at FROM chats WHERE id = ${plusChat}`)[0];
  check("keeper without Plus → un-kept, 24 h left", [after.kept_by, hoursLeft(after.expires_at)], [null, 24]);
};
