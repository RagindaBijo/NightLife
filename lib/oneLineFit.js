import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";

/**
 * One font size for a row of tab labels that must each stay on one line: the
 * normal size when they all fit, otherwise the size that fits the widest label,
 * used for every label so the tabs still look alike (Georgian runs long).
 *   const fit = useOneLineFit(labels, labelStyle, 14);
 *   render fit.measurer anywhere in the screen, call fit.setRoom(px per label),
 *   then use fit.fontSize (undefined = normal size) on each label.
 * labelStyle should be the boldest label style (the active tab's).
 */
export function useOneLineFit(labels, labelStyle, baseSize) {
  const [natural, setNatural] = useState({}); // label → width at full size
  const [room, setRoom] = useState(0);

  let fontSize;
  if (room > 0 && labels.every((label) => natural[label])) {
    const widest = Math.max(...labels.map((label) => natural[label]));
    if (widest > room) {
      // A little under the exact fit, so rounding never wraps a label
      fontSize = Math.floor(((baseSize * room) / widest) * 0.97 * 10) / 10;
    }
  }

  // Off-screen copy of the labels on one line, to measure their full width
  const measurer = (
    <View style={styles.measure} pointerEvents="none" importantForAccessibility="no-hide-descendants">
      {labels.map((label) => (
        <Text
          key={label}
          style={[labelStyle, { fontSize: baseSize }]}
          onTextLayout={(event) => {
            const width = Math.ceil(event.nativeEvent.lines[0]?.width ?? 0);
            setNatural((prev) => (prev[label] === width ? prev : { ...prev, [label]: width }));
          }}
        >
          {label}
        </Text>
      ))}
    </View>
  );

  return { fontSize, measurer, setRoom };
}

const styles = StyleSheet.create({
  measure: {
    position: "absolute",
    top: 0,
    left: 0,
    width: 2000,
    alignItems: "flex-start",
    opacity: 0,
  },
});
