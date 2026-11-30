import AsyncStorage from "@react-native-async-storage/async-storage";
import { router } from "expo-router";
import * as SecureStore from "expo-secure-store";
import { translate } from "./i18n";

// Two copies of the server (see api/wrangler.toml): the live one for real users and
// staging for testing, with its own database and images.
const SERVERS = {
  live: "https://night-life-api.cerberus-apps.workers.dev",
  staging: "https://night-life-api-staging.cerberus-apps.workers.dev",
};

// Development (npx expo start, development builds) uses staging, store builds the
// live server. EXPO_PUBLIC_API_URL overrides it (the preview profile in eas.json
// sets it to staging).
export const API_URL = process.env.EXPO_PUBLIC_API_URL || (__DEV__ ? SERVERS.staging : SERVERS.live);

// Session values are kept in SecureStore (encrypted), not AsyncStorage
const SESSION_KEYS = { token: "token", userId: "userId", userType: "userType" };

let sessionCache; // undefined = not loaded yet, null = logged out
let signingOut = false;

export class ApiError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status; // 0 = network error (offline, timeout…)
    this.code = code; // stable error id from the server, e.g. "username_taken"
  }
}

// Server error code → translated text. The server's own message is English and
// technical, so it's never shown; codes not listed here get a short "try again".
// Texts can use the numbers the server sends along (e.g. {limit}).
const ERROR_TEXTS = {
  email_taken: "auth.emailTaken",
  invalid_email: "auth.invalidEmail",
  username_taken: "auth.usernameTaken",
  invalid_username: "auth.usernameRules",
  weak_password: "auth.weakPassword",
  terms_required: "auth.termsRequired",
  missing_fields: "auth.allFieldsRequired",
  invalid_birth_date: "auth.birthDateInvalid",
  bot_check_failed: "auth.botCheckFailed",
  invalid_code: "verifyEmail.wrongCode",
  too_many_attempts: "verifyEmail.tooMany",
  code_recently_sent: "verifyEmail.waitMinute",
  already_verified: "verifyEmail.already",
  wrong_password: "settings.wrongPassword",
  too_many_uploads: "api.rateLimited",
  no_boosts_left: "venuePro.noBoostsLeft",
  already_boosted: "venuePro.alreadyBoosted",
  photo_limit: "errors.photoLimit",
  chat_ended: "chat.endedTitle",
  preferences_count: "preferences.needMoreText",
  file_type: "errors.fileType",
  file_too_large: "errors.fileTooLarge",
  invalid_image: "errors.invalidImage",
  too_many_files: "errors.tooManyFiles",
  too_many_photos: "errors.tooManyFiles",
  weekly_post_limit: "errors.weeklyPostLimit",
  review_too_short: "errors.reviewTooShort",
  too_long: "errors.tooLong",
  starts_at_past: "errors.startsAtPast",
  invalid_starts_at: "errors.startsAtInvalid",
  music_count: "errors.musicCount",
  daily_limit: "errors.dailyLimit",
  plus_required: "errors.plusRequired",
  pro_required: "errors.proRequired",
  profile_incomplete: "errors.profileIncomplete",
  birth_date_required: "errors.birthDateRequired",
  not_connected: "errors.notConnected",
  already_connected: "errors.alreadyConnected",
  nothing_to_undo: "errors.nothingToUndo",
  not_available: "errors.notAvailable",
  users_only: "errors.usersOnly",
  venues_only: "errors.venuesOnly",
  blocked: "errors.blocked",
  kept_limit: "errors.keptLimit",
  feedback_too_short: "errors.feedbackTooShort",
  feedback_too_long: "errors.feedbackTooLong",
};

const errorText = (data) => translate(ERROR_TEXTS[data?.code] ?? "api.failed", data ?? undefined);

/**
 * Returns { token, userId, userType } (strings) or null when logged out.
 */
export async function getSession() {
  if (sessionCache !== undefined) return sessionCache;

  let token = await SecureStore.getItemAsync(SESSION_KEYS.token);
  let userId = await SecureStore.getItemAsync(SESSION_KEYS.userId);
  let userType = await SecureStore.getItemAsync(SESSION_KEYS.userType);

  // One-time move of a session saved by older app versions in AsyncStorage
  if (!token) {
    const legacy = await AsyncStorage.multiGet(["token", "userId", "userType"]);
    const [legacyToken, legacyUserId, legacyUserType] = legacy.map(([, value]) => value);
    if (legacyToken) {
      await saveSession({
        token: legacyToken,
        userId: legacyUserId,
        userType: legacyUserType,
      });
      await AsyncStorage.multiRemove(["token", "userId", "userType"]);
      return sessionCache;
    }
  }

  sessionCache = token ? { token, userId, userType } : null;
  return sessionCache;
}

export async function saveSession({ token, userId, userType }) {
  const session = {
    token: String(token),
    userId: String(userId),
    userType: String(userType),
  };
  await SecureStore.setItemAsync(SESSION_KEYS.token, session.token);
  await SecureStore.setItemAsync(SESSION_KEYS.userId, session.userId);
  await SecureStore.setItemAsync(SESSION_KEYS.userType, session.userType);
  sessionCache = session;
  signingOut = false;
}

// Things that hold per-account data (favorites, interests, unread counts)
// register here and are cleared on every sign-out, so nothing carries over
// to the next account on the same phone.
const sessionEndListeners = new Set();
export function onSessionEnd(listener) {
  sessionEndListeners.add(listener);
  return () => sessionEndListeners.delete(listener);
}

export async function clearSession() {
  sessionEndListeners.forEach((listener) => listener());
  await SecureStore.deleteItemAsync(SESSION_KEYS.token);
  await SecureStore.deleteItemAsync(SESSION_KEYS.userId);
  await SecureStore.deleteItemAsync(SESSION_KEYS.userType);
  sessionCache = null;
}

/**
 * Clears the session and sends the user to the login screen.
 */
export async function signOut() {
  if (signingOut) return;
  signingOut = true;
  await clearSession();
  router.replace("/login");
}

/**
 * Calls the Night-Life API and returns the parsed JSON response.
 *
 * - Adds the auth token (unless `auth: false`).
 * - Sends plain objects as JSON and FormData as multipart.
 * - On 401 the session is cleared and the user is sent to login.
 * - Throws ApiError with a translated message on failure (see ERROR_TEXTS)
 *   (status 0 for network errors – these never log the user out).
 */
export async function api(path, { method = "GET", body, auth = true } = {}) {
  const headers = {};

  if (auth) {
    const session = await getSession();
    if (!session) {
      await signOut();
      throw new ApiError(401, translate("api.loginAgain"));
    }
    headers.Authorization = `Bearer ${session.token}`;
  }

  let payload = body;
  if (body !== undefined && !(body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(`${API_URL}${path}`, { method, headers, body: payload });
  } catch {
    throw new ApiError(0, translate("api.network"));
  }

  const data = await response.json().catch(() => null);

  // The server renews the login while the app is used (about once a day):
  // keep the fresh token, so the login only ends after 30 days unused
  const renewed = response.headers.get("X-New-Token");
  if (renewed && auth && sessionCache) {
    await saveSession({ ...sessionCache, token: renewed });
  }

  if (response.status === 401 && auth) {
    await signOut();
    throw new ApiError(401, translate("api.sessionExpired"));
  }

  // The account hasn't confirmed its email yet (the server refuses everything else)
  if (response.status === 403 && data?.code === "email_not_verified" && auth) {
    router.replace("/verify-email");
    throw new ApiError(403, translate("verifyEmail.title"), "email_not_verified");
  }

  if (response.status === 429) {
    throw new ApiError(429, translate("api.rateLimited"), "rate_limited");
  }

  if (!response.ok) {
    throw new ApiError(response.status, errorText(data), data?.code);
  }

  return data;
}
