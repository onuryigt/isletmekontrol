import { Alert, Button, Stack } from '@mui/material';
import { useState } from 'react';
import { Timeline } from './Report';
import type { Entry } from './types';

const outcomes: Record<string, string> = {
  OK: 'Açıldı', PENDING: 'Bekliyor', SENT: 'Gönderildi', TIMEOUT: 'Yanıt alınamadı',
  NO_BRIDGE: 'Köprü yok', FAILED: 'Açılamadı', UNSUPPORTED: 'Desteklenmiyor',
};

export function DrawerHistory({ rows, tz, currency, terminal }: { rows: Entry[]; tz: string; currency?: string | null; terminal?: boolean }) {
  const [only, setOnly] = useState(false);
  const openings = rows.filter(r => r.kind === 'NO_SALE');
  const details = (only ? openings : rows).map(r => r.kind !== 'NO_SALE' || !r.status ? r : {
    ...r, reason: [r.terminal, r.note, outcomes[r.status] ?? r.status, r.errorCode].filter(Boolean).join(' · '),
  });
  return <Stack spacing={1}>
    <Button aria-pressed={only} variant={only ? 'contained' : 'outlined'} onClick={() => setOnly(!only)}>
      Satışsız çekmece · {openings.filter(r => r.status === 'OK').length} açılış / {openings.length} istek
    </Button>
    {only && !openings.length ? <Alert severity="info">Satışsız açılış isteği yok.</Alert> :
      <Timeline currency={currency} terminal={terminal} key={String(only)} rows={details} tz={tz} />}
  </Stack>;
}
