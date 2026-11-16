import { useRouter } from "expo-router";
import { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { refreshPlan } from "../lib/plan";
import { makeStyles, useTheme } from "../lib/theme-context";

// Keep in sync with REVIEW_MIN / REVIEW_MAX in api/src/index.js
export const REVIEW_MIN = 200;
export const REVIEW_MAX = 2000;

/**
 * Write or edit your review of a venue (at least REVIEW_MIN characters, so
 * reviews say something real). A live counter shows how far there is to go.
 *   initialText: your current review when editing
 *   onSaved(): called after saving or deleting
 */
export default function ReviewSheet({ visible, venueId, initialText = "", onClose, onSaved }) {
  const { colors: COLORS } = useTheme();
  const { t } = useI18n();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [text, setText] = useState(initialText);
  const [saving, setSaving] = useState(false);
  const editing = !!initialText;
  const length = text.trim().length;
  const enough = length >= REVIEW_MIN;

  const save = async () => {
    if (!enough || saving) return;
    setSaving(true);
    try {
      await api(`/api/venues/${venueId}/review`, { method: "PUT", body: { body: text.trim() } });
      onSaved();
      onClose();
    } catch (err) {
      if (err.code === "plus_required") {
        // Plus ended meanwhile: the server refuses, so show the paywall
        refreshPlan();
        onClose();
        router.push({ pathname: "/paywall", params: { feature: "write_review" } });
        return;
      }
      Alert.alert(
        t("reviews.saveError"),
        err.code === "profile_incomplete" ? t("reviews.profileIncomplete") : err.message,
      );
    } finally {
      setSaving(false);
    }
  };

  const remove = () =>
    Alert.alert(t("reviews.deleteTitle"), t("reviews.deleteText"), [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("reviews.delete"),
        style: "destructive",
        onPress: async () => {
          try {
            await api(`/api/venues/${venueId}/review`, { method: "DELETE" });
            onSaved();
            onClose();
          } catch (err) {
            Alert.alert(t("reviews.saveError"), err.message);
          }
        },
      },
    ]);

  return (
    // Translucent bars: on Android the sheet then covers the whole screen, so the
    // keyboard can be followed exactly (the sheet rides on top of it)
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <KeyboardAvoidingView behavior="padding" style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + 16 }]}>
          <View style={styles.handle} />
          <Text style={styles.title}>{editing ? t("reviews.editTitle") : t("reviews.writeTitle")}</Text>
          <Text style={styles.hint}>{t("reviews.hint", { min: REVIEW_MIN })}</Text>
          <TextInput
            style={styles.input}
            value={text}
            onChangeText={setText}
            placeholder={t("reviews.placeholder")}
            placeholderTextColor={COLORS.placeholder}
            selectionColor={COLORS.accent}
            multiline
            maxLength={REVIEW_MAX}
            textAlignVertical="top"
            autoFocus
          />
          <Text style={[styles.counter, !enough && styles.counterShort]}>
            {enough
              ? t("reviews.counter", { count: length, max: REVIEW_MAX })
              : t("reviews.counterShort", { count: length, min: REVIEW_MIN })}
          </Text>
          <View style={styles.buttons}>
            {editing && (
              <Pressable onPress={remove} style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}>
                <Text style={styles.deleteText}>{t("reviews.delete")}</Text>
              </Pressable>
            )}
            <Pressable
              onPress={save}
              disabled={!enough || saving}
              style={({ pressed }) => [styles.primary, (!enough || saving) && styles.disabled, pressed && styles.pressed]}
            >
              {saving ? (
                <ActivityIndicator color={COLORS.onAccent} />
              ) : (
                <Text style={styles.primaryText}>{t("reviews.publish")}</Text>
              )}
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
    justifyContent: "flex-end",
    backgroundColor: "rgba(0, 0, 0, 0.55)",
  },
  sheet: {
    backgroundColor: COLORS.surface,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingHorizontal: 16,
  },
  handle: {
    alignSelf: "center",
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: COLORS.border,
    marginTop: 10,
    marginBottom: 12,
  },
  title: {
    color: COLORS.text,
    fontSize: 18,
    fontWeight: "700",
  },
  hint: {
    color: COLORS.textSecondary,
    fontSize: 13,
    lineHeight: 18,
    marginTop: 4,
  },
  input: {
    minHeight: 150,
    maxHeight: 260,
    marginTop: 12,
    padding: 12,
    borderRadius: 8,
    backgroundColor: COLORS.background,
    borderWidth: 1,
    borderColor: COLORS.border,
    color: COLORS.text,
    fontSize: 15,
    lineHeight: 21,
  },
  counter: {
    alignSelf: "flex-end",
    color: COLORS.textSecondary,
    fontSize: 12,
    marginTop: 6,
  },
  counterShort: {
    color: COLORS.accentPink,
    fontWeight: "700",
  },
  buttons: {
    flexDirection: "row",
    gap: 10,
    marginTop: 14,
  },
  primary: {
    flex: 1,
    minHeight: 48,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.accent,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  primaryText: {
    color: COLORS.onAccent,
    fontSize: 16,
    fontWeight: "700",
  },
  secondary: {
    minHeight: 48,
    paddingHorizontal: 18,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.background,
    paddingVertical: 6,
  },
  deleteText: {
    color: COLORS.danger,
    fontSize: 15,
    fontWeight: "700",
  },
  disabled: {
    opacity: 0.45,
  },
  pressed: {
    opacity: 0.7,
  },
}));
