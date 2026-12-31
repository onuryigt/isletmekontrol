/**
 * Avans yazılırken kişinin o güne kadar tahmini hak ettiği, aldığı ve kalanı
 * (docs/sozlesme/avans-dayanagi.md). Yalnız bilgi verir; kaydı engellemez.
 * Sunucu eskiyse hiç görünmez.
 */
import { Alert, Box, Button, Card, Stack, Typography } from '@mui/material';

import { ErrorAlert } from '../../../components/common';
import { t } from '../../../i18n';
import { isOldServer } from '../../../lib/accountCollection';
import { rangeText } from '../../../lib/dateRange';
import { fmtMoney } from '../../../lib/format';
import { useAccountQuery } from '../../../lib/queries';

interface MonthBasis { from: string; to: string; earned: number; advances: number; paid: number }
export interface AdvanceBasisView {
  day: string;
  /** Kişinin ücret kaydı var mı. */
  priced: boolean;
  /** Bir kısım çalışması görülemiyor: tutar eksik olabilir. */
  partial: boolean;
  current: MonthBasis;
  previous: MonthBasis | null;
  available: number;
}

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <Stack direction="row" spacing={2} justifyContent="space-between" alignItems="baseline">
      <Typography component="dt" variant="body2" color={strong ? 'text.primary' : 'text.secondary'} sx={{ minWidth: 0, fontWeight: strong ? 600 : undefined }}>{label}</Typography>
      <Typography component="dd" variant="body2" sx={{ m: 0, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', fontWeight: strong ? 600 : undefined }}>{value}</Typography>
    </Stack>
  );
}

export function AdvanceBasis({ membershipId, day, exceptId, amount, onFill }: { membershipId: string; day: string; exceptId?: string; amount: number; onFill(amount: number): void }) {
  const qs = new URLSearchParams({ ...(day ? { day } : {}), ...(exceptId ? { exceptId } : {}) }).toString();
  const { data: d, error } = useAccountQuery<AdvanceBasisView>('pay-estimates', `/pay-estimates/${membershipId}/advance${qs ? `?${qs}` : ''}`, !!membershipId, ['advance', membershipId, day, exceptId ?? '']);
  if (error) return isOldServer(error) ? null : <ErrorAlert error={error} />;
  if (!d) return null;
  if (!d.priced) return <Alert severity="info">{t('Kişinin ücret kaydı yok; bugüne kadar hak ettiği hesaplanamadı.')}</Alert>;
  const over = amount - d.available;
  return (
    <Card variant="outlined" component="section" aria-label={t('Avans için kalan')} sx={{ p: 2 }}>
      <Stack component="dl" spacing={0.5} sx={{ m: 0 }}>
        <Line label={t('Tahmini hak ettiği, {gunler}', { gunler: rangeText(d.current) })} value={fmtMoney(d.current.earned)} />
        {d.current.advances > 0 && <Line label={t('Bu ay aldığı avans')} value={fmtMoney(-d.current.advances)} />}
        {d.current.paid > 0 && <Line label={t('Bu ay için ödenen maaş')} value={fmtMoney(-d.current.paid)} />}
        {d.previous && <Line label={t('Geçen aydan kalan, maaş ödemesi yazılmamış')} value={fmtMoney(d.previous.earned - d.previous.advances)} />}
        <Line strong label={t('Avans için kalan')} value={fmtMoney(d.available)} />
      </Stack>
      {over > 0 && amount > 0 && <Alert severity="warning" sx={{ mt: 1.5 }}>{t('Bu avans, bugüne kadar hak ettiğinden {tutar} fazla.', { tutar: fmtMoney(over) })}</Alert>}
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center" justifyContent="space-between" sx={{ mt: 1 }}>
        <Box sx={{ minWidth: 0, flex: '1 1 200px' }}>
          <Typography variant="caption" color="text.secondary" component="p">{t('Puantajdan ve ücret kaydından tahmindir, bordro değildir.')}</Typography>
          {d.partial && <Typography variant="caption" color="text.secondary" component="p">{t('Başka şubedeki ya da işletmedeki çalışması sayılmamış olabilir.')}</Typography>}
        </Box>
        {d.available > 0 && amount !== d.available && <Button onClick={() => onFill(d.available)} sx={{ minHeight: 44 }}>{t('Kalanı yaz')}</Button>}
      </Stack>
    </Card>
  );
}
