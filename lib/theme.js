// App colour palettes. Both have the same keys, so screens just read
// `colors.surface`, `colors.text`, … from useTheme() (see lib/theme-context.js).
//
// "Logo sunset": the accent colours come from the logo (hot pink → orange).
// Backgrounds follow common dark/light-theme guidance (Material Design, Apple
// HIG): no pure black or pure white, neutral greys (not tinted), lighter
// surfaces for raised things, and text contrast of at least WCAG AA (4.5:1).

export const DARK_COLORS = {
  background: "#111014", // screen background (near-black charcoal, not #000)
  backgroundElevated: "#18171C", // headers, tab bar
  surface: "#1E1D23", // cards, inputs
  surfacePressed: "#2A2830", // pressed cards, subtle fills
  border: "#2F2D35", // hairlines, outlines
  text: "#F4F3F6", // off-white: less glare than pure white
  textSecondary: "#A3A1AB",
  placeholder: "#6E6C76",
  accent: "#FF3D81", // main accent (buttons, active states) — logo pink
  accentStrong: "#E0246A",
  accentPink: "#FF8A3D", // second brand colour — logo orange (gradients, badges)
  accentSoft: "rgba(255, 61, 129, 0.14)", // tinted backgrounds
  // Text / icons on accent-coloured buttons: dark on the bright pink reads
  // better (5.6:1) than white would (3.4:1)
  onAccent: "#111014",
  onImage: "#FFFFFF", // text / icons drawn on photos or dark overlays
  gold: "#FFC53D", // stars / ratings
  success: "#3DD68C",
  danger: "#FF5C5C",
  like: "#FF3B5C",
};

export const LIGHT_COLORS = {
  background: "#ECEAE6", // soft warm grey instead of white (easier on the eyes)
  backgroundElevated: "#F4F2EF",
  surface: "#F7F6F4", // cards: a touch lighter than the background, still not white
  surfacePressed: "#E2DFDA",
  border: "#D9D5CF",
  text: "#1C1A1F",
  textSecondary: "#5F5B66",
  placeholder: "#9A96A0",
  accent: "#C2185F", // deeper pink, readable on light backgrounds
  accentStrong: "#A3134F",
  accentPink: "#E8660F", // deeper orange
  accentSoft: "rgba(194, 24, 95, 0.10)",
  onAccent: "#FFFFFF",
  onImage: "#FFFFFF",
  gold: "#D99A00",
  success: "#1E9E5A",
  danger: "#D93636",
  like: "#E0284F",
};

export const gradientsFor = (colors) => ({
  brand: [colors.accent, colors.accentPink],
});
