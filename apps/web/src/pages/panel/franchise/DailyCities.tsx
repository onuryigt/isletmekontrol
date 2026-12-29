/** Franchise günlük raporunda şehir toplamları. Farklı para birimleri toplanmaz, ayrı satırda durur. */
import { Box, Card, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';

import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { currentLocale, t } from '../../../i18n';
import { fmtMoney, fmtSignedPct } from '../../../lib/format';
import type { DailyCity } from '../../../lib/franchiseOffice';

export function DailyCities({ cities, previous }: { cities: DailyCity[]; previous: string }) {
  if (!cities.length) return null;
  if (cities.every((c) => c.city === null)) {
    const branches = cities.reduce((a, c) => a + c.branchCount, 0);
    return branches > 1 ? <Typography variant="body2" color="text.secondary">{t('Şube kartlarına şehir yazılınca şehir toplamları da burada görünür.')}</Typography> : null;
  }
  const rows = cities.flatMap((c) => (c.currencyTotals.length ? c.currencyTotals.map((part) => ({ ...c, ...part, mixed: true })) : [{ ...c, mixed: false }]));
  const money = (value: number | null, currency: string | null) => (value === null || currency === null ? '—' : fmtMoney(value, currency));
  const name = (c: (typeof rows)[number]) => `${c.city ?? t('Şehir girilmemiş')}${c.mixed ? ` · ${c.currency}` : ''}`;
  const share = (c: (typeof rows)[number]) => (c.mixed || c.currency === null ? '—' : `%${c.share.toLocaleString(currentLocale())}`);
  const count = (n: number) => n.toLocaleString(currentLocale());
  return (
    <Box component="section" aria-label={t('Şehirlere göre')}>
      <Typography component="h2" variant="subtitle1" sx={{ fontWeight: 600, mb: 1 }}>{t('Şehirlere göre')}</Typography>
      <ResponsiveTable
        label={t('Şehir toplamları')}
        rows={rows}
        rowKey={(c) => `${c.city ?? ''}:${c.currency}`}
        empty={null}
        card={(c) => ({
          title: name(c),
          subtitle: t('{n} şube', { n: c.branchCount }),
          amount: money(c.net, c.currency),
          amountLabel: t('Net ciro'),
          fields: [
            { label: t('Pay'), value: share(c) },
            { label: t('Fiş'), value: count(c.receipts) },
            { label: t('Ort. hesap'), value: money(c.avgBasket, c.currency) },
            { label: previous, value: c.prevNet === null ? '—' : `${money(c.prevNet, c.currency)} (${fmtSignedPct(c.change)})` },
          ],
        })}
      >
        <TableContainer component={Card}>
          <Table size="small" aria-label={t('Şehir toplamları')}>
            <TableHead>
              <TableRow>
                <TableCell>{t('Şehir')}</TableCell>
                {[t('Şube'), t('Net ciro'), t('Pay'), t('Fiş'), t('Ort. hesap'), previous, t('Değişim')].map((label) => <TableCell key={label} align="right">{label}</TableCell>)}
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((c) => (
                <TableRow key={`${c.city ?? ''}:${c.currency}`} hover>
                  <TableCell>{name(c)}</TableCell>
                  {[count(c.branchCount), money(c.net, c.currency), share(c), count(c.receipts), money(c.avgBasket, c.currency), money(c.prevNet, c.currency), fmtSignedPct(c.change)].map((v, i) => <TableCell key={i} align="right">{v}</TableCell>)}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </ResponsiveTable>
    </Box>
  );
}
