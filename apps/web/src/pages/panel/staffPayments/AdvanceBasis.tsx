/**
 * Avans yazılırken kişinin o güne kadar tahmini hak ettiği, aldığı ve kalanı
 * (docs/sozlesme/avans-dayanagi.md). Yalnız bilgi verir; kaydı engellemez.
 * Sunucu eskiyse hiç görünmez.
 */
import { Alert, Card, Stack, Typography } from '@mui/material';

import { ErrorAlert } from '../../../components/common';
import { t } from '../../../i18n';
import { isOldServer } from '../../../lib/accountCollection';
import { rangeText } from '../../../lib/dateRange';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { useAccountQuery } from '../../../lib/queries';

interface MonthBasis { from: string; to: string; earned: number; advances: number; paid: number }
export interface AdvanceBasisView {
  day: string;
  /** Kişinin ücret kaydı var mı. */
  priced: boolean;
  /** Bir kısım çalışması görülemiyor: tutar eksik olabilir. */
  partial: boolean;
  /** Kişi bu aydan önce ayrılmışsa ayrıldığı gün. */
  leftOn: string | null;
  /** Ücret kaydı olmadığı için sayılmayan günler. */
  unpricedDays: number;
  current: MonthBasis;
  previous: MonthBasis | null;
  available: number;
  /** Hak ettiğinden fazla aldığı. Eski sunucu göndermez. */
  overdrawn?: number;
  /** Hangi aya ait olduğu bilinmeyen maaş ödemesi; hesaba katılmadı. Eski sunucu göndermez. */
  undated?: number;
}

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <Stack direction="row" spacing={2} justifyContent="space-between" alignItems="baseline">
      <Typography component="dt" variant="body2" color={strong ? 'text.primary' : 'text.secondary'} sx={{ minWidth: 0, fontWeight: strong ? 600 : undefined }}>{label}</Typography>
      <Typography component="dd" variant="body2" sx={{ m: 0, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', fontWeight: strong ? 600 : undefined }}>{value}</Typography>
    </Stack>
  );
}

export function AdvanceBasis({ membershipId, day, exceptId, amount }: { membershipId: string; day: string; exceptId?: string; amount: number }) {
  const qs = new URLSearchParams({ ...(day ? { day } : {}), ...(exceptId ? { exceptId } : {}) }).toString();
  const { data: d, error } = useAccountQuery<AdvanceBasisView>('pay-estimates', `/pay-estimates/${membershipId}/advance${qs ? `?${qs}` : ''}`, !!membershipId, ['advance', membershipId, day, exceptId ?? '']);
  if (error) return isOldServer(error) ? null : <ErrorAlert error={error} />;
  if (!d) return null;
  if (!d.priced && d.leftOn) return <Alert severity="info">{t('Kişi {gun} günü ayrılmış; bu ay için hak ettiği yok.', { gun: fmtDate(d.leftOn) })}</Alert>;
  if (!d.priced) return <Alert severity="info">{t('Kişinin ücret kaydı yok; bugüne kadar hak ettiği hesaplanamadı.')}</Alert>;
  const over = amount - d.available + (d.overdrawn ?? 0);
  const carried = d.previous ? d.previous.earned - d.previous.advances - d.previous.paid : 0;
  return (
    <Card variant="outlined" component="section" aria-label={t('Avans için kalan')} sx={{ p: 2 }}>
      <Stack component="dl" spacing={0.5} sx={{ m: 0 }}>
        <Line label={t('Tahmini hak ettiği, {gunler}', { gunler: rangeText(d.current) })} value={fmtMoney(d.current.earned)} />
        {d.current.advances > 0 && <Line label={t('Bu ay aldığı avans')} value={fmtMoney(-d.current.advances)} />}
        {d.current.paid > 0 && <Line label={t('Bu ay için ödenen maaş')} value={fmtMoney(-d.current.paid)} />}
        {carried !== 0 && <Line label={carried > 0 ? t('Geçen aydan kalan, maaş ödemesi yazılmamış') : t('Geçen ay hak ettiğinden fazla aldığı')} value={fmtMoney(carried)} />}
        {!!d.overdrawn && <Line label={t('Hak ettiğinden fazla aldığı')} value={fmtMoney(-d.overdrawn)} />}
        <Line strong label={t('Avans için kalan')} value={fmtMoney(d.available)} />
      </Stack>
      {over > 0 && amount > 0 && <Alert severity="warning" sx={{ mt: 1.5 }}>{t('Bu avans, bugüne kadar hak ettiğinden {tutar} fazla.', { tutar: fmtMoney(over) })}</Alert>}
      {!!d.undated && <Alert severity="info" sx={{ mt: 1.5 }}>{t('{tutar} maaş ödemesinin dönemi yazılmamış. Hangi aya ait olduğu bilinmediği için hesaba katılmadı; kayda dönemini yazın.', { tutar: fmtMoney(d.undated) })}</Alert>}
      <Stack sx={{ mt: 1 }}>
        <Typography variant="body2" color="text.secondary">{t('Tutarlar işverene maliyettir; kişinin eline geçecek net ücret daha azdır. Puantajdan tahmindir, bordro değildir.')}</Typography>
        {d.unpricedDays > 0 && <Typography variant="body2" color="text.secondary">{t('{n} gün için ücret kaydı yok; o günler sayılmadı.', { n: d.unpricedDays })}</Typography>}
        {d.partial && <Typography variant="body2" color="text.secondary">{t('Başka şubedeki ya da işletmedeki çalışması sayılmamış olabilir.')}</Typography>}
      </Stack>
    </Card>
  );
}
