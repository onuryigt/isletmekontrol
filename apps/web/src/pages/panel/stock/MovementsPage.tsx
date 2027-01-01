/**
 * Stok hareketleri: her miktar değişikliğinin değiştirilemeyen defteri.
 * Türe, ürüne, depoya ve tarihe göre süzülür; CSV ve Excel olarak iner.
 */
import { Alert, Box, Card, Chip, Link, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { fmtDate, fmtDateTime } from '../../../lib/format';
import { fmtQty, type Movement, productPath, stockQs, useMovements } from '../../../lib/stock';
import { BranchSelect, ExportButtons, Filters, Money, numCell, Pager, RangeFields, SearchField, usePage, useStockScope, useUrlParam, useUrlRange, WarehouseSelect, listDay } from './common';
import { t as translate, signMark } from '../../../i18n';

/** Artı ya da eksi işaretli miktar. */
export function signedQty(q: number, unit: string): string {
  return `${q > 0 ? signMark('+') : ''}${fmtQty(q)} ${unit}`;
}

export function MovementTable({ items, showProduct = true, showBranch = false }: { items: Movement[]; showProduct?: boolean; showBranch?: boolean }) {
  return (
    <ResponsiveTable
      label={translate('Stok hareketleri')}
      rows={items}
      rowKey={(m) => m.id}
      card={(m) => ({
        label: `${m.typeLabel}${showProduct ? ` · ${m.productName}` : ''} · ${fmtDateTime(m.createdAt)}`,
        title: showProduct ? (
          <Link component={RouterLink} to={productPath(m.productId, 'hareketler')} underline="hover" color="inherit">
            {m.productName}
          </Link>
        ) : (
          m.typeLabel
        ),
        subtitle: [showProduct ? m.typeLabel : null, fmtDateTime(m.createdAt), m.businessDate !== m.createdAt.slice(0, 10) ? translate('Belge günü: {tarih}', { tarih: fmtDate(m.businessDate) }) : null].filter(Boolean).join(' · '),
        amount: <Box component="span" sx={{ color: m.quantity < 0 ? 'error.main' : undefined }}>{signedQty(m.quantity, m.unit)}</Box>,
        fields: [
          m.enteredUnit !== m.unit && { label: translate('Girilen'), value: `${fmtQty(m.enteredQuantity)} ${m.enteredUnit}` },
          { label: translate('Depo'), value: showBranch ? `${m.warehouseName} · ${m.branchName}` : m.warehouseName },
          { label: translate('Bakiye|stok'), value: `${fmtQty(m.balanceAfter)} ${m.unit}` },
          { label: translate('Değer'), value: <Money v={m.value} /> },
          { label: translate('Neden ya da not'), value: [m.reasonLabel, m.note].filter(Boolean).join(' · ') || '–' },
          { label: translate('Kaydeden'), value: m.createdByName },
        ],
      })}
    >
      <TableContainer component={Card}>
        <Table size="small" aria-label={translate('Stok hareketleri')}>
          <TableHead>
            <TableRow>
              <TableCell>{translate('Zaman')}</TableCell>
              <TableCell>{translate('Tür')}</TableCell>
              {showProduct && <TableCell>{translate('Ürün')}</TableCell>}
              <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{translate('Depo')}</TableCell>
              <TableCell align="right">{translate('Miktar')}</TableCell>
              <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                {translate('Bakiye|stok')}
              </TableCell>
              <TableCell align="right" sx={{ display: { xs: 'none', lg: 'table-cell' } }}>
                {translate('Değer')}
              </TableCell>
              <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{translate('Neden ya da not')}</TableCell>
              <TableCell sx={{ display: { xs: 'none', lg: 'table-cell' } }}>{translate('Kaydeden')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {items.map((m) => (
              <TableRow key={m.id} hover>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  {fmtDateTime(m.createdAt)}
                  {m.businessDate !== m.createdAt.slice(0, 10) && (
                    <Typography variant="caption" color="text.secondary" display="block">
                      {translate('Belge günü:')}{' '}{fmtDate(m.businessDate)}
                    </Typography>
                  )}
                </TableCell>
                <TableCell>{m.typeLabel}</TableCell>
                {showProduct && (
                  <TableCell>
                    <Link component={RouterLink} to={productPath(m.productId, 'hareketler')} underline="hover" color="inherit">
                      {m.productName}
                    </Link>
                    <Typography variant="caption" color="text.secondary" display="block">
                      {m.productCode}
                    </Typography>
                  </TableCell>
                )}
                <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                  {m.warehouseName}
                  {showBranch && (
                    <Typography variant="caption" color="text.secondary" display="block">
                      {m.branchName}
                    </Typography>
                  )}
                </TableCell>
                <TableCell align="right" sx={{ ...numCell, color: m.quantity < 0 ? 'error.main' : undefined }}>
                  {signedQty(m.quantity, m.unit)}
                  {m.enteredUnit !== m.unit && (
                    <Typography variant="caption" color="text.secondary" display="block">
                      {translate('{miktar} olarak girildi', { miktar: `${fmtQty(m.enteredQuantity)} ${m.enteredUnit}` })}
                    </Typography>
                  )}
                </TableCell>
                <TableCell align="right" sx={{ ...numCell, display: { xs: 'none', sm: 'table-cell' } }}>
                  {fmtQty(m.balanceAfter)} {m.unit}
                </TableCell>
                <TableCell align="right" sx={{ ...numCell, display: { xs: 'none', lg: 'table-cell' } }}>
                  <Money v={m.value} />
                </TableCell>
                <TableCell sx={{ display: { xs: 'none', md: 'table-cell' }, maxWidth: 260 }}>{[m.reasonLabel, m.note].filter(Boolean).join(' · ') || '–'}</TableCell>
                <TableCell sx={{ display: { xs: 'none', lg: 'table-cell' } }}>{m.createdByName}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </ResponsiveTable>
  );
}

/** Adresteki bozuk bir an yok sayılır: süzgeç uygulanmaz, sayfa açılır. */
const instant = (v: string | null) => (v && !Number.isNaN(Date.parse(v)) ? v : null);

export function StockMovementsPage() {
  const scope = useStockScope();
  const { range, setRange, error: rangeError, today } = useUrlRange('last30', listDay(scope));
  const [warehouseId, setWarehouseId] = useUrlParam('depo');
  const [type, setType] = useUrlParam('tur');
  const [q, setQ] = useUrlParam('ara');
  // Sayım farkından gelince yalnız o malzemenin kayıtları.
  const [productId, setProductId] = useUrlParam('urun');
  const [params, setParams] = useSearchParams();
  const writtenFrom = instant(params.get('yazbas'));
  const writtenTo = instant(params.get('yazbit'));
  const clearWritten = () => setParams((prev) => new URLSearchParams([...prev].filter(([k]) => !['yazbas', 'yazbit', 'sayfa'].includes(k))), { replace: true });
  const [page, setPage] = usePage();
  const warehouses = scope.warehouses.filter((w) => !scope.branchId || w.branchId === scope.branchId);
  const validWarehouse = warehouses.some((w) => w.id === warehouseId) ? warehouseId : '';
  const filter = { branchId: scope.branchId, warehouseId: validWarehouse, productId: productId || undefined, types: type, writtenFrom: writtenFrom || undefined, writtenTo: writtenTo || undefined, q: q.trim(), from: range.from, to: range.to };
  const list = useMovements({ ...filter, page }, !rangeError);
  const data = list.data;

  return (
    <>
      <PageHeader title={translate('Stok hareketleri')} subtitle={translate('Giriş, zayi, düzeltme ve diğer bütün miktar değişiklikleri. Kayıtlar değiştirilemez; hata ters kayıtla düzeltilir.')} />
      <Filters>
        <BranchSelect branches={scope.branches} value={scope.branchId} onChange={scope.setBranchId} allLabel={translate('Bütün şubeler')} />
        <WarehouseSelect warehouses={warehouses} value={validWarehouse} onChange={setWarehouseId} allLabel={translate('Bütün depolar')} />
        <TextField data-tour="stok-hareket-tur" select size="small" label={translate('Hareket türü')} value={data?.types.some((t) => t.type === type) || !data ? type : ''} onChange={(e) => setType(e.target.value)} sx={{ minWidth: 190 }}>
          <MenuItem value="">{translate('Bütün türler')}</MenuItem>
          {(data?.types ?? []).map((t) => (
            <MenuItem key={t.type} value={t.type}>
              {t.label}
            </MenuItem>
          ))}
        </TextField>
        <SearchField value={q} onChange={setQ} placeholder={translate('Ürün adı, stok kodu ya da not')} />
        <RangeFields range={range} onRange={setRange} today={today} />
      </Filters>
      {(productId || writtenFrom || writtenTo) && <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mb: 2 }}>
        {productId && <Chip sx={{ height: 44 }} label={translate('Yalnız {urun}', { urun: data?.items[0]?.productName ?? translate('seçilen malzeme') })} onDelete={() => setProductId('')} />}
        {(writtenFrom || writtenTo) && <Chip sx={{ height: 44, maxWidth: '100%' }} label={writtenFrom && writtenTo ? translate('Yazılma: {bas} – {bit}', { bas: fmtDateTime(writtenFrom), bit: fmtDateTime(writtenTo) }) : translate('Yazılma: {bit} ve öncesi', { bit: fmtDateTime((writtenTo || writtenFrom)!) })} onDelete={clearWritten} />}
      </Stack>}
      {rangeError && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {rangeError}
        </Alert>
      )}
      {list.isPending && !rangeError && <Loading />}
      <ErrorAlert error={list.error ?? scope.list.error} />
      {data && (
        <>
          {data.byType.length > 0 && (
            <Stack data-tour="stok-hareket-ozet" direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mb: 2 }} aria-label={translate('Türe göre hareket sayısı')}>
              {data.byType.map((t) => (
                <Chip key={t.type} size="small" variant={type === t.type ? 'filled' : 'outlined'} color={type === t.type ? 'primary' : 'default'} label={`${t.label}: ${t.count}`} onClick={() => setType(type === t.type ? '' : t.type)} />
              ))}
            </Stack>
          )}
          <Stack data-tour="stok-hareket-disa-aktar" direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
            <Typography variant="body2" color="text.secondary">
              {fmtDate(data.from)} – {fmtDate(data.to)} · {translate('{n} hareket', { n: data.count })}
            </Typography>
            <ExportButtons path={`/stock/movements/export${stockQs(filter)}`} name="stok-hareketleri" disabled={data.count === 0} />
          </Stack>
          {data.items.length === 0 ? (
            <EmptyState title={translate('Bu aralıkta hareket yok')} text={translate('Tarih aralığını genişletin ya da süzgeçleri değiştirin. İlk hareket bir stok girişi ya da açılış miktarıyla oluşur.')} />
          ) : (
            <>
              <MovementTable items={data.items} showBranch={scope.branches.length > 1} />
              <Pager page={data.page} pageSize={data.pageSize} count={data.count} onPage={setPage} />
            </>
          )}
        </>
      )}
    </>
  );
}
