import { useRouter } from 'expo-router';
import { Pressable, Text, View } from 'react-native';

import { runtimePermissions } from '../api/branchRuntime';
import { BranchAccess } from './BranchAccess';
import type { MyAccess } from '../api/types';
import { BRAND } from '../config';
import { accountStatusText, can, canManage, isManager, managerTools, PermissionKey } from '../lib/permissions';
import { usePhoneConfig } from '../lib/phone';
import { waitingOpenShifts } from '../lib/availability';
import { useApprovalSummary, useLeavesToDecide, useMyAckDocuments, useMyAnnouncements, useOpenShiftsToManage, useShiftRequestsToDecide, useUnreadCount } from '../lib/queries';
import { useAccess, useSession } from '../lib/session';
import { Banner, ErrorBanner, Loading } from '../ui/components';
import { BrandMark } from '../ui/BrandMark';
import { Screen } from '../ui/Screen';
import { brandColors, colors, radius, space } from '../ui/theme';

export type StaffRoute = '/giris-cikis' | '/vardiya' | '/acik-vardiyalar' | '/musaitlik' | '/gorevler' | '/izin' | '/sayim' | '/depo-sayimlari' | '/transferler' | '/siparis-teslimleri' | '/prim';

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
  { key: 'openShifts', title: 'Açık vardiyalar', text: 'Boş vardiyalara başvurun.', color: colors.info, permission: 'SHIFT_VIEW', to: '/acik-vardiyalar' },
  { key: 'availability', title: 'Müsaitliğim', text: 'Hangi gün ve saatlerde çalışabileceğinizi bildirin.', color: colors.accent, permission: 'SHIFT_VIEW', to: '/musaitlik' },
  { key: 'tasks', title: 'Görevlerim', text: 'Size verilen işler ve kontrol listeleri.', color: colors.tasks, permission: 'TASK_VIEW', to: '/gorevler' },
  { key: 'leave', title: 'İzin talebi', text: 'Yıllık izin veya mazeret izni isteyin.', color: colors.leave, permission: 'LEAVE_REQUEST', to: '/izin' },
  { key: 'count', title: 'Gün sonu sayım', text: 'Kasayı ve ürünleri sayıp girin.', color: colors.count, permission: 'COUNT_SUBMIT', to: '/sayim' },
  { key: 'stockCount', title: 'Depo sayımı', text: 'Barkod okutarak depoyu sayın.', color: colors.count, permission: 'STOCK_COUNT', to: '/depo-sayimlari' },
  { key: 'stockTransfer', title: 'Gelen transferler', text: 'Yoldaki ürünleri sayıp teslim alın.', color: colors.info, permission: 'STOCK_TRANSFER', to: '/transferler' },
  { key: 'purchaseReceive', title: 'Sipariş teslimi', text: 'Tedarikçiden gelen malı sayıp stoğa alın.', color: colors.count, permission: 'STOCK_ENTRY', to: '/siparis-teslimleri' },
  { key: 'bonus', title: 'Primim', text: 'Hedef ilerlemeniz, priminiz ve puanınız.', color: colors.warning, permission: 'BONUS_SELF', to: '/prim' },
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
  const grants = runtimePermissions(access.data?.permissions ?? {});
  const firstName = user?.fullName.split(/\s+/)[0] ?? '';
  const status = access.data?.account.status;
  const unreadCount = unread.data?.unread ?? 0;
  const phoneRequired = usePhoneConfig().data?.required === true;
  const phoneUnverified = phoneRequired && !!user && user.phoneVerified === false;
  const tools = managerTools(access.data);
  const pendingLeaves = useLeavesToDecide('PENDING', canManage(access.data, 'LEAVE_APPROVE'));
  const pendingCount = pendingLeaves.data?.length ?? 0;
  const shiftRequests = useShiftRequestsToDecide('OPEN', canManage(access.data, 'SHIFT_MANAGE'));
  const pendingShiftCount = (shiftRequests.data ?? []).filter((r) => r.status === 'PENDING' && r.canDecide).length;
  const openShifts = useOpenShiftsToManage('OPEN', canManage(access.data, 'SHIFT_MANAGE'));
  const waitingOpenShiftCount = waitingOpenShifts(openShifts.data ?? []);
  // Belgelerim: yalnızca kişiye sunulmuş bir belge varsa görünür (izin gerektirmez).
  const myDocs = useMyAckDocuments();
  const docCount = myDocs.data?.documents.length ?? 0;
  const docPending = myDocs.data?.pendingCount ?? 0;
  const docOverdue = myDocs.data?.overdueCount ?? 0;
  // Duyurular (42. aşama): kişiye gönderilmiş duyuru varsa görünür (izin gerektirmez).
  const myAnnouncements = useMyAnnouncements();
  const announcementCount = myAnnouncements.data?.items.length ?? 0;
  const announcementsUnread = myAnnouncements.data?.unread ?? 0;
  // Telefonda yönetici ekranları (53. aşama): "Durum" girişi ve beni bekleyenler.
  const manager = isManager(access.data);
  const approvals = useApprovalSummary(manager);
  const approvalsWaiting = approvals.data?.total ?? 0;
  const hasWeek = can(access.data, 'ATTENDANCE_SELF') || can(access.data, 'SHIFT_VIEW') || can(access.data, 'TASK_VIEW');
  const badgeOf = (key: string) =>
    key === 'leaves' ? pendingCount : key === 'shifts' ? pendingShiftCount : key === 'openShifts' ? waitingOpenShiftCount : 0;

  return (
    <Screen
      refreshing={access.isRefetching}
      onRefresh={() => {
        void access.refetch();
        void unread.refetch();
        void myDocs.refetch();
        void myAnnouncements.refetch();
        if (tools.some((t) => t.key === 'leaves')) void pendingLeaves.refetch();
        if (tools.some((t) => t.key === 'shifts')) void shiftRequests.refetch();
        if (tools.some((t) => t.key === 'openShifts')) void openShifts.refetch();
        if (manager) void approvals.refetch();
      }}
    >
      <View style={{ backgroundColor: brandColors.ink, borderRadius: radius.card, padding: space(2.5), marginBottom: space(2) }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', rowGap: space(1) }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', flexGrow: 1, flexShrink: 1, minWidth: 135 }}>
            <BrandMark size={28} dark />
            <Text style={{ color: colors.card, fontWeight: '700', flexShrink: 1, marginHorizontal: space(1) }}>{BRAND}</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={`Bildirimler, ${unreadCount} okunmamış`} onPress={() => router.push('/bildirimler')} hitSlop={8}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Text style={{ color: colors.card, fontSize: 15 }}>Bildirimler</Text>
              {unreadCount > 0 ? (
                <View style={{ marginLeft: 6, backgroundColor: colors.danger, borderRadius: 999, minWidth: 20, paddingHorizontal: 5, alignItems: 'center' }}>
                  <Text style={{ color: colors.card, fontWeight: '700', fontSize: 12 }}>{unreadCount > 99 ? '99+' : unreadCount}</Text>
                </View>
              ) : null}
            </View>
          </Pressable>
        </View>
        <Text accessibilityRole="header" style={{ color: colors.card, fontSize: 22, fontWeight: '700', marginTop: space(2) }}>
          {greeting()}
          {firstName ? `, ${firstName}` : ''}
        </Text>
        {access.data ? (
          <Text style={{ color: colors.card, opacity: 0.9, marginTop: 4 }}>
            {access.data.account.name} · {access.data.role.name}
          </Text>
        ) : null}
      </View>

      <ErrorBanner error={access.error} />
      {status === 'READ_ONLY' || status === 'SUSPENDED' ? <Banner tone="warning">{accountStatusText(status, access.data?.account.trialEndsAt ?? null)}</Banner> : null}
      {access.isPending ? <Loading /> : null}
      {access.isSuccess && access.fetchStatus === 'idle' && grants.length > 0 && (status === 'ACTIVE' || status === 'TRIAL') &&
        <BranchAccess key={JSON.stringify([access.data.account.id, access.data.membershipId, access.data.units, access.data.permissions, access.data.modules])}
          accountId={access.data.account.id} membershipId={access.data.membershipId} grants={grants} />}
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
              borderRadius: radius.card,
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

      {manager ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={approvalsWaiting ? `Durum, ${approvalsWaiting} onay bekliyor` : 'Durum'}
          onPress={() => router.push('/yonetici')}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: colors.card,
            borderRadius: radius.card,
            borderWidth: 1,
            borderColor: colors.primary,
            padding: space(2),
            marginBottom: space(1.5),
            opacity: pressed ? 0.85 : 1,
          })}
        >
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: '700', color: colors.text }}>Durum</Text>
            <Text style={{ color: colors.muted, fontSize: 13, marginTop: 2 }}>
              {approvalsWaiting ? `${approvalsWaiting} kayıt onayınızı bekliyor.` : 'Bugünün cirosu, içeride olanlar ve dikkat isteyenler.'}
            </Text>
          </View>
          {approvalsWaiting ? (
            <View style={{ backgroundColor: colors.danger, borderRadius: 999, minWidth: 24, paddingHorizontal: 6, paddingVertical: 2, alignItems: 'center' }}>
              <Text style={{ color: colors.card, fontWeight: '700' }}>{approvalsWaiting > 99 ? '99+' : approvalsWaiting}</Text>
            </View>
          ) : null}
        </Pressable>
      ) : null}
      {hasWeek ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Haftalık özetim"
          onPress={() => router.push('/haftalik-ozet')}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: colors.card,
            borderRadius: radius.card,
            borderWidth: 1,
            borderColor: colors.border,
            padding: space(2),
            marginBottom: space(1.5),
            opacity: pressed ? 0.85 : 1,
          })}
        >
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: '700', color: colors.text }}>Haftalık özetim</Text>
            <Text style={{ color: colors.muted, fontSize: 13, marginTop: 2 }}>Geçen hafta çalıştığınız saatler, vardiyalar ve görevler.</Text>
          </View>
        </Pressable>
      ) : null}
      {announcementCount > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={announcementsUnread ? `Duyurular, ${announcementsUnread} okunmamış` : 'Duyurular'}
          onPress={() => router.push('/duyurular' as never)}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: colors.card,
            borderRadius: radius.card,
            borderWidth: 1,
            borderColor: colors.border,
            padding: space(2),
            marginBottom: space(1.5),
            opacity: pressed ? 0.85 : 1,
          })}
        >
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: '700', color: colors.text }}>Duyurular</Text>
            <Text style={{ color: colors.muted, fontSize: 13, marginTop: 2 }}>
              {announcementsUnread ? `${announcementsUnread} okunmamış duyuru var.` : 'Yöneticinizin gönderdiği duyurular.'}
            </Text>
          </View>
          {announcementsUnread ? (
            <View style={{ backgroundColor: colors.info, borderRadius: 999, minWidth: 24, paddingHorizontal: 6, paddingVertical: 2, alignItems: 'center' }}>
              <Text style={{ color: colors.card, fontWeight: '700' }}>{announcementsUnread > 99 ? '99+' : announcementsUnread}</Text>
            </View>
          ) : null}
        </Pressable>
      ) : null}
      {docCount > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={docPending ? `Belgelerim, ${docPending} onay bekliyor` : 'Belgelerim'}
          onPress={() => router.push('/belgelerim')}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: colors.card,
            borderRadius: radius.card,
            borderWidth: 1,
            borderColor: docOverdue ? colors.danger : colors.border,
            padding: space(2),
            marginBottom: space(1.5),
            opacity: pressed ? 0.85 : 1,
          })}
        >
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: '700', color: colors.text }}>Belgelerim</Text>
            <Text style={{ color: colors.muted, fontSize: 13, marginTop: 2 }}>
              {docPending
                ? `${docPending} belge onayınızı bekliyor${docOverdue ? `; ${docOverdue} belgenin süresi geçti` : ''}.`
                : 'Size sunulan sözleşme, yönetmelik ve talimatlar.'}
            </Text>
          </View>
          {docPending ? (
            <View style={{ backgroundColor: docOverdue ? colors.danger : colors.warning, borderRadius: 999, minWidth: 24, paddingHorizontal: 6, paddingVertical: 2, alignItems: 'center' }}>
              <Text style={{ color: colors.card, fontWeight: '700' }}>{docPending > 99 ? '99+' : docPending}</Text>
            </View>
          ) : null}
        </Pressable>
      ) : null}

      {access.data && cards.length === 0 && tools.length === 0 && docCount === 0 && announcementCount === 0 && !isManager(access.data) ? (
        <Banner tone="info">Rolünüzde bu ekranda gösterilecek bir iş yok. Yöneticinizle görüşebilirsiniz.</Banner>
      ) : null}
      {tools.length ? (
        <View style={{ marginTop: space(1) }}>
          <Text accessibilityRole="header" style={{ fontSize: 17, fontWeight: '700', color: colors.text, marginBottom: space(1) }}>
            Yönetim
          </Text>
          {tools.map((t) => {
            const badge = badgeOf(t.key);
            return (
              <Pressable
                key={t.key}
                accessibilityRole="button"
                accessibilityLabel={badge ? `${t.title}, ${badge} bekleyen` : t.title}
                onPress={() => router.push(t.to)}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  backgroundColor: colors.card,
                  borderRadius: radius.card,
                  borderWidth: 1,
                  borderColor: colors.border,
                  padding: space(2),
                  marginBottom: space(1),
                  opacity: pressed ? 0.85 : 1,
                })}
              >
                <View style={{ flex: 1 }}>
                  <Text style={{ fontWeight: '700', color: colors.text }}>{t.title}</Text>
                  <Text style={{ color: colors.muted, fontSize: 13, marginTop: 2 }}>{t.text}</Text>
                </View>
                {badge ? (
                  <View style={{ backgroundColor: colors.danger, borderRadius: 999, minWidth: 24, paddingHorizontal: 6, paddingVertical: 2, alignItems: 'center' }}>
                    <Text style={{ color: colors.card, fontWeight: '700' }}>{badge > 99 ? '99+' : badge}</Text>
                  </View>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}
      {manager ? <Banner tone="info">Şube, ekip ve rapor ayarları web panelinde.</Banner> : null}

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
        <Pressable accessibilityRole="button" onPress={() => router.push('/profil')} style={{ padding: space(1.5) }}>
          <Text style={{ color: colors.primary, fontWeight: '600' }}>Profilim</Text>
        </Pressable>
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
