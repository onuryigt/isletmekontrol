/** Yakında alt kademeye düşecek ve bir alışverişte üst kademeye geçecek üyeler. */
import { Box, Button, Link, Stack, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ErrorAlert, Loading } from '../../../components/common';
import { t } from '../../../i18n';
import { fmtDate, fmtMoney, fmtNumber } from '../../../lib/format';
import { LOYALTY_PATHS } from '../../../lib/loyalty';
import { useLoyaltyCurrency } from '../../../lib/loyaltyCurrency';
import { type TierMove, useTierMoves } from '../../../lib/loyaltyPrograms';
import { ReachMembers } from './ReachMembers';

const FIRST = 5;

function MoveList({ businessId, kind, title, note, items, total }: { businessId: string; kind: 'falling' | 'near'; title: string; note: string; items: TierMove[]; total: number }) {
  const currency = useLoyaltyCurrency();
  const [all, setAll] = useState(false);
  if (!items.length) return null;
  const amount = (m: TierMove) => fmtMoney(m.amount, currency);
  return (
    <Stack spacing={1} component="section" aria-label={title}>
      <Typography component="h4" variant="subtitle1" fontWeight={700}>{title} ({fmtNumber(total)})</Typography>
      <Typography variant="body2" color="text.secondary">{note}</Typography>
      <Stack component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
        {(all ? items : items.slice(0, FIRST)).map((m) => (
          <Box component="li" key={m.id} sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 2, alignItems: 'center', justifyContent: 'space-between', py: 0.5, borderTop: 1, borderColor: 'divider' }}>
            <Link component={RouterLink} to={`${LOYALTY_PATHS.members}?uye=${m.id}`} sx={{ display: 'inline-flex', alignItems: 'center', minHeight: 44, overflowWrap: 'anywhere' }}>{m.name}</Link>
            <Typography variant="body2">
              {m.on
                ? t('{tarih}: {kademe} → {yeni}. Kalması için {tutar} harcamalı.', { tarih: fmtDate(m.on), kademe: m.tier, yeni: m.to, tutar: amount(m) })
                : t('{kademe} → {yeni}: {tutar} kaldı.', { kademe: m.tier, yeni: m.to, tutar: amount(m) })}
            </Typography>
          </Box>
        ))}
      </Stack>
      {items.length > FIRST && <Button sx={{ alignSelf: 'flex-start', minHeight: 44 }} onClick={() => setAll(!all)}>{all ? t('Daha az göster') : t('Hepsini göster')}</Button>}
      {total > items.length && <Typography variant="body2" color="text.secondary">{t('Liste, indirim ve bildirim ilk {n} üyeyi alır.', { n: fmtNumber(items.length) })}</Typography>}
      <ReachMembers businessId={businessId} reason={kind} total={items.length} load={(max) => Promise.resolve(items.slice(0, max))} />
    </Stack>
  );
}

export function TierMoves({ businessId, branchId }: { businessId: string; branchId?: string }) {
  const q = useTierMoves(businessId, branchId);
  if (q.isPending) return <Loading rows={2} />;
  if (q.isError) return <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />;
  const d = q.data;
  return (
    <Stack spacing={3} sx={{ borderTop: 1, borderColor: 'divider', pt: 2, mt: 3 }}>
      {!d.falling.length && !d.near.length && <Typography variant="body2" color="text.secondary">{t('Önümüzdeki {n} günde kademesi düşecek ya da bir alışverişte yükselecek üye yok.', { n: d.days })}</Typography>}
      <MoveList businessId={businessId} kind="falling" title={t('Kademesi düşecek üyeler')} total={d.fallingTotal} items={d.falling}
        note={t('Yeni alışveriş yapmazlarsa {n} gün içinde alt kademeye düşerler.', { n: d.days })} />
      <MoveList businessId={businessId} kind="near" title={t('Yükselmesine az kalan üyeler')} total={d.nearTotal} items={d.near}
        note={t('Her zamanki bir alışverişleri üst kademeye yetiyor.')} />
    </Stack>
  );
}
