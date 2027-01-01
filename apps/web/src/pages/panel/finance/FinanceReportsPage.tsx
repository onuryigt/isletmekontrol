/**
 * Gider ve kasa raporları: günlük işletme özeti (gün ve şube kırılımı),
 * gider grafiği, kasa kapanışında girilen giderler ve tahmini kâr.
 * Stok modülü açıksa günlük özette onaylı zayi kayıtlarının maliyeti (fire)
 * de görünür; kapalıysa sütun gizlenir ve bir not düşülür (57. aşama).
 */
import {
  Alert,
  Box,
  Button,
  Card,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Grid,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Tabs,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { StackedTable } from '../../../components/table/StackedTable';
import { Fragment, lazy, Suspense, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import { ReportComparison } from '../sales-reports/ReportComparison';
import { BarChart } from '../../../components/charts/BarChart';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { SectionCard, StatTile, StatusBadge } from '../../../components/ui';
import {
  type ClosingExpensesReport,
  CLOSING_STATUS_BADGE,
  closingPath,
  type DailyDayReport,
  type DailyReport,
  diffLabel,
  type ExpenseChartReport,
  type FinanceBucket,
  financeQs,
  type ProfitReport,
  type SourceChange,
  useFinanceReport,
} from '../../../lib/finance';
import { fmtDate, fmtMoney, fmtMoneyWhole, fmtPct } from '../../../lib/format';
import { LEDGER_READERS, useInvoiceSummary } from '../../../lib/ledger';
import { canAny } from '../../../lib/permissions';
import { fmtQty, STOCK_WASTE_READERS } from '../../../lib/stock';
import { useAccess } from '../../../lib/session';
import { ExportButtons, FilterBar, filterOf, Money, useFinanceScope, useRange } from './common';
import { t as translate, tx, signMark, withSign } from '../../../i18n';

import { BreakEvenCard } from './BreakEvenCard';
import { ProfitBranches } from './ProfitBranches';
/** Pencere ancak basınca yüklenir. */
const ProfitWhyDialog = lazy(() => import('./ProfitWhyDialog').then((m) => ({ default: m.ProfitWhyDialog })));

type TabKey = 'daily' | 'expenses' | 'closing' | 'profit';

const pct = (v: number | null | undefined) => (v === null || v === undefined ? '–' : fmtPct(v));
const num = { whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' } as const;

const CLOSING_LABEL: Record<string, string> = { NOT_ENTERED: tx('Girilmedi'), DRAFT: tx('Taslak'), SUBMITTED: tx('Onay bekliyor'), APPROVED: tx('Onaylandı'), REOPENED: tx('Yeniden açıldı') };

function DayDetail({ branchId, day, onClose }: { branchId: string; day: string; onClose(): void }) {
  const q = useFinanceReport<DailyDayReport>('daily/day', { branchId, businessDate: day });
  const d = q.data;
  const canSeeWastes = canAny(useAccess().data, STOCK_WASTE_READERS);
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{d ? `${d.branchName}, ${fmtDate(d.businessDate)}` : translate('Gün ayrıntısı')}</DialogTitle>
      <DialogContent>
        {q.isPending && <Loading />}
        <ErrorAlert error={q.error} />
        {d && (
          <Stack spacing={2}>
            <SectionCard title={translate('Ciro: {tutar}', { tutar: d.revenue.net === null ? translate('veri yok') : fmtMoney(d.revenue.net) })} subtitle={`${d.revenue.sourceLabel}${d.revenue.receipts ? translate(' · {receipts} fiş', { receipts: d.revenue.receipts }) : ''}`} padding={2}>
              {d.revenue.manualIgnored && (
                <Alert severity="info" sx={{ mb: 1 }}>
                  {translate('Bu gün için elle ciro da girilmiş; kasa verisi olduğu için sayılmadı.')}
                </Alert>
              )}
              {d.revenue.lines.map((l) => (
                <Stack key={l.lineId} direction="row" justifyContent="space-between" sx={{ py: 0.25 }}>
                  <Typography variant="body2">{l.name}</Typography>
                  <Typography variant="body2" sx={num}>
                    {fmtMoney(l.amount)}
                  </Typography>
                </Stack>
              ))}
              {d.revenue.unallocated !== 0 && (
                <Stack direction="row" justifyContent="space-between" sx={{ py: 0.25 }}>
                  <Typography variant="body2" color="text.secondary">
                    {translate('Kaleme bağlanamayan')}
                  </Typography>
                  <Typography variant="body2" sx={num}>
                    {fmtMoney(d.revenue.unallocated)}
                  </Typography>
                </Stack>
              )}
              {d.revenue.lines.length === 0 && <Typography color="text.secondary">{translate('Bu gün için ciro verisi yok.')}</Typography>}
            </SectionCard>
            <SectionCard title={translate('Giderler: {tutar}', { tutar: fmtMoney(d.expenseTotal) })} padding={2}>
              {d.expenses.length === 0 && <Typography color="text.secondary">{translate('Bu gün gider girilmemiş.')}</Typography>}
              {d.expenses.map((e) => (
                <Stack key={e.id} direction="row" justifyContent="space-between" spacing={2} sx={{ py: 0.5 }}>
                  <div>
                    <Typography variant="body2">{e.description || e.categoryName}</Typography>
                    <Typography variant="caption" color="text.secondary">
                      {[e.categoryName, e.supplierName, e.paymentMethodLabel, e.sourceLabel].filter(Boolean).join(' · ')}
                    </Typography>
                  </div>
                  <Typography variant="body2" sx={num}>
                    {fmtMoney(e.amount)}
                  </Typography>
                </Stack>
              ))}
            </SectionCard>
            {d.otherPayments.length > 0 && (
              <SectionCard title={translate('Diğer ödemeler ve tahsilatlar')} padding={2}>
                {d.otherPayments.map((o) => (
                  <Stack key={o.id} direction="row" justifyContent="space-between" spacing={2} sx={{ py: 0.25 }}>
                    <Typography variant="body2">
                      {o.description} ({o.directionLabel}
                      {o.status === 'APPROVED' ? '' : o.status === 'PENDING' ? `, ${translate('onay bekliyor')}` : `, ${translate('reddedildi')}`})
                    </Typography>
                    <Typography variant="body2" sx={num}>
                      {fmtMoney(o.amount)}
                    </Typography>
                  </Stack>
                ))}
              </SectionCard>
            )}
            {d.waste && (
              <SectionCard title={translate('Fire: {tutar}', { tutar: fmtMoney(d.waste.total) })} subtitle={d.waste.unpriced ? translate('{unpriced} kaydın alış fiyatı bilinmiyor', { unpriced: d.waste.unpriced }) : translate('Onaylı zayi kayıtları, kayıttaki maliyetle')} padding={2}>
                {d.waste.items.length === 0 && <Typography color="text.secondary">{translate('Bu gün zayi kaydı yok.')}</Typography>}
                {d.waste.items.map((w) => (
                  <Stack key={w.id} direction="row" justifyContent="space-between" spacing={2} sx={{ py: 0.5 }}>
                    <div>
                      <Typography variant="body2">
                        {w.productName} · {fmtQty(w.quantity)} {w.unit}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {[w.reasonName, w.warehouseName, w.createdByName, w.note].filter(Boolean).join(' · ')}
                      </Typography>
                    </div>
                    <Typography variant="body2" sx={num}>
                      {w.costAmount === null ? translate('fiyat yok') : fmtMoney(w.costAmount)}
                    </Typography>
                  </Stack>
                ))}
                {d.waste.items.length > 0 && canSeeWastes && (
                  <Button component={RouterLink} to={`/panel/stok/zayi?bas=${d.businessDate}&bit=${d.businessDate}&sube=${d.branchId}`} size="small" sx={{ mt: 1 }}>
                    {translate('Zayi kayıtlarını aç')}
                  </Button>
                )}
              </SectionCard>
            )}
            <SectionCard title={translate('Kasa kapanışı')} padding={2}>
              {d.closing ? (
                <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
                  <StatusBadge status={CLOSING_STATUS_BADGE[d.closing.status]} label={d.closing.statusLabel} />
                  <Typography variant="body2">
                    {translate('Beyan')}{' '}{fmtMoney(d.closing.declaredTotal)} · {d.closing.totalDiff === null ? d.closing.verdictLabel : diffLabel(d.closing.totalDiff, fmtMoney)}
                  </Typography>
                  {(!!d.closing.undeclaredTotal || !!d.closing.carriedCollections?.total) && (
                    <Typography variant="body2" color="text.secondary">
                      {[
                        !!d.closing.undeclaredTotal && `${translate('Beyanın sayılmayan kısmı')} ${fmtMoney(d.closing.undeclaredTotal)}`,
                        d.closing.systemTotal != null && `${translate('Sistem')} ${fmtMoney(d.closing.systemTotal)}`,
                        !!d.closing.carriedCollections?.total && `${translate('Günler arası adisyon tahsilatı')} ${fmtMoney(d.closing.carriedCollections.total)}`,
                      ].filter(Boolean).join(' · ')}
                    </Typography>
                  )}
                </Stack>
              ) : (
                <Typography color="text.secondary">{translate('Bu gün için kasa kapanışı girilmedi.')}</Typography>
              )}
            </SectionCard>
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button component={RouterLink} to={closingPath(branchId, day)}>
          {translate('Kasa kapanışını aç')}
        </Button>
        <Button onClick={onClose}>{translate('Kapat')}</Button>
      </DialogActions>
    </Dialog>
  );
}

/**
 * Cari durum: onaylı faturalardan doğan toplam borç ve alacak. Tarih
 * aralığından bağımsızdır; bugünkü açık tutarı gösterir.
 */
function LedgerBand({ branchId }: { branchId: string }) {
  const access = useAccess().data;
  const allowed = canAny(access, LEDGER_READERS);
  const q = useInvoiceSummary({ branchId }, allowed);
  const d = q.data;
  if (!allowed || !d) return null;
  return (
    <Box sx={{ mb: 2 }}>
    <SectionCard
      title={translate('Cari durum')}
      action={
        <Button component={RouterLink} to="/panel/finans/faturalar" size="small">
          {translate('Faturalara git')}
        </Button>
      }
    >
      <Grid container spacing={2} role="group" aria-label={translate('Cari durum')}>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={translate('Tedarikçilere borç')} value={fmtMoney(d.payable)} note={d.overduePayable.count ? translate('{tutar} gecikmiş', { tutar: fmtMoney(d.overduePayable.amount) }) : translate('Geciken yok')} trend={d.overduePayable.count ? 'bad' : 'neutral'} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={translate('Müşterilerden alacak')} value={fmtMoney(d.receivable)} note={d.overdueReceivable.count ? translate('{tutar} gecikmiş', { tutar: fmtMoney(d.overdueReceivable.amount) }) : translate('Geciken yok')} trend={d.overdueReceivable.count ? 'bad' : 'neutral'} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={translate('{dueSoonDays} gün içinde ödenecek', { dueSoonDays: d.dueSoonDays })} value={fmtMoney(d.soonPayable.amount)} note={translate('{n} belge', { n: d.soonPayable.count })} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={translate('Onay bekleyen belge')} value={String(d.awaitingApproval)} />
        </Grid>
      </Grid>
    </SectionCard>
    </Box>
  );
}

function Daily({ params }: { params: Record<string, string> }) {
  const q = useFinanceReport<DailyReport>('daily', params);
  const [openDay, setOpenDay] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ branchId: string; day: string } | null>(null);
  const d = q.data;
  const waste = !!d?.wasteIncluded;
  const branchName = new Map((d?.branches ?? []).map((b) => [b.id, b.name]));
  return (
    <>
      {q.isPending && <Loading />}
      <ErrorAlert error={q.error} />
      {d && (
        <>
          <Grid container spacing={2} columns={waste ? 15 : 12} sx={{ mb: 2 }}>
            <Grid size={{ xs: waste ? 7.5 : 6, md: 3 }}>
              <StatTile label={translate('Ciro')} value={fmtMoney(d.total.revenue)} />
            </Grid>
            <Grid size={{ xs: waste ? 7.5 : 6, md: 3 }}>
              <StatTile label={translate('Gider')} value={fmtMoney(d.total.expenses)} note={d.total.expenseRatioPct !== null ? translate('Cironun {oran} kadarı', { oran: fmtPct(d.total.expenseRatioPct) }) : undefined} />
            </Grid>
            <Grid size={{ xs: waste ? 7.5 : 6, md: 3 }}>
              <StatTile label={translate('Ciro − gider')} value={fmtMoney(d.total.net)} trend={d.total.net < 0 ? 'bad' : 'neutral'} />
            </Grid>
            <Grid size={{ xs: waste ? 7.5 : 6, md: 3 }}>
              <StatTile label={translate('Kasa farkı')} value={diffLabel(d.total.diff, fmtMoney)} trend={d.total.diff ? 'bad' : 'neutral'} />
            </Grid>
            {waste && (
              <Grid size={{ xs: 15, md: 3 }}>
                <StatTile
                  label={translate('Fire maliyeti')}
                  value={fmtMoney(d.total.wasteCost ?? 0)}
                  note={[translate('{wasteCount} zayi kaydı', { wasteCount: d.total.wasteCount }), d.total.wasteRatioPct !== null ? translate('cironun {oran} kadarı', { oran: fmtPct(d.total.wasteRatioPct) }) : null].filter(Boolean).join(' · ')}
                  trend={d.total.wasteCost ? 'bad' : 'neutral'}
                />
              </Grid>
            )}
          </Grid>
          <Stack direction="row" justifyContent="space-between" alignItems="center" useFlexGap flexWrap="wrap" spacing={1} sx={{ mb: 1 }}>
            <Typography variant="body2" color="text.secondary">
              {waste
                ? translate('Fire maliyeti onaylı zayi kayıtlarından gelir. Alış zaten gider olarak sayıldığı için ciro − giderden ayrıca düşülmez.') + (d.total.wasteUnpriced ? ' ' + translate('Alış fiyatı bilinmeyen {n} kayıt tutarsız sayıldı.', { n: d.total.wasteUnpriced }) : '')
                : translate('Fire maliyeti gösterilmiyor: stok modülü kapalı.')}
            </Typography>
            <ExportButtons path={`/finance/reports/daily/export${financeQs(params)}`} name="gunluk-ozet" disabled={d.days.length === 0} />
          </Stack>

          {d.byBranch.length > 1 && (
            <StackedTable component={Card} sx={{ mb: 2 }}>
              <Table size="small" aria-label={translate('Şube karşılaştırması')}>
                <TableHead>
                  <TableRow>
                    <TableCell>{translate('Şube')}</TableCell>
                    <TableCell align="right">{translate('Ciro')}</TableCell>
                    <TableCell align="right">{translate('Gider')}</TableCell>
                    <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                      {translate('Gider oranı')}
                    </TableCell>
                    <TableCell align="right">{translate('Ciro − gider')}</TableCell>
                    {waste && (
                      <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                        {translate('Fire')}
                      </TableCell>
                    )}
                    <TableCell align="right" sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                      {translate('Kasa farkı')}
                    </TableCell>
                    <TableCell align="right" sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                      {translate('Kapanış girilen gün')}
                    </TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {d.byBranch.map((b) => (
                    <TableRow key={b.branchId}>
                      <TableCell>
                        {b.branchName}
                        {b.manualDays > 0 && (
                          <Typography variant="caption" color="text.secondary" component="div">
                            {translate('{n} gün elle ciro', { n: b.manualDays })}
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell align="right" sx={num}>
                        {fmtMoney(b.revenue)}
                      </TableCell>
                      <TableCell align="right" sx={num}>
                        {fmtMoney(b.expenses)}
                      </TableCell>
                      <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                        {pct(b.expenseRatioPct)}
                      </TableCell>
                      <TableCell align="right" sx={num}>
                        {fmtMoney(b.net)}
                      </TableCell>
                      {waste && (
                        <TableCell align="right" sx={{ ...num, display: { xs: 'none', sm: 'table-cell' } }}>
                          {fmtMoney(b.wasteCost ?? 0)}
                          {b.wasteRatioPct !== null && b.wasteCost ? (
                            <Typography variant="caption" color="text.secondary" component="div">
                              {fmtPct(b.wasteRatioPct)}
                            </Typography>
                          ) : null}
                        </TableCell>
                      )}
                      <TableCell align="right" sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                        {diffLabel(b.diff, fmtMoney)}
                      </TableCell>
                      <TableCell align="right" sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                        {b.closingsEntered}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </StackedTable>
          )}

          {d.days.length === 0 ? (
            <EmptyState title={translate('Bu aralıkta gün yok')} text={translate('Tarih aralığını değiştirin.')} />
          ) : (
            <StackedTable component={Card}>
              <Table size="small" aria-label={translate('Günlük işletme özeti')}>
                <TableHead>
                  <TableRow>
                    <TableCell>{translate('Gün')}</TableCell>
                    <TableCell align="right">{translate('Ciro')}</TableCell>
                    <TableCell align="right">{translate('Gider')}</TableCell>
                    <TableCell align="right">{translate('Ciro − gider')}</TableCell>
                    {waste && (
                      <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                        {translate('Fire')}
                      </TableCell>
                    )}
                    <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                      {translate('Kasa farkı')}
                    </TableCell>
                    <TableCell />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {d.days.map((day) => (
                    <Fragment key={day.date}>
                      <TableRow hover>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>
                          {fmtDate(day.date)}
                          {day.revenueSources.includes('MANUAL') && (
                            <Typography variant="caption" color="text.secondary" component="div">
                              {translate('elle ciro')}
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell align="right" sx={num}>
                          {day.hasRevenue ? fmtMoney(day.revenue) : '–'}
                        </TableCell>
                        <TableCell align="right" sx={num}>
                          {fmtMoney(day.expenses)}
                        </TableCell>
                        <TableCell align="right" sx={num}>
                          {fmtMoney(day.net)}
                        </TableCell>
                        {waste && (
                          <TableCell align="right" sx={{ ...num, display: { xs: 'none', sm: 'table-cell' } }}>
                            {day.wasteCount ? fmtMoney(day.wasteCost ?? 0) : '–'}
                          </TableCell>
                        )}
                        <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                          {diffLabel(day.diff, fmtMoney)}
                        </TableCell>
                        <TableCell align="right">
                          <Button size="small" onClick={() => setOpenDay(openDay === day.date ? null : day.date)} aria-expanded={openDay === day.date} aria-label={translate('{tarih} şube kırılımı', { tarih: fmtDate(day.date) })}>
                            {openDay === day.date ? translate('Gizle') : translate('Şubeler')}
                          </Button>
                        </TableCell>
                      </TableRow>
                      {openDay === day.date &&
                        day.branches.map((b) => (
                          <TableRow key={`${day.date}|${b.branchId}`} data-satir="ayrinti">
                            <TableCell sx={{ pl: 4 }}>
                              {branchName.get(b.branchId) ?? translate('Şube')}
                              <Typography variant="caption" color="text.secondary" component="div">
                                {d.sourceLabels[b.revenueSource] ?? b.revenueSource}
                                {b.manualIgnored ? translate(' · elle ciro sayılmadı') : ''}
                              </Typography>
                            </TableCell>
                            <TableCell align="right" sx={num}>
                              <Money v={b.revenue} />
                            </TableCell>
                            <TableCell align="right" sx={num}>
                              {fmtMoney(b.expenses)}
                            </TableCell>
                            <TableCell align="right" sx={num}>
                              {fmtMoney(b.net)}
                            </TableCell>
                            {waste && (
                              <TableCell align="right" sx={{ ...num, display: { xs: 'none', sm: 'table-cell' } }}>
                                {b.wasteCount ? fmtMoney(b.wasteCost ?? 0) : '–'}
                              </TableCell>
                            )}
                            <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                              <StatusBadge status={CLOSING_STATUS_BADGE[b.closingStatus]} label={b.diff !== null ? diffLabel(b.diff, fmtMoney) : (CLOSING_LABEL[b.closingStatus] ? translate(CLOSING_LABEL[b.closingStatus]) : b.closingStatus)} />
                            </TableCell>
                            <TableCell align="right">
                              <Button size="small" onClick={() => setDetail({ branchId: b.branchId, day: day.date })} aria-label={translate('{sube} {tarih} ayrıntısı', { sube: branchName.get(b.branchId) ?? translate('Şube'), tarih: fmtDate(day.date) })}>
                                {translate('Ayrıntı')}
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))}
                    </Fragment>
                  ))}
                </TableBody>
              </Table>
            </StackedTable>
          )}
        </>
      )}
      {detail && <DayDetail branchId={detail.branchId} day={detail.day} onClose={() => setDetail(null)} />}
    </>
  );
}

const BUCKETS: { value: FinanceBucket; label: string }[] = [
  { value: 'day', label: tx('Gün') },
  { value: 'week', label: tx('Hafta') },
  { value: 'month', label: tx('Ay') },
  { value: 'year', label: tx('Yıl') },
];

function GroupToggle({ value, onChange, options = BUCKETS }: { value: FinanceBucket; onChange(v: FinanceBucket): void; options?: typeof BUCKETS }) {
  return (
    <ToggleButtonGroup size="small" exclusive value={value} onChange={(_, v: FinanceBucket | null) => v && onChange(v)} aria-label={translate('Dönem')}>
      {options.map((b) => (
        <ToggleButton key={b.value} value={b.value}>
          {translate(b.label)}
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  );
}

function ExpenseChart({ params }: { params: Record<string, string> }) {
  const [bucket, setGroupBy] = useState<FinanceBucket>('day');
  const monthly = Date.parse(params.to) - Date.parse(params.from) >= 366 * 86_400_000;
  const groupBy = monthly ? 'month' : bucket;
  const full = { ...params, groupBy };
  const allowed = canAny(useAccess().data, ['FINANCE_VIEW']);
  const q = useFinanceReport<ExpenseChartReport>('expenses', full, allowed);
  const d = q.data;
  return (
    <>
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mb: 2 }}>
        <GroupToggle value={groupBy} onChange={setGroupBy} options={monthly ? BUCKETS.filter(b => b.value === 'month') : BUCKETS} />
        {allowed && d && !q.isError && (
          <ExportButtons path={`/finance/reports/expenses/export${financeQs(full)}`} name={`gelir-gider-${params.from}_${params.to}`} disabled={q.isFetching} />
        )}
      </Stack>
      {q.isPending && <Loading />}
      <ErrorAlert error={q.error} />
      {d && (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={translate('Toplam gider')} value={fmtMoney(d.total.amount)} note={d.total.ratioPct !== null ? translate('Cironun {oran} kadarı', { oran: fmtPct(d.total.ratioPct) }) : undefined} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={d.sourceLabels.manual ?? translate('Elle girilen')} value={fmtMoney(d.total.manual)} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={d.sourceLabels.recurring ?? translate('Sabit maliyet')} value={fmtMoney(d.total.recurring)} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={d.sourceLabels.closing ?? translate('Kasa kapanışı')} value={fmtMoney(d.total.closing)} />
            </Grid>
            {!!d.total.invoice && (
              <Grid size={{ xs: 6, md: 3 }}>
                <StatTile label={d.sourceLabels.invoice ?? translate('Onaylı faturadan')} value={fmtMoney(d.total.invoice)} />
              </Grid>
            )}
          </Grid>
          {d.buckets.some(b => b.revenue === null) && <Typography variant="body2">{translate('Ciro kaydı olmayan dönemlerde gelir serisi boş bırakılır.')}</Typography>}
          {d.buckets.some(b => b.revenue !== null) && <ReportComparison title={translate('Gelir ve gider')} kind="money"
            labels={d.buckets.map(b => b.label)} series={[
              { name: 'Ciro', values: d.buckets.map(b => b.revenue ?? Number.NaN) },
              { name: 'Gider', values: d.buckets.map(b => b.total) },
            ]}/>}
          {d.revenueSources && d.revenueSourceLabels && (d.revenueSources.till + d.revenueSources.manual + d.revenueSources.collection) !== 0 && (
            <>
              <ReportComparison title={translate('Gelir kaynağına göre')} kind="money" stacked
                labels={d.buckets.map(b => b.label)} series={[
                  { name: d.revenueSourceLabels.till, values: d.buckets.map(b => b.revenueBySource?.till ?? 0) },
                  { name: d.revenueSourceLabels.manual, values: d.buckets.map(b => b.revenueBySource?.manual ?? 0) },
                  { name: d.revenueSourceLabels.collection, values: d.buckets.map(b => b.revenueBySource?.collection ?? 0) },
                ]}/>
              {d.revenueSourceChanges && d.previousRange && <RevenueSourceChangeTable d={d} />}
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                {translate('Ciro bir gün için tek kaynaktan sayılır: satış ekranı verisi varsa o, yoksa elle girilen ciro. Cari tahsilatı (onaylı tahsilat belgeleri) ciroya eklenmez; cariye yazılan satışın sonradan kasaya giren kısmını ayrı katman olarak gösterir. Sistemde müşteriye abonelik satışı olmadığı için abonelik katmanı yoktur.')}
              </Typography>
            </>
          )}
          {d.total.amount === 0 ? (
            <EmptyState title={translate('Bu aralıkta gider yok')} text={translate('Tarih aralığını ya da şubeyi değiştirin.')} />
          ) : (
            <>
              <SectionCard>
                <BarChart
                  title={translate('Döneme göre toplam gider')}
                  axis={(v) => fmtMoneyWhole(v)}
                  points={d.buckets.map((b) => ({
                    key: b.key,
                    label: b.label,
                    value: b.total,
                    title: b.label,
                    detail: `${fmtMoney(b.total)}${b.ratioPct !== null ? translate(' · cironun {oran} kadarı', { oran: fmtPct(b.ratioPct) }) : ''}`,
                  }))}
                />
              </SectionCard>
              <StackedTable component={Card} sx={{ mt: 2 }}>
                <Table size="small" aria-label={translate('Kategoriye göre gider')}>
                  <TableHead>
                    <TableRow>
                      <TableCell>{translate('Kategori')}</TableCell>
                      <TableCell align="right">{translate('Tutar')}</TableCell>
                      <TableCell align="right">{translate('Pay')}</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {d.categories.map((c) => (
                      <TableRow key={c.categoryId}>
                        <TableCell>{c.name}</TableCell>
                        <TableCell align="right" sx={num}>
                          {fmtMoney(c.total)}
                        </TableCell>
                        <TableCell align="right">{fmtPct(c.sharePct)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </StackedTable>
              <StackedTable component={Card} sx={{ mt: 2 }}>
                <Table size="small" aria-label={translate('Döneme göre gider')}>
                  <TableHead>
                    <TableRow>
                      <TableCell>{translate('Dönem')}</TableCell>
                      <TableCell align="right">{translate('Gider')}</TableCell>
                      <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                        {translate('Ciro')}
                      </TableCell>
                      <TableCell align="right">{translate('Oran')}</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {d.buckets
                      .filter((b) => b.total > 0 || (b.revenue ?? 0) > 0)
                      .map((b) => (
                        <TableRow key={b.key}>
                          <TableCell>{b.label}</TableCell>
                          <TableCell align="right" sx={num}>
                            {fmtMoney(b.total)}
                          </TableCell>
                          <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                            <Money v={b.revenue} />
                          </TableCell>
                          <TableCell align="right">{pct(b.ratioPct)}</TableCell>
                        </TableRow>
                      ))}
                  </TableBody>
                </Table>
              </StackedTable>
            </>
          )}
        </>
      )}
    </>
  );
}

function ClosingExpenses({ params }: { params: Record<string, string> }) {
  const q = useFinanceReport<ClosingExpensesReport>('closing-expenses', params);
  const d = q.data;
  const [by, setBy] = useState<'category' | 'description'>('category');
  return (
    <>
      {q.isPending && <Loading />}
      <ErrorAlert error={q.error} />
      {d && (
        <>
          <Stack direction="row" justifyContent="space-between" alignItems="center" useFlexGap flexWrap="wrap" spacing={1} sx={{ mb: 2 }}>
            <Typography>
              {translate('Kasadan ödenen toplam:')} <strong>{fmtMoney(d.total.amount)}</strong> ({translate('{n} kayıt', { n: d.total.count })})
            </Typography>
            <ExportButtons path={`/finance/reports/closing-expenses/export${financeQs(params)}`} name="kasa-kapanis-giderleri" disabled={d.items.length === 0} />
          </Stack>
          {!!d.byClosing?.length && (
            <StackedTable component={Card} sx={{ mb: 2 }}>
              <Table size="small" aria-label={translate('Kasa günleri: gider, açık ve fazla')}>
                <TableHead>
                  <TableRow>
                    <TableCell>{translate('Gün')}</TableCell>
                    <TableCell>{translate('Şube')}</TableCell>
                    <TableCell align="right">{translate('Kasa gideri')}</TableCell>
                    <TableCell align="right">{translate('Kasa açığı')}</TableCell>
                    <TableCell align="right">{translate('Kasa fazlası')}</TableCell>
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{translate('Kapanış')}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {d.byClosing.map((c) => (
                    <TableRow key={`${c.branchId}-${c.businessDate}`}>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(c.businessDate)}</TableCell>
                      <TableCell>{c.branchName}</TableCell>
                      <TableCell align="right" sx={num}>{fmtMoney(c.expenses)}</TableCell>
                      <TableCell align="right" sx={{ ...num, color: c.shortage ? 'error.main' : undefined }}>{c.diff === null ? '—' : c.shortage ? fmtMoney(c.shortage) : '–'}</TableCell>
                      <TableCell align="right" sx={{ ...num, color: c.surplus ? 'warning.main' : undefined }}>{c.diff === null ? '—' : c.surplus ? fmtMoney(c.surplus) : '–'}</TableCell>
                      <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                        <StatusBadge status={CLOSING_STATUS_BADGE[c.closingStatus]} label={c.verdictLabel ? `${c.closingStatusLabel} · ${c.verdictLabel}` : c.closingStatusLabel} />
                      </TableCell>
                    </TableRow>
                  ))}
                  <TableRow data-satir="toplam">
                    <TableCell colSpan={2}><strong>{translate('Toplam')}</strong></TableCell>
                    <TableCell align="right" sx={num}><strong>{fmtMoney(d.total.amount)}</strong></TableCell>
                    <TableCell align="right" sx={num}><strong>{fmtMoney(d.total.shortage ?? 0)}</strong></TableCell>
                    <TableCell align="right" sx={num}><strong>{fmtMoney(d.total.surplus ?? 0)}</strong></TableCell>
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }} />
                  </TableRow>
                </TableBody>
              </Table>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', px: 2, py: 1 }}>
                {translate('Açık/fazla: kapanış beyanı − sistem (gün raporundaki kasa farkıyla aynı). Kapanışı gönderilmemiş günde "—".')}
              </Typography>
            </StackedTable>
          )}
          {d.items.length === 0 ? (
            <EmptyState title={translate('Bu aralıkta kasadan ödenen gider yok')} text={translate('Kasa kapanışı formunda eklenen ve ödeme şekli kasadan olan giderler burada listelenir.')} />
          ) : (
            <>
              <Tabs value={by} onChange={(_, v: 'category' | 'description') => setBy(v)} aria-label={translate('Gider dağılımı')} sx={{ mb: 1 }}>
                <Tab value="category" label={translate('Kategoriye göre')} />
                <Tab value="description" label={translate('Açıklamaya göre')} />
              </Tabs>
              <SectionCard title={by === 'category' ? translate('Kategoriye göre') : translate('Açıklamaya göre')}>
                {(by === 'category' ? d.byCategory.map((c) => ({ ...c, note: '' })) : (d.byDescription ?? []).map((c) => ({ ...c, note: c.categories.join(', ') }))).map((c) => (
                  <Stack key={c.name} direction="row" justifyContent="space-between" sx={{ py: 0.25 }}>
                    <Typography variant="body2">
                      {c.name} ({c.count})
                      {c.note && (
                        <Typography variant="caption" color="text.secondary" component="span" sx={{ ml: 1 }}>
                          {c.note}
                        </Typography>
                      )}
                    </Typography>
                    <Typography variant="body2" sx={num}>
                      {fmtMoney(c.amount)}
                    </Typography>
                  </Stack>
                ))}
              </SectionCard>
              <StackedTable component={Card} sx={{ mt: 2 }}>
                <Table size="small" aria-label={translate('Kasa kapanış giderleri')}>
                  <TableHead>
                    <TableRow>
                      <TableCell>{translate('Gün')}</TableCell>
                      <TableCell>{translate('Şube')}</TableCell>
                      <TableCell>{translate('Gider')}</TableCell>
                      <TableCell align="right">{translate('Tutar')}</TableCell>
                      <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{translate('Kapanış')}</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {d.items.map((e) => (
                      <TableRow key={e.id}>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(e.businessDate)}</TableCell>
                        <TableCell>{e.branchName}</TableCell>
                        <TableCell>
                          {e.description || e.categoryName}
                          <Typography variant="caption" color="text.secondary" component="div">
                            {[e.categoryName, e.supplierName, e.createdByName].filter(Boolean).join(' · ')}
                          </Typography>
                        </TableCell>
                        <TableCell align="right" sx={num}>
                          {fmtMoney(e.amount)}
                        </TableCell>
                        <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                          <StatusBadge status={CLOSING_STATUS_BADGE[e.closingStatus]} label={e.closingStatusLabel} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </StackedTable>
            </>
          )}
        </>
      )}
    </>
  );
}

const STAFF_NOTE: Record<ProfitReport['staffCostStatus'], string | null> = {
  OK: null,
  PARTIAL: tx('Personel maliyeti yalnızca görebildiğiniz kişileri kapsıyor. Arşivlenen şubelerdeki çalışma da eksik kalmış olabilir. Gerçek kâr daha düşük olabilir.'),
  NO_PERMISSION: tx('Personel maliyetini görme yetkiniz olmadığı için hesaba katılmadı.'),
  UNAVAILABLE: tx('Personel maliyeti hesaplanamadı; hesaba katılmadı.'),
};

function ProfitBreakdown({ report }: { report: ProfitReport }) {
  const t = report.total;
  const entries = [
    [translate('Ciro'), t.revenue], [translate('Giderler'), -t.expenses], [translate('Sabit maliyetler'), -t.fixedCosts],
    [translate('Personel maliyeti'), t.staffCost == null ? null : -t.staffCost],
    [translate('Diğer tahsilatlar'), t.otherCollections], [translate('Diğer ödemeler'), -t.otherPayments],
  ] as const;
  return <Box component="details" sx={{ mb: 2, '& summary': { cursor: 'pointer', py: 1 } }}>
    <summary>{translate('Hesaplama ayrıntıları')}</summary>
    <Stack sx={{ maxWidth: 480, fontVariantNumeric: 'tabular-nums' }} spacing={0.75}>
      {entries.map(([label, amount]) => <Stack key={label} direction="row" justifyContent="space-between">
        <span>{label}</span><span>{amount === null ? translate('Dahil edilmedi') : fmtMoney(amount || 0)}</span>
      </Stack>)}
      <Stack direction="row" justifyContent="space-between" sx={{ pt: 1, borderTop: 1, borderColor: 'divider' }}>
        <b>{translate('Hesaplanan sonuç')}</b><b>{fmtMoney(t.profit)}</b>
      </Stack>
    </Stack>
  </Box>;
}

// OK maliyet raporuna erişimi bildirir. Ücretler ayrıca doğrulanır.
function profitWarning(report: ProfitReport) {
  if (report.staffCostStatus !== 'OK') {
    return {
      message: translate(STAFF_NOTE[report.staffCostStatus] ?? ''),
      note: translate('Personel maliyeti eksik'),
    };
  }
  const missing = report.staffMissingRates;
  if (missing === 0 && report.total.staffCost != null) return null;
  if (missing != null && Number.isSafeInteger(missing) && missing > 0) {
    return {
      message: translate('Bu dönemde {sayi} çalışanın ücreti girilmedi. Gerçek kâr daha düşük olabilir.', { sayi: missing }),
      note: translate('Personel maliyeti eksik'),
    };
  }
  return {
    message: translate('Personel maliyetinin tam olduğu doğrulanamadığı için kâr marjı gösterilmiyor.'),
    note: translate('Personel maliyeti doğrulanamadı'),
  };
}

/** Sunucunun gönderdiği açıklamanın aynısı; çevirisi bu yazıya bağlıdır. */
const DISCLAIMER = tx('Bu tablo işletme içi bir tahmindir: ciro, girilen giderler, sabit maliyetler ve personel maliyetinden hesaplanır. Muhasebe kaydı ya da resmi kâr-zarar tablosu değildir; vergi, amortisman ve stok hareketi içermez.');
const PROFIT_ROWS = [{ value: 'day', label: tx('Gün') }, { value: 'month', label: tx('Ay') }, { value: 'branch', label: tx('Şube') }] as const;
type ProfitRows = (typeof PROFIT_ROWS)[number]['value'];

function Profit({ params, branchCount }: { params: Record<string, string>; branchCount: number }) {
  const [picked, setGroupBy] = useState<ProfitRows>('day');
  // Tek şube seçiliyken şube dökümü tek satır olurdu.
  const many = branchCount > 1 && !params.branchId;
  const groupBy = picked === 'branch' && !many ? 'day' : picked;
  const [spread, setSpread] = useState(false);
  const [why, setWhy] = useState<{ id?: string; name?: string } | null>(null);
  const full = { ...params, groupBy, spread };
  const q = useFinanceReport<ProfitReport>('profit', full);
  const d = q.data;
  const warning = d && profitWarning(d);
  return (
    <>
      <Stack direction="row" spacing={2} alignItems="center" useFlexGap flexWrap="wrap" sx={{ mb: 2 }}>
        <ToggleButtonGroup size="small" exclusive value={groupBy} onChange={(_, v: ProfitRows | null) => v && setGroupBy(v)} aria-label={translate('Döküm')}>
          {PROFIT_ROWS.filter((b) => many || b.value !== 'branch').map((b) => <ToggleButton key={b.value} value={b.value}>{translate(b.label)}</ToggleButton>)}
        </ToggleButtonGroup>
        <FormControlLabel control={<Checkbox checked={spread} onChange={(e) => setSpread(e.target.checked)} />} label={translate('Aylık ve yıllık sabit maliyetleri günlere yay')} />
      </Stack>
      {q.isPending && <Loading />}
      <ErrorAlert error={q.error} />
      {d && (
        <>
          <Alert severity="info" sx={{ mb: 2 }}>
            {translate(d.disclaimer || DISCLAIMER)}
          </Alert>
          {warning && <Alert severity="warning" sx={{ mb: 2 }}>{warning.message}</Alert>}
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={translate('Ciro')} value={fmtMoney(d.total.revenue)} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={translate('Gider ve sabit maliyet')} value={fmtMoney(d.total.expenses + d.total.fixedCosts)} note={d.pendingFixedCosts ? translate('{tutar} henüz ödenmedi (beklenen)', { tutar: fmtMoney(d.pendingFixedCosts) }) : undefined} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={translate('Personel maliyeti')} value={d.total.staffCost === null ? '–' : fmtMoney(d.total.staffCost)} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={translate('Tahmini kâr')} value={fmtMoney(d.total.profit)}
                note={warning ? warning.note : d.total.marginPct != null ? translate('Marj {oran}', { oran: fmtPct(d.total.marginPct) }) : undefined}
                trend={d.total.profit < 0 ? 'bad' : warning ? undefined : 'good'} />
            </Grid>
          </Grid>
          <ProfitBreakdown report={d} />
          <BreakEvenCard branchId={params.branchId} />
          {why && <Suspense fallback={null}><ProfitWhyDialog params={why.id ? { ...params, branchId: why.id } : params} branchName={why.name} spread={spread} onClose={() => setWhy(null)} /></Suspense>}
          <Stack direction="row" justifyContent="space-between" alignItems="center" useFlexGap flexWrap="wrap" spacing={1} sx={{ mb: 1 }}>
            <Button onClick={() => setWhy({})} sx={{ minHeight: 44, marginInlineStart: -1 }}>{translate('Kâr neden değişti?')}</Button>
            <ExportButtons path={`/finance/reports/profit/export${financeQs(full)}`} name="tahmini-kar" disabled={d.rows.length === 0} />
          </Stack>
          {d.groupBy === 'branch' ? <ProfitBranches report={d} onWhy={setWhy} /> : <StackedTable component={Card}>
            <Table size="small" aria-label={translate('Tahmini kâr')}>
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Dönem')}</TableCell>
                  <TableCell align="right">{translate('Ciro')}</TableCell>
                  <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                    {translate('Gider')}
                  </TableCell>
                  <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                    {translate('Sabit maliyet')}
                  </TableCell>
                  <TableCell align="right" sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                    {translate('Personel')}
                  </TableCell>
                  <TableCell align="right" sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                    {translate('Diğer (tahsilat − ödeme)')}
                  </TableCell>
                  <TableCell align="right">{translate('Tahmini kâr')}</TableCell>
                  <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                    {translate('Marj')}
                  </TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {d.rows.map((r) => (
                  <TableRow key={r.key}>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      {r.label}
                      {r.hasManualRevenue && (
                        <Typography variant="caption" color="text.secondary" component="div">
                          {translate('elle ciro')}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell align="right" sx={num}>
                      {fmtMoney(r.revenue)}
                    </TableCell>
                    <TableCell align="right" sx={{ ...num, display: { xs: 'none', sm: 'table-cell' } }}>
                      {fmtMoney(r.expenses)}
                    </TableCell>
                    <TableCell align="right" sx={{ ...num, display: { xs: 'none', sm: 'table-cell' } }}>
                      {fmtMoney(r.fixedCosts)}
                    </TableCell>
                    <TableCell align="right" sx={{ ...num, display: { xs: 'none', md: 'table-cell' } }}>
                      <Money v={r.staffCost} />
                    </TableCell>
                    <TableCell align="right" sx={{ ...num, display: { xs: 'none', md: 'table-cell' } }}>
                      {fmtMoney(r.otherCollections - r.otherPayments)}
                    </TableCell>
                    <TableCell align="right" sx={{ ...num, fontWeight: 600 }}>
                      {fmtMoney(r.profit)}
                    </TableCell>
                    <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                      {pct(!warning && r.staffCost != null ? r.marginPct : null)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </StackedTable>}
        </>
      )}
    </>
  );
}

export function FinanceReportsPage() {
  const scope = useFinanceScope();
  const { range, setRange, error: rangeError } = useRange();
  // Ana sayfadaki "Bu ayın masrafı" kâr sekmesini açar.
  const [query] = useSearchParams();
  const [tab, setTab] = useState<TabKey>(query.get('sekme') === 'kar' ? 'profit' : 'daily');
  const days = (Date.parse(range.to) - Date.parse(range.from)) / 86_400_000 + 1;
  const limit = tab === 'expenses' ? 731 : 366;
  const invalid = rangeError || (!Number.isFinite(days) ? translate('Tarih aralığını değiştirin.') :
    days > limit ? translate('{n} gün seçili · En fazla {sinir} gün', { n: days, sinir: limit }) : null);
  const params: Record<string, string> = { ...filterOf(range, scope.branchId) };
  return (
    <>
      <PageHeader title={translate('Gider ve kasa raporları')} subtitle={translate('Günlük ciro, gider ve kasa farkı; gider dağılımı ve tahmini kâr.')} />
      <FilterBar branches={scope.branches} branchId={scope.branchId} onBranch={scope.setBranchId} range={range} onRange={setRange} />
      {invalid && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {invalid}
        </Alert>
      )}
      <Tabs data-tour="muh-rapor-sekmeler" value={tab} onChange={(_, v: TabKey) => setTab(v)} variant="scrollable" allowScrollButtonsMobile sx={{ mb: 2 }} aria-label={translate('Rapor')}>
        <Tab value="daily" label={translate('Günlük özet')} />
        <Tab value="expenses" label={translate('Gider grafiği')} />
        <Tab value="closing" label={translate('Kasa kapanış giderleri')} />
        <Tab value="profit" label={translate('Tahmini kâr')} />
      </Tabs>
      {!invalid && tab === 'daily' && <LedgerBand branchId={scope.branchId} />}
      {!invalid && tab === 'daily' && <Daily params={params} />}
      {!invalid && tab === 'expenses' && <ExpenseChart params={params} />}
      {!invalid && tab === 'closing' && <ClosingExpenses params={params} />}
      {!invalid && tab === 'profit' && <Profit params={params} branchCount={scope.branches.length} />}
    </>
  );
}

/** k4-muhasebe 41: gelir kaynağı dağılımı, önceki eş döneme göre değişim (tutar ve yüzde). */
function RevenueSourceChangeTable({ d }: { d: ExpenseChartReport }) {
  const ch = d.revenueSourceChanges!;
  const prev = d.previousRange!;
  const labels = d.revenueSourceLabels!;
  const rows: { key: string; label: string; c: SourceChange; bold?: boolean }[] = [
    { key: 'till', label: labels.till, c: ch.till },
    { key: 'manual', label: labels.manual, c: ch.manual },
    { key: 'collection', label: labels.collection, c: ch.collection },
    { key: 'total', label: translate('Toplam'), c: ch.total, bold: true },
  ];
  const signed = (n: number) => withSign(n > 0 ? '+' : '', fmtMoney(n));
  const pctText = (c: SourceChange) => (c.pct === null ? (c.current > 0 ? translate('yeni') : '–') : `${c.pct > 0 ? signMark('+') : ''}${fmtPct(c.pct)}`);
  return (
    <StackedTable component={Card} sx={{ mb: 1 }}>
      <Table size="small" aria-label={translate('Gelir kaynağı dağılımı ve önceki döneme göre değişim')}>
        <TableHead>
          <TableRow>
            <TableCell>{translate('Kaynak')}</TableCell>
            <TableCell align="right">{translate('Bu dönem')}</TableCell>
            <TableCell align="right">{translate('Önceki dönem ({from} – {to})', { from: fmtDate(prev.from), to: fmtDate(prev.to) })}</TableCell>
            <TableCell align="right">{translate('Değişim')}</TableCell>
            <TableCell align="right">{translate('Değişim %')}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.key} sx={r.bold ? { '& td': { fontWeight: 600 } } : undefined}>
              <TableCell>{r.label}</TableCell>
              <TableCell align="right" sx={num}>
                {fmtMoney(r.c.current)}
              </TableCell>
              <TableCell align="right" sx={num}>
                {fmtMoney(r.c.previous)}
              </TableCell>
              <TableCell align="right" sx={{ ...num, color: r.c.diff > 0 ? 'success.main' : r.c.diff < 0 ? 'error.main' : undefined }}>
                {r.c.diff === 0 ? '–' : signed(r.c.diff)}
              </TableCell>
              <TableCell align="right" sx={num}>
                {pctText(r.c)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </StackedTable>
  );
}
