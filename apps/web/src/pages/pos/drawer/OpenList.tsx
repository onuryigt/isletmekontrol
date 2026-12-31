/** Açık adisyon listesi. Kasanın dil sözlüğüne bağlı değildir: ana sayfa da kullanır. */
import { Alert, Stack, Typography } from '@mui/material';

import { fmtMoney } from '../../../lib/format';
import type { Translate } from './ReportLists.types';
import type { OpenTicket } from './types';

export const wrap = { display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' } as const;

export function OpenList({ rows, currency, t = tr => tr }: { rows: OpenTicket[]; currency?: string | null; t?: Translate }) {
  return <Stack spacing={1}>
    {!rows.length && <Typography>{t('Açık adisyon yok.', 'No open checks.')}</Typography>}
    {rows.map(r => <Alert key={r.id} severity={r.stale ? 'warning' : 'info'}>
      {r.name} · {r.hidden ? t('Tutar gizli', 'Amount hidden') : <>{fmtMoney(r.total, currency)} · {t('Kalan', 'Balance due')} {fmtMoney(r.unpaid, currency)}</>} {r.stale && '· ' + t('Uzun süredir açık', 'Open for a long time')}
    </Alert>)}
  </Stack>;
}
