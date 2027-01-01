/** Yeni parçalama: çıkan ürün, giren parçalar, canlı fire ve alışılmış verimle karşılaştırma. */
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { Alert, Box, Button, Card, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, IconButton, MenuItem, Stack, Switch, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { ErrorAlert, Loading } from '../../../components/common';
import { t } from '../../../i18n';
import { fmtPct } from '../../../lib/format';
import { canAny } from '../../../lib/permissions';
import { type Cutting, errorCode, PRODUCTION_INVALIDATE, useCuttingYields } from '../../../lib/production';
import { useAccountMutation } from '../../../lib/queries';
import { useAccess } from '../../../lib/session';
import { fmtQty, type LookupProduct, parseQty, type UnitRef, useProductLookup } from '../../../lib/stock';
import { DayField, initialWarehouse, ProductPicker, QtyField, type StockScope, todayKey, unitsOfFamily, warehouseDay, WarehouseSelect } from '../stock/common';
import { LotSelect } from '../stock/LotSelect';
import { type CutDraft, cuttingBody, type CuttingDraft, cuttingWaste, MAX_CUTS, newCut, shareTotalBp, sharesNeeded } from './cuttingDraft';

const unitOf = (p: LookupProduct | null) => (p ? (p.displayUnitId ?? p.unitId) : '');

function UnitSelect({ product, units, value, onChange, label }: { product?: LookupProduct; units: UnitRef[]; value: string; onChange(id: string): void; label: string }) {
  const options = product ? unitsOfFamily(units, product.family, unitOf(product)) : [];
  return (
    <TextField select size="small" label={t('Birim')} value={options.some((u) => u.id === value) ? value : ''} onChange={(e) => onChange(e.target.value)} disabled={!product} slotProps={{ htmlInput: { 'aria-label': label } }}>
      {options.map((u) => (
        <MenuItem key={u.id} value={u.id}>
          {u.abbreviation}
        </MenuItem>
      ))}
    </TextField>
  );
}

export function NewCuttingDialog({ scope, businessId, onClose }: { scope: StockScope; businessId: string; onClose(id?: string): void }) {
  const access = useAccess();
  const lookup = useProductLookup(businessId);
  const products = lookup.data?.items ?? [];
  const units = lookup.data?.units ?? [];
  const all = scope.warehouses.filter((w) => w.businessId === businessId);
  const sources = all.filter((w) => !scope.branchId || w.branchId === scope.branchId);
  // Yanıtı kaybolan istek yinelenince stok ikinci kez oynamasın diye kimlik pencere boyunca aynıdır.
  const [clientRequestId] = useState(() => crypto.randomUUID());
  const [draft, setD] = useState<Omit<CuttingDraft, 'day'> & { day: string | null }>(() => ({ sourceId: initialWarehouse({ warehouses: all, branchId: scope.branchId }, ''), outputId: '', productId: '', quantity: '', unitId: '', lotId: '', day: null, note: '', shares: false, lines: [newCut()] }));
  // Gün seçilmediyse çıkan deponun şubesinde süren iş günüdür.
  const d: CuttingDraft = { ...draft, day: draft.day ?? warehouseDay(scope, draft.sourceId) };
  const [error, setError] = useState<string | null>(null);
  const save = useAccountMutation((api, body: Record<string, unknown>) => api.post<Cutting>('/production/cuttings', body), PRODUCTION_INVALIDATE);
  const set = (patch: Partial<CuttingDraft>) => {
    setD((x) => ({ ...x, ...patch }));
    if (save.error) save.reset();
  };
  const setLine = (key: number, patch: Partial<CutDraft>) => set({ lines: d.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) });
  const input = products.find((p) => p.id === d.productId);
  const source = all.find((w) => w.id === d.sourceId);
  const yields = useCuttingYields({ businessId, branchId: source?.branchId, productId: d.productId }, !!d.productId && !!source);
  const usual = yields.data?.items.find((y) => y.product.id === d.productId);
  const needed = sharesNeeded(d, products);
  const shares = needed || d.shares;
  const waste = cuttingWaste(d, products, units);
  const unit = units.find((u) => u.id === d.unitId)?.abbreviation ?? '';
  const short = errorCode(save.error) === 'INSUFFICIENT_STOCK';
  const canForce = canAny(access.data, ['STOCK_ADJUST']);
  const total = shareTotalBp(d);
  // Daha önce bu üründen çıkan ve henüz eklenmemiş parçalar tek dokunuşla eklenir.
  const suggested = (usual?.pieces ?? []).filter((p) => products.some((x) => x.id === p.product.id) && !d.lines.some((l) => l.productId === p.product.id));

  const submit = (force: boolean) => {
    const body = cuttingBody(d, products, units);
    if (typeof body === 'string') return setError(body);
    setError(null);
    save.mutate({ clientRequestId, ...body, ...(force ? { force: true } : {}) }, { onSuccess: (c) => onClose(c.id) });
  };

  return (
    <Dialog open onClose={() => !save.isPending && onClose()} maxWidth="md" fullWidth>
      <DialogTitle>{t('Yeni parçalama')}</DialogTitle>
      <DialogContent>
        {lookup.isPending ? (
          <Loading rows={3} />
        ) : lookup.isError ? (
          <ErrorAlert error={lookup.error} onRetry={() => void lookup.refetch()} />
        ) : (
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
              <WarehouseSelect warehouses={sources} value={d.sourceId} onChange={(sourceId) => set({ sourceId, lotId: '', ...(d.outputId === sourceId ? { outputId: '' } : {}) })} label={t('Çıkan depo')} required fullWidth />
              <WarehouseSelect warehouses={all.filter((w) => w.id !== d.sourceId)} value={d.outputId} onChange={(outputId) => set({ outputId })} label={t('Giren depo')} allLabel={t('Çıkan depoyla aynı')} disabled={!d.sourceId} fullWidth />
              <ProductPicker products={products} value={d.productId} onChange={(p) => set({ productId: p?.id ?? '', unitId: unitOf(p), lotId: '' })} label={t('Parçalanan ürün')} required fullWidth />
              <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: '1fr 110px' }}>
                <QtyField label={t('Parçalanan miktar')} value={d.quantity} onChange={(quantity) => set({ quantity })} required disabled={!input} />
                <UnitSelect product={input} units={units} value={d.unitId} onChange={(unitId) => set({ unitId })} label={t('Parçalanan ürünün birimi')} />
              </Box>
              {input?.trackLots && d.sourceId && <LotSelect warehouseId={d.sourceId} productId={d.productId} value={d.lotId} onChange={(lotId) => set({ lotId })} label={t('Önce düşecek parti')} />}
              <DayField label={t('Gün')} value={d.day} onChange={(day) => set({ day })} max={todayKey()} required fullWidth />
              <TextField size="small" label={t('Not')} value={d.note} onChange={(e) => set({ note: e.target.value })} fullWidth slotProps={{ htmlInput: { maxLength: 300 } }} />
            </Box>
            <Stack spacing={1} role="group" aria-label={t('Çıkan parçalar')}>
              <Typography variant="subtitle2">{t('Çıkan parçalar')}</Typography>
              {d.lines.map((l, i) => {
                const p = products.find((x) => x.id === l.productId);
                const was = usual?.pieces.find((x) => x.product.id === l.productId);
                const q = parseQty(l.quantity);
                const [lu, iu, iq] = [units.find((u) => u.id === l.unitId), units.find((u) => u.id === d.unitId), parseQty(d.quantity)];
                const now = p && input && !needed && q && lu && iu && iq ? (q * lu.ratio * 100) / (iq * iu.ratio) : null;
                const hint = [now !== null ? t('girenin {oran} kadarı', { oran: fmtPct(now) }) : '', was?.yieldPercent != null ? t('genelde {oran}', { oran: fmtPct(was.yieldPercent) }) : ''].filter(Boolean).join(' · ');
                return (
                  <Card key={l.key} variant="outlined" sx={{ p: 1.5 }} role="group" aria-label={t('{sira}. parça', { sira: i + 1 })}>
                    <Box sx={{ display: 'grid', gap: 1, alignItems: 'start', gridTemplateColumns: { xs: '1fr 100px 44px', md: `2fr 1fr 100px ${shares ? '120px ' : ''}44px` } }}>
                      <Box sx={{ gridColumn: { xs: '1 / -1', md: 'auto' } }}>
                        <ProductPicker products={products.filter((x) => x.id !== d.productId)} value={l.productId} onChange={(x) => setLine(l.key, { productId: x?.id ?? '', unitId: unitOf(x) })} label={t('{sira}. parça', { sira: i + 1 })} fullWidth />
                      </Box>
                      <QtyField label={t('Miktar')} value={l.quantity} onChange={(quantity) => setLine(l.key, { quantity })} disabled={!p} slotProps={{ htmlInput: { 'aria-label': t('{sira}. parçanın miktarı', { sira: i + 1 }) } }} />
                      <UnitSelect product={p} units={units} value={l.unitId} onChange={(unitId) => setLine(l.key, { unitId })} label={t('{sira}. parçanın birimi', { sira: i + 1 })} />
                      {shares && (
                        <Box sx={{ gridColumn: { xs: '1 / -1', md: 'auto' }, order: { xs: 1, md: 0 } }}>
                          <TextField size="small" label={t('Maliyet payı (%)')} value={l.share} onChange={(e) => setLine(l.key, { share: e.target.value })} fullWidth slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 6, 'aria-label': t('{sira}. parçanın maliyet payı', { sira: i + 1 }) } }} />
                        </Box>
                      )}
                      <IconButton aria-label={t('{sira}. parçayı sil', { sira: i + 1 })} onClick={() => set({ lines: d.lines.length > 1 ? d.lines.filter((x) => x.key !== l.key) : [newCut()] })} sx={{ width: 44, height: 44 }}>
                        <DeleteOutlineIcon fontSize="small" />
                      </IconButton>
                    </Box>
                    {p?.trackLots && (
                      <Box sx={{ display: 'grid', gap: 1, mt: 1, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
                        <TextField size="small" label={t('Parti no')} value={l.lotNo} onChange={(e) => setLine(l.key, { lotNo: e.target.value })} helperText={t('Boşsa kendiliğinden verilir.')} slotProps={{ htmlInput: { maxLength: 60 } }} />
                        <DayField label={t('Son kullanma')} value={l.expiry} onChange={(expiry) => setLine(l.key, { expiry })} fullWidth />
                      </Box>
                    )}
                    {hint && (
                      <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
                        {hint}
                      </Typography>
                    )}
                  </Card>
                );
              })}
              <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
                <Button size="small" startIcon={<AddIcon />} onClick={() => set({ lines: [...d.lines, newCut()] })} disabled={d.lines.length >= MAX_CUTS} sx={{ minHeight: 44 }}>
                  {t('Parça ekle')}
                </Button>
                {suggested.length > 0 && (
                  <Button size="small" onClick={() => set({ lines: [...d.lines.filter((l) => l.productId), ...suggested.map((s) => newCut(s.product.id, unitOf(products.find((p) => p.id === s.product.id)!)))].slice(0, MAX_CUTS) })} sx={{ minHeight: 44 }}>
                    {t('Genelde çıkan {n} parçayı ekle', { n: suggested.length })}
                  </Button>
                )}
              </Stack>
            </Stack>
            <Box>
              <FormControlLabel control={<Switch checked={shares} disabled={needed} onChange={(e) => set({ shares: e.target.checked })} />} label={t('Maliyet payını elle yaz')} />
              <Typography variant="body2" color="text.secondary">
                {needed
                  ? t('Adetle sayılan ya da birimi farklı türden olan üründe maliyet payını yazmak gerekir. Toplam yüzde 100 olmalı.')
                  : shares
                    ? t('Toplam yüzde 100 olmalı. Kemik gibi değeri olmayan parçaya 0 yazın.')
                    : t('Kapalıyken maliyet parçalara ağırlığına göre bölünür.')}
              </Typography>
              {shares && (
                <Typography variant="body2" color={total === 10_000 ? 'success.main' : 'warning.main'} role="status">
                  {t('Payların toplamı: {oran}', { oran: fmtPct(total / 100, 2) })}
                </Typography>
              )}
            </Box>
            {waste && (
              <Alert severity={waste.quantity < 0 ? 'error' : 'info'}>
                {waste.quantity < 0 ? t('Parçaların toplamı parçalanan miktarı geçiyor.') : t('Fire: {miktar} {birim} ({oran})', { miktar: fmtQty(waste.quantity), birim: unit, oran: fmtPct(waste.percent, 2) })}
                {waste.quantity >= 0 && usual?.wastePercent != null ? ` · ${t('genelde {oran}', { oran: fmtPct(usual.wastePercent) })}` : ''}
              </Alert>
            )}
            {error && <Alert severity="error">{error}</Alert>}
            {short ? (
              <Alert severity="warning">
                {(save.error as Error).message}{' '}
                {canForce ? t('Yine de kaydederseniz depo bakiyesi eksiye düşer.') : t('Önce mal girişini yapın ya da stok düzeltme yetkisi olan birine kaydettirin.')}
              </Alert>
            ) : (
              <ErrorAlert error={save.error} />
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={() => onClose()} disabled={save.isPending}>
          {t('Vazgeç')}
        </Button>
        {short && canForce && (
          <Button color="warning" variant="outlined" onClick={() => submit(true)} disabled={save.isPending}>
            {t('Yine de kaydet')}
          </Button>
        )}
        <Button variant="contained" onClick={() => submit(false)} disabled={save.isPending || !lookup.data}>
          {t('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
