/**
 * Yıllık alış: seçilen yılın 12 ayı, tedarikçiye ya da ürün grubuna göre.
 * Kaynak iptal edilmemiş stok girişleridir; tedarikçiye iade düşülmez.
 * Sözleşme: docs/sozlesme/tedarikci-fiyat-ve-siparis-postasi.md, bölüm 5
 */
import { Alert, Box, Button, Card, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { useId, useState } from 'react';

import { BarChart } from '../../../components/charts/BarChart';
import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { dateFormat, t } from '../../../i18n';
import { fmtMoney, fmtMoneyCompact, fmtNumber } from '../../../lib/format';
import { groupIndent, groupTree } from '../../../lib/productLists';
import { useYearlyPurchases, type YearlyPurchaseRow, type YearlyPurchases } from '../../../lib/purchasing';
import { stockQs, useCategories } from '../../../lib/stock';
import { ExportButtons, Filters, numCell, todayKey, useUrlParam } from '../stock/common';
import { SectionBar, SupplierSelect, useNarrow } from './parts';
import type { PurchasingCtx } from './PurchasingPage';

const YEARS_BACK = 5;

const monthDate = (key: string) => new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, 1);
const shortMonth = (key: string) => dateFormat({ month: 'short' }).format(monthDate(key));
const longMonth = (key: string) => dateFormat({ month: 'long', year: 'numeric' }).format(monthDate(key));

export function YearlyTab({ ctx }: { ctx: PurchasingCtx }) {
  const thisYear = Number(todayKey().slice(0, 4));
  const years = Array.from({ length: YEARS_BACK + 1 }, (_, i) => thisYear - i);
  const [yearText, setYear] = useUrlParam('yil');
  const year = years.includes(Number(yearText)) ? Number(yearText) : thisYear;
  const [view, setView] = useUrlParam('gorunum');
  const byCategory = view === 'gruplar';
  const [supplierId, setSupplierId] = useUrlParam('tedarikci');
  const [categoryParam, setCategoryId] = useUrlParam('grup');

  const suppliers = ctx.meta.suppliers.filter((s) => !ctx.businessId || s.businessId === ctx.businessId);
  const supplier = suppliers.some((s) => s.id === supplierId) ? supplierId : '';
  // Ürün grupları işletmeye özeldir: işletme seçilmeden süzgeç gösterilmez.
  const categories = useCategories(ctx.businessId, true);
  const groups = ctx.businessId ? groupTree(categories.data?.items ?? []) : [];
  const categoryId = groups.some((g) => g.id === categoryParam) ? categoryParam : '';
  const waiting = !!categoryParam && !!ctx.businessId && categories.isPending;

  const filter = { year, businessId: ctx.businessId, branchId: ctx.branchId, supplierId: supplier || undefined, categoryId: categoryId || undefined };
  const report = useYearlyPurchases(filter, !waiting);
  // Önceki yılın rakamı yeni seçimin altında durmaz.
  const data = report.isPlaceholderData ? undefined : report.data;
  const rows = data ? (byCategory ? data.categories : data.suppliers) : [];

  return (
    <Box>
      <SectionBar title={t('Yıllık alış')}>
        <ToggleButtonGroup exclusive size="small" value={byCategory ? 'gruplar' : 'tedarikciler'} onChange={(_, v: string | null) => v && setView(v === 'gruplar' ? v : '')} aria-label={t('Görünüm')}>
          <ToggleButton value="tedarikciler">{t('Tedarikçiye göre')}</ToggleButton>
          <ToggleButton value="gruplar">{t('Ürün grubuna göre')}</ToggleButton>
        </ToggleButtonGroup>
        <ExportButtons path={`/purchasing/yearly/export${stockQs({ ...filter, groupBy: byCategory ? 'CATEGORY' : 'SUPPLIER' })}`} name={`yillik-alis-${year}`} disabled={!rows.length} />
      </SectionBar>
      <Filters>
        <TextField select size="small" label={t('Yıl')} value={year} onChange={(e) => setYear(Number(e.target.value) === thisYear ? '' : e.target.value)} sx={{ minWidth: 110 }}>
          {years.map((y) => (
            <MenuItem key={y} value={y}>
              {y}
            </MenuItem>
          ))}
        </TextField>
        <SupplierSelect suppliers={suppliers} value={supplier} onChange={setSupplierId} allLabel={t('Bütün tedarikçiler')} />
        {groups.length > 0 && (
          <TextField select size="small" label={t('Ürün grubu')} value={categoryId} onChange={(e) => setCategoryId(e.target.value)} sx={{ minWidth: 190 }}>
            <MenuItem value="">{t('Bütün gruplar')}</MenuItem>
            {groups.map((g) => (
              <MenuItem key={g.id} value={g.id} sx={groupIndent(g.level)}>
                {g.name}
              </MenuItem>
            ))}
          </TextField>
        )}
      </Filters>
      {report.isError ? (
        <ErrorAlert error={report.error} onRetry={() => void report.refetch()} />
      ) : !data ? (
        <Loading label={t('Yıllık alış yükleniyor')} />
      ) : !rows.length ? (
        <EmptyState title={t('{yil} yılında alış yok', { yil: String(year) })} text={t('Stok girişi, sipariş teslimi ve onaylı alış faturası burada aylara göre toplanır.')} />
      ) : (
        <Stack spacing={2}>
          {data.total.unpricedCount > 0 && (
            <Alert severity="warning">{t('{n} satırın fiyatı girilmemiş; toplamlar eksik olabilir.', { n: fmtNumber(data.total.unpricedCount) })}</Alert>
          )}
          <Card variant="outlined" sx={{ p: 2 }}>
            <BarChart
              title={t('Aylara göre alış, {yil}', { yil: String(year) })}
              total={fmtMoney(data.total.amount, data.currency ?? undefined)}
              axis={(v) => fmtMoneyCompact(v, data.currency ?? undefined)}
              points={data.months.map((m) => ({ key: m.month, label: shortMonth(m.month), value: m.amount, title: longMonth(m.month), detail: fmtMoney(m.amount, data.currency ?? undefined) }))}
            />
          </Card>
          <YearlyRows data={data} rows={rows} byCategory={byCategory} showBusiness={!ctx.businessId} />
          <Typography variant="caption" color="text.secondary">
            {t('İptal edilmemiş stok girişlerinin tutarıdır. Tedarikçiye iade düşülmez.')}
          </Typography>
        </Stack>
      )}
    </Box>
  );
}

function YearlyRows({ data, rows, byCategory, showBusiness }: { data: YearlyPurchases; rows: YearlyPurchaseRow[]; byCategory: boolean; showBusiness: boolean }) {
  const narrow = useNarrow();
  const money = (v: number) => (v ? fmtMoney(v, data.currency ?? undefined) : '–');
  const label = byCategory ? t('Ürün grubuna göre yıllık alış') : t('Tedarikçiye göre yıllık alış');
  const note = (r: YearlyPurchaseRow) => [showBusiness && r.businessName, r.unpricedCount > 0 && t('{n} fiyatsız satır', { n: fmtNumber(r.unpricedCount) })].filter(Boolean).join(' · ');
  const rowKey = (r: YearlyPurchaseRow) => `${r.businessId}|${r.id ?? r.name}`;

  if (narrow) {
    return (
      <Stack component="ul" spacing={1} sx={{ m: 0, p: 0, listStyle: 'none' }} aria-label={label}>
        {rows.map((r) => (
          <YearlyCard key={rowKey(r)} row={r} note={note(r)} months={data.months} money={money} />
        ))}
      </Stack>
    );
  }
  const head = { position: 'sticky', insetInlineStart: 0, zIndex: 1, bgcolor: 'background.paper', minWidth: 170, maxWidth: 260, overflowWrap: 'anywhere' } as const;
  const cell = { ...numCell, whiteSpace: 'nowrap' } as const;
  return (
    <TableContainer component={Card} variant="outlined" tabIndex={0} role="region" aria-label={label}>
      <Table size="small" aria-label={label}>
        <TableHead>
          <TableRow>
            <TableCell sx={head}>{byCategory ? t('Ürün grubu') : t('Tedarikçi')}</TableCell>
            <TableCell align="right">{t('Toplam')}</TableCell>
            {data.months.map((m) => (
              <TableCell key={m.month} align="right" aria-label={longMonth(m.month)}>
                {shortMonth(m.month)}
              </TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={rowKey(r)}>
              <TableCell component="th" scope="row" sx={head}>
                {r.name || t('Belirtilmedi')}
                {note(r) && (
                  <Typography variant="caption" color="text.secondary" display="block">
                    {note(r)}
                  </Typography>
                )}
              </TableCell>
              <TableCell align="right" sx={{ ...cell, fontWeight: 600 }}>
                {money(r.total)}
              </TableCell>
              {r.months.map((v, i) => (
                <TableCell key={data.months[i].month} align="right" sx={cell}>
                  {money(v)}
                </TableCell>
              ))}
            </TableRow>
          ))}
          <TableRow>
            <TableCell component="th" scope="row" sx={{ ...head, fontWeight: 600 }}>
              {t('Toplam')}
            </TableCell>
            <TableCell align="right" sx={{ ...cell, fontWeight: 600 }}>
              {money(data.total.amount)}
            </TableCell>
            {data.months.map((m) => (
              <TableCell key={m.month} align="right" sx={{ ...cell, fontWeight: 600 }}>
                {money(m.amount)}
              </TableCell>
            ))}
          </TableRow>
        </TableBody>
      </Table>
    </TableContainer>
  );
}

/** Telefonda satır: ad ve yıl toplamı; aylar istenince açılır. */
function YearlyCard({ row, note, months, money }: { row: YearlyPurchaseRow; note: string; months: YearlyPurchases['months']; money(v: number): string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const name = row.name || t('Belirtilmedi');
  return (
    <Card component="li" variant="outlined" sx={{ p: 1.5 }}>
      <Stack direction="row" spacing={1} justifyContent="space-between" alignItems="baseline">
        <Typography variant="body2" sx={{ fontWeight: 600, minWidth: 0, overflowWrap: 'anywhere' }}>
          {name}
        </Typography>
        <Typography variant="body2" sx={{ ...numCell, fontWeight: 600, whiteSpace: 'nowrap' }}>
          {money(row.total)}
        </Typography>
      </Stack>
      {note && (
        <Typography variant="caption" color="text.secondary" display="block">
          {note}
        </Typography>
      )}
      <Button onClick={() => setOpen(!open)} aria-expanded={open} aria-controls={id} aria-label={t('{ad}: aylar', { ad: name })} sx={{ minHeight: 44, px: 0 }}>
        {open ? t('Ayları gizle') : t('Ayları göster')}
      </Button>
      <Box component="dl" id={id} hidden={!open} sx={{ m: 0, display: open ? 'grid' : 'none', gridTemplateColumns: 'auto 1fr', columnGap: 1.5, rowGap: 0.5 }}>
        {months.map((m, i) => (
          <Box key={m.month} sx={{ display: 'contents' }}>
            <Typography component="dt" variant="body2" color="text.secondary">
              {dateFormat({ month: 'long' }).format(monthDate(m.month))}
            </Typography>
            <Typography component="dd" variant="body2" sx={{ ...numCell, m: 0, textAlign: 'end' }}>
              {money(row.months[i])}
            </Typography>
          </Box>
        ))}
      </Box>
    </Card>
  );
}
