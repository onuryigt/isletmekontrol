/**
 * Masrafını çıkarmayan saatler: satıştan kalanın o saatte çalışanların
 * maliyetini karşılamadığı gün ve saatler. Vardiyaya ve çalışma saatine
 * dokunmaz; eski sunucuda görünmez.
 */
import { Box, Button, MenuItem, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ErrorAlert, Loading } from '../../components/common';
import { SectionCard } from '../../components/ui';
import { t, tx } from '../../i18n';
import { isOldServer } from '../../lib/accountCollection';
import { fmtMoney, fmtNumber, fmtPct } from '../../lib/format';
import { WEEKDAYS } from '../../lib/phase41';
import { useWeakHours, type WeakHour, type WeakHoursReport } from '../../lib/weakHours';

const touch = { minHeight: 44 };
/** Açılmadan gösterilen aralık. */
const FIRST = 3;

const KIND: Record<WeakHour['kind'], string> = { START: tx('açılış saatleri'), MIDDLE: tx('gün ortası'), END: tx('kapanış saatleri'), ALL: tx('bütün gün') };
const EMPTY: Record<Exclude<WeakHoursReport['status'], 'OK' | 'NO_SALES_ACCESS'>, string> = {
  NO_SALES: tx('Bu şubede henüz satış yok.'),
  NO_STAFF: tx('Bu şubede giriş çıkış kaydı ve vardiya planı yok. Hesap için ikisinden biri gerekir.'),
  NO_RATES: tx('Bu şubede çalışanların ücreti girilmemiş. Ücretler girilince saatler burada kıyaslanır.'),
  FEW_DAYS: tx('Hesap için haftanın aynı gününden en az dört satışlı gün gerekir.'),
};

const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const daysText = (days: number[]) => (days.length === 7 ? t('Her gün') : days.map((d) => t(WEEKDAYS[d - 1])).join(', '));

function Hour({ i, r }: { i: WeakHour; r: WeakHoursReport }) {
  const money = (v: number) => fmtMoney(v, r.currency);
  const sums = { satis: money(i.sales), kalan: money(i.kept), maliyet: money(i.cost) };
  return (
    <Box component="li" sx={{ py: 1, borderBottom: 1, borderColor: 'divider', overflowWrap: 'anywhere' }}>
      <Typography variant="body2" sx={{ fontWeight: 600 }}>{daysText(i.weekdays)}</Typography>
      <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}><bdi dir="ltr">{clock(i.startMinute)}–{clock(i.endMinute)}</bdi> ({t(KIND[i.kind])})</Typography>
      <Typography variant="body2">
        {r.materialPct === null ? t('Bir günde satış {satis}, personel maliyeti {maliyet}.', sums) : t('Bir günde satış {satis}, malzeme düşünce kalan {kalan}, personel maliyeti {maliyet}.', sums)}{' '}
        <b>{t('Haftada {tutar} eksik kalıyor.', { tutar: money(i.weeklyGap) })}</b>
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {t('Ortalama çalışan kişi: {n}. Kalan paranın yettiği kişi: {k}.', { n: fmtNumber(i.people, 1), k: i.affordable })} {t('Bakılan {n} günün {k} gününde böyleydi.', { n: i.days, k: i.lostDays })}
      </Typography>
    </Box>
  );
}

/** `branchId`: sayfada seçilen şube. Boşsa ve birden çok şube varsa bölüm kendi seçimini sorar. */
export function WeakHours({ branchId: chosen, branches, canPlan }: { branchId: string; branches: { id: string; name: string }[]; canPlan: boolean }) {
  const [picked, setPicked] = useState('');
  const own = !chosen && branches.length > 1;
  const branchId = chosen || (own ? (branches.some((b) => b.id === picked) ? picked : '') : (branches[0]?.id ?? ''));
  const [all, setAll] = useState(false);
  const q = useWeakHours(branchId);
  const r = q.data;
  if ((q.error && isOldServer(q.error)) || (r && (!r.items || r.status === 'NO_SALES_ACCESS'))) return null;
  return (
    <Box sx={{ mb: 2 }}>
      <SectionCard title={t('Masrafını çıkarmayan saatler')} subtitle={t('Son sekiz haftada satıştan kalan paranın o saatte çalışanların maliyetine yetmediği saatler.')}>
        {own && (
          <TextField select fullWidth label={t('Şube')} value={branchId} onChange={(e) => { setPicked(e.target.value); setAll(false); }} helperText={branchId ? undefined : t('Görmek için bir şube seçin.')} sx={{ maxWidth: 360, mb: branchId ? 1.5 : 0 }}>
            {branches.map((b) => <MenuItem key={b.id} value={b.id}>{b.name}</MenuItem>)}
          </TextField>
        )}
        {!branchId ? null : q.error ? (
          <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
        ) : !r ? (
          <Loading />
        ) : r.status !== 'OK' ? (
          <Typography variant="body2" color="text.secondary">{t(EMPTY[r.status as keyof typeof EMPTY])}</Typography>
        ) : (
          <>
            {r.items.length === 0 ? (
              <Typography variant="body2">{t('Çoğu gün masrafını çıkarmayan bir saat bulunmadı.')}</Typography>
            ) : (
              <>
                {r.items.length > 1 && <Typography variant="body2" sx={{ fontWeight: 600 }}>{t('Bu saatlerde haftada toplam {tutar} eksik kalıyor.', { tutar: fmtMoney(r.weeklyGap, r.currency) })}</Typography>}
                <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>{(all ? r.items : r.items.slice(0, FIRST)).map((i) => <Hour key={`${i.weekdays.join('')}-${i.startMinute}`} i={i} r={r} />)}</Box>
                {r.items.length > FIRST && <Button onClick={() => setAll(!all)} aria-expanded={all} sx={{ ...touch, ml: -1 }}>{all ? t('Daha az göster') : t('Hepsini göster ({n})', { n: r.items.length })}</Button>}
                {canPlan && <Button component={RouterLink} to="/panel/vardiya" sx={touch}>{t('Vardiya planını aç')}</Button>}
              </>
            )}
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
              {r.materialPct === null
                ? t('Malzeme gideri bilinmediği için düşülmedi; gerçekte daha çok saat masrafını çıkarmıyor olabilir.')
                : t('Satışın {oran} kadarı malzeme gibi ciroyla artan gidere ayrıldı.', { oran: fmtPct(r.materialPct) })}{' '}
              {t('Arasında bir saatten uzun süre satış olmayan zaman hazırlık ya da ara sayılır, burada çıkmaz.')}{' '}
              {r.missingRates > 0 && t('{n} kişinin ücreti girilmemiş; gerçek maliyet daha yüksek.', { n: r.missingRates })}{' '}
              {r.plannedDays > 0 && t('Giriş çıkış kaydı olmayan {n} günde vardiya planı sayıldı.', { n: r.plannedDays })}{' '}
              {r.items.length > 0 && r.monthlyPct > 0 && t('Bu saatlerdeki maliyetin {oran} kadarı aylık ücretlilerin; saat azalınca maaşları kendiliğinden düşmez.', { oran: fmtPct(r.monthlyPct) })}{' '}
              {r.items.length > 0 && (r.items.some((i) => i.people >= 1.5)
                ? t('Kapatmadan önce bir kişi eksik çalışmayı deneyin: o saatte gelen müşteri başka saatte gelmeyebilir.')
                : t('Bu saatlerde tek kişi çalışıyor: azaltmak kapatmak demektir. O saatte gelen müşteri başka saatte gelmeyebilir.'))}
            </Typography>
          </>
        )}
      </SectionCard>
    </Box>
  );
}
