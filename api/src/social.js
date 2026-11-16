/**
 * Connections and chat (18+ personal accounts only).
 *
 * Two people can chat only when connected:
 *   • a Discover match (both swiped right),
 *   • an accepted "request to chat",
 *   • or they follow each other.
 * A chat lasts 24 h (72 h if either person has Plus; a Plus member can also
 * "keep" up to 3 chats so they don't expire). When it ends, the connection ends too: matched or
 * requested pairs have to connect again (mutual followers can just start a new chat).
 * Venues can't chat. Blocking ends everything between two people.
 */
import { DurableObject } from "cloudflare:workers";
import {
  COMPLETE_PROFILE_SQL,
  HttpError,
  NOT_BLOCKED_SQL,
  ageFrom,
  chatHoursFor,
  dayStartIso,
  getPlan,
  isBlockedEitherWay,
  json,
  limitText,
  logUsage,
  parseId,
  planLimits,
  readJson,
  requireDailyAllowance,
  requireFeature,
  requireUser,
  toImageUrl,
  upcomingCutoff,
} from "./shared.js";

// Chat length comes from the plans (24 h Free, 72 h if either person has Plus);
// see PLAN_LIMITS / chatHoursFor in shared.js
const KEPT_UNTIL = "9999-12-31T00:00:00.000Z"; // a kept chat's expires_at
const ADULT_AGE = 18;
const PASS_HIDE_DAYS = 7; // a left swipe hides that person for a week
const DECLINE_QUIET_DAYS = 7; // after a decline, new requests are silently ignored
const MESSAGE_MAX = 1000;
const DISCOVER_LIMIT = 20;

const nowIso = () => new Date().toISOString();
const daysAgoIso = (days) => new Date(Date.now() - days * 86400000).toISOString();
const pair = (a, b) => (a < b ? [a, b] : [b, a]);

/** "YYYY-MM-DD": people born on or before this date are adults. */
function adultBirthCutoff() {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - ADULT_AGE);
  return d.toISOString().slice(0, 10);
}

// ── Who may use chat ─────────────────────────────

/**
 * The caller must be a personal account, have a date of birth and be 18+.
 * Codes let the app show the right screen (ask for birth date / 18+ notice).
 */
async function requireAdultUser(db, user) {
  requireUser(user);
  const me = await db
    .prepare(
      `SELECT ld.id, ld.user_type, ld.birth_date, ${COMPLETE_PROFILE_SQL("up")} AS complete
       FROM login_data ld LEFT JOIN user_profile up ON up.id = ld.id WHERE ld.id = ?`,
    )
    .bind(user.userId)
    .first();
  if (!me || me.user_type !== 1) {
    throw new HttpError(403, "Only personal accounts can use chat", "users_only");
  }
  if (!me.birth_date) {
    throw new HttpError(428, "Date of birth needed", "birth_date_required");
  }
  if (ageFrom(me.birth_date) < ADULT_AGE) {
    throw new HttpError(403, "Chat and Discover are 18+", "under_18");
  }
  if (!me.complete) {
    throw new HttpError(403, "Complete your profile first", "profile_incomplete");
  }
  return me;
}

/** True if this account is an 18+ personal account with a complete profile. */
async function isAdultUser(db, id) {
  const row = await db
    .prepare(
      `SELECT ld.user_type, ld.birth_date, ${COMPLETE_PROFILE_SQL("up")} AS complete
       FROM login_data ld LEFT JOIN user_profile up ON up.id = ld.id WHERE ld.id = ?`,
    )
    .bind(id)
    .first();
  return (
    !!row &&
    row.user_type === 1 &&
    !!row.birth_date &&
    ageFrom(row.birth_date) >= ADULT_AGE &&
    !!row.complete
  );
}

/**
 * The other person must be an 18+ personal account and not blocked either way.
 * Anything else looks like "not found" (never reveals someone's age).
 */
async function requireReachable(db, meId, targetId) {
  if (targetId === meId) throw new HttpError(400, "That's you", "self");
  if (!(await isAdultUser(db, targetId)) || (await isBlockedEitherWay(db, meId, targetId))) {
    throw new HttpError(404, "Not available", "not_available");
  }
}

async function isMutualFollow(db, a, b) {
  const row = await db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM follows WHERE follower_id = ? AND following_id = ?)
            + (SELECT COUNT(*) FROM follows WHERE follower_id = ? AND following_id = ?) AS n`,
    )
    .bind(a, b, b, a)
    .first();
  return row.n === 2;
}

async function activeChatBetween(db, a, b) {
  const [x, y] = pair(a, b);
  return db
    .prepare("SELECT * FROM chats WHERE user_a = ? AND user_b = ? AND expires_at > ?")
    .bind(x, y, nowIso())
    .first();
}

// ── Ending / starting connections ────────────────

/**
 * Statements that remove everything between two people: chat, messages,
 * swipes and requests. Used when blocking, ending a chat and on expiry.
 */
export function endConnectionStatements(db, a, b) {
  const [x, y] = pair(a, b);
  return [
    db.prepare(
      "DELETE FROM messages WHERE chat_id IN (SELECT id FROM chats WHERE user_a = ? AND user_b = ?)",
    ).bind(x, y),
    db.prepare(
      "DELETE FROM chat_reads WHERE chat_id IN (SELECT id FROM chats WHERE user_a = ? AND user_b = ?)",
    ).bind(x, y),
    db.prepare("DELETE FROM chats WHERE user_a = ? AND user_b = ?").bind(x, y),
    db.prepare(
      "DELETE FROM swipes WHERE (swiper_id = ? AND target_id = ?) OR (swiper_id = ? AND target_id = ?)",
    ).bind(a, b, b, a),
    db.prepare(
      "DELETE FROM chat_requests WHERE status = 'pending' AND ((from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?))",
    ).bind(a, b, b, a),
  ];
}

/** Statements removing all of one account's chat data (account deletion). */
export function deleteSocialDataStatements(db, userId) {
  return [
    db.prepare(
      "DELETE FROM messages WHERE chat_id IN (SELECT id FROM chats WHERE user_a = ? OR user_b = ?)",
    ).bind(userId, userId),
    db.prepare(
      "DELETE FROM chat_reads WHERE chat_id IN (SELECT id FROM chats WHERE user_a = ? OR user_b = ?)",
    ).bind(userId, userId),
    db.prepare("DELETE FROM chat_reads WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM chats WHERE user_a = ? OR user_b = ?").bind(userId, userId),
    db.prepare("DELETE FROM swipes WHERE swiper_id = ? OR target_id = ?").bind(userId, userId),
    db.prepare("DELETE FROM chat_requests WHERE from_id = ? OR to_id = ?").bind(userId, userId),
    db.prepare("DELETE FROM push_tokens WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM uploads WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM email_codes WHERE user_id = ?").bind(userId),
  ];
}

/** Creates the pair's chat (after clearing an old, expired one). Returns its id. */
async function createChat(db, a, b, source) {
  const [x, y] = pair(a, b);
  const created = new Date();
  const hours = await chatHoursFor(db, a, b);
  const expires = new Date(created.getTime() + hours * 3600 * 1000);
  const results = await db.batch([
    ...endConnectionStatements(db, a, b),
    db.prepare(
      "INSERT INTO chats (user_a, user_b, source, created_at, expires_at) VALUES (?, ?, ?, ?, ?)",
    ).bind(x, y, source, created.toISOString(), expires.toISOString()),
    // Requests between them count as answered
    db.prepare(
      `UPDATE chat_requests SET status = 'accepted', respond_date = ?
       WHERE status = 'pending' AND ((from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?))`,
    ).bind(created.toISOString(), a, b, b, a),
  ]);
  return results[results.length - 2].meta.last_row_id;
}

// ── Profile helpers ──────────────────────────────

/** Small public card of a person: id, username, first name, photo. */
async function personCard(db, id) {
  const row = await db
    .prepare("SELECT id, username, first_name, last_name, profile_photo FROM user_profile WHERE id = ?")
    .bind(id)
    .first();
  return row ? { ...row, profile_photo: toImageUrl(row.profile_photo) } : null;
}

/**
 * What the "chat" button on someone's profile should do, from the caller's side:
 *   unavailable | none | requested | incoming | can_message | active
 */
export async function chatStatusFor(db, meId, otherId) {
  if (meId === otherId || !(await isAdultUser(db, meId)) || !(await isAdultUser(db, otherId))) {
    return { chat_status: "unavailable" };
  }
  if (await isBlockedEitherWay(db, meId, otherId)) return { chat_status: "unavailable" };
  const chat = await activeChatBetween(db, meId, otherId);
  if (chat) return { chat_status: "active", chat_id: chat.id };
  if (await isMutualFollow(db, meId, otherId)) return { chat_status: "can_message" };
  const request = await db
    .prepare(
      `SELECT id, from_id FROM chat_requests WHERE status = 'pending'
       AND ((from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)) LIMIT 1`,
    )
    .bind(meId, otherId, otherId, meId)
    .first();
  if (request?.from_id === meId) return { chat_status: "requested" };
  if (request) return { chat_status: "incoming", request_id: request.id };
  return { chat_status: "none" };
}

// ── Push notifications (Expo) ────────────────────

const PUSH_TEXT = {
  en: {
    match: ["It's a match!", "You and {name} like each other. Say hi!"],
    request: ["New chat request", "{name} wants to chat with you."],
    accepted: ["Request accepted", "{name} accepted your chat request."],
  },
  ka: {
    match: ["დაკავშირდით!", "თქვენ და {name} ერთმანეთი მოგეწონათ. მიესალმეთ!"],
    request: ["ჩატის ახალი მოთხოვნა", "{name} გთავაზობთ ჩატს."],
    accepted: ["მოთხოვნა მიღებულია", "{name}-მა მიიღო თქვენი ჩატის მოთხოვნა."],
  },
  ru: {
    match: ["Это взаимно!", "Вы и {name} понравились друг другу. Поздоровайтесь!"],
    request: ["Новый запрос на чат", "{name} хочет пообщаться с вами."],
    accepted: ["Запрос принят", "{name} принял(а) ваш запрос на чат."],
  },
};

/**
 * Sends a push to every device of `userId`. `message` is either
 * { kind: "match"|"request"|"accepted", name } (translated per device) or
 * { title, body } for chat messages. Never throws.
 */
async function sendPush(env, userId, message, data = {}) {
  try {
    const { results } = await env.DB.prepare(
      "SELECT token, language FROM push_tokens WHERE user_id = ?",
    )
      .bind(userId)
      .all();
    if (results.length === 0) return;
    const payload = results.map(({ token, language }) => {
      let { title, body } = message;
      if (message.kind) {
        const [t, b] = (PUSH_TEXT[language] ?? PUSH_TEXT.en)[message.kind];
        title = t;
        body = b.replace("{name}", message.name);
      }
      return { to: token, title, body, sound: "default", data };
    });
    await fetch("https://exp.host/--/api/v2/push/send", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    console.error("Push failed:", err?.message);
  }
}

/** Tells everyone connected to the chat's live room (Durable Object). */
async function broadcast(env, chatId, event) {
  try {
    const room = env.CHAT_ROOMS.get(env.CHAT_ROOMS.idFromName(String(chatId)));
    await room.fetch("https://chat-room/broadcast", {
      method: "POST",
      body: JSON.stringify(event),
    });
  } catch (err) {
    console.error("Broadcast failed:", err?.message);
  }
}

/**
 * Tells a person's open apps that their chats changed (new message, request,
 * match, chat ended), so the Chat tab badge and chat list refresh right away.
 * Each person has an "inbox" room: the same kind of Durable Object as a chat
 * room, named "user:<id>".
 */
async function notifyInbox(env, userId) {
  try {
    const inbox = env.CHAT_ROOMS.get(env.CHAT_ROOMS.idFromName(`user:${userId}`));
    await inbox.fetch("https://chat-room/broadcast", {
      method: "POST",
      body: JSON.stringify({ type: "inbox" }),
    });
  } catch (err) {
    console.error("Inbox notify failed:", err?.message);
  }
}

// ── Routes ───────────────────────────────────────

/**
 * Handles /api/me/*, /api/discover*, /api/chat-requests*, /api/chats*, /api/push-token.
 * Returns a Response, or null if the path isn't a social route.
 */
export async function handleSocial({ request, env, ctx, user, method, route, searchParams, rateLimit }) {
  const db = env.DB;
  let match;

  // GET /api/me/social  – Can I use Discover and chat? (decides which screen to show)
  if (route("GET", /^\/api\/me\/social$/)) {
    requireUser(user);
    const me = await db
      .prepare(
        `SELECT ld.user_type, ld.birth_date, ${COMPLETE_PROFILE_SQL("up")} AS complete
         FROM login_data ld LEFT JOIN user_profile up ON up.id = ld.id WHERE ld.id = ?`,
      )
      .bind(user.userId)
      .first();
    const isUser = me?.user_type === 1;
    const { plan } = await getPlan(db, user.userId);
    return json({
      is_user: isUser,
      has_birth_date: !!me?.birth_date,
      is_adult: isUser && !!me?.birth_date && ageFrom(me.birth_date) >= ADULT_AGE,
      profile_complete: !!me?.complete,
      chat_hours: planLimits(plan).chat_hours,
    });
  }

  // GET /api/chats/unread  – For the Chat tab badge: how many PEOPLE are waiting on
  // you, i.e. chats with unread messages (5 messages from one person count as 1)
  // + waiting chat requests.
  // Answers zeros (instead of an error) for accounts that can't use chat.
  if (route("GET", /^\/api\/chats\/unread$/)) {
    requireUser(user);
    if (!(await isAdultUser(db, user.userId))) return json({ messages: 0, requests: 0 });
    const counts = await db
      .prepare(
        `SELECT
           (SELECT COUNT(DISTINCT m.chat_id) FROM messages m
              JOIN chats c ON c.id = m.chat_id
            WHERE (c.user_a = ? OR c.user_b = ?) AND c.expires_at > ?
              AND m.sender_id != ?
              AND m.id > COALESCE((SELECT last_read_id FROM chat_reads
                                   WHERE chat_id = c.id AND user_id = ?), 0)) AS messages,
           (SELECT COUNT(*) FROM chat_requests r
            WHERE r.to_id = ? AND r.status = 'pending' AND ${NOT_BLOCKED_SQL("r.from_id")}) AS requests`,
      )
      .bind(user.userId, user.userId, nowIso(), user.userId, user.userId, user.userId, user.userId, user.userId)
      .first();
    return json(counts);
  }

  // GET /api/me/ws  – Live "your chats changed" signals (WebSocket to your inbox room).
  // Each signal is just {"type":"inbox"}; the app then re-reads the badge / chat list.
  if (route("GET", /^\/api\/me\/ws$/)) {
    const me = await requireAdultUser(db, user);
    if (request.headers.get("Upgrade") !== "websocket") {
      return json({ error: "Expected a WebSocket" }, 426);
    }
    const inbox = env.CHAT_ROOMS.get(env.CHAT_ROOMS.idFromName(`user:${me.id}`));
    return inbox.fetch(`https://chat-room/connect?user=${me.id}`, request);
  }

  // PUT /api/me/birth-date  – One-time: accounts made before sign-up asked for it
  if (route("PUT", /^\/api\/me\/birth-date$/)) {
    requireUser(user);
    const { birth_date } = await readJson(request);
    const me = await db
      .prepare("SELECT user_type, birth_date FROM login_data WHERE id = ?")
      .bind(user.userId)
      .first();
    if (!me || me.user_type !== 1) {
      throw new HttpError(403, "Only personal accounts", "users_only");
    }
    if (me.birth_date) {
      throw new HttpError(409, "Date of birth is already set", "birth_date_set");
    }
    const age = ageFrom(birth_date);
    if (age === null || age > 120) {
      throw new HttpError(400, "Invalid date of birth", "invalid_birth_date");
    }
    await db.prepare("UPDATE login_data SET birth_date = ? WHERE id = ?")
      .bind(birth_date, user.userId)
      .run();
    return json({ has_birth_date: true, is_adult: age >= ADULT_AGE });
  }

  // GET /api/discover  – People to swipe on, best matches first
  if (route("GET", /^\/api\/discover$/)) {
    const me = await requireAdultUser(db, user);
    await rateLimit(env.SEARCH_LIMITER, `search:${me.id}`);
    const now = nowIso();
    const upcoming = upcomingCutoff();

    const { results: people } = await db
      .prepare(
        `SELECT up.id, up.username, up.first_name, up.bio_text, up.profile_photo, ld.birth_date,
                (SELECT COUNT(*) FROM event_interests mine
                   JOIN event_interests theirs ON theirs.event_id = mine.event_id
                   JOIN events e ON e.id = mine.event_id
                 WHERE mine.user_id = ? AND theirs.user_id = up.id AND e.starts_at >= ?) AS shared_events,
                (SELECT COUNT(*) FROM venue_favorites mine
                   JOIN venue_favorites theirs ON theirs.venue_id = mine.venue_id
                 WHERE mine.user_id = ? AND theirs.user_id = up.id) AS shared_venues,
                (SELECT COUNT(*) FROM user_music mine
                   JOIN user_music theirs ON theirs.genre = mine.genre
                 WHERE mine.user_id = ? AND theirs.user_id = up.id) AS shared_music,
                (SELECT COUNT(*) FROM user_venue_types mine
                   JOIN user_venue_types theirs ON theirs.type = mine.type
                 WHERE mine.user_id = ? AND theirs.user_id = up.id) AS shared_places
         FROM user_profile up
         JOIN login_data ld ON ld.id = up.id
         WHERE up.id != ?
           AND ld.user_type = 1
           AND ld.birth_date IS NOT NULL AND ld.birth_date <= ?
           AND up.username IS NOT NULL
           AND up.is_hidden = 0
           AND ${COMPLETE_PROFILE_SQL("up")}
           AND ${NOT_BLOCKED_SQL("up.id")}
           -- not already liked by me (waiting), and not passed in the last week
           AND up.id NOT IN (SELECT target_id FROM swipes
                             WHERE swiper_id = ? AND (liked = 1 OR create_date >= ?))
           -- not already chatting
           AND up.id NOT IN (SELECT CASE WHEN user_a = ? THEN user_b ELSE user_a END
                             FROM chats WHERE (user_a = ? OR user_b = ?) AND expires_at > ?)
           -- no open request either way
           AND up.id NOT IN (SELECT to_id FROM chat_requests WHERE from_id = ? AND status = 'pending')
           AND up.id NOT IN (SELECT from_id FROM chat_requests WHERE to_id = ? AND status = 'pending')
         ORDER BY (shared_events * 3 + shared_venues + shared_music + shared_places) DESC,
                  (up.profile_photo IS NOT NULL) DESC,
                  RANDOM()
         LIMIT ?`,
      )
      .bind(
        me.id, upcoming, me.id, me.id, me.id,
        me.id, adultBirthCutoff(),
        me.id, me.id,
        me.id, daysAgoIso(PASS_HIDE_DAYS),
        me.id, me.id, me.id, now,
        me.id, me.id,
        DISCOVER_LIMIT,
      )
      .all();

    if (people.length === 0) return json([]);

    // Details for each card in one round trip: events and venues in common,
    // recent photos and their music / place preferences (plus mine, last)
    const PER_PERSON = 5;
    const details = await db.batch([
      ...people.flatMap((p) => [
        db.prepare(
          `SELECT e.id, e.title, e.starts_at FROM event_interests mine
             JOIN event_interests theirs ON theirs.event_id = mine.event_id
             JOIN events e ON e.id = mine.event_id
           WHERE mine.user_id = ? AND theirs.user_id = ? AND e.starts_at >= ?
           ORDER BY e.starts_at LIMIT 2`,
        ).bind(me.id, p.id, upcoming),
        db.prepare(
          `SELECT v.id, v.title FROM venue_favorites mine
             JOIN venue_favorites theirs ON theirs.venue_id = mine.venue_id
             JOIN venue_profile v ON v.id = mine.venue_id
           WHERE mine.user_id = ? AND theirs.user_id = ? LIMIT 3`,
        ).bind(me.id, p.id),
        db.prepare(
          "SELECT photo_id FROM posts WHERE user_id = ? AND photo_id IS NOT NULL ORDER BY create_date DESC LIMIT 3",
        ).bind(p.id),
        db.prepare("SELECT genre FROM user_music WHERE user_id = ?").bind(p.id),
        db.prepare("SELECT type FROM user_venue_types WHERE user_id = ?").bind(p.id),
      ]),
      db.prepare("SELECT genre FROM user_music WHERE user_id = ?").bind(me.id),
      db.prepare("SELECT type FROM user_venue_types WHERE user_id = ?").bind(me.id),
    ]);
    const myMusic = details[details.length - 2].results.map((row) => row.genre);
    const myPlaces = details[details.length - 1].results.map((row) => row.type);

    // "Vibe": how much of the smaller list overlaps, music and places averaged (0–100)
    const overlap = (a, b) => {
      const shared = a.filter((key) => b.includes(key));
      return { shared, score: Math.min(a.length, b.length) ? shared.length / Math.min(a.length, b.length) : 0 };
    };

    return json(
      people.map((p, i) => {
        const at = (k) => details[i * PER_PERSON + k].results;
        const music = at(3).map((row) => row.genre);
        const venueTypes = at(4).map((row) => row.type);
        const musicMatch = overlap(myMusic, music);
        const placeMatch = overlap(myPlaces, venueTypes);
        return {
          id: p.id,
          username: p.username,
          first_name: p.first_name,
          age: ageFrom(p.birth_date),
          bio: p.bio_text || "",
          profile_photo: toImageUrl(p.profile_photo),
          shared_events: at(0),
          shared_venues: at(1),
          photos: at(2).map((row) => toImageUrl(row.photo_id)),
          music,
          venue_types: venueTypes,
          shared_music: musicMatch.shared,
          shared_venue_types: placeMatch.shared,
          vibe: Math.round(((musicMatch.score + placeMatch.score) / 2) * 100),
        };
      }),
    );
  }

  // POST /api/discover/swipe  { target_id, like }  – A match opens a chat
  if (route("POST", /^\/api\/discover\/swipe$/)) {
    const me = await requireAdultUser(db, user);
    await rateLimit(env.SEARCH_LIMITER, `search:${me.id}`);
    const body = await readJson(request);
    const targetId = parseId(body.target_id);
    const like = body.like === true;
    await requireReachable(db, me.id, targetId);
    if (await activeChatBetween(db, me.id, targetId)) {
      throw new HttpError(409, "Already chatting", "already_connected");
    }
    // Free plan: a daily number of Connects (Skips are unlimited)
    if (like) await requireDailyAllowance(db, me.id, "connect", "connects_per_day");

    await db.batch([
      db.prepare(
        `INSERT INTO swipes (swiper_id, target_id, liked, create_date) VALUES (?, ?, ?, ?)
         ON CONFLICT (swiper_id, target_id) DO UPDATE SET liked = excluded.liked, create_date = excluded.create_date`,
      ).bind(me.id, targetId, like ? 1 : 0, nowIso()),
      ...(like ? [logUsage(db, me.id, "connect", targetId)] : []),
    ]);

    if (!like) return json({ match: false });

    const theyLikeMe = await db
      .prepare("SELECT 1 FROM swipes WHERE swiper_id = ? AND target_id = ? AND liked = 1")
      .bind(targetId, me.id)
      .first();
    if (!theyLikeMe) return json({ match: false });

    // Both swiped right: it's a match
    const chatId = await createChat(db, me.id, targetId, "match");
    const [mine, theirs] = await Promise.all([personCard(db, me.id), personCard(db, targetId)]);
    ctx.waitUntil(
      Promise.all([
        sendPush(env, targetId, { kind: "match", name: mine?.username ?? "" }, { chat_id: chatId }),
        notifyInbox(env, targetId),
      ]),
    );
    return json({ match: true, chat_id: chatId, user: theirs });
  }

  // POST /api/discover/undo  { target_id }  – Plus: take back a Skip, so that
  // person can be shown (and connected with) again
  if (route("POST", /^\/api\/discover\/undo$/)) {
    const me = await requireAdultUser(db, user);
    await requireFeature(db, me.id, "undo_skip");
    const targetId = parseId((await readJson(request)).target_id);
    const result = await db
      .prepare("DELETE FROM swipes WHERE swiper_id = ? AND target_id = ? AND liked = 0")
      .bind(me.id, targetId)
      .run();
    if (result.meta.changes === 0) throw new HttpError(404, "Nothing to undo", "nothing_to_undo");
    return json({ undone: targetId });
  }

  // POST /api/chat-requests  { to_id }  – "Request to chat" from a profile
  if (route("POST", /^\/api\/chat-requests$/)) {
    const me = await requireAdultUser(db, user);
    await rateLimit(env.WRITE_LIMITER, `write:${me.id}`);
    const toId = parseId((await readJson(request)).to_id);
    await requireReachable(db, me.id, toId);

    const chat = await activeChatBetween(db, me.id, toId);
    if (chat) return json({ status: "active", chat_id: chat.id });
    if (await isMutualFollow(db, me.id, toId)) return json({ status: "can_message" });

    const pending = await db
      .prepare(
        `SELECT id, from_id FROM chat_requests WHERE status = 'pending'
         AND ((from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)) LIMIT 1`,
      )
      .bind(me.id, toId, toId, me.id)
      .first();
    if (pending?.from_id === me.id) return json({ status: "requested" });
    if (pending) {
      // They already asked me: asking back means yes
      const chatId = await createChat(db, me.id, toId, "request");
      const mine = await personCard(db, me.id);
      ctx.waitUntil(
        Promise.all([
          sendPush(env, toId, { kind: "accepted", name: mine?.username ?? "" }, { chat_id: chatId }),
          notifyInbox(env, toId),
        ]),
      );
      return json({ status: "active", chat_id: chatId });
    }

    // Free plan: a daily number of new requests (taking one back gives it back)
    await requireDailyAllowance(db, me.id, "chat_request", "chat_requests_per_day");

    // Declined recently: look like it worked, but don't bother them again
    // (it uses up a request like a real one, so the decline stays invisible)
    const declined = await db
      .prepare(
        `SELECT 1 FROM chat_requests WHERE from_id = ? AND to_id = ? AND status = 'declined'
         AND respond_date >= ? LIMIT 1`,
      )
      .bind(me.id, toId, daysAgoIso(DECLINE_QUIET_DAYS))
      .first();
    if (declined) {
      await logUsage(db, me.id, "chat_request", toId).run();
      return json({ status: "requested" });
    }

    await db.batch([
      db.prepare(
        "INSERT INTO chat_requests (from_id, to_id, status, create_date) VALUES (?, ?, 'pending', ?)",
      ).bind(me.id, toId, nowIso()),
      logUsage(db, me.id, "chat_request", toId),
    ]);
    const mine = await personCard(db, me.id);
    ctx.waitUntil(
      Promise.all([
        sendPush(env, toId, { kind: "request", name: mine?.username ?? "" }, { screen: "requests" }),
        notifyInbox(env, toId),
      ]),
    );
    return json({ status: "requested" }, 201);
  }

  // DELETE /api/chat-requests/to/:userId  – Take back my request to this person.
  // If it was sent today, today's allowance gets it back.
  if ((match = route("DELETE", /^\/api\/chat-requests\/to\/([^/]+)$/))) {
    const me = await requireAdultUser(db, user);
    const toId = parseId(match[1]);
    await db.batch([
      db.prepare("DELETE FROM chat_requests WHERE from_id = ? AND to_id = ? AND status = 'pending'").bind(me.id, toId),
      // Only the latest of today's entries for this person (one request = one entry)
      db.prepare(
        `DELETE FROM usage_log WHERE rowid = (
           SELECT rowid FROM usage_log WHERE user_id = ? AND kind = 'chat_request' AND target_id = ? AND created_at >= ?
           ORDER BY created_at DESC LIMIT 1)`,
      ).bind(me.id, toId, dayStartIso()),
    ]);
    ctx.waitUntil(notifyInbox(env, toId));
    return json({ status: "none" });
  }

  // GET /api/chat-requests  – Requests waiting for my answer
  if (route("GET", /^\/api\/chat-requests$/)) {
    const me = await requireAdultUser(db, user);
    const { results } = await db
      .prepare(
        `SELECT r.id, r.create_date, up.id AS user_id, up.username, up.first_name, up.profile_photo
         FROM chat_requests r
         JOIN user_profile up ON up.id = r.from_id
         WHERE r.to_id = ? AND r.status = 'pending' AND ${NOT_BLOCKED_SQL("r.from_id")}
         ORDER BY r.create_date DESC`,
      )
      .bind(me.id, me.id, me.id)
      .all();
    return json(results.map((r) => ({ ...r, profile_photo: toImageUrl(r.profile_photo) })));
  }

  // PUT /api/chat-requests/:id  { accept }  – Accept (opens a chat) or decline
  if ((match = route("PUT", /^\/api\/chat-requests\/([^/]+)$/))) {
    const me = await requireAdultUser(db, user);
    const requestId = parseId(match[1]);
    const { accept } = await readJson(request);
    const row = await db
      .prepare("SELECT * FROM chat_requests WHERE id = ? AND to_id = ? AND status = 'pending'")
      .bind(requestId, me.id)
      .first();
    if (!row) return json({ error: "Request not found" }, 404);

    if (accept !== true) {
      await db.prepare("UPDATE chat_requests SET status = 'declined', respond_date = ? WHERE id = ?")
        .bind(nowIso(), requestId)
        .run();
      return json({ status: "declined" });
    }
    await requireReachable(db, me.id, row.from_id);
    const chatId = await createChat(db, me.id, row.from_id, "request");
    const mine = await personCard(db, me.id);
    ctx.waitUntil(
      Promise.all([
        sendPush(env, row.from_id, { kind: "accepted", name: mine?.username ?? "" }, { chat_id: chatId }),
        notifyInbox(env, row.from_id),
      ]),
    );
    return json({ status: "active", chat_id: chatId });
  }

  // GET /api/chats  – My active chats, newest activity first
  if (route("GET", /^\/api\/chats$/)) {
    const me = await requireAdultUser(db, user);
    const { results } = await db
      .prepare(
        `SELECT c.id, c.source, c.created_at, c.expires_at, c.kept_by,
                up.id AS user_id, up.username, up.first_name, up.profile_photo,
                m.body AS last_body, m.sender_id AS last_sender_id, m.create_date AS last_date,
                (SELECT COUNT(*) FROM messages x
                  WHERE x.chat_id = c.id AND x.sender_id != ?
                    AND x.id > COALESCE((SELECT last_read_id FROM chat_reads
                                         WHERE chat_id = c.id AND user_id = ?), 0)) AS unread
         FROM chats c
         JOIN user_profile up ON up.id = CASE WHEN c.user_a = ? THEN c.user_b ELSE c.user_a END
         LEFT JOIN messages m ON m.id = (SELECT MAX(id) FROM messages WHERE chat_id = c.id)
         WHERE (c.user_a = ? OR c.user_b = ?) AND c.expires_at > ?
           AND ${NOT_BLOCKED_SQL("up.id")}
         ORDER BY COALESCE(m.create_date, c.created_at) DESC`,
      )
      .bind(me.id, me.id, me.id, me.id, me.id, nowIso(), me.id, me.id)
      .all();
    return json(
      results.map(({ kept_by, ...r }) => ({
        ...r,
        profile_photo: toImageUrl(r.profile_photo),
        kept: kept_by != null, // kept chats don't expire
        kept_by_me: kept_by === me.id,
      })),
    );
  }

  // POST /api/chats  { user_id }  – Start a chat with someone who follows you back
  if (route("POST", /^\/api\/chats$/)) {
    const me = await requireAdultUser(db, user);
    const otherId = parseId((await readJson(request)).user_id);
    await requireReachable(db, me.id, otherId);
    const existing = await activeChatBetween(db, me.id, otherId);
    if (existing) return json({ chat_id: existing.id });
    if (!(await isMutualFollow(db, me.id, otherId))) {
      throw new HttpError(403, "You need to connect first", "not_connected");
    }
    const chatId = await createChat(db, me.id, otherId, "follow");
    ctx.waitUntil(notifyInbox(env, otherId));
    return json({ chat_id: chatId }, 201);
  }

  // Routes for one chat: check I'm in it and it hasn't ended
  const chatRoute =
    route("GET", /^\/api\/chats\/([^/]+)$/) ||
    route("GET", /^\/api\/chats\/([^/]+)\/messages$/) ||
    route("POST", /^\/api\/chats\/([^/]+)\/messages$/) ||
    route("PUT", /^\/api\/chats\/([^/]+)\/read$/) ||
    route("DELETE", /^\/api\/chats\/([^/]+)$/) ||
    route("GET", /^\/api\/chats\/([^/]+)\/ws$/) ||
    route("PUT", /^\/api\/chats\/([^/]+)\/keep$/) ||
    route("DELETE", /^\/api\/chats\/([^/]+)\/keep$/);
  if (!chatRoute) return handlePushToken({ request, env, user, route, rateLimit });

  const me = await requireAdultUser(db, user);
  const chatId = parseId(chatRoute[1]);
  const chat = await db
    .prepare("SELECT * FROM chats WHERE id = ? AND (user_a = ? OR user_b = ?)")
    .bind(chatId, me.id, me.id)
    .first();
  const otherId = chat ? (chat.user_a === me.id ? chat.user_b : chat.user_a) : null;
  if (!chat || chat.expires_at <= nowIso() || (await isBlockedEitherWay(db, me.id, otherId))) {
    throw new HttpError(410, "This chat has ended", "chat_ended");
  }

  // GET /api/chats/:id  – Chat info (other person, when it ends)
  if (method === "GET" && /^\/api\/chats\/[^/]+$/.test(new URL(request.url).pathname)) {
    return json({
      id: chat.id,
      source: chat.source,
      created_at: chat.created_at,
      expires_at: chat.expires_at,
      kept: chat.kept_by != null,
      kept_by_me: chat.kept_by === me.id,
      user: await personCard(db, otherId),
    });
  }

  // PUT /api/chats/:id/keep  – Plus: keep this chat (it stops expiring), up to
  //   PLAN_LIMITS.plus.kept_chats at a time
  // DELETE /api/chats/:id/keep – stop keeping it: a normal countdown starts again
  if (/\/keep$/.test(new URL(request.url).pathname)) {
    if (method === "PUT") {
      const plan = await requireFeature(db, me.id, "keep_chats");
      if (chat.kept_by != null) return json({ kept: true, kept_by_me: chat.kept_by === me.id });
      const { n } = await db
        .prepare("SELECT COUNT(*) AS n FROM chats WHERE kept_by = ? AND expires_at > ?")
        .bind(me.id, nowIso())
        .first();
      const limit = planLimits(plan).kept_chats;
      if (n >= limit) {
        const err = new HttpError(403, "You're keeping as many chats as you can", "kept_limit");
        err.extra = { limit };
        throw err;
      }
      await db.prepare("UPDATE chats SET kept_by = ?, expires_at = ? WHERE id = ?")
        .bind(me.id, KEPT_UNTIL, chatId)
        .run();
      ctx.waitUntil(notifyInbox(env, otherId));
      return json({ kept: true, kept_by_me: true, expires_at: KEPT_UNTIL });
    }
    // Only the person who kept it can stop keeping it
    if (chat.kept_by !== me.id) return json({ kept: chat.kept_by != null, kept_by_me: false });
    const hours = await chatHoursFor(db, me.id, otherId);
    const expires = new Date(Date.now() + hours * 3600 * 1000).toISOString();
    await db.prepare("UPDATE chats SET kept_by = NULL, expires_at = ? WHERE id = ?").bind(expires, chatId).run();
    ctx.waitUntil(notifyInbox(env, otherId));
    return json({ kept: false, kept_by_me: false, expires_at: expires });
  }

  // GET /api/chats/:id/ws  – Live updates (WebSocket to the chat's room)
  if (request.url.includes("/ws")) {
    if (request.headers.get("Upgrade") !== "websocket") {
      return json({ error: "Expected a WebSocket" }, 426);
    }
    const room = env.CHAT_ROOMS.get(env.CHAT_ROOMS.idFromName(String(chatId)));
    return room.fetch(`https://chat-room/connect?user=${me.id}`, request);
  }

  // GET /api/chats/:id/messages?before=  – 50 at a time, oldest first
  if (method === "GET") {
    const before = searchParams.get("before") ? parseId(searchParams.get("before")) : null;
    const { results } = await db
      .prepare(
        `SELECT id, sender_id, body, create_date FROM messages
         WHERE chat_id = ? AND (? IS NULL OR id < ?)
         ORDER BY id DESC LIMIT 50`,
      )
      .bind(chatId, before, before)
      .all();
    return json(results.reverse());
  }

  // POST /api/chats/:id/messages  { body }
  if (method === "POST") {
    await rateLimit(env.SEARCH_LIMITER, `search:${me.id}`);
    const { body } = await readJson(request);
    const text = limitText(typeof body === "string" ? body.trim() : "", MESSAGE_MAX, "body");
    if (!text) return json({ error: "Empty message" }, 400);
    const createDate = nowIso();
    const result = await db
      .prepare("INSERT INTO messages (chat_id, sender_id, body, create_date) VALUES (?, ?, ?, ?)")
      .bind(chatId, me.id, text, createDate)
      .run();
    const message = { id: result.meta.last_row_id, sender_id: me.id, body: text, create_date: createDate };
    // My own message counts as read
    await db.prepare(
      `INSERT INTO chat_reads (chat_id, user_id, last_read_id) VALUES (?, ?, ?)
       ON CONFLICT (chat_id, user_id) DO UPDATE SET last_read_id = excluded.last_read_id`,
    )
      .bind(chatId, me.id, message.id)
      .run();
    const mine = await personCard(db, me.id);
    ctx.waitUntil(
      Promise.all([
        broadcast(env, chatId, { type: "message", message }),
        notifyInbox(env, otherId),
        sendPush(
          env,
          otherId,
          { title: mine?.username ?? "", body: text.length > 120 ? `${text.slice(0, 117)}…` : text },
          { chat_id: chatId },
        ),
      ]),
    );
    return json(message, 201);
  }

  // PUT /api/chats/:id/read  { message_id }
  if (method === "PUT") {
    const messageId = parseId((await readJson(request)).message_id);
    await db.prepare(
      `INSERT INTO chat_reads (chat_id, user_id, last_read_id) VALUES (?, ?, ?)
       ON CONFLICT (chat_id, user_id) DO UPDATE SET last_read_id = MAX(last_read_id, excluded.last_read_id)`,
    )
      .bind(chatId, me.id, messageId)
      .run();
    return json({ success: true });
  }

  // DELETE /api/chats/:id  – End the chat now (the connection ends too)
  await db.batch(endConnectionStatements(db, me.id, otherId));
  ctx.waitUntil(Promise.all([broadcast(env, chatId, { type: "ended" }), notifyInbox(env, otherId)]));
  return json({ success: true });
}

/** PUT / DELETE /api/push-token  { token, platform, language } */
async function handlePushToken({ request, env, user, route, rateLimit }) {
  if (route("PUT", /^\/api\/push-token$/)) {
    requireUser(user);
    const { token, platform, language } = await readJson(request);
    if (typeof token !== "string" || !/^Expo(nent)?PushToken\[.+\]$/.test(token)) {
      return json({ error: "Invalid push token" }, 400);
    }
    await rateLimit(env.WRITE_LIMITER, `write:${user.userId}`);
    // A phone has one token. It's tied to this login (logging out removes it);
    // it only moves to another account when that account logs in on the phone
    // with a fresh session, and each account keeps at most 5 phones.
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO push_tokens (token, user_id, platform, language, update_date, session_id) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (token) DO UPDATE SET user_id = excluded.user_id, platform = excluded.platform,
           language = excluded.language, update_date = excluded.update_date, session_id = excluded.session_id`,
      ).bind(
        token,
        user.userId,
        String(platform ?? "").slice(0, 10),
        String(language ?? "en").slice(0, 5),
        nowIso(),
        user.sid ?? null,
      ),
      env.DB.prepare(
        `DELETE FROM push_tokens WHERE user_id = ? AND token NOT IN
           (SELECT token FROM push_tokens WHERE user_id = ? ORDER BY update_date DESC LIMIT 5)`,
      ).bind(user.userId, user.userId),
    ]);
    return json({ success: true });
  }
  if (route("DELETE", /^\/api\/push-token$/)) {
    requireUser(user);
    const { token } = await readJson(request);
    await env.DB.prepare("DELETE FROM push_tokens WHERE token = ? AND user_id = ?")
      .bind(String(token ?? ""), user.userId)
      .run();
    return json({ success: true });
  }
  return null;
}

// ── Scheduled clean-up (cron, every hour) ────────

/** Deletes ended chats with their messages, and lets those pairs meet again. */
export async function cleanUpExpiredChats(env) {
  const db = env.DB;
  const now = nowIso();

  // Kept chats whose keeper no longer has Plus go back to a normal countdown
  // (24 h from now, so nobody loses a chat without warning)
  await db
    .prepare(
      `UPDATE chats SET kept_by = NULL, expires_at = ?
       WHERE kept_by IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM subscriptions s
         WHERE s.user_id = chats.kept_by AND s.plan = 'plus' AND s.status != 'expired' AND s.expires_at > ?)`,
    )
    .bind(new Date(Date.now() + 24 * 3600 * 1000).toISOString(), now)
    .run();
  // Old usage entries aren't needed after a couple of days
  await db.prepare("DELETE FROM usage_log WHERE created_at < ?").bind(daysAgoIso(2)).run();

  const { results: ended } = await db
    .prepare("SELECT user_a, user_b FROM chats WHERE expires_at <= ?")
    .bind(now)
    .all();
  const statements = ended.flatMap((c) => endConnectionStatements(db, c.user_a, c.user_b));
  // Old passes and answered requests aren't needed any more
  statements.push(
    db.prepare("DELETE FROM swipes WHERE liked = 0 AND create_date < ?").bind(daysAgoIso(30)),
    db.prepare("DELETE FROM chat_requests WHERE status != 'pending' AND respond_date < ?").bind(daysAgoIso(30)),
  );
  // D1 batches are limited in size, so run in chunks
  for (let i = 0; i < statements.length; i += 50) {
    await db.batch(statements.slice(i, i + 50));
  }
  return ended.length;
}

// ── Live chat room (one Durable Object per chat) ─

/**
 * Keeps the open WebSockets of one chat and passes new messages to them.
 * Uses hibernation, so an idle room costs nothing.
 */
export class ChatRoom extends DurableObject {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/connect") {
      const { 0: client, 1: server } = new WebSocketPair();
      this.ctx.acceptWebSocket(server);
      return new Response(null, { status: 101, webSocket: client });
    }
    if (url.pathname === "/broadcast") {
      const text = await request.text();
      for (const socket of this.ctx.getWebSockets()) {
        try {
          socket.send(text);
        } catch {
          // closed socket – ignore
        }
      }
      if (JSON.parse(text).type === "ended") {
        for (const socket of this.ctx.getWebSockets()) socket.close(1000, "Chat ended");
      }
      return new Response("ok");
    }
    return new Response("Not found", { status: 404 });
  }

  // Keep-alive from the app
  webSocketMessage(socket, message) {
    if (message === "ping") socket.send("pong");
  }

  webSocketClose(socket, code) {
    try {
      socket.close(code, "Closing");
    } catch {
      // already closed
    }
  }
}
