import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import type { Shift } from '../../api/types';
import { availabilityWarning } from '../../lib/availability';
import { addDays, dayKey, fmtDay, fmtLongDay, timeOf, startOfWeek } from '../../lib/format';
import { useMyBranches, useShiftRequestsToDecide, useShifts } from '../../lib/queries';
import { Banner, Button, Card, Empty, ErrorBanner, Loading } from '../../ui/components';
import { Screen } from '../../ui/Screen';
import { colors, space } from '../../ui/theme';
import { ManagerOnly } from './ManagerOnly';
import { branchLabel, ChoiceChips } from './TeamTasksScreen';

/** Haftanın 7 günü, her gün o güne başlayan vardiyalarla (boş günler de). */
export function weekDays(weekStart: Date, shifts: Shift[]): { day: string; date: Date; shifts: Shift[] }[] {
  return Array.from({ length: 7 }, (_, i) => {
    const date = addDays(weekStart, i);
    const day = dayKey(date);
    return { day, date, shifts: shifts.filter((s) => dayKey(new Date(s.startsAt)) === day) };
  });
}

export function ShiftPlanBody({ initialBranchId }: { initialBranchId?: string }) {
  const router = useRouter();
  const branches = useMyBranches('SHIFT_MANAGE');
  const list = branches.data ?? [];
  const [picked, setPicked] = useState(initialBranchId ?? '');
  const branchId = list.some((b) => b.id === picked) ? picked : (list[0]?.id ?? '');
  const [weekStart, setWeekStart] = useState(() => startOfWeek(new Date()));
  const params = useMemo(
    () => ({ branchId, from: weekStart.toISOString(), to: addDays(weekStart, 7).toISOString() }),
    [branchId, weekStart],
  );
  const shifts = useShifts(params, !!branchId);
  const requests = useShiftRequestsToDecide('OPEN');
  const waiting = (requests.data ?? []).filter((r) => r.status === 'PENDING' && r.canDecide && r.branchId === branchId).length;
  const days = weekDays(weekStart, shifts.data ?? []);
  const today = dayKey(new Date());
  const people = new Set((shifts.data ?? []).map((s) => s.membershipId)).size;

  if (branches.isPending) return <Loading />;
  if (!list.length) {
    return (
      <Screen>
        <ErrorBanner error={branches.error} />
        <Empty title="Şube yok" text="Vardiya planlayabildiğiniz bir şube bulunamadı." />
      </Screen>
    );
  }

  return (
    <Screen
      refreshing={shifts.isRefetching}
      onRefresh={() => {
        void shifts.refetch();
        void requests.refetch();
      }}
    >
      {list.length > 1 ? (
        <ChoiceChips label="Şube" value={branchId} onChange={setPicked} items={list.map((b) => ({ key: b.id, label: branchLabel(b, list) }))} />
      ) : null}
      {waiting > 0 ? (
        <View style={{ marginBottom: space(1.5) }}>
          <Banner tone="warning">{waiting} vardiya talebi onayınızı bekliyor.</Banner>
          <Button title="Talepleri aç" onPress={() => router.push('/vardiya-talepleri')} />
        </View>
      ) : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: space(1) }}>
        {waiting > 0 ? null : <Button tone="plain" title="Vardiya talepleri" onPress={() => router.push('/vardiya-talepleri')} />}
        <Button tone="plain" title="Açık vardiyalar" onPress={() => router.push('/acik-vardiya-onay')} />
        <Button title="Vardiya ekle" onPress={() => router.push(`/vardiya-duzenle?sube=${encodeURIComponent(branchId)}`)} />
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: space(1.5) }}>
        <Button tone="plain" title="‹ Önceki" onPress={() => setWeekStart((w) => addDays(w, -7))} />
        <Text accessibilityRole="header" style={{ color: colors.text, fontWeight: '700' }}>
          {fmtDay(weekStart.toISOString())} – {fmtDay(addDays(weekStart, 6).toISOString())}
        </Text>
        <Button tone="plain" title="Sonraki ›" onPress={() => setWeekStart((w) => addDays(w, 7))} />
      </View>
      <ErrorBanner error={shifts.error} />
      {shifts.isPending ? (
        <Loading />
      ) : (
        <>
          <Text style={{ color: colors.muted, marginBottom: space(1) }}>
            {shifts.data?.length ? `${shifts.data.length} vardiya, ${people} kişi` : 'Bu hafta vardiya yazılmamış.'}
          </Text>
          {days.map((d) => (
            <Card key={d.day} accessibilityLabel={fmtLongDay(d.date.toISOString())} style={{ marginBottom: space(1) }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <Text style={{ fontWeight: '700', color: d.day === today ? colors.primary : colors.text, flex: 1 }}>
                  {fmtLongDay(d.date.toISOString())}
                  {d.day === today ? ' · Bugün' : ''}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${fmtLongDay(d.date.toISOString())} vardiya ekle`}
                  hitSlop={8}
                  onPress={() => router.push(`/vardiya-duzenle?sube=${encodeURIComponent(branchId)}&gun=${d.day}`)}
                >
                  <Text style={{ color: colors.primary, fontWeight: '600' }}>+ Ekle</Text>
                </Pressable>
              </View>
              {d.shifts.length === 0 ? (
                <Text style={{ color: colors.muted, marginTop: 4 }}>Vardiya yok</Text>
              ) : (
                d.shifts.map((s) => {
                  const warning = availabilityWarning(s.availability);
                  return (
                    <Pressable
                      key={s.id}
                      accessibilityRole="button"
                      accessibilityLabel={`${s.personName} ${timeOf(s.startsAt)}–${timeOf(s.endsAt)} vardiyasını düzenle`}
                      onPress={() => router.push(`/vardiya-duzenle?id=${s.id}&sube=${encodeURIComponent(s.branchId)}&gun=${d.day}`)}
                      style={{ marginTop: 6 }}
                    >
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                        <Text style={{ color: colors.text, flex: 1 }}>{s.personName}</Text>
                        <Text style={{ color: colors.text, fontWeight: '600' }}>
                          {timeOf(s.startsAt)}–{timeOf(s.endsAt)}
                        </Text>
                      </View>
                      {warning ? (
                        <Text accessibilityLabel={`${s.personName} müsaitlik uyarısı`} style={{ color: colors.warning, fontSize: 13, marginTop: 2 }}>
                          Uyarı: {warning}
                        </Text>
                      ) : null}
                    </Pressable>
                  );
                })
              )}
            </Card>
          ))}
          <Text style={{ color: colors.muted, fontSize: 12, marginTop: space(1) }}>
            Düzenlemek için vardiyaya dokunun. Kaydetmeden önce çakışma ve müsaitlik kontrol edilir.
          </Text>
        </>
      )}
    </Screen>
  );
}

/** Yönetici: şubenin haftalık vardiya planı; vardiya eklenir ve düzenlenir. */
export function ShiftPlanScreen({ branchId }: { branchId?: string }) {
  return (
    <ManagerOnly permission="SHIFT_MANAGE">
      <ShiftPlanBody initialBranchId={branchId} />
    </ManagerOnly>
  );
}
