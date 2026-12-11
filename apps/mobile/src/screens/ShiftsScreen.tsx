import { useMemo } from 'react';
import { Text, View } from 'react-native';

import type { Shift } from '../api/types';
import { addDays, dayKey, fmtLongDay, timeOf } from '../lib/format';
import { useShifts } from '../lib/queries';
import { Card, Chip, Empty, ErrorBanner, Loading } from '../ui/components';
import { Screen } from '../ui/Screen';
import { colors, space } from '../ui/theme';

/** Vardiyaları yerel güne göre gruplar. */
export function groupByDay(shifts: Shift[]): [string, Shift[]][] {
  const groups = new Map<string, Shift[]>();
  for (const s of shifts) {
    const k = dayKey(new Date(s.startsAt));
    groups.set(k, [...(groups.get(k) ?? []), s]);
  }
  return [...groups.entries()];
}

export function ShiftsScreen() {
  const params = useMemo(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    return { from: start.toISOString(), to: addDays(start, 14).toISOString() };
  }, []);
  const shifts = useShifts(params);
  const today = dayKey(new Date());
  const groups = groupByDay(shifts.data ?? []);

  return (
    <Screen refreshing={shifts.isRefetching} onRefresh={() => void shifts.refetch()}>
      <Text style={{ color: colors.muted, marginBottom: space(2) }}>Önümüzdeki iki hafta</Text>
      <ErrorBanner error={shifts.error} />
      {shifts.isPending ? (
        <Loading />
      ) : groups.length === 0 ? (
        <Empty title="Planlanmış vardiya yok" text="Yöneticiniz vardiya yazınca burada görünür." />
      ) : (
        groups.map(([day, list]) => (
          <Card key={day} style={{ marginBottom: space(1.5) }} accessibilityLabel={fmtLongDay(list[0].startsAt)}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Text style={{ fontWeight: '700', color: colors.text, marginRight: space(1) }}>{fmtLongDay(list[0].startsAt)}</Text>
              {day === today ? <Chip label="Bugün" color={colors.primary} /> : null}
            </View>
            {list.map((s) => (
              <View key={s.id} style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: space(1) }}>
                <Text style={{ fontSize: 18, fontWeight: '600', color: colors.text }}>
                  {timeOf(s.startsAt)} – {timeOf(s.endsAt)}
                </Text>
                <Text style={{ color: colors.muted, alignSelf: 'center' }}>{s.branchName}</Text>
              </View>
            ))}
            {list.some((s) => s.note) ? (
              <Text style={{ color: colors.muted, marginTop: 4 }}>
                {list
                  .map((s) => s.note)
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            ) : null}
          </Card>
        ))
      )}
    </Screen>
  );
}
