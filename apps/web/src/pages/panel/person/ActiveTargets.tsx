/**
 * Personel kartı: "Etkin hedefler" (prim ve hedef).
 *
 * Kişinin o an etkin planlarını ve içinde bulunulan dönemdeki ilerlemesini
 * tek istekle (`GET /bonus/people/:id`) gösterir. Sunucu yalnız yöneticinin
 * kapsamındaki (işletme/şube) planları döndürür; tarihi geçmiş aralıklı
 * hedef "etkin" sayılmaz. Genel görünümde kısa hâli, "Prim ve hedef"
 * sekmesinde önceki dönemlerin hakediş durumuyla ayrıntılı hâli çıkar.
 */
import { Box, Button, Chip, Stack, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';

import type { MyBonusPeriod, MyBonusPlan, PersonBonus } from '../../../api/types';
import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { Meter, SectionCard } from '../../../components/ui';
import { fmtMetric, fmtNum, fmtTl, targetText } from '../../../lib/bonus';
import { can } from '../../../lib/permissions';
import { useAccountQuery } from '../../../lib/queries';
import { useAccess } from '../../../lib/session';
import type { PersonTabProps } from './parts';
import { t, tx } from '../../../i18n';

export const usePersonBonus = (id: string) => useAccountQuery<PersonBonus>('bonus-results', `/bonus/people/${id}`, !!id, ['person', id]);

/** Hedefte bir sonraki kademeye ya da puanda bir sonraki ödüle ilerleme (0–1). Hesaplanamıyorsa null. */
export function progressOf(plan: Pick<MyBonusPlan, 'kind' | 'tiers'>, c: MyBonusPeriod): { ratio: number; text: string } | null {
  if (c.value === null) return null;
  if (plan.kind === 'TARGET') {
    const idx = c.tierIndex ?? -1;
    const from = idx >= 0 ? plan.tiers[idx]?.min ?? 0 : 0;
    if (!c.next) return idx >= 0 ? { ratio: 1, text: t('En üst kademede') } : null;
    const span = c.next.min - from;
    return { ratio: span > 0 ? Math.max(0, Math.min(1, (c.value - from) / span)) : 1, text: t('{n}. kademeye', { n: c.next.index + 1 }) };
  }
  if (!c.nextReward) return (c.rewardsEarned ?? []).length ? { ratio: 1, text: t('Bütün ödüller kazanıldı') } : null;
  const span = c.nextReward.points;
  return { ratio: span > 0 ? Math.max(0, Math.min(1, c.value / span)) : 1, text: t('{odul} ödülüne', { odul: c.nextReward.label }) };
}

function currentLine(plan: MyBonusPlan, c: MyBonusPeriod): string {
  if (plan.kind === 'TARGET') {
    const parts = [t('Gerçekleşen {deger}', { deger: fmtMetric(plan.metric, c.value) }), t('tahmini prim {tutar}', { tutar: fmtTl(c.amount ?? 0) })];
    if (c.next) parts.push(t('{n}. kademeye {deger} kaldı', { n: c.next.index + 1, deger: fmtMetric(plan.metric, c.next.remaining) }));
    return parts.join(' · ');
  }
  const parts = [t('{n} puan', { n: fmtNum(c.value) })];
  if (c.rewardsEarned?.length) parts.push(t('kazanılan: {oduller}', { oduller: c.rewardsEarned.map((r) => r.label).join(', ') }));
  if (c.nextReward) parts.push(t('{odul} için {n} puan kaldı', { odul: c.nextReward.label, n: fmtNum(c.nextReward.remaining) }));
  return parts.join(' · ');
}

const STATUS_TEXT: Record<NonNullable<MyBonusPeriod['status']>, string> = { PAID: tx('ödendi'), UNPAID: tx('ödenmedi'), NONE: tx('hak edilmedi') };

function historyLine(plan: MyBonusPlan, h: MyBonusPeriod): string {
  if (h.salesUnavailable) return t('{donem}: hesaplanamadı', { donem: h.label });
  if (plan.kind === 'TARGET') return `${h.label}: ${fmtMetric(plan.metric, h.value)} · ${fmtTl(h.amount ?? 0)}${h.status ? ` (${t(STATUS_TEXT[h.status])})` : ''}`;
  return `${h.label}: ${t('{n} puan', { n: fmtNum(h.value) })}`;
}

function PlanRow({ plan, compact }: { plan: MyBonusPlan; compact?: boolean }) {
  const c = plan.current;
  const progress = c.salesUnavailable ? null : progressOf(plan, c);
  return (
    <Box component="article" aria-label={plan.name}>
      <Stack direction="row" spacing={1} alignItems="center" useFlexGap sx={{ flexWrap: 'wrap', mb: 0.5 }}>
        <Typography variant="body2" sx={{ fontWeight: 600 }}>
          {plan.name}
        </Typography>
        <Chip size="small" variant="outlined" label={`${plan.periodLabel} · ${c.label}`} />
        {!compact && <Chip size="small" variant="outlined" label={plan.branchName ?? t('{isletme} · bütün şubeler', { isletme: plan.businessName })} />}
      </Stack>
      {plan.kind === 'TARGET' && plan.metric && (
        <Typography variant="body2" color="text.secondary">
          {targetText({ metric: plan.metric, productMatch: plan.productMatch, categoryMatch: plan.categoryMatch ?? [], paymentMethods: plan.paymentMethods ?? [], targetScope: plan.targetScope ?? null, attribution: plan.attribution })}
        </Typography>
      )}
      {c.salesUnavailable ? (
        <Typography variant="body2" color="warning.main">
          {c.salesUnavailableText ?? t('Bu dönemin değeri şu an hesaplanamıyor.')}
        </Typography>
      ) : (
        <Typography variant="body2">{currentLine(plan, c)}</Typography>
      )}
      {progress && (
        <Box sx={{ mt: 0.75, maxWidth: 420 }}>
          <Meter value={Math.round(progress.ratio * 100)} max={100} label={t('{plan}: {durum} ilerleme %{n}', { plan: plan.name, durum: progress.text, n: Math.round(progress.ratio * 100) })} />
          <Typography variant="caption" color="text.secondary">
            {progress.text} %{Math.round(progress.ratio * 100)}
          </Typography>
        </Box>
      )}
      {!compact && plan.kind === 'POINTS' && !c.salesUnavailable && (
        <Typography variant="body2" color="text.secondary">
          {t('Satış {satis} · görev {gorev} · elle {elle} puan', { satis: fmtNum(c.salesPoints), gorev: fmtNum(c.taskPoints ?? 0), elle: fmtNum(c.manualPoints ?? 0) })}
        </Typography>
      )}
      {!compact && plan.history.length > 0 && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
          {t('Önceki dönemler:')} {plan.history.map((h) => historyLine(plan, h)).join(' · ')}
        </Typography>
      )}
    </Box>
  );
}

export function BonusSummary({ id, compact, onMore }: { id: string; compact?: boolean; onMore?: () => void }) {
  const q = usePersonBonus(id);
  const { data: access } = useAccess();
  const plans = q.data?.plans ?? [];
  if (compact && (q.isPending || (!q.error && plans.length === 0))) return null;
  return (
    <SectionCard
      title={t('Etkin hedefler')}
      subtitle={compact ? t('İçinde bulunulan dönem') : t('Kişinin içinde olduğu etkin prim ve hedef planları, ilerlemesi ve önceki dönemlerin hakedişi.')}
      action={
        compact ? (
          onMore && (
            <Button size="small" onClick={onMore}>
              {t('Ayrıntı')}
            </Button>
          )
        ) : (
          can(access, 'BONUS_MANAGE') && (
            <Button size="small" component={RouterLink} to="/panel/prim">
              {t('Prim ve hedef sayfası')}
            </Button>
          )
        )
      }
    >
      <ErrorAlert error={q.error} />
      {q.isPending ? (
        <Loading rows={2} />
      ) : q.error ? null : plans.length === 0 ? (
        <EmptyState title={t('Etkin hedef yok')} text={t('Bu kişi şu an yürüyen bir prim ya da hedef planında değil. Planlar Prim ve hedef sayfasından rol ya da kişi seçilerek atanır.')} />
      ) : (
        <Stack spacing={compact ? 1.25 : 2} divider={compact ? undefined : <Box sx={{ borderTop: '1px solid', borderColor: 'divider' }} />}>
          {plans.map((p) => (
            <PlanRow key={p.id} plan={p} compact={compact} />
          ))}
        </Stack>
      )}
    </SectionCard>
  );
}

export function BonusTab({ id }: PersonTabProps) {
  return <BonusSummary id={id} />;
}
