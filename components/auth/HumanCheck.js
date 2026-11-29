import { MaterialIcons } from "@expo/vector-icons";
import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { WebView } from "react-native-webview";
import { API_URL } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import { AUTH_COLORS as C } from "./authColors";
import { useLanguageStyles } from "../../lib/theme-context";

/**
 * Cloudflare Turnstile ("you're not a robot") on the register screen. The
 * server's /turnstile page runs the widget invisibly; it only shows itself
 * when Cloudflare needs a click. Meanwhile the form shows its own status line:
 * checking… → ✓ not a robot (or "try again").
 *   onToken(token | null): a fresh token, or null when it expired / failed
 * Change `key` to start the check again (e.g. after the server refused it).
 */
export default function HumanCheck({ onToken }) {
  const styles = useLanguageStyles(baseStyles);
  const { t } = useI18n();
  const [status, setStatus] = useState("checking"); // checking | ok | error
  const [needsClick, setNeedsClick] = useState(false); // Cloudflare wants a click
  const [attempt, setAttempt] = useState(0); // bump to reload the widget

  const onMessage = (event) => {
    let message;
    try {
      message = JSON.parse(event.nativeEvent.data);
    } catch {
      return;
    }
    if (message.type === "interactive") {
      setNeedsClick(!!message.on);
    } else if (message.type === "token") {
      setStatus("ok");
      setNeedsClick(false);
      onToken(message.token);
    } else {
      // expired (it refreshes by itself) or error
      setStatus(message.type === "error" ? "error" : "checking");
      onToken(null);
    }
  };

  const retry = () => {
    setStatus("checking");
    setNeedsClick(false);
    setAttempt((n) => n + 1);
  };

  return (
    <View style={styles.wrap}>
      {/* The widget: 1 px tall (invisible) unless Cloudflare needs a click */}
      <View style={[styles.widget, needsClick && styles.widgetOpen]}>
        <WebView
          key={attempt}
          source={{ uri: `${API_URL}/turnstile` }}
          onMessage={onMessage}
          onError={() => setStatus("error")}
          style={styles.web}
          containerStyle={styles.web}
          scrollEnabled={false}
          javaScriptEnabled
          domStorageEnabled
          // Turnstile also needs its blank inner frames (Cloudflare's WebView rules)
          originWhitelist={["https://*", "about:blank", "about:srcdoc"]}
          setSupportMultipleWindows={false}
        />
      </View>

      {!needsClick && (
        <View style={styles.status}>
          {status === "checking" && <ActivityIndicator size="small" color={C.textSecondary} />}
          {status === "ok" && <MaterialIcons name="verified-user" size={18} color={C.success} />}
          {status === "error" && <MaterialIcons name="error-outline" size={18} color={C.danger} />}
          <Text style={[styles.statusText, status === "ok" && styles.ok, status === "error" && styles.error]}>
            {status === "ok" ? t("auth.humanOk") : status === "error" ? t("auth.humanError") : t("auth.humanChecking")}
          </Text>
          {status === "error" && (
            <Pressable onPress={retry} hitSlop={8}>
              <Text style={styles.retry}>{t("common.tryAgain")}</Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}

const baseStyles = StyleSheet.create({
  wrap: {
    marginTop: 4,
  },
  widget: {
    height: 1,
    opacity: 0,
    overflow: "hidden",
  },
  widgetOpen: {
    height: 70,
    opacity: 1,
  },
  web: {
    flex: 1,
    backgroundColor: "transparent",
  },
  status: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 6,
  },
  statusText: {
    flexShrink: 1,
    color: C.textSecondary,
    fontSize: 14,
  },
  ok: {
    color: C.success,
    fontWeight: "600",
  },
  error: {
    color: C.danger,
  },
  retry: {
    color: C.accent,
    fontSize: 14,
    fontWeight: "700",
  },
});
