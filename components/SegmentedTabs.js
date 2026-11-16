import { Pressable, Text, View } from "react-native";
import { useOneLineFit } from "../lib/oneLineFit";
import { makeStyles } from "../lib/theme-context";

/**
 * Pill-style switcher for sections of a page, e.g. Status / Events / About.
 * Labels always stay on one line: if one doesn't fit, every label shrinks to
 * the same smaller size (see lib/oneLineFit.js).
 */
export default function SegmentedTabs({ tabs, value, onChange }) {
  const styles = useStyles();
  const fit = useOneLineFit(
    tabs.map((tab) => tab.label),
    [styles.label, styles.labelActive],
    styles.label.fontSize,
  );

  return (
    <View style={styles.container} accessibilityRole="tablist">
      {fit.measurer}
      {tabs.map((tab, index) => {
        const isActive = tab.key === value;
        return (
          <Pressable
            key={tab.key}
            onPress={() => onChange(tab.key)}
            onLayout={
              index === 0
                ? (event) => fit.setRoom(Math.floor(event.nativeEvent.layout.width) - TAB_PADDING * 2)
                : undefined
            }
            style={[styles.tab, isActive && styles.tabActive]}
            accessibilityRole="tab"
            accessibilityState={{ selected: isActive }}
          >
            <Text
              style={[styles.label, isActive && styles.labelActive, fit.fontSize && { fontSize: fit.fontSize }]}
              numberOfLines={1}
            >
              {tab.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const TAB_PADDING = 6;

const useStyles = makeStyles((COLORS) => ({
  container: {
    flexDirection: "row",
    backgroundColor: COLORS.surface,
    borderRadius: 12,
    padding: 4,
  },
  tab: {
    flex: 1,
    alignItems: "center",
    paddingVertical: 9,
    paddingHorizontal: TAB_PADDING,
    borderRadius: 10,
  },
  tabActive: {
    backgroundColor: COLORS.accent,
  },
  label: {
    color: COLORS.textSecondary,
    fontSize: 14,
    fontWeight: "600",
  },
  labelActive: {
    color: COLORS.onAccent,
    fontWeight: "700",
  },
}));
