import { MaterialCommunityIcons } from "@expo/vector-icons";
import { StyleSheet, TouchableOpacity } from "react-native";
import { useI18n } from "../lib/i18n";
import { useTheme } from "../lib/theme-context";
import { favorites } from "../lib/toggles";

/**
 * Cocktail glass that saves / unsaves a venue to favorites ("my spot"). Pink
 * when saved. State is shared across screens.
 */
export default function FavoriteStar({ venueId, style, size = 28, inactiveColor = "#FFFFFF" }) {
  const { colors } = useTheme();
  const { t } = useI18n();
  const isFavorite = favorites.useValue(venueId);

  return (
    <TouchableOpacity
      onPress={() => favorites.toggle(venueId)}
      style={style}
      accessibilityRole="button"
      accessibilityLabel={isFavorite ? t("venue.unsave") : t("venue.save")}
    >
      <MaterialCommunityIcons
        name="glass-cocktail"
        size={size}
        color={isFavorite ? colors.accent : inactiveColor}
        style={styles.shadow}
      />
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  // Readable on photos
  shadow: {
    textShadowColor: "rgba(0, 0, 0, 0.6)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
});
