/**
 * Sipariş önerisi: seçilen deponun şubesinde kritik/azami seviye, ortalama
 * tüketim, yoldaki miktar ve tedarikçinin teslim takvimine göre önerilen
 * miktarlar; tedarikçi gruplarına ayrılmış, her satırda "neden" açıklaması.
 * Grup başına tek tıkla ya da seçilenlerden toplu taslak sipariş.
 */
import { Alert, Box, Button, Card, Checkbox, Chip, Collapse, Stack, TextField, Typography } from '@mui/material';
import { useEffect, useMemo, useState } from 'react';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { type PurchaseOrder, type SuggestionItem, useSuggestions } from '../../../lib/purchasing';
import { fmtQty, parseQty, qtyInput } from '../../../lib/stock';
import { Filters, QtyField, useUrlParam, WarehouseSelect } from '../stock/common';
import { SectionBar, SupplierSelect, usePurchaseMutation } from './parts';
import type { PurchasingCtx } from './PurchasingPage';

interface SuggestionPick {
  checked: boolean;
  qty: string;
  supplierId: string;
}

function ItemRow(props: { item: SuggestionItem; pick: SuggestionPick; canOrder: boolean; ctx: PurchasingCtx; businessId: string; onPick(p: Partial<SuggestionPick>): void }) {
  const { item: i, pick } = props;
  const [why, setWhy] = useState(false);
  const u = i.unit.abbreviation;
  const qty = parseQty(pick.qty);
  return (
    <Box sx={{ py: 1.25, borderTop: 1, borderColor: 'divider' }} role="group" aria-label={i.product.name}>
      <Stack direction="row" spacing={1} alignItems="flex-start">
        {props.canOrder && <Checkbox size="small" checked={pick.checked} onChange={(e) => props.onPick({ checked: e.target.checked })} slotProps={{ input: { 'aria-label': `${i.product.name} seç` } }} sx={{ p: 0.5, mt: 0.25 }} />}
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
            <Typography variant="body2" sx={{ fontWeight: 600 }}>
              {i.product.name}
            </Typography>
            <Chip size="small" color={i.urgency === 'CRITICAL' ? 'error' : 'warning'} label={i.urgency === 'CRITICAL' ? 'Kritik' : 'Yakında'} />
            {i.product.code && (
              <Typography variant="caption" color="text.secondary">
                {i.product.code}
              </Typography>
            )}
            {!!i.requested && <Chip size="small" variant="outlined" label={`Talep: ${(i.requestNos ?? []).join(', ') || 'onaylı'}`} />}
          </Stack>
          <Box component="dl" sx={{ m: 0, mt: 0.5, display: 'grid', gap: 0.5, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(5, 1fr)' } }}>
            {[
              ['Mevcut', `${fmtQty(i.stock)} ${u}`],
              ['Yolda', `${fmtQty(i.incoming)} ${u}`],
              ...(i.requested ? [['Talep bekliyor', `${fmtQty(i.requested)} ${u}`]] : []),
              ['Günlük tüketim', `${fmtQty(i.dailyUse)} ${u}`],
              ['Teslim günü', fmtDate(i.deliveryDate)],
              ...(i.estimatedAmount !== null ? [['Tahmini tutar', fmtMoney(qty !== null && i.unitCost !== null ? Math.round(i.unitCost * qty) : i.estimatedAmount)]] : []),
            ].map(([k, v]) => (
              <Box key={k}>
                <Typography component="dt" variant="caption" color="text.secondary">
                  {k}
                </Typography>
                <Typography component="dd" variant="body2" sx={{ m: 0, fontVariantNumeric: 'tabular-nums' }}>
                  {v}
                </Typography>
              </Box>
            ))}
          </Box>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} useFlexGap sx={{ mt: 1 }} alignItems={{ sm: 'center' }}>
            <QtyField
              label={`${i.product.name} önerilen miktar`}
              value={pick.qty}
              onChange={(v) => props.onPick({ qty: v })}
              unit={u}
              error={qty === null || qty <= 0}
              disabled={!props.canOrder}
              sx={{ maxWidth: { sm: 200 } }}
            />
            {!i.supplier && props.canOrder && (
              <SupplierSelect
                label={`${i.product.name} tedarikçisi`}
                suppliers={props.ctx.meta.suppliers.filter((s) => s.businessId === props.businessId)}
                value={pick.supplierId}
                onChange={(id) => props.onPick({ supplierId: id })}
              />
            )}
            <Button size="small" onClick={() => setWhy((v) => !v)} aria-expanded={why} aria-controls={`neden-${i.product.id}`}>
              {why ? 'Gerekçeyi gizle' : 'Neden?'}
            </Button>
          </Stack>
          <Collapse in={why} unmountOnExit>
            <Box component="ul" id={`neden-${i.product.id}`} aria-label={`${i.product.name} öneri gerekçesi`} sx={{ m: 0, mt: 1, pl: 2.5 }}>
              {i.why.map((w) => (
                <Typography key={w} component="li" variant="body2" color="text.secondary">
                  {w}
                </Typography>
              ))}
            </Box>
          </Collapse>
          {i.deviations.length > 0 && (
            <Stack spacing={0.5} sx={{ mt: 1 }}>
              {i.deviations.map((d) => (
                <Alert key={d} severity="warning" sx={{ py: 0 }}>
                  {d}
                </Alert>
              ))}
            </Stack>
          )}
        </Box>
      </Stack>
    </Box>
  );
}

export function SuggestionsTab({ ctx }: { ctx: PurchasingCtx }) {
  const { meta } = ctx;
  const warehouses = meta.warehouses.filter((w) => (!ctx.businessId || w.businessId === ctx.businessId) && (!ctx.branchId || w.branchId === ctx.branchId));
  const fallback = warehouses.length === 1 ? warehouses[0].id : (warehouses.filter((w) => w.isSales).length === 1 ? warehouses.find((w) => w.isSales)!.id : '');
  const [depo, setDepo] = useUrlParam('depo');
  const warehouseId = warehouses.some((w) => w.id === depo) ? depo : fallback;
  const [days, setDays] = useUrlParam('gun');
  const coverDays = Number(days) >= 1 && Number(days) <= 90 ? Number(days) : undefined;
  const q = useSuggestions({ warehouseId: warehouseId || undefined, coverDays });
  const [picks, setPicks] = useState<Record<string, SuggestionPick>>({});
  const [created, setCreated] = useState<PurchaseOrder[] | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const create = usePurchaseMutation((api, body: unknown) => api.post<{ orders: PurchaseOrder[] }>('/purchasing/suggestions/order', body));
  const data = q.data;
  const businessId = meta.warehouses.find((w) => w.id === warehouseId)?.businessId ?? '';

  // Yeni öneri listesinde önerilen miktarlar düzenleme alanına yazılır.
  useEffect(() => {
    if (!data) return;
    setPicks(Object.fromEntries(data.items.map((i) => [i.product.id, { checked: false, qty: qtyInput(i.quantity), supplierId: i.supplier?.id ?? '' }])));
  }, [data]);

  const groups = useMemo(() => {
    if (!data) return [];
    return data.suppliers.map((g) => ({ ...g, items: data.items.filter((i) => (i.supplier?.id ?? '') === (g.supplier?.id ?? '')) }));
  }, [data]);

  const order = (items: SuggestionItem[]) => {
    setFormError(null);
    setCreated(null);
    const lines = [];
    for (const i of items) {
      const p = picks[i.product.id];
      const quantity = p ? parseQty(p.qty) : null;
      if (quantity === null || quantity <= 0) return setFormError(`${i.product.name}: miktar geçersiz.`);
      const supplierId = i.supplier?.id ?? p?.supplierId;
      if (!supplierId) return setFormError(`${i.product.name} için tedarikçi seçin.`);
      lines.push({ productId: i.product.id, supplierId, quantity });
    }
    if (!lines.length) return setFormError('En az bir öneri seçin.');
    create.mutate({ warehouseId, lines }, { onSuccess: (res) => setCreated(res.orders) });
  };

  const selected = data ? data.items.filter((i) => picks[i.product.id]?.checked) : [];

  return (
    <Box>
      <SectionBar title="Sipariş önerisi">
        {data?.canOrder && (
          <Button variant="contained" disabled={!selected.length || create.isPending} onClick={() => order(selected)}>
            Seçilenlerden sipariş oluştur{selected.length ? ` (${selected.length})` : ''}
          </Button>
        )}
      </SectionBar>
      <Filters>
        <WarehouseSelect warehouses={warehouses} value={warehouseId} onChange={setDepo} required />
        <TextField
          size="small"
          type="number"
          label="Kaç günlük"
          value={days}
          placeholder={data ? String(data.coverDays) : ''}
          onChange={(e) => setDays(e.target.value)}
          helperText="Takvimi olmayan tedarikçide"
          slotProps={{ htmlInput: { min: 1, max: 90 }, inputLabel: { shrink: true } }}
          sx={{ width: 150 }}
        />
      </Filters>
      {created && (
        <Alert severity="success" onClose={() => setCreated(null)} sx={{ mb: 2 }}>
          {created.length} taslak sipariş oluşturuldu:{' '}
          {created.map((o, idx) => (
            <span key={o.id}>
              {idx > 0 && ', '}
              <Button size="small" onClick={() => ctx.openOrder(o.id)} sx={{ minWidth: 0, p: 0, verticalAlign: 'baseline' }}>
                {o.no} ({o.supplier.name})
              </Button>
            </span>
          ))}
          . Onaylayıp tedarikçiye gönderin.
        </Alert>
      )}
      {formError && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {formError}
        </Alert>
      )}
      <ErrorAlert error={create.error} />
      {!warehouseId ? (
        <EmptyState title="Depo seçin" text="Öneri, seçilen deponun şubesindeki bütün depoların stoğuna ve tüketimine göre hesaplanır." />
      ) : q.isPending ? (
        <Loading label="Öneriler hesaplanıyor" />
      ) : q.isError || !data ? (
        <ErrorAlert error={q.error} />
      ) : !data.items.length ? (
        <EmptyState
          title="Şu an sipariş önerisi yok"
          text={`${data.branch.name} şubesinde stoklar, bir sonraki teslime kadar kritik seviyenin üstünde kalıyor. Öneri için ürün kartlarında kritik ya da azami seviye tanımlı olmalı.`}
        />
      ) : (
        <Stack spacing={2}>
          <Typography variant="caption" color="text.secondary">
            Son {data.historyDays} günün tüketimine göre; takvimi olmayan tedarikçide {data.coverDays} günlük ihtiyaç. Taslak siparişler hesaba katılmaz.
          </Typography>
          {!data.canOrder && <Alert severity="info">Sipariş oluşturmak için bu şubede stok yönetimi izni gerekir.</Alert>}
          {groups.map((g) => {
            const name = g.supplier?.name ?? 'Tedarikçisi belli olmayan ürünler';
            return (
              <Card key={g.supplier?.id ?? 'none'} variant="outlined" sx={{ p: 1.5 }} component="section" aria-label={name}>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} justifyContent="space-between" alignItems={{ sm: 'center' }}>
                  <Box>
                    <Typography variant="subtitle1" component="h3" sx={{ fontWeight: 600 }}>
                      {name}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {g.count} ürün
                      {g.deliveryDate ? ` · ilk teslim ${fmtDate(g.deliveryDate)}` : ''}
                      {g.amount !== null ? ` · tahmini ${fmtMoney(g.amount)}` : ''}
                      {g.minOrderAmount !== null ? ` · en az sipariş ${fmtMoney(g.minOrderAmount)}` : ''}
                    </Typography>
                  </Box>
                  {data.canOrder && (
                    <Button variant="outlined" size="small" disabled={create.isPending} onClick={() => order(g.items)} aria-label={`${name} için sipariş oluştur`}>
                      Sipariş oluştur
                    </Button>
                  )}
                </Stack>
                {g.belowMinimum && (
                  <Alert severity="warning" sx={{ mt: 1 }}>
                    Tahmini tutar tedarikçinin en az sipariş tutarının altında; ürün ekleyin ya da miktarı artırın.
                  </Alert>
                )}
                <Box sx={{ mt: 1 }}>
                  {g.items.map((i) => (
                    <ItemRow
                      key={i.product.id}
                      item={i}
                      ctx={ctx}
                      businessId={businessId}
                      canOrder={data.canOrder}
                      pick={picks[i.product.id] ?? { checked: false, qty: qtyInput(i.quantity), supplierId: '' }}
                      onPick={(p) => setPicks((all) => ({ ...all, [i.product.id]: { ...(all[i.product.id] ?? { checked: false, qty: qtyInput(i.quantity), supplierId: '' }), ...p } }))}
                    />
                  ))}
                </Box>
              </Card>
            );
          })}
        </Stack>
      )}
    </Box>
  );
}
