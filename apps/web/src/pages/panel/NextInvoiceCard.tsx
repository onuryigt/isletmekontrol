/**
 * Sonraki fatura önizlemesi (üstünlük turu, kabuk 43). Yenileme günü
 * kesilecek faturanın satır satır dökümü: temel ücret, her ek paket, KDV,
 * toplam; yenilemeyle gelecek değişiklikler (şube, dönem, eklenecek ya da
 * çıkacak paket) ve son ödemeye göre fark. Bu dönem alınan yapay zekâ
 * kredisi ve yükseltme farkı tek seferliktir, sonraki faturaya eklenmez;
 * bu da açıkça yazılır. Tutarları sunucu hesaplar (ödemeyle aynı fiyat
 * fonksiyonu); burada yalnız gösterilir.
 */
import { Alert, Box, Stack, Table, TableBody, TableCell, TableRow, Typography } from '@mui/material';

import type { NextInvoice } from '../../api/types';
import { dateFormat, numberFormat, t } from '../../i18n';
// BillingPage ile aynı biçim; döngüsel içe aktarmayı önlemek için burada tanımlı.
const tl = (kurus: number) => numberFormat({ style: 'currency', currency: 'TRY' }).format(kurus / 100);

const day = (iso: string) => dateFormat({ day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso));

export function NextInvoiceCard({ invoice }: { invoice: NextInvoice }) {
  const diff = invoice.previousTotalKurus === null ? null : invoice.totalKurus - invoice.previousTotalKurus;
  const oneOff = invoice.oneOff.aiCreditsKurus + invoice.oneOff.upgradesKurus;
  return (
    <Box component="section" aria-labelledby="sonraki-fatura" sx={{ mt: 2, border: 1, borderColor: 'divider', borderRadius: 2, p: { xs: 1.5, sm: 2 } }}>
      <Typography id="sonraki-fatura" component="h3" variant="subtitle1" fontWeight={700}>
        {t('Sonraki fatura ·')}{' '}{day(invoice.dueAt)}
      </Typography>
      <Table size="small" aria-label={t('Sonraki fatura dökümü')} sx={{ mt: 1 }}>
        <TableBody>
          {invoice.lines.map((l) => (
            <TableRow key={l.key}>
              <TableCell sx={{ pl: 0, overflowWrap: 'anywhere' }}>{l.label}</TableCell>
              <TableCell align="right" sx={{ pr: 0, whiteSpace: 'nowrap' }}>{tl(l.netKurus)}</TableCell>
            </TableRow>
          ))}
          <TableRow>
            <TableCell sx={{ pl: 0 }}>{t('KDV (%{oran})', { oran: invoice.vatPercent })}</TableCell>
            <TableCell align="right" sx={{ pr: 0, whiteSpace: 'nowrap' }}>{tl(invoice.taxKurus)}</TableCell>
          </TableRow>
          <TableRow>
            <TableCell sx={{ pl: 0, fontWeight: 700, borderBottom: 0 }}>{t('Toplam')}</TableCell>
            <TableCell align="right" sx={{ pr: 0, fontWeight: 700, borderBottom: 0, whiteSpace: 'nowrap' }}>{tl(invoice.totalKurus)}</TableCell>
          </TableRow>
        </TableBody>
      </Table>
      <Stack spacing={1} sx={{ mt: 1 }}>
        {diff !== null && (
          <Typography variant="body2" color="text.secondary">
            {diff === 0
              ? t('Son abonelik ödemenizle aynı tutar.')
              : (diff > 0 ? t('Son abonelik ödemenize ({onceki}) göre {fark} fazla.', { onceki: tl(invoice.previousTotalKurus!), fark: tl(Math.abs(diff)) }) : t('Son abonelik ödemenize ({onceki}) göre {fark} az.', { onceki: tl(invoice.previousTotalKurus!), fark: tl(Math.abs(diff)) }))}
          </Typography>
        )}
        {invoice.changes.length > 0 && (
          <Alert severity="info">
            <Typography variant="body2" fontWeight={600}>{t('Bu faturada değişenler')}</Typography>
            <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
              {invoice.changes.map((c) => (
                <Typography component="li" variant="body2" key={c}>{c}</Typography>
              ))}
            </Box>
          </Alert>
        )}
        {oneOff > 0 && (
          <Typography variant="caption" color="text.secondary">
            {t('Bu dönem ayrıca {kalemler} ödendi; bunlar tek seferliktir, sonraki faturaya eklenmez.', {
              kalemler: [
                invoice.oneOff.aiCreditsKurus > 0 ? t('{tutar} yapay zekâ kredisi', { tutar: tl(invoice.oneOff.aiCreditsKurus) }) : null,
                invoice.oneOff.upgradesKurus > 0 ? t('{tutar} yükseltme farkı', { tutar: tl(invoice.oneOff.upgradesKurus) }) : null,
              ].filter(Boolean).join(' ' + t('ve') + ' '),
            })}
          </Typography>
        )}
      </Stack>
    </Box>
  );
}
