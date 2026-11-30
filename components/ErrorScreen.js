import { MaterialIcons } from "@expo/vector-icons";
import * as Sentry from "@sentry/react-native";
import { useEffect } from "react";
import { Pressable, StyleSheet, Text, useColorScheme, View } from "react-native";
import { translate } from "../lib/i18n";
import { DARK_COLORS, LIGHT_COLORS } from "../lib/theme";

/**
 * Shown instead of a white screen when a screen crashes (expo-router's
 * ErrorBoundary, exported from app/_layout.js). The error is sent to Sentry.
 * It can't use the app's theme or language providers (they may be what
 * crashed), so it reads the phone's light/dark mode and translate() directly.
 */
export default function ErrorScreen({ error, retry }) {
  const colors = useColorScheme() === "light" ? LIGHT_COLORS : DARK_COLORS;

  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      <MaterialIcons name="error-outline" size={48} color={colors.accent} />
      <Text style={[styles.title, { color: colors.text }]}>{translate("common.crashTitle")}</Text>
      <Text style={[styles.text, { color: colors.textSecondary }]}>{translate("common.crashText")}</Text>
      <Pressable
        onPress={retry}
        accessibilityRole="button"
        style={({ pressed }) => [styles.button, { backgroundColor: colors.accent, opacity: pressed ? 0.8 : 1 }]}
      >
        <Text style={[styles.buttonText, { color: colors.onAccent }]}>{translate("common.tryAgain")}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, alignItems: "center", justifyContent: "center", padding: 32 },
  title: { fontSize: 20, fontWeight: "700", marginTop: 16, textAlign: "center" },
  text: { fontSize: 15, lineHeight: 21, marginTop: 8, textAlign: "center" },
  button: { marginTop: 24, paddingHorizontal: 28, paddingVertical: 12, borderRadius: 24 },
  buttonText: { fontSize: 16, fontWeight: "600" },
});
