import { Alert, Typography } from '@mui/material';
import { fmtDate } from '../../../lib/format';
import { useSharedText } from '../terminalLanguage';
import { countMoney } from './countMoney';
import type { Count, MoneyShare } from './types';

export function formatShare(share: MoneyShare, currency?: string) {
  if (share.currencyTotals.length) return share.currencyTotals.map(row => countMoney(row.total, row.currency)).join(' · ');
  return share.total == null ? '–' : countMoney(share.total, currency);
}

export function CountSummary({ data }: { data: Count }) {
  const t = useSharedText();
  const late = data.lateRefunds;
  return <>
    {data.businessDate && <Typography fontWeight={700}>{fmtDate(data.businessDate.slice(0, 10))}</Typography>}
    {data.dayEnded !== false && !!data.carriedTickets && <Alert severity="info">{t('Devredilen açık adisyon', 'Open checks carried over')} · {data.carriedTickets}</Alert>}
    {data.dayEnded === false && <Alert severity="success">{t('Kasa kapandı. Gün açık, Z alınmadı.', 'Register closed. Day still open, no Z issued.')}</Alert>}
    {!!data.unassignedExpenses && <Typography>{t('Sayımdan sonra girilen gider', 'Expenses after count')} · {countMoney(data.unassignedExpenses, data.currency)}</Typography>}
    {data.share && <Typography>{t('Kasa payı', 'Register share')} · {formatShare(data.share, data.currency)}</Typography>}
    {data.tills?.map(row => <Typography key={row.sessionId}>
      {row.name} · {row.cashier} · {formatShare(row.share, data.currency)}
    </Typography>)}
    {data.noTill && <Typography>{t('Kasa dışı', 'Outside the register')} · {formatShare(data.noTill.share, data.currency)}</Typography>}
    {late && <Typography>{t('Geç gelen iadeler', 'Late refunds')} · {late.count} · {formatShare({ total: late.amount, currencyTotals: late.currencyTotals }, data.currency)}</Typography>}
    {data.dayDifference != null && data.dayDifference !== 0 && <Alert severity="warning">
      {t('Gün farkı', 'Business day difference')} · {countMoney(data.dayDifference, data.currency)}
    </Alert>}
  </>;
}
