/** Yemeği azalan anlaşmalı şirketler ve düzenli gelirken gelmeyi bırakan çalışanlar; söylenecek bir şey yoksa görünmez. */
import { Box, Button, Divider, Link, Stack, Typography } from '@mui/material';
import { useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { SectionCard } from '../../../components/ui';
import { t as translate } from '../../../i18n';
import { type CorporateTrendRow, useCorporateTrend } from '../../../lib/corporate';
import { fmtDate, fmtMoney, fmtNumber } from '../../../lib/format';

const FIRST = 3;

function Row({ r, onOpen }: { r: CorporateTrendRow; onOpen(id: string): void }) {
  const more = r.stoppedCount - r.stopped.length;
  return (
    <Box>
      <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
        <Typography fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>{r.title}</Typography>
        <Button size="small" onClick={() => onOpen(r.companyId)} aria-label={translate('{title} ayrıntısı ve çalışanları', { title: r.title })}>{translate('Ayrıntı')}</Button>
      </Stack>
      <Typography variant="body2" color={r.falling ? 'error.main' : 'text.secondary'} sx={{ fontVariantNumeric: 'tabular-nums' }}>
        {translate('{a} öğün (önce {b})', { a: fmtNumber(r.last.meals), b: fmtNumber(r.before.meals) })} · {translate('{a} (önce {b})', { a: fmtMoney(r.last.amount), b: fmtMoney(r.before.amount) })}
      </Typography>
      {r.stoppedCount > 0 && (
        <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
          {translate('Gelmeyi bırakan {n} çalışan:', { n: fmtNumber(r.stoppedCount) })}{' '}
          {r.stopped.map((s) => translate('{ad} (son {gun})', { ad: s.name, gun: fmtDate(s.lastDay) })).join(', ')}
          {more > 0 && ` ${translate('ve {n} kişi daha', { n: fmtNumber(more) })}`}
        </Typography>
      )}
      {r.unused > 0 && <Typography variant="body2" color="text.secondary">{translate('{n} çalışan kartı hiç kullanılmadı.', { n: fmtNumber(r.unused) })}</Typography>}
      {(r.contactName || r.contactPhone) && (
        <Typography variant="body2" color="text.secondary">
          {r.contactName}{r.contactName && r.contactPhone && ' · '}
          {r.contactPhone && <Link href={`tel:${r.contactPhone.replace(/[^\d+]/g, '')}`} sx={{ display: 'inline-flex', alignItems: 'center', minHeight: { xs: 44, md: 'auto' } }}>{r.contactPhone}</Link>}
        </Typography>
      )}
    </Box>
  );
}

export function CorporateTrend({ businessId, onOpen }: { businessId: string; onOpen(id: string): void }) {
  const q = useCorporateTrend(businessId, true);
  const [all, setAll] = useState(false);
  if (q.error) return <Box sx={{ mb: 2 }}><ErrorAlert error={q.error} onRetry={() => q.refetch()} /></Box>;
  const d = q.data;
  if (!d?.items.length) return null;
  const rows = all ? d.items : d.items.slice(0, FIRST);
  return (
    <Box sx={{ mb: 2 }}>
      <SectionCard title={translate('Aranacak şirketler')}
        subtitle={[translate('{a} ile {b} arası, önceki dört haftayla yan yana. Öğün, çalışan başına sayılır.', { a: fmtDate(d.from), b: fmtDate(d.to) }),
          d.days.last !== d.days.before && translate('Tatil düşülünce bu dönemde {a}, öncekinde {b} iş günü var.', { a: d.days.last, b: d.days.before })].filter(Boolean).join(' ')}>
        <Stack spacing={1.5} divider={<Divider flexItem />}>{rows.map((r) => <Row key={r.companyId} r={r} onOpen={onOpen} />)}</Stack>
        {d.items.length > FIRST && <Button sx={{ mt: 1, minHeight: 44 }} onClick={() => setAll(!all)}>{all ? translate('Daha az göster') : translate('Hepsini göster ({n})', { n: d.items.length })}</Button>}
      </SectionCard>
    </Box>
  );
}
