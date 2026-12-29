/**
 * Franchise günlük raporu (k-merkez): bütün şubelerin bir günlük özeti tek
 * sayfada; geçen haftanın aynı günüyle kıyas ve uyarılar. Aynı özet e-posta
 * rapor aboneliğinde "Franchise günlük raporu" bölümüyle gönderilir.
 */
import DownloadIcon from '@mui/icons-material/Download';
import PrintIcon from '@mui/icons-material/Print';
import { Alert, Button, Card, Chip, Grid, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import { EmptyState, ErrorAlert, PageHeader } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { StatTile } from '../../../components/ui';
import { fmtDate, fmtMoney, fmtSignedPct } from '../../../lib/format';
import { saveBlob } from '../../../lib/download';
import { type DailyCurrencyTotal, type DailyPeriod, type DailyRow, franchiseDailyPath, useFranchiseDaily } from '../../../lib/franchiseOffice';
import { useSession } from '../../../lib/session';
import { currentLocale, t } from '../../../i18n';
import { DailyCities } from './DailyCities';
import { DailyPeriodPicker, periodOf } from './DailyPeriodPicker';

// Eski yanıtta birim alanı yoksa TL. Açıkça null ise ortak birim yoktur.
function amount(value: number | null, currency: string | null | undefined) {
  return value == null || currency === null ? '—' : fmtMoney(value, currency);
}

function currencySummary(part: DailyCurrencyTotal, previous: string) {
  const money = (value: number | null) => amount(value, part.currency);
  const fields = [
    [t('Fiş'), part.receipts.toLocaleString(currentLocale())],
    [t('Ort. hesap'), money(part.avgBasket)],
    [t('İndirim'), money(part.discount)],
    [t('İkram'), money(part.treat)],
    [t('İptal|sayı'), part.cancelledCount.toLocaleString(currentLocale())],
    [t('İade'), part.returnCount.toLocaleString(currentLocale())],
    [previous, money(part.prevNet)],
    [t('Değişim'), fmtSignedPct(part.change)],
  ];
  return (
    <Grid key={part.currency} size={{ xs: 12, md: 6 }}>
      <Card component="section" aria-label={part.currency} sx={{ p: 2, breakInside: 'avoid' }}>
        <Typography variant="subtitle2">{t('Ağ net cirosu')} · {part.currency}</Typography>
        <Typography variant="h6">{money(part.net)}</Typography>
        <Grid container spacing={1} sx={{ mt: 1 }}>
          {fields.map(([label, value]) => (
            <Grid key={label} size={{ xs: 6, sm: 3 }}>
              <Typography variant="caption" color="text.secondary">{label}</Typography>
              <Typography variant="body2">{value}</Typography>
            </Grid>
          ))}
        </Grid>
      </Card>
    </Grid>
  );
}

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

function ExcelButton({ period, disabled }: { period: DailyPeriod; disabled: boolean }) {
  const { api } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const file = await api.download(franchiseDailyPath(period, true), `gunluk-rapor-${'day' in period ? period.day : `${period.from}-${period.to}`}.xlsx`);
      saveBlob(file.blob, file.filename);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button startIcon={<DownloadIcon />} disabled={busy || disabled} onClick={() => void run()}>{t('Excel')}</Button>
      <ErrorAlert error={error} />
    </>
  );
}

export function FranchiseDailyPage() {
  const [params, setParams] = useSearchParams();
  const period = periodOf(params);
  const q = useFranchiseDaily(period);
  const r = q.data;
  // Eski sunucu aralığı tanımaz ve `cities` göndermez: yalnız tek gün gösterilir.
  const canRange = !!r?.cities;
  const ranged = canRange && 'from' in period;
  const setPeriod = (next: DailyPeriod) => setParams(new URLSearchParams('day' in next ? { gun: next.day } : { bas: next.from, bit: next.to }), { replace: true });
  const previous = ranged ? t('Önceki dönem') : t('Geçen hafta');
  const mixed = !!r?.currencyTotals?.length;
  // Aynı şubede farklı birimler varsa tutarları ayrı satırlarda göster.
  const rows = (r?.rows ?? []).flatMap((row) =>
    row.currencyTotals?.length ? row.currencyTotals.map((part, index) => ({ ...row, ...part, alerts: index === 0 ? row.alerts : [] })) : [row],
  );
  const share = (x: DailyRow) => x.currencyTotals?.length || x.currency === null ? '—' : `%${x.share.toLocaleString(currentLocale())}`;
  const branch = (x: DailyRow) => mixed || x.currencyTotals?.length ? `${x.branch} · ${x.currency ?? '—'}` : `${x.rank}. ${x.branch}`;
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
        <Stack className="no-print" direction="row" gap={1} flexWrap="wrap" alignItems="flex-start" role="group" aria-label={t('Süzgeçler')}>
          <DailyPeriodPicker period={!canRange && r ? { day: r.day } : period} canRange={canRange || 'from' in period} onChange={setPeriod} />
          {canRange && <ExcelButton key={franchiseDailyPath(period)} period={period} disabled={q.isFetching || !r.rows.length} />}
          <Button startIcon={<PrintIcon />} onClick={() => window.print()}>
            {t('Yazdır')}
          </Button>
        </Stack>
        {r && (
          <Typography variant="body2" color="text.secondary">
            {ranged && r.from && r.to && r.compareFrom && r.compareTo
              ? t('{bas} – {bit} ({n} gün) · kıyas: {bas2} – {bit2} (haftanın aynı günleri)', { bas: fmtDate(r.from), bit: fmtDate(r.to), n: r.days ?? 0, bas2: fmtDate(r.compareFrom), bit2: fmtDate(r.compareTo) })
              : <>{fmtDate(r.day)} · {t('kıyas: {gun} (geçen haftanın aynı günü)', { gun: fmtDate(r.compareDay) })}</>}
          </Typography>
        )}
        {r && (
          <Grid container spacing={2}>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Ağ net cirosu')} value={amount(r.totals.net, r.currency)} change={fmtSignedPct(r.totals.change)} trend={r.totals.change === null ? 'neutral' : r.totals.change >= 0 ? 'good' : 'bad'} note={ranged ? t('önceki döneme göre') : t('geçen haftanın aynı gününe göre')} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Fiş')} value={r.totals.receipts.toLocaleString(currentLocale())} note={t('Ortalama {tutar}', { tutar: amount(r.totals.avgBasket, r.currency) })} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Uyarılı şube')} value={String(r.alertCount)} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Satışsız şube')} value={String(r.silentCount)} />
            </Grid>
          </Grid>
        )}
        {mixed && <Grid container spacing={2}>{r.currencyTotals.map((part) => currencySummary(part, previous))}</Grid>}
        {r && r.alertCount > 0 && <Alert severity="warning">{ranged
          ? t('{n} şubede dikkat edilecek bir durum var: satış yok, ciro önceki dönemin çok altında ya da iptal oranı yüksek.', { n: r.alertCount })
          : t('{n} şubede dikkat edilecek bir durum var: satış yok, ciro geçen haftanın %30\'undan fazla altında ya da iptal oranı yüksek.', { n: r.alertCount })}</Alert>}
        {r?.cities && <DailyCities cities={r.cities} previous={previous} />}
        <ResponsiveTable
          label={t('Şube günlük özeti')}
          rows={rows}
          rowKey={(x) => `${x.branchId}:${x.currency}`}
          loading={q.isPending}
          error={q.error}
          onRetry={() => void q.refetch()}
          empty={<EmptyState title={t('Şube yok')} text={t('Rapor şubeli işletmelerde, satış raporu izniyle açılır.')} />}
          card={(x) => ({
            title: branch(x),
            subtitle: x.business,
            amount: amount(x.net, x.currency),
            amountLabel: t('Net ciro'),
            tone: x.alerts.length ? 'warning' : undefined,
            fields: [
              { label: t('Fiş'), value: String(x.receipts) },
              { label: t('Ort. hesap'), value: amount(x.avgBasket, x.currency) },
              { label: t('İndirim'), value: amount(x.discount, x.currency) },
              { label: t('İkram'), value: amount(x.treat, x.currency) },
              { label: previous, value: x.prevNet == null ? '—' : `${amount(x.prevNet, x.currency)} (${fmtSignedPct(x.change)})` },
              { label: t('İptal / iade'), value: `${x.cancelledCount} / ${x.returnCount}` },
              { label: mixed && x.currency ? `${t('Pay')} · ${x.currency}` : t('Ağ payı'), value: share(x) },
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
                  <TableCell align="right">{previous}</TableCell>
                  <TableCell align="right">{t('Değişim')}</TableCell>
                  <TableCell sx={{ minWidth: 180 }}>{t('Uyarı')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((x) => (
                  <TableRow key={`${x.branchId}:${x.currency}`} hover>
                    <TableCell sx={{ minWidth: 0 }}>{mixed ? '—' : x.rank}</TableCell>
                    <TableCell>
                      {mixed || x.currencyTotals?.length ? branch(x) : x.branch}
                      <Typography variant="caption" display="block" color="text.secondary">
                        {x.business}
                      </Typography>
                    </TableCell>
                    <TableCell align="right">{amount(x.net, x.currency)}</TableCell>
                    <TableCell align="right">{share(x)}</TableCell>
                    <TableCell align="right">{x.receipts}</TableCell>
                    <TableCell align="right">{amount(x.avgBasket, x.currency)}</TableCell>
                    <TableCell align="right">{amount(x.discount, x.currency)}</TableCell>
                    <TableCell align="right">{amount(x.treat, x.currency)}</TableCell>
                    <TableCell align="right">
                      {x.cancelledCount}
                      {x.cancelledCount ? ` · ${amount(x.cancelledTotal, x.currency)}` : ''}
                    </TableCell>
                    <TableCell align="right">{x.returnCount}</TableCell>
                    <TableCell align="right">{amount(x.prevNet, x.currency)}</TableCell>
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
                    <TableCell sx={{ minWidth: 0 }} />
                    <TableCell sx={{ fontWeight: 700 }}>{t('Toplam')}</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700 }}>
                      {amount(r.totals.net, r.currency)}
                    </TableCell>
                    <TableCell />
                    <TableCell align="right">{r.totals.receipts}</TableCell>
                    <TableCell align="right">{amount(r.totals.avgBasket, r.currency)}</TableCell>
                    <TableCell align="right">{amount(r.totals.discount, r.currency)}</TableCell>
                    <TableCell align="right">{amount(r.totals.treat, r.currency)}</TableCell>
                    <TableCell align="right">{r.totals.cancelledCount}</TableCell>
                    <TableCell align="right">{r.totals.returnCount}</TableCell>
                    <TableCell align="right">{amount(r.totals.prevNet, r.currency)}</TableCell>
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
