import { useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { API_URL, api, getSession, onSessionEnd } from "./api";

/**
 * Unread messages + waiting chat requests, for the badge on the Chat tab.
 * Updated instantly: while the app is open it keeps a live connection to the
 * server, which signals whenever your chats change (a new message, request,
 * match, or a chat ending). Also re-checked every minute as a fallback, and
 * right away when chat screens call refreshUnread().
 */
const POLL_MS = 60000;
const WS_URL = API_URL.replace(/^http/, "ws");

// Screens that want to know when chats changed (the chat list, requests)
const inboxListeners = new Set();

/** Calls `listener` whenever the server signals that your chats changed. */
export function subscribeInbox(listener) {
  inboxListeners.add(listener);
  return () => inboxListeners.delete(listener);
}

/** Live connection to your inbox. Returns a function that closes it. */
function openInbox() {
  let socket = null;
  let pingTimer = null;
  let retryTimer = null;
  let closed = false;
  let attempt = 0;

  const connect = async () => {
    const session = await getSession();
    if (closed || !session) return;
    socket = new WebSocket(`${WS_URL}/api/me/ws`, null, {
      headers: { Authorization: `Bearer ${session.token}` },
    });
    socket.onopen = () => {
      attempt = 0;
      pingTimer = setInterval(() => socket?.readyState === 1 && socket.send("ping"), 30000);
      refreshUnread(); // catch up on anything that happened while disconnected
    };
    socket.onmessage = (event) => {
      if (event.data === "pong") return;
      refreshUnread();
      inboxListeners.forEach((listener) => listener());
    };
    socket.onclose = () => {
      clearInterval(pingTimer);
      if (closed) return;
      attempt += 1;
      retryTimer = setTimeout(connect, Math.min(30000, 1000 * 2 ** attempt));
    };
  };
  connect();

  return () => {
    closed = true;
    clearInterval(pingTimer);
    clearTimeout(retryTimer);
    socket?.close();
  };
}

let count = 0;
const listeners = new Set();
const emit = () => listeners.forEach((listener) => listener());
const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

onSessionEnd(() => {
  count = 0;
  emit();
});

export async function refreshUnread() {
  try {
    const { messages, requests } = await api("/api/chats/unread");
    const next = (messages ?? 0) + (requests ?? 0);
    if (next !== count) {
      count = next;
      emit();
    }
  } catch {
    // offline or logged out – keep the last value
  }
}

export const useUnreadCount = () => useSyncExternalStore(subscribe, () => count);

/** Keeps the count fresh (live connection + fallback check) while the app is in the foreground. */
export function useUnreadPolling({ enabled }) {
  useEffect(() => {
    if (!enabled) return undefined;
    let timer = null;
    let closeInbox = null;
    const start = () => {
      refreshUnread();
      clearInterval(timer);
      timer = setInterval(refreshUnread, POLL_MS);
      closeInbox?.();
      closeInbox = openInbox();
    };
    const stop = () => {
      clearInterval(timer);
      closeInbox?.();
      closeInbox = null;
    };

    start();
    // No checks while the app is in the background
    const subscription = AppState.addEventListener("change", (state) =>
      state === "active" ? start() : stop(),
    );
    return () => {
      stop();
      subscription.remove();
    };
  }, [enabled]);
}
