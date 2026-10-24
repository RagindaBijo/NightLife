import { MaterialCommunityIcons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { Text } from "react-native";
import { makeStyles, useTheme } from "../lib/theme-context";

/** Small "Plus" pill shown next to a Plus member's name. */
export default function PlusBadge({ style }) {
  const { colors: COLORS, gradients: GRADIENTS } = useTheme();
  const styles = useStyles();
  return (
    <LinearGradient
      colors={GRADIENTS.brand}
      start={{ x: 0, y: 0.5 }}
      end={{ x: 1, y: 0.5 }}
      style={[styles.badge, style]}
      accessibilityLabel="Plus"
    >
      <MaterialCommunityIcons name="crown" size={12} color={COLORS.onAccent} />
      <Text style={styles.text}>Plus</Text>
    </LinearGradient>
  );
}

const useStyles = makeStyles((COLORS) => ({
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    alignSelf: "center",
    paddingVertical: 2,
    paddingHorizontal: 7,
    borderRadius: 10,
  },
  text: {
    color: COLORS.onAccent,
    fontSize: 11,
    fontWeight: "700",
  },
}));
