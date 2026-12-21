/**
 * Stok durumu: ürün başına depo bakiyeleri, kritik seviye süzgeci, son alış
 * fiyatıyla stok değeri. Satırdan düzeltme (gerekçe zorunlu, hareket
 * defterine ayrı kayıt), depoyu sıfırlama (yazılı onay ve gerekçe) ve açılış
 * miktarlarını içe aktarma.
 */
import UploadFileIcon from '@mui/icons-material/UploadFile';
import {
  Alert,
  Box,
  Button,
  Card,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
  Link,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { CardSortControl, ResponsiveTable } from '../../../components/ResponsiveTable';
import { StatTile, StatusBadge } from '../../../components/ui';
import { fmtMoney } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { convertQty, fmtQty, fmtUnitCost, type LevelRow, type LevelStatus, parseQty, productPath, showQty, STOCK_INVALIDATE, STOCK_PATHS, stockQs, type UnitRef, useLevels, useStockMeta, useUnits } from '../../../lib/stock';
import { BranchSelect, BusinessSelect, ExportButtons, Filters, ImportDialog, Money, numCell, QtyField, SearchField, SortCell, sortRows, unitsOfFamily, useSort, useStockScope, useUrlParam, WarehouseSelect } from './common';

type LevelWarehouse = LevelStatus['warehouses'][number];

function AdjustDialog({ row, warehouses, initialWarehouse, onClose }: { row: LevelRow; warehouses: LevelWarehouse[]; initialWarehouse: string; onClose(): void }) {
  const meta = useStockMeta();
  const units = useUnits();
  const [warehouseId, setWarehouseId] = useState(warehouses.some((w) => w.id === initialWarehouse) ? initialWarehouse : warehouses.length === 1 ? warehouses[0].id : '');
  const [quantity, setQuantity] = useState('');
  const [unitId, setUnitId] = useState(row.displayUnit?.id ?? row.unit.id);
  const [reasonCode, setReasonCode] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const save = useAccountMutation((api, body: Record<string, unknown>) => api.post('/stock/adjustments', body), STOCK_INVALIDATE);
  const known: UnitRef[] = units.data ? units.data.items.filter((u) => !u.archived) : [row.unit, ...(row.displayUnit ? [row.displayUnit] : [])];
  const options = unitsOfFamily(known, row.unit.family, row.displayUnit?.id ?? row.unit.id);
  const unit = options.find((u) => u.id === unitId) ?? row.unit;
  const current = row.byWarehouse.find((w) => w.warehouseId === warehouseId)?.quantity ?? 0;
  const entered = parseQty(quantity);
  const difference = entered === null ? null : Math.round((convertQty(entered, unit, row.unit) - current) * 10_000) / 10_000;

  const submit = () => {
    if (!warehouseId) return setError('Depoyu seçin.');
    if (entered === null) return setError('Yeni miktarı sıfır ya da daha büyük bir sayı olarak girin.');
    if (!reasonCode) return setError('Düzeltme nedenini seçin.');
    if (reasonCode === 'OTHER' && note.trim().length < 3) return setError('Neden "Diğer" ise açıklama yazın.');
    setError(null);
    save.mutate({ warehouseId, productId: row.productId, newQuantity: entered, unitId: unit.id, reasonCode, note: note.trim() || undefined }, { onSuccess: onClose });
  };

  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Stok düzeltmesi</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography variant="body2">
            <strong>{row.name}</strong> · {row.code}
          </Typography>
          <WarehouseSelect warehouses={warehouses} value={warehouseId} onChange={setWarehouseId} required fullWidth />
          <Typography variant="body2" color="text.secondary">
            Bu depodaki şimdiki miktar: {warehouseId ? showQty(current, row.unit, row.displayUnit) : 'depo seçin'}
          </Typography>
          <Stack direction="row" spacing={1.5}>
            <QtyField label="Yeni miktar" value={quantity} onChange={setQuantity} required fullWidth autoFocus />
            <TextField select size="small" label="Birim" value={unit.id} onChange={(e) => setUnitId(e.target.value)} sx={{ minWidth: 110 }}>
              {options.map((u) => (
                <MenuItem key={u.id} value={u.id}>
                  {u.abbreviation}
                </MenuItem>
              ))}
            </TextField>
          </Stack>
          {difference !== null && warehouseId && (
            <Typography variant="body2" sx={{ color: difference < 0 ? 'error.main' : undefined }} aria-live="polite">
              Fark: {difference > 0 ? '+' : ''}
              {fmtQty(difference)} {row.unit.abbreviation}
              {difference === 0 ? ' (değişiklik yok)' : ''}
            </Typography>
          )}
          <TextField select size="small" label="Düzeltme nedeni" value={reasonCode} onChange={(e) => setReasonCode(e.target.value)} required fullWidth>
            {(meta.data?.adjustReasons ?? []).map((r) => (
              <MenuItem key={r.key} value={r.key}>
                {r.label}
              </MenuItem>
            ))}
          </TextField>
          <TextField size="small" label="Açıklama" value={note} onChange={(e) => setNote(e.target.value)} fullWidth multiline minRows={2} required={reasonCode === 'OTHER'} slotProps={{ htmlInput: { maxLength: 300 } }} />
          <Typography variant="caption" color="text.secondary">
            Düzeltme hareket defterine ayrı bir kayıt olarak yazılır ve denetim kaydına geçer.
          </Typography>
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error ?? units.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          Düzeltmeyi kaydet
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function ResetDialog({ warehouses, initialWarehouse, onClose }: { warehouses: LevelWarehouse[]; initialWarehouse: string; onClose(): void }) {
  const meta = useStockMeta();
  const word = meta.data?.resetConfirmWord ?? 'SIFIRLA';
  const [warehouseId, setWarehouseId] = useState(warehouses.some((w) => w.id === initialWarehouse) ? initialWarehouse : '');
  const [confirm, setConfirm] = useState('');
  const [reason, setReason] = useState('');
  const [done, setDone] = useState<{ productCount: number; valueBefore: number } | null>(null);
  const reset = useAccountMutation((api, body: Record<string, unknown>) => api.post<{ productCount: number; valueBefore: number }>('/stock/reset', body), STOCK_INVALIDATE);
  const warehouse = warehouses.find((w) => w.id === warehouseId);
  const ready = !!warehouseId && confirm.trim() === word && reason.trim().length >= 5;
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Depo stoğunu sıfırla</DialogTitle>
      <DialogContent>
        {done ? (
          <Alert severity="success">
            {done.productCount} ürünün bakiyesi sıfırlandı. Sıfırlanan stok değeri: {fmtMoney(done.valueBefore)}.
          </Alert>
        ) : (
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Alert severity="warning">Seçilen depodaki bütün ürünlerin bakiyesi sıfıra çekilir. Her ürün için hareket defterine ayrı bir sıfırlama kaydı yazılır; bu işlem toplu olarak geri alınamaz.</Alert>
            <WarehouseSelect warehouses={warehouses} value={warehouseId} onChange={setWarehouseId} required fullWidth />
            <TextField size="small" label="Gerekçe" value={reason} onChange={(e) => setReason(e.target.value)} required fullWidth multiline minRows={2} helperText="En az 5 karakter. Denetim kaydına yazılır." slotProps={{ htmlInput: { maxLength: 300 } }} />
            <TextField
              size="small"
              label={`Onaylamak için ${word} yazın`}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              required
              fullWidth
              autoComplete="off"
              helperText={warehouse ? `${warehouse.branchName} · ${warehouse.name} deposu sıfırlanacak.` : undefined}
            />
            <ErrorAlert error={reset.error} />
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{done ? 'Kapat' : 'Vazgeç'}</Button>
        {!done && (
          <Button variant="contained" color="error" disabled={!ready || reset.isPending} onClick={() => reset.mutate({ warehouseId, confirm: confirm.trim(), reason: reason.trim() }, { onSuccess: (r) => setDone(r) })}>
            Depoyu sıfırla
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

function OpeningImport({ warehouses, initialWarehouse, columns, onClose }: { warehouses: LevelWarehouse[]; initialWarehouse: string; columns: { key: string; header: string }[]; onClose(): void }) {
  const [warehouseId, setWarehouseId] = useState(warehouses.some((w) => w.id === initialWarehouse) ? initialWarehouse : warehouses.length === 1 ? warehouses[0].id : '');
  const [picked, setPicked] = useState(warehouses.length === 1);
  const warehouse = warehouses.find((w) => w.id === warehouseId);
  if (!picked || !warehouse)
    return (
      <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
        <DialogTitle>Açılış miktarlarını içe aktar</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Typography variant="body2" color="text.secondary">
              Açılış miktarı, stok takibine başlarken depoda hazır bulunan miktardır. Hangi depo için yükleyeceğinizi seçin.
            </Typography>
            <WarehouseSelect warehouses={warehouses} value={warehouseId} onChange={setWarehouseId} required fullWidth />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Vazgeç</Button>
          <Button variant="contained" disabled={!warehouse} onClick={() => setPicked(true)}>
            Devam
          </Button>
        </DialogActions>
      </Dialog>
    );
  return (
    <ImportDialog
      title={`Açılış miktarları: ${warehouse.branchName} · ${warehouse.name}`}
      intro="Şablonda bu işletmenin ürünleri hazır gelir; miktarı (isterseniz birimi ve birim fiyatı) doldurup yükleyin. Açılış yalnızca bu depoda hiç hareketi olmayan ürünlere yazılır; hareketi olan ürünler atlanır, onlar için stok düzeltmesi kullanın."
      columns={columns}
      required={['quantity']}
      endpoint="/stock/opening/import"
      body={{ warehouseId: warehouse.id }}
      templatePath={`/stock/opening/template${stockQs({ warehouseId: warehouse.id, format: 'xlsx' })}`}
      templateName="acilis-miktarlari.xlsx"
      onClose={onClose}
    />
  );
}

const SORT_KEYS = ['name', 'category', 'quantity', 'stockValue'] as const;
type SortKey = (typeof SORT_KEYS)[number];
const MAX_WAREHOUSE_COLUMNS = 6;

function levelBadge(r: LevelRow) {
  if (r.critical) return <StatusBadge status="critical" label="Kritik" />;
  if (r.quantity < 0) return <StatusBadge status="behind" label="Eksi bakiye" />;
  if (!r.hasLevel) return <StatusBadge status="locked" label="Hareket yok" />;
  return <StatusBadge status="ontrack" label="Yeterli" />;
}

export function StockLevelsPage() {
  const scope = useStockScope();
  const meta = useStockMeta();
  const [warehouseId, setWarehouseId] = useUrlParam('depo');
  const [categoryId, setCategoryId] = useUrlParam('kategori');
  const [critical, setCritical] = useUrlParam('kritik');
  const [hideZero, setHideZero] = useUrlParam('sifirsiz');
  const [q, setQ] = useUrlParam('ara');
  const [sort, toggleSort] = useSort<SortKey>(SORT_KEYS, { key: 'name', dir: 'asc' });
  const [adjusting, setAdjusting] = useState<LevelRow | null>(null);
  const [resetting, setResetting] = useState(false);
  const [importing, setImporting] = useState(false);
  const scopeWarehouses = scope.warehouses.filter((w) => !scope.branchId || w.branchId === scope.branchId);
  const validWarehouse = scopeWarehouses.some((w) => w.id === warehouseId) ? warehouseId : '';
  const filter = { businessId: scope.businessId, branchId: scope.branchId, warehouseId: validWarehouse, categoryId, q: q.trim(), critical: critical === '1', hideZero: hideZero === '1' };
  const list = useLevels(filter);
  const data = list.data;
  const adjustable = data ? data.warehouses.filter((w) => data.branches.find((b) => b.id === w.branchId)?.canAdjust) : [];
  const shown = data ? data.warehouses.filter((w) => data.shownWarehouseIds.includes(w.id)) : [];
  const columns = shown.length > 1 && shown.length <= MAX_WAREHOUSE_COLUMNS ? shown : [];
  const manyBranches = new Set(shown.map((w) => w.branchId)).size > 1;
  const rows = data ? sortRows(data.items, sort, (r, key) => (key === 'category' ? r.category.name : key === 'name' ? r.name : r[key])) : [];
  const filtered = !!(validWarehouse || categoryId || q.trim() || critical === '1' || hideZero === '1');

  return (
    <>
      <PageHeader
        title="Stok durumu"
        subtitle="Depolardaki güncel miktarlar, kritik seviyenin altındakiler ve son alış fiyatıyla stok değeri."
        action={
          adjustable.length > 0 && (
            <Stack direction="row" spacing={1}>
              <Button variant="outlined" startIcon={<UploadFileIcon />} onClick={() => setImporting(true)}>
                Açılış miktarları
              </Button>
              <Button variant="outlined" color="error" onClick={() => setResetting(true)}>
                Depoyu sıfırla
              </Button>
            </Stack>
          )
        }
      />
      <Filters>
        <BusinessSelect scope={scope} />
        <BranchSelect branches={scope.branches.filter((b) => b.businessId === scope.businessId)} value={scope.branchId} onChange={scope.setBranchId} allLabel="Bütün şubeler" />
        <WarehouseSelect warehouses={scopeWarehouses.filter((w) => w.businessId === scope.businessId)} value={validWarehouse} onChange={setWarehouseId} allLabel="Bütün depolar" />
        <TextField select size="small" label="Kategori" value={data?.categories.some((c) => c.id === categoryId) ? categoryId : ''} onChange={(e) => setCategoryId(e.target.value)} sx={{ minWidth: 170 }}>
          <MenuItem value="">Bütün kategoriler</MenuItem>
          {(data?.categories ?? []).map((c) => (
            <MenuItem key={c.id} value={c.id}>
              {c.name}
            </MenuItem>
          ))}
        </TextField>
        <SearchField value={q} onChange={setQ} placeholder="Ad, stok kodu ya da barkod" />
        <Chip label="Kritik seviyenin altındakiler" variant={critical === '1' ? 'filled' : 'outlined'} color={critical === '1' ? 'primary' : 'default'} onClick={() => setCritical(critical === '1' ? '' : '1')} />
        <Chip label="Sıfır bakiyeleri gizle" variant={hideZero === '1' ? 'filled' : 'outlined'} color={hideZero === '1' ? 'primary' : 'default'} onClick={() => setHideZero(hideZero === '1' ? '' : '1')} />
      </Filters>
      {(list.isPending || scope.list.isPending) && <Loading />}
      <ErrorAlert error={list.error ?? scope.list.error} />

      {data && (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Stok değeri" value={fmtMoney(data.total.stockValue)} note={data.total.unpricedCount > 0 ? `${data.total.unpricedCount} ürünün alış fiyatı yok` : 'Son alış fiyatıyla'} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Kritik seviyede" value={data.total.criticalCount} trend={data.total.criticalCount > 0 ? 'bad' : 'neutral'} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Sıfır bakiye" value={data.total.zeroCount} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Eksi bakiye" value={data.total.negativeCount} trend={data.total.negativeCount > 0 ? 'bad' : 'neutral'} note={data.total.negativeCount > 0 ? 'Sayım ya da giriş eksik' : undefined} />
            </Grid>
          </Grid>
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
            <Typography variant="body2" color="text.secondary">
              {rows.length} ürün{data.truncated ? ' · Liste çok uzun: ilk kayıtlar gösteriliyor, tamamı için dışa aktarın.' : ''}
            </Typography>
            <ExportButtons path={`/stock/levels/export${stockQs(filter)}`} name="stok-durumu" disabled={rows.length === 0} />
          </Stack>
          {rows.length === 0 ? (
            filtered ? (
              <EmptyState title={critical === '1' ? 'Kritik seviyenin altında ürün yok' : 'Süzgeçlere uyan ürün yok'} text="Süzgeçleri değiştirin ya da aramayı temizleyin." />
            ) : (
              <EmptyState
                title="Henüz stokta izlenen ürün yok"
                text="Önce ürün kartlarını ekleyin; ardından açılış miktarlarını yükleyin ya da ilk stok girişini yapın."
                action={
                  <Button variant="contained" component={RouterLink} to={STOCK_PATHS.products}>
                    Ürün kartlarına git
                  </Button>
                }
              />
            )
          ) : (
            <ResponsiveTable
              label="Stok durumu"
              rows={rows}
              rowKey={(r) => r.productId}
              toolbar={
                <CardSortControl
                  options={[
                    { key: 'name', label: 'Ürün' },
                    { key: 'category', label: 'Kategori' },
                    { key: 'quantity', label: 'Miktar' },
                    { key: 'stockValue', label: 'Değer' },
                  ]}
                  value={sort.key}
                  dir={sort.dir}
                  onSort={toggleSort}
                />
              }
              card={(r) => ({
                label: r.name,
                title: (
                  <Link component={RouterLink} to={productPath(r.productId)} underline="hover" color="inherit">
                    {r.name}
                  </Link>
                ),
                subtitle: [r.code, r.category.name].filter(Boolean).join(' · '),
                amount: <Box component="span" sx={{ color: r.quantity < 0 ? 'error.main' : undefined }}>{showQty(r.quantity, r.unit, r.displayUnit)}</Box>,
                amountLabel: columns.length ? 'Toplam' : 'Miktar',
                tone: r.critical || r.quantity < 0 ? 'error' : undefined,
                badge: levelBadge(r),
                fields: [
                  ...columns.map((w) => {
                    const qty = r.byWarehouse.find((x) => x.warehouseId === w.id)?.quantity;
                    return { label: manyBranches ? `${w.branchName} · ${w.name}` : w.name, value: qty === undefined ? '–' : showQty(qty, r.unit, r.displayUnit) };
                  }),
                  { label: 'Kritik seviye', value: r.criticalLevel === null ? '–' : showQty(r.criticalLevel, r.unit, r.displayUnit) },
                  { label: 'Son alış', value: r.lastCost === null ? '–' : `${fmtUnitCost(r.lastCost)} / ${r.unit.abbreviation}` },
                  { label: 'Değer', value: <Money v={r.stockValue} /> },
                ],
                actions:
                  adjustable.length > 0 ? (
                    <Button size="small" onClick={() => setAdjusting(r)} aria-label={`${r.name}: miktarı düzelt`}>
                      Düzelt
                    </Button>
                  ) : undefined,
              })}
            >
              <TableContainer component={Card}>
                <Table size="small" aria-label="Stok durumu">
                  <TableHead>
                    <TableRow>
                      <SortCell id="name" sort={sort} onSort={toggleSort}>
                        Ürün
                      </SortCell>
                      <SortCell id="category" sort={sort} onSort={toggleSort} sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                        Kategori
                      </SortCell>
                      {columns.map((w) => (
                        <TableCell key={w.id} align="right" sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                          {manyBranches ? `${w.branchName} · ${w.name}` : w.name}
                        </TableCell>
                      ))}
                      <SortCell id="quantity" sort={sort} onSort={toggleSort} align="right">
                        {columns.length ? 'Toplam' : 'Miktar'}
                      </SortCell>
                      <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                        Kritik seviye
                      </TableCell>
                      <TableCell align="right" sx={{ display: { xs: 'none', lg: 'table-cell' } }}>
                        Son alış
                      </TableCell>
                      <SortCell id="stockValue" sort={sort} onSort={toggleSort} align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                        Değer
                      </SortCell>
                      <TableCell>Durum</TableCell>
                      {adjustable.length > 0 && <TableCell align="right">İşlem</TableCell>}
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {rows.map((r) => (
                      <TableRow key={r.productId} hover>
                        <TableCell>
                          <Link component={RouterLink} to={productPath(r.productId)} underline="hover" color="inherit" sx={{ fontWeight: 500 }}>
                            {r.name}
                          </Link>
                          <Typography variant="caption" color="text.secondary" display="block">
                            {r.code}
                          </Typography>
                        </TableCell>
                        <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{r.category.name}</TableCell>
                        {columns.map((w) => {
                          const qty = r.byWarehouse.find((x) => x.warehouseId === w.id)?.quantity;
                          return (
                            <TableCell key={w.id} align="right" sx={{ ...numCell, display: { xs: 'none', md: 'table-cell' }, color: qty !== undefined && qty < 0 ? 'error.main' : undefined }}>
                              {qty === undefined ? '–' : showQty(qty, r.unit, r.displayUnit)}
                            </TableCell>
                          );
                        })}
                        <TableCell align="right" sx={{ ...numCell, fontWeight: 500, color: r.quantity < 0 ? 'error.main' : undefined }}>
                          {showQty(r.quantity, r.unit, r.displayUnit)}
                        </TableCell>
                        <TableCell align="right" sx={{ ...numCell, display: { xs: 'none', sm: 'table-cell' } }}>
                          {r.criticalLevel === null ? '–' : showQty(r.criticalLevel, r.unit, r.displayUnit)}
                        </TableCell>
                        <TableCell align="right" sx={{ ...numCell, display: { xs: 'none', lg: 'table-cell' } }}>
                          {r.lastCost === null ? '–' : `${fmtUnitCost(r.lastCost)} / ${r.unit.abbreviation}`}
                        </TableCell>
                        <TableCell align="right" sx={{ ...numCell, display: { xs: 'none', sm: 'table-cell' } }}>
                          <Money v={r.stockValue} />
                        </TableCell>
                        <TableCell>
                          {levelBadge(r)}
                        </TableCell>
                        {adjustable.length > 0 && (
                          <TableCell align="right">
                            <Button size="small" onClick={() => setAdjusting(r)} aria-label={`${r.name}: miktarı düzelt`}>
                              Düzelt
                            </Button>
                          </TableCell>
                        )}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </ResponsiveTable>
          )}
        </>
      )}
      {adjusting && <AdjustDialog row={adjusting} warehouses={adjustable} initialWarehouse={validWarehouse} onClose={() => setAdjusting(null)} />}
      {resetting && <ResetDialog warehouses={adjustable} initialWarehouse={validWarehouse} onClose={() => setResetting(false)} />}
      {importing && <OpeningImport warehouses={adjustable} initialWarehouse={validWarehouse} columns={meta.data?.openingColumns ?? []} onClose={() => setImporting(false)} />}
    </>
  );
}
