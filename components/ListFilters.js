import { MaterialCommunityIcons, MaterialIcons } from "@expo/vector-icons";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useI18n } from "../lib/i18n";
import { MUSIC_GENRES, musicLabel } from "../lib/preferences";
import { VENUE_TYPES, venueTypeLabel } from "../lib/venueTypes";
import { makeStyles, useTheme } from "../lib/theme-context";

export const RATING_OPTIONS = [
  { value: 0, labelKey: "map.anyRating" },
  { value: 3, label: "3+" },
  { value: 4, label: "4+" },
  { value: 4.5, label: "4.5+" },
];

/** Square filter button for next to a search bar, with the number of active filters. */
export function FilterButton({ count, onPress }) {
  const { colors: COLORS } = useTheme();
  const { t } = useI18n();
  const styles = useStyles();
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.button, count > 0 && styles.buttonActive, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={count ? t("map.filtersActive", { count }) : t("map.filters")}
    >
      <MaterialCommunityIcons name="tune-variant" size={22} color={count > 0 ? COLORS.onAccent : COLORS.text} />
      {count > 0 && (
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{count}</Text>
        </View>
      )}
    </Pressable>
  );
}

function Chip({ icon, label, active, onPress }) {
  const { colors: COLORS } = useTheme();
  const styles = useStyles();
  return (
    <Pressable
      onPress={onPress}
      style={[styles.chip, active && styles.chipActive]}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: active }}
    >
      {!!icon && <MaterialCommunityIcons name={icon} size={15} color={active ? COLORS.onAccent : COLORS.accent} />}
      <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
    </Pressable>
  );
}

const toggle = (list, key) => (list.includes(key) ? list.filter((k) => k !== key) : [...list, key]);

/**
 * Filters sheet for the Home lists (fades in, like the map's).
 *   value: { tonight?: bool, music?: [], venueTypes?: [], minRating?: number } —
 *          a section only shows when its key is present (events: tonight +
 *          music; venues: venue type + rating)
 *   tonightLocked: "Tonight" is a Plus filter; when locked, tapping it calls onLocked()
 *   onChange(nextValue), onReset(), resultLabel: text on the bottom button
 */
export default function ListFilterSheet({
  visible,
  value,
  onChange,
  onReset,
  onClose,
  resultLabel,
  tonightLocked = false,
  onLocked,
}) {
  const { colors: COLORS } = useTheme();
  const { t } = useI18n();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const count = activeFilterCount(value);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + 16 }]}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <Text style={styles.title}>{t("map.filters")}</Text>
            <Pressable onPress={onReset} hitSlop={10} disabled={count === 0}>
              <Text style={[styles.reset, count === 0 && styles.resetDisabled]}>{t("map.reset")}</Text>
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
            {value.tonight !== undefined && (
              <Pressable
                onPress={() => (tonightLocked ? onLocked?.() : onChange({ ...value, tonight: !value.tonight }))}
                style={[styles.toggleRow, value.tonight && styles.toggleRowOn]}
                accessibilityRole="switch"
                accessibilityState={{ checked: !!value.tonight }}
              >
                <MaterialCommunityIcons name="weather-night" size={20} color={COLORS.accent} />
                <View style={styles.toggleText}>
                  <Text style={styles.toggleTitle}>{t("filters.tonight")}</Text>
                  <Text style={styles.toggleSub}>{t("filters.tonightHint")}</Text>
                </View>
                {tonightLocked ? (
                  <View style={styles.plusPill}>
                    <MaterialIcons name="lock" size={12} color={COLORS.onAccent} />
                    <Text style={styles.plusPillText}>Plus</Text>
                  </View>
                ) : (
                  <MaterialIcons
                    name={value.tonight ? "check-circle" : "radio-button-unchecked"}
                    size={24}
                    color={value.tonight ? COLORS.accent : COLORS.textSecondary}
                  />
                )}
              </Pressable>
            )}

            {value.music && (
              <>
                <Text style={styles.sectionLabel}>{t("filters.music")}</Text>
                <View style={styles.chipWrap}>
                  {MUSIC_GENRES.map((genre) => (
                    <Chip
                      key={genre.key}
                      icon={genre.icon}
                      label={musicLabel(genre.key)}
                      active={value.music.includes(genre.key)}
                      onPress={() => onChange({ ...value, music: toggle(value.music, genre.key) })}
                    />
                  ))}
                </View>
              </>
            )}

            {value.venueTypes && (
              <>
                <Text style={styles.sectionLabel}>{t("map.venueType")}</Text>
                <View style={styles.chipWrap}>
                  {VENUE_TYPES.map((type) => (
                    <Chip
                      key={type.key}
                      icon={type.icon}
                      label={venueTypeLabel(type.key)}
                      active={value.venueTypes.includes(type.key)}
                      onPress={() => onChange({ ...value, venueTypes: toggle(value.venueTypes, type.key) })}
                    />
                  ))}
                </View>
              </>
            )}

            {value.minRating !== undefined && (
              <>
                <Text style={styles.sectionLabel}>{t("map.minimumRating")}</Text>
                <View style={styles.segment}>
                  {RATING_OPTIONS.map((option) => {
                    const active = option.value === value.minRating;
                    return (
                      <Pressable
                        key={option.value}
                        onPress={() => onChange({ ...value, minRating: option.value })}
                        style={[styles.segmentItem, active && styles.segmentItemActive]}
                        accessibilityRole="radio"
                        accessibilityState={{ selected: active }}
                      >
                        {option.value > 0 && (
                          <MaterialCommunityIcons name="fire" size={15} color={active ? COLORS.onAccent : COLORS.accentPink} />
                        )}
                        <Text style={[styles.segmentText, active && styles.segmentTextActive]}>
                          {option.labelKey ? t(option.labelKey) : option.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </>
            )}
          </ScrollView>

          <Pressable
            onPress={onClose}
            style={({ pressed }) => [styles.apply, pressed && styles.pressed]}
            accessibilityRole="button"
          >
            <Text style={styles.applyText}>{resultLabel}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

/** How many filters are switched on (for the button's badge). */
export function activeFilterCount(value) {
  return (
    (value.tonight ? 1 : 0) +
    (value.music?.length ?? 0) +
    (value.venueTypes?.length ?? 0) +
    (value.minRating > 0 ? 1 : 0)
  );
}

const useStyles = makeStyles((COLORS) => ({
  button: {
    width: 46,
    height: 46,
    borderRadius: 10,
    backgroundColor: COLORS.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  buttonActive: {
    backgroundColor: COLORS.accent,
  },
  badge: {
    position: "absolute",
    top: -5,
    right: -5,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 5,
    backgroundColor: COLORS.text,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: {
    color: COLORS.background, // opposite of the badge (COLORS.text) in both themes
    fontSize: 11,
    fontWeight: "700",
  },
  pressed: {
    opacity: 0.7,
  },
  backdrop: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(0, 0, 0, 0.55)",
  },
  sheet: {
    maxHeight: "85%",
    backgroundColor: COLORS.background,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
  },
  handle: {
    alignSelf: "center",
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: COLORS.border,
    marginTop: 10,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 6,
  },
  title: {
    color: COLORS.text,
    fontSize: 20,
    fontWeight: "700",
  },
  reset: {
    color: COLORS.accent,
    fontSize: 15,
    fontWeight: "600",
  },
  resetDisabled: {
    opacity: 0.35,
  },
  content: {
    paddingHorizontal: 20,
    paddingBottom: 12,
  },
  toggleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginTop: 14,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
  },
  toggleRowOn: {
    borderColor: COLORS.accent,
    backgroundColor: COLORS.accentSoft,
  },
  toggleText: {
    flex: 1,
  },
  toggleTitle: {
    color: COLORS.text,
    fontSize: 15,
    fontWeight: "700",
  },
  toggleSub: {
    color: COLORS.textSecondary,
    fontSize: 12,
    marginTop: 1,
  },
  plusPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 10,
    backgroundColor: COLORS.accent,
  },
  plusPillText: {
    color: COLORS.onAccent,
    fontSize: 11,
    fontWeight: "700",
  },
  sectionLabel: {
    color: COLORS.text,
    fontSize: 15,
    fontWeight: "700",
    marginTop: 18,
    marginBottom: 10,
  },
  chipWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "rgba(255, 61, 129, 0.45)",
    backgroundColor: COLORS.surface,
    paddingVertical: 7,
    paddingHorizontal: 12,
  },
  chipActive: {
    backgroundColor: COLORS.accent,
    borderColor: COLORS.accent,
  },
  chipText: {
    color: COLORS.text,
    fontSize: 13,
    fontWeight: "600",
  },
  chipTextActive: {
    color: COLORS.onAccent,
  },
  segment: {
    flexDirection: "row",
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    padding: 4,
  },
  segmentItem: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingVertical: 9,
    borderRadius: 10,
  },
  segmentItemActive: {
    backgroundColor: COLORS.accent,
  },
  segmentText: {
    color: COLORS.textSecondary,
    fontSize: 14,
    fontWeight: "600",
  },
  segmentTextActive: {
    color: COLORS.onAccent,
    fontWeight: "700",
  },
  apply: {
    marginHorizontal: 20,
    marginTop: 8,
    backgroundColor: COLORS.accent,
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: "center",
  },
  applyText: {
    color: COLORS.onAccent,
    fontSize: 16,
    fontWeight: "700",
  },
}));
