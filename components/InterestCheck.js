import { MaterialCommunityIcons } from "@expo/vector-icons";
import { TouchableOpacity } from "react-native";
import { useI18n } from "../lib/i18n";
import { useTheme } from "../lib/theme-context";
import { interests } from "../lib/toggles";
import { tap } from "../lib/haptics";

/**
 * Party popper that marks / unmarks "I'm going" for an event: grey, or pink
 * when going. State is shared across screens.
 */
export default function InterestCheck({ eventId, style, size = 32, activeColor, inactiveColor }) {
  const { colors } = useTheme();
  const { t } = useI18n();
  const isInterested = interests.useValue(eventId);

  return (
    <TouchableOpacity
      onPress={() => {
        tap();
        interests.toggle(eventId);
      }}
      style={style}
      accessibilityRole="button"
      accessibilityLabel={isInterested ? t("event.removeInterest") : t("event.markInterested")}
    >
      <MaterialCommunityIcons
        name="party-popper"
        size={size}
        color={isInterested ? activeColor ?? colors.accent : inactiveColor ?? colors.placeholder}
      />
    </TouchableOpacity>
  );
}
