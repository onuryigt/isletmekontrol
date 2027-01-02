/**
 * Yeni sipariş ve taslak sipariş düzenleme penceresi.
 */
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';
import { useMemo, useState } from 'react';

import { ErrorAlert, Loading } from '../../../components/common';
import { useFormDraft } from '../../../lib/formDraft';
import { useSafePost } from '../../../lib/safePost';
import type { PurchaseOrder } from '../../../lib/purchasing';
import { qtyInput, useProductLookup } from '../../../lib/stock';
import { DayField, todayKey, WarehouseSelect } from '../stock/common';
import { buildLines, type LineDraft, LinesEditor, newLine, SupplierSelect, usePurchaseMutation } from './parts';
import { purchasePriceInput } from './purchasePrice';
import type { PurchasingCtx } from './PurchasingPage';
import { t } from '../../../i18n';

// ---------------------------------------------------------------------------
// Yeni sipariş ve taslak düzenleme
// ---------------------------------------------------------------------------

export function OrderFormDialog({ ctx, order, onClose, onSaved }: { ctx: PurchasingCtx; order?: PurchaseOrder; onClose(): void; onSaved(o: PurchaseOrder): void }) {
  const { meta } = ctx;
  const warehouses = meta.warehouses.filter((w) => (!ctx.businessId || w.businessId === ctx.businessId) && (!ctx.branchId || w.branchId === ctx.branchId));
  const [warehouseId, setWarehouseId] = useState(order?.warehouse.id ?? (warehouses.length === 1 ? warehouses[0].id : ''));
  const warehouse = meta.warehouses.find((w) => w.id === warehouseId);
  const businessId = order?.businessId ?? warehouse?.businessId;
  const suppliers = meta.suppliers.filter((s) => s.businessId === businessId);
  const [supplierId, setSupplierId] = useState(order?.supplier.id ?? '');
  const [expected, setExpected] = useState(order?.expectedDate ?? '');
  const [note, setNote] = useState(order?.note ?? '');
  const [lines, setLines] = useState<LineDraft[]>(() =>
    order ? order.lines.map((l) => newLine({
      productId: l.product.id, unitId: l.unit.id, qty: qtyInput(l.quantity), price: meta.can.prices ? purchasePriceInput(l.unitPrice) : '',
      original: { id: l.id, productId: l.product.id, unitId: l.unit.id, unitPrice: l.unitPrice, note: l.note },
    })) : [newLine()],
  );
  const [formError, setFormError] = useState<string | null>(null);
  const lookup = useProductLookup(businessId, !!businessId);
  const schedule = suppliers.find((s) => s.id === supplierId)?.schedule;
  /** Gönderilen isteğin kimliği taslakla saklanır: yenilenen sayfa aynı isteği sürdürür, ikinci sipariş açılmaz. */
  const [requestId, setRequestId] = useState<string | null>(null);
  const safe = useSafePost({ onHold: setRequestId });
  const save = usePurchaseMutation((api, body: Record<string, unknown>) => (order ? api.put<PurchaseOrder>(`/purchasing/orders/${order.id}`, body) : safe.post<PurchaseOrder>(api, '/purchasing/orders', body)));
  const products = useMemo(() => lookup.data?.items ?? [], [lookup.data]);
  const draft = useFormDraft({
    form: order ? null : ['siparis', ctx.businessId ?? '', ctx.branchId ?? ''].join('.'),
    value: lines.some((l) => l.productId) || note.trim() ? { warehouseId, supplierId, expected, note, lines } : null,
    save,
    request: {
      id: requestId,
      resume: (id) => {
        safe.resume('/purchasing/orders', id);
        setRequestId(id);
      },
    },
    usable: (v) => !v.warehouseId || warehouses.some((w) => w.id === v.warehouseId),
    restore: (v) => {
      setWarehouseId(v.warehouseId);
      setSupplierId(v.supplierId);
      setExpected(v.expected);
      setNote(v.note);
      setLines(v.lines.map(({ key: _, ...l }) => newLine(l)));
    },
  });

  const submit = () => {
    setFormError(null);
    if (!warehouseId) return setFormError(t('Teslim deposunu seçin.'));
    if (!supplierId) return setFormError(t('Tedarikçiyi seçin.'));
    const built = buildLines(lines, meta.can.prices, !!order);
    if (built.error) return setFormError(built.error);
    const body = { ...(order ? {} : { warehouseId }), supplierId, expectedDate: expected || null, note: note.trim() || null, lines: built.lines };
    save.mutate(body, {
      onSuccess: (saved) => {
        draft.clear();
        onSaved(saved);
      },
    });
  };

  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>{order ? t('Sipariş {no}: düzenle', { no: order.no }) : t('Yeni sipariş')}</DialogTitle>
      <DialogContent>
        {draft.notice}
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr 1fr' } }}>
            <WarehouseSelect
              label={t('Teslim deposu')}
              warehouses={order ? meta.warehouses.filter((w) => w.id === order.warehouse.id) : warehouses}
              value={warehouseId}
              onChange={(id) => {
                setWarehouseId(id);
                setSupplierId('');
              }}
              required
              fullWidth
              disabled={!!order}
            />
            <SupplierSelect suppliers={suppliers} value={supplierId} onChange={setSupplierId} required fullWidth />
            <DayField label={t('Beklenen teslim')} value={expected} onChange={setExpected} min={todayKey()} fullWidth />
          </Box>
          {schedule && !expected && (
            <Typography variant="caption" color="text.secondary">
              {t('Tarih boş bırakılırsa tedarikçinin teslim takviminden ilk teslim günü yazılır.')}
            </Typography>
          )}
          {lookup.isError ? (
            <ErrorAlert error={lookup.error} />
          ) : businessId && lookup.isPending ? (
            <Loading label={t('Ürünler yükleniyor')} rows={1} />
          ) : (
            <LinesEditor
              products={products}
              units={lookup.data?.units ?? []}
              lines={lines}
              onChange={setLines}
              withPrice={meta.can.prices}
              fill={{ businessId, warehouseId }}
              priceHelp={meta.can.prices ? (meta.acceptsSupplierPrices ? t('Fiyat boş bırakılırsa tedarikçinin geçerli fiyatı, yoksa son alış fiyatı yazılır (KDV hariç).') : t('Fiyat boş bırakılırsa ürünün son alış fiyatı yazılır (KDV hariç).')) : undefined}
            />
          )}
          <TextField size="small" label={t('Not')} value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} slotProps={{ htmlInput: { maxLength: 500 } }} />
          {formError && <Alert severity="warning">{formError}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          {order ? t('Değişiklikleri kaydet') : t('Taslak sipariş oluştur')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
