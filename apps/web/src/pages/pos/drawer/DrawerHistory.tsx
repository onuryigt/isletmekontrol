import { Alert, Button, Stack } from '@mui/material';
import { useState } from 'react';
import { Timeline } from './Report';
import { tx } from '../../../i18n';
import { useSharedText } from '../terminalLanguage';
import type { Entry } from './types';

const outcomes: Record<string, string> = {
  OK: tx('Açıldı'), PENDING: tx('Bekliyor'), SENT: tx('Gönderildi'), TIMEOUT: tx('Yanıt alınamadı'),
  NO_BRIDGE: tx('Köprü yok'), FAILED: tx('Açılamadı'), UNSUPPORTED: tx('Desteklenmiyor'),
};

export function DrawerHistory({ rows, tz, currency }: { currency?: string | null; rows: Entry[]; tz: string }) {
  const t = useSharedText();
  const [only, setOnly] = useState(false);
  const openings = rows.filter(r => r.kind === 'NO_SALE');
  const details = (only ? openings : rows).map(r => r.kind !== 'NO_SALE' || !r.status ? r : {
    ...r, reason: [r.terminal, r.note, t(outcomes[r.status] ?? r.status), r.errorCode].filter(Boolean).join(' · '),
  });
  return <Stack spacing={1}>
    <Button aria-pressed={only} variant={only ? 'contained' : 'outlined'} onClick={() => setOnly(!only)}>
      {t('Satışsız çekmece · {n} açılış / {toplam} istek', { n: openings.filter(r => r.status === 'OK').length, toplam: openings.length })}
    </Button>
    {only && !openings.length ? <Alert severity="info">{t('Satışsız açılış isteği yok.')}</Alert> :
      <Timeline key={String(only)} rows={details} tz={tz} currency={currency} />}
  </Stack>;
}
