import { MaterialIcons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import AuthInput from "../components/auth/AuthInput";
import AuthScreen from "../components/auth/AuthScreen";
import { AUTH_COLORS as C } from "../components/auth/authColors";
import GradientButton from "../components/auth/GradientButton";
import PasswordChecklist from "../components/auth/PasswordChecklist";
import { api, saveSession } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { EMAIL_RE, isStrongPassword, normalizeEmail } from "../lib/validation";
import { useLanguageStyles } from "../lib/theme-context";

/**
 * Forgot password: 1) the email gets a 6-digit code, 2) code + new password.
 * Then the user is logged in with the new password (other phones are logged out).
 */
export default function ForgotPassword() {
  const styles = useLanguageStyles(baseStyles);
  const router = useRouter();
  const { t, language } = useI18n();
  const passwordRef = useRef(null);
  const [step, setStep] = useState("email"); // email | code
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [testCode, setTestCode] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const emailValid = EMAIL_RE.test(normalizeEmail(email));
  const passwordStrong = isStrongPassword(password);

  const message = (err) =>
    err.code === "invalid_code"
      ? t("verifyEmail.wrongCode")
      : err.code === "too_many_attempts"
        ? t("verifyEmail.tooMany")
        : err.code === "code_recently_sent"
          ? t("verifyEmail.waitMinute")
          : err.code === "weak_password"
            ? t("auth.weakPassword")
            : err.status === 0
              ? t("auth.networkError")
              : err.message;

  const sendCode = async () => {
    if (!emailValid || loading) return;
    setLoading(true);
    setError("");
    try {
      const data = await api("/api/password/forgot", {
        method: "POST",
        auth: false,
        body: { email: normalizeEmail(email), language },
      });
      setTestCode(data.test_code || "");
      setStep("code");
    } catch (err) {
      setError(message(err));
    } finally {
      setLoading(false);
    }
  };

  const reset = async () => {
    if (code.length !== 6 || !passwordStrong || loading) return;
    setLoading(true);
    setError("");
    try {
      await api("/api/password/reset", {
        method: "POST",
        auth: false,
        body: { email: normalizeEmail(email), code, password },
      });
      // Straight in with the new password
      const data = await api("/api/login", {
        method: "POST",
        auth: false,
        body: { email: normalizeEmail(email), password },
      });
      await saveSession(data);
      router.replace("/protected/home");
    } catch (err) {
      setError(message(err));
      setLoading(false);
    }
  };

  return (
    <AuthScreen showBack>
      <View style={styles.header}>
        <View style={styles.icon}>
          <MaterialIcons name="lock-reset" size={26} color="#FFFFFF" />
        </View>
        <Text style={styles.title}>{t("forgotPassword.title")}</Text>
        <Text style={styles.subtitle}>
          {step === "email" ? t("forgotPassword.emailText") : t("forgotPassword.codeText", { email: email.trim() })}
        </Text>
      </View>

      {step === "email" ? (
        <>
          <AuthInput
            icon="mail-outline"
            placeholder={t("auth.email")}
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            textContentType="emailAddress"
            returnKeyType="send"
            onSubmitEditing={sendCode}
          />
          {!!error && <Text style={styles.error}>{error}</Text>}
          <GradientButton
            label={t("forgotPassword.sendCode")}
            onPress={sendCode}
            disabled={!emailValid}
            loading={loading}
            style={styles.submit}
          />
        </>
      ) : (
        <>
          {/* Test mode (no email service yet): the code is shown here.
              No code at all means no account uses this email. */}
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
            returnKeyType="next"
            onSubmitEditing={() => passwordRef.current?.focus()}
          />
          <AuthInput
            ref={passwordRef}
            icon="lock-outline"
            placeholder={t("forgotPassword.newPassword")}
            value={password}
            onChangeText={setPassword}
            secure
            autoCapitalize="none"
            autoComplete="new-password"
            textContentType="newPassword"
            returnKeyType="done"
            onSubmitEditing={reset}
          />
          {password.length > 0 && <PasswordChecklist password={password} />}
          {!!error && <Text style={styles.error}>{error}</Text>}
          <GradientButton
            label={t("forgotPassword.save")}
            onPress={reset}
            disabled={code.length !== 6 || !passwordStrong}
            loading={loading}
            style={styles.submit}
          />
          <Pressable
            onPress={() => {
              setStep("email");
              setCode("");
              setError("");
            }}
            hitSlop={8}
            style={styles.back}
          >
            <Text style={styles.link}>{t("forgotPassword.otherEmail")}</Text>
          </Pressable>
        </>
      )}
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
  submit: {
    marginTop: 18,
  },
  back: {
    alignSelf: "center",
    marginTop: 18,
  },
  link: {
    color: C.textSecondary,
    fontSize: 14,
    fontWeight: "600",
    textDecorationLine: "underline",
  },
});
