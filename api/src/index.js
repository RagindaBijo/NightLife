import { webPage } from "./pages";
import { emailTestMode, sendCode, redeemCode } from "./email";
import {
  HttpError,
  IMAGE_DOMAIN,
  setPublicUrl,
  COMPLETE_PROFILE_SQL,
  MOCK_PRODUCTS,
  MUSIC_GENRES,
  NOTIFICATIONS_SQL,
  NOT_BLOCKED_SQL,
  PLACE_TYPES,
  PLAN_FEATURES,
  ageFrom,
  boostActiveSince,
  boostInfo,
  cleanEventMusic,
  cleanPhotoRatio,
  cleanPreferences,
  followStatus,
  getPlan,
  hasFeature,
  isBlockedEitherWay,
  planLimits,
  usedToday,
  notificationBinds,
  json,
  limitText,
  parseId,
  parseStartsAt,
  upcomingCutoff,
  readJson,
  requireFeature,
  requireUser,
  tbilisiDay,
  toImageUrl,
  venueLimits,
} from "./shared.js";
import {
  ChatRoom,
  chatStatusFor,
  cleanUpExpiredChats,
  deleteSocialDataStatements,
  endConnectionStatements,
  handleSocial,
} from "./social.js";

// Durable Object class for live chat rooms (bound as CHAT_ROOMS in wrangler.toml)
export { ChatRoom };

/**
 * Night-Life API – Cloudflare Worker
 * Handles auth (JWT), users, venues, events, posts, and image storage (R2).
 */

// ────────────────────────────────────────────────
// JWT helpers
// ────────────────────────────────────────────────

// A login lasts this long after its last use: the server renews the token
// (at most once a day) while the app is used
const TOKEN_DAYS = 30;
const RENEW_AFTER_S = 24 * 3600;

/**
 * Creates a signed JWT (HS256).
 * Token expires TOKEN_DAYS after it's made; while used it's renewed.
 * @param {number|string} userId
 * @param {number} userType  – 1 = regular user, 2 = venue
 * @param {string} secret
 * @param {number} version   – login_data.token_version; raising it revokes older tokens
 * @param {string} [sid]      – sessions.id of this login (logging out deletes it)
 * @returns {Promise<string>} JWT string
 */
async function generateToken(userId, userType, secret, version = 0, sid) {
  // JWT header
  const header = { alg: "HS256", typ: "JWT" };

  // Payload: identity + expiry (Unix timestamp)
  const payload = {
    userId,
    userType,
    ver: version,
    sid,
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + TOKEN_DAYS * 24 * 3600,
  };

  // Base64url-encode header & payload (strip padding)
  const encodedHeader = btoa(JSON.stringify(header)).replace(/=+$/, "");
  const encodedPayload = btoa(JSON.stringify(payload)).replace(/=+$/, "");
  const data = `${encodedHeader}.${encodedPayload}`;

  // Import the secret as an HMAC key
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );

  // Sign the data
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(data),
  );

  // Base64url-encode the signature
  const encodedSignature = btoa(
    String.fromCharCode(...new Uint8Array(signature)),
  ).replace(/=+$/, "");

  return `${data}.${encodedSignature}`;
}

/**
 * Verifies a JWT and returns the payload if valid, otherwise null.
 * Checks signature and expiry.
 * @param {string} token
 * @param {string} secret
 * @returns {Promise<object|null>}
 */
/**
 * Hourly: photos uploaded more than 24 hours ago that no post, profile, venue
 * or event uses are deleted from R2. Used ones are just forgotten. Returns how
 * many were deleted. Works through at most 200 per run.
 */
async function cleanUpUploads(env) {
  // One query: the oldest waiting uploads, each marked used or not.
  // Lists (post photos, venue gallery) are comma-separated keys; instr() is
  // used because D1 refuses LIKE patterns this long.
  const { results } = await env.DB.prepare(
    `SELECT u.key,
            (EXISTS (SELECT 1 FROM posts p WHERE p.photo_id = u.key OR instr(p.photo_ids, u.key) > 0)
             OR EXISTS (SELECT 1 FROM user_profile up WHERE up.profile_photo = u.key)
             OR EXISTS (SELECT 1 FROM venue_profile vp WHERE instr(vp.photo_ids, u.key) > 0)
             OR EXISTS (SELECT 1 FROM events e WHERE e.photo_id = u.key)) AS used
     FROM uploads u
     WHERE u.created_at < ?
     ORDER BY u.created_at
     LIMIT 200`,
  )
    .bind(new Date(Date.now() - 24 * 3600 * 1000).toISOString())
    .all();
  if (results.length === 0) return 0;

  const unused = results.filter((row) => !row.used).map((row) => row.key);
  if (unused.length > 0) await env.R2.delete(unused);
  await env.DB.batch(results.map(({ key }) => env.DB.prepare("DELETE FROM uploads WHERE key = ?").bind(key)));
  return unused.length;
}

/** Starts a login session (one per phone) and returns its id. */
async function newSession(db, userId) {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await db.prepare("INSERT INTO sessions (id, user_id, created_at, last_seen_at) VALUES (?, ?, ?, ?)")
    .bind(id, userId, now, now)
    .run();
  return id;
}

async function verifyToken(token, secret) {
  try {
    const [encodedHeader, encodedPayload, encodedSignature] = token.split(".");
    const data = `${encodedHeader}.${encodedPayload}`;

    // Import secret for verification
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    );

    // Decode signature and verify
    const signature = Uint8Array.from(atob(encodedSignature), (c) =>
      c.charCodeAt(0),
    );
    const isValid = await crypto.subtle.verify(
      "HMAC",
      key,
      signature,
      new TextEncoder().encode(data),
    );

    if (!isValid) return null;

    // Parse payload and check expiry
    const payload = JSON.parse(atob(encodedPayload));
    if (payload.exp < Math.floor(Date.now() / 1000)) return null;

    return payload;
  } catch {
    return null; // Any error → treat as invalid
  }
}

// ────────────────────────────────────────────────
// Password hashing (PBKDF2-SHA256)
// ────────────────────────────────────────────────

const PBKDF2_ITERATIONS = 100000; // Maximum allowed by Workers

function bytesToBase64(bytes) {
  return btoa(String.fromCharCode(...bytes));
}

function base64ToBytes(str) {
  return Uint8Array.from(atob(str), (c) => c.charCodeAt(0));
}

async function pbkdf2(password, salt, iterations) {
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    keyMaterial,
    256,
  );
  return new Uint8Array(bits);
}

/**
 * Hashes a password with a random salt.
 * @param {string} password
 * @returns {Promise<string>} "pbkdf2$<iterations>$<salt>$<hash>"
 */
async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${bytesToBase64(salt)}$${bytesToBase64(hash)}`;
}

function timingSafeEqual(a, b) {
  if (a.byteLength !== b.byteLength) return false;
  return crypto.subtle.timingSafeEqual(a, b);
}

/**
 * Checks a password against its stored PBKDF2 hash.
 * (Old plain-text passwords are no longer accepted – every account is hashed.)
 * @param {string} password
 * @param {string} stored
 * @returns {Promise<boolean>}
 */
async function verifyPassword(password, stored) {
  if (typeof stored !== "string" || !stored.startsWith("pbkdf2$")) return false;

  const [, iterations, saltB64, hashB64] = stored.split("$");
  const expected = base64ToBytes(hashB64);
  const actual = await pbkdf2(
    password,
    base64ToBytes(saltB64),
    parseInt(iterations),
  );
  return timingSafeEqual(actual, expected);
}

// ────────────────────────────────────────────────
// Sign-up validation (the app checks the same rules while typing)
// ────────────────────────────────────────────────

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// 3–30 letters, numbers, dots or underscores; compared case-insensitively
const USERNAME_RE = /^[A-Za-z0-9._]{3,30}$/;

const normalizeEmail = (email) =>
  typeof email === "string" ? email.trim().toLowerCase() : "";

/** Returns the missing password rules (empty array = strong enough). */
function passwordProblems(password) {
  if (typeof password !== "string") return ["length"];
  const problems = [];
  if (password.length < 9) problems.push("length");
  if (!/[A-Z]/.test(password)) problems.push("uppercase");
  if (!/[0-9]/.test(password)) problems.push("number");
  if (!/[^A-Za-z0-9]/.test(password)) problems.push("symbol");
  return problems;
}

const MIN_AGE = 13; // the app is 13+ (Discover and chat will be 18+)

// What people can report, and why (the app shows a translated label for each)
const REPORT_REASONS = ["fake_account", "sexual_content", "other"];

// Written venue reviews: long enough to say something real (characters).
// Keep in sync with REVIEW_MIN / REVIEW_MAX in the app (components/ReviewSheet.js).
const REVIEW_MIN = 200;
const REVIEW_MAX = 2000;
const REPORT_TARGETS = ["user", "post", "venue"];

/** True if a user or venue already uses this username (any letter case). */
async function isUsernameTaken(db, username, exceptId = null) {
  const row = await db
    .prepare(
      `SELECT id FROM user_profile WHERE username = ? COLLATE NOCASE AND id IS NOT ?
       UNION ALL
       SELECT id FROM venue_profile WHERE username = ? COLLATE NOCASE AND id IS NOT ?
       LIMIT 1`,
    )
    .bind(username, exceptId, username, exceptId)
    .first();
  return !!row;
}

/**
 * Checks a username for profile updates. Throws HttpError with a code the
 * app can translate.
 */
async function checkUsername(db, username, exceptId = null) {
  if (typeof username !== "string" || !USERNAME_RE.test(username)) {
    throw new HttpError(400, "Invalid username", "invalid_username");
  }
  if (await isUsernameTaken(db, username, exceptId)) {
    throw new HttpError(409, "Username is already taken", "username_taken");
  }
}

// ────────────────────────────────────────────────
// Image helpers
// ────────────────────────────────────────────────

// R2 folders that belong to a given user / venue / event
const userImagePrefix = (userId) => `night-life-images/users/${userId}/`;
const venueImagePrefix = (userId) => `venues/${userId}/`;
const eventTempPrefix = (userId) => `events/temp/${userId}/`;
const eventImagePrefix = (eventId) => `events/${eventId}/`;

function isKeyIn(key, prefix) {
  return typeof key === "string" && key.startsWith(prefix);
}

/**
 * Full URL or key from a client → stored key.
 */
function toImageKey(value) {
  if (typeof value !== "string") return value;
  const prefix = `${IMAGE_DOMAIN}/`;
  return value.startsWith(prefix) ? value.slice(prefix.length) : value;
}

/** 7 days ago in the posts table's date format ("YYYY-MM-DD HH:MM:SS", UTC). */
const weekAgoSql = () => new Date(Date.now() - 7 * 86400000).toISOString().replace("T", " ").slice(0, 19);

/**
 * Comma-separated string or array → array of trimmed, non-empty strings.
 */
// Photos one post can have
const POST_PHOTOS_MAX = 3;

function splitList(value) {
  const items = Array.isArray(value) ? value : String(value ?? "").split(",");
  return items.map((item) => String(item).trim()).filter(Boolean);
}

// Accepted upload types → stored content type + file extension
const ALLOWED_IMAGE_TYPES = {
  "image/jpeg": { contentType: "image/jpeg", extension: "jpg" },
  "image/jpg": { contentType: "image/jpeg", extension: "jpg" }, // non-standard, sent by some clients
  "image/png": { contentType: "image/png", extension: "png" },
  "image/webp": { contentType: "image/webp", extension: "webp" },
  "image/heic": { contentType: "image/heic", extension: "heic" },
  "image/heif": { contentType: "image/heif", extension: "heif" },
};
const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB per file

/**
 * Checks a file's first bytes, so a file is really the image type the phone
 * says it is (the declared type alone can be anything).
 */
async function looksLikeImage(file, contentType) {
  const b = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const ascii = (from, to) => String.fromCharCode(...b.slice(from, to));
  switch (contentType) {
    case "image/jpeg":
      return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    case "image/png":
      return [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v);
    case "image/webp":
      return ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP";
    case "image/heic":
    case "image/heif":
      // ISO media file: "ftyp" then a HEIF brand
      return ascii(4, 8) === "ftyp" && ["heic", "heix", "hevc", "hevx", "mif1", "msf1", "heim", "heis"].includes(ascii(8, 12));
    default:
      return false;
  }
}
const MAX_FILES_PER_UPLOAD = 3; // the most one post can have
// Uploads not used yet (by a post, profile, venue or event) one account may
// have in 24 hours; the hourly clean-up deletes unused ones after that
const MAX_PENDING_UPLOADS = 30;

/**
 * Deletes every R2 object under a prefix.
 * @param {R2Bucket} bucket
 * @param {string} prefix
 */
async function deleteR2Prefix(bucket, prefix) {
  let cursor;
  do {
    const listed = await bucket.list({ prefix, cursor });
    const keys = listed.objects.map((object) => object.key);
    if (keys.length > 0) {
      await bucket.delete(keys);
    }
    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor);
}

// ────────────────────────────────────────────────
// Venue types & ratings
// ────────────────────────────────────────────────

// Styles a venue can pick (several per venue); these keys are stored in venue_types
const VENUE_TYPES = [
  "nightclub",
  "disco",
  "techno",
  "hip_hop",
  "jazz",
  "rock",
  "live_music",
  "karaoke",
  "bar",
  "pub",
  "lounge",
  "cocktail_bar",
  "wine_bar",
  "rooftop",
  "beach_bar",
  "restaurant_bar",
];

// Extra columns for venue queries (the venue table must be aliased as v)
// Feedback categories the app can send
const FEEDBACK_CATEGORIES = ["bug", "idea", "venue", "other"];
const FEEDBACK_MAX_LENGTH = 2000;

const VENUE_EXTRAS_SQL = `
  (SELECT GROUP_CONCAT(t.type) FROM venue_types t WHERE t.venue_id = v.id) AS types,
  (SELECT ROUND(AVG(r.rating), 1) FROM venue_ratings r WHERE r.venue_id = v.id) AS rating_avg,
  (SELECT COUNT(*) FROM venue_ratings r WHERE r.venue_id = v.id) AS rating_count`;

// ── Bot check at sign-up (Cloudflare Turnstile) ──

/**
 * The small page the app shows in a web view on the register screen: it runs
 * the Turnstile widget and hands the result to the app (postMessage).
 * TURNSTILE_SITE_KEY is public (wrangler.toml [vars]).
 */
function turnstilePage(siteKey) {
  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>html,body{margin:0;background:transparent;display:flex;justify-content:center}</style>
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>
</head>
<body>
<div class="cf-turnstile"
  data-sitekey="${siteKey}"
  data-theme="dark"
  data-size="flexible"
  data-appearance="interaction-only"
  data-language="auto"
  data-callback="onToken"
  data-expired-callback="onExpired"
  data-error-callback="onError"
  data-before-interactive-callback="onNeedsClick"
  data-after-interactive-callback="onClickDone"></div>
<script>
  function send(message) {
    if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(message));
  }
  function onToken(token) { send({ type: "token", token: token }); }
  function onExpired() { send({ type: "expired" }); }
  function onError() { send({ type: "error" }); }
  // Cloudflare wants a click: the app makes the widget visible for it
  function onNeedsClick() { send({ type: "interactive", on: true }); }
  function onClickDone() { send({ type: "interactive", on: false }); }
</script>
</body>
</html>`;
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/**
 * Asks Cloudflare whether a Turnstile token is real. Without TURNSTILE_SECRET
 * (local development and tests) the check is skipped.
 */
async function verifyTurnstile(env, token, ip) {
  if (!env.TURNSTILE_SECRET) return true;
  if (typeof token !== "string" || !token) return false;
  const form = new FormData();
  form.append("secret", env.TURNSTILE_SECRET);
  form.append("response", token);
  if (ip) form.append("remoteip", ip);
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
    const outcome = await res.json();
    return outcome.success === true;
  } catch (err) {
    console.error("Turnstile check failed:", err.message);
    return false;
  }
}

function formatVenue(venue) {
  return {
    ...venue,
    photo_ids: splitList(venue.photo_ids).map(toImageUrl),
    types: splitList(venue.types),
    rating_avg: venue.rating_avg ?? null,
    rating_count: venue.rating_count ?? 0,
    is_favorite: !!venue.is_favorite,
  };
}

// ────────────────────────────────────────────────
// Main Worker entry point
// ────────────────────────────────────────────────

// Renewed login tokens, handed back on the response (see `fetch` below)
const renewedTokens = new WeakMap();

async function handleRequest(request, env, ctx) {
    const { pathname, searchParams } = new URL(request.url);
    const method = request.method;

    // Secrets / config
    const JWT_SECRET = env.JWT_SECRET;

    // ── CORS pre-flight ──────────────────────────
    if (method === "OPTIONS") {
      return new Response(null, {
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization",
        },
      });
    }

    // Refuse to run without a real secret – never fall back to a guessable one
    if (!JWT_SECRET) {
      console.error("JWT_SECRET is not configured");
      return json({ error: "Server misconfigured" }, 500);
    }

    // ── Extract & verify JWT (if present) ────────
    const authHeader = request.headers.get("Authorization");
    const token = authHeader?.startsWith("Bearer ")
      ? authHeader.slice(7)
      : null;
    let user = token ? await verifyToken(token, JWT_SECRET) : null;
    // `user` is either the decoded payload { userId, userType, ver, exp } or null

    // Revocation: the account must still exist, the token must carry its
    // current version (raised on password change), and its login session must
    // still exist (deleted on log out). Older tokens have no version (= 0) and
    // no session; they still work until they expire.
    if (user) {
      const account = await env.DB.prepare(
        `SELECT token_version, email_verified_at IS NOT NULL AS verified,
                (? IS NULL OR EXISTS (SELECT 1 FROM sessions WHERE id = ? AND user_id = login_data.id)) AS live
         FROM login_data WHERE id = ?`,
      )
        .bind(user.sid ?? null, user.sid ?? null, user.userId)
        .first();
      if (!account || account.token_version !== (user.ver ?? 0) || !account.live) user = null;
      else user.emailVerified = !!account.verified;
    }

    // An account has to confirm its email before using the app. Until then
    // only these work: confirming, logging out, reading the own login record
    // (the app checks it on start), the push token and deleting the account.
    if (user && !user.emailVerified) {
      const { pathname: path } = new URL(request.url);
      const allowed =
        path === "/api/me/email/send-code" ||
        path === "/api/me/email/verify" ||
        path === "/api/logout" ||
        path === "/api/push-token" ||
        path === `/api/login/${user.userId}` ||
        (request.method === "DELETE" && path === `/api/user/${user.userId}`);
      if (!allowed) {
        return json({ error: "Confirm your email first", code: "email_not_verified" }, 403);
      }
    }

    // Renewal: a token older than a day gets a fresh one (same login, a new
    // TOKEN_DAYS), and the session is marked as used
    if (user?.sid && Math.floor(Date.now() / 1000) - (user.iat ?? 0) > RENEW_AFTER_S) {
      renewedTokens.set(request, await generateToken(user.userId, user.userType, JWT_SECRET, user.ver ?? 0, user.sid));
      ctx.waitUntil(
        env.DB.prepare("UPDATE sessions SET last_seen_at = ? WHERE id = ?")
          .bind(new Date().toISOString(), user.sid)
          .run(),
      );
    }

    // Rate limiting: too many requests in a minute → 429 "rate_limited".
    // Skipped if the binding isn't configured (e.g. an older local setup).
    const clientIp = request.headers.get("CF-Connecting-IP") || "local";
    const rateLimit = async (limiter, key) => {
      if (!limiter) return;
      const { success } = await limiter.limit({ key });
      if (!success) throw new HttpError(429, "Too many requests, slow down", "rate_limited");
    };

    // Exact route matching: returns the regex match for this method + path, or null
    const route = (routeMethod, pattern) =>
      method === routeMethod ? pathname.match(pattern) : null;
    // PUT = add, DELETE = remove (likes, favorites, interests, follows)
    const toggleRoute = (pattern) =>
      method === "PUT" || method === "DELETE" ? pathname.match(pattern) : null;

    try {
      let match;

      // ════════════════════════════════════════════
      // IMAGE ROUTES (R2)
      // ════════════════════════════════════════════

      // GET /privacy, /terms, /support  – Public pages for the store listings
      // (plus /logo.png and /favicon.png), see pages.js
      // HEAD too: some link checkers only ask whether the page exists (same headers, no body)
      if (method === "GET" || method === "HEAD") {
        const page = webPage(request, pathname);
        if (page) return method === "HEAD" ? new Response(null, page) : page;
      }

      // GET /turnstile  – The bot check shown on the register screen
      if (route("GET", /^\/turnstile$/)) {
        if (!env.TURNSTILE_SITE_KEY) return json({ error: "Not found" }, 404);
        return turnstilePage(env.TURNSTILE_SITE_KEY);
      }

      // GET /images/:key  – Serve an image from R2
      if ((match = route("GET", /^\/images\/(.+)$/))) {
        const object = await env.R2.get(match[1]);
        if (!object) return json({ error: "Image not found" }, 404);

        return new Response(object.body, {
          status: 200,
          headers: {
            "Content-Type": object.httpMetadata.contentType || "image/jpeg",
            "Access-Control-Allow-Origin": "*",
            // A day: deleted photos don't linger in phones' caches for long
            "Cache-Control": "public, max-age=86400",
            "X-Content-Type-Options": "nosniff",
          },
        });
      }

      // DELETE /api/delete-image/:key  – Delete image (owner only)
      if ((match = route("DELETE", /^\/api\/delete-image\/(.+)$/))) {
        requireUser(user);
        const key = toImageKey(match[1]);

        // Only allow deleting images in the caller's own folders
        let ownsKey =
          isKeyIn(key, userImagePrefix(user.userId)) ||
          isKeyIn(key, venueImagePrefix(user.userId)) ||
          isKeyIn(key, eventTempPrefix(user.userId));

        // Event images: only if the event belongs to this venue
        const eventMatch = key.match(/^events\/(\d+)\//);
        if (!ownsKey && eventMatch && user.userType === 2) {
          const event = await env.DB.prepare(
            "SELECT venue_id FROM events WHERE id = ?",
          )
            .bind(parseInt(eventMatch[1]))
            .first();
          ownsKey = !!event && Number(event.venue_id) === user.userId;
        }

        if (!ownsKey)
          return json({ error: "Unauthorized: Cannot delete image" }, 403);

        const object = await env.R2.head(key);
        if (!object) return json({ error: "Image not found" }, 404);

        await env.R2.delete(key);
        return json({ success: true, message: "Image deleted successfully" });
      }

      // POST /api/upload-image  – Upload one or more images to R2
      // Query params: ?type=user|venue|event  &eventId=...
      if (route("POST", /^\/api\/upload-image$/)) {
        requireUser(user);
        await rateLimit(env.WRITE_LIMITER, `write:${user.userId}`);

        const formData = await request.formData();
        const files = formData.getAll("file");

        if (files.length === 0)
          return json({ error: "No files uploaded" }, 400);
        if (files.length > MAX_FILES_PER_UPLOAD) {
          return json(
            { error: `Too many files (max ${MAX_FILES_PER_UPLOAD})`, code: "too_many_files", limit: MAX_FILES_PER_UPLOAD },
            400,
          );
        }

        // Validate every file before storing anything
        for (const file of files) {
          if (typeof file === "string" || !ALLOWED_IMAGE_TYPES[file.type]) {
            return json(
              { error: "Only JPEG, PNG, WebP or HEIC images are allowed", code: "file_type" },
              400,
            );
          }
          if (file.size > MAX_IMAGE_BYTES) {
            return json({ error: "Image is too large (max 10 MB)", code: "file_too_large" }, 400);
          }
          if (!(await looksLikeImage(file, ALLOWED_IMAGE_TYPES[file.type].contentType))) {
            return json({ error: "This file isn't a real image", code: "invalid_image" }, 400);
          }
        }

        const type = searchParams.get("type") || "user";
        const eventIdParam = searchParams.get("eventId");

        if (!["user", "venue", "event"].includes(type)) {
          return json({ error: "Invalid upload type" }, 400);
        }

        // Venue and event images can only be uploaded by venues
        if ((type === "venue" || type === "event") && user.userType !== 2) {
          return json({ error: "Only venues can upload this image type" }, 403);
        }

        // Uploading to an existing event requires owning that event
        let eventId = null;
        if (type === "event" && eventIdParam) {
          eventId = parseId(eventIdParam);
          const event = await env.DB.prepare(
            "SELECT venue_id FROM events WHERE id = ?",
          )
            .bind(eventId)
            .first();

          if (!event || Number(event.venue_id) !== user.userId) {
            return json({ error: "Event not found or unauthorized" }, 403);
          }
        }

        // Decide storage folder based on type
        let folder;
        if (type === "event") {
          folder = eventId
            ? eventImagePrefix(eventId)
            : eventTempPrefix(user.userId);
        } else if (type === "venue") {
          folder = venueImagePrefix(user.userId);
        } else {
          folder = userImagePrefix(user.userId);
        }

        // Storage abuse: only so many uploads waiting to be used
        const { pending } = await env.DB.prepare(
          "SELECT COUNT(*) AS pending FROM uploads WHERE user_id = ? AND created_at > ?",
        )
          .bind(user.userId, new Date(Date.now() - 24 * 3600 * 1000).toISOString())
          .first();
        if (pending + files.length > MAX_PENDING_UPLOADS) {
          throw new HttpError(429, "Too many uploads, try again later", "too_many_uploads");
        }

        const keys = [];
        const urls = [];

        for (const file of files) {
          const { contentType, extension } = ALLOWED_IMAGE_TYPES[file.type];
          const key = `${folder}${crypto.randomUUID()}.${extension}`;

          await env.R2.put(key, await file.arrayBuffer(), {
            httpMetadata: { contentType },
          });

          keys.push(key);
          urls.push(toImageUrl(key));
        }

        // Remembered until the clean-up checks they're used
        const createdAt = new Date().toISOString();
        await env.DB.batch(
          keys.map((key) =>
            env.DB.prepare("INSERT OR IGNORE INTO uploads (key, user_id, created_at) VALUES (?, ?, ?)").bind(
              key,
              user.userId,
              createdAt,
            ),
          ),
        );

        // `key` / `url` (first file) are what single-image screens read
        return json({ keys, urls, key: keys[0], url: urls[0] });
      }

      // ════════════════════════════════════════════
      // AUTH ROUTES
      // ════════════════════════════════════════════

      // GET /api/username-available?username=…  – Live check while signing up
      if (route("GET", /^\/api\/username-available$/)) {
        await rateLimit(env.SEARCH_LIMITER, `search:${clientIp}`);
        const username = (searchParams.get("username") || "").trim();
        if (!USERNAME_RE.test(username)) {
          return json({ available: false, reason: "invalid_username" });
        }
        const taken = await isUsernameTaken(env.DB, username);
        return json({ available: !taken, reason: taken ? "username_taken" : null });
      }

      // POST /api/register  – Create account + profile in one step
      // Body: { email, password, user_type, username, accepted_terms,
      //         first_name, last_name, birth_date "YYYY-MM-DD" (users) | title (venues) }
      if (route("POST", /^\/api\/register$/)) {
        await rateLimit(env.AUTH_LIMITER, `auth:${clientIp}`);
        const body = await readJson(request);
        const userType = body.user_type;
        const email = normalizeEmail(body.email);
        const username = typeof body.username === "string" ? body.username.trim() : "";
        const text = (value, max) =>
          typeof value === "string" ? value.trim().slice(0, max) : "";
        const firstName = text(body.first_name, 50);
        const lastName = text(body.last_name, 50);
        const title = text(body.title, 80);

        if (userType !== 1 && userType !== 2) {
          throw new HttpError(400, "Invalid user type", "invalid_user_type");
        }
        if (body.accepted_terms !== true) {
          throw new HttpError(400, "You must accept the Terms of Use", "terms_required");
        }
        if (!EMAIL_RE.test(email) || email.length > 254) {
          throw new HttpError(400, "Invalid email", "invalid_email");
        }
        if (passwordProblems(body.password).length > 0) {
          throw new HttpError(400, "Password is too weak", "weak_password");
        }
        // Not a bot (Cloudflare Turnstile, done on the register screen)
        if (!(await verifyTurnstile(env, body.turnstile_token, clientIp))) {
          throw new HttpError(403, "Please complete the check that you're not a robot", "bot_check_failed");
        }
        if (userType === 1 && (!firstName || !lastName)) {
          throw new HttpError(400, "Missing required fields", "missing_fields");
        }
        // Personal accounts give their date of birth (needed for 18+ features)
        let birthDate = null;
        if (userType === 1) {
          const age = ageFrom(body.birth_date);
          if (age === null || age > 120) {
            throw new HttpError(400, "Invalid date of birth", "invalid_birth_date");
          }
          if (age < MIN_AGE) {
            throw new HttpError(400, `You must be at least ${MIN_AGE}`, "too_young");
          }
          birthDate = body.birth_date;
        }
        if (userType === 2 && !title) {
          throw new HttpError(400, "Missing required fields", "missing_fields");
        }
        await checkUsername(env.DB, username);

        const emailTaken = await env.DB.prepare(
          "SELECT id FROM login_data WHERE lower(email) = ?",
        )
          .bind(email)
          .first();
        if (emailTaken) {
          throw new HttpError(409, "Email already exists", "email_taken");
        }

        // One transaction: the login row (its profile row is created by a DB
        // trigger) and the profile details. If any part fails, nothing is saved.
        const now = new Date().toISOString();
        const passwordHash = await hashPassword(body.password);
        const profileUpdate =
          userType === 1
            ? env.DB.prepare(
                `UPDATE user_profile SET username = ?, first_name = ?, last_name = ?, update_date = ?
                 WHERE id = (SELECT id FROM login_data WHERE email = ?)`,
              ).bind(username, firstName, lastName, now, email)
            : env.DB.prepare(
                `UPDATE venue_profile SET username = ?, title = ?, update_date = ?
                 WHERE id = (SELECT id FROM login_data WHERE email = ?)`,
              ).bind(username, title, now, email);

        let inserted;
        try {
          [inserted] = await env.DB.batch([
            env.DB.prepare(
              `INSERT INTO login_data (email, password, user_type, create_date, terms_accepted_at, birth_date)
               VALUES (?, ?, ?, ?, ?, ?)`,
            ).bind(email, passwordHash, userType, now, now, birthDate),
            profileUpdate,
          ]);
        } catch (err) {
          // Two sign-ups racing for the same email / username hit the unique indexes
          if (/UNIQUE/i.test(String(err?.message))) {
            const code = /email/i.test(err.message) ? "email_taken" : "username_taken";
            throw new HttpError(409, "Already taken", code);
          }
          throw err;
        }

        const userId = inserted.meta.last_row_id;
        const token = await generateToken(userId, userType, JWT_SECRET, 0, await newSession(env.DB, userId));

        // A code to confirm the email. The account works fully without it.
        let code = {};
        try {
          code = await sendCode(env, { userId, email, purpose: "verify", language: body.language });
        } catch (err) {
          console.error("Sign-up code not sent:", err.message);
        }

        return json({ token, userId, userType, email_verified: false, test_code: code.test_code });
      }

      // POST /api/login  – Authenticate and return JWT
      if (route("POST", /^\/api\/login$/)) {
        await rateLimit(env.AUTH_LIMITER, `auth:${clientIp}`);
        const body = await readJson(request);
        const email = normalizeEmail(body.email);
        const password = body.password;

        if (!email || !password) {
          return json({ error: "Missing required fields" }, 400);
        }

        // Emails are stored lower-case now; lower() also matches older accounts
        const account = await env.DB.prepare(
          "SELECT id, password, user_type, token_version, email_verified_at FROM login_data WHERE lower(email) = ?",
        )
          .bind(email)
          .first();

        if (!account || !(await verifyPassword(password, account.password))) {
          return json({ error: "Invalid credentials" }, 401);
        }

        const token = await generateToken(
          account.id,
          account.user_type,
          JWT_SECRET,
          account.token_version,
          await newSession(env.DB, account.id),
        );

        return json({ token, userId: account.id, userType: account.user_type, email_verified: !!account.email_verified_at });
      }

      // POST /api/me/email/send-code  { language }  – A (new) code to confirm the email
      // Answer: { sent, test_code? }  (test_code only in test mode)
      if (route("POST", /^\/api\/me\/email\/send-code$/)) {
        requireUser(user);
        await rateLimit(env.AUTH_LIMITER, `auth:${clientIp}`);
        const account = await env.DB.prepare("SELECT email, email_verified_at FROM login_data WHERE id = ?")
          .bind(user.userId)
          .first();
        if (!account) return json({ error: "Not found" }, 404);
        if (account.email_verified_at) throw new HttpError(409, "Your email is already confirmed", "already_verified");
        const { language } = await request.json().catch(() => ({}));
        return json(await sendCode(env, { userId: user.userId, email: account.email, purpose: "verify", language }));
      }

      // POST /api/me/email/verify  { code }  – Confirms the email with the code
      if (route("POST", /^\/api\/me\/email\/verify$/)) {
        requireUser(user);
        await rateLimit(env.AUTH_LIMITER, `auth:${clientIp}`);
        const { code } = await readJson(request);
        await redeemCode(env, { userId: user.userId, purpose: "verify", code });
        await env.DB.prepare("UPDATE login_data SET email_verified_at = ? WHERE id = ?")
          .bind(new Date().toISOString(), user.userId)
          .run();
        return json({ email_verified: true });
      }

      // POST /api/password/forgot  { email, language }  – Emails a code to reset the password.
      // Always answers { sent: true }, so it never tells whether an email has an account
      // (test mode also returns test_code when the account exists).
      if (route("POST", /^\/api\/password\/forgot$/)) {
        await rateLimit(env.AUTH_LIMITER, `auth:${clientIp}`);
        const body = await readJson(request);
        const email = normalizeEmail(body.email);
        const account = email
          ? await env.DB.prepare("SELECT id, email FROM login_data WHERE lower(email) = ?").bind(email).first()
          : null;
        if (!account) return json({ sent: true });
        try {
          const code = await sendCode(env, { userId: account.id, email: account.email, purpose: "reset", language: body.language });
          return json({ sent: true, test_code: code.test_code });
        } catch (err) {
          if (err.code === "code_recently_sent") throw err;
          console.error("Reset code not sent:", err.message);
          return json({ sent: true });
        }
      }

      // POST /api/password/reset  { email, code, password }  – Sets a new password with the
      // emailed code. Every phone is logged out; the user then logs in with the new password.
      if (route("POST", /^\/api\/password\/reset$/)) {
        await rateLimit(env.AUTH_LIMITER, `auth:${clientIp}`);
        const body = await readJson(request);
        const email = normalizeEmail(body.email);
        const account = email
          ? await env.DB.prepare("SELECT id FROM login_data WHERE lower(email) = ?").bind(email).first()
          : null;
        if (!account) throw new HttpError(400, "The code is wrong or has expired", "invalid_code");
        if (passwordProblems(body.password).length > 0) {
          throw new HttpError(400, "Password is too weak", "weak_password");
        }
        await redeemCode(env, { userId: account.id, purpose: "reset", code: body.code });
        const now = new Date().toISOString();
        await env.DB.batch([
          // The code proved the inbox is theirs, so the email counts as confirmed too
          env.DB.prepare(
            `UPDATE login_data SET password = ?, token_version = token_version + 1,
               email_verified_at = COALESCE(email_verified_at, ?), update_date = ? WHERE id = ?`,
          ).bind(await hashPassword(body.password), now, now, account.id),
          env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(account.id),
          env.DB.prepare("DELETE FROM push_tokens WHERE user_id = ?").bind(account.id),
        ]);
        return json({ success: true });
      }

      // POST /api/logout  – Ends this phone's login: its token stops working at
      // once (even a copy), and the phone stops getting push notifications
      if (route("POST", /^\/api\/logout$/)) {
        requireUser(user);
        if (user.sid) {
          await env.DB.batch([
            env.DB.prepare("DELETE FROM push_tokens WHERE session_id = ?").bind(user.sid),
            env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(user.sid),
          ]);
        }
        return json({ success: true });
      }

      // GET /api/login/:id  – Get own login record (no password)
      if ((match = route("GET", /^\/api\/login\/([^/]+)$/))) {
        requireUser(user);
        const id = parseId(match[1]);

        // Login records (email etc.) are private – only the owner may read them
        if (id !== user.userId) return json({ error: "Forbidden" }, 403);

        const record = await env.DB.prepare(
          "SELECT id, email, user_type, last_active, create_date, update_date, email_verified_at FROM login_data WHERE id = ?",
        )
          .bind(id)
          .first();

        if (!record) return json({ error: "Not found" }, 404);
        const { email_verified_at, ...rest } = record;
        return json({ ...rest, email_verified: !!email_verified_at, email_test_mode: emailTestMode(env) });
      }

      // PUT /api/login/:id  – Update own password / last_active
      // Body: { password, current_password } or { last_active }
      if ((match = route("PUT", /^\/api\/login\/([^/]+)$/))) {
        requireUser(user);
        const id = parseId(match[1]);

        // Only the owner may change their own login record
        if (id !== user.userId) return json({ error: "Forbidden" }, 403);

        const { password, current_password, last_active } = await readJson(request);

        const updates = [];
        const values = [];

        if (password) {
          // A stolen token alone must not be enough to take over the account
          const account = await env.DB.prepare(
            "SELECT password FROM login_data WHERE id = ?",
          )
            .bind(id)
            .first();
          if (!account || !(await verifyPassword(current_password ?? "", account.password))) {
            throw new HttpError(403, "Current password is wrong", "wrong_password");
          }
          if (passwordProblems(password).length > 0) {
            throw new HttpError(400, "Password is too weak", "weak_password");
          }
          updates.push("password = ?");
          values.push(await hashPassword(password));
          // Log out every other device
          updates.push("token_version = token_version + 1");
        }
        if (last_active) {
          updates.push("last_active = ?");
          values.push(last_active);
        }

        if (updates.length === 0)
          return json({ error: "No fields to update" }, 400);

        values.push(new Date().toISOString(), id);

        await env.DB.prepare(
          `UPDATE login_data SET ${updates.join(", ")}, update_date = ? WHERE id = ?`,
        )
          .bind(...values)
          .run();

        if (password) {
          // A fresh token so this device stays logged in
          const { token_version } = await env.DB.prepare(
            "SELECT token_version FROM login_data WHERE id = ?",
          )
            .bind(id)
            .first();
          // Every other phone's session ends; this phone gets a new one
          await env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id).run();
          const token = await generateToken(id, user.userType, JWT_SECRET, token_version, await newSession(env.DB, id));
          return json({ success: true, token });
        }
        return json({ success: true });
      }

      // ════════════════════════════════════════════
      // USER ROUTES
      // ════════════════════════════════════════════

      // GET /api/user/:id  – User profile (private lists only for the owner)
      if ((match = route("GET", /^\/api\/user\/([^/]+)$/))) {
        requireUser(user);
        const id = parseId(match[1]);

        // Explicit columns – never return email or password
        const profile = await env.DB.prepare(
          `SELECT id, username, user_type, first_name, last_name, profile_photo,
                  ticket_ids, bio_text, is_hidden, create_date, update_date,
                  ${COMPLETE_PROFILE_SQL("user_profile")} AS complete,
                  (SELECT GROUP_CONCAT(genre) FROM user_music WHERE user_id = user_profile.id) AS music,
                  (SELECT GROUP_CONCAT(type) FROM user_venue_types WHERE user_id = user_profile.id) AS venue_types
           FROM user_profile WHERE id = ?`,
        )
          .bind(id)
          .first();

        if (!profile) return json({ error: "Not found" }, 404);
        // Until photo, names and username are set, nobody else can see the profile
        if (id !== user.userId && !profile.complete) {
          return json({ error: "Not found" }, 404);
        }

        // Someone who blocked you looks like they don't exist
        const block = await env.DB.prepare(
          `SELECT
             EXISTS (SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?) AS blocked_by_me,
             EXISTS (SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?) AS blocked_me`,
        )
          .bind(user.userId, id, id, user.userId)
          .first();
        if (block.blocked_me) return json({ error: "Not found" }, 404);

        const counts = await env.DB.prepare(
          `SELECT
             (SELECT COUNT(*) FROM follows WHERE following_id = ?) AS followers_count,
             (SELECT COUNT(*) FROM follows WHERE follower_id = ?)  AS following_count,
             (SELECT COUNT(*) FROM posts   WHERE user_id = ?)      AS posts_count,
             EXISTS (SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?) AS is_following,
             EXISTS (SELECT 1 FROM follow_requests WHERE requester_id = ? AND target_id = ?) AS is_requested,
             EXISTS (SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?) AS follows_you,
             EXISTS (SELECT 1 FROM follow_requests WHERE requester_id = ? AND target_id = ?) AS requested_you`,
        )
          .bind(id, id, id, user.userId, id, user.userId, id, id, user.userId, id, user.userId)
          .first();

        const { ticket_ids, is_hidden, complete, music, venue_types, ...publicProfile } = profile;
        const { plan: profilePlan } = await getPlan(env.DB, id);
        const result = {
          ...publicProfile,
          is_plus: profilePlan === "plus", // Plus badge on the profile
          profile_photo: toImageUrl(profile.profile_photo),
          followers_count: counts.followers_count,
          following_count: counts.following_count,
          posts_count: counts.posts_count,
          is_following: !!counts.is_following,
          // "following" | "requested" (waiting for them to accept) | "none"
          follow_status: followStatus(counts.is_following, counts.is_requested),
          follows_you: !!counts.follows_you, // → "Follow back"
          requested_you: !!counts.requested_you, // they asked to follow you
          is_blocked: !!block.blocked_by_me,
          music: splitList(music),
          venue_types: splitList(venue_types),
        };

        // Favorites, interests and tickets are private
        if (id === user.userId) {
          const [favorites, interests] = await env.DB.batch([
            env.DB.prepare(
              "SELECT venue_id FROM venue_favorites WHERE user_id = ?",
            ).bind(id),
            env.DB.prepare(
              "SELECT event_id FROM event_interests WHERE user_id = ?",
            ).bind(id),
          ]);
          result.favorite_ids = favorites.results.map((row) => row.venue_id);
          result.interested_ids = interests.results.map((row) => row.event_id);
          result.ticket_ids = splitList(ticket_ids);
          result.is_hidden = !!is_hidden;
          result.profile_complete = !!complete;
        } else {
          Object.assign(result, await chatStatusFor(env.DB, user.userId, id));
        }

        return json(result);
      }

      // PUT /api/user/:id  – Update own user profile (regular users only)
      if ((match = route("PUT", /^\/api\/user\/([^/]+)$/))) {
        requireUser(user);
        await rateLimit(env.WRITE_LIMITER, `write:${user.userId}`); // 30 a minute against scripts
        const userId = parseId(match[1]);

        // Must be the owner and a regular user (type 1)
        if (user.userId !== userId || user.userType !== 1) {
          return json({ error: "Forbidden" }, 403);
        }

        const body = await readJson(request);

        // Build dynamic UPDATE statement from provided fields.
        // Follows / favorites / interests have their own endpoints.
        const updates = [];
        const values = [];

        // Image key must point to the user's own folder (or be empty to clear)
        if ("profile_photo" in body) {
          const profilePhoto = toImageKey(body.profile_photo);
          if (profilePhoto && !isKeyIn(profilePhoto, userImagePrefix(userId))) {
            return json({ error: "Invalid profile_photo" }, 400);
          }
          updates.push("profile_photo = ?");
          values.push(profilePhoto || null);
        }

        if ("username" in body) {
          const username = String(body.username ?? "").trim();
          await checkUsername(env.DB, username, userId); // unique, valid format
          updates.push("username = ?");
          values.push(username);
        }
        if ("first_name" in body) {
          updates.push("first_name = ?");
          values.push(limitText(body.first_name, 50, "first_name"));
        }
        if ("last_name" in body) {
          updates.push("last_name = ?");
          values.push(limitText(body.last_name, 50, "last_name"));
        }
        if ("ticket_ids" in body) {
          updates.push("ticket_ids = ?");
          values.push(body.ticket_ids);
        }
        if ("bio_text" in body) {
          updates.push("bio_text = ?");
          values.push(limitText(body.bio_text, 300, "bio_text"));
        }
        // Music styles and kinds of places (3–10 each), saved below in one batch
        const music = "music" in body ? cleanPreferences(body.music, MUSIC_GENRES, "music") : null;
        const venueTypes =
          "venue_types" in body ? cleanPreferences(body.venue_types, PLACE_TYPES, "venue types") : null;

        // Hidden = not shown in Discover or people search
        if ("is_hidden" in body) {
          if (typeof body.is_hidden !== "boolean") {
            return json({ error: "is_hidden must be true or false" }, 400);
          }
          updates.push("is_hidden = ?");
          values.push(body.is_hidden ? 1 : 0);
        }

        if (updates.length === 0 && !music && !venueTypes)
          return json({ error: "No fields to update" }, 400);

        values.push(new Date().toISOString(), userId); // update_date + WHERE id

        const [result] = await env.DB.batch([
          env.DB.prepare(
            `UPDATE user_profile SET ${[...updates, "update_date = ?"].join(", ")} WHERE id = ?`,
          ).bind(...values),
          ...(music
            ? [
                env.DB.prepare("DELETE FROM user_music WHERE user_id = ?").bind(userId),
                ...music.map((genre) =>
                  env.DB.prepare("INSERT INTO user_music (user_id, genre) VALUES (?, ?)").bind(userId, genre),
                ),
              ]
            : []),
          ...(venueTypes
            ? [
                env.DB.prepare("DELETE FROM user_venue_types WHERE user_id = ?").bind(userId),
                ...venueTypes.map((type) =>
                  env.DB.prepare("INSERT INTO user_venue_types (user_id, type) VALUES (?, ?)").bind(userId, type),
                ),
              ]
            : []),
        ]);

        if (result.meta.changes === 0)
          return json({ error: "User profile not found" }, 404);

        return json({ success: true, message: "User profile updated" });
      }

      // DELETE /api/user/:id  – Delete own account (user or venue)
      if ((match = route("DELETE", /^\/api\/user\/([^/]+)$/))) {
        requireUser(user);
        const userId = parseId(match[1]);

        // Can only delete yourself
        if (user.userId !== userId) {
          return json(
            { error: "Unauthorized: Cannot delete another user's account" },
            403,
          );
        }

        const account = await env.DB.prepare(
          "SELECT id, password FROM login_data WHERE id = ?",
        )
          .bind(userId)
          .first();

        if (!account) return json({ error: "User not found" }, 404);

        // A stolen token or an unlocked phone alone must not be enough
        await rateLimit(env.AUTH_LIMITER, `auth:${clientIp}`);
        // No body at all counts as no password
        const { password } = await request.json().catch(() => ({}));
        if (!(await verifyPassword(typeof password === "string" ? password : "", account.password))) {
          throw new HttpError(403, "Password is wrong", "wrong_password");
        }

        // Collect the venue's events so their image folders can be removed too
        const { results: ownedEvents } = await env.DB.prepare(
          "SELECT id FROM events WHERE venue_id = ?",
        )
          .bind(userId)
          .all();

        // Remove all of the account's rows in one transaction
        await env.DB.batch([
          env.DB.prepare(
            "DELETE FROM post_likes WHERE user_id = ? OR post_id IN (SELECT id FROM posts WHERE user_id = ?)",
          ).bind(userId, userId),
          env.DB.prepare(
            "DELETE FROM event_interests WHERE user_id = ? OR event_id IN (SELECT id FROM events WHERE venue_id = ?)",
          ).bind(userId, userId),
          env.DB.prepare(
            "DELETE FROM event_music WHERE event_id IN (SELECT id FROM events WHERE venue_id = ?)",
          ).bind(userId),
          env.DB.prepare(
            "DELETE FROM venue_favorites WHERE user_id = ? OR venue_id = ?",
          ).bind(userId, userId),
          env.DB.prepare(
            "DELETE FROM venue_views WHERE viewer_id = ? OR venue_id = ?",
          ).bind(userId, userId),
          env.DB.prepare("DELETE FROM user_music WHERE user_id = ?").bind(userId),
          env.DB.prepare("DELETE FROM user_venue_types WHERE user_id = ?").bind(userId),
          env.DB.prepare(
            "DELETE FROM follows WHERE follower_id = ? OR following_id = ?",
          ).bind(userId, userId),
          env.DB.prepare(
            "DELETE FROM follow_requests WHERE requester_id = ? OR target_id = ?",
          ).bind(userId, userId),
          env.DB.prepare(
            "DELETE FROM venue_ratings WHERE user_id = ? OR venue_id = ?",
          ).bind(userId, userId),
          env.DB.prepare(
            "DELETE FROM venue_reviews WHERE user_id = ? OR venue_id = ?",
          ).bind(userId, userId),
          env.DB.prepare("DELETE FROM subscriptions WHERE user_id = ?").bind(userId),
          env.DB.prepare("DELETE FROM usage_log WHERE user_id = ?").bind(userId),
          env.DB.prepare("DELETE FROM venue_boosts WHERE venue_id = ?").bind(userId),
          env.DB.prepare("DELETE FROM venue_types WHERE venue_id = ?").bind(
            userId,
          ),
          // Feedback and reports are kept, just no longer linked to the account
          env.DB.prepare(
            "UPDATE feedback SET user_id = NULL WHERE user_id = ?",
          ).bind(userId),
          env.DB.prepare(
            "UPDATE reports SET reporter_id = NULL WHERE reporter_id = ?",
          ).bind(userId),
          env.DB.prepare(
            "DELETE FROM blocks WHERE blocker_id = ? OR blocked_id = ?",
          ).bind(userId, userId),
          ...deleteSocialDataStatements(env.DB, userId),
          env.DB.prepare("DELETE FROM posts WHERE user_id = ?").bind(userId),
          env.DB.prepare("DELETE FROM events WHERE venue_id = ?").bind(userId),
          env.DB.prepare("DELETE FROM user_profile WHERE id = ?").bind(userId),
          env.DB.prepare("DELETE FROM venue_profile WHERE id = ?").bind(userId),
          env.DB.prepare("DELETE FROM login_data WHERE id = ?").bind(userId),
        ]);

        // Remove the account's images (best effort – the account is already gone)
        try {
          const prefixes = [
            userImagePrefix(userId),
            venueImagePrefix(userId),
            eventTempPrefix(userId),
            ...ownedEvents.map((event) => eventImagePrefix(event.id)),
          ];
          for (const prefix of prefixes) {
            await deleteR2Prefix(env.R2, prefix);
          }
        } catch (err) {
          console.error("Delete account images error:", err);
        }

        return json({ success: true, message: "Account deleted successfully" });
      }

      // GET /api/users/search?q=…  – Find people by username or name (2+ characters)
      if (route("GET", /^\/api\/users\/search$/)) {
        requireUser(user);
        await rateLimit(env.SEARCH_LIMITER, `search:${user.userId}`);
        const query = (searchParams.get("q") || "").trim().slice(0, 50);
        if (query.length < 2) return json([]);

        // Escape LIKE wildcards so "%" or "_" are matched literally
        const like = `%${query.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
        const prefix = `${query.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
        const { results } = await env.DB.prepare(
          `SELECT up.id, up.username, up.first_name, up.last_name, up.profile_photo,
                  EXISTS (SELECT 1 FROM follows f
                          WHERE f.follower_id = ? AND f.following_id = up.id) AS is_following
           FROM user_profile up
           WHERE up.id != ?
             AND up.username IS NOT NULL
             AND up.is_hidden = 0
             AND ${COMPLETE_PROFILE_SQL("up")}
             AND ${NOT_BLOCKED_SQL("up.id")}
             AND (up.username LIKE ? ESCAPE '\\'
                  OR up.first_name LIKE ? ESCAPE '\\'
                  OR up.last_name LIKE ? ESCAPE '\\'
                  OR (up.first_name || ' ' || up.last_name) LIKE ? ESCAPE '\\')
           -- Usernames starting with the query first, then alphabetical
           ORDER BY (up.username LIKE ? ESCAPE '\\') DESC, up.username COLLATE NOCASE
           LIMIT 20`,
        )
          .bind(user.userId, user.userId, user.userId, user.userId, like, like, like, like, prefix)
          .all();

        return json(
          results.map((row) => ({
            ...row,
            profile_photo: toImageUrl(row.profile_photo),
            is_following: !!row.is_following,
          })),
        );
      }

      // PUT / DELETE /api/users/:id/block  – Block / unblock someone
      // Blocking also removes follows in both directions.
      if ((match = toggleRoute(/^\/api\/users\/([^/]+)\/block$/))) {
        requireUser(user);
        const targetId = parseId(match[1]);
        if (targetId === user.userId) {
          return json({ error: "You cannot block yourself" }, 400);
        }
        const target = await env.DB.prepare("SELECT id FROM login_data WHERE id = ?")
          .bind(targetId)
          .first();
        if (!target) return json({ error: "User not found" }, 404);
        await rateLimit(env.WRITE_LIMITER, `write:${user.userId}`);

        if (method === "PUT") {
          await env.DB.batch([
            env.DB.prepare(
              "INSERT OR IGNORE INTO blocks (blocker_id, blocked_id) VALUES (?, ?)",
            ).bind(user.userId, targetId),
            env.DB.prepare(
              "DELETE FROM follows WHERE (follower_id = ? AND following_id = ?) OR (follower_id = ? AND following_id = ?)",
            ).bind(user.userId, targetId, targetId, user.userId),
            env.DB.prepare(
              "DELETE FROM follow_requests WHERE (requester_id = ? AND target_id = ?) OR (requester_id = ? AND target_id = ?)",
            ).bind(user.userId, targetId, targetId, user.userId),
            ...endConnectionStatements(env.DB, user.userId, targetId),
          ]);
        } else {
          await env.DB.prepare("DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?")
            .bind(user.userId, targetId)
            .run();
        }
        return json({ is_blocked: method === "PUT" });
      }

      // GET /api/blocks  – People you have blocked (to unblock them in Settings)
      if (route("GET", /^\/api\/blocks$/)) {
        requireUser(user);
        const { results } = await env.DB.prepare(
          `SELECT b.blocked_id AS id,
                  COALESCE(up.username, vp.username) AS username,
                  up.first_name, up.last_name,
                  COALESCE(up.profile_photo, NULL) AS profile_photo,
                  b.create_date
           FROM blocks b
           LEFT JOIN user_profile up ON up.id = b.blocked_id
           LEFT JOIN venue_profile vp ON vp.id = b.blocked_id
           WHERE b.blocker_id = ?
           ORDER BY b.create_date DESC`,
        )
          .bind(user.userId)
          .all();
        return json(results.map((row) => ({ ...row, profile_photo: toImageUrl(row.profile_photo) })));
      }

      // POST /api/reports  – Report a user, post or venue
      // Body: { target_type: "user"|"post"|"venue", target_id, reason, details? }
      if (route("POST", /^\/api\/reports$/)) {
        requireUser(user);
        await rateLimit(env.WRITE_LIMITER, `write:${user.userId}`);
        const body = await readJson(request);
        const targetType = body.target_type;
        const targetId = parseId(body.target_id);
        if (!REPORT_TARGETS.includes(targetType)) {
          return json({ error: "Invalid target_type" }, 400);
        }
        if (!REPORT_REASONS.includes(body.reason)) {
          throw new HttpError(400, "Invalid reason", "invalid_reason");
        }
        const details = limitText(
          typeof body.details === "string" ? body.details.trim() : "",
          500,
          "details",
        );

        // The target must exist, and you can't report yourself or your own post
        const target =
          targetType === "post"
            ? await env.DB.prepare("SELECT user_id AS owner FROM posts WHERE id = ?").bind(targetId).first()
            : await env.DB.prepare("SELECT id AS owner FROM login_data WHERE id = ? AND user_type = ?")
                .bind(targetId, targetType === "venue" ? 2 : 1)
                .first();
        if (!target) return json({ error: "Not found" }, 404);
        if (target.owner === user.userId) {
          return json({ error: "You cannot report yourself" }, 400);
        }

        // Reporting the same thing twice just keeps the first report
        await env.DB.prepare(
          `INSERT OR IGNORE INTO reports (reporter_id, target_type, target_id, reason, details)
           VALUES (?, ?, ?, ?, ?)`,
        )
          .bind(user.userId, targetType, targetId, body.reason, details || null)
          .run();
        return json({ success: true }, 201);
      }

      // GET /api/users/:id/followers  – People following this account
      // GET /api/users/:id/following  – People this account follows
      // Newest first. People blocked either way (with the caller) are left out.
      if ((match = route("GET", /^\/api\/users\/([^/]+)\/(followers|following)$/))) {
        requireUser(user);
        const targetId = parseId(match[1]);
        if (targetId !== user.userId && (await isBlockedEitherWay(env.DB, user.userId, targetId))) {
          return json({ error: "Not found" }, 404);
        }
        // followers: rows where the account is followed; following: where it follows
        const [matchColumn, personColumn] =
          match[2] === "followers" ? ["following_id", "follower_id"] : ["follower_id", "following_id"];

        const { results } = await env.DB.prepare(
          `SELECT f.${personColumn} AS id,
                  ld.user_type,
                  COALESCE(up.username, vp.username) AS username,
                  COALESCE(up.first_name, vp.title) AS first_name,
                  up.last_name,
                  up.profile_photo,
                  EXISTS (SELECT 1 FROM follows mine
                          WHERE mine.follower_id = ? AND mine.following_id = f.${personColumn}) AS is_following,
                  EXISTS (SELECT 1 FROM follow_requests r
                          WHERE r.requester_id = ? AND r.target_id = f.${personColumn}) AS is_requested,
                  EXISTS (SELECT 1 FROM follows back
                          WHERE back.follower_id = f.${personColumn} AND back.following_id = ?) AS follows_you
           FROM follows f
           JOIN login_data ld ON ld.id = f.${personColumn}
           LEFT JOIN user_profile up ON up.id = f.${personColumn}
           LEFT JOIN venue_profile vp ON vp.id = f.${personColumn}
           WHERE f.${matchColumn} = ?
             AND ${NOT_BLOCKED_SQL(`f.${personColumn}`)}
             AND (vp.id IS NOT NULL OR ${COMPLETE_PROFILE_SQL("up")})
           ORDER BY f.create_date DESC, f.rowid DESC
           LIMIT 500`,
        )
          .bind(user.userId, user.userId, user.userId, targetId, user.userId, user.userId)
          .all();

        return json(
          results.map(({ is_requested, ...row }) => ({
            ...row,
            profile_photo: toImageUrl(row.profile_photo),
            is_following: !!row.is_following,
            follow_status: followStatus(row.is_following, is_requested),
            follows_you: !!row.follows_you,
            is_me: row.id === user.userId,
          })),
        );
      }

      // PUT /api/users/:id/follow  – Follow. A personal account has to accept first
      //   (a request), except when they already follow you ("Follow back"). Venues
      //   are followed straight away.
      // DELETE /api/users/:id/follow – Unfollow, or take back a waiting request
      // Answer: { status: "following"|"requested"|"none", following, followers_count }
      if ((match = toggleRoute(/^\/api\/users\/([^/]+)\/follow$/))) {
        requireUser(user);
        const targetId = parseId(match[1]);

        if (targetId === user.userId)
          return json({ error: "You cannot follow yourself" }, 400);

        const target = await env.DB.prepare(
          `SELECT ld.user_type,
                  EXISTS (SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?) AS follows_me
           FROM login_data ld WHERE ld.id = ?`,
        )
          .bind(targetId, user.userId, targetId)
          .first();

        if (!target) return json({ error: "User not found" }, 404);

        await rateLimit(env.WRITE_LIMITER, `write:${user.userId}`);
        if (method === "PUT" && (await isBlockedEitherWay(env.DB, user.userId, targetId))) {
          throw new HttpError(403, "You can't follow this account", "blocked");
        }

        let status = "none";
        if (method === "PUT") {
          const already = await env.DB.prepare(
            "SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?",
          )
            .bind(user.userId, targetId)
            .first();
          if (already || target.user_type === 2 || target.follows_me) {
            await env.DB.batch([
              env.DB.prepare("INSERT OR IGNORE INTO follows (follower_id, following_id) VALUES (?, ?)").bind(
                user.userId,
                targetId,
              ),
              env.DB.prepare("DELETE FROM follow_requests WHERE requester_id = ? AND target_id = ?").bind(
                user.userId,
                targetId,
              ),
            ]);
            status = "following";
          } else {
            await env.DB.prepare(
              "INSERT OR IGNORE INTO follow_requests (requester_id, target_id) VALUES (?, ?)",
            )
              .bind(user.userId, targetId)
              .run();
            status = "requested";
          }
        } else {
          await env.DB.batch([
            env.DB.prepare("DELETE FROM follows WHERE follower_id = ? AND following_id = ?").bind(
              user.userId,
              targetId,
            ),
            env.DB.prepare("DELETE FROM follow_requests WHERE requester_id = ? AND target_id = ?").bind(
              user.userId,
              targetId,
            ),
          ]);
        }

        const { followers_count } = await env.DB.prepare(
          "SELECT COUNT(*) AS followers_count FROM follows WHERE following_id = ?",
        )
          .bind(targetId)
          .first();

        return json({ status, following: status === "following", followers_count });
      }

      // PUT /api/follow-requests/:userId  { accept }  – Accept or decline someone's
      // request to follow you. Answer: { accepted, followers_count, mutual }
      if ((match = route("PUT", /^\/api\/follow-requests\/([^/]+)$/))) {
        requireUser(user);
        await rateLimit(env.WRITE_LIMITER, `write:${user.userId}`);
        const requesterId = parseId(match[1]);
        const body = await readJson(request);
        const pending = await env.DB.prepare(
          "SELECT 1 FROM follow_requests WHERE requester_id = ? AND target_id = ?",
        )
          .bind(requesterId, user.userId)
          .first();
        if (!pending) throw new HttpError(404, "Request not found", "request_not_found");

        const accept = body.accept === true;
        await env.DB.batch([
          ...(accept
            ? [
                env.DB.prepare(
                  "INSERT OR IGNORE INTO follows (follower_id, following_id, via_request) VALUES (?, ?, 1)",
                ).bind(requesterId, user.userId),
              ]
            : []),
          env.DB.prepare("DELETE FROM follow_requests WHERE requester_id = ? AND target_id = ?").bind(
            requesterId,
            user.userId,
          ),
        ]);

        const row = await env.DB.prepare(
          `SELECT (SELECT COUNT(*) FROM follows WHERE following_id = ?) AS followers_count,
                  EXISTS (SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?) AS i_follow`,
        )
          .bind(user.userId, user.userId, requesterId)
          .first();
        return json({ accepted: accept, followers_count: row.followers_count, mutual: accept && !!row.i_follow });
      }

      // GET /api/notifications  – Newest first: follow requests, new followers,
      // accepted requests and likes on your posts (last 100).
      // Answer: { items: [{ type, date, user, post_id?, post_image?, is_following, unread }], unread }
      if (route("GET", /^\/api\/notifications$/)) {
        requireUser(user);
        const me = await env.DB.prepare("SELECT notifications_seen_at FROM login_data WHERE id = ?")
          .bind(user.userId)
          .first();
        const { results } = await env.DB.prepare(
          `${NOTIFICATIONS_SQL}
           SELECT n.type, n.date, n.post_id, n.post_image, n.user_id,
                  ld.user_type,
                  COALESCE(up.username, vp.username) AS username,
                  COALESCE(up.first_name, vp.title) AS first_name,
                  up.profile_photo,
                  EXISTS (SELECT 1 FROM follows mine WHERE mine.follower_id = ? AND mine.following_id = n.user_id) AS is_following,
                  EXISTS (SELECT 1 FROM follow_requests r WHERE r.requester_id = ? AND r.target_id = n.user_id) AS is_requested
           FROM n
           JOIN login_data ld ON ld.id = n.user_id
           LEFT JOIN user_profile up ON up.id = n.user_id
           LEFT JOIN venue_profile vp ON vp.id = n.user_id
           WHERE ${NOT_BLOCKED_SQL("n.user_id")}
             AND (vp.id IS NOT NULL OR ${COMPLETE_PROFILE_SQL("up")})
           ORDER BY n.date DESC
           LIMIT 100`,
        )
          .bind(...notificationBinds(user.userId), user.userId, user.userId, user.userId, user.userId)
          .all();

        const seen = me?.notifications_seen_at;
        // Who liked your photo is a Plus feature: on Free, likes arrive without the person
        const { plan } = await getPlan(env.DB, user.userId);
        const showLikers = hasFeature(plan, "who_liked");
        const items = results.map((row) => {
          const hidden = row.type === "like" && !showLikers;
          return {
            type: row.type,
            date: row.date,
            post_id: row.post_id ?? undefined,
            post_image: toImageUrl(row.post_image) || undefined,
            // Free plan: the person behind a like is left out entirely (not just hidden in the app)
            user: hidden
              ? null
              : {
                  id: row.user_id,
                  user_type: row.user_type,
                  username: row.username,
                  first_name: row.first_name,
                  profile_photo: toImageUrl(row.profile_photo),
                },
            locked: hidden || undefined,
            is_following: hidden ? undefined : !!row.is_following,
            follow_status: hidden ? undefined : followStatus(row.is_following, row.is_requested),
            unread: !seen || row.date > seen,
          };
        });
        return json({ items, unread: items.filter((item) => item.unread).length });
      }

      // GET /api/notifications/unread  – { count } for the bell's badge
      if (route("GET", /^\/api\/notifications\/unread$/)) {
        requireUser(user);
        const row = await env.DB.prepare(
          `${NOTIFICATIONS_SQL}
           SELECT COUNT(*) AS count
           FROM n
           JOIN login_data ld ON ld.id = n.user_id
           LEFT JOIN user_profile up ON up.id = n.user_id
           LEFT JOIN venue_profile vp ON vp.id = n.user_id
           WHERE ${NOT_BLOCKED_SQL("n.user_id")}
             AND (vp.id IS NOT NULL OR ${COMPLETE_PROFILE_SQL("up")})
             AND n.date > COALESCE((SELECT notifications_seen_at FROM login_data WHERE id = ?), '')`,
        )
          .bind(...notificationBinds(user.userId), user.userId, user.userId, user.userId)
          .first();
        return json({ count: row.count });
      }

      // GET /api/me/plan  – The account's plan and what it includes
      // Answer: { plan: "free"|"plus", status, expires_at, product_id, source, features, mock_payments }
      if (route("GET", /^\/api\/me\/plan$/)) {
        requireUser(user);
        const current = await getPlan(env.DB, user.userId);
        const [connects, requests] = await Promise.all([
          usedToday(env.DB, user.userId, "connect"),
          usedToday(env.DB, user.userId, "chat_request"),
        ]);
        // Venue accounts: their Free / Pro limits, boosts and this week's posts
        let venue;
        if (user.userType === 2) {
          const { n: postsThisWeek } = await env.DB.prepare(
            "SELECT COUNT(*) AS n FROM posts WHERE user_id = ? AND create_date >= ?",
          )
            .bind(user.userId, weekAgoSql())
            .first();
          venue = {
            limits: venueLimits(current.plan),
            boosts: await boostInfo(env.DB, user.userId, current.plan),
            posts_this_week: postsThisWeek,
          };
        }
        return json({
          ...current,
          features: PLAN_FEATURES[current.plan] ?? PLAN_FEATURES.free,
          limits: planLimits(current.plan),
          used_today: { connects, chat_requests: requests },
          venue,
          mock_payments: env.MOCK_PAYMENTS === "1",
        });
      }

      // POST /api/me/plan/mock-purchase  { product: "plus_monthly"|"plus_yearly" }
      // TEST MODE ONLY (MOCK_PAYMENTS = "1"): pretends the store charged the card
      // and gives Plus. To be replaced by RevenueCat + a webhook before launch.
      if (route("POST", /^\/api\/me\/plan\/mock-purchase$/)) {
        requireUser(user);
        if (env.MOCK_PAYMENTS !== "1") return json({ error: "Not found" }, 404);
        await rateLimit(env.WRITE_LIMITER, `write:${user.userId}`);
        const { product } = await readJson(request);
        const item = MOCK_PRODUCTS[product];
        if (!item) throw new HttpError(400, "Unknown product", "invalid_product");
        // Plus is for people, Venue Pro for venues
        if (item.userType !== user.userType) {
          throw new HttpError(403, "Not for this kind of account", item.userType === 1 ? "users_only" : "venues_only");
        }

        // Buying again extends the current plan instead of starting over
        const current = await getPlan(env.DB, user.userId);
        const now = new Date();
        const from = current.plan === item.plan ? new Date(current.expires_at) : now;
        const expires = new Date(from.getTime() + item.days * 24 * 3600 * 1000);
        await env.DB.prepare(
          `INSERT INTO subscriptions (user_id, plan, status, product_id, source, transaction_id, started_at, expires_at, updated_at)
           VALUES (?, ?, 'active', ?, 'mock', ?, ?, ?, ?)`,
        )
          .bind(user.userId, item.plan, product, `mock-${crypto.randomUUID()}`, now.toISOString(), expires.toISOString(), now.toISOString())
          .run();
        const next = await getPlan(env.DB, user.userId);
        return json(
          { ...next, features: PLAN_FEATURES[next.plan] ?? PLAN_FEATURES.free, limits: planLimits(next.plan) },
          201,
        );
      }

      // POST /api/me/plan/mock-cancel  – TEST MODE ONLY: back to Free right away
      if (route("POST", /^\/api\/me\/plan\/mock-cancel$/)) {
        requireUser(user);
        if (env.MOCK_PAYMENTS !== "1") return json({ error: "Not found" }, 404);
        await env.DB.prepare(
          "UPDATE subscriptions SET status = 'expired', updated_at = ? WHERE user_id = ? AND source = 'mock'",
        )
          .bind(new Date().toISOString(), user.userId)
          .run();
        return json({
          plan: "free",
          status: null,
          expires_at: null,
          product_id: null,
          source: null,
          features: PLAN_FEATURES.free,
          limits: planLimits("free"),
        });
      }

      // PUT /api/notifications/seen  – Everything up to now counts as read
      if (route("PUT", /^\/api\/notifications\/seen$/)) {
        requireUser(user);
        await env.DB.prepare("UPDATE login_data SET notifications_seen_at = CURRENT_TIMESTAMP WHERE id = ?")
          .bind(user.userId)
          .run();
        return json({ success: true });
      }

      // ════════════════════════════════════════════
      // VENUE ROUTES
      // ════════════════════════════════════════════

      // GET /api/venues  – List all public venues
      if (route("GET", /^\/api\/venues$/)) {
        requireUser(user);

        // Venues with a running boost (Venue Pro, 24 hours) come first, marked "Trending"
        const { results } = await env.DB.prepare(
          `SELECT v.id, v.title, v.address, v.open_hours, v.photo_ids, v.lat_long,
                  EXISTS (SELECT 1 FROM venue_favorites f
                          WHERE f.venue_id = v.id AND f.user_id = ?) AS is_favorite,
                  EXISTS (SELECT 1 FROM venue_boosts b WHERE b.venue_id = v.id AND b.created_at > ?) AS boosted,
                  ${VENUE_EXTRAS_SQL}
           FROM venue_profile v
           WHERE v.public_status = 1
           ORDER BY boosted DESC, v.id`,
        )
          .bind(user.userId, boostActiveSince())
          .all();

        return json(results.map((venue) => ({ ...formatVenue(venue), boosted: !!venue.boosted })));
      }

      // GET /api/venue/:id  – Venue profile (non-public venues only for the owner)
      if ((match = route("GET", /^\/api\/venue\/([^/]+)$/))) {
        requireUser(user);
        const id = parseId(match[1]);

        // Explicit columns – never return email or password
        const venue = await env.DB.prepare(
          `SELECT v.id, v.username, v.user_type, v.title, v.address, v.about, v.status,
                  v.photo_ids, v.public_status, v.open_hours, v.lat_long,
                  v.create_date, v.update_date,
                  EXISTS (SELECT 1 FROM venue_favorites f
                          WHERE f.venue_id = v.id AND f.user_id = ?) AS is_favorite,
                  (SELECT r.rating FROM venue_ratings r
                   WHERE r.venue_id = v.id AND r.user_id = ?) AS my_rating,
                  ${VENUE_EXTRAS_SQL}
           FROM venue_profile v WHERE v.id = ?`,
        )
          .bind(user.userId, user.userId, id)
          .first();

        if (!venue || (!venue.public_status && venue.id !== user.userId)) {
          return json({ error: "Not found" }, 404);
        }

        const result = { ...formatVenue(venue), my_rating: venue.my_rating ?? null };

        if (venue.id === user.userId) {
          // The venue's own totals (shown on its profile)
          result.stats = await env.DB.prepare(
            `SELECT
               (SELECT COUNT(*) FROM venue_views WHERE venue_id = ?) AS views_total,
               (SELECT COUNT(*) FROM venue_views WHERE venue_id = ? AND day >= ?) AS views_30d,
               (SELECT COUNT(*) FROM venue_favorites WHERE venue_id = ?) AS favorites`,
          )
            .bind(id, id, new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10), id)
            .first();
        } else {
          // One view per person per day; recorded after the response is sent
          ctx.waitUntil(
            env.DB.prepare("INSERT OR IGNORE INTO venue_views (venue_id, viewer_id, day) VALUES (?, ?, ?)")
              .bind(id, user.userId, new Date().toISOString().slice(0, 10))
              .run()
              .catch((err) => console.error("Venue view not recorded:", err)),
          );
        }

        return json(result);
      }

      // GET /api/venue/me/stats  – Venue Pro: the full stats dashboard (own venue only)
      if (route("GET", /^\/api\/venue\/me\/stats$/)) {
        requireUser(user);
        if (user.userType !== 2) throw new HttpError(403, "Venues only", "venues_only");
        const { plan } = await getPlan(env.DB, user.userId);
        if (!venueLimits(plan).stats_dashboard) throw new HttpError(403, "This is a Venue Pro feature", "pro_required");
        const id = user.userId;
        const dayAgo = (days) => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
        const sqlAgo = (days) => new Date(Date.now() - days * 86400000).toISOString().replace("T", " ").slice(0, 19);

        const [totals, byDay, events] = await env.DB.batch([
          env.DB.prepare(
            `SELECT
               (SELECT COUNT(*) FROM venue_views WHERE venue_id = ?) AS views_total,
               (SELECT COUNT(*) FROM venue_views WHERE venue_id = ? AND day >= ?) AS views_30d,
               (SELECT COUNT(*) FROM venue_views WHERE venue_id = ? AND day >= ?) AS views_7d,
               (SELECT COUNT(DISTINCT viewer_id) FROM venue_views WHERE venue_id = ? AND day >= ?) AS visitors_30d,
               (SELECT COUNT(*) FROM venue_favorites WHERE venue_id = ?) AS favorites,
               (SELECT COUNT(*) FROM venue_favorites WHERE venue_id = ? AND create_date >= ?) AS favorites_30d,
               (SELECT COUNT(*) FROM follows WHERE following_id = ?) AS followers,
               (SELECT COUNT(*) FROM follows WHERE following_id = ? AND create_date >= ?) AS followers_30d,
               (SELECT ROUND(AVG(rating), 1) FROM venue_ratings WHERE venue_id = ?) AS rating_avg,
               (SELECT COUNT(*) FROM venue_ratings WHERE venue_id = ?) AS rating_count,
               (SELECT COUNT(*) FROM venue_reviews WHERE venue_id = ?) AS reviews,
               (SELECT COUNT(*) FROM posts WHERE user_id = ? AND create_date >= ?) AS posts_30d,
               (SELECT COUNT(*) FROM post_likes l JOIN posts p ON p.id = l.post_id
                 WHERE p.user_id = ? AND l.create_date >= ?) AS post_likes_30d`,
          ).bind(
            id, id, dayAgo(29), id, dayAgo(6), id, dayAgo(29),
            id, id, sqlAgo(30), id, id, sqlAgo(30),
            id, id, id, id, sqlAgo(30), id, sqlAgo(30),
          ),
          env.DB.prepare(
            "SELECT day, COUNT(*) AS views FROM venue_views WHERE venue_id = ? AND day >= ? GROUP BY day ORDER BY day",
          ).bind(id, dayAgo(29)),
          env.DB.prepare(
            `SELECT e.id, e.title, e.starts_at,
                    (SELECT COUNT(*) FROM event_interests g WHERE g.event_id = e.id) AS going
             FROM events e WHERE e.venue_id = ? ORDER BY e.starts_at DESC LIMIT 10`,
          ).bind(id),
        ]);

        // Every one of the last 30 days, 0 where nobody looked
        const counts = Object.fromEntries(byDay.results.map((row) => [row.day, row.views]));
        const views_by_day = Array.from({ length: 30 }, (_, i) => {
          const day = dayAgo(29 - i);
          return { day, views: counts[day] ?? 0 };
        });
        return json({ ...totals.results[0], views_by_day, events: events.results });
      }

      // POST /api/venue/me/boost  – Venue Pro: list this venue first for 24 hours, as "Trending"
      // (7 boosts a month; a new one only after the last has run out).
      // Answer: { limit, used_this_month, left, active, active_until }
      if (route("POST", /^\/api\/venue\/me\/boost$/)) {
        requireUser(user);
        if (user.userType !== 2) throw new HttpError(403, "Venues only", "venues_only");
        await rateLimit(env.WRITE_LIMITER, `write:${user.userId}`);
        const { plan } = await getPlan(env.DB, user.userId);
        const info = await boostInfo(env.DB, user.userId, plan);
        if (info.limit === 0) throw new HttpError(403, "This is a Venue Pro feature", "pro_required");
        if (info.active) throw new HttpError(409, "A boost is already running", "already_boosted");
        if (info.left === 0) throw new HttpError(403, "No boosts left this month", "no_boosts_left");
        await env.DB.prepare("INSERT INTO venue_boosts (venue_id, day, created_at) VALUES (?, ?, ?)")
          .bind(user.userId, tbilisiDay(), new Date().toISOString())
          .run();
        return json(await boostInfo(env.DB, user.userId, plan));
      }

      // PUT /api/venue/:id  – Update own venue profile (venues only)
      if ((match = route("PUT", /^\/api\/venue\/([^/]+)$/))) {
        requireUser(user);
        await rateLimit(env.WRITE_LIMITER, `write:${user.userId}`); // 30 a minute against scripts
        const userId = parseId(match[1]);

        // Must be the owner and a venue (type 2)
        if (user.userId !== userId || user.userType !== 2) {
          return json({ error: "Forbidden" }, 403);
        }

        const body = await readJson(request);

        const updates = [];
        const values = [];

        // Image keys must point to the venue's own folder
        if ("photo_ids" in body) {
          const keys = splitList(body.photo_ids).map(toImageKey);
          if (!keys.every((key) => isKeyIn(key, venueImagePrefix(userId)))) {
            return json({ error: "Invalid photo_ids" }, 400);
          }
          // Gallery size by plan (Free 5, Pro 30). Only adding is blocked: a venue
          // that has more (e.g. after Pro ended) keeps them and can still remove some.
          const { plan } = await getPlan(env.DB, userId);
          const limit = venueLimits(plan).photos;
          if (keys.length > limit) {
            const current = await env.DB.prepare("SELECT photo_ids FROM venue_profile WHERE id = ?").bind(userId).first();
            if (keys.length > splitList(current?.photo_ids).length) {
              const err = new HttpError(403, `Up to ${limit} photos on your plan`, "photo_limit");
              err.extra = { limit };
              throw err;
            }
          }
          updates.push("photo_ids = ?");
          values.push(keys.join(","));
        }

        if ("username" in body) {
          const username = String(body.username ?? "").trim();
          await checkUsername(env.DB, username, userId); // unique, valid format
          updates.push("username = ?");
          values.push(username);
        }
        if ("title" in body) {
          updates.push("title = ?");
          values.push(limitText(body.title, 80, "title"));
        }
        if ("address" in body) {
          updates.push("address = ?");
          values.push(limitText(body.address, 200, "address"));
        }
        if ("about" in body) {
          updates.push("about = ?");
          values.push(limitText(body.about, 2000, "about"));
        }
        if ("status" in body) {
          updates.push("status = ?");
          values.push(limitText(body.status, 300, "status"));
        }
        if ("public_status" in body) {
          if (body.public_status !== 0 && body.public_status !== 1) {
            return json({ error: "public_status must be 0 or 1" }, 400);
          }
          updates.push("public_status = ?");
          values.push(body.public_status);
        }
        if ("open_hours" in body) {
          updates.push("open_hours = ?");
          values.push(limitText(body.open_hours, 100, "open_hours"));
        }
        if ("lat_long" in body) {
          // "lat,long" with real coordinates, or empty to clear
          const latLong = String(body.lat_long ?? "").trim();
          const [lat, lon] = latLong.split(",").map(Number);
          if (
            latLong &&
            !(/^-?\d+(\.\d+)?,-?\d+(\.\d+)?$/.test(latLong) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180)
          ) {
            return json({ error: "Invalid lat_long" }, 400);
          }
          updates.push("lat_long = ?");
          values.push(latLong || null);
        }

        // Venue types replace the current set (array or comma-separated string)
        let types = null;
        if ("types" in body) {
          types = [...new Set(splitList(body.types))];
          if (!types.every((type) => VENUE_TYPES.includes(type))) {
            return json({ error: "Invalid types" }, 400);
          }
        }

        if (updates.length === 0 && !types)
          return json({ error: "No fields to update" }, 400);

        updates.push("update_date = ?");
        values.push(new Date().toISOString(), userId);

        // Profile fields and types are saved together in one transaction
        const statements = [
          env.DB.prepare(
            `UPDATE venue_profile SET ${updates.join(", ")} WHERE id = ?`,
          ).bind(...values),
        ];
        if (types) {
          statements.push(
            env.DB.prepare("DELETE FROM venue_types WHERE venue_id = ?").bind(
              userId,
            ),
            ...types.map((type) =>
              env.DB.prepare(
                "INSERT INTO venue_types (venue_id, type) VALUES (?, ?)",
              ).bind(userId, type),
            ),
          );
        }
        const [result] = await env.DB.batch(statements);

        if (result.meta.changes === 0)
          return json({ error: "Venue profile not found" }, 404);

        return json({ success: true, message: "Venue profile updated" });
      }

      // PUT / DELETE /api/venues/:id/favorite  – Favorite / unfavorite a venue
      if ((match = toggleRoute(/^\/api\/venues\/([^/]+)\/favorite$/))) {
        requireUser(user);
        await rateLimit(env.WRITE_LIMITER, `write:${user.userId}`); // 30 a minute against scripts
        const venueId = parseId(match[1]);

        const venue = await env.DB.prepare(
          "SELECT id FROM venue_profile WHERE id = ? AND public_status = 1",
        )
          .bind(venueId)
          .first();

        if (!venue) return json({ error: "Venue not found" }, 404);

        const statement =
          method === "PUT"
            ? "INSERT OR IGNORE INTO venue_favorites (user_id, venue_id) VALUES (?, ?)"
            : "DELETE FROM venue_favorites WHERE user_id = ? AND venue_id = ?";
        await env.DB.prepare(statement).bind(user.userId, venueId).run();

        return json({ is_favorite: method === "PUT" });
      }

      // PUT / DELETE /api/venues/:id/rating  – Rate a venue 1–5 / remove own rating
      if ((match = toggleRoute(/^\/api\/venues\/([^/]+)\/rating$/))) {
        requireUser(user);
        await rateLimit(env.WRITE_LIMITER, `write:${user.userId}`); // 30 a minute against scripts
        if (user.userType !== 1) {
          return json({ error: "Only users can rate venues" }, 403);
        }
        const venueId = parseId(match[1]);

        const venue = await env.DB.prepare(
          "SELECT id FROM venue_profile WHERE id = ? AND public_status = 1",
        )
          .bind(venueId)
          .first();

        if (!venue) return json({ error: "Venue not found" }, 404);

        let rating = null;
        if (method === "PUT") {
          ({ rating } = await readJson(request));
          if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
            return json(
              { error: "Rating must be a whole number from 1 to 5" },
              400,
            );
          }
          await env.DB.prepare(
            `INSERT INTO venue_ratings (user_id, venue_id, rating) VALUES (?, ?, ?)
             ON CONFLICT (user_id, venue_id)
             DO UPDATE SET rating = excluded.rating, update_date = CURRENT_TIMESTAMP`,
          )
            .bind(user.userId, venueId, rating)
            .run();
        } else {
          await env.DB.prepare(
            "DELETE FROM venue_ratings WHERE user_id = ? AND venue_id = ?",
          )
            .bind(user.userId, venueId)
            .run();
        }

        const summary = await env.DB.prepare(
          `SELECT ROUND(AVG(rating), 1) AS rating_avg, COUNT(*) AS rating_count
           FROM venue_ratings WHERE venue_id = ?`,
        )
          .bind(venueId)
          .first();

        return json({
          my_rating: rating,
          rating_avg: summary.rating_avg ?? null,
          rating_count: summary.rating_count,
        });
      }

      // GET /api/venues/:id/reviews  – Written reviews, newest first, each with the
      // writer's star rating (if they rated). People blocked either way are left out.
      if ((match = route("GET", /^\/api\/venues\/([^/]+)\/reviews$/))) {
        requireUser(user);
        const venueId = parseId(match[1]);
        const { results } = await env.DB.prepare(
          `SELECT rv.id, rv.body, rv.create_date, rv.update_date,
                  up.id AS user_id, up.username, up.first_name, up.profile_photo,
                  (SELECT r.rating FROM venue_ratings r
                   WHERE r.venue_id = rv.venue_id AND r.user_id = rv.user_id) AS rating
           FROM venue_reviews rv
           JOIN user_profile up ON up.id = rv.user_id
           WHERE rv.venue_id = ?
             AND ${NOT_BLOCKED_SQL("rv.user_id")}
           ORDER BY rv.update_date DESC, rv.id DESC
           LIMIT 200`,
        )
          .bind(venueId, user.userId, user.userId)
          .all();
        return json(
          results.map(({ user_id, username, first_name, profile_photo, ...review }) => ({
            ...review,
            user: { id: user_id, username, first_name, profile_photo: toImageUrl(profile_photo) },
            is_mine: user_id === user.userId,
          })),
        );
      }

      // PUT /api/venues/:id/review  { body }  – Write or edit your review (one per venue).
      // People only, with a complete profile; REVIEW_MIN–REVIEW_MAX characters.
      // DELETE /api/venues/:id/review  – Remove your review
      if ((match = toggleRoute(/^\/api\/venues\/([^/]+)\/review$/))) {
        requireUser(user);
        if (user.userType !== 1) throw new HttpError(403, "Only people can write reviews", "users_only");
        const venueId = parseId(match[1]);
        await rateLimit(env.WRITE_LIMITER, `write:${user.userId}`);

        // Writing / editing is a Plus feature; anyone can still delete their own review
        if (method === "PUT") await requireFeature(env.DB, user.userId, "write_review");

        if (method === "DELETE") {
          await env.DB.prepare("DELETE FROM venue_reviews WHERE user_id = ? AND venue_id = ?")
            .bind(user.userId, venueId)
            .run();
          return json({ success: true });
        }

        const venue = await env.DB.prepare("SELECT id FROM venue_profile WHERE id = ? AND public_status = 1")
          .bind(venueId)
          .first();
        if (!venue) return json({ error: "Venue not found" }, 404);
        const author = await env.DB.prepare(
          `SELECT ${COMPLETE_PROFILE_SQL("user_profile")} AS complete FROM user_profile WHERE id = ?`,
        )
          .bind(user.userId)
          .first();
        if (!author?.complete) throw new HttpError(403, "Complete your profile first", "profile_incomplete");

        const { body } = await readJson(request);
        const text = limitText(typeof body === "string" ? body.trim() : "", REVIEW_MAX, "body");
        if (text.length < REVIEW_MIN) {
          throw new HttpError(400, `A review needs at least ${REVIEW_MIN} characters`, "review_too_short");
        }
        await env.DB.prepare(
          `INSERT INTO venue_reviews (user_id, venue_id, body) VALUES (?, ?, ?)
           ON CONFLICT (user_id, venue_id)
           DO UPDATE SET body = excluded.body, update_date = CURRENT_TIMESTAMP`,
        )
          .bind(user.userId, venueId, text)
          .run();
        return json({ success: true });
      }

      // ════════════════════════════════════════════
      // EVENT ROUTES
      // ════════════════════════════════════════════

      // Events of non-public venues are only visible to that venue.
      // Bind the caller's id twice, then any extra filter values.
      const EVENT_SELECT = `
        SELECT e.*,
               EXISTS (SELECT 1 FROM event_interests i
                       WHERE i.event_id = e.id AND i.user_id = ?) AS is_interested,
               (SELECT COUNT(*) FROM event_interests g WHERE g.event_id = e.id) AS going_count,
               (SELECT GROUP_CONCAT(m.genre) FROM event_music m WHERE m.event_id = e.id) AS music,
               (SELECT GROUP_CONCAT(t.type) FROM venue_types t WHERE t.venue_id = e.venue_id) AS venue_types
        FROM events e
        JOIN venue_profile v ON v.id = e.venue_id
        WHERE (v.public_status = 1 OR v.id = ?)`;

      const formatEvent = (event) => ({
        ...event,
        photo_id: toImageUrl(event.photo_id),
        is_interested: !!event.is_interested,
        music: splitList(event.music), // the event's music styles
        venue_types: splitList(event.venue_types), // the hosting venue's types
      });

      // GET /api/events  – Upcoming events, soonest first
      //   ?venue_id=   one venue's events
      //   ?include_past=1   also past events (only for the venue's own list)
      if (route("GET", /^\/api\/events$/)) {
        requireUser(user);
        const venueId = searchParams.get("venue_id") ? parseId(searchParams.get("venue_id")) : null;
        const includePast = searchParams.get("include_past") === "1" && venueId === user.userId;

        const { results } = await env.DB.prepare(
          `${EVENT_SELECT}
             AND (? IS NULL OR e.venue_id = ?)
             AND (? = 1 OR e.starts_at >= ?)
           ORDER BY ${includePast ? "e.starts_at DESC" : "e.starts_at ASC"}`,
        )
          .bind(user.userId, user.userId, venueId, venueId, includePast ? 1 : 0, upcomingCutoff())
          .all();

        return json(results.map(formatEvent));
      }

      // GET /api/events/:id  – Single event
      if ((match = route("GET", /^\/api\/events\/([^/]+)$/))) {
        requireUser(user);
        const id = parseId(match[1]);

        const event = await env.DB.prepare(`${EVENT_SELECT} AND e.id = ?`)
          .bind(user.userId, user.userId, id)
          .first();

        if (!event) return json({ error: "Event not found" }, 404);

        return json(formatEvent(event));
      }

      // POST /api/events  – Create event (venues only)
      if (route("POST", /^\/api\/events$/)) {
        requireUser(user);
        await rateLimit(env.WRITE_LIMITER, `write:${user.userId}`); // 30 a minute against scripts
        if (user.userType !== 2) {
          return json({ error: "Only venues can do this" }, 403);
        }

        const body = await readJson(request);
        const { venue_id, title, about } = body;
        const photo_id = toImageKey(body.photo_id);

        if (!venue_id || !title || !body.starts_at || !about || !photo_id) {
          return json({ error: "Missing required fields" }, 400);
        }
        limitText(title, 100, "title");
        limitText(about, 2000, "about");
        const startsAt = parseStartsAt(body.starts_at);
        const music = cleanEventMusic(body.music);

        // Venue can only create events for itself
        if (parseInt(venue_id) !== user.userId) {
          return json(
            { error: "Unauthorized: venue_id does not match user" },
            403,
          );
        }

        // The photo must be one this venue just uploaded (temp folder)
        if (!isKeyIn(photo_id, eventTempPrefix(user.userId))) {
          return json({ error: "Invalid photo_id" }, 400);
        }

        // Insert event
        const result = await env.DB.prepare(
          // `time` gets the same value, for older app versions
          "INSERT INTO events (venue_id, title, time, starts_at, about, photo_id, create_date) VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
          .bind(
            user.userId,
            title,
            startsAt,
            startsAt,
            about,
            photo_id,
            new Date().toISOString(),
          )
          .run();

        const eventId = result.meta.last_row_id;
        await env.DB.batch(
          music.map((genre) =>
            env.DB.prepare("INSERT INTO event_music (event_id, genre) VALUES (?, ?)").bind(eventId, genre),
          ),
        );
        let newPhotoId = photo_id;

        // Move the image from the temp folder to the event's own folder
        const object = await env.R2.get(photo_id);
        if (object) {
          const newKey = `${eventImagePrefix(eventId)}${crypto.randomUUID()}.jpg`;
          await env.R2.put(newKey, await object.arrayBuffer(), {
            httpMetadata: {
              contentType: object.httpMetadata.contentType || "image/jpeg",
            },
          });
          await env.R2.delete(photo_id);
          newPhotoId = newKey;

          await env.DB.prepare("UPDATE events SET photo_id = ? WHERE id = ?")
            .bind(newKey, eventId)
            .run();
        }

        return json(
          { success: true, id: eventId, photo_id: toImageUrl(newPhotoId) },
          201,
        );
      }

      // PUT / DELETE /api/events/:id/interest  – Mark / unmark interest in an event
      if ((match = toggleRoute(/^\/api\/events\/([^/]+)\/interest$/))) {
        requireUser(user);
        await rateLimit(env.WRITE_LIMITER, `write:${user.userId}`); // 30 a minute against scripts
        const eventId = parseId(match[1]);

        const event = await env.DB.prepare(`${EVENT_SELECT} AND e.id = ?`)
          .bind(user.userId, user.userId, eventId)
          .first();

        if (!event) return json({ error: "Event not found" }, 404);

        const statement =
          method === "PUT"
            ? "INSERT OR IGNORE INTO event_interests (user_id, event_id) VALUES (?, ?)"
            : "DELETE FROM event_interests WHERE user_id = ? AND event_id = ?";
        await env.DB.prepare(statement).bind(user.userId, eventId).run();

        return json({ is_interested: method === "PUT" });
      }

      // PUT /api/events/:id  – Update event (owner venue only)
      if ((match = route("PUT", /^\/api\/events\/([^/]+)$/))) {
        requireUser(user);
        await rateLimit(env.WRITE_LIMITER, `write:${user.userId}`); // 30 a minute against scripts
        if (user.userType !== 2) {
          return json({ error: "Only venues can do this" }, 403);
        }

        const id = parseId(match[1]);
        const body = await readJson(request);
        const { title, about } = body;
        const photo_id = toImageKey(body.photo_id);

        const updates = [];
        const values = [];

        if (title) {
          updates.push("title = ?");
          values.push(limitText(title, 100, "title"));
        }
        if (body.starts_at) {
          const startsAt = parseStartsAt(body.starts_at);
          updates.push("starts_at = ?", "time = ?");
          values.push(startsAt, startsAt);
        }
        if (about) {
          updates.push("about = ?");
          values.push(limitText(about, 2000, "about"));
        }
        if (photo_id !== undefined) {
          updates.push("photo_id = ?");
          values.push(photo_id);
        }
        // Music replaces the event's current styles
        const music = "music" in body ? cleanEventMusic(body.music) : null;

        if (updates.length === 0 && !music)
          return json({ error: "No fields to update" }, 400);

        values.push(new Date().toISOString(), id);

        // Verify ownership
        const event = await env.DB.prepare(
          "SELECT venue_id, photo_id AS old_photo_id FROM events WHERE id = ?",
        )
          .bind(id)
          .first();

        if (!event || Number(event.venue_id) !== user.userId) {
          return json({ error: "Event not found or unauthorized" }, 404);
        }

        // A new photo must live in this event's own folder
        if (
          photo_id &&
          photo_id !== event.old_photo_id &&
          !isKeyIn(photo_id, eventImagePrefix(id))
        ) {
          return json({ error: "Invalid photo_id" }, 400);
        }

        // Delete old image if a new one is provided (only if it is the event's own image)
        if (
          photo_id &&
          photo_id !== event.old_photo_id &&
          isKeyIn(event.old_photo_id, eventImagePrefix(id))
        ) {
          await env.R2.delete(event.old_photo_id);
        }

        // update_date is set either way, so a music-only change still counts as an update
        const result = await env.DB.prepare(
          `UPDATE events SET ${[...updates, ""].join(", ")}update_date = ? WHERE id = ?`,
        )
          .bind(...values)
          .run();

        if (result.meta.changes === 0)
          return json({ error: "Failed to update event" }, 500);

        if (music) {
          await env.DB.batch([
            env.DB.prepare("DELETE FROM event_music WHERE event_id = ?").bind(id),
            ...music.map((genre) =>
              env.DB.prepare("INSERT INTO event_music (event_id, genre) VALUES (?, ?)").bind(id, genre),
            ),
          ]);
        }

        return json({ success: true, message: "Event updated" });
      }

      // DELETE /api/events/:id  – Delete event (owner venue only)
      if ((match = route("DELETE", /^\/api\/events\/([^/]+)$/))) {
        requireUser(user);
        if (user.userType !== 2) {
          return json({ error: "Only venues can do this" }, 403);
        }

        const eventId = parseId(match[1]);

        const event = await env.DB.prepare(
          "SELECT venue_id, photo_id FROM events WHERE id = ?",
        )
          .bind(eventId)
          .first();

        if (!event || Number(event.venue_id) !== user.userId) {
          return json({ error: "Event not found or unauthorized" }, 404);
        }

        // Delete associated image (only if it is the event's own image)
        if (isKeyIn(event.photo_id, eventImagePrefix(eventId))) {
          await env.R2.delete(event.photo_id);
        }

        await env.DB.batch([
          env.DB.prepare("DELETE FROM event_interests WHERE event_id = ?").bind(
            eventId,
          ),
          env.DB.prepare("DELETE FROM event_music WHERE event_id = ?").bind(eventId),
          env.DB.prepare("DELETE FROM events WHERE id = ?").bind(eventId),
        ]);

        return json({ success: true, message: "Event deleted successfully" });
      }

      // ════════════════════════════════════════════
      // POSTS ROUTES
      // ════════════════════════════════════════════

      // GET /api/posts  – List posts, newest first (?user_id= for one person's posts)
      // Pages: ?limit=10 gives the newest 10, then &before=<last post id> the next 10.
      // Without limit: all of them (used for one person's posts).
      if (route("GET", /^\/api\/posts$/)) {
        requireUser(user);
        const userIdParam = searchParams.get("user_id");
        const authorId = userIdParam ? parseId(userIdParam) : null;
        const limitParam = searchParams.get("limit");
        const limit = limitParam ? Math.min(50, Math.max(1, parseInt(limitParam, 10) || 10)) : -1; // -1 = no limit
        const beforeParam = searchParams.get("before");
        const before = beforeParam ? parseId(beforeParam) : null;

        const { results } = await env.DB.prepare(
          `
          SELECT
            p.id,
            p.user_id,
            (SELECT ld.user_type FROM login_data ld WHERE ld.id = p.user_id) AS user_type,
            up.username,
            -- Venues have no personal profile: their name comes from the venue
            (SELECT vp.title FROM venue_profile vp WHERE vp.id = p.user_id) AS venue_name,
            -- People: their profile photo. Venues: their cover (first gallery photo)
            COALESCE(
              up.profile_photo,
              (SELECT CASE WHEN instr(vp.photo_ids, ',') > 0
                           THEN substr(vp.photo_ids, 1, instr(vp.photo_ids, ',') - 1)
                           ELSE NULLIF(vp.photo_ids, '') END
               FROM venue_profile vp WHERE vp.id = p.user_id)
            ) AS user_image,
            p.photo_id AS post_image,
            p.photo_ids,
            p.photo_ratio,
            p.post_text AS caption,
            p.location_tag,
            p.create_date AS date,
            (SELECT COUNT(*) FROM post_likes l WHERE l.post_id = p.id) AS likes,
            EXISTS (SELECT 1 FROM post_likes l
                    WHERE l.post_id = p.id AND l.user_id = ?) AS isLiked
          FROM posts p
          LEFT JOIN user_profile up ON p.user_id = up.id
          WHERE (? IS NULL OR p.user_id = ?)
            AND (? IS NULL OR p.id < ?)
            AND ${NOT_BLOCKED_SQL("p.user_id")}
            AND (p.user_id IN (SELECT id FROM venue_profile) OR ${COMPLETE_PROFILE_SQL("up")})
          ORDER BY p.id DESC
          LIMIT ?
        `,
        )
          .bind(user.userId, authorId, authorId, before, before, user.userId, user.userId, limit)
          .all();

        return json(
          results.map(({ photo_ids, ...post }) => ({
            ...post,
            post_image: toImageUrl(post.post_image),
            // All the post's photos in order (older posts have just the one)
            post_images: (photo_ids ? splitList(photo_ids) : [post.post_image]).filter(Boolean).map(toImageUrl),
            user_image: toImageUrl(post.user_image) || null, // no photo: the app shows an icon
            isLiked: !!post.isLiked,
          })),
        );
      }

      // POST /api/posts  – Create a post
      if (route("POST", /^\/api\/posts$/)) {
        requireUser(user);
        await rateLimit(env.WRITE_LIMITER, `write:${user.userId}`);

        const body = await readJson(request);
        const { user_id, post_text, location_tag } = body;
        // photo_ids: 1–3 photos in order (photo_id alone still works: one photo)
        const rawPhotos = Array.isArray(body.photo_ids) ? body.photo_ids : body.photo_id ? [body.photo_id] : [];
        if (rawPhotos.length > POST_PHOTOS_MAX) {
          throw new HttpError(400, `Up to ${POST_PHOTOS_MAX} photos per post`, "too_many_photos");
        }
        const photoKeys = [...new Set(rawPhotos.map(toImageKey).filter(Boolean))];
        const photo_id = photoKeys[0];
        const photo_ratio = cleanPhotoRatio(body.photo_ratio);

        if (!user_id || !photo_id) {
          return json(
            { error: "Missing required fields: user_id and photo_ids" },
            400,
          );
        }

        const parsedUserId = parseInt(user_id);

        // Can only post as yourself
        if (user.userId !== parsedUserId) {
          return json(
            { error: "Unauthorized: Cannot create post for another user" },
            403,
          );
        }

        // Venues: posts per week by plan (Free 3 in the last 7 days, Pro unlimited)
        if (user.userType === 2) {
          const { plan } = await getPlan(env.DB, parsedUserId);
          const limit = venueLimits(plan).posts_per_week;
          if (limit != null) {
            const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM posts WHERE user_id = ? AND create_date >= ?")
              .bind(parsedUserId, weekAgoSql())
              .first();
            if (n >= limit) {
              const err = new HttpError(403, `Up to ${limit} posts a week on your plan`, "weekly_post_limit");
              err.extra = { limit };
              throw err;
            }
          }
        }

        // Personal accounts need photo, names and username before posting
        if (user.userType === 1) {
          const author = await env.DB.prepare(
            `SELECT ${COMPLETE_PROFILE_SQL("user_profile")} AS complete FROM user_profile WHERE id = ?`,
          )
            .bind(parsedUserId)
            .first();
          if (!author?.complete) {
            throw new HttpError(403, "Complete your profile first", "profile_incomplete");
          }
        }

        // Every photo must be one of the user's own uploads
        if (!photoKeys.every((key) => isKeyIn(key, userImagePrefix(parsedUserId)))) {
          return json({ error: "Invalid photo_ids" }, 400);
        }

        // Make sure the user exists
        const userCheck = await env.DB.prepare(
          "SELECT id FROM login_data WHERE id = ?",
        )
          .bind(parsedUserId)
          .first();

        if (!userCheck)
          return json({ error: "Invalid user_id: User not found" }, 400);

        const result = await env.DB.prepare(
          "INSERT INTO posts (user_id, post_text, location_tag, photo_id, photo_ids, photo_ratio) VALUES (?, ?, ?, ?, ?, ?)",
        )
          .bind(
            parsedUserId,
            limitText(post_text || "", 2200, "post_text"),
            limitText(location_tag || "", 100, "location_tag"),
            photo_id,
            photoKeys.join(","),
            photo_ratio,
          )
          .run();

        if (result.meta.changes === 0) {
          return json({ error: "Failed to insert post into database" }, 500);
        }

        return json({ id: result.meta.last_row_id }, 201);
      }

      // PUT / DELETE /api/posts/:id/like  – Like / unlike a post
      if ((match = toggleRoute(/^\/api\/posts\/([^/]+)\/like$/))) {
        requireUser(user);
        await rateLimit(env.WRITE_LIMITER, `write:${user.userId}`); // 30 a minute against scripts
        const postId = parseId(match[1]);

        const post = await env.DB.prepare("SELECT id FROM posts WHERE id = ?")
          .bind(postId)
          .first();

        if (!post) return json({ error: "Post not found" }, 404);

        const statement =
          method === "PUT"
            ? "INSERT OR IGNORE INTO post_likes (post_id, user_id) VALUES (?, ?)"
            : "DELETE FROM post_likes WHERE post_id = ? AND user_id = ?";
        await env.DB.prepare(statement).bind(postId, user.userId).run();

        const { likes } = await env.DB.prepare(
          "SELECT COUNT(*) AS likes FROM post_likes WHERE post_id = ?",
        )
          .bind(postId)
          .first();

        return json({ isLiked: method === "PUT", likes });
      }

      // DELETE /api/posts/:id  – Delete own post
      if ((match = route("DELETE", /^\/api\/posts\/([^/]+)$/))) {
        requireUser(user);
        const postId = parseId(match[1]);

        const post = await env.DB.prepare(
          "SELECT user_id, photo_id, photo_ids FROM posts WHERE id = ?",
        )
          .bind(postId)
          .first();

        if (!post) return json({ error: "Post not found" }, 404);

        // Only the author can delete
        if (post.user_id !== user.userId) {
          return json(
            { error: "Unauthorized: Cannot delete another user's post" },
            403,
          );
        }

        // Delete the post's images (only those in the author's own folder)
        const keys = (post.photo_ids ? splitList(post.photo_ids) : [post.photo_id]).filter((key) =>
          isKeyIn(key, userImagePrefix(user.userId)),
        );
        if (keys.length > 0) await env.R2.delete(keys);

        await env.DB.batch([
          env.DB.prepare("DELETE FROM post_likes WHERE post_id = ?").bind(
            postId,
          ),
          env.DB.prepare("DELETE FROM posts WHERE id = ?").bind(postId),
        ]);

        return json({ success: true, message: "Post deleted successfully" });
      }

      // ════════════════════════════════════════════
      // FEEDBACK
      // ════════════════════════════════════════════

      // POST /api/feedback  – Send feedback from the app
      if (route("POST", /^\/api\/feedback$/)) {
        requireUser(user);
        await rateLimit(env.WRITE_LIMITER, `write:${user.userId}`);
        const { category, message } = await readJson(request);
        const text = typeof message === "string" ? message.trim() : "";

        if (!FEEDBACK_CATEGORIES.includes(category)) {
          return json({ error: "Invalid category" }, 400);
        }
        if (text.length < 5) {
          return json({ error: "Please write a little more", code: "feedback_too_short" }, 400);
        }
        if (text.length > FEEDBACK_MAX_LENGTH) {
          return json(
            { error: `Feedback is too long (max ${FEEDBACK_MAX_LENGTH} characters)`, code: "feedback_too_long", limit: FEEDBACK_MAX_LENGTH },
            400,
          );
        }

        await env.DB.prepare(
          "INSERT INTO feedback (user_id, category, message) VALUES (?, ?, ?)",
        )
          .bind(user.userId, category, text)
          .run();

        return json({ success: true }, 201);
      }

      // Connections, Discover, chat requests, chats, push tokens (src/social.js)
      const socialResponse = await handleSocial({
        request,
        env,
        ctx,
        user,
        method,
        route,
        searchParams,
        rateLimit,
      });
      if (socialResponse) return socialResponse;

      // ── Fallback ─────────────────────────────────
      return json({ error: "Not found" }, 404);
    } catch (err) {
      if (err instanceof HttpError) {
        return json(
          err.code ? { error: err.message, code: err.code, ...err.extra } : { error: err.message },
          err.status,
        );
      }
      console.error(`Unhandled error on ${method} ${pathname}:`, err);
      return json({ error: "Server error" }, 500);
    }
}

export default {
  // A renewed login token goes back in the X-New-Token header; the app saves it
  async fetch(request, env, ctx) {
    setPublicUrl(env.PUBLIC_URL); // live server or staging: image links use its own address
    const response = await handleRequest(request, env, ctx);
    const renewed = renewedTokens.get(request);
    if (!renewed || response.status === 101) return response; // 101: WebSocket
    const headers = new Headers(response.headers);
    headers.set("X-New-Token", renewed);
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  },

  // Cron (see wrangler.toml): removes ended chats so those pairs can meet again
  async scheduled(_event, env, ctx) {
    // A failed job is logged
    const job = (name, promise) =>
      ctx.waitUntil(
        promise.catch((err) => {
          console.error(`${name} failed:`, err);
        }),
      );
    job("chat clean-up", cleanUpExpiredChats(env).then((count) => console.log(`Cleaned up ${count} ended chats`)));
    job("upload clean-up", cleanUpUploads(env).then((count) => console.log(`Deleted ${count} unused uploads`)));
    // Logins unused for longer than a token lasts can't be used any more
    job(
      "session clean-up",
      env.DB.prepare("DELETE FROM sessions WHERE COALESCE(last_seen_at, created_at) < ?")
        .bind(new Date(Date.now() - (TOKEN_DAYS + 1) * 24 * 3600 * 1000).toISOString())
        .run(),
    );
  },
};
