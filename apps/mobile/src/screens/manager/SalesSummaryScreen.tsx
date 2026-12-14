import { useState } from 'react';
import { PosShortcuts } from './pos/Shortcuts';
import { Pressable, Text, View } from 'react-native';

import type { DailyOverview, DayFigures } from '../../api/types';
import { changePct, dayKey, fmtChange, fmtDate, fmtMoney, timeOf } from '../../lib/format';
import { useDailyOverview, useMyBranches } from '../../lib/queries';
import { Banner, Card, Empty, ErrorBanner, Loading, SectionTitle } from '../../ui/components';
import { Screen } from '../../ui/Screen';
import { colors, space } from '../../ui/theme';
import { shiftDay } from '../LeaveScreen';
import { ManagerOnly } from './ManagerOnly';
import { branchLabel, ChoiceChips } from './TeamTasksScreen';

const pct = (n: number) => `%${n.toLocaleString('tr-TR')}`;

/** Seçilen günü dünle ve geçen haftayla kıyaslayan satırlar. Bugünse aynı saate kadarki rakamlar kullanılır. */
export function comparisons(o: DailyOverview): { label: string; figures: DayFigures }[] {
  const t = o.sales?.total;
  if (!t) return [];
  if (o.isToday) {
    return [
      { label: 'Dün aynı saate kadar', figures: t.previousDaySameTime ?? t.previousDay },
      { label: 'Geçen hafta aynı saate kadar', figures: t.lastWeekSameTime ?? t.lastWeek },
    ];
  }
  return [
    { label: `Önceki gün (${fmtDate(o.previousDay)})`, figures: t.previousDay },
    { label: `Geçen hafta (${fmtDate(o.lastWeekDay)})`, figures: t.lastWeek },
  ];
}

function Change({ now, before }: { now: number; before: number }) {
  const p = changePct(now, before);
  if (p === null) return <Text style={{ color: colors.muted }}>—</Text>;
  return <Text style={{ color: p >= 0 ? colors.success : colors.danger, fontWeight: '700' }}>{fmtChange(p)}</Text>;
}

function Bar({ value }: { value: number }) {
  const w = Math.max(0, Math.min(100, value));
  return (
    <View style={{ height: 10, borderRadius: 5, backgroundColor: colors.border, overflow: 'hidden', marginTop: 6 }}>
      <View style={{ width: `${w}%`, height: 10, backgroundColor: value >= 100 ? colors.success : colors.primary }} />
    </View>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flex: 1 }}>
      <Text style={{ color: colors.muted, fontSize: 12 }}>{label}</Text>
      <Text style={{ color: colors.text, fontWeight: '700', marginTop: 2 }}>{value}</Text>
    </View>
  );
}

function DayStepper({ day, onChange, label }: { day: string; onChange: (d: string | null) => void; label: string }) {
  const today = dayKey(new Date());
  const canForward = day < today;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: space(1.5) }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Önceki gün" onPress={() => onChange(shiftDay(day, -1))} style={{ padding: 10 }}>
        <Text style={{ fontSize: 20, color: colors.primary }}>‹</Text>
      </Pressable>
      <Text accessibilityRole="header" style={{ flex: 1, textAlign: 'center', fontWeight: '700', color: colors.text }}>
        {label}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Sonraki gün"
        disabled={!canForward}
        onPress={() => {
          const next = shiftDay(day, 1);
          onChange(next >= today ? null : next);
        }}
        style={{ padding: 10, opacity: canForward ? 1 : 0.3 }}
      >
        <Text style={{ fontSize: 20, color: colors.primary }}>›</Text>
      </Pressable>
    </View>
  );
}

function OverviewView({ o }: { o: DailyOverview }) {
  const s = o.sales;
  if (!s) {
    return <Banner tone="info">Rolünüz satış rakamlarını göremiyor; yalnızca personel maliyeti görülebiliyor. Ayrıntısı web panelinde.</Banner>;
  }
  const day = s.total.day;
  const targetOf = new Map((o.target?.branches ?? []).map((t) => [t.branchId, t]));
  const labor = o.labor?.total.day;
  return (
    <>
      <Card>
        <Text style={{ color: colors.muted }}>Net ciro{o.isToday ? ' (şu ana kadar)' : ''}</Text>
        <Text accessibilityLabel={`Net ciro ${fmtMoney(day.net)}`} style={{ fontSize: 30, fontWeight: '800', color: colors.text, marginTop: 2 }}>
          {fmtMoney(day.net)}
        </Text>
        <View style={{ flexDirection: 'row', marginTop: space(1.5) }}>
          <Metric label="Fiş" value={day.receipts.toLocaleString('tr-TR')} />
          <Metric label="Ort. sepet" value={fmtMoney(day.avgBasket)} />
          <Metric label="İade" value={fmtMoney(day.returns)} />
        </View>
        {s.lastSaleAt ? <Text style={{ color: colors.muted, fontSize: 12, marginTop: space(1) }}>Son satış: {timeOf(s.lastSaleAt)}</Text> : null}
      </Card>

      {o.target ? (
        <Card style={{ marginTop: space(1.5) }}>
          <View style={{ flexDirection: 'row' }}>
            <Text style={{ color: colors.text, fontWeight: '700', flex: 1 }}>Günlük hedef</Text>
            <Text style={{ color: o.target.achievement >= 100 ? colors.success : colors.text, fontWeight: '700' }}>{pct(o.target.achievement)}</Text>
          </View>
          <Bar value={o.target.achievement} />
          <Text style={{ color: colors.muted, fontSize: 13, marginTop: 6 }}>
            {fmtMoney(o.target.net)} / {fmtMoney(o.target.target)}
            {o.target.branches.length < s.branches.length ? ' (yalnızca hedefi olan şubeler)' : ''}
          </Text>
        </Card>
      ) : null}

      <SectionTitle>Karşılaştırma</SectionTitle>
      <Card style={{ paddingVertical: 0 }}>
        {comparisons(o).map((c, i) => (
          <View key={c.label} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: space(1.5), borderTopWidth: i ? 1 : 0, borderColor: colors.border }}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.text }}>{c.label}</Text>
              <Text style={{ color: colors.muted, fontSize: 13 }}>{fmtMoney(c.figures.net)}</Text>
            </View>
            <Change now={day.net} before={c.figures.net} />
          </View>
        ))}
      </Card>

      {labor && labor.ratio !== null ? (
        <Text style={{ color: colors.muted, marginTop: space(1.5) }}>
          Personel maliyeti {fmtMoney(labor.cost)} (net cironun {pct(labor.ratio)}).
        </Text>
      ) : null}

      {s.branches.length > 1 ? (
        <>
          <SectionTitle>Şubeler</SectionTitle>
          <Card style={{ paddingVertical: 0 }}>
            {s.branches.map((b, i) => {
              const t = targetOf.get(b.id);
              return (
                <View key={b.id} accessibilityLabel={`${b.name} ${fmtMoney(b.day.net)}`} style={{ paddingVertical: space(1.5), borderTopWidth: i ? 1 : 0, borderColor: colors.border }}>
                  <View style={{ flexDirection: 'row' }}>
                    <Text style={{ color: colors.text, flex: 1 }}>{b.name}</Text>
                    <Text style={{ color: colors.text, fontWeight: '700' }}>{fmtMoney(b.day.net)}</Text>
                  </View>
                  {t ? (
                    <>
                      <Bar value={t.achievement} />
                      <Text style={{ color: colors.muted, fontSize: 12, marginTop: 4 }}>
                        Hedef {fmtMoney(t.target)} · {pct(t.achievement)}
                      </Text>
                    </>
                  ) : null}
                </View>
              );
            })}
          </Card>
        </>
      ) : null}
    </>
  );
}

/** Yönetici: şube bazlı günlük satış ve hedef özeti (web'deki genel bakışın telefon hali). */
export function SalesSummaryBody({ initialBranchId }: { initialBranchId?: string }) {
  const branches = useMyBranches('SALES_VIEW');
  const list = branches.data ?? [];
  const [branchId, setBranchId] = useState(initialBranchId ?? '');
  const [day, setDay] = useState<string | null>(null);
  const validBranch = branchId && (!branches.data || list.some((b) => b.id === branchId)) ? branchId : '';
  const overview = useDailyOverview({ day: day ?? undefined, branchId: validBranch || undefined });
  const shownDay = day ?? overview.data?.day ?? dayKey(new Date());
  const label = day === null ? (overview.data?.asOf ? `Bugün, ${timeOf(overview.data.asOf)} itibarıyla` : 'Bugün') : fmtDate(day);

  return (
    <Screen refreshing={overview.isRefetching} onRefresh={() => void overview.refetch()}>
      {list.length > 1 ? (
        <ChoiceChips
          label="Şube"
          value={validBranch}
          onChange={setBranchId}
          items={[{ key: '', label: 'Bütün şubeler' }, ...list.map((b) => ({ key: b.id, label: branchLabel(b, list) }))]}
        />
      ) : null}
      <DayStepper day={shownDay} onChange={setDay} label={label} />
      <PosShortcuts branchId={validBranch} />
      <ErrorBanner error={overview.error ?? branches.error} />
      {overview.isPending ? (
        <Loading />
      ) : overview.data ? (
        <OverviewView o={overview.data} />
      ) : !overview.error ? (
        <Empty title="Satış verisi yok" />
      ) : null}
    </Screen>
  );
}

export function SalesSummaryScreen({ branchId }: { branchId?: string }) {
  return (
    <ManagerOnly permission="SALES_VIEW">
      <SalesSummaryBody initialBranchId={branchId} />
    </ManagerOnly>
  );
}
