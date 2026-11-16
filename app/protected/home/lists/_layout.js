import { createMaterialTopTabNavigator } from "expo-router/js-top-tabs";
import { useEffect } from "react";
import { Text, View, useWindowDimensions } from "react-native";
import Events from "./events";
import Venues from "./venues";
import { useI18n } from "../../../../lib/i18n";
import { useOneLineFit } from "../../../../lib/oneLineFit";
import { useTheme } from "../../../../lib/theme-context";

// Label style, and the padding each tab keeps on both sides (react-native-tab-view)
const LABEL = { fontSize: 16, fontWeight: "700" };
const TAB_PADDING = 10;

const Tab = createMaterialTopTabNavigator();

export default function ListsLayout() {
  const { colors: COLORS } = useTheme();
  const { t } = useI18n();
  const { width } = useWindowDimensions();
  // Labels stay on one line, both at the same size (see lib/oneLineFit.js)
  const labels = [t("home.venuesTab"), t("home.eventsTab")];
  const fit = useOneLineFit(labels, LABEL, LABEL.fontSize);
  const { setRoom } = fit;
  useEffect(
    () => setRoom(Math.floor(width / labels.length) - TAB_PADDING * 2),
    [setRoom, width, labels.length],
  );

  return (
    <View style={{ flex: 1 }}>
      {fit.measurer}
      <Tab.Navigator
        screenOptions={{
          tabBarPosition: "top",
          tabBarStyle: {
            backgroundColor: COLORS.background, // Dark background for top tab bar
            borderBottomColor: COLORS.border, // Subtle border for contrast
          },
          tabBarLabel: ({ color, children }) => (
            <Text
              style={[
                LABEL,
                { color },
                fit.fontSize && { fontSize: fit.fontSize },
              ]}
              numberOfLines={1}
            >
              {children}
            </Text>
          ),
          tabBarActiveTintColor: COLORS.accent, // Accent color for active tab
          tabBarInactiveTintColor: COLORS.textSecondary, // Muted color for inactive tabs
          tabBarIndicatorStyle: {
            backgroundColor: COLORS.accent, // Indicator matches active tint
          },
        }}
      >
        <Tab.Screen
          name="venues"
          component={Venues}
          options={{ title: t("home.venuesTab") }}
        />
        <Tab.Screen
          name="events"
          component={Events}
          options={{ title: t("home.eventsTab") }}
        />
      </Tab.Navigator>
    </View>
  );
}
