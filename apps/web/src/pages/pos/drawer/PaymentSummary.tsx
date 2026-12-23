import { Box, Stack, Typography } from '@mui/material';
import { fmtMoney } from '../../../lib/format';
import type { Translate } from './ReportLists.types';
import type { PaymentBreakdown } from './types';

function totals(data: PaymentBreakdown | null | undefined, currency?: string | null) {
  if (!data || currency === null || !/^[A-Z]{3}$/.test(data.currency) || (currency && currency !== data.currency) ||
      !Array.isArray(data.rows)) return null;
  let gross = 0;
  let refunded = 0;
  for (const row of data.rows) {
    if (!row || typeof row.name !== 'string' || !row.name.trim() ||
        !Number.isSafeInteger(row.gross) || row.gross < 0 ||
        !Number.isSafeInteger(row.refunded) || row.refunded < 0) return null;
    gross += row.gross;
    refunded += row.refunded;
  }
  if (!Number.isSafeInteger(gross) || !Number.isSafeInteger(refunded)) return null;
  return { gross, refunded };
}

export function PaymentSummary({ data, currency, t, closing, till }: {
  data?: PaymentBreakdown | null; currency?: string | null; t: Translate; closing?: boolean; till?: boolean;
}) {
  const total = totals(data, currency);
  if (!data || !total) return <Typography variant="body2" color="text.secondary">
    {closing ? t('Sayım yalnız nakit, kart ve mobili kapsar. Ödeme türlerine göre net döküm alınamadı.',
      'The count covers only cash, card and mobile. Net payment details unavailable.')
      : t('Ödeme türlerine göre net döküm alınamadı.', 'Net payment details unavailable.')}
  </Typography>;
  if (!data.rows.length) return <Typography variant="body2" color="text.secondary">
    {t('Bu dönemde tahsilat veya iade yok.', 'No collected payments or refunds in this period.')}
  </Typography>;
  const money = (n: number) => fmtMoney(n, data.currency);
  const label = t('İade sonrası ödemeler', 'Payments after refunds');
  const amounts = (row: typeof total) => <>
    <td>{money(row.gross)}</td><td>{money(row.refunded)}</td><td>{money(row.gross - row.refunded)}</td>
  </>;
  return <Stack spacing={0.75} sx={{ minWidth: 0 }}>
    <Typography variant="subtitle2">{label}</Typography>
    {till && <Typography variant="body2">{t('Yalnız sayılan kasanın ödemeleri gösterilir.', 'Shows only the payments of the register you counted.')}</Typography>}
    <Typography variant="body2" color="text.secondary">
      {t('Bahşiş hariçtir. Önceki satışların bu dönemdeki iadeleri net tutarı eksiye düşürebilir.',
        'Excludes tips. Refunds of earlier sales can make the net amount negative.')}
    </Typography>
    <Box sx={{ overflowX: 'auto', '& table': { width: '100%', borderCollapse: 'collapse', fontSize: { xs: '0.8125rem', sm: 'inherit' } },
      '& td, & th': { p: { xs: 0.5, sm: 1 }, textAlign: 'right', borderBottom: 1, borderColor: 'divider', fontVariantNumeric: 'tabular-nums' },
      '& td': { whiteSpace: 'nowrap' }, '& th:first-of-type': { textAlign: 'left' }, '& tfoot': { fontWeight: 700 } }}>
      <table aria-label={label}>
        <thead><tr><th>{t('Yöntem', 'Method')}</th><th>{t('Brüt', 'Gross')}</th><th>{t('İade', 'Refund')}</th><th>{t('Net', 'Net')}</th></tr></thead>
        <tbody>{data.rows.map((row, i) => <tr key={i}><th scope="row">{row.name}</th>{amounts(row)}</tr>)}</tbody>
        <tfoot><tr><th scope="row">{t('Toplam', 'Total')}</th>{amounts(total)}</tr></tfoot>
      </table>
    </Box>
  </Stack>;
}
