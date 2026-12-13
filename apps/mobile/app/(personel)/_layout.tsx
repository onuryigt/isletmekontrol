import { Redirect, Stack } from 'expo-router';

import { useSession } from '../../src/lib/session';
import { useNotificationHandling, usePushRegistration } from '../../src/lib/usePush';
import { Loading } from '../../src/ui/components';
import { colors } from '../../src/ui/theme';

/** Giriş yapmış ve işyeri seçmiş kişinin ekranları (yönetici ekranları rol izniyle açılır). */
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
      <Stack.Screen name="qr-okut" options={{ title: 'QR ile giriş-çıkış' }} />
      <Stack.Screen name="vardiya" options={{ title: 'Vardiyam' }} />
      <Stack.Screen name="vardiya-talep" options={{ title: 'Değişiklik iste' }} />
      <Stack.Screen name="musaitlik" options={{ title: 'Müsaitliğim' }} />
      <Stack.Screen name="acik-vardiyalar" options={{ title: 'Açık vardiyalar' }} />
      <Stack.Screen name="gorevler" options={{ title: 'Görevlerim' }} />
      <Stack.Screen name="izin" options={{ title: 'İzin talebi' }} />
      <Stack.Screen name="sayim" options={{ title: 'Gün sonu sayım' }} />
      <Stack.Screen name="prim" options={{ title: 'Primim' }} />
      <Stack.Screen name="belgelerim" options={{ title: 'Belgelerim' }} />
      <Stack.Screen name="belge" options={{ title: 'Belge' }} />
      <Stack.Screen name="duyurular" options={{ title: 'Duyurular' }} />
      <Stack.Screen name="duyuru" options={{ title: 'Duyuru' }} />
      <Stack.Screen name="bildirimler" options={{ title: 'Bildirimler' }} />
      <Stack.Screen name="bildirim-ayarlari" options={{ title: 'Bildirim ayarları' }} />
      <Stack.Screen name="telefon" options={{ title: 'Telefonum' }} />
      <Stack.Screen name="izin-onay" options={{ title: 'İzin onayları' }} />
      <Stack.Screen name="vardiya-plani" options={{ title: 'Vardiya planı' }} />
      <Stack.Screen name="vardiya-talepleri" options={{ title: 'Vardiya talepleri' }} />
      <Stack.Screen name="acik-vardiya-onay" options={{ title: 'Açık vardiyalar' }} />
      <Stack.Screen name="ekip-gorevleri" options={{ title: 'Ekip görevleri' }} />
      <Stack.Screen name="gorev-ver" options={{ title: 'Görev ver' }} />
      <Stack.Screen name="satis" options={{ title: 'Günlük satış' }} />
    </Stack>
  );
}
