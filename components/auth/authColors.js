import { DARK_COLORS } from "../../lib/theme";

// The auth screens are always dark (branded), whatever the theme setting is
export const AUTH_COLORS = {
  ...DARK_COLORS,
  backgroundTop: "#21141C", // a warm hint of the brand at the top
  inputBackground: "rgba(30, 29, 35, 0.85)",
  inputBorderFocused: DARK_COLORS.accent,
  brandGradient: ["#E0246A", "#FF3D81", "#FF8A3D"],
};
