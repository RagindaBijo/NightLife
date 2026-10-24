import { DARK_COLORS } from "../../lib/theme";

// The auth screens are always dark (branded), whatever the theme setting is
export const AUTH_COLORS = {
  ...DARK_COLORS,
  inputBackground: "rgba(30, 29, 35, 0.85)",
  inputBorderFocused: DARK_COLORS.accent,
};
