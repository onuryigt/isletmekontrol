/**
 * Masalar misafire uyuyor mu: şubenin masaları doluyken boş kalan sandalye ve ikiye bölünmesi yer açacak masalar
 * (docs/sozlesme/masa-uyumu.md). Masa planına dokunmaz; raporun tarihinden bağımsızdır; eski sunucuda görünmez.
 */
import { Box, Button, MenuItem, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ApiError } from '../../../api/client';
import { ErrorAlert, Loading } from '../../../components/common';
import { SectionCard } from '../../../components/ui';
import { t } from '../../../i18n';
import { isOldServer } from '../../../lib/accountCollection';
import { fmtDate, fmtNumber, fmtPct } from '../../../lib/format';
import { moduleOn } from '../../../lib/modules';
import { can } from '../../../lib/permissions';
import { WEEKDAYS } from '../../../lib/phase41';
import { useAccountQuery, useBranches } from '../../../lib/queries';
import { useAccess } from '../../../lib/session';

export interface TableFitReport {
  branchId: string;
  from: string;
  to: string;
  planChanged: string | null;
  /** Bütün masalar aynı kişilikse o sayı. */
  sameSeats: number | null;
  status: 'OK' | 'FEW_TABLES' | 'FEW_TICKETS' | 'NO_GUESTS' | 'SAME_GUESTS' | 'NOT_FULL' | 'PLAN_CHANGED';
  guestPct: number;
  fullDays: number;
  fullMinutes: number;
  peakHour: number | null;
  weekdays: number[];
  emptySeatPct: number;
  sizes: { seats: number; tables: number; avgGuests: number; halfPct: number; split: number }[];
}

function reason(r: TableFitReport): string {
  switch (r.status) {
    case 'FEW_TABLES': return t('Hesap için en az beş masa kullanılmalı.');
    case 'FEW_TICKETS': return t('Hesap için en az 50 masa adisyonu gerekir.');
    case 'NO_GUESTS': return t('Masa adisyonlarının yalnız {oran} kadarında kişi sayısı girilmiş. Adisyon açarken kişi sayısı girilirse hesap burada görünür.', { oran: fmtPct(r.guestPct, 0) });
    case 'SAME_GUESTS': return t('Kişi sayısı neredeyse bütün adisyonlarda aynı girilmiş. Gerçek sayılar girilince hesap burada görünür.');
    case 'PLAN_CHANGED': return t('Masa planı {gun} günü değişti. Yeni planla iki hafta geçince hesap burada görünür.', { gun: fmtDate(r.planChanged!) });
    default: return r.fullDays ? t('{gun} gününden beri masalar yalnız {n} gün doldu; masa boylarını değiştirmeye gerek görünmüyor.', { gun: fmtDate(r.from), n: r.fullDays }) : t('{gun} gününden beri masalar hiç dolmadı; masa boylarını değiştirmeye gerek görünmüyor.', { gun: fmtDate(r.from) });
  }
}

const hour = (h: number) => `${String(h % 24).padStart(2, '0')}:00`;

function Fit({ r, canPlan }: { r: TableFitReport; canPlan: boolean }) {
  const splits = r.sizes.filter((s) => s.split > 0);
  return (
    <>
      {splits.length === 0 && <Typography sx={{ fontWeight: 600 }}>{t('Masalar doluyken misafirler masalara uyuyor; bölmeye değecek masa yok.')}</Typography>}
      {splits.map((s) => <Typography key={s.seats} sx={{ fontWeight: 600 }}>{t('{kisi} kişilik {n} masayı ikiye bölerseniz, masalar doluyken {n} masa daha açılır.', { kisi: s.seats, n: s.split })}</Typography>)}
      <Typography variant="body2" sx={{ mt: 0.5 }}>
        {t('{gun} gününden beri masalar {n} gün doldu; o günlerde ortalama {dk} dakika dolu kaldı.', { gun: fmtDate(r.from), n: r.fullDays, dk: r.fullMinutes })}{' '}
        {r.weekdays.length > 0 && <>{t('En çok dolan günler: {gunler}.', { gunler: r.weekdays.map((d) => t(WEEKDAYS[d - 1])).join(', ') })} </>}
        {r.peakHour !== null && <>{t('En dolu saat:')} <bdi dir="ltr">{hour(r.peakHour)}–{hour(r.peakHour + 1)}</bdi>. </>}
        <b>{t('O sırada sandalyelerin {oran} kadarı boştu.', { oran: fmtPct(r.emptySeatPct, 0) })}</b>
      </Typography>
      <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0, mt: 1 }}>
        {r.sizes.map((s) => (
          <Box component="li" key={s.seats} sx={{ py: 0.75, borderTop: 1, borderColor: 'divider' }}>
            <Typography variant="body2">
              <b>{t('{kisi} kişilik {n} masa', { kisi: s.seats, n: s.tables })}</b>{': '}
              {t('doluyken ortalama {ort} kişi oturdu.', { ort: fmtNumber(s.avgGuests, 1) })}{' '}
              {s.seats >= 4 && t('{oran} kadarında en çok {yari} kişi vardı.', { oran: fmtPct(s.halfPct, 0), yari: Math.floor(s.seats / 2) })}
            </Typography>
          </Box>
        ))}
      </Box>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
        {t('Açık bölümlerdeki on masadan dokuzu doluysa masalar dolu sayılır.')}{' '}
        {splits.length > 0 && t('Kalabalık grup gelince iki küçük masa yan yana konur. O saatlerde yer bulamayıp dönen misafir yoksa bölmeye gerek yoktur.')}{' '}
        {r.sameSeats !== null && t('Masa planında bütün masalar {n} kişilik yazıyor; yanlışsa önce orada düzeltin.', { n: r.sameSeats })}
      </Typography>
      {canPlan && <Button component={RouterLink} to="/panel/satis-ekrani/salon" sx={{ minHeight: 44, ml: -1 }}>{t('Masa planını aç')}</Button>}
    </>
  );
}

/** `branchId`: raporda seçilen şube. Boşsa ve birden çok şube varsa bölüm kendi seçimini sorar. */
export function TableFit({ branchId: chosen, businessId }: { branchId: string; businessId: string | null }) {
  const { data: access } = useAccess();
  const all = useBranches(can(access, 'SALES_VIEW'));
  const branches = (all.data ?? []).filter((b) => !b.archivedAt && (!businessId || b.businessId === businessId));
  const [picked, setPicked] = useState('');
  const own = !chosen && branches.length > 1;
  const branchId = chosen || (own ? (branches.some((b) => b.id === picked) ? picked : '') : (branches[0]?.id ?? ''));
  const q = useAccountQuery<TableFitReport>('pos-table-fit', `/pos/tables/fit?branchId=${branchId}`, !!branchId && moduleOn(access, 'POS') && can(access, 'SALES_VIEW'), [branchId]);
  const r = q.data;
  // Satış ekranı kapalı ya da şubenin satışı görünmüyorsa bölüm de yoktur.
  const denied = q.error instanceof ApiError && q.error.status === 403;
  if (!branches.length || !moduleOn(access, 'POS') || (denied && !own) || (q.error && isOldServer(q.error)) || (r && !r.sizes)) return null;
  // Masasız çalışan tek şubede söylenecek bir şey yoktur.
  if (r?.status === 'FEW_TABLES' && !own) return null;
  return (
    <Box className="no-print" sx={{ mb: 2.5 }}>
      <SectionCard title={t('Masalar misafire uyuyor mu')} subtitle={t('Son sekiz haftada masalar doluyken hangi masaya kaç kişi oturduğu. Yukarıdaki tarih seçimi bunu değiştirmez.')}>
        {own && (
          <TextField select fullWidth label={t('Şube')} value={branchId} onChange={(e) => setPicked(e.target.value)} helperText={branchId ? undefined : t('Görmek için bir şube seçin.')} sx={{ maxWidth: 360, mb: branchId ? 1.5 : 0 }}>
            {branches.map((b) => <MenuItem key={b.id} value={b.id}>{b.name}</MenuItem>)}
          </TextField>
        )}
        {!branchId ? null : q.error ? <ErrorAlert error={q.error} onRetry={() => void q.refetch()} /> : !r ? <Loading rows={2} /> : r.status === 'OK' ? <Fit r={r} canPlan={can(access, 'POS_MANAGE')} /> : <Typography variant="body2" color="text.secondary">{reason(r)}</Typography>}
      </SectionCard>
    </Box>
  );
}
