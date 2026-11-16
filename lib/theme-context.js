import AsyncStorage from "@react-native-async-storage/async-storage";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { StyleSheet, useColorScheme } from "react-native";
import { useI18n } from "./i18n";
import { usePlan } from "./plan";
import { DARK_COLORS, EMBER_COLORS, OCEAN_COLORS, LIGHT_COLORS, gradientsFor } from "./theme";

const STORAGE_KEY = "themePreference";

// Every theme: its colours and whether it's light or dark (status bar, maps,
// navigation). `paid`: Plus / Venue Pro only.
export const THEMES = {
  light: { scheme: "light", colors: LIGHT_COLORS },
  dark: { scheme: "dark", colors: DARK_COLORS },
  ember: { scheme: "dark", colors: EMBER_COLORS, paid: true },
  ocean: { scheme: "dark", colors: OCEAN_COLORS, paid: true },
};
const PREFERENCES = ["system", ...Object.keys(THEMES)];

const ThemeContext = createContext(null);

/**
 * Provides the active colours. The user picks "system" or a theme in Settings;
 * "system" follows the phone (light or dark). The choice is remembered.
 * Ember and Ocean need Plus or Venue Pro: when the plan ends, the app goes
 * back to Dark.
 */
export function AppThemeProvider({ children }) {
  const systemScheme = useColorScheme(); // "light" | "dark" | null
  const [chosen, setChosen] = useState("system");
  const [loaded, setLoaded] = useState(false);
  const plan = usePlan();
  const lostPaidTheme = !!THEMES[chosen]?.paid && plan.loaded && !plan.isPlus && !plan.isVenuePro;
  const preference = lostPaidTheme ? "dark" : chosen;

  // Remember the switch back to Dark
  useEffect(() => {
    if (lostPaidTheme) AsyncStorage.setItem(STORAGE_KEY, "dark").catch(() => {});
  }, [lostPaidTheme]);

  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY)
      .then((saved) => {
        if (PREFERENCES.includes(saved)) setChosen(saved);
      })
      .catch(() => {})
      .finally(() => setLoaded(true));
  }, []);

  const value = useMemo(() => {
    const name = preference === "system" ? (systemScheme === "light" ? "light" : "dark") : preference;
    const { scheme, colors } = THEMES[name];
    return {
      name,
      scheme,
      preference,
      colors,
      gradients: gradientsFor(colors),
      setPreference: (next) => {
        setChosen(next);
        AsyncStorage.setItem(STORAGE_KEY, next).catch(() => {});
      },
    };
  }, [preference, systemScheme]);

  // Wait for the saved choice so the app doesn't flash the wrong theme
  if (!loaded) return null;

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

/** { name, scheme, preference, colors, gradients, setPreference } */
export const useTheme = () => useContext(ThemeContext);

/**
 * Builds a styles hook from a function of the colours. Styles are created
 * once per theme and reused.
 *   const useStyles = makeStyles((COLORS) => ({ box: { backgroundColor: COLORS.surface } }));
 *   const styles = useStyles();
 */
export function makeStyles(factory) {
  const cache = new Map();
  return function useStyles() {
    const { name, colors } = useTheme();
    const georgian = useI18n().language === "ka";
    const key = `${name}-${georgian}`;
    if (!cache.has(key)) {
      const styles = factory(colors);
      cache.set(key, StyleSheet.create(georgian ? forGeorgian(styles) : styles));
    }
    return cache.get(key);
  };
}

const georgianStyles = new WeakMap();

/**
 * For fixed styles made with StyleSheet.create (the auth screens, which keep
 * their own colours): the same Georgian changes as makeStyles.
 *   const styles = useLanguageStyles(baseStyles);
 */
export function useLanguageStyles(styles) {
  const georgian = useI18n().language === "ka";
  if (!georgian) return styles;
  if (!georgianStyles.has(styles)) georgianStyles.set(styles, StyleSheet.create(forGeorgian(styles)));
  return georgianStyles.get(styles);
}

// Labels on buttons, chips and tabs (style names used across the screens)
const BUTTON_LABEL =
  /^(?:\w*(?:Button|Btn|Chip|Pill|Cta|Action)Text|(?:accept|apply|boost|cancel|confirm|create|cta|danger|delete|directions|emptyAction|follow|following|go|login|matchPrimary|matchSecondary|pay|primary|refresh|requests|reset|retry|save|secondary|seeMore|segment|share|sheetCancel|sheetSave|skip|smallButton|statsLink|unblock|write)Text|buttonText|tabLabel)$/;
// Of those, the ones centred in their button (others sit in left-aligned rows)
const CENTRED_LABEL =
  /^(?:\w*(?:Button|Btn|Cta)Text|(?:accept|boost|cta|follow|go|matchPrimary|matchSecondary|pay|requests|skip|write)Text|buttonText)$/;

/**
 * Georgian text needs a few changes:
 * - no uppercase: it turns Georgian into Mtavruli capitals, which many fonts can't show
 * - no letter spacing: it pulls the joined-up letters apart
 * - no extra font padding (Android): it pushes Georgian text off-centre
 * - button labels 1px smaller, and centred when they wrap: Georgian words run
 *   much longer than English ones
 */
export function forGeorgian(styles) {
  return Object.fromEntries(
    Object.entries(styles).map(([name, style]) => {
      if (!style || typeof style !== "object") return [name, style];
      const { textTransform, letterSpacing, ...rest } = style;
      if (rest.fontSize !== undefined) {
        rest.includeFontPadding = false;
        if (BUTTON_LABEL.test(name)) rest.fontSize -= 1;
        if (CENTRED_LABEL.test(name)) rest.textAlign ??= "center";
      }
      return [name, rest];
    }),
  );
}
