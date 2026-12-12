import { useRouter } from 'expo-router';
import { Pressable, Text, View } from 'react-native';

import type { MyAccess } from '../api/types';
import { BRAND } from '../config';
import { accountStatusText, can, isManager, PermissionKey } from '../lib/permissions';
import { usePhoneConfig } from '../lib/phone';
import { useUnreadCount } from '../lib/queries';
import { useAccess, useSession } from '../lib/session';
import { Banner, ErrorBanner, Loading } from '../ui/components';
import { Screen } from '../ui/Screen';
import { colors, space } from '../ui/theme';

export type StaffRoute = '/giris-cikis' | '/vardiya' | '/gorevler' | '/izin';

interface StaffCard {
  key: string;
  title: string;
  text: string;
  color: string;
  permission: PermissionKey;
  to: StaffRoute;
}

/** Ana ekrandaki kartlar; her kart kişinin rolünde ilgili izin varsa görünür (web'deki V1 ile aynı). */
export const STAFF_CARDS: StaffCard[] = [
  { key: 'attendance', title: 'Giriş - çıkış', text: 'İşe başlarken ve çıkarken dokunun.', color: colors.attendance, permission: 'ATTENDANCE_SELF', to: '/giris-cikis' },
  { key: 'shift', title: 'Vardiyam', text: 'Bu haftaki çalışma saatleriniz.', color: colors.shift, permission: 'SHIFT_VIEW', to: '/vardiya' },
  { key: 'tasks', title: 'Görevlerim', text: 'Size verilen işler ve kontrol listeleri.', color: colors.tasks, permission: 'TASK_VIEW', to: '/gorevler' },
  { key: 'leave', title: 'İzin talebi', text: 'Yıllık izin veya mazeret izni isteyin.', color: colors.leave, permission: 'LEAVE_REQUEST', to: '/izin' },
];

export function visibleCards(access: MyAccess | undefined) {
  return STAFF_CARDS.filter((c) => can(access, c.permission));
}

export function greeting(now = new Date()) {
  const h = now.getHours();
  if (h < 5) return 'İyi geceler';
  if (h < 12) return 'Günaydın';
  if (h < 18) return 'İyi günler';
  return 'İyi akşamlar';
}

export function HomeScreen() {
  const access = useAccess();
  const unread = useUnreadCount();
  const { user, accounts, logout, selectAccount } = useSession();
  const router = useRouter();
  const cards = visibleCards(access.data);
  const firstName = user?.fullName.split(/\s+/)[0] ?? '';
  const status = access.data?.account.status;
  const unreadCount = unread.data?.unread ?? 0;
  const phoneRequired = usePhoneConfig().data?.required === true;
  const phoneUnverified = phoneRequired && !!user && user.phoneVerified === false;

  return (
    <Screen
      refreshing={access.isRefetching}
      onRefresh={() => {
        void access.refetch();
        void unread.refetch();
      }}
    >
      <View style={{ backgroundColor: colors.primary, borderRadius: 16, padding: space(2.5), marginBottom: space(2) }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text style={{ color: '#fff', fontWeight: '700', flex: 1 }}>{BRAND}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={`Bildirimler, ${unreadCount} okunmamış`} onPress={() => router.push('/bildirimler')} hitSlop={8}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Text style={{ color: '#fff', fontSize: 15 }}>Bildirimler</Text>
              {unreadCount > 0 ? (
                <View style={{ marginLeft: 6, backgroundColor: colors.danger, borderRadius: 999, minWidth: 20, paddingHorizontal: 5, alignItems: 'center' }}>
                  <Text style={{ color: '#fff', fontWeight: '700', fontSize: 12 }}>{unreadCount > 99 ? '99+' : unreadCount}</Text>
                </View>
              ) : null}
            </View>
          </Pressable>
        </View>
        <Text accessibilityRole="header" style={{ color: '#fff', fontSize: 22, fontWeight: '700', marginTop: space(2) }}>
          {greeting()}
          {firstName ? `, ${firstName}` : ''}
        </Text>
        {access.data ? (
          <Text style={{ color: '#fff', opacity: 0.9, marginTop: 4 }}>
            {access.data.account.name} · {access.data.role.name}
          </Text>
        ) : null}
      </View>

      <ErrorBanner error={access.error} />
      {status === 'READ_ONLY' || status === 'SUSPENDED' ? <Banner tone="warning">{accountStatusText(status, access.data?.account.trialEndsAt ?? null)}</Banner> : null}
      {access.isPending ? <Loading /> : null}
      {phoneUnverified ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Telefonumu doğrula" onPress={() => router.push('/telefon')}>
          <Banner tone="warning">Telefonunuz doğrulanmadı. Doğrulamak için dokunun.</Banner>
        </Pressable>
      ) : null}

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' }}>
        {cards.map((c) => (
          <Pressable
            key={c.key}
            accessibilityRole="button"
            accessibilityLabel={c.title}
            onPress={() => router.push(c.to)}
            style={({ pressed }) => ({
              width: '48.5%',
              minHeight: 140,
              backgroundColor: colors.card,
              borderRadius: 14,
              borderWidth: 1,
              borderColor: colors.border,
              padding: space(2),
              marginBottom: space(1.5),
              opacity: pressed ? 0.85 : 1,
            })}
          >
            <View style={{ width: 40, height: 40, borderRadius: 10, backgroundColor: c.color }} />
            <Text style={{ fontWeight: '700', marginTop: space(1.5), color: colors.text }}>{c.title}</Text>
            <Text style={{ color: colors.muted, fontSize: 13, marginTop: 2 }}>{c.text}</Text>
          </Pressable>
        ))}
      </View>

      {access.data && cards.length === 0 && !isManager(access.data) ? (
        <Banner tone="info">Rolünüzde bu ekranda gösterilecek bir iş yok. Yöneticinizle görüşebilirsiniz.</Banner>
      ) : null}
      {isManager(access.data) ? <Banner tone="info">Yönetim işleri (şubeler, ekip, raporlar) web panelinde.</Banner> : null}

      <View style={{ flexDirection: 'row', justifyContent: 'center', marginTop: space(2) }}>
        {accounts.length > 1 ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              selectAccount(null);
              router.replace('/hesaplar');
            }}
            style={{ padding: space(1.5) }}
          >
            <Text style={{ color: colors.primary, fontWeight: '600' }}>İşyeri değiştir</Text>
          </Pressable>
        ) : null}
        <Pressable accessibilityRole="button" onPress={() => router.push('/telefon')} style={{ padding: space(1.5) }}>
          <Text style={{ color: colors.primary, fontWeight: '600' }}>Telefonum</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            void logout().then(() => router.replace('/giris'));
          }}
          style={{ padding: space(1.5) }}
        >
          <Text style={{ color: colors.primary, fontWeight: '600' }}>Çıkış yap</Text>
        </Pressable>
      </View>
    </Screen>
  );
}
