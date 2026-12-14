import { DrawerSummary } from './DrawerSummary';
import { useDrawerSummary } from '../../lib/queries';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import type { MobileHome, PickerBranch } from '../../api/types';
import { changePct, fmtChange, fmtMoney, timeOf } from '../../lib/format';
import { attentionRoute, attentionText } from '../../lib/manager';
import { canManage, isManager } from '../../lib/permissions';
import { useMobileHome } from '../../lib/queries';
import { useAccess } from '../../lib/session';
import { Banner, Card, Empty, ErrorBanner, Loading, SectionTitle } from '../../ui/components';
import { Screen } from '../../ui/Screen';
import { colors, space } from '../../ui/theme';
import { ChoiceChips } from './TeamTasksScreen';

export const pickerLabel = (b: PickerBranch, all: PickerBranch[]) => (new Set(all.map((x) => x.businessId)).size > 1 ? `${b.businessName} · ${b.name}` : b.name);

/** Şube seçici: tek şubede görünmez. */
export function BranchPicker({ branches, value, onChange }: { branches: PickerBranch[]; value: string; onChange: (v: string) => void }) {
  if (branches.length < 2) return null;
  return <ChoiceChips label="Şube" value={value} onChange={onChange} items={[{ key: '', label: 'Bütün şubeler' }, ...branches.map((b) => ({ key: b.id, label: pickerLabel(b, branches) }))]} />;
}

function Figure({ label, value, tone, onPress }: { label: string; value: number | null; tone?: string; onPress?: () => void }) {
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={`${label}: ${value ?? '-'}`}
      onPress={onPress}
      disabled={!onPress}
      style={{ width: '48.5%', backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: 14, padding: space(1.5), marginBottom: space(1) }}
    >
      <Text style={{ color: colors.muted, fontSize: 13 }}>{label}</Text>
      <Text style={{ color: value ? (tone ?? colors.text) : colors.text, fontSize: 26, fontWeight: '800', marginTop: 2 }}>{value ?? '-'}</Text>
    </Pressable>
  );
}

function SalesCard({ sales }: { sales: NonNullable<MobileHome['sales']> }) {
  const router = useRouter();
  const vsYesterday = sales.previousDaySameTime !== null ? changePct(sales.net, sales.previousDaySameTime) : null;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Bugünkü ciro ${fmtMoney(sales.net)}`} onPress={() => router.push('/satis')}>
      <Card style={{ marginBottom: space(1.5) }}>
        <Text style={{ color: colors.muted, fontSize: 13 }}>Bugünkü ciro{sales.lastSaleAt ? ` · son satış ${timeOf(sales.lastSaleAt)}` : ''}</Text>
        <Text style={{ fontSize: 30, fontWeight: '800', color: colors.text, marginTop: 2 }}>{fmtMoney(sales.net)}</Text>
        <Text style={{ color: colors.muted, marginTop: 2 }}>
          {sales.receipts} fiş
          {vsYesterday !== null ? ` · dün bu saate göre ${fmtChange(vsYesterday)}` : ''}
        </Text>
        {sales.target ? (
          <Text style={{ color: sales.target.expectedNow !== null && sales.net < sales.target.expectedNow ? colors.warning : colors.muted, marginTop: 2 }}>
            Hedef: {fmtMoney(sales.target.target)} · gerçekleşen %{Math.round(sales.target.achievement)}
          </Text>
        ) : null}
      </Card>
    </Pressable>
  );
}

/** Yönetici "Durum" ekranı: tek bakışta şube. */
export function ManagerHomeBody() {
  const router = useRouter();
  const access = useAccess();
  const [branchId, setBranchId] = useState('');
  const home = useMobileHome(branchId || undefined);
  const drawer = useDrawerSummary(branchId || undefined, canManage(access.data, 'POS_REPORTS_VIEW'));
  const data = home.data;
  const canFix = canManage(access.data, 'ATTENDANCE_MANAGE');
  const canPeople = canManage(access.data, 'MEMBER_VIEW');
  const canShifts = canManage(access.data, 'SHIFT_MANAGE');

  return (
    <Screen refreshing={home.isRefetching} onRefresh={() => { void home.refetch(); if (drawer.data) void drawer.refetch(); }}>
      <ErrorBanner error={home.error} />
      {home.isPending ? <Loading /> : null}
      {data ? (
        <>
          <BranchPicker branches={data.branches} value={branchId} onChange={setBranchId} />
          {drawer.data?.length ? <DrawerSummary rows={drawer.data}/> : null}
          {data.sales ? <SalesCard sales={data.sales} /> : null}
          {data.presence ? (
            <>
              <SectionTitle>Şu an</SectionTitle>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' }}>
                <Figure label="İçeride" value={data.presence.inside} onPress={() => router.push('/durum?filtre=INSIDE')} />
                <Figure label="Molada" value={data.presence.onBreak} tone={colors.warning} onPress={() => router.push('/durum?filtre=INSIDE')} />
                <Figure label="Geç kalan" value={data.presence.late} tone={colors.warning} onPress={() => router.push('/durum?filtre=LATE')} />
                <Figure label="Gelmedi" value={data.presence.notArrived} tone={colors.danger} onPress={() => router.push('/durum?filtre=MISSING')} />
              </View>
            </>
          ) : null}

          <SectionTitle>Beni bekleyenler</SectionTitle>
          {data.approvals.total === 0 ? (
            <Text style={{ color: colors.muted, marginBottom: space(1.5) }}>Onayınızı bekleyen bir şey yok.</Text>
          ) : (
            data.approvals.tabs
              .filter((t) => t.count > 0)
              .map((t) => (
                <Pressable
                  key={t.key}
                  accessibilityRole="button"
                  accessibilityLabel={`${t.label}, ${t.count} bekleyen`}
                  onPress={() => router.push(`/onaylar?sekme=${t.key}`)}
                  style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: 14, padding: space(1.5), marginBottom: space(1) }}
                >
                  <Text style={{ flex: 1, color: colors.text, fontWeight: '600' }}>{t.label}</Text>
                  <Text style={{ color: colors.text, fontWeight: '800' }}>{t.count}</Text>
                </Pressable>
              ))
          )}

          {data.attention.items.length ? (
            <>
              <SectionTitle>Bugün dikkat isteyenler</SectionTitle>
              {data.attention.items.map((it) => {
                const to = attentionRoute(it);
                return (
                  <Pressable
                    key={it.id}
                    accessibilityRole={to ? 'button' : undefined}
                    disabled={!to}
                    onPress={() => to && router.push(to as never)}
                    style={{ backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: 14, padding: space(1.5), marginBottom: space(1) }}
                  >
                    <Text style={{ color: it.severity === 'critical' ? colors.danger : it.severity === 'warning' ? colors.warning : colors.text, fontWeight: '600' }}>
                      {attentionText(it)}
                    </Text>
                    {it.branchName ? <Text style={{ color: colors.muted, fontSize: 13, marginTop: 2 }}>{it.branchName}</Text> : null}
                  </Pressable>
                );
              })}
              {data.attention.total > data.attention.items.length ? (
                <Text style={{ color: colors.muted, fontSize: 13, marginBottom: space(1) }}>{data.attention.total - data.attention.items.length} kayıt daha web panelinde.</Text>
              ) : null}
            </>
          ) : null}

          {data.tasks ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Bugünün görevleri" onPress={() => router.push('/ekip-gorevleri')}>
              <Card style={{ marginBottom: space(1.5) }}>
                <Text style={{ fontWeight: '700', color: colors.text }}>Bugünün görevleri</Text>
                <Text style={{ color: colors.muted, marginTop: 2 }}>
                  {data.tasks.total ? `${data.tasks.done}/${data.tasks.total} tamamlandı` : 'Bugün için görev yok'}
                  {data.tasks.overdue ? ` · ${data.tasks.overdue} gecikmiş` : ''}
                </Text>
              </Card>
            </Pressable>
          ) : null}

          <SectionTitle>Kısayollar</SectionTitle>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
            {[
              { key: 'durum', label: 'Canlı durum', to: '/durum', show: !!data.presence },
              { key: 'onaylar', label: 'Onaylar', to: '/onaylar', show: data.approvals.tabs.length > 0 },
              { key: 'personel', label: 'Personel', to: '/personel', show: canPeople },
              { key: 'vardiya', label: 'Vardiya planı', to: '/vardiya-plani', show: canShifts },
              { key: 'duzeltme', label: 'Mesai düzeltme', to: '/duzeltme', show: canFix },
            ]
              .filter((x) => x.show)
              .map((x) => (
                <Pressable
                  key={x.key}
                  accessibilityRole="button"
                  onPress={() => router.push(x.to as never)}
                  style={{ paddingHorizontal: 14, paddingVertical: 10, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, marginRight: 8, marginBottom: 8 }}
                >
                  <Text style={{ color: colors.text, fontWeight: '600' }}>{x.label}</Text>
                </Pressable>
              ))}
          </View>
          {!data.presence && !data.sales && data.approvals.tabs.length === 0 ? <Banner tone="info">Rolünüzde bu ekranda gösterilecek bir bilgi yok.</Banner> : null}
        </>
      ) : null}
    </Screen>
  );
}

/** Kapı: bir şeyi yönetebilen herkes görür; personel boş ekranla karşılaşmaz. */
export function ManagerHomeScreen() {
  const access = useAccess();
  if (access.isPending) return <Loading />;
  if (!isManager(access.data)) {
    return (
      <Screen>
        <ErrorBanner error={access.error} />
        <Empty title="Bu ekran yöneticiler için" text="Rolünüzde yönetim yetkisi yok." />
      </Screen>
    );
  }
  return <ManagerHomeBody />;
}
