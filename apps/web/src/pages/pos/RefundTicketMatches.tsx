import { Alert, Box, Button, Stack, Typography } from '@mui/material';
import { useEffect, useState } from 'react';

import { dropRepeat } from '../../lib/doubleTap';
import { fmtRecordedMoney } from '../../lib/format';
import { branchTime } from '../../lib/posD1a';
import type { PosApi, ReceiptMatches, RefundSearch, WasteBody } from './posApi';
import { useLanguage, useSharedLocale } from './terminalLanguage';

export type RefundPick = { ticketId: string; lines: { lineId: string; quantity: number }[] };

/** Seçenek, menü bileşeni ve elle yazılan fiyat da aranır: porsiyonu farklı satır önerilmesin. */
function searchOf(i: WasteBody['items'][number]): RefundSearch {
  const picks = [...(i.options ?? []).map(o => o.optionId), ...(i.components ?? []).flatMap(c => [c.menuItemId, ...(c.options ?? []).map(o => o.optionId)])];
  return { menuItemId: i.menuItemId, quantity: i.quantity, ...(picks.length ? { picks: [...new Set(picks)] } : {}), ...(i.unitPrice == null ? {} : { unitPrice: i.unitPrice }) };
}

/**
 * Fişsiz iadede seçilen ürünlerin satıldığı adisyonlar. Arama başarısız olursa iade akışını durdurmaz.
 * Alanın yüksekliği baştan ayrılır: geç gelen sonuç alttaki ürün düğmelerini kaydırıp yanlış dokunuşa yol açmaz.
 */
export function RefundTicketMatches({ api, items, timeZone, disabled, onTicket }: {
  api: PosApi; items: WasteBody['items']; timeZone?: string; disabled: boolean; onTicket(pick: RefundPick): void;
}) {
  const { t } = useLanguage();
  const locale = useSharedLocale();
  const key = JSON.stringify(items.map(searchOf));
  const [found, setFound] = useState<{ key: string; result: ReceiptMatches | null }>();
  useEffect(() => {
    const wanted = JSON.parse(key) as RefundSearch[];
    if (!wanted.length) return;
    let active = true;
    api.receiptMatch(wanted).then(result => { if (active) setFound({ key, result }); }, () => { if (active) setFound({ key, result: null }); });
    return () => { active = false; };
  }, [api, key]);
  if (!items.length) return null;
  const title = t('Bu ürünlerin satıldığı adisyonlar', 'Tickets with these products');
  const ready = found?.key === key ? found.result : undefined;
  const when = (iso: string) => `${new Date(iso).toLocaleDateString(locale, { timeZone, day: '2-digit', month: '2-digit' })} ${branchTime(iso, timeZone)}`;
  const place = (r: { tableName: string | null; customerLabel: string | null }) => r.tableName ?? r.customerLabel ?? t('Hızlı satış', 'Quick sale');
  return <Stack spacing={1} role="group" aria-label={title} aria-busy={ready === undefined} sx={{ height: 196, overflowY: 'auto', flexShrink: 0 }}>
    <Typography fontWeight={600}>{title}</Typography>
    {ready === undefined && <Typography variant="body2" color="text.secondary">{t('Aranıyor…', 'Searching…')}</Typography>}
    {ready === null && <Typography variant="body2" color="text.secondary">{t('Adisyonlar aranamadı.', 'Tickets could not be searched.')}</Typography>}
    {ready && <>
      {ready.blocked.map(r => <Alert key={r.id} severity="warning" sx={{ py: 0 }}>
        #{r.number} · {place(r)} · {r.reason === 'PENDING'
          ? t('İadesi sürüyor. Para vermeyin.', 'A refund is in progress. Do not pay out.')
          : t('Bu adisyonda iade yapılmış: {time}', 'This ticket was already refunded: {time}', { time: r.at ? when(r.at) : '—' })}
      </Alert>)}
      {ready.rows.map(r => <Button key={r.id} variant="outlined" disabled={disabled} onClick={e => { dropRepeat(e); onTicket({ ticketId: r.id, lines: r.lines }); }}
        sx={{ justifyContent: 'space-between', textAlign: 'start', gap: 1, flexShrink: 0 }}>
        <Box component="span" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
          #{r.number} · {place(r)}
          <Box component="span" sx={{ display: 'block', typography: 'body2' }}>{when(r.closedAt)}{r.paymentNames.length > 0 && ' · ' + r.paymentNames.join(', ')}</Box>
        </Box>
        <Box component="span" sx={{ flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>{r.amount === undefined ? t('Kalemi siz seçin', 'Choose the item') : fmtRecordedMoney(r.amount, r.currency)}</Box>
      </Button>)}
      {!ready.rows.length && <Typography variant="body2" color="text.secondary">
        {t('Son {days} günde, bu ürünlerin hepsini içeren ve iade edilebilir bir adisyon bulunamadı. Yalnız görebildiğiniz adisyonlara bakıldı.', 'No refundable ticket with all of these products was found in the last {days} days. Only tickets you can see were checked.', { days: ready.days })}
      </Typography>}
    </>}
  </Stack>;
}
