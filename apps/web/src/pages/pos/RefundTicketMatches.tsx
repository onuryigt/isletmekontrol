import { Box, Button, Stack, Typography } from '@mui/material';
import { useEffect, useState } from 'react';

import { fmtRecordedMoney } from '../../lib/format';
import { branchTime } from '../../lib/posD1a';
import type { PosApi, ReceiptMatches } from './posApi';
import { useLanguage, useSharedLocale } from './terminalLanguage';

/** Fişsiz iadede seçilen ürünlerin satıldığı adisyonlar. Arama başarısız olursa iade akışını durdurmaz. */
export function RefundTicketMatches({ api, items, timeZone, disabled, onTicket }: {
  api: PosApi; items: { menuItemId: string; quantity: number }[]; timeZone?: string; disabled: boolean; onTicket(id: string): void;
}) {
  const { t } = useLanguage();
  const locale = useSharedLocale();
  const key = JSON.stringify(items.map(i => ({ menuItemId: i.menuItemId, quantity: i.quantity })));
  const [found, setFound] = useState<{ key: string; result: ReceiptMatches }>();
  useEffect(() => {
    const wanted = JSON.parse(key) as typeof items;
    if (!wanted.length) return;
    let active = true;
    api.receiptMatch(wanted).then(result => { if (active) setFound({ key, result }); }, () => undefined);
    return () => { active = false; };
  }, [api, key]);
  if (found?.key !== key || !items.length) return null;
  const { rows, days } = found.result;
  if (!rows.length) return <Typography variant="body2" color="text.secondary">
    {t('Görebildiğiniz adisyonlarda son {days} günde bu ürünlerin satışı bulunamadı.', 'No sale of these products in the last {days} days among the tickets you can see.', { days })}
  </Typography>;
  return <Stack spacing={1} role="group" aria-label={t('Bu ürünlerin satıldığı adisyonlar', 'Tickets with these products')}>
    <Typography fontWeight={600}>{t('Bu ürünlerin satıldığı adisyonlar', 'Tickets with these products')}</Typography>
    {rows.map(r => <Button key={r.id} variant="outlined" disabled={disabled} onClick={() => onTicket(r.id)} sx={{ justifyContent: 'space-between', textAlign: 'start', gap: 1 }}>
      <Box component="span" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
        #{r.number} · {r.tableName ?? r.customerLabel ?? t('Hızlı satış', 'Quick sale')}
        <Box component="span" sx={{ display: 'block', typography: 'body2' }}>
          {new Date(r.closedAt).toLocaleDateString(locale, { timeZone, day: '2-digit', month: '2-digit' })} {branchTime(r.closedAt, timeZone)}
          {r.paymentNames.length > 0 && ' · ' + r.paymentNames.join(', ')}
        </Box>
      </Box>
      <Box component="span" sx={{ flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>{fmtRecordedMoney(r.amount, r.currency)}</Box>
    </Button>)}
  </Stack>;
}
