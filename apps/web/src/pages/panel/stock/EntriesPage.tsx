/**
 * Stok girişi: satır satır liste (süzgeç, toplam, CSV ve Excel), çok satırlı
 * giriş penceresi (barkodla ürün seçimi, birim çevrimi, satır tutarı) ve
 * giriş ayrıntısı (gerekçeli iptal).
 */
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
  IconButton,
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

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { StatTile, StatusBadge } from '../../../components/ui';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { convertQty, costChangePct, type EntryDetail, fmtQty, fmtUnitCost, type LookupProduct, parseQty, STOCK_INVALIDATE, stockQs, useEntries, useEntry, useProductLookup } from '../../../lib/stock';
import { ApiError } from '../../../api/client';
import {
  initialWarehouse,
  BranchSelect,
  DayField,
  ExportButtons,
  Filters,
  kurusOf,
  Money,
  MoneyField,
  numCell,
  Pager,
  ProductPicker,
  QtyField,
  RangeFields,
  ReasonDialog,
  SearchField,
  type StockScope,
  todayKey,
  unitsOfFamily,
  usePage,
  useStockScope,
  useUrlParam,
  useUrlRange,
  WarehouseSelect,
} from './common';

interface LineDraft {
  key: number;
  productId: string;
  brand: string;
  quantity: string;
  unitId: string;
  unitPrice: string;
  lotNo: string;
  expiryDate: string;
}

let lineSeq = 0;
const emptyLine = (): LineDraft => ({ key: ++lineSeq, productId: '', brand: '', quantity: '', unitId: '', unitPrice: '', lotNo: '', expiryDate: '' });

/** Satır tutarı (kuruş): miktar x birim fiyat. Eksik ya da geçersizse null. */
export function lineTotal(quantity: string, unitPrice: string): number | null {
  const q = parseQty(quantity);
  const p = kurusOf(unitPrice);
  return q === null || p === null ? null : Math.round(q * p);
}

function EntryDialog({ scope, selectedWarehouse, suppliers, onClose }: { selectedWarehouse?: string; scope: StockScope; suppliers: string[]; onClose(): void }) {
  const warehouses = scope.warehouses;
  const [warehouseId, setWarehouseId] = useState(() => initialWarehouse(scope, selectedWarehouse ?? ''));
  const [entryDate, setEntryDate] = useState(todayKey());
  const [supplierName, setSupplierName] = useState('');
  const [invoiceNo, setInvoiceNo] = useState('');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<LineDraft[]>(() => [emptyLine()]);
  const [error, setError] = useState<string | null>(null);
  /** Sunucunun fiyat sapması uyarısı (409 PRICE_DEVIATION): onaylanırsa aynı gövde onayla yeniden gönderilir. */
  const [deviation, setDeviation] = useState<{ body: Record<string, unknown>; message: string; rows: PriceDeviation[] } | null>(null);
  const warehouse = warehouses.find((w) => w.id === warehouseId);
  const lookup = useProductLookup(warehouse?.businessId);
  const products = lookup.data?.items ?? [];
  const units = lookup.data?.units ?? [];
  const save = useAccountMutation((api, body: Record<string, unknown>) => api.post<EntryDetail>('/stock/entries', body), STOCK_INVALIDATE);

  const setLine = (key: number, patch: Partial<LineDraft>) => setLines((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const pick = (key: number, p: LookupProduct | null) => {
    setLines((all) => {
      const next = all.map((l) => (l.key === key ? { ...l, productId: p?.id ?? '', brand: p?.brand ?? '', unitId: p ? (p.displayUnitId ?? p.unitId) : '' } : l));
      // Son satıra ürün seçilince yeni boş satır açılır: barkodla art arda okutulabilir.
      return p && next[next.length - 1].key === key && next.length < 100 ? [...next, emptyLine()] : next;
    });
  };
  const filled = lines.filter((l) => l.productId);
  const total = filled.reduce((s, l) => s + (lineTotal(l.quantity, l.unitPrice) ?? 0), 0);

  const submit = () => {
    if (!warehouse) return setError('Depoyu seçin.');
    if (!entryDate) return setError('Giriş gününü seçin.');
    if (filled.length === 0) return setError('En az bir ürün satırı ekleyin.');
    const out: Record<string, unknown>[] = [];
    for (const [i, l] of filled.entries()) {
      const name = products.find((p) => p.id === l.productId)?.name ?? `${i + 1}. satır`;
      const quantity = parseQty(l.quantity);
      if (!quantity || quantity <= 0) return setError(`${name}: miktarı sıfırdan büyük bir sayı olarak girin.`);
      if (!l.unitId) return setError(`${name}: birimi seçin.`);
      const price = l.unitPrice.trim() ? kurusOf(l.unitPrice) : null;
      if (l.unitPrice.trim() && price === null) return setError(`${name}: birim fiyat geçerli bir tutar olmalı.`);
      const tracked = products.find((p) => p.id === l.productId)?.trackLots;
      if (tracked && l.expiryDate && l.expiryDate < entryDate) return setError(`${name}: son kullanma tarihi giriş gününden önce olamaz.`);
      out.push({ productId: l.productId, quantity, unitId: l.unitId, unitPrice: price, brand: l.brand.trim() || null, ...(tracked ? { lotNo: l.lotNo.trim() || null, expiryDate: l.expiryDate || null } : {}) });
    }
    setError(null);
    send({ warehouseId, entryDate, supplierName: supplierName.trim() || null, invoiceNo: invoiceNo.trim() || null, note: note.trim() || null, lines: out });
  };
  const send = (body: Record<string, unknown>) =>
    save.mutate(body, {
      onSuccess: onClose,
      onError: (err) => {
        if (err instanceof ApiError && err.code === 'PRICE_DEVIATION') {
          const d = err.details as { deviations?: PriceDeviation[] } | undefined;
          setDeviation({ body, message: err.message, rows: d?.deviations ?? [] });
          save.reset();
        }
      },
    });

  return (
    <Dialog open onClose={onClose} maxWidth="lg" fullWidth>
      <DialogTitle>Stok girişi</DialogTitle>
      <DialogContent>
        <Grid container spacing={2} sx={{ mt: 0 }}>
          <Grid size={{ xs: 12, sm: 6, md: 3 }}>
            <WarehouseSelect
              warehouses={warehouses}
              value={warehouseId}
              onChange={(id) => {
                // Başka işletmenin deposuna geçilirse ürün satırları sıfırlanır: ürün kartları işletmeye özeldir.
                if (warehouses.find((w) => w.id === id)?.businessId !== warehouse?.businessId) setLines([emptyLine()]);
                setWarehouseId(id);
              }}
              required
              fullWidth
            />
          </Grid>
          <Grid size={{ xs: 12, sm: 6, md: 3 }}>
            <DayField label="Giriş günü" value={entryDate} onChange={setEntryDate} max={todayKey()} required fullWidth />
          </Grid>
          <Grid size={{ xs: 12, sm: 6, md: 3 }}>
            <Autocomplete
              freeSolo
              size="small"
              options={suppliers}
              inputValue={supplierName}
              onInputChange={(_, v) => setSupplierName(v)}
              renderInput={(params) => <TextField {...params} label="Tedarikçi" placeholder="İsteğe bağlı" slotProps={{ htmlInput: { ...params.inputProps, maxLength: 120 } }} />}
            />
          </Grid>
          <Grid size={{ xs: 12, sm: 6, md: 3 }}>
            <TextField size="small" label="Fatura no" placeholder="İsteğe bağlı" value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 40 } }} />
          </Grid>
        </Grid>

        <Typography variant="subtitle2" sx={{ mt: 2.5, mb: 1 }}>
          Ürünler
        </Typography>
        {!warehouse ? (
          <Alert severity="info">Ürün eklemek için önce depoyu seçin.</Alert>
        ) : lookup.isPending ? (
          <Loading rows={2} />
        ) : products.length === 0 ? (
          <Alert severity="info">Bu işletmede henüz ürün kartı yok. Önce Ürün kartları ekranından ürün ekleyin.</Alert>
        ) : (
          <Stack spacing={1.25} role="group" aria-label="Giriş satırları">
            {lines.map((l, i) => {
              const p = products.find((x) => x.id === l.productId);
              const options = p ? unitsOfFamily(units, p.family, p.displayUnitId ?? p.unitId) : [];
              const unit = options.find((u) => u.id === l.unitId);
              const stockUnit = p ? units.find((u) => u.id === p.unitId) : undefined;
              const sum = lineTotal(l.quantity, l.unitPrice);
              const price = kurusOf(l.unitPrice);
              // Girilen birim fiyatın stok birimi karşılığı; son alış fiyatıyla karşılaştırılır.
              const baseCost = price !== null && unit && stockUnit ? price / convertQty(1, unit, stockUnit) : null;
              const change = p ? costChangePct(p.lastCost, baseCost) : null;
              return (
                <Box key={l.key} sx={{ display: 'grid', gap: 1, alignItems: 'start', gridTemplateColumns: { xs: '1fr 1fr', md: 'minmax(220px, 3fr) minmax(110px, 1.4fr) 110px 110px 130px 110px 40px' } }}>
                  <Box sx={{ gridColumn: { xs: '1 / -1', md: 'auto' } }}>
                    <ProductPicker products={products} value={l.productId} onChange={(prod) => pick(l.key, prod)} label={`${i + 1}. ürün`} autoFocus={i === 0} fullWidth />
                  </Box>
                  <TextField size="small" label="Marka" value={l.brand} onChange={(e) => setLine(l.key, { brand: e.target.value })} disabled={!p} slotProps={{ htmlInput: { maxLength: 80, 'aria-label': `${i + 1}. satır marka` } }} />
                  <QtyField label="Miktar" value={l.quantity} onChange={(quantity) => setLine(l.key, { quantity })} disabled={!p} slotProps={{ htmlInput: { 'aria-label': `${i + 1}. satır miktar` } }} />
                  <TextField select size="small" label="Birim" value={options.some((u) => u.id === l.unitId) ? l.unitId : ''} onChange={(e) => setLine(l.key, { unitId: e.target.value })} disabled={!p}>
                    {options.map((u) => (
                      <MenuItem key={u.id} value={u.id}>
                        {u.abbreviation}
                      </MenuItem>
                    ))}
                  </TextField>
                  <MoneyField
                    label="Birim fiyat"
                    value={l.unitPrice}
                    onChange={(unitPrice) => setLine(l.key, { unitPrice })}
                    disabled={!p}
                    helperText={change !== null && change !== 0 ? `Son alışa göre ${change > 0 ? '+' : ''}%${fmtQty(change)}` : p && p.lastCost !== null && stockUnit && unit ? `Son alış: ${fmtUnitCost(p.lastCost * convertQty(1, unit, stockUnit))}` : undefined}
                    slotProps={{ htmlInput: { 'aria-label': `${i + 1}. satır birim fiyat` } }}
                  />
                  <Typography variant="body2" sx={{ ...numCell, pt: 1, textAlign: 'right' }} aria-label={`${i + 1}. satır tutarı`}>
                    {sum === null ? '–' : fmtMoney(sum)}
                  </Typography>
                  <IconButton size="small" aria-label={`${i + 1}. satırı sil`} disabled={lines.length === 1} onClick={() => setLines((all) => all.filter((x) => x.key !== l.key))} sx={{ mt: 0.25 }}>
                    <DeleteOutlineIcon fontSize="small" />
                  </IconButton>
                  {p?.trackLots && (
                    <Box sx={{ gridColumn: '1 / -1', display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr 1fr', md: '220px 180px 1fr' }, alignItems: 'start' }}>
                      <TextField
                        size="small"
                        label="Parti no"
                        value={l.lotNo}
                        onChange={(e) => setLine(l.key, { lotNo: e.target.value })}
                        helperText="Boş bırakılırsa giriş gününden verilir."
                        slotProps={{ htmlInput: { maxLength: 60, 'aria-label': `${i + 1}. satır parti no` } }}
                      />
                      <DayField label="Son kullanma" value={l.expiryDate} onChange={(expiryDate) => setLine(l.key, { expiryDate })} min={entryDate} />
                      <Typography variant="caption" color="text.secondary" sx={{ pt: 1, display: { xs: 'none', md: 'block' } }}>
                        Parti takipli ürün: çıkışlar en yakın son kullanma tarihli partiden düşer.
                      </Typography>
                    </Box>
                  )}
                </Box>
              );
            })}
            <Stack direction="row" justifyContent="space-between" alignItems="center">
              <Button size="small" startIcon={<AddIcon />} onClick={() => setLines((all) => [...all, emptyLine()])} disabled={lines.length >= 100}>
                Satır ekle
              </Button>
              <Typography variant="body2" sx={numCell}>
                {filled.length} ürün · Toplam <strong>{fmtMoney(total)}</strong>
              </Typography>
            </Stack>
          </Stack>
        )}

        <TextField size="small" label="Not" value={note} onChange={(e) => setNote(e.target.value)} fullWidth multiline minRows={2} sx={{ mt: 2 }} slotProps={{ htmlInput: { maxLength: 300 } }} />
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
          Barkod okuyucuyla ürün kutusuna okutun: ürün seçilir ve yeni satır açılır. Fiyat girilen satırlar ürünün son alış fiyatını günceller.
        </Typography>
        <Box sx={{ mt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error ?? lookup.error} />
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          Girişi kaydet
        </Button>
      </DialogActions>
      {deviation && (
        <Dialog open onClose={() => setDeviation(null)} maxWidth="sm" fullWidth aria-labelledby="fiyat-sapmasi-baslik">
          <DialogTitle id="fiyat-sapmasi-baslik">Fiyat son alıştan sapıyor</DialogTitle>
          <DialogContent>
            <Alert severity="warning" sx={{ mb: 1.5 }}>
              {deviation.message}
            </Alert>
            <Stack component="ul" spacing={0.5} sx={{ m: 0, pl: 2.5 }} aria-label="Sapan satırlar">
              {deviation.rows.map((r) => (
                <Typography key={`${r.line}-${r.productId}`} component="li" variant="body2">
                  <strong>{r.name}</strong>: son alış {fmtUnitCost(r.lastCost)} / {r.unit}, girilen {fmtUnitCost(r.newCost)} / {r.unit} ({r.pct > 0 ? '+' : ''}%{fmtQty(r.pct)})
                </Typography>
              ))}
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setDeviation(null)}>Fiyatı düzelt</Button>
            <Button
              variant="contained"
              color="warning"
              disabled={save.isPending}
              onClick={() => {
                const body = { ...deviation.body, confirmPriceDeviation: true };
                setDeviation(null);
                send(body);
              }}
            >
              Doğru, kaydet
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </Dialog>
  );
}

/** Sunucunun döndürdüğü fiyat sapması satırı (stok birimi başına kuruş). */
interface PriceDeviation {
  line: number;
  productId: string;
  name: string;
  unit: string;
  lastCost: number;
  newCost: number;
  pct: number;
}

function EntryDetailDialog({ id, onClose }: { id: string; onClose(): void }) {
  const detail = useEntry(id);
  const [cancelling, setCancelling] = useState(false);
  const cancel = useAccountMutation((api, reason: string) => api.post(`/stock/entries/${id}/cancel`, { reason }), STOCK_INVALIDATE);
  const e = detail.data;
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>Stok girişi ayrıntısı</DialogTitle>
      <DialogContent>
        {detail.isPending && <Loading rows={2} />}
        <ErrorAlert error={detail.error} />
        {e && (
          <Stack spacing={2}>
            <Stack direction="row" spacing={3} useFlexGap flexWrap="wrap" alignItems="center">
              <Typography variant="body2">
                <strong>{fmtDate(e.entryDate)}</strong> · {e.branchName} · {e.warehouseName}
              </Typography>
              {e.status === 'CANCELLED' ? <StatusBadge status="critical" label="İptal edildi" /> : <StatusBadge status="ahead" label="Geçerli" />}
            </Stack>
            <Typography variant="body2" color="text.secondary">
              Tedarikçi: {e.supplierName ?? 'yazılmamış'} · Fatura no: {e.invoiceNo ?? 'yazılmamış'} · {e.createdByName}, {fmtDateTime(e.createdAt)}
            </Typography>
            {e.note && <Typography variant="body2">Not: {e.note}</Typography>}
            {e.status === 'CANCELLED' && (
              <Alert severity="warning">
                {e.cancelledByName} tarafından {e.cancelledAt ? fmtDateTime(e.cancelledAt) : ''} iptal edildi. Gerekçe: {e.cancelReason}
              </Alert>
            )}
            <TableContainer component={Card} variant="outlined">
              <Table size="small" aria-label="Giriş satırları">
                <TableHead>
                  <TableRow>
                    <TableCell>Ürün</TableCell>
                    <TableCell align="right">Miktar</TableCell>
                    <TableCell align="right">Birim fiyat</TableCell>
                    <TableCell align="right">Tutar</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {e.lines.map((l) => (
                    <TableRow key={l.id}>
                      <TableCell>
                        {l.productName}
                        <Typography variant="caption" color="text.secondary" display="block">
                          {l.productCode}
                          {l.brand ? ` · ${l.brand}` : ''}
                        </Typography>
                      </TableCell>
                      <TableCell align="right" sx={numCell}>
                        {fmtQty(l.quantity)} {l.unit}
                        {l.unit !== l.baseUnit && (
                          <Typography variant="caption" color="text.secondary" display="block">
                            {fmtQty(l.baseQuantity)} {l.baseUnit}
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell align="right" sx={numCell}>
                        <Money v={l.unitPrice} />
                      </TableCell>
                      <TableCell align="right" sx={numCell}>
                        <Money v={l.lineTotal} />
                      </TableCell>
                    </TableRow>
                  ))}
                  <TableRow>
                    <TableCell colSpan={3} align="right">
                      <strong>Toplam</strong>
                    </TableCell>
                    <TableCell align="right" sx={numCell}>
                      <strong>{fmtMoney(e.totalAmount)}</strong>
                    </TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </TableContainer>
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        {e?.canCancel && e.status === 'ACTIVE' && (
          <Button color="error" onClick={() => setCancelling(true)}>
            Girişi iptal et
          </Button>
        )}
        <Button onClick={onClose}>Kapat</Button>
      </DialogActions>
      {cancelling && (
        <ReasonDialog
          title="Stok girişi iptal edilsin mi?"
          text="Girişteki bütün satırlar ters hareketle stoktan düşülür ve ürünlerin son alış fiyatı önceki değerine döner. Kayıt silinmez; iptal edildi olarak görünür."
          confirmLabel="Girişi iptal et"
          busy={cancel.isPending}
          error={cancel.error}
          onConfirm={(reason) => cancel.mutate(reason, { onSuccess: () => setCancelling(false) })}
          onClose={() => {
            cancel.reset();
            setCancelling(false);
          }}
        />
      )}
    </Dialog>
  );
}

export function StockEntriesPage() {
  const scope = useStockScope();
  const { range, setRange, error: rangeError, today } = useUrlRange('month');
  const [warehouseId, setWarehouseId] = useUrlParam('depo');
  const [supplier, setSupplier] = useUrlParam('tedarikci');
  const [status, setStatus] = useUrlParam('durum');
  const [q, setQ] = useUrlParam('ara');
  const [page, setPage] = usePage();
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const warehouses = scope.warehouses.filter((w) => !scope.branchId || w.branchId === scope.branchId);
  const validWarehouse = warehouses.some((w) => w.id === warehouseId) ? warehouseId : '';
  const filter = { branchId: scope.branchId, warehouseId: validWarehouse, supplier, status, q: q.trim(), from: range.from, to: range.to };
  const list = useEntries({ ...filter, page }, !rangeError);
  const data = list.data;
  const filtered = !!(validWarehouse || supplier || status || q.trim());

  return (
    <>
      <PageHeader
        title="Stok girişi"
        subtitle="Satın alınan ürünlerin depoya girişi: miktar, birim fiyat, tedarikçi ve fatura numarasıyla."
        action={
          data?.canCreate && (
            <Button data-tour="stok-giris-yeni" variant="contained" startIcon={<AddIcon />} onClick={() => setAdding(true)}>
              Stok girişi yap
            </Button>
          )
        }
      />
      <Filters>
        <BranchSelect branches={scope.branches} value={scope.branchId} onChange={scope.setBranchId} allLabel="Bütün şubeler" />
        <WarehouseSelect warehouses={warehouses} value={validWarehouse} onChange={setWarehouseId} allLabel="Bütün depolar" />
        <TextField data-tour="stok-giris-tedarikci" select size="small" label="Tedarikçi" value={!data || data.suppliers.includes(supplier) ? supplier : ''} onChange={(e) => setSupplier(e.target.value)} sx={{ minWidth: 170 }}>
          <MenuItem value="">Bütün tedarikçiler</MenuItem>
          {(data?.suppliers ?? (supplier ? [supplier] : [])).map((s) => (
            <MenuItem key={s} value={s}>
              {s}
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label="Durum" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 150 }}>
          <MenuItem value="">Bütün girişler</MenuItem>
          <MenuItem value="ACTIVE">Geçerli</MenuItem>
          <MenuItem value="CANCELLED">İptal edilen</MenuItem>
        </TextField>
        <SearchField value={q} onChange={setQ} placeholder="Ürün, stok kodu, fatura no" />
        <RangeFields range={range} onRange={setRange} today={today} />
      </Filters>
      {rangeError && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {rangeError}
        </Alert>
      )}
      {list.isPending && !rangeError && <Loading />}
      <ErrorAlert error={list.error ?? scope.list.error} />

      {data && (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 12, sm: 4 }}>
              <StatTile label="Giriş tutarı" value={fmtMoney(data.total.amount)} note="İptal edilenler hariç" />
            </Grid>
            <Grid size={{ xs: 6, sm: 4 }}>
              <StatTile label="Giriş" value={data.total.entryCount} note="Belge sayısı" />
            </Grid>
            <Grid size={{ xs: 6, sm: 4 }}>
              <StatTile label="Satır" value={data.total.lineCount} />
            </Grid>
          </Grid>
          <Stack data-tour="stok-giris-disa-aktar" direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
            <Typography variant="body2" color="text.secondary">
              {fmtDate(data.from)} – {fmtDate(data.to)} · {data.count} satır
            </Typography>
            <ExportButtons path={`/stock/entries/export${stockQs(filter)}`} name="stok-girisleri" disabled={data.count === 0} />
          </Stack>
          {data.items.length === 0 ? (
            <EmptyState
              title={filtered ? 'Süzgeçlere uyan giriş yok' : 'Bu aralıkta stok girişi yok'}
              text={data.canCreate && !filtered ? 'İlk girişi yapın: ürünü, miktarı ve birim fiyatı yazmanız yeterli.' : 'Süzgeçleri ya da tarih aralığını değiştirin.'}
              action={
                data.canCreate &&
                !filtered && (
                  <Button variant="contained" onClick={() => setAdding(true)}>
                    Stok girişi yap
                  </Button>
                )
              }
            />
          ) : (
            <>
              <Box data-tour="stok-giris-tablo">
                <ResponsiveTable
                  label="Stok girişleri"
                  rows={data.items}
                  rowKey={(e) => e.id}
                  card={(e) => ({
                    label: `${e.productName} · ${fmtDate(e.entryDate)}`,
                    title: e.productName,
                    subtitle: [fmtDate(e.entryDate), e.productCode, e.brand].filter(Boolean).join(' · '),
                    amount: <Money v={e.lineTotal} />,
                    amountLabel: 'Tutar',
                    badge: e.status === 'CANCELLED' ? <StatusBadge status="critical" label="İptal edildi" /> : undefined,
                    fields: [
                      { label: 'Miktar', value: `${fmtQty(e.quantity)} ${e.unit}` },
                      { label: 'Birim fiyat', value: <Money v={e.unitPrice} /> },
                      { label: 'Depo', value: scope.branches.length > 1 ? `${e.warehouseName} · ${e.branchName}` : e.warehouseName },
                      { label: 'Tedarikçi', value: e.supplierName ?? '–' },
                      !!e.invoiceNo && { label: 'Fatura no', value: e.invoiceNo },
                      { label: 'Kaydeden', value: e.createdByName },
                    ],
                    onOpen: () => setOpen(e.entryId),
                  })}
                >
                  <TableContainer component={Card}>
                    <Table size="small" aria-label="Stok girişleri">
                      <TableHead>
                        <TableRow>
                          <TableCell>Gün</TableCell>
                          <TableCell>Ürün</TableCell>
                          <TableCell align="right">Miktar</TableCell>
                          <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                            Birim fiyat
                          </TableCell>
                          <TableCell align="right">Tutar</TableCell>
                          <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>Depo</TableCell>
                          <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>Tedarikçi</TableCell>
                          <TableCell sx={{ display: { xs: 'none', lg: 'table-cell' } }}>Fatura no</TableCell>
                          <TableCell sx={{ display: { xs: 'none', lg: 'table-cell' } }}>Kaydeden</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {data.items.map((e) => (
                          <TableRow key={e.id} hover sx={{ cursor: 'pointer', ...(e.status === 'CANCELLED' ? { opacity: 0.55 } : {}) }} onClick={() => setOpen(e.entryId)}>
                            <TableCell sx={{ whiteSpace: 'nowrap' }}>
                              {fmtDate(e.entryDate)}
                              {e.status === 'CANCELLED' && (
                                <Typography variant="caption" color="error" display="block">
                                  İptal edildi
                                </Typography>
                              )}
                            </TableCell>
                            <TableCell>
                              {e.productName}
                              <Typography variant="caption" color="text.secondary" display="block">
                                {e.productCode}
                                {e.brand ? ` · ${e.brand}` : ''}
                              </Typography>
                            </TableCell>
                            <TableCell align="right" sx={numCell}>
                              {fmtQty(e.quantity)} {e.unit}
                            </TableCell>
                            <TableCell align="right" sx={{ ...numCell, display: { xs: 'none', sm: 'table-cell' } }}>
                              <Money v={e.unitPrice} />
                            </TableCell>
                            <TableCell align="right" sx={numCell}>
                              <Money v={e.lineTotal} />
                            </TableCell>
                            <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                              {e.warehouseName}
                              {scope.branches.length > 1 && (
                                <Typography variant="caption" color="text.secondary" display="block">
                                  {e.branchName}
                                </Typography>
                              )}
                            </TableCell>
                            <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{e.supplierName ?? '–'}</TableCell>
                            <TableCell sx={{ display: { xs: 'none', lg: 'table-cell' } }}>{e.invoiceNo ?? '–'}</TableCell>
                            <TableCell sx={{ display: { xs: 'none', lg: 'table-cell' } }}>{e.createdByName}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </TableContainer>
                </ResponsiveTable>
              </Box>
              <Pager page={data.page} pageSize={data.pageSize} count={data.count} onPage={setPage} />
            </>
          )}
        </>
      )}
      {adding && <EntryDialog scope={scope} selectedWarehouse={validWarehouse} suppliers={data?.suppliers ?? []} onClose={() => setAdding(false)} />}
      {open && <EntryDetailDialog id={open} onClose={() => setOpen(null)} />}
    </>
  );
}
