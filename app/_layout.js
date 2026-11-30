import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { NavigationBar } from 'expo-navigation-bar';
import { StatusBar } from 'expo-status-bar';
import { useMemo } from 'react';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import SplashOverlay from '../components/SplashOverlay';
import { I18nProvider, useI18n } from '../lib/i18n';
import { AppThemeProvider, useTheme } from '../lib/theme-context';

function ThemedStack() {
  const { scheme, colors } = useTheme();
  const { t } = useI18n();

  // Navigation colours (screen backgrounds during transitions, headers)
  const navigationTheme = useMemo(() => {
    const base = scheme === 'light' ? DefaultTheme : DarkTheme;
    return {
      ...base,
      colors: {
        ...base.colors,
        primary: colors.accent,
        background: colors.background,
        card: colors.backgroundElevated,
        text: colors.text,
        border: colors.border,
      },
    };
  }, [scheme, colors]);

  return (
    <ThemeProvider value={navigationTheme}>
      <StatusBar style={scheme === 'light' ? 'dark' : 'light'} />
      {/* Android's back / home / recent buttons (3-button phones) follow the app's theme.
          The grey layer Android puts behind them is off (enforceContrast in app.json),
          so the tab bar's colour shows through. */}
      <NavigationBar style={scheme === 'light' ? 'dark' : 'light'} />
      <Stack>
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="login" options={{ headerShown: false }} />
        <Stack.Screen name="user-account-add" options={{ headerShown: false }} />
        <Stack.Screen name="venue-account-add" options={{ headerShown: false }} />
        <Stack.Screen name="account-type" options={{ headerShown: false }} />
        <Stack.Screen name="forgot-password" options={{ headerShown: false }} />
        <Stack.Screen name="verify-email" options={{ headerShown: false }} />
        <Stack.Screen name="protected" options={{ headerShown: false }} />
        {/* Readable before signing up (linked from the Terms checkbox) */}
        <Stack.Screen name="terms" options={{ title: t('settings.termsOfUse') }} />
        <Stack.Screen name="privacy" options={{ title: t('settings.privacyPolicy') }} />
        <Stack.Screen name="user/[id]" options={{ headerShown: false }} />
        <Stack.Screen name="user/posts" options={{ headerShown: false }} />
        <Stack.Screen name="notifications" options={{ headerShown: false }} />
      </Stack>
    </ThemeProvider>
  );
}

export default function RootLayout() {
  return (
    // KeyboardProvider: lets screens follow the keyboard frame by frame (the chat input bar).
    // The app draws edge to edge under Android's status and navigation bars (Expo's
    // default) and handles those areas itself; without these flags the library adds
    // its own padding there, which shows up as white bars on Android.
    <KeyboardProvider statusBarTranslucent navigationBarTranslucent preserveEdgeToEdge>
      <I18nProvider>
        <AppThemeProvider>
          <ThemedStack />
        </AppThemeProvider>
      </I18nProvider>
      {/* Glowing logo for ~1.2 s while the app loads underneath */}
      <SplashOverlay />
    </KeyboardProvider>
  );
}
