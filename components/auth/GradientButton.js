import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { AUTH_COLORS as C } from "./authColors";
import { useLanguageStyles } from "../../lib/theme-context";

/** Big solid brand button. Faded and not pressable while disabled or loading. */
export default function GradientButton({ label, onPress, disabled, loading, style }) {
  const styles = useLanguageStyles(baseStyles);
  const inactive = disabled || loading;
  return (
    <Pressable
      onPress={onPress}
      disabled={inactive}
      style={({ pressed }) => [styles.wrap, style, (pressed || inactive) && styles.dim]}
      accessibilityRole="button"
      accessibilityState={{ disabled: inactive, busy: loading }}
    >
      <View style={styles.gradient}>
        {loading ? (
          <ActivityIndicator color="#FFFFFF" />
        ) : (
          <Text style={styles.label}>{label}</Text>
        )}
      </View>
    </Pressable>
  );
}

const baseStyles = StyleSheet.create({
  wrap: {
    borderRadius: 10,
    overflow: "hidden",
  },
  gradient: {
    minHeight: 54,
    backgroundColor: C.accent,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  label: {
    color: "#FFFFFF",
    fontSize: 17,
    fontWeight: "700",
    letterSpacing: 0.3,
  },
  dim: {
    opacity: 0.55,
  },
});
