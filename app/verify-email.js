import { MaterialIcons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import AuthInput from "../components/auth/AuthInput";
import AuthScreen from "../components/auth/AuthScreen";
import { AUTH_COLORS as C } from "../components/auth/authColors";
import GradientButton from "../components/auth/GradientButton";
import { api, clearSession } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useLanguageStyles } from "../lib/theme-context";

/**
 * Confirm your email: the 6-digit code sent by email. Required: opened after
 * sign-up, and whenever an unconfirmed account logs in or opens the app; the
 * app only opens once the code is right. "Log out" is the way out (for
 * example after typing a wrong email at sign-up).
 *   params: testCode (test mode: the code to show)
 */
export default function VerifyEmail() {
  const styles = useLanguageStyles(baseStyles);
  const router = useRouter();
  const { t, language } = useI18n();
  const params = useLocalSearchParams();
  const [testCode, setTestCode] = useState(params.testCode || "");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);

  const logOut = async () => {
    await api("/api/logout", { method: "POST" }).catch(() => {});
    await clearSession();
    router.replace("/login");
  };

  const confirm = async () => {
    if (code.length !== 6 || loading) return;
    setLoading(true);
    setError("");
    try {
      await api("/api/me/email/verify", { method: "POST", body: { code } });
      setNotice(t("verifyEmail.done"));
      setTimeout(() => router.replace("/protected/home"), 900);
    } catch (err) {
      setError(
        err.code === "invalid_code"
          ? t("verifyEmail.wrongCode")
          : err.code === "too_many_attempts"
            ? t("verifyEmail.tooMany")
            : err.status === 0
              ? t("auth.networkError")
              : err.message,
      );
      setLoading(false);
    }
  };

  const resend = async () => {
    setSending(true);
    setError("");
    try {
      const data = await api("/api/me/email/send-code", { method: "POST", body: { language } });
      setTestCode(data.test_code || "");
      setCode("");
      setNotice(t("verifyEmail.newCodeSent"));
    } catch (err) {
      setError(
        err.code === "code_recently_sent"
          ? t("verifyEmail.waitMinute")
          : err.code === "already_verified"
            ? t("verifyEmail.already")
            : err.status === 0
              ? t("auth.networkError")
              : err.message,
      );
    } finally {
      setSending(false);
    }
  };

  return (
    <AuthScreen>
      <View style={styles.header}>
        <View style={styles.icon}>
          <MaterialIcons name="mark-email-unread" size={26} color="#FFFFFF" />
        </View>
        <Text style={styles.title}>{t("verifyEmail.title")}</Text>
        <Text style={styles.subtitle}>{t("verifyEmail.text")}</Text>
      </View>

      {/* Test mode (no email service yet): the code is shown here */}
      {!!testCode && (
        <View style={styles.testBox}>
          <Text style={styles.testLabel}>{t("verifyEmail.testMode")}</Text>
          <Text style={styles.testCode}>{testCode}</Text>
        </View>
      )}

      <AuthInput
        icon="pin"
        placeholder={t("verifyEmail.codePlaceholder")}
        value={code}
        onChangeText={(text) => setCode(text.replace(/\D/g, "").slice(0, 6))}
        keyboardType="number-pad"
        autoComplete="one-time-code"
        textContentType="oneTimeCode"
        maxLength={6}
        returnKeyType="done"
        onSubmitEditing={confirm}
      />

      {!!error && <Text style={styles.error}>{error}</Text>}
      {!!notice && !error && <Text style={styles.notice}>{notice}</Text>}

      <GradientButton
        label={t("verifyEmail.confirm")}
        onPress={confirm}
        disabled={code.length !== 6}
        loading={loading}
        style={styles.submit}
      />

      <View style={styles.links}>
        <Pressable onPress={resend} disabled={sending} hitSlop={8}>
          <Text style={[styles.link, sending && styles.dim]}>{t("verifyEmail.resend")}</Text>
        </Pressable>
        <Pressable onPress={logOut} hitSlop={8}>
          <Text style={styles.link}>{t("verifyEmail.logOut")}</Text>
        </Pressable>
      </View>
    </AuthScreen>
  );
}

const baseStyles = StyleSheet.create({
  header: {
    marginTop: 72,
    marginBottom: 20,
  },
  icon: {
    width: 52,
    height: 52,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: C.accent,
  },
  title: {
    color: C.text,
    fontSize: 26,
    fontWeight: "700",
    marginTop: 16,
  },
  subtitle: {
    color: C.textSecondary,
    fontSize: 15,
    lineHeight: 21,
    marginTop: 6,
  },
  testBox: {
    padding: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: C.accentPink,
    marginBottom: 14,
  },
  testLabel: {
    color: C.accentPink,
    fontSize: 12,
    fontWeight: "700",
  },
  testCode: {
    color: C.text,
    fontSize: 24,
    fontWeight: "700",
    letterSpacing: 6,
    marginTop: 4,
  },
  error: {
    color: C.danger,
    fontSize: 14,
    marginTop: 8,
  },
  notice: {
    color: C.success,
    fontSize: 14,
    marginTop: 8,
  },
  submit: {
    marginTop: 18,
  },
  links: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 18,
  },
  link: {
    color: C.textSecondary,
    fontSize: 14,
    fontWeight: "600",
    textDecorationLine: "underline",
  },
  dim: {
    opacity: 0.5,
  },
});
