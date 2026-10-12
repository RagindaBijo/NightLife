import { useSyncExternalStore } from "react";
import { api, onSessionEnd } from "./api";

/**
 * The account's plan (Free / Plus), from GET /api/me/plan. Screens use this
 * only to SHOW things (locks, the paywall); the server enforces every paid
 * feature itself, so changing the app can't unlock anything.
 *
 *   const { isPlus, features } = usePlan();
 *   features.write_review → true / false
 */
const FREE = {
  plan: "free",
  status: null,
  expires_at: null,
  product_id: null,
  source: null,
  features: { who_liked: false, write_review: false, events_tonight: false, undo_skip: false, keep_chats: false },
  // null = unlimited (same as PLAN_LIMITS in api/src/shared.js)
  limits: { connects_per_day: 20, chat_requests_per_day: 5, chat_hours: 24, kept_chats: 0, distance_km: 5 },
  used_today: { connects: 0, chat_requests: 0 },
  mock_payments: false,
};

let state = { ...FREE, loaded: false };
const listeners = new Set();
const emit = () => listeners.forEach((listener) => listener());
const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

onSessionEnd(() => {
  state = { ...FREE, loaded: false };
  emit();
});

/** Stores a plan answer from the server (GET /api/me/plan or a purchase). */
export function setPlan(data) {
  state = { ...state, ...data, loaded: true };
  emit();
}

/** Counts one use (or gives one back with -1) right away, e.g. after a Connect. */
export function countUse(kind, delta = 1) {
  const used = state.used_today ?? FREE.used_today;
  state = { ...state, used_today: { ...used, [kind]: Math.max(0, (used[kind] ?? 0) + delta) } };
  emit();
}

/** True when today's allowance for `limitKey` (e.g. "connects_per_day") is used up. */
export function isUsedUp(current, kind, limitKey) {
  const limit = current.limits?.[limitKey];
  return limit != null && (current.used_today?.[kind] ?? 0) >= limit;
}

export async function refreshPlan() {
  try {
    setPlan(await api("/api/me/plan"));
  } catch {
    // offline – keep the last known plan
  }
}

const select = () => state;
/**
 * { plan, isPlus, isVenuePro, features, limits, used_today, venue, … }
 * `venue` (venue accounts only): { limits, boosts, posts_this_week }
 */
export function usePlan() {
  const current = useSyncExternalStore(subscribe, select);
  return { ...current, isPlus: current.plan === "plus", isVenuePro: current.plan === "venue_pro" };
}
