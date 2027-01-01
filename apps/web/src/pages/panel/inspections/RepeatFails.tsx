/**
 * Denetimde düzelmeyen maddeler: aynı şubede üst üste kalan soru, kaç denetimdir
 * kaldığı ve "düzeltildi" denen görevin işe yarayıp yaramadığı
 * (docs/sozlesme/denetimde-duzelmeyen-madde.md). Söylenecek bir şey yoksa ya da sunucu eskiyse görünmez.
 */
import { Box, Button, Card, Link, Stack, Typography } from '@mui/material';
import { useId, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { StatusBadge } from '../../../components/ui';
import { t } from '../../../i18n';
import { fmtDate } from '../../../lib/format';
import { inspectionPath, type RepeatFail, useRepeatFails } from '../../../lib/inspections';

/** İlk bakışta gösterilen satır sayısı. */
const FIRST = 3;

const STATE: Record<RepeatFail['state'], { status: 'critical' | 'behind' | 'info'; label(): string }> = {
  RETURNED: { status: 'critical', label: () => t('Görev bitti, madde yine kaldı') },
  NONE: { status: 'behind', label: () => t('Görevi yok') },
  OPEN: { status: 'info', label: () => t('Görev sürüyor') },
  CHECKING: { status: 'info', label: () => t('Görev bitti, sonraki denetim bekleniyor') },
};

function Row({ i }: { i: RepeatFail }) {
  const s = STATE[i.state];
  return (
    <Box component="li" sx={{ py: 1, borderTop: 1, borderColor: 'divider' }}>
      <Typography variant="body2" fontWeight={600} sx={{ overflowWrap: 'anywhere' }}><bdi>{i.text}</bdi></Typography>
      <Typography variant="body2" color="text.secondary">
        <bdi>{i.branchName}</bdi> · {t('Son {n} denetimin hepsinde uygunsuz, {gun} gününden beri', { n: i.streak, gun: fmtDate(i.since) })}
      </Typography>
      {i.failedFixes > 1 && <Typography variant="body2" color="text.secondary">{t('{n} ayrı görev bitirildi, hiçbiri düzeltmedi.', { n: i.failedFixes })}</Typography>}
      {i.last.note && <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{t('Son not: {not}', { not: i.last.note })}</Typography>}
      <Stack direction="row" alignItems="center" useFlexGap flexWrap="wrap" sx={{ columnGap: 1.5 }}>
        {i.critical && <StatusBadge status="critical" label={t('Kritik madde')} />}
        <StatusBadge status={s.status} label={s.label()} />
        {i.nextDay && <Typography variant="body2" color="text.secondary">{t('Sıradaki denetim {gun}', { gun: fmtDate(i.nextDay) })}</Typography>}
        <Link component={RouterLink} to={inspectionPath(i.last.inspectionId)} variant="body2" aria-label={t('Son denetimi aç: {is}', { is: `${i.text} (${i.branchName})` })} sx={{ display: 'inline-flex', alignItems: 'center', minHeight: 44 }}>
          {t('Son denetimi aç')}
        </Link>
      </Stack>
    </Box>
  );
}

export function RepeatFails({ branchId, formId }: { branchId: string; formId: string }) {
  const id = useId();
  const [all, setAll] = useState(false);
  const items = useRepeatFails({ branchId: branchId || undefined, formId: formId || undefined }).data?.items ?? [];
  if (!items.length) return null;
  return (
    <Card component="section" aria-labelledby={id} sx={{ p: 2, mb: 2 }}>
      <Typography id={id} variant="subtitle1" component="h2">{t('Düzelmeyen {n} madde', { n: items.length })}</Typography>
      <Typography variant="body2" color="text.secondary">{t('Aynı şubede son denetimlerde üst üste uygunsuz çıkanlar; seçilen günlerden bağımsız.')}</Typography>
      <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0, mt: 1 }}>{(all ? items : items.slice(0, FIRST)).map((i) => <Row key={`${i.branchId}-${i.questionId}`} i={i} />)}</Box>
      {items.length > FIRST && <Button onClick={() => setAll(!all)} sx={{ minHeight: 44 }}>{all ? t('Daha az göster') : t('Tümünü göster ({n})', { n: items.length })}</Button>}
    </Card>
  );
}
