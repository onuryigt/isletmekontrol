import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { initErrorReporting } from '../src/lib/error-reporting';
import { configureForegroundNotifications } from '../src/lib/push';
import { SessionProvider } from '../src/lib/session';
import { colors } from '../src/ui/theme';

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 15_000 } } });
configureForegroundNotifications();
// Hata takibi: EXPO_PUBLIC_SENTRY_DSN verilmişse açılır (docs/asama-14.md).
initErrorReporting();

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <SessionProvider>
          <StatusBar style="dark" />
          <Stack
            screenOptions={{
              headerTintColor: colors.primary,
              headerTitleStyle: { fontWeight: '700', color: colors.text },
              contentStyle: { backgroundColor: colors.bg },
              headerBackTitle: 'Geri',
            }}
          >
            <Stack.Screen name="index" options={{ headerShown: false }} />
            <Stack.Screen name="giris" options={{ headerShown: false }} />
            <Stack.Screen name="hesaplar" options={{ title: 'İşyeri seçin', headerBackVisible: false }} />
            <Stack.Screen name="telefon-dogrula" options={{ title: 'Telefon doğrulama', headerBackVisible: false }} />
            <Stack.Screen name="(personel)" options={{ headerShown: false }} />
          </Stack>
        </SessionProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
