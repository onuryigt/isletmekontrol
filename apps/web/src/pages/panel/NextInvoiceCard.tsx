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
// BillingPage ile aynı biçim; döngüsel içe aktarmayı önlemek için burada tanımlı.
const money = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' });
const tl = (kurus: number) => money.format(kurus / 100);

const day = (iso: string) => new Date(iso).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });

export function NextInvoiceCard({ invoice }: { invoice: NextInvoice }) {
  const diff = invoice.previousTotalKurus === null ? null : invoice.totalKurus - invoice.previousTotalKurus;
  const oneOff = invoice.oneOff.aiCreditsKurus + invoice.oneOff.upgradesKurus;
  return (
    <Box component="section" aria-labelledby="sonraki-fatura" sx={{ mt: 2, border: 1, borderColor: 'divider', borderRadius: 2, p: { xs: 1.5, sm: 2 } }}>
      <Typography id="sonraki-fatura" component="h3" variant="subtitle1" fontWeight={700}>
        Sonraki fatura · {day(invoice.dueAt)}
      </Typography>
      <Table size="small" aria-label="Sonraki fatura dökümü" sx={{ mt: 1 }}>
        <TableBody>
          {invoice.lines.map((l) => (
            <TableRow key={l.key}>
              <TableCell sx={{ pl: 0, overflowWrap: 'anywhere' }}>{l.label}</TableCell>
              <TableCell align="right" sx={{ pr: 0, whiteSpace: 'nowrap' }}>{tl(l.netKurus)}</TableCell>
            </TableRow>
          ))}
          <TableRow>
            <TableCell sx={{ pl: 0 }}>KDV (%{invoice.vatPercent})</TableCell>
            <TableCell align="right" sx={{ pr: 0, whiteSpace: 'nowrap' }}>{tl(invoice.taxKurus)}</TableCell>
          </TableRow>
          <TableRow>
            <TableCell sx={{ pl: 0, fontWeight: 700, borderBottom: 0 }}>Toplam</TableCell>
            <TableCell align="right" sx={{ pr: 0, fontWeight: 700, borderBottom: 0, whiteSpace: 'nowrap' }}>{tl(invoice.totalKurus)}</TableCell>
          </TableRow>
        </TableBody>
      </Table>
      <Stack spacing={1} sx={{ mt: 1 }}>
        {diff !== null && (
          <Typography variant="body2" color="text.secondary">
            {diff === 0
              ? 'Son abonelik ödemenizle aynı tutar.'
              : `Son abonelik ödemenize (${tl(invoice.previousTotalKurus!)}) göre ${tl(Math.abs(diff))} ${diff > 0 ? 'fazla' : 'az'}.`}
          </Typography>
        )}
        {invoice.changes.length > 0 && (
          <Alert severity="info">
            <Typography variant="body2" fontWeight={600}>Bu faturada değişenler</Typography>
            <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
              {invoice.changes.map((c) => (
                <Typography component="li" variant="body2" key={c}>{c}</Typography>
              ))}
            </Box>
          </Alert>
        )}
        {oneOff > 0 && (
          <Typography variant="caption" color="text.secondary">
            Bu dönem ayrıca{invoice.oneOff.aiCreditsKurus > 0 ? ` ${tl(invoice.oneOff.aiCreditsKurus)} yapay zekâ kredisi` : ''}
            {invoice.oneOff.aiCreditsKurus > 0 && invoice.oneOff.upgradesKurus > 0 ? ' ve' : ''}
            {invoice.oneOff.upgradesKurus > 0 ? ` ${tl(invoice.oneOff.upgradesKurus)} yükseltme farkı` : ''} ödendi; bunlar tek seferliktir, sonraki faturaya eklenmez.
          </Typography>
        )}
      </Stack>
    </Box>
  );
}
