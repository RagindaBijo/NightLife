import Constants from "expo-constants";

// Facts about the app shown in Settings and the legal pages.
// Change them here and every screen picks them up.
export const APP_INFO = {
  name: "NightLife",
  version: Constants.expoConfig?.version ?? "1.0.0",
  // Change to an address on the app's own domain once it's bought
  supportEmail: "nightlife2026.ge@gmail.com",
  minimumAge: 13,
  governingLaw: "Georgia",
  legalUpdated: "2026-10-22", // YYYY-MM-DD, shown in the UI language
};
