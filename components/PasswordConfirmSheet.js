import { useState } from "react";
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useI18n } from "../lib/i18n";
import { makeStyles, useTheme } from "../lib/theme-context";

/**
 * Asks for the account password before something that can't be undone
 * (deleting the account).
 *   visible, title, message, confirmLabel
 *   onConfirm(password): resolves to an error text to show, or nothing when done
 *   onClose()
 */
export default function PasswordConfirmSheet({ visible, title, message, confirmLabel, onConfirm, onClose }) {
  const { colors: COLORS } = useTheme();
  const { t } = useI18n();
  const styles = useStyles();
  const [password, setPassword] = useState("");
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const close = () => {
    if (busy) return;
    setPassword("");
    setError(null);
    onClose();
  };

  const confirm = async () => {
    if (!password || busy) return;
    setBusy(true);
    setError(null);
    const problem = await onConfirm(password);
    setBusy(false);
    if (problem) setError(problem);
    else setPassword("");
  };

  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={close}>
      <KeyboardAvoidingView style={styles.backdrop} behavior="padding">
        <Pressable style={StyleSheet.absoluteFill} onPress={close} />
        <View style={styles.sheet}>
          <Text style={styles.title}>{title}</Text>
          {!!message && <Text style={styles.message}>{message}</Text>}
          <TextInput
            style={styles.input}
            value={password}
            onChangeText={setPassword}
            placeholder={t("settings.passwordPlaceholder")}
            placeholderTextColor={COLORS.placeholder}
            selectionColor={COLORS.accent}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            textContentType="password"
            autoFocus
            returnKeyType="done"
            onSubmitEditing={confirm}
          />
          {!!error && <Text style={styles.error}>{error}</Text>}
          <View style={styles.buttons}>
            <Pressable onPress={close} style={({ pressed }) => [styles.button, styles.cancel, pressed && styles.pressed]}>
              <Text style={styles.cancelText}>{t("common.cancel")}</Text>
            </Pressable>
            <Pressable
              onPress={confirm}
              disabled={!password || busy}
              style={({ pressed }) => [styles.button, styles.danger, (!password || busy) && styles.disabled, pressed && styles.pressed]}
            >
              {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.dangerText}>{confirmLabel}</Text>}
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const useStyles = makeStyles((COLORS) => ({
  backdrop: {
    flex: 1,
    justifyContent: "center",
    padding: 24,
    backgroundColor: "rgba(0, 0, 0, 0.55)",
  },
  sheet: {
    padding: 20,
    borderRadius: 12,
    backgroundColor: COLORS.backgroundElevated,
  },
  title: {
    color: COLORS.text,
    fontSize: 18,
    fontWeight: "700",
  },
  message: {
    color: COLORS.textSecondary,
    fontSize: 14,
    lineHeight: 20,
    marginTop: 6,
  },
  input: {
    marginTop: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
    color: COLORS.text,
    fontSize: 16,
  },
  error: {
    color: COLORS.danger,
    fontSize: 13,
    marginTop: 8,
  },
  buttons: {
    flexDirection: "row",
    gap: 10,
    marginTop: 18,
  },
  button: {
    flex: 1,
    minHeight: 46,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  cancel: {
    backgroundColor: COLORS.surface,
  },
  cancelText: {
    color: COLORS.text,
    fontSize: 15,
    fontWeight: "700",
  },
  danger: {
    backgroundColor: COLORS.danger,
  },
  dangerText: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "700",
  },
  disabled: {
    opacity: 0.5,
  },
  pressed: {
    opacity: 0.7,
  },
}));
