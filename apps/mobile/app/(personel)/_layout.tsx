import { Redirect, Stack } from 'expo-router';

import { useSession } from '../../src/lib/session';
import { useNotificationHandling, usePushRegistration } from '../../src/lib/usePush';
import { Loading } from '../../src/ui/components';
import { colors } from '../../src/ui/theme';

/** Giriş yapmış ve işyeri seçmiş personelin ekranları. */
export default function StaffLayout() {
  const { ready, token, accountId, loading } = useSession();
  if (!ready || loading) return <Loading />;
  if (!token) return <Redirect href="/giris" />;
  if (!accountId) return <Redirect href="/hesaplar" />;
  return <StaffStack />;
}

function StaffStack() {
  usePushRegistration();
  useNotificationHandling();
  return (
    <Stack
      screenOptions={{
        headerTintColor: colors.primary,
        headerTitleStyle: { fontWeight: '700', color: colors.text },
        contentStyle: { backgroundColor: colors.bg },
        headerBackTitle: 'Geri',
      }}
    >
      <Stack.Screen name="ana" options={{ headerShown: false }} />
      <Stack.Screen name="giris-cikis" options={{ title: 'Giriş - çıkış' }} />
      <Stack.Screen name="vardiya" options={{ title: 'Vardiyam' }} />
      <Stack.Screen name="gorevler" options={{ title: 'Görevlerim' }} />
      <Stack.Screen name="izin" options={{ title: 'İzin talebi' }} />
      <Stack.Screen name="bildirimler" options={{ title: 'Bildirimler' }} />
      <Stack.Screen name="bildirim-ayarlari" options={{ title: 'Bildirim ayarları' }} />
      <Stack.Screen name="telefon" options={{ title: 'Telefonum' }} />
    </Stack>
  );
}
