/**
 * Fişler sayfasının "İndirim raporu" sekmesi (37. aşama): dönemin toplam
 * indirimi, oran dilimleri, kişi, şube ve gün kırılımı. Bir satırdan o
 * indirimlerin fişlerine geçilir. İndirim türü adı ve kalem düzeyi indirim
 * 38. aşamada (kasadan gelen ek alanlarla) eklenecek.
 */
import DownloadIcon from '@mui/icons-material/Download';
import { Box, Button, Card, Grid, Link, Stack, Table, TableBody, TableCell, TableContainer, TableFooter, TableHead, TableRow } from '@mui/material';
import { type ReactNode, useState } from 'react';

import type { DiscountReport } from '../../api/types';
import { BarChart } from '../../components/charts/BarChart';
import { EmptyState, ErrorAlert, Loading } from '../../components/common';
import { SectionCard, StatTile } from '../../components/ui';
import { dsOf } from '../../design/ds';
import { saveBlob } from '../../lib/download';
import { fmtDate, fmtMoney, fmtPct } from '../../lib/format';
import { useDiscountReport } from '../../lib/queries';
import { type AlertExportTable, alertExportPath, discountsPath, type ReceiptFilters } from '../../lib/receipts';
import { useSession } from '../../lib/session';

const numeric = { fontVariantNumeric: 'tabular-nums' } as const;
const count = (n: number) => n.toLocaleString('tr-TR');
const compactMoney = new Intl.NumberFormat('tr-TR', { notation: 'compact', maximumFractionDigits: 1 });

type Update = (patch: Partial<ReceiptFilters>) => void;

export function ReceiptDiscounts({ filters, update, enabled }: { filters: ReceiptFilters; update: Update; enabled: boolean }) {
  const { api } = useSession();
  const report = useDiscountReport(discountsPath(filters), enabled);
  const [downloadError, setDownloadError] = useState<unknown>(null);
  const [downloading, setDownloading] = useState<AlertExportTable | null>(null);

  async function downloadCsv(table: AlertExportTable) {
    setDownloadError(null);
    setDownloading(table);
    try {
      const out = await api.download(alertExportPath(filters, table), `indirim_${table}_${filters.from}_${filters.to}.csv`);
      saveBlob(out.blob, out.filename);
    } catch (e) {
      setDownloadError(e);
    } finally {
      setDownloading(null);
    }
  }

  /** İndirimli fişlerin listesine geçiş (Fişler sekmesi). */
  const toReceipts = (patch: Partial<ReceiptFilters> = {}) => update({ tab: 'fisler', kind: 'DISCOUNTED', method: '', q: '', ...patch });
  const csvButton = (table: AlertExportTable, label: string) => (
    <Button size="small" variant="outlined" startIcon={<DownloadIcon />} onClick={() => void downloadCsv(table)} disabled={downloading !== null} aria-label={label}>
      CSV
    </Button>
  );

  const data = report.data;
  return (
    <>
      <ErrorAlert error={report.error} />
      <ErrorAlert error={downloadError} />
      {enabled && report.isPending && <Loading label="İndirim raporu yükleniyor" />}
      {data && (
        <Box sx={{ opacity: report.isPlaceholderData ? 0.6 : 1 }}>
          <Totals data={data} onHigh={() => update({ tab: 'supheli', alertKind: 'HIGH_DISCOUNT', review: 'ALL' })} onDiscounted={() => toReceipts()} />
          {data.totals.discountedReceipts === 0 ? (
            <EmptyState title="Bu aralıkta indirimli fiş yok" text="Kasada indirim yapılan tamamlanmış satış fişleri burada toplanır. Tarihleri ya da şube seçimini değiştirerek tekrar bakabilirsiniz." />
          ) : (
            <Stack spacing={2}>
              {data.days.length > 1 && (
                <Card sx={{ p: 2.5 }}>
                  <BarChart
                    title="Günlere göre indirim"
                    axis={(v) => `₺${compactMoney.format(v / 100)}`}
                    points={data.days.map((d) => ({
                      key: d.day,
                      label: d.day.slice(8),
                      value: d.discountTotal,
                      title: fmtDate(d.day),
                      detail: `${fmtMoney(d.discountTotal)} · ${count(d.receipts)} indirimli fiş`,
                    }))}
                  />
                </Card>
              )}
              <Grid container spacing={2}>
                <Grid size={{ xs: 12, lg: 5 }}>
                  <SectionCard title="İndirim oranına göre" subtitle="İndirimin, fişin indirimsiz tutarına oranı.">
                    <ReportTable
                      label="İndirim oranına göre"
                      head={['Oran dilimi', 'Fiş', 'İndirim', 'Pay', '']}
                      rows={data.bands.map((b) => ({
                        key: b.label,
                        cells: [b.label, count(b.receipts), fmtMoney(b.discountTotal), fmtPct(b.share), <ShareBar key="bar" share={b.share} />],
                      }))}
                    />
                  </SectionCard>
                </Grid>
                <Grid size={{ xs: 12, lg: 7 }}>
                  <SectionCard title="Personele göre" subtitle="Ada dokununca o kişinin indirimli fişleri açılır." action={csvButton('discount-staff', 'Personele göre indirim: CSV indir')}>
                    <ReportTable
                      label="Personele göre indirim"
                      head={['Personel', 'İndirimli fiş', 'İndirim', 'Ortalama oran', 'Pay']}
                      rows={data.staff.map((s) => ({
                        key: s.membershipId ?? `ad:${s.name ?? ''}`,
                        cells: [
                          s.membershipId ? <PickLink key="n" text={s.name ?? 'Belirtilmemiş'} onClick={() => toReceipts({ staffId: s.membershipId! })} /> : (s.name ?? 'Belirtilmemiş'),
                          count(s.receipts),
                          fmtMoney(s.discountTotal),
                          fmtPct(s.avgPct),
                          fmtPct(s.share),
                        ],
                      }))}
                    />
                  </SectionCard>
                </Grid>
                <Grid size={{ xs: 12, lg: 5 }}>
                  <SectionCard title="Şubeye göre" subtitle="Ada dokununca o şubenin indirimli fişleri açılır.">
                    <ReportTable
                      label="Şubeye göre indirim"
                      head={['Şube', 'İndirimli fiş', 'İndirim', 'Ortalama oran', 'Pay']}
                      rows={data.branches.map((b) => ({
                        key: b.branchId,
                        cells: [
                          <PickLink key="n" text={b.branchName} onClick={() => toReceipts({ branchId: b.branchId })} />,
                          count(b.receipts),
                          fmtMoney(b.discountTotal),
                          fmtPct(b.avgPct),
                          fmtPct(b.share),
                        ],
                      }))}
                    />
                  </SectionCard>
                </Grid>
                <Grid size={{ xs: 12, lg: 7 }}>
                  <SectionCard title="Günlere göre" subtitle="Güne dokununca o günün indirimli fişleri açılır." action={csvButton('discount-days', 'Günlere göre indirim: CSV indir')}>
                    <ReportTable
                      label="Günlere göre indirim"
                      head={['Gün', 'İndirimli fiş', 'İndirim']}
                      rows={data.days
                        .filter((d) => d.receipts > 0)
                        .map((d) => ({
                          key: d.day,
                          cells: [<PickLink key="n" text={fmtDate(d.day)} onClick={() => toReceipts({ from: d.day, to: d.day })} />, count(d.receipts), fmtMoney(d.discountTotal)],
                        }))}
                      foot={['Toplam', count(data.totals.discountedReceipts), fmtMoney(data.totals.discountTotal)]}
                    />
                  </SectionCard>
                </Grid>
              </Grid>
            </Stack>
          )}
        </Box>
      )}
    </>
  );
}

function Totals({ data, onHigh, onDiscounted }: { data: DiscountReport; onHigh(): void; onDiscounted(): void }) {
  const t = data.totals;
  return (
    <Grid container spacing={2} sx={{ mb: 2 }}>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile label="Toplam indirim" value={fmtMoney(t.discountTotal)} note={t.discountTotal ? `indirimsiz cironun ${fmtPct(t.discountRate)} kadarı` : 'indirim yok'} />
      </Grid>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile
          label="İndirimli fiş"
          value={count(t.discountedReceipts)}
          note={
            t.discountedReceipts ? (
              <>
                {count(t.receipts)} fişin {fmtPct(t.discountedShare)} kadarı · <PickLink text="fişleri aç" onClick={onDiscounted} />
              </>
            ) : (
              `${count(t.receipts)} fişte indirim yok`
            )
          }
        />
      </Grid>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile label="Ortalama indirim oranı" value={fmtPct(t.avgDiscountPct)} note="indirimli fişlerde" />
      </Grid>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile
          label="Yüksek indirim"
          value={count(t.highCount)}
          trend={t.highCount ? 'bad' : 'neutral'}
          note={t.highCount ? <PickLink text="şüpheli işlemlerde gör" onClick={onHigh} /> : 'kurala takılan fiş yok'}
        />
      </Grid>
    </Grid>
  );
}

function PickLink({ text, onClick }: { text: string; onClick(): void }) {
  return (
    <Link component="button" type="button" onClick={onClick} sx={{ textAlign: 'left', verticalAlign: 'baseline', fontSize: 'inherit' }}>
      {text}
    </Link>
  );
}

function ShareBar({ share }: { share: number }) {
  return (
    <Box aria-hidden sx={{ width: 96, height: 8, bgcolor: (t) => dsOf(t).accentSoft, borderRadius: 999, display: 'inline-block', verticalAlign: 'middle' }}>
      <Box sx={{ width: `${Math.max(0, Math.min(100, share))}%`, height: '100%', bgcolor: (t) => dsOf(t).series1, borderRadius: 999 }} />
    </Box>
  );
}

function ReportTable({ label, head, rows, foot }: { label: string; head: string[]; rows: { key: string; cells: ReactNode[] }[]; foot?: ReactNode[] }) {
  return (
    <TableContainer>
      <Table size="small" aria-label={label}>
        <TableHead>
          <TableRow>
            {head.map((h, i) => (
              <TableCell key={i} align={i === 0 ? 'left' : 'right'}>
                {h}
              </TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.key}>
              {r.cells.map((c, i) => (
                <TableCell key={i} align={i === 0 ? 'left' : 'right'} sx={i === 0 ? undefined : numeric}>
                  {c}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
        {foot && (
          <TableFooter>
            <TableRow>
              {foot.map((c, i) => (
                <TableCell key={i} align={i === 0 ? 'left' : 'right'} sx={{ fontWeight: 600, color: 'text.primary', ...(i === 0 ? {} : numeric) }}>
                  {c}
                </TableCell>
              ))}
            </TableRow>
          </TableFooter>
        )}
      </Table>
    </TableContainer>
  );
}
