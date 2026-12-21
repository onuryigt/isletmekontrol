/**
 * Franchise günlük raporu (k-merkez): bütün şubelerin bir günlük özeti tek
 * sayfada; geçen haftanın aynı günüyle kıyas ve uyarılar. Aynı özet e-posta
 * rapor aboneliğinde "Franchise günlük raporu" bölümüyle gönderilir.
 */
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import PrintIcon from '@mui/icons-material/Print';
import { Alert, Button, Card, Chip, Grid, IconButton, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import { EmptyState, PageHeader } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { StatTile } from '../../../components/ui';
import { fmtDate, fmtMoney, fmtSignedPct } from '../../../lib/format';
import { type DailyRow, shiftDay, todayLocal, useFranchiseDaily } from '../../../lib/franchiseOffice';
import { currentLocale, t } from '../../../i18n';

function Alerts({ r }: { r: DailyRow }) {
  if (!r.alerts.length) return <>—</>;
  return (
    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
      {r.alerts.map((a) => (
        <Chip key={a} size="small" color="warning" label={a} />
      ))}
    </Stack>
  );
}

export function FranchiseDailyPage() {
  const [params, setParams] = useSearchParams();
  const yesterday = shiftDay(todayLocal(), -1);
  const day = params.get('gun') ?? yesterday;
  const setDay = (d: string) => setParams(new URLSearchParams({ gun: d }), { replace: true });
  const q = useFranchiseDaily(day);
  const r = q.data;
  const rows = r?.rows ?? [];
  return (
    <>
      <PageHeader
        title={t('Franchise günlük raporu')}
        subtitle={t('Bütün şubelerin günlük özeti: net ciro, fiş, ortalama hesap, indirim, ikram, iptal ve iade; geçen haftanın aynı günüyle kıyas ve uyarılar.')}
        action={
          <Button component={RouterLink} to="/panel/raporlar/dosyalar" size="small">
            {t('E-postayla abone ol')}
          </Button>
        }
      />
      <Stack spacing={2}>
        <Stack direction="row" spacing={1} alignItems="center" role="group" aria-label={t('Süzgeçler')}>
          <IconButton aria-label={t('Önceki gün')} onClick={() => setDay(shiftDay(day, -1))}>
            <ChevronLeftIcon />
          </IconButton>
          <TextField size="small" type="date" label={t('Gün')} value={day} onChange={(e) => e.target.value && setDay(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
          <IconButton aria-label={t('Sonraki gün')} disabled={day >= todayLocal()} onClick={() => setDay(shiftDay(day, 1))}>
            <ChevronRightIcon />
          </IconButton>
          <Button startIcon={<PrintIcon />} onClick={() => window.print()}>
            {t('Yazdır')}
          </Button>
        </Stack>
        {r && (
          <Typography variant="body2" color="text.secondary">
            {fmtDate(r.day)} · {t('kıyas: {gun} (geçen haftanın aynı günü)', { gun: fmtDate(r.compareDay) })}
          </Typography>
        )}
        {r && (
          <Grid container spacing={2}>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Ağ net cirosu')} value={fmtMoney(r.totals.net)} change={fmtSignedPct(r.totals.change)} trend={r.totals.change === null ? 'neutral' : r.totals.change >= 0 ? 'good' : 'bad'} note={t('geçen haftanın aynı gününe göre')} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Fiş')} value={r.totals.receipts.toLocaleString(currentLocale())} note={t('Ortalama {tutar}', { tutar: fmtMoney(r.totals.avgBasket) })} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Uyarılı şube')} value={String(r.alertCount)} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Satışsız şube')} value={String(r.silentCount)} />
            </Grid>
          </Grid>
        )}
        {r && r.alertCount > 0 && <Alert severity="warning">{t('{n} şubede dikkat edilecek bir durum var: satış yok, ciro geçen haftanın %30\'undan fazla altında ya da iptal oranı yüksek.', { n: r.alertCount })}</Alert>}
        <ResponsiveTable
          label={t('Şube günlük özeti')}
          rows={rows}
          rowKey={(x) => x.branchId}
          loading={q.isPending}
          error={q.error}
          onRetry={() => void q.refetch()}
          empty={<EmptyState title={t('Şube yok')} text={t('Rapor şubeli işletmelerde, satış raporu izniyle açılır.')} />}
          card={(x) => ({
            title: `${x.rank}. ${x.branch}`,
            subtitle: x.business,
            amount: fmtMoney(x.net),
            amountLabel: t('Net ciro'),
            tone: x.alerts.length ? 'warning' : undefined,
            fields: [
              { label: t('Fiş'), value: String(x.receipts) },
              { label: t('Ort. hesap'), value: fmtMoney(x.avgBasket) },
              { label: t('Geçen hafta'), value: `${fmtMoney(x.prevNet)} (${fmtSignedPct(x.change)})` },
              { label: t('İptal / iade'), value: `${x.cancelledCount} / ${x.returnCount}` },
              { label: t('Ağ payı'), value: `%${x.share.toLocaleString(currentLocale())}` },
              x.alerts.length ? { label: t('Uyarı'), value: <Alerts r={x} /> } : null,
            ],
          })}
        >
          <TableContainer component={Card}>
            <Table size="small" aria-label={t('Şube günlük özeti')}>
              <TableHead>
                <TableRow>
                  <TableCell>#</TableCell>
                  <TableCell>{t('Şube')}</TableCell>
                  <TableCell align="right">{t('Net ciro')}</TableCell>
                  <TableCell align="right">{t('Pay')}</TableCell>
                  <TableCell align="right">{t('Fiş')}</TableCell>
                  <TableCell align="right">{t('Ort. hesap')}</TableCell>
                  <TableCell align="right">{t('İndirim')}</TableCell>
                  <TableCell align="right">{t('İkram')}</TableCell>
                  <TableCell align="right">{t('İptal|sayı')}</TableCell>
                  <TableCell align="right">{t('İade')}</TableCell>
                  <TableCell align="right">{t('Geçen hafta')}</TableCell>
                  <TableCell align="right">{t('Değişim')}</TableCell>
                  <TableCell>{t('Uyarı')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((x) => (
                  <TableRow key={x.branchId} hover>
                    <TableCell>{x.rank}</TableCell>
                    <TableCell>
                      {x.branch}
                      <Typography variant="caption" display="block" color="text.secondary">
                        {x.business}
                      </Typography>
                    </TableCell>
                    <TableCell align="right">{fmtMoney(x.net)}</TableCell>
                    <TableCell align="right">%{x.share.toLocaleString(currentLocale())}</TableCell>
                    <TableCell align="right">{x.receipts}</TableCell>
                    <TableCell align="right">{fmtMoney(x.avgBasket)}</TableCell>
                    <TableCell align="right">{fmtMoney(x.discount)}</TableCell>
                    <TableCell align="right">{fmtMoney(x.treat)}</TableCell>
                    <TableCell align="right">
                      {x.cancelledCount}
                      {x.cancelledCount ? ` · ${fmtMoney(x.cancelledTotal)}` : ''}
                    </TableCell>
                    <TableCell align="right">{x.returnCount}</TableCell>
                    <TableCell align="right">{fmtMoney(x.prevNet)}</TableCell>
                    <TableCell align="right" sx={{ color: x.change === null ? undefined : x.change < 0 ? 'error.main' : 'success.main' }}>
                      {fmtSignedPct(x.change)}
                    </TableCell>
                    <TableCell>
                      <Alerts r={x} />
                    </TableCell>
                  </TableRow>
                ))}
                {r && rows.length > 1 && (
                  <TableRow>
                    <TableCell />
                    <TableCell sx={{ fontWeight: 700 }}>{t('Toplam')}</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700 }}>
                      {fmtMoney(r.totals.net)}
                    </TableCell>
                    <TableCell />
                    <TableCell align="right">{r.totals.receipts}</TableCell>
                    <TableCell align="right">{fmtMoney(r.totals.avgBasket)}</TableCell>
                    <TableCell align="right">{fmtMoney(r.totals.discount)}</TableCell>
                    <TableCell align="right">{fmtMoney(r.totals.treat)}</TableCell>
                    <TableCell align="right">{r.totals.cancelledCount}</TableCell>
                    <TableCell align="right">{r.totals.returnCount}</TableCell>
                    <TableCell align="right">{fmtMoney(r.totals.prevNet)}</TableCell>
                    <TableCell align="right">{fmtSignedPct(r.totals.change)}</TableCell>
                    <TableCell />
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
        </ResponsiveTable>
      </Stack>
    </>
  );
}
