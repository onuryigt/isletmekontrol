import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';

import type { PersonOverview, PersonSummary } from '../../api/types';
import { fmtDate, fmtDay, fmtDuration, LEAVE_TYPE_LABEL } from '../../lib/format';
import { avatarPath, telUrl } from '../../lib/manager';
import { canManage, isManager } from '../../lib/permissions';
import { usePeople, usePersonCard, usePersonOverview } from '../../lib/queries';
import { useAccess } from '../../lib/session';
import { Avatar } from '../../ui/Avatar';
import { Button, Card, Empty, ErrorBanner, Field, Loading, SectionTitle } from '../../ui/components';
import { Screen } from '../../ui/Screen';
import { colors, space } from '../../ui/theme';
import { ManagerOnly } from './ManagerOnly';

export function branchesText(p: Pick<PersonSummary, 'allBranches' | 'branches'>): string {
  if (p.allBranches) return 'Bütün şubeler';
  return p.branches.map((b) => b.name).join(', ') || 'Şube yok';
}

function PersonRow({ p }: { p: PersonSummary }) {
  const router = useRouter();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={p.user.fullName}
      onPress={() => router.push(`/kisi?id=${encodeURIComponent(p.id)}`)}
      style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: 14, padding: space(1.5), marginBottom: space(1) }}
    >
      <Avatar name={p.user.fullName} path={avatarPath(p.id, p.user.avatarUpdatedAt)} />
      <View style={{ flex: 1, marginLeft: space(1.5) }}>
        <Text style={{ fontWeight: '700', color: colors.text }}>{p.user.fullName}</Text>
        <Text style={{ color: colors.muted, fontSize: 13 }}>
          {p.role.name} · {branchesText(p)}
        </Text>
      </View>
    </Pressable>
  );
}

function StaffListBody() {
  const [q, setQ] = useState('');
  const people = usePeople(q);
  const list = people.data?.people ?? [];
  return (
    <Screen refreshing={people.isRefetching} onRefresh={() => void people.refetch()}>
      <Field label="Ara" value={q} onChangeText={setQ} placeholder="Ad, e-posta ya da telefon" autoCorrect={false} />
      <ErrorBanner error={people.error} />
      {people.isPending ? <Loading /> : list.length === 0 ? <Empty title="Kimse bulunamadı" text={q ? 'Aramanıza uyan çalışan yok.' : undefined} /> : null}
      {list.map((p) => (
        <PersonRow key={p.id} p={p} />
      ))}
      <Text style={{ color: colors.muted, fontSize: 12, marginTop: space(1) }}>Kişi eklemek, rol ve şube değiştirmek web panelinde.</Text>
    </Screen>
  );
}

/** Yönetici: personel listesi (yalnız görüntüleme). */
export function StaffListScreen() {
  return (
    <ManagerOnly permission="MEMBER_VIEW">
      <StaffListBody />
    </ManagerOnly>
  );
}

function WeekCard({ o }: { o: PersonOverview }) {
  return (
    <Card style={{ marginBottom: space(1.5) }}>
      <Text style={{ fontWeight: '700', color: colors.text }}>Bu hafta</Text>
      <Text style={{ color: colors.muted, marginTop: 2 }}>
        {[
          o.week.plannedMinutes !== null ? `Planlı ${fmtDuration(o.week.plannedMinutes)}` : null,
          o.week.workedMinutes !== null ? `çalıştı ${fmtDuration(o.week.workedMinutes)}` : null,
          o.week.breakMinutes ? `mola ${fmtDuration(o.week.breakMinutes)}` : null,
        ]
          .filter(Boolean)
          .join(' · ') || 'Görme yetkiniz olan bir bilgi yok.'}
      </Text>
      {o.week.days
        .filter((d) => d.shifts.length || d.workedMinutes)
        .map((d) => {
          const [y, m, day] = d.date.split('-').map(Number);
          return (
            <View key={d.date} style={{ flexDirection: 'row', marginTop: 6 }}>
              <Text style={{ color: colors.text, width: 110 }}>{fmtDay(new Date(y, m - 1, day))}</Text>
              <Text style={{ color: colors.muted, flex: 1 }}>
                {d.plannedMinutes ? `plan ${fmtDuration(d.plannedMinutes)}` : 'vardiya yok'}
                {d.workedMinutes !== null ? ` · çalıştı ${fmtDuration(d.workedMinutes)}` : ''}
                {d.open ? ' · şu an içeride' : ''}
              </Text>
            </View>
          );
        })}
    </Card>
  );
}

function PersonCardBody({ id }: { id: string }) {
  const router = useRouter();
  const access = useAccess();
  const card = usePersonCard(id);
  const overview = usePersonOverview(id);
  const p = card.data?.person;
  if (card.isPending) return <Loading />;
  if (!p) {
    return (
      <Screen>
        <ErrorBanner error={card.error} />
        <Empty title="Kişi bulunamadı" />
      </Screen>
    );
  }
  const o = overview.data;
  return (
    <Screen
      refreshing={card.isRefetching}
      onRefresh={() => {
        void card.refetch();
        void overview.refetch();
      }}
    >
      <View style={{ alignItems: 'center', marginBottom: space(2) }}>
        <Avatar name={p.user.fullName} path={avatarPath(p.id, p.user.avatarUpdatedAt)} size={88} />
        <Text accessibilityRole="header" style={{ fontSize: 20, fontWeight: '700', color: colors.text, marginTop: space(1) }}>
          {p.user.fullName}
        </Text>
        <Text style={{ color: colors.muted }}>
          {p.role.name} · {branchesText(p)}
        </Text>
        {p.status !== 'ACTIVE' ? <Text style={{ color: colors.warning, marginTop: 2 }}>Hesabı kapalı</Text> : null}
      </View>
      <Card style={{ marginBottom: space(1.5) }}>
        <SectionTitle>İletişim</SectionTitle>
        <Text style={{ color: colors.text }}>{p.user.email}</Text>
        {p.user.phone ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4 }}>
            <Text style={{ color: colors.text, flex: 1 }}>{p.user.phone}</Text>
            <Button tone="plain" title="Ara" onPress={() => void Linking.openURL(telUrl(p.user.phone!))} />
          </View>
        ) : (
          <Text style={{ color: colors.muted, marginTop: 4 }}>Telefon yok</Text>
        )}
        {p.hiredOn ? <Text style={{ color: colors.muted, marginTop: 4 }}>İşe giriş: {fmtDate(p.hiredOn)}</Text> : null}
      </Card>
      <ErrorBanner error={overview.error} />
      {o ? (
        <>
          <WeekCard o={o} />
          {o.tasks ? (
            <Card style={{ marginBottom: space(1.5) }}>
              <Text style={{ fontWeight: '700', color: colors.text }}>Görevler</Text>
              <Text style={{ color: o.tasks.overdue ? colors.warning : colors.muted, marginTop: 2 }}>
                {o.tasks.open} açık görev{o.tasks.overdue ? `, ${o.tasks.overdue} gecikmiş` : ''}
              </Text>
            </Card>
          ) : null}
          {o.leaves ? (
            <Card style={{ marginBottom: space(1.5) }}>
              <Text style={{ fontWeight: '700', color: colors.text }}>İzinler</Text>
              {o.leaves.pending ? <Text style={{ color: colors.warning, marginTop: 2 }}>{o.leaves.pending} izin talebi onay bekliyor</Text> : null}
              {o.leaves.upcoming.map((l) => (
                <Text key={l.id} style={{ color: colors.muted, marginTop: 2 }}>
                  {LEAVE_TYPE_LABEL[l.type]}: {fmtDate(l.startDate)}
                  {l.endDate !== l.startDate ? ` – ${fmtDate(l.endDate)}` : ''}
                </Text>
              ))}
              {!o.leaves.pending && !o.leaves.upcoming.length ? <Text style={{ color: colors.muted, marginTop: 2 }}>Yaklaşan izin yok</Text> : null}
            </Card>
          ) : null}
        </>
      ) : overview.isPending ? (
        <Loading />
      ) : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {canManage(access.data, 'ATTENDANCE_MANAGE') ? <Button tone="plain" title="Mesaisini düzelt" onPress={() => router.push(`/duzeltme?kisi=${encodeURIComponent(p.id)}`)} /> : null}
        {canManage(access.data, 'SHIFT_MANAGE') ? <Button tone="plain" title="Vardiya yaz" onPress={() => router.push(`/vardiya-duzenle?kisi=${encodeURIComponent(p.id)}`)} /> : null}
      </View>
      <Text style={{ color: colors.muted, fontSize: 12, marginTop: space(1) }}>Özlük dosyası ve hesap ayarları web panelinde.</Text>
    </Screen>
  );
}

/** Kişi kartı (yalnız görüntüleme): iletişim, bu hafta, görevler, izinler. */
export function PersonCardScreen({ id }: { id?: string }) {
  const access = useAccess();
  if (access.isPending) return <Loading />;
  if (!id) return <Empty title="Kişi seçilmedi" />;
  if (!isManager(access.data)) {
    return (
      <Screen>
        <Empty title="Bu ekran yöneticiler için" text="Rolünüzde yönetim yetkisi yok." />
      </Screen>
    );
  }
  return <PersonCardBody id={id} />;
}
