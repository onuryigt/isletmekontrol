/**
 * Stok girişi: satır satır liste (süzgeç, toplam, CSV ve Excel), çok satırlı
 * giriş penceresi (barkodla ürün seçimi, birim çevrimi, satır tutarı) ve
 * giriş ayrıntısı (gerekçeli iptal).
 */
import { pricedTotal } from '../../../lib/stock';
import { fmtEntryPrice } from './entryPrice';
import { oddQuantity, usualOf, UsualItems } from './UsualItems';
import { PriceEffect, type PriceEffectQuery } from './PriceEffect';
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
  LinearProgress,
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
import { useFormDraft } from '../../../lib/formDraft';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { convertQty, costChangePct, type EntryDetail, fmtQty, fmtUnitCost, type LookupProduct, parseQty, qtyInput, STOCK_INVALIDATE, stockQs, useEntries, useEntry, useEntryUsual, useProductLookup } from '../../../lib/stock';
import type { OpenOrderWarning } from '../../../lib/ledger';
import { OpenOrderDialog } from './OpenOrderDialog';
import { useStockCreate, useStockSave } from './useStockCreate';
import { ApiError } from '../../../api/client';
import {
  initialWarehouse,
  BOLD_MARK,
  BranchSelect,
  DayField,
  ExportButtons,
  Filters,
  kurusOf,
  amountTotal,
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
  withBold,
  warehouseDay,
  scopeDay,
} from './common';
import { t, signMark } from '../../../i18n';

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
  // Gün seçilmediyse deponun şubesinde süren iş günüdür.
  const [pickedEntryDate, setEntryDate] = useState<string | null>(null);
  const entryDate = pickedEntryDate ?? warehouseDay(scope, warehouseId);
  const [supplierName, setSupplierName] = useState('');
  const [invoiceNo, setInvoiceNo] = useState('');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<LineDraft[]>(() => [emptyLine()]);
  const [error, setError] = useState<string | null>(null);
  /** Sunucunun fiyat sapması uyarısı (409 PRICE_DEVIATION): onaylanırsa aynı gövde onayla yeniden gönderilir. */
  const [deviation, setDeviation] = useState<{ body: Record<string, unknown>; message: string; rows: PriceDeviation[] } | null>(null);
  /** Teslim bekleyen sipariş (409 OPEN_ORDER_EXISTS): kişi görüp onaylarsa aynı gövde onayla yeniden gönderilir. */
  const [openOrder, setOpenOrder] = useState<{ body: Record<string, unknown>; warning: OpenOrderWarning } | null>(null);
  const warehouse = warehouses.find((w) => w.id === warehouseId);
  const lookup = useProductLookup(warehouse?.businessId);
  const products = lookup.data?.items ?? [];
  const units = lookup.data?.units ?? [];
  // Yardımcı bilgi: gelmezse (eski sunucu, hata) giriş eskisi gibi yapılır.
  const usual = useEntryUsual(warehouse?.id).data;
  const { create, close, confirmation, request } = useStockCreate(onClose, '/stock/entries', STOCK_INVALIDATE);
  const save = useStockSave((_, body: Record<string, unknown>) => create<EntryDetail>(body), STOCK_INVALIDATE);

  const draft = useFormDraft({
    form: 'stok-girisi',
    request,
    value: lines.some((l) => l.productId) || supplierName.trim() || invoiceNo.trim() || note.trim() ? { warehouseId, entryDate, supplierName, invoiceNo, note, lines } : null,
    save,
    usable: (v) => !v.warehouseId || warehouses.some((w) => w.id === v.warehouseId),
    restore: (v) => {
      setWarehouseId(v.warehouseId);
      setEntryDate(v.entryDate);
      setSupplierName(v.supplierName);
      setInvoiceNo(v.invoiceNo);
      setNote(v.note);
      setLines(v.lines.map((l) => ({ ...l, key: emptyLine().key })));
    },
  });

  const setLine = (key: number, patch: Partial<LineDraft>) => setLines((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const pick = (key: number, p: LookupProduct | null) => {
    setLines((all) => {
      const next = all.map((l) => (l.key === key ? { ...l, productId: p?.id ?? '', brand: p?.brand ?? '', unitId: p ? (p.displayUnitId ?? p.unitId) : '' } : l));
      // Son satıra ürün seçilince yeni boş satır açılır: barkodla art arda okutulabilir.
      return p && next[next.length - 1].key === key && next.length < 100 ? [...next, emptyLine()] : next;
    });
  };
  const filled = lines.filter((l) => l.productId);
  const offered = usualOf(usual, supplierName).filter((i) => products.some((p) => p.id === i.productId) && !lines.some((l) => l.productId === i.productId));
  const addUsual = (items: typeof offered) =>
    setLines((all) => {
      const next = all.filter((l) => l.productId || l.quantity || l.unitPrice);
      for (const i of items) if (next.length < 100) next.push({ ...emptyLine(), productId: i.productId, brand: products.find((p) => p.id === i.productId)?.brand ?? '', quantity: qtyInput(i.quantity), unitId: i.unitId });
      return next.length < 100 ? [...next, emptyLine()] : next;
    });
  const total = amountTotal(filled.map(l => lineTotal(l.quantity, l.unitPrice)));

  /** Son alıştan farklı fiyat yazılan satırlar; maliyeti göremeyene son alış gelmez, etkisi de sorulmaz. */
  const priced = filled.flatMap((l) => {
    const p = products.find((x) => x.id === l.productId);
    const unit = units.find((u) => u.id === l.unitId);
    const stockUnit = p && units.find((u) => u.id === p.unitId);
    const unitPrice = kurusOf(l.unitPrice);
    return p?.lastCost && unit && stockUnit && unitPrice !== null ? [{ line: { productId: p.id, unitId: unit.id, unitPrice }, differs: !!costChangePct(p.lastCost, unitPrice / convertQty(1, unit, stockUnit)) }] : [];
  });
  const effect: PriceEffectQuery | null = warehouse && entryDate && priced.some((x) => x.differs)
    ? { businessId: warehouse.businessId, entryDate, ...(supplierName.trim() ? { supplierName: supplierName.trim() } : {}), lines: priced.map((x) => x.line) }
    : null;

  const submit = () => {
    if (!warehouse) return setError(t('Depoyu seçin.'));
    if (!entryDate) return setError(t('Giriş gününü seçin.'));
    if (filled.length === 0) return setError(t('En az bir ürün satırı ekleyin.'));
    const out: Record<string, unknown>[] = [];
    for (const [i, l] of filled.entries()) {
      const name = products.find((p) => p.id === l.productId)?.name ?? t('{sira}. satır', { sira: i + 1 });
      const quantity = parseQty(l.quantity);
      if (!quantity || quantity <= 0) return setError(t('{name}: miktarı sıfırdan büyük bir sayı olarak girin.', { name }));
      if (!l.unitId) return setError(t('{name}: birimi seçin.', { name }));
      const price = l.unitPrice.trim() ? kurusOf(l.unitPrice) : null;
      if (l.unitPrice.trim() && price === null) return setError(t('{name}: birim fiyat geçerli bir tutar olmalı.', { name }));
      const tracked = products.find((p) => p.id === l.productId)?.trackLots;
      if (tracked && l.expiryDate && l.expiryDate < entryDate) return setError(t('{name}: son kullanma tarihi giriş gününden önce olamaz.', { name }));
      out.push({ productId: l.productId, quantity, unitId: l.unitId, unitPrice: price, brand: l.brand.trim() || null, ...(tracked ? { lotNo: l.lotNo.trim() || null, expiryDate: l.expiryDate || null } : {}) });
    }
    setError(null);
    send({ warehouseId, entryDate, supplierName: supplierName.trim() || null, invoiceNo: invoiceNo.trim() || null, note: note.trim() || null, lines: out, confirmOpenOrder: false });
  };
  const send = (body: Record<string, unknown>) =>
    save.mutate(body, {
      onSuccess: () => {
        draft.clear();
        onClose();
      },
      onError: (err) => {
        if (err instanceof ApiError && err.code === 'PRICE_DEVIATION') {
          const d = err.details as { deviations?: PriceDeviation[] } | undefined;
          setDeviation({ body, message: err.message, rows: d?.deviations ?? [] });
          save.reset();
        } else if (err instanceof ApiError && err.code === 'OPEN_ORDER_EXISTS') {
          const warning = err.details as OpenOrderWarning | undefined;
          if (!warning?.orders?.length) return;
          setOpenOrder({ body, warning });
          save.reset();
        }
      },
    });

  return (
    <Dialog open onClose={save.isPending ? undefined : close} maxWidth="lg" fullWidth>
      <DialogTitle>{t('Stok girişi')}</DialogTitle>
      <DialogContent inert={save.isPending} sx={{ '&&': { pt: 1.5 } }}>
        {draft.notice}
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
            <DayField label={t('Giriş günü')} value={entryDate} onChange={setEntryDate} max={todayKey()} required fullWidth />
          </Grid>
          <Grid size={{ xs: 12, sm: 6, md: 3 }}>
            <Autocomplete
              freeSolo
              size="small"
              options={suppliers}
              inputValue={supplierName}
              onInputChange={(_, v) => setSupplierName(v)}
              renderInput={(params) => <TextField {...params} label={t('Tedarikçi')} placeholder={t('İsteğe bağlı')} slotProps={{ htmlInput: { ...params.inputProps, maxLength: 120 } }} />}
            />
          </Grid>
          <Grid size={{ xs: 12, sm: 6, md: 3 }}>
            <TextField size="small" label={t('Fatura no')} placeholder={t('İsteğe bağlı')} value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 40 } }} />
          </Grid>
        </Grid>

        <Typography variant="subtitle2" sx={{ mt: 2.5, mb: 1 }}>
          {t('Ürünler')}
        </Typography>
        {!warehouse ? (
          <Alert severity="info">{t('Ürün eklemek için önce depoyu seçin.')}</Alert>
        ) : lookup.isPending ? (
          <Loading rows={2} />
        ) : products.length === 0 ? (
          <Alert severity="info">{t('Bu işletmede henüz ürün kartı yok. Önce Ürün kartları ekranından ürün ekleyin.')}</Alert>
        ) : (
          <Stack spacing={1.25} role="group" aria-label={t('Giriş satırları')}>
            {offered.length > 0 && <UsualItems supplier={supplierName.trim()} items={offered} products={products} units={units} some={filled.length > 0} onAdd={addUsual} />}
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
              const odd = p && unit && stockUnit ? oddQuantity(usual, p.id, parseQty(l.quantity), unit, stockUnit) : null;
              return (
                <Box key={l.key} sx={{ display: 'grid', gap: 1, alignItems: 'start', gridTemplateColumns: { xs: '1fr 1fr', md: 'minmax(220px, 3fr) minmax(110px, 1.4fr) 110px 110px 130px 110px 40px' } }}>
                  <Box sx={{ gridColumn: { xs: '1 / -1', md: 'auto' } }}>
                    <ProductPicker products={products} value={l.productId} onChange={(prod) => pick(l.key, prod)} label={t('{sira}. ürün', { sira: i + 1 })} autoFocus={i === 0} fullWidth />
                  </Box>
                  <TextField size="small" label={t('Marka')} value={l.brand} onChange={(e) => setLine(l.key, { brand: e.target.value })} disabled={!p} slotProps={{ htmlInput: { maxLength: 80, 'aria-label': t('{sira}. satır marka', { sira: i + 1 }) } }} />
                  <QtyField label={t('Miktar')} value={l.quantity} onChange={(quantity) => setLine(l.key, { quantity })} disabled={!p} slotProps={{ htmlInput: { 'aria-label': t('{sira}. satır miktar', { sira: i + 1 }) } }} />
                  <TextField select size="small" label={t('Birim')} value={options.some((u) => u.id === l.unitId) ? l.unitId : ''} onChange={(e) => setLine(l.key, { unitId: e.target.value })} disabled={!p}>
                    {options.map((u) => (
                      <MenuItem key={u.id} value={u.id}>
                        {u.abbreviation}
                      </MenuItem>
                    ))}
                  </TextField>
                  <MoneyField
                    label={t('Birim fiyat')}
                    value={l.unitPrice}
                    onChange={(unitPrice) => setLine(l.key, { unitPrice })}
                    disabled={!p}
                    helperText={change !== null && change !== 0 ? t('Son alışa göre {deger}%{miktar}', { deger: change > 0 ? signMark('+') : '', miktar: fmtQty(change) }) : p && p.lastCost !== null && stockUnit && unit ? t('Son alış: {maliyet}', { maliyet: fmtUnitCost(p.lastCost * convertQty(1, unit, stockUnit)) }) : undefined}
                    slotProps={{ htmlInput: { 'aria-label': t('{sira}. satır birim fiyat', { sira: i + 1 }) } }}
                  />
                  <Typography variant="body2" sx={{ ...numCell, pt: 1, textAlign: 'right' }} aria-label={t('{sira}. satır tutarı', { sira: i + 1 })}>
                    {sum === null ? '–' : fmtMoney(sum)}
                  </Typography>
                  <IconButton size="small" aria-label={t('{sira}. satırı sil', { sira: i + 1 })} disabled={lines.length === 1} onClick={() => setLines((all) => all.filter((x) => x.key !== l.key))} sx={{ mt: 0.25 }}>
                    <DeleteOutlineIcon fontSize="small" />
                  </IconButton>
                  {odd && (
                    <Alert severity="warning" sx={{ gridColumn: '1 / -1' }}>
                      {odd}
                    </Alert>
                  )}
                  {p?.trackLots && (
                    <Box sx={{ gridColumn: '1 / -1', display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr 1fr', md: '220px 180px 1fr' }, alignItems: 'start' }}>
                      <TextField
                        size="small"
                        label={t('Parti no')}
                        value={l.lotNo}
                        onChange={(e) => setLine(l.key, { lotNo: e.target.value })}
                        helperText={t('Boş bırakılırsa giriş gününden verilir.')}
                        slotProps={{ htmlInput: { maxLength: 60, 'aria-label': t('{sira}. satır parti no', { sira: i + 1 }) } }}
                      />
                      <DayField label={t('Son kullanma')} value={l.expiryDate} onChange={(expiryDate) => setLine(l.key, { expiryDate })} min={entryDate} />
                      <Typography variant="caption" color="text.secondary" sx={{ pt: 1, display: { xs: 'none', md: 'block' } }}>
                        {t('Parti takipli ürün: çıkışlar en yakın son kullanma tarihli partiden düşer.')}
                      </Typography>
                    </Box>
                  )}
                </Box>
              );
            })}
            <Stack direction="row" justifyContent="space-between" alignItems="center">
              <Button size="small" startIcon={<AddIcon />} onClick={() => setLines((all) => [...all, emptyLine()])} disabled={lines.length >= 100}>
                {t('Satır ekle')}
              </Button>
              <Typography variant="body2" sx={numCell}>
                {withBold(t('{n} ürün · Toplam {tutar}', { n: filled.length, tutar: BOLD_MARK }), <Money v={total} />)}
              </Typography>
            </Stack>
            {effect && !deviation && <PriceEffect query={effect} />}
          </Stack>
        )}

        <TextField size="small" label={t('Not')} value={note} onChange={(e) => setNote(e.target.value)} fullWidth multiline minRows={2} sx={{ mt: 2 }} slotProps={{ htmlInput: { maxLength: 300 } }} />
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
          {t('Barkod okuyucuyla ürün kutusuna okutun: ürün seçilir ve yeni satır açılır. Fiyat girilen satırlar ürünün son alış fiyatını günceller.')}
        </Typography>
        <Box sx={{ mt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error ?? lookup.error} />
        </Box>
      </DialogContent>
      {confirmation}
      {save.isPending && <LinearProgress />}
      <DialogActions>
        <Button disabled={save.isPending} onClick={close}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          {t('Girişi kaydet')}
        </Button>
      </DialogActions>
      {openOrder && (
        <OpenOrderDialog
          warning={openOrder.warning}
          onClose={() => setOpenOrder(null)}
          onSave={() => {
            setOpenOrder(null);
            send({ ...openOrder.body, confirmOpenOrder: true });
          }}
        />
      )}
      {deviation && (
        <Dialog open onClose={save.isPending ? undefined : () => setDeviation(null)} maxWidth="sm" fullWidth aria-labelledby="fiyat-sapmasi-baslik">
          <DialogTitle id="fiyat-sapmasi-baslik">{t('Fiyat son alıştan sapıyor')}</DialogTitle>
          <DialogContent>
            <Alert severity="warning" sx={{ mb: 1.5 }}>
              {deviation.message}
            </Alert>
            <Stack component="ul" spacing={0.5} sx={{ m: 0, pl: 2.5 }} aria-label={t('Sapan satırlar')}>
              {deviation.rows.map((r, index) => (
                <Typography key={`${index}-${r.productId}`} component="li" variant="body2">
                  {r.lastCost == null || r.newCost == null || r.pct == null ? (
                    <><strong>{r.name}</strong> · {fmtUnitCost(r.newCost)} / {r.unit}</>
                  ) : (
                    <>{withBold(t('{urun}: son alış {son}, girilen {yeni}', { urun: BOLD_MARK, son: `${fmtUnitCost(r.lastCost)} / ${r.unit}`, yeni: `${fmtUnitCost(r.newCost)} / ${r.unit}` }), r.name)} ({r.pct > 0 ? '+' : ''}%{fmtQty(r.pct)})</>
                  )}
                </Typography>
              ))}
            </Stack>
            {effect && <Box sx={{ mt: 2 }}><PriceEffect query={effect} show /></Box>}
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setDeviation(null)} disabled={save.isPending}>{t('Fiyatı düzelt')}</Button>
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
              {t('Doğru, kaydet')}
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </Dialog>
  );
}

/** Sunucunun döndürdüğü fiyat sapması satırı (stok birimi başına kuruş). */
interface PriceDeviation {
  line: number | null;
  productId: string;
  name: string;
  unit: string;
  lastCost: number | null;
  newCost: number | null;
  pct: number | null;
}

function EntryDetailDialog({ id, onClose }: { id: string; onClose(): void }) {
  const detail = useEntry(id);
  const [cancelling, setCancelling] = useState(false);
  const cancel = useAccountMutation((api, reason: string) => api.post(`/stock/entries/${id}/cancel`, { reason }), STOCK_INVALIDATE);
  const e = detail.data;
  return (
    <Dialog open onClose={cancel.isPending ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>{t('Stok girişi ayrıntısı')}</DialogTitle>
      <DialogContent>
        {detail.isPending && <Loading rows={2} />}
        <ErrorAlert error={detail.error} />
        {e && (
          <Stack spacing={2}>
            <Stack direction="row" spacing={3} useFlexGap flexWrap="wrap" alignItems="center">
              <Typography variant="body2">
                <strong>{fmtDate(e.entryDate)}</strong> · {e.branchName} · {e.warehouseName}
              </Typography>
              {e.status === 'CANCELLED' ? <StatusBadge status="critical" label={t('İptal edildi')} /> : <StatusBadge status="ahead" label={t('Geçerli')} />}
            </Stack>
            <Typography variant="body2" color="text.secondary">
              {t('Tedarikçi:')}{' '}{e.supplierName ?? t('yazılmamış')}{' '}{t('· Fatura no:')}{' '}{e.invoiceNo ?? t('yazılmamış')} · {e.createdByName}, {fmtDateTime(e.createdAt)}
            </Typography>
            {e.note && <Typography variant="body2">{t('Not:')}{' '}{e.note}</Typography>}
            {e.status === 'CANCELLED' && (
              <Alert severity="warning">
                {t('{kisi} tarafından {zaman} iptal edildi. Gerekçe: {gerekce}', { kisi: e.cancelledByName ?? '', zaman: e.cancelledAt ? fmtDateTime(e.cancelledAt) : '', gerekce: e.cancelReason ?? '' })}
              </Alert>
            )}
            <TableContainer component={Card} variant="outlined">
              <Table size="small" aria-label={t('Giriş satırları')}>
                <TableHead>
                  <TableRow>
                    <TableCell>{t('Ürün')}</TableCell>
                    <TableCell align="right">{t('Miktar')}</TableCell>
                    <TableCell align="right">{t('Birim fiyat')}</TableCell>
                    <TableCell align="right">{t('Tutar')}</TableCell>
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
                        {fmtEntryPrice(l)}
                      </TableCell>
                      <TableCell align="right" sx={numCell}>
                        <Money v={l.lineTotal} />
                      </TableCell>
                    </TableRow>
                  ))}
                  <TableRow>
                    <TableCell colSpan={3} align="right">
                      <strong>{t('Toplam')}</strong>
                    </TableCell>
                    <TableCell align="right" sx={numCell}>
                      <strong>{pricedTotal(e.totalAmount, e.unpricedCount)}</strong>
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
            {t('Girişi iptal et')}
          </Button>
        )}
        <Button onClick={onClose} disabled={cancel.isPending}>{t('Kapat')}</Button>
      </DialogActions>
      {cancelling && (
        <ReasonDialog
          title={t('Stok girişi iptal edilsin mi?')}
          text={t('Girişteki bütün satırlar ters hareketle stoktan düşülür ve ürünlerin son alış fiyatı önceki değerine döner. Kayıt silinmez; iptal edildi olarak görünür.')}
          confirmLabel={t('Girişi iptal et')}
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
  const { range, setRange, error: rangeError, today } = useUrlRange('month', scopeDay(scope));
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
        title={t('Stok girişi')}
        subtitle={t('Satın alınan ürünlerin depoya girişi: miktar, birim fiyat, tedarikçi ve fatura numarasıyla.')}
        action={
          data?.canCreate && (
            <Button data-tour="stok-giris-yeni" variant="contained" startIcon={<AddIcon />} onClick={() => setAdding(true)}>
              {t('Stok girişi yap')}
            </Button>
          )
        }
      />
      <Filters>
        <BranchSelect branches={scope.branches} value={scope.branchId} onChange={scope.setBranchId} allLabel={t('Bütün şubeler')} />
        <WarehouseSelect warehouses={warehouses} value={validWarehouse} onChange={setWarehouseId} allLabel={t('Bütün depolar')} />
        <TextField data-tour="stok-giris-tedarikci" select size="small" label={t('Tedarikçi')} value={!data || data.suppliers.includes(supplier) ? supplier : ''} onChange={(e) => setSupplier(e.target.value)} sx={{ minWidth: 170 }}>
          <MenuItem value="">{t('Bütün tedarikçiler')}</MenuItem>
          {(data?.suppliers ?? (supplier ? [supplier] : [])).map((s) => (
            <MenuItem key={s} value={s}>
              {s}
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label={t('Durum')} value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 150 }}>
          <MenuItem value="">{t('Bütün girişler')}</MenuItem>
          <MenuItem value="ACTIVE">{t('Geçerli')}</MenuItem>
          <MenuItem value="CANCELLED">{t('İptal edilen')}</MenuItem>
        </TextField>
        <SearchField value={q} onChange={setQ} placeholder={t('Ürün, stok kodu, fatura no')} />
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
              <StatTile label={t('Giriş tutarı')} value={pricedTotal(data.total.amount, data.total.unpricedCount)} note={t('İptal edilenler hariç')} />
            </Grid>
            <Grid size={{ xs: 6, sm: 4 }}>
              <StatTile label={t('Giriş|stok')} value={data.total.entryCount} note={t('Belge sayısı')} />
            </Grid>
            <Grid size={{ xs: 6, sm: 4 }}>
              <StatTile label={t('Satır')} value={data.total.lineCount} />
            </Grid>
          </Grid>
          <Stack data-tour="stok-giris-disa-aktar" direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
            <Typography variant="body2" color="text.secondary">
              {fmtDate(data.from)} – {fmtDate(data.to)} · {t('{n} satır', { n: data.count })}
            </Typography>
            <ExportButtons path={`/stock/entries/export${stockQs(filter)}`} name="stok-girisleri" disabled={data.count === 0} />
          </Stack>
          {data.items.length === 0 ? (
            <EmptyState
              title={filtered ? t('Süzgeçlere uyan giriş yok') : t('Bu aralıkta stok girişi yok')}
              text={data.canCreate && !filtered ? t('İlk girişi yapın: ürünü, miktarı ve birim fiyatı yazmanız yeterli.') : t('Süzgeçleri ya da tarih aralığını değiştirin.')}
              action={
                data.canCreate &&
                !filtered && (
                  <Button variant="contained" onClick={() => setAdding(true)}>
                    {t('Stok girişi yap')}
                  </Button>
                )
              }
            />
          ) : (
            <>
              <Box data-tour="stok-giris-tablo">
                <ResponsiveTable
                  label={t('Stok girişleri')}
                  rows={data.items}
                  rowKey={(e) => e.id}
                  card={(e) => ({
                    label: `${e.productName} · ${fmtDate(e.entryDate)}`,
                    title: e.productName,
                    subtitle: [fmtDate(e.entryDate), e.productCode, e.brand].filter(Boolean).join(' · '),
                    amount: <Money v={e.lineTotal} />,
                    amountLabel: t('Tutar'),
                    badge: e.status === 'CANCELLED' ? <StatusBadge status="critical" label={t('İptal edildi')} /> : undefined,
                    fields: [
                      { label: t('Miktar'), value: `${fmtQty(e.quantity)} ${e.unit}` },
                      { label: t('Birim fiyat'), value: fmtEntryPrice(e) },
                      { label: t('Depo'), value: scope.branches.length > 1 ? `${e.warehouseName} · ${e.branchName}` : e.warehouseName },
                      { label: t('Tedarikçi'), value: e.supplierName ?? '–' },
                      !!e.invoiceNo && { label: t('Fatura no'), value: e.invoiceNo },
                      { label: t('Kaydeden'), value: e.createdByName },
                    ],
                    onOpen: () => setOpen(e.entryId),
                  })}
                >
                  <TableContainer component={Card}>
                    <Table size="small" aria-label={t('Stok girişleri')}>
                      <TableHead>
                        <TableRow>
                          <TableCell>{t('Gün')}</TableCell>
                          <TableCell>{t('Ürün')}</TableCell>
                          <TableCell align="right">{t('Miktar')}</TableCell>
                          <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                            {t('Birim fiyat')}
                          </TableCell>
                          <TableCell align="right">{t('Tutar')}</TableCell>
                          <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{t('Depo')}</TableCell>
                          <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{t('Tedarikçi')}</TableCell>
                          <TableCell sx={{ display: { xs: 'none', lg: 'table-cell' } }}>{t('Fatura no')}</TableCell>
                          <TableCell sx={{ display: { xs: 'none', lg: 'table-cell' } }}>{t('Kaydeden')}</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {data.items.map((e) => (
                          <TableRow key={e.id} hover sx={{ cursor: 'pointer', ...(e.status === 'CANCELLED' ? { opacity: 0.55 } : {}) }} onClick={() => setOpen(e.entryId)}>
                            <TableCell sx={{ whiteSpace: 'nowrap' }}>
                              {fmtDate(e.entryDate)}
                              {e.status === 'CANCELLED' && (
                                <Typography variant="caption" color="error" display="block">
                                  {t('İptal edildi')}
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
                              {fmtEntryPrice(e)}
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
