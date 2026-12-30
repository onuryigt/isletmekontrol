import { Redirect, Stack } from 'expo-router';

import { LockProvider } from '../../src/lib/lock';
import { useSession } from '../../src/lib/session';
import { useNotificationHandling, usePushRegistration } from '../../src/lib/usePush';
import { Loading } from '../../src/ui/components';
import { LockGate } from '../../src/ui/LockGate';
import { colors } from '../../src/ui/theme';

/** Giriş yapmış ve işyeri seçmiş kişinin ekranları (yönetici ekranları rol izniyle açılır). */
export default function StaffLayout() {
  const { ready, token, accountId, loading } = useSession();
  if (!ready || loading) return <Loading />;
  if (!token) return <Redirect href="/giris" />;
  if (!accountId) return <Redirect href="/hesaplar" />;
  // Uygulama kilidi (53. aşama) gezinmenin üstünde durur; kilitliyken içerik örtülür.
  return (
    <LockProvider>
      <LockGate>
        <StaffStack />
      </LockGate>
    </LockProvider>
  );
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
      <Stack.Screen name="depo-sayimlari" options={{ title: 'Depo sayımı' }} />
      <Stack.Screen name="depo-sayim" options={{ title: 'Sayım' }} />
      <Stack.Screen name="transferler" options={{ title: 'Gelen transferler' }} />
      <Stack.Screen name="transfer" options={{ title: 'Teslim alma' }} />
      <Stack.Screen name="siparis-teslimleri" options={{ title: 'Sipariş teslimi' }} />
      <Stack.Screen name="siparis-teslim" options={{ title: 'Teslim alma' }} />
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
      <Stack.Screen name="yonetici" options={{ title: 'Durum' }} />
      <Stack.Screen name="durum" options={{ title: 'Canlı durum' }} />
      <Stack.Screen name="onaylar" options={{ title: 'Onaylar' }} />
      <Stack.Screen name="duzeltme" options={{ title: 'Mesai düzeltme' }} />
      <Stack.Screen name="personel" options={{ title: 'Personel' }} />
      <Stack.Screen name="kisi" options={{ title: 'Kişi kartı' }} />
      <Stack.Screen name="vardiya-duzenle" options={{ title: 'Vardiya' }} />
      <Stack.Screen name="profil" options={{ title: 'Profilim' }} />
      <Stack.Screen name="haftalik-ozet" options={{ title: 'Haftalık özetim' }} />
    </Stack>
  );
}
