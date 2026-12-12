import type { ReactNode } from 'react';
import { Text, View } from 'react-native';

import type { MyBonusPeriod, MyBonusPlan } from '../api/types';
import { fmtMetric, fmtNum, fmtTl, progress, tierRange, tierReward } from '../lib/bonus';
import { fmtDate } from '../lib/format';
import { useMyBonus } from '../lib/queries';
import { Banner, Card, Chip, Empty, ErrorBanner, Loading, SectionTitle } from '../ui/components';
import { Screen } from '../ui/Screen';
import { colors, space } from '../ui/theme';

function Bar({ value, label }: { value: number; label: string }) {
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(value * 100) }}
      style={{ height: 8, borderRadius: 4, backgroundColor: colors.border, overflow: 'hidden', marginVertical: space(1) }}
    >
      <View style={{ width: `${Math.round(value * 100)}%`, height: 8, backgroundColor: colors.warning }} />
    </View>
  );
}

function Muted({ children }: { children: ReactNode }) {
  return <Text style={{ color: colors.muted, fontSize: 13 }}>{children}</Text>;
}

function where(p: MyBonusPlan) {
  return [p.businessName, p.branchName ?? 'Tüm şubeler'].join(' · ');
}

function TargetCard({ plan }: { plan: MyBonusPlan }) {
  const c = plan.current;
  const metric = plan.metric ?? 'REVENUE';
  const next = c.next ?? null;
  const reached = (c.tierIndex ?? -1) >= 0;
  return (
    <Card accessibilityLabel={plan.name}>
      <Text style={{ fontWeight: '700', fontSize: 16, color: colors.text }}>{plan.name}</Text>
      <Muted>
        {plan.periodLabel} · {plan.metricLabel} · {where(plan)}
      </Muted>
      <Muted>{plan.attributionLabel}</Muted>
      <Text style={{ marginTop: space(1.5), color: colors.text, fontWeight: '700' }}>
        {`${c.label}: ${c.salesUnavailable ? 'satış verisi yok' : fmtMetric(metric, c.value)}`}
      </Text>
      {next ? <Bar value={progress(c.value, next.min)} label="Sonraki kademeye ilerleme" /> : null}
      <Text style={{ color: colors.text }}>
        {reached ? `Şu anki priminiz: ${fmtTl(c.amount)}` : 'Henüz bir kademeye ulaşmadınız.'}
      </Text>
      {next ? <Muted>Sonraki kademe için {fmtMetric(metric, next.remaining)} kaldı.</Muted> : null}
      {c.salesUnavailable ? <Banner tone="info">Bu işyerinde satış verisi kapalı, hedef hesaplanamıyor.</Banner> : null}
      <View style={{ marginTop: space(1.5) }}>
        <Muted>Kademeler</Muted>
        {plan.tiers.map((t, i) => (
          <Text key={i} style={{ color: i === c.tierIndex ? colors.warning : colors.text, fontWeight: i === c.tierIndex ? '700' : '400' }}>
            {tierRange(metric, t)}: {tierReward(metric, t)}
          </Text>
        ))}
      </View>
    </Card>
  );
}

function PointsCard({ plan }: { plan: MyBonusPlan }) {
  const c = plan.current;
  const total = (c.salesPoints ?? 0) + (c.taskPoints ?? 0) + (c.manualPoints ?? 0);
  const nr = c.nextReward ?? null;
  return (
    <Card accessibilityLabel={plan.name}>
      <Text style={{ fontWeight: '700', fontSize: 16, color: colors.text }}>{plan.name}</Text>
      <Muted>
        {plan.periodLabel} · {where(plan)}
      </Muted>
      <Text style={{ marginTop: space(1.5), color: colors.text, fontWeight: '700' }}>{`${c.label}: ${fmtNum(total)} puan`}</Text>
      <Muted>
        Satış {c.salesPoints === null || c.salesPoints === undefined ? '–' : fmtNum(c.salesPoints)} · Görev {fmtNum(c.taskPoints ?? 0)} · Ek {fmtNum(c.manualPoints ?? 0)}
      </Muted>
      {nr ? (
        <>
          <Bar value={progress(total, nr.points)} label="Sonraki ödüle ilerleme" />
          <Muted>
            "{nr.label}" için {fmtNum(nr.remaining)} puan kaldı.
          </Muted>
        </>
      ) : null}
      {(c.rewardsEarned ?? []).length > 0 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: space(1) }}>
          {(c.rewardsEarned ?? []).map((r) => (
            <View key={r.points} style={{ marginRight: 6, marginBottom: 6 }}>
              <Chip label={`${r.label}${r.given ? ' · verildi' : ' · kazanıldı'}`} color={r.given ? colors.success : colors.warning} />
            </View>
          ))}
        </View>
      ) : null}
      {c.salesUnavailable ? <Banner tone="info">Satış verisi kapalı, yalnızca görev ve ek puanlar sayılıyor.</Banner> : null}
      <View style={{ marginTop: space(1.5) }}>
        <Muted>Nasıl puan kazanılır</Muted>
        {plan.pointsPerTask > 0 ? <Text style={{ color: colors.text }}>Tamamlanan her görev: {fmtNum(plan.pointsPerTask)} puan</Text> : null}
        {plan.productPoints.map((r, i) => (
          <Text key={i} style={{ color: colors.text }}>
            {r.match.join(', ')}: satış başına {fmtNum(r.points)} puan
          </Text>
        ))}
        <Muted>Ödüller</Muted>
        {plan.rewards.map((r) => (
          <Text key={r.points} style={{ color: colors.text }}>
            {fmtNum(r.points)} puan: {r.label}
          </Text>
        ))}
      </View>
    </Card>
  );
}

function historyText(plan: MyBonusPlan, h: MyBonusPeriod): string {
  if (plan.kind === 'POINTS') {
    const total = (h.salesPoints ?? 0) + (h.taskPoints ?? 0) + (h.manualPoints ?? 0);
    const given = (h.rewardsEarned ?? []).filter((r) => r.given).map((r) => r.label);
    return `${fmtNum(total)} puan${given.length ? ` · verilen: ${given.join(', ')}` : ''}`;
  }
  if (h.status === 'PAID') return `${fmtTl(h.paidAmount)} ödendi${h.paidAt ? ` (${fmtDate(h.paidAt.slice(0, 10))})` : ''}`;
  if (h.status === 'UNPAID') return `${fmtTl(h.amount)} ödenecek`;
  return 'Prim yok';
}

export function BonusScreen() {
  const q = useMyBonus();
  const plans = q.data?.plans ?? [];
  return (
    <Screen refreshing={q.isRefetching} onRefresh={() => q.refetch()}>
      {q.isLoading ? <Loading /> : null}
      {q.error ? <ErrorBanner error={q.error} /> : null}
      {q.data && plans.length === 0 ? <Empty title="Size tanımlı prim planı yok" text="Yöneticiniz bir hedef ya da puan planı açtığında burada görünür." /> : null}
      {plans.map((p) => (p.kind === 'TARGET' ? <TargetCard key={p.id} plan={p} /> : <PointsCard key={p.id} plan={p} />))}
      {plans.some((p) => p.history.length > 0) ? <SectionTitle>Geçmiş dönemler</SectionTitle> : null}
      {plans.map((p) =>
        p.history.map((h) => (
          <Card key={`${p.id}-${h.periodStart}`}>
            <Text style={{ fontWeight: '600', color: colors.text }}>
              {p.name} · {h.label}
            </Text>
            <Muted>{historyText(p, h)}</Muted>
          </Card>
        )),
      )}
    </Screen>
  );
}
