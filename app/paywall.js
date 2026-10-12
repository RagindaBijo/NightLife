import { MaterialCommunityIcons, MaterialIcons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Alert, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "../lib/api";
import { APP_INFO } from "../lib/appInfo";
import { useI18n } from "../lib/i18n";
import { refreshPlan, setPlan, usePlan } from "../lib/plan";
import { makeStyles, useTheme } from "../lib/theme-context";

// What Plus includes today (same as PLAN_FEATURES / PLAN_LIMITS in api/src/shared.js).
// `key` matches the ?feature= a locked spot opens the paywall with.
const PLUS_FEATURES = [
  { key: "connects", icon: "hand-wave" },
  { key: "chat_requests", icon: "message-plus" },
  { key: "long_chats", icon: "timer-sand" },
  { key: "keep_chats", icon: "pin" },
  { key: "who_liked", icon: "heart-multiple" },
  { key: "write_review", icon: "message-draw" },
  { key: "undo_skip", icon: "undo-variant" },
  { key: "events_tonight", icon: "weather-night" },
  { key: "distance", icon: "map-marker-radius" },
  { key: "badge", icon: "crown" },
];

// What Venue Pro includes (same as VENUE_LIMITS in api/src/shared.js)
const VENUE_FEATURES = [
  { key: "venue_boosts", icon: "rocket-launch" },
  { key: "venue_stats", icon: "chart-bar" },
  { key: "venue_photos", icon: "image-multiple" },
  { key: "venue_posts", icon: "post" },
];

// Prices are starting points from docs/business-model.md §3.3
const PRODUCTS = [
  { key: "plus_yearly", price: "59.99", perMonth: "4.99", period: "year", save: 50 },
  { key: "plus_monthly", price: "9.99", period: "month" },
];
const VENUE_PRODUCTS = [{ key: "venue_pro_monthly", price: "79", period: "month" }];

/**
 * NightLife Plus (people) or Venue Pro (venues). Opened from a locked feature
 * (?feature=who_liked|venue_boosts|…) or from Settings. In test mode a pretend
 * store sheet stands in for Apple / Google: "Pay" calls the mock purchase on
 * the server, which gives the plan.
 */
export default function Paywall() {
  const { feature } = useLocalSearchParams();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colors: COLORS, gradients: GRADIENTS } = useTheme();
  const { t, language } = useI18n();
  const styles = useStyles();
  const plan = usePlan();
  // Venues get Venue Pro instead of Plus (the server sends `venue` only to venues)
  const isVenue = !!plan.venue;
  const products = isVenue ? VENUE_PRODUCTS : PRODUCTS;
  const planName = isVenue ? "Venue Pro" : "Plus";
  const hasPlan = isVenue ? plan.isVenuePro : plan.isPlus;
  const [product, setProduct] = useState(products[0].key);
  const [step, setStep] = useState("choose"); // choose | confirm | processing | done
  const selected = products.find((p) => p.key === product) ?? products[0];
  const store = Platform.OS === "ios" ? "App Store" : "Google Play";

  const pay = async () => {
    setStep("processing");
    try {
      // A short pause, like a real store confirming the payment
      const [result] = await Promise.all([
        api("/api/me/plan/mock-purchase", { method: "POST", body: { product: selected.key } }),
        new Promise((resolve) => setTimeout(resolve, 1400)),
      ]);
      setPlan(result);
      await refreshPlan(); // the full plan: boosts, limits, today's counts
      setStep("done");
    } catch (err) {
      setStep("choose");
      Alert.alert(t("paywall.failed"), err.message);
    }
  };

  const turnOff = async () => {
    try {
      setPlan(await api("/api/me/plan/mock-cancel", { method: "POST" }));
      await refreshPlan();
    } catch (err) {
      Alert.alert(t("paywall.failed"), err.message);
    }
  };

  const restore = async () => {
    try {
      const result = await api("/api/me/plan");
      setPlan(result);
      const found = result.plan !== "free";
      Alert.alert(
        found ? t("paywall.restoredTitle", { plan: planName }) : t("paywall.nothingTitle"),
        found ? t("paywall.restoredText", { plan: planName }) : t("paywall.nothingText", { plan: planName }),
      );
    } catch (err) {
      Alert.alert(t("paywall.failed"), err.message);
    }
  };

  const until = plan.expires_at
    ? new Date(plan.expires_at).toLocaleDateString(language === "ka" ? "ka-GE" : "en-GB", {
        day: "numeric",
        month: "long",
        year: "numeric",
      })
    : "";

  const close = (
    <Pressable
      onPress={() => router.back()}
      hitSlop={10}
      style={({ pressed }) => [styles.close, { top: insets.top + 8 }, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={t("common.close")}
    >
      <MaterialIcons name="close" size={24} color={COLORS.text} />
    </Pressable>
  );

  // The feature that opened the paywall comes first, highlighted
  const orderedFeatures = [...(isVenue ? VENUE_FEATURES : PLUS_FEATURES)].sort((a, b) => (b.key === feature) - (a.key === feature));
  const featureList = (
    <View style={styles.features}>
      {orderedFeatures.map((item) => {
        const highlighted = item.key === feature;
        return (
          <View key={item.key} style={[styles.featureRow, highlighted && styles.featureRowOn]}>
            <View style={[styles.featureIcon, highlighted && styles.featureIconOn]}>
              <MaterialCommunityIcons name={item.icon} size={20} color={highlighted ? COLORS.onAccent : COLORS.accent} />
            </View>
            <View style={styles.featureText}>
              <Text style={styles.featureTitle}>{t(`paywall.features.${item.key}.title`)}</Text>
              <Text style={styles.featureSub}>{t(`paywall.features.${item.key}.text`)}</Text>
            </View>
          </View>
        );
      })}
      <Text style={styles.more}>{t("paywall.moreComing", { plan: planName })}</Text>
    </View>
  );

  // ── Success ──
  if (step === "done") {
    return (
      // The list scrolls; Continue stays pinned at the bottom so it's always reachable
      <View style={[styles.container, { paddingTop: insets.top }]}>
        <ScrollView contentContainerStyle={[styles.content, { paddingBottom: 24 }]} showsVerticalScrollIndicator={false}>
          <LinearGradient colors={GRADIENTS.brand} style={styles.doneBadge}>
            <MaterialIcons name="check" size={48} color={COLORS.onAccent} />
          </LinearGradient>
          <Text style={styles.title}>{t("paywall.doneTitle", { plan: planName })}</Text>
          <Text style={styles.subtitle}>{t("paywall.doneText", { date: until })}</Text>
          {featureList}
        </ScrollView>
        <View style={[styles.footer, { paddingBottom: insets.bottom + 12 }]}>
          <Pressable onPress={() => router.back()} style={({ pressed }) => [styles.ctaWrap, pressed && styles.pressed]}>
            <LinearGradient colors={GRADIENTS.brand} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={styles.cta}>
              <Text style={styles.ctaText}>{t("paywall.continue")}</Text>
            </LinearGradient>
          </Pressable>
        </View>
      </View>
    );
  }

  // ── Already on Plus / Venue Pro ──
  if (hasPlan) {
    return (
      <View style={[styles.container, { paddingTop: insets.top }]}>
        <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}>
          <Hero icon={isVenue ? "rocket-launch" : "crown"} />
          <Text style={styles.title}>{t("paywall.activeTitle", { plan: planName })}</Text>
          <Text style={styles.subtitle}>{t("paywall.activeText", { date: until })}</Text>
          {featureList}
          {plan.source === "mock" && (
            <Pressable onPress={turnOff} style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}>
              <Text style={styles.secondaryText}>{t("paywall.turnOff", { plan: planName })}</Text>
            </Pressable>
          )}
        </ScrollView>
        {close}
      </View>
    );
  }

  // ── Choose a plan ──
  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: 24 }]} showsVerticalScrollIndicator={false}>
        <Hero icon={isVenue ? "rocket-launch" : "crown"} />
        <Text style={styles.title}>{isVenue ? planName : t("paywall.title", { name: APP_INFO.name })}</Text>
        <Text style={styles.subtitle}>
          {feature ? t(`paywall.features.${feature}.pitch`) : t(isVenue ? "paywall.venueSubtitle" : "paywall.subtitle")}
        </Text>
        {featureList}

        <View style={styles.products}>
          {products.map((item) => {
            const active = item.key === product;
            return (
              <Pressable
                key={item.key}
                onPress={() => setProduct(item.key)}
                style={[styles.product, active && styles.productOn]}
                accessibilityRole="radio"
                accessibilityState={{ selected: active }}
              >
                <MaterialIcons
                  name={active ? "radio-button-checked" : "radio-button-unchecked"}
                  size={22}
                  color={active ? COLORS.accent : COLORS.textSecondary}
                />
                <View style={styles.productText}>
                  <Text style={styles.productName}>{t(`paywall.products.${item.key}`)}</Text>
                  {!!item.perMonth && (
                    <Text style={styles.productSub}>{t("paywall.perMonth", { price: item.perMonth })}</Text>
                  )}
                </View>
                <Text style={styles.productPrice}>{t("paywall.price", { price: item.price })}</Text>
                {!!item.save && (
                  <View style={styles.saveBadge}>
                    <Text style={styles.saveText}>{t("paywall.save", { percent: item.save })}</Text>
                  </View>
                )}
              </Pressable>
            );
          })}
        </View>
      </ScrollView>

      {/* Bottom: buy button and the small print */}
      <View style={[styles.footer, { paddingBottom: insets.bottom + 12 }]}>
        <Pressable onPress={() => setStep("confirm")} style={({ pressed }) => [styles.ctaWrap, pressed && styles.pressed]}>
          <LinearGradient colors={GRADIENTS.brand} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={styles.cta}>
            <Text style={styles.ctaText}>
              {t("paywall.cta", { price: selected.price, period: t(`paywall.per.${selected.period}`) })}
            </Text>
          </LinearGradient>
        </Pressable>
        <Text style={styles.fine}>{t("paywall.renews")}</Text>
        {plan.mock_payments && <Text style={styles.testMode}>{t("paywall.testMode")}</Text>}
        <View style={styles.links}>
          <Pressable onPress={restore} hitSlop={6}>
            <Text style={styles.link}>{t("paywall.restore")}</Text>
          </Pressable>
          <Text style={styles.linkDot}>·</Text>
          <Pressable onPress={() => router.push("/terms")} hitSlop={6}>
            <Text style={styles.link}>{t("settings.termsOfUse")}</Text>
          </Pressable>
          <Text style={styles.linkDot}>·</Text>
          <Pressable onPress={() => router.push("/privacy")} hitSlop={6}>
            <Text style={styles.link}>{t("settings.privacyPolicy")}</Text>
          </Pressable>
        </View>
      </View>
      {close}

      {/* Pretend store sheet (test mode) */}
      <Modal
        visible={step === "confirm" || step === "processing"}
        transparent
        animationType="fade"
        statusBarTranslucent
        navigationBarTranslucent
        onRequestClose={() => step === "confirm" && setStep("choose")}
      >
        <View style={styles.storeBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => step === "confirm" && setStep("choose")} />
          <View style={[styles.storeSheet, { paddingBottom: insets.bottom + 20 }]}>
            <View style={styles.storeHeader}>
              <Text style={styles.storeName}>{store}</Text>
              {plan.mock_payments && (
                <View style={styles.testBadge}>
                  <Text style={styles.testBadgeText}>{t("paywall.testBadge")}</Text>
                </View>
              )}
            </View>
            {step === "processing" ? (
              <View style={styles.processing}>
                <ActivityIndicator size="large" color={COLORS.accent} />
                <Text style={styles.processingText}>{t("paywall.processing")}</Text>
              </View>
            ) : (
              <>
                <Text style={styles.storeTitle}>{t("paywall.confirmTitle")}</Text>
                <View style={styles.storeRow}>
                  <Text style={styles.storeLabel}>{t("paywall.subscription")}</Text>
                  <Text style={styles.storeValue}>
                    {APP_INFO.name} {planName} · {t(`paywall.products.${selected.key}`)}
                  </Text>
                </View>
                <View style={styles.storeRow}>
                  <Text style={styles.storeLabel}>{t("paywall.priceLabel")}</Text>
                  <Text style={styles.storeValue}>
                    {t("paywall.price", { price: selected.price })} / {t(`paywall.per.${selected.period}`)}
                  </Text>
                </View>
                <View style={styles.storeRow}>
                  <Text style={styles.storeLabel}>{t("paywall.payWith")}</Text>
                  <Text style={styles.storeValue}>{t("paywall.testCard")}</Text>
                </View>
                <Pressable onPress={pay} style={({ pressed }) => [styles.payButton, pressed && styles.pressed]}>
                  <Text style={styles.payText}>{t("paywall.pay")}</Text>
                </Pressable>
                <Pressable onPress={() => setStep("choose")} style={styles.cancel}>
                  <Text style={styles.cancelText}>{t("common.cancel")}</Text>
                </Pressable>
              </>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

function Hero({ icon }) {
  const { colors: COLORS, gradients: GRADIENTS } = useTheme();
  const styles = useStyles();
  return (
    <LinearGradient colors={GRADIENTS.brand} start={{ x: 0, y: 1 }} end={{ x: 1, y: 0 }} style={styles.hero}>
      <MaterialCommunityIcons name={icon} size={44} color={COLORS.onAccent} />
    </LinearGradient>
  );
}

const useStyles = makeStyles((COLORS) => ({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  centered: {
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
  },
  content: {
    paddingHorizontal: 20,
    paddingTop: 48,
    alignItems: "center",
  },
  close: {
    position: "absolute",
    left: 12,
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.surface,
  },
  pressed: {
    opacity: 0.7,
  },
  hero: {
    width: 88,
    height: 88,
    borderRadius: 28,
    alignItems: "center",
    justifyContent: "center",
    transform: [{ rotate: "-6deg" }],
  },
  title: {
    color: COLORS.text,
    fontSize: 26,
    fontWeight: "900",
    textAlign: "center",
    marginTop: 18,
  },
  subtitle: {
    color: COLORS.textSecondary,
    fontSize: 15,
    lineHeight: 21,
    textAlign: "center",
    marginTop: 6,
    marginHorizontal: 12,
  },
  features: {
    alignSelf: "stretch",
    gap: 8,
    marginTop: 22,
  },
  featureRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 12,
    borderRadius: 16,
    backgroundColor: COLORS.surface,
  },
  featureRowOn: {
    borderWidth: 1.5,
    borderColor: COLORS.accent,
  },
  featureIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.accentSoft,
  },
  featureIconOn: {
    backgroundColor: COLORS.accent,
  },
  featureText: {
    flex: 1,
  },
  featureTitle: {
    color: COLORS.text,
    fontSize: 15,
    fontWeight: "800",
  },
  featureSub: {
    color: COLORS.textSecondary,
    fontSize: 13,
    lineHeight: 18,
    marginTop: 2,
  },
  more: {
    color: COLORS.textSecondary,
    fontSize: 12,
    textAlign: "center",
    marginTop: 4,
  },
  products: {
    alignSelf: "stretch",
    gap: 10,
    marginTop: 22,
  },
  product: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 14,
    paddingHorizontal: 14,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
  },
  productOn: {
    borderColor: COLORS.accent,
    backgroundColor: COLORS.accentSoft,
  },
  productText: {
    flex: 1,
  },
  productName: {
    color: COLORS.text,
    fontSize: 16,
    fontWeight: "800",
  },
  productSub: {
    color: COLORS.textSecondary,
    fontSize: 13,
    marginTop: 1,
  },
  productPrice: {
    color: COLORS.text,
    fontSize: 16,
    fontWeight: "800",
  },
  saveBadge: {
    position: "absolute",
    top: -10,
    right: 14,
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 10,
    backgroundColor: COLORS.accentPink,
  },
  saveText: {
    color: "#111014",
    fontSize: 11,
    fontWeight: "900",
  },
  footer: {
    paddingHorizontal: 20,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.border,
    backgroundColor: COLORS.background,
    alignItems: "center",
  },
  ctaWrap: {
    alignSelf: "stretch",
  },
  cta: {
    height: 54,
    borderRadius: 27,
    alignItems: "center",
    justifyContent: "center",
  },
  ctaText: {
    color: COLORS.onAccent,
    fontSize: 16,
    fontWeight: "900",
  },
  fine: {
    color: COLORS.textSecondary,
    fontSize: 11,
    textAlign: "center",
    marginTop: 8,
  },
  testMode: {
    color: COLORS.accentPink,
    fontSize: 11,
    fontWeight: "700",
    textAlign: "center",
    marginTop: 2,
  },
  links: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 8,
  },
  link: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: "600",
    textDecorationLine: "underline",
  },
  linkDot: {
    color: COLORS.textSecondary,
  },
  secondary: {
    marginTop: 20,
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 14,
    backgroundColor: COLORS.surface,
  },
  secondaryText: {
    color: COLORS.danger,
    fontWeight: "700",
  },
  doneBadge: {
    width: 96,
    height: 96,
    borderRadius: 48,
    alignItems: "center",
    justifyContent: "center",
  },

  // Pretend store sheet
  storeBackdrop: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(0, 0, 0, 0.55)",
  },
  storeSheet: {
    backgroundColor: COLORS.backgroundElevated,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingHorizontal: 20,
    paddingTop: 16,
  },
  storeHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  storeName: {
    color: COLORS.text,
    fontSize: 17,
    fontWeight: "800",
  },
  testBadge: {
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 8,
    backgroundColor: COLORS.accentSoft,
  },
  testBadgeText: {
    color: COLORS.accent,
    fontSize: 11,
    fontWeight: "800",
  },
  storeTitle: {
    color: COLORS.text,
    fontSize: 20,
    fontWeight: "900",
    marginTop: 14,
    marginBottom: 6,
  },
  storeRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 12,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.border,
  },
  storeLabel: {
    color: COLORS.textSecondary,
    fontSize: 14,
  },
  storeValue: {
    flexShrink: 1,
    color: COLORS.text,
    fontSize: 14,
    fontWeight: "700",
    textAlign: "right",
  },
  payButton: {
    height: 52,
    marginTop: 18,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.accent,
  },
  payText: {
    color: COLORS.onAccent,
    fontSize: 16,
    fontWeight: "900",
  },
  cancel: {
    alignItems: "center",
    paddingVertical: 14,
  },
  cancelText: {
    color: COLORS.textSecondary,
    fontSize: 15,
    fontWeight: "700",
  },
  processing: {
    alignItems: "center",
    paddingVertical: 36,
    gap: 14,
  },
  processingText: {
    color: COLORS.text,
    fontSize: 15,
    fontWeight: "700",
  },
}));
