/**
 * Primim (35. aşama): personel kendi hedef ilerlemesini, tahmini primini,
 * puanını ve ödüllerini görür. Başkasının sonucu gösterilmez.
 */
import { Alert, Box, Card, CardContent, Chip, Divider, LinearProgress, Stack, Typography } from '@mui/material';

import type { MyBonusPeriod, MyBonusPlan } from '../../api/types';
import { EmptyState, ErrorAlert, Loading } from '../../components/common';
import { targetText, fmtMetric, fmtNum, fmtTl, tierRange, tierReward } from '../../lib/bonus';
import { historySummary, paceLines } from './myBonusInsights';
import { useLiveBonus } from './MyTargetCard';
import { StaffShell } from './StaffShell';

export function MyBonusPage() {
  // u-personel: ekran açıkken dakikada bir yenilenir (canlı ilerleme).
  const my = useLiveBonus();
  return (
    <StaffShell title="Primim">
      <ErrorAlert error={my.error} />
      {my.isPending ? (
        <Loading />
      ) : !my.data || my.data.plans.length === 0 ? (
        <EmptyState title="Size tanımlı prim planı yok" text="Yöneticiniz bir prim ya da puan planı kurunca ilerlemeniz burada görünür." />
      ) : (
        <Stack spacing={2}>
          {my.data.plans.map((p) => (p.kind === 'TARGET' ? <TargetCard key={p.id} plan={p} /> : <PointsCard key={p.id} plan={p} />))}
        </Stack>
      )}
    </StaffShell>
  );
}

function Header({ plan }: { plan: MyBonusPlan }) {
  return (
    <>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5 }}>
        <Typography variant="h6" sx={{ flex: 1 }}>
          {plan.name}
        </Typography>
        <Chip size="small" variant="outlined" label={plan.periodLabel} />
      </Stack>
      <Typography variant="body2" color="text.secondary">
        {plan.businessName}
        {plan.branchName ? ` · ${plan.branchName}` : ''} · {plan.current.label}
      </Typography>
    </>
  );
}

const SALES_OFF = 'Satış verisi şu an hesaplanmıyor.';

/** Kalan gün, bu hızla dönem sonu ve günlük gereken. */
function Pace({ plan }: { plan: MyBonusPlan }) {
  const lines = paceLines(plan);
  if (!lines) return null;
  return (
    <Box component="section" aria-label={`${plan.name} gidişat`} sx={{ mt: 1.5, p: 1.5, borderRadius: 1, bgcolor: 'action.hover' }}>
      {lines.map((l) => (
        <Typography key={l} variant="body2">
          {l}
        </Typography>
      ))}
    </Box>
  );
}

function TargetCard({ plan }: { plan: MyBonusPlan }) {
  const c = plan.current;
  const metric = plan.metric ?? 'REVENUE';
  const tier = c.tierIndex !== undefined && c.tierIndex >= 0 ? plan.tiers[c.tierIndex] : undefined;
  const from = tier?.min ?? 0;
  const pct = c.next && c.value !== null ? Math.max(0, Math.min(100, ((c.value - from) / Math.max(1e-9, c.next.min - from)) * 100)) : tier ? 100 : 0;
  return (
    <Card>
      <CardContent>
        <Header plan={plan} />
        {c.salesUnavailable ? (
          <Alert severity="info" sx={{ mt: 2 }}>
            {c.salesUnavailable === 'LOYALTY_MODULE_OFF' ? 'Sadakat verisi şu an hesaplanmıyor.' : SALES_OFF}
          </Alert>
        ) : (
          <>
            <Stack direction="row" spacing={3} sx={{ mt: 2 }}>
              <Box>
                <Typography variant="caption" color="text.secondary">
                  {plan.metricLabel}
                  {plan.targetScope && plan.targetScope !== 'ALL' && plan.metric ? ` · ${targetText({ ...plan, metric: plan.metric }).split(' · ').slice(1).join(' · ')}` : ''}
                </Typography>
                <Typography variant="h5" fontWeight={700}>
                  {fmtMetric(metric, c.value)}
                </Typography>
              </Box>
              <Box>
                <Typography variant="caption" color="text.secondary">
                  {c.ended ? 'Hakediş' : 'Şu ana kadar prim'}
                </Typography>
                <Typography variant="h5" fontWeight={700} color="success.main">
                  {fmtTl(c.amount)}
                </Typography>
              </Box>
            </Stack>
            <Typography variant="body2" sx={{ mt: 1.5 }}>
              {tier ? `${(c.tierIndex ?? 0) + 1}. kademedesiniz (${tierReward(metric, tier)}).` : 'Henüz kademeye ulaşmadınız.'}
            </Typography>
            {c.next && (
              <>
                <LinearProgress variant="determinate" value={pct} sx={{ my: 1, height: 8, borderRadius: 4 }} aria-label="Sonraki kademeye ilerleme" />
                <Typography variant="body2" color="text.secondary">
                  {c.next.index + 1}. kademeye {fmtMetric(metric, c.next.remaining)} kaldı.
                </Typography>
              </>
            )}
            <Pace plan={plan} />
          </>
        )}
        <Divider sx={{ my: 2 }} />
        <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
          Kademeler
        </Typography>
        {plan.tiers.map((t, i) => (
          <Typography key={i} variant="body2" color={i === c.tierIndex ? 'text.primary' : 'text.secondary'} fontWeight={i === c.tierIndex ? 600 : 400}>
            {i + 1}. {tierRange(metric, t)} → {tierReward(metric, t)}
          </Typography>
        ))}
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
          {plan.attributionLabel}.
        </Typography>
        <History plan={plan} />
      </CardContent>
    </Card>
  );
}

function PointsCard({ plan }: { plan: MyBonusPlan }) {
  const c = plan.current;
  const next = c.nextReward;
  const pct = next && c.value !== null ? Math.max(0, Math.min(100, (c.value / next.points) * 100)) : 100;
  return (
    <Card>
      <CardContent>
        <Header plan={plan} />
        <Stack direction="row" spacing={3} sx={{ mt: 2 }}>
          <Box>
            <Typography variant="caption" color="text.secondary">
              Puanınız
            </Typography>
            <Typography variant="h5" fontWeight={700}>
              {fmtNum(c.value)}
            </Typography>
          </Box>
          <Box>
            <Typography variant="caption" color="text.secondary">
              Ürün · görev · ek
            </Typography>
            <Typography variant="body1" sx={{ mt: 0.5 }}>
              {c.salesPoints === null ? '–' : fmtNum(c.salesPoints)} · {fmtNum(c.taskPoints)} · {fmtNum(c.manualPoints)}
            </Typography>
          </Box>
        </Stack>
        {c.salesUnavailable && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            {SALES_OFF} Ürün puanı şimdilik sayılmıyor.
          </Typography>
        )}
        {(c.rewardsEarned ?? []).length > 0 && (
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1.5 }}>
            {c.rewardsEarned!.map((r) => (
              <Chip key={r.points} color="success" label={r.given ? `${r.label} (verildi)` : `${r.label} kazandınız`} />
            ))}
          </Stack>
        )}
        {next && (
          <>
            <LinearProgress variant="determinate" value={pct} color="secondary" sx={{ mt: 2, mb: 1, height: 8, borderRadius: 4 }} aria-label="Sonraki ödüle ilerleme" />
            <Typography variant="body2" color="text.secondary">
              {next.label} için {fmtNum(next.remaining)} puan kaldı.
            </Typography>
          </>
        )}
        <Pace plan={plan} />
        <Divider sx={{ my: 2 }} />
        <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
          Nasıl puan kazanılır
        </Typography>
        {plan.pointsPerTask > 0 && (
          <Typography variant="body2" color="text.secondary">
            Tamamladığınız her görev: {plan.pointsPerTask} puan
          </Typography>
        )}
        {plan.productPoints.map((r, i) => (
          <Typography key={i} variant="body2" color="text.secondary">
            {r.match.join(', ')}: her biri {fmtNum(r.points)} puan
          </Typography>
        ))}
        <Typography variant="body2" color="text.secondary">
          Ödüller: {plan.rewards.map((r) => `${r.points} puan → ${r.label}`).join(' · ')}
        </Typography>
        <History plan={plan} />
      </CardContent>
    </Card>
  );
}

function periodText(plan: MyBonusPlan, h: MyBonusPeriod) {
  if (plan.kind === 'TARGET') {
    if (h.salesUnavailable) return '–';
    if (h.status === 'PAID') return `${fmtTl(h.paidAmount)} ödendi`;
    if (h.status === 'UNPAID') return `${fmtTl(h.amount)} ödenecek`;
    return 'Prim yok';
  }
  const earned = h.rewardsEarned ?? [];
  if (earned.length === 0) return `${fmtNum(h.value)} puan`;
  return `${fmtNum(h.value)} puan · ${earned.map((r) => (r.given ? `${r.label} verildi` : `${r.label} bekliyor`)).join(', ')}`;
}

function History({ plan }: { plan: MyBonusPlan }) {
  if (plan.history.length === 0) return null;
  return (
    <>
      <Divider sx={{ my: 2 }} />
      <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
        Önceki dönemler
      </Typography>
      {historySummary(plan) && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>
          {historySummary(plan)}
        </Typography>
      )}
      {plan.history.map((h) => (
        <Stack key={h.periodStart} direction="row" justifyContent="space-between" spacing={2} sx={{ py: 0.5 }}>
          <Typography variant="body2">{h.label}</Typography>
          <Typography variant="body2" color={h.status === 'PAID' ? 'success.main' : 'text.secondary'} textAlign="right">
            {periodText(plan, h)}
          </Typography>
        </Stack>
      ))}
    </>
  );
}
