import * as Haptics from "expo-haptics";

// Small vibrations for key moments only: like, Connect/Skip, a match, sending a
// message, follow, "I'm going" and pull to refresh. Ordinary taps stay silent.
// Phones without haptics just ignore them.

/** A light tap. */
export function tap() {
  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
}

/** Something good happened (a match). */
export function success() {
  Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
}

/** Wraps a handler (e.g. onRefresh) so it taps first. */
export const withTap =
  (handler) =>
  (...args) => {
    tap();
    return handler?.(...args);
  };
