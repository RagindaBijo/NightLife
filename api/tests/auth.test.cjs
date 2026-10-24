// Sign-up, login, password rules, password change, token revocation, rate limits
module.exports = async ({ BASE, signToken, readToken, call, check, sql, query, registerUser, runId }) => {
  const good = {
    user_type: 1,
    email: `  Party.${runId}@Test.Local `,
    password: "Strong-pass9",
    username: `Party_${runId}`,
    first_name: "Nino",
    last_name: "Beridze",
    birth_date: "2000-05-17",
    accepted_terms: true,
  };
  const reg = (overrides) => call("/api/register", { method: "POST", body: { ...good, ...overrides } });

  // ── Sign-up rules ──
  check("username free before", (await call(`/api/username-available?username=Party_${runId}`)).data, { available: true, reason: null });
  check("username with a space is invalid", (await call("/api/username-available?username=a b")).data.reason, "invalid_username");
  check("terms required", (await reg({ accepted_terms: false })).data.code, "terms_required");
  check("weak: no uppercase", (await reg({ password: "weak-pass9" })).data.code, "weak_password");
  check("weak: 8 characters", (await reg({ password: "Strong-9" })).data.code, "weak_password");
  check("weak: no symbol", (await reg({ password: "Strongpass9" })).data.code, "weak_password");
  check("weak: no number", (await reg({ password: "Strong-pass" })).data.code, "weak_password");
  check("bad email", (await reg({ email: "not-an-email" })).data.code, "invalid_email");
  check("missing last name", (await reg({ last_name: " " })).data.code, "missing_fields");
  check("birth date required", (await reg({ birth_date: undefined })).data.code, "invalid_birth_date");
  check("impossible date", (await reg({ birth_date: "2001-02-30" })).data.code, "invalid_birth_date");
  const inYears = (y, days = 0) => {
    const d = new Date();
    d.setUTCFullYear(d.getUTCFullYear() - y);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  };
  check("turns 13 tomorrow → too young", (await reg({ birth_date: inYears(13, 1) })).data.code, "too_young");

  const ok = await reg({});
  check("one-step sign-up", ok.status, 200);
  await call("/api/me/email/verify", { method: "POST", token: ok.data.token, body: { code: ok.data.test_code } });
  const profile = (await call(`/api/user/${ok.data.userId}`, { token: ok.data.token })).data;
  check("profile filled in the same call", [profile.username, profile.first_name, profile.last_name], [`Party_${runId}`, "Nino", "Beridze"]);
  check("birth date never in profile data", "birth_date" in profile, false);
  check("same username, other case", (await reg({ email: `x${runId}@test.local`, username: `party_${runId}` })).data.code, "username_taken");
  check("same email, other case", (await reg({ email: `PARTY.${runId}@TEST.LOCAL`, username: `other_${runId}` })).data.code, "email_taken");
  check("nothing half-created after failures", (await call(`/api/username-available?username=other_${runId}`)).data.available, true);
  check("login ignores case and spaces", (await call("/api/login", { method: "POST", body: { email: ` PARTY.${runId}@test.local`, password: "Strong-pass9" } })).status, 200);
  check("venue needs no birth date", (await call("/api/register", { method: "POST", body: { user_type: 2, email: `v.${runId}@test.local`, password: "Strong-pass9", username: `club_${runId}`, title: "Club", accepted_terms: true } })).status, 200);
  check("users and venues share usernames", (await call(`/api/username-available?username=CLUB_${runId}`)).data.available, false);

  // ── Old plain-text passwords are no longer accepted ──
  const legacy = await registerUser("legacy", { complete: false });
  sql(`UPDATE login_data SET password = 'Plain-text-1' WHERE id = ${legacy.userId}`);
  check("plain-text password rejected", (await call("/api/login", { method: "POST", body: { email: legacy.email, password: "Plain-text-1" } })).status, 401);

  // ── Password change ──
  const a = await registerUser("pw", { complete: false });
  const otherDevice = (await call("/api/login", { method: "POST", body: { email: a.email, password: "Strong-pass9" } })).data.token;
  const change = (body, token = a.token) => call(`/api/login/${a.userId}`, { method: "PUT", token, body });
  check("wrong current password", (await change({ password: "New-strong-pass1", current_password: "nope" })).data.code, "wrong_password");
  check("current password required", (await change({ password: "New-strong-pass1" })).status, 403);
  check("new password must be strong", (await change({ password: "short", current_password: "Strong-pass9" })).data.code, "weak_password");
  const changed = await change({ password: "New-strong-pass1", current_password: "Strong-pass9" });
  check("changed, fresh token returned", [changed.status, typeof changed.data.token], [200, "string"]);
  check("old token on this device stops working", (await call("/api/venues", { token: a.token })).status, 401);
  check("other devices are logged out", (await call("/api/venues", { token: otherDevice })).status, 401);
  check("fresh token works", (await call("/api/venues", { token: changed.data.token })).status, 200);
  check("old password no longer works", (await call("/api/login", { method: "POST", body: { email: a.email, password: "Strong-pass9" } })).status, 401);
  check("new password works", (await call("/api/login", { method: "POST", body: { email: a.email, password: "New-strong-pass1" } })).status, 200);

  // ── Deleted accounts (needs the password) ──
  const gone = await registerUser("gone", { complete: false });
  check("delete without password → refused", (await call(`/api/user/${gone.userId}`, { method: "DELETE", token: gone.token })).data.code, "wrong_password");
  check("delete with a wrong password → refused", (await call(`/api/user/${gone.userId}`, { method: "DELETE", token: gone.token, body: { password: "Wrong-pass9" } })).data.code, "wrong_password");
  check("still there after refusals", (await call("/api/venues", { token: gone.token })).status, 200);
  check("delete with the password works", (await call(`/api/user/${gone.userId}`, { method: "DELETE", token: gone.token, body: { password: "Strong-pass9" } })).status, 200);
  check("token of a deleted account → 401", (await call("/api/venues", { token: gone.token })).status, 401);

  // ── Confirming the email (test mode: the code comes back in the answer) ──
  const ev = await registerUser("ev", { complete: false, verify: false });
  check("unconfirmed: the app's other screens are refused", (await call("/api/venues", { token: ev.token })).data.code, "email_not_verified");
  check("unconfirmed: own login record still works (app start)", (await call(`/api/login/${ev.userId}`, { token: ev.token })).status, 200);
  check("login says it's not confirmed", (await call("/api/login", { method: "POST", body: { email: ev.email, password: "Strong-pass9" } })).data.email_verified, false);
  check("sign-up sends a code (test mode shows it)", [ev.email_verified, /^\d{6}$/.test(ev.test_code ?? "")], [false, true]);
  check("not confirmed yet", (await call(`/api/login/${ev.userId}`, { token: ev.token })).data.email_verified, false);
  check("a new code right away → wait a minute", (await call("/api/me/email/send-code", { method: "POST", token: ev.token, body: {} })).data.code, "code_recently_sent");
  const wrongCode = ev.test_code === "000000" ? "111111" : "000000";
  check("wrong code → refused", (await call("/api/me/email/verify", { method: "POST", token: ev.token, body: { code: wrongCode } })).data.code, "invalid_code");
  check("right code → confirmed", (await call("/api/me/email/verify", { method: "POST", token: ev.token, body: { code: ev.test_code } })).data.email_verified, true);
  check("now shows as confirmed", (await call(`/api/login/${ev.userId}`, { token: ev.token })).data.email_verified, true);
  check("confirmed: the app works", (await call("/api/venues", { token: ev.token })).status, 200);
  check("a used code can't be used again", (await call("/api/me/email/verify", { method: "POST", token: ev.token, body: { code: ev.test_code } })).data.code, "invalid_code");
  check("already confirmed → no new code", (await call("/api/me/email/send-code", { method: "POST", token: ev.token, body: {} })).data.code, "already_verified");
  // 5 wrong tries end the code
  const ew = await registerUser("ew", { complete: false, verify: false });
  for (let i = 0; i < 5; i++) await call("/api/me/email/verify", { method: "POST", token: ew.token, body: { code: "999999" === ew.test_code ? "888888" : "999999" } });
  check("after 5 wrong tries even the right code is refused", (await call("/api/me/email/verify", { method: "POST", token: ew.token, body: { code: ew.test_code } })).data.code, "too_many_attempts");

  // ── Forgot password ──
  const fp = await registerUser("fp", { complete: false, verify: false });
  const unknown = await call("/api/password/forgot", { method: "POST", body: { email: `nobody.${runId}@test.local` } });
  check("unknown email: same answer, no code", [unknown.data.sent, unknown.data.test_code], [true, undefined]);
  const forgot = await call("/api/password/forgot", { method: "POST", body: { email: fp.email.toUpperCase() } });
  check("known email: code sent", [forgot.data.sent, /^\d{6}$/.test(forgot.data.test_code ?? "")], [true, true]);
  const resetWith = (body) => call("/api/password/reset", { method: "POST", body: { email: fp.email, ...body } });
  check("reset with a wrong code → refused", (await resetWith({ code: forgot.data.test_code === "000000" ? "111111" : "000000", password: "Brand-new-pass7" })).data.code, "invalid_code");
  check("reset to a weak password → refused", (await resetWith({ code: forgot.data.test_code, password: "weak" })).data.code, "weak_password");
  check("reset with the code works", (await resetWith({ code: forgot.data.test_code, password: "Brand-new-pass7" })).status, 200);
  check("old login token stops working", (await call("/api/venues", { token: fp.token })).status, 401);
  check("old password no longer works", (await call("/api/login", { method: "POST", body: { email: fp.email, password: "Strong-pass9" } })).status, 401);
  const afterReset = await call("/api/login", { method: "POST", body: { email: fp.email, password: "Brand-new-pass7" } });
  check("new password works", afterReset.status, 200);
  check("reset also confirms the email", (await call(`/api/login/${fp.userId}`, { token: afterReset.data.token })).data.email_verified, true);
  check("the reset code works only once", (await resetWith({ code: forgot.data.test_code, password: "Another-pass8" })).data.code, "invalid_code");

  // ── Logins renew while used ──
  const rn = await registerUser("rn", { complete: false });
  check("a fresh token isn't renewed", (await fetch(`${BASE}/api/venues`, { headers: { Authorization: `Bearer ${rn.token}` } })).headers.get("x-new-token"), null);
  // The same login, but the token made 2 days ago
  const now = Math.floor(Date.now() / 1000);
  const oldToken = signToken({ ...readToken(rn.token), iat: now - 2 * 86400, exp: now + 28 * 86400 });
  const renewed = (await fetch(`${BASE}/api/venues`, { headers: { Authorization: `Bearer ${oldToken}` } })).headers.get("x-new-token");
  check("a 2-day-old token comes back renewed", typeof renewed, "string");
  check("the renewed token lasts 30 days from now", Math.round((readToken(renewed).exp - now) / 86400), 30);
  check("the renewed token works", (await call("/api/venues", { token: renewed })).status, 200);
  check("an expired token doesn't work", (await call("/api/venues", { token: signToken({ ...readToken(rn.token), iat: now - 40 * 86400, exp: now - 86400 }) })).status, 401);
  check("logging out ends renewed tokens too", [(await call("/api/logout", { method: "POST", token: renewed })).status, (await call("/api/venues", { token: oldToken })).status], [200, 401]);

  // ── Log out ends only this phone's login, at once ──
  const lo = await registerUser("lo", { complete: false });
  const phone2 = (await call("/api/login", { method: "POST", body: { email: lo.email, password: "Strong-pass9" } })).data.token;
  for (let i = 0; i < 6; i++) {
    await call("/api/push-token", { method: "PUT", token: phone2, body: { token: `ExponentPushToken[p2-${runId}-${i}]`, platform: "android" } });
  }
  check("at most 5 push tokens per account", query(`SELECT COUNT(*) AS n FROM push_tokens WHERE user_id = ${lo.userId}`)[0].n, 5);
  await call("/api/push-token", { method: "PUT", token: lo.token, body: { token: `ExponentPushToken[lo-${runId}]`, platform: "android" } });
  check("this phone's push token saved", query(`SELECT COUNT(*) AS n FROM push_tokens WHERE token = 'ExponentPushToken[lo-${runId}]'`)[0].n, 1);
  check("log out", (await call("/api/logout", { method: "POST", token: lo.token })).status, 200);
  check("log out removes this phone's push token", query(`SELECT COUNT(*) AS n FROM push_tokens WHERE token = 'ExponentPushToken[lo-${runId}]'`)[0].n, 0);
  check("logged-out token (or a copy) stops working", (await call("/api/venues", { token: lo.token })).status, 401);
  check("the other phone stays logged in", (await call("/api/venues", { token: phone2 })).status, 200);

  // ── Rate limit: 10 logins a minute per IP ──
  const statuses = [];
  for (let i = 0; i < 12; i++) {
    statuses.push((await call("/api/login", { method: "POST", ip: "10.99.99.99", body: { email: "nobody@test.local", password: "x" } })).status);
  }
  check("11th login a minute → 429", [statuses.slice(0, 10).every((s) => s === 401), statuses[10]], [true, 429]);
  check("other IPs unaffected", (await call("/api/login", { method: "POST", ip: "10.88.88.88", body: { email: "nobody@test.local", password: "x" } })).status, 401);
};
