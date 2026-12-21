/**
 * Hedefim (üstünlük turu, u-personel): personelin ana ekranında süren hedef
 * planlarının canlı ilerlemesi. Veri dakikada bir (ekran açıkken) yenilenir;
 * kart Primim ekranına götürür. Plan yoksa kart görünmez.
 */
import EmojiEventsIcon from '@mui/icons-material/EmojiEventsOutlined';
import { Box, Card, CardActionArea, LinearProgress, Stack, Typography } from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import type { MyBonusPlan } from '../../api/types';
import { fmtMetric, fmtTl } from '../../lib/bonus';
import { useMyBonus } from '../../lib/queries';
import { currentLocale, t as translate } from '../../i18n';

/** Yenileme aralığı (ms). */
export const LIVE_BONUS_MS = 60_000;

/**
 * Prim verisini ekran açıkken düzenli yeniler; sekme arka plandaysa beklemez,
 * öne gelince hemen yeniler. Son yenileme anını döner.
 */
export function useLiveBonus(enabled = true) {
  const my = useMyBonus(enabled);
  const qc = useQueryClient();
  const [at, setAt] = useState<Date | null>(null);
  useEffect(() => {
    if (my.dataUpdatedAt) setAt(new Date(my.dataUpdatedAt));
  }, [my.dataUpdatedAt]);
  useEffect(() => {
    if (!enabled) return;
    const refresh = () => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') void qc.invalidateQueries({ queryKey: ['bonus-mine'] });
    };
    const t = setInterval(refresh, LIVE_BONUS_MS);
    const onVis = () => document.visibilityState === 'visible' && refresh();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [enabled, qc]);
  return { ...my, refreshedAt: at };
}

/** Hedef kartının özeti: ilerleme yüzdesi ve tek satırlık durum metni. */
export function targetProgress(plan: MyBonusPlan): { pct: number; text: string } | null {
  const c = plan.current;
  if (plan.kind !== 'TARGET' || c.salesUnavailable || c.ended) return null;
  const metric = plan.metric ?? 'REVENUE';
  const tier = c.tierIndex !== undefined && c.tierIndex >= 0 ? plan.tiers[c.tierIndex] : undefined;
  const from = tier?.min ?? 0;
  const pct = c.next && c.value !== null ? Math.max(0, Math.min(100, ((c.value - from) / Math.max(1e-9, c.next.min - from)) * 100)) : tier ? 100 : 0;
  const now = translate('{deger} · prim {tutar}', { deger: fmtMetric(metric, c.value), tutar: fmtTl(c.amount) });
  const text = c.next ? translate('{now} · {kademe}. kademeye {kalan} kaldı', { now, kademe: c.next.index + 1, kalan: fmtMetric(metric, c.next.remaining) }) : tier ? translate('{now} · en üst kademedesiniz', { now }) : now;
  return { pct: Math.round(pct), text };
}

const clock = (d: Date) => d.toLocaleTimeString(currentLocale(), { hour: '2-digit', minute: '2-digit' });

export function MyTargetCard() {
  const navigate = useNavigate();
  const my = useLiveBonus();
  const plans = (my.data?.plans ?? []).map((p) => ({ plan: p, progress: targetProgress(p) })).filter((x) => x.progress).slice(0, 3);
  if (!plans.length) return null;
  return (
    <Card component="section" aria-label={translate('Hedefim')}>
      <CardActionArea onClick={() => navigate('/m/prim')} sx={{ p: 2 }}>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
          <EmojiEventsIcon color="primary" />
          <Typography variant="subtitle1" fontWeight={700} sx={{ flex: 1 }}>
            {translate('Hedefim')}
          </Typography>
          {my.refreshedAt && (
            <Typography variant="caption" color="text.secondary">
              {translate('{saat} itibarıyla', { saat: clock(my.refreshedAt) })}
            </Typography>
          )}
        </Stack>
        <Stack spacing={1.5}>
          {plans.map(({ plan, progress }) => (
            <Box key={plan.id}>
              <Stack direction="row" justifyContent="space-between" spacing={1}>
                <Typography variant="body2" fontWeight={600} noWrap>
                  {plan.name}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  %{progress!.pct}
                </Typography>
              </Stack>
              <LinearProgress variant="determinate" value={progress!.pct} sx={{ my: 0.5, height: 8, borderRadius: 4 }} aria-label={translate('{name} ilerleme', { name: plan.name })} />
              <Typography variant="caption" color="text.secondary">
                {progress!.text}
              </Typography>
            </Box>
          ))}
        </Stack>
      </CardActionArea>
    </Card>
  );
}
