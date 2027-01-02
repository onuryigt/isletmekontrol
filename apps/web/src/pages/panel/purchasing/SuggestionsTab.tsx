/**
 * Sipariş önerisi: seçilen deponun şubesinde kritik/azami seviye, ortalama
 * tüketim, yoldaki miktar ve tedarikçinin teslim takvimine göre önerilen
 * miktarlar; tedarikçi gruplarına ayrılmış, her satırda "neden" açıklaması.
 * Grup başına tek tıkla ya da seçilenlerden toplu taslak sipariş.
 */
import { Alert, Box, Button, Card, Checkbox, Chip, Collapse, Stack, TextField, Typography } from '@mui/material';
import { useLayoutEffect, useMemo, useState } from 'react';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { useSession } from '../../../lib/session';
import { type PurchaseOrder, type SuggestionItem, useSuggestions } from '../../../lib/purchasing';
import { createSafePost, SAVE_TIMEOUT_MS, type SafePost } from '../../../lib/safePost';
import { fmtQty, fmtUnitCost, parseQty, qtyInput } from '../../../lib/stock';
import { Filters, QtyField, useUrlParam, WarehouseSelect } from '../stock/common';
import { coverageState, EmptyCritical } from '../stock/criticalCoverage';
import { DeliveryRisk } from './DeliveryRisk';
import { OverdueOrders, WithoutOrders } from './OverdueOrders';
import { SectionBar, SupplierSelect, usePurchaseMutation } from './parts';
import type { PurchasingCtx } from './PurchasingPage';
import { t } from '../../../i18n';

interface SuggestionPick {
  checked: boolean;
  qty: string;
  supplierId: string;
}

interface DraftPick extends Partial<SuggestionPick> {
  unit: string;
  supplier: string | null;
  suggested: number;
}

type Drafts = { scope: string; rows: Record<string, DraftPick> };

function ItemRow(props: { item: SuggestionItem; pick: SuggestionPick; canOrder: boolean; ctx: PurchasingCtx; businessId: string; target: { warehouseId: string; branchId: string }; onPick(p: Partial<SuggestionPick>): void }) {
  const { item: i, pick } = props;
  const [why, setWhy] = useState(false);
  const u = i.unit.abbreviation;
  const qty = parseQty(pick.qty);
  // Daha erken getiren tedarikçi seçildiyse tutar onun fiyatıyla yazılır.
  const swap = i.risk?.faster ?? i.alternative;
  const switched = swap && pick.supplierId === swap.supplier.id ? swap : null;
  const unitCost = switched ? switched.unitPrice : i.unitCost;
  return (
    <Box sx={{ py: 1.25, borderTop: 1, borderColor: 'divider' }} role="group" aria-label={i.product.name}>
      <Stack direction="row" spacing={1} alignItems="flex-start">
        {props.canOrder && <Checkbox size="small" checked={pick.checked} onChange={(e) => props.onPick({ checked: e.target.checked })} slotProps={{ input: { 'aria-label': t('{name} seç', { name: i.product.name }) } }} sx={{ p: 0.5, mt: 0.25 }} />}
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
            <Typography variant="body2" sx={{ fontWeight: 600 }}>
              {i.product.name}
            </Typography>
            <Chip size="small" color={i.urgency === 'CRITICAL' ? 'error' : 'warning'} label={i.urgency === 'CRITICAL' ? t('Kritik') : t('Yakında')} />
            {i.product.code && (
              <Typography variant="caption" color="text.secondary">
                {i.product.code}
              </Typography>
            )}
            {!!i.requested && <Chip size="small" variant="outlined" label={t('Talep: {talepler}', { talepler: (i.requestNos ?? []).join(', ') || t('onaylı') })} />}
          </Stack>
          <Box component="dl" sx={{ m: 0, mt: 0.5, display: 'grid', gap: 0.5, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(5, 1fr)' } }}>
            {[
              [t('Mevcut'), `${fmtQty(i.stock)} ${u}`],
              [t('Yolda'), `${fmtQty(i.incoming)} ${u}`],
              ...(i.requested ? [[t('Talep bekliyor'), `${fmtQty(i.requested)} ${u}`]] : []),
              [t('Günlük tüketim'), `${fmtQty(i.dailyUse)} ${u}`],
              [t('Teslim günü'), switched ? (switched.arrival ? fmtDate(switched.arrival) : '–') : fmtDate(i.deliveryDate)],
              ...(!switched && i.unitCost !== null && i.priceSource ? [[i.priceSource === 'AGREEMENT' ? t('Anlaşma fiyatı') : t('Son alış'), `${fmtUnitCost(i.unitCost)} / ${u}`]] : []),
              ...(i.estimatedAmount !== null ? [[t('Tahmini tutar'), unitCost === null ? '–' : fmtMoney(Math.round(unitCost * (qty ?? i.quantity)))]] : []),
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
          <WithoutOrders item={i} supplierId={pick.supplierId} canOrder={props.canOrder} onSupplier={(supplierId) => props.onPick({ supplierId })} />
          <DeliveryRisk item={i} target={props.target} supplierId={pick.supplierId} canOrder={props.canOrder} onSupplier={(supplierId) => props.onPick({ supplierId })} onOrder={props.ctx.openOrder} />
          {!switched && i.bestOffer && i.supplier && i.bestOffer.supplier.id !== i.supplier.id && i.unitCost !== null && i.bestOffer.unitPrice < i.unitCost && (
            <Typography variant="body2" sx={{ mt: 0.5 }}>
              {t('Daha ucuzu var: {tedarikci}, {fiyat} / {birim}', { tedarikci: i.bestOffer.supplier.name, fiyat: fmtUnitCost(i.bestOffer.unitPrice), birim: u })}{' '}
              <Button size="small" onClick={() => props.ctx.go('fiyatlar', { gorunum: 'karsilastir', ara: i.product.name })} aria-label={t('{name} fiyatlarını karşılaştır', { name: i.product.name })}>
                {t('Karşılaştır')}
              </Button>
            </Typography>
          )}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} useFlexGap sx={{ mt: 1 }} alignItems={{ sm: 'center' }}>
            <QtyField
              label={t('{name} önerilen miktar', { name: i.product.name })}
              value={pick.qty}
              onChange={(v) => props.onPick({ qty: v })}
              unit={u}
              error={qty === null || qty <= 0}
              disabled={!props.canOrder}
              sx={{ maxWidth: { sm: 200 } }}
            />
            {!i.supplier && props.canOrder && (
              <SupplierSelect
                label={t('{name} tedarikçisi', { name: i.product.name })}
                suppliers={props.ctx.meta.suppliers.filter((s) => s.businessId === props.businessId)}
                value={pick.supplierId}
                onChange={(id) => props.onPick({ supplierId: id })}
              />
            )}
            <Button size="small" onClick={() => setWhy((v) => !v)} aria-expanded={why} aria-controls={`neden-${i.product.id}`}>
              {why ? t('Gerekçeyi gizle') : t('Neden?')}
            </Button>
          </Stack>
          <Collapse in={why} unmountOnExit>
            <Box component="ul" id={`neden-${i.product.id}`} aria-label={t('{name} öneri gerekçesi', { name: i.product.name })} sx={{ m: 0, mt: 1, pl: 2.5 }}>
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

/** Kendi tedarikçisi olan üründe başkası yalnız o öneri hâlâ ekrandaysa geçerlidir: satırın gösterdiğinden başkasına sipariş açılmaz. */
const chosenSupplier = (i: SuggestionItem, picked?: string) => (picked && (!i.supplier || (i.risk?.faster ?? i.alternative)?.supplier.id === picked) ? picked : (i.supplier?.id ?? ''));

/** Başka tedarikçiye çevrilen ürün, grubun tutarına ve en az sipariş sınırına girmez. */
function groupTotals(g: { supplier: { id: string } | null; items: SuggestionItem[]; amount: number | null; minOrderAmount: number | null; belowMinimum: boolean }, picks: Record<string, SuggestionPick>) {
  const moved = g.supplier ? g.items.filter((i) => picks[i.product.id].supplierId !== g.supplier!.id) : [];
  if (!moved.length || g.amount === null) return { amount: g.amount, belowMinimum: g.belowMinimum };
  const amount = g.amount - moved.reduce((s, i) => s + (i.estimatedAmount ?? 0), 0);
  return { amount, belowMinimum: g.minOrderAmount !== null && moved.length < g.items.length && amount < g.minOrderAmount };
}

export function SuggestionsTab({ ctx }: { ctx: PurchasingCtx }) {
  const { meta } = ctx;
  const { accountId } = useSession();
  const warehouses = meta.warehouses.filter((w) => (!ctx.businessId || w.businessId === ctx.businessId) && (!ctx.branchId || w.branchId === ctx.branchId));
  const fallback = warehouses.length === 1 ? warehouses[0].id : (warehouses.filter((w) => w.isSales).length === 1 ? warehouses.find((w) => w.isSales)!.id : '');
  const [depo, setDepo] = useUrlParam('depo');
  const warehouseId = warehouses.some((w) => w.id === depo) ? depo : fallback;
  const [days, setDays] = useUrlParam('gun');
  const coverDays = Number(days) >= 1 && Number(days) <= 90 ? Number(days) : undefined;
  const [without, setWithout] = useUrlParam('gelmez');
  const q = useSuggestions({ warehouseId: warehouseId || undefined, coverDays, withoutOrders: without || undefined });
  const [drafts, setDrafts] = useState<Drafts>({ scope: '', rows: {} });
  const [created, setCreated] = useState<PurchaseOrder[] | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  /** Her tedarikçi kartı (ve depo) ayrı istektir: birinin yanıtı kaybolunca öteki onun kimliğiyle gitmesin. */
  const [requests] = useState(() => new Map<string, SafePost>());
  const create = usePurchaseMutation((api, { card, ...body }: { card: string; warehouseId: string; lines: object[] }) => {
    const key = `${body.warehouseId}|${card}`;
    const safe = requests.get(key) ?? createSafePost({ timeoutMs: SAVE_TIMEOUT_MS });
    requests.set(key, safe);
    return safe.post<{ orders: PurchaseOrder[] }>(api, '/purchasing/suggestions/order', body);
  });
  const data = q.data;
  const businessId = meta.warehouses.find((w) => w.id === warehouseId)?.businessId ?? '';

  // Yalnız elle değiştirilen alanları sakla. Yeniden bağlanınca dokunulmamış
  // miktarlar güncel öneriyi izler; farklı depoya veya birime taslak taşınmaz.
  const scope = JSON.stringify([accountId, businessId, ctx.branchId, warehouseId, coverDays]);
  useLayoutEffect(() => {
    setDrafts((current) => {
      if (current.scope !== scope || (data && !data.canOrder)) return { scope, rows: {} };
      if (!data) return current;
      const rows: Drafts['rows'] = {};
      for (const i of data.items) {
        const row = current.rows[i.product.id];
        if (!row || row.unit !== i.unit.id || row.supplier !== (i.supplier?.id ?? null)) continue;
        const valid = !row.supplierId || meta.suppliers.some(s => s.businessId === businessId && s.id === row.supplierId);
        const changed = row.qty === undefined && row.suggested !== i.quantity;
        rows[i.product.id] = { ...row, suggested: i.quantity, supplierId: valid ? row.supplierId : undefined,
          checked: !changed && valid && row.checked };
      }
      return { scope, rows };
    });
  }, [data, meta.suppliers, businessId, scope]);

  const picks: Record<string, SuggestionPick> = {};
  for (const i of data?.items ?? []) {
    const row = drafts.scope === scope ? drafts.rows[i.product.id] : undefined;
    picks[i.product.id] = { checked: row?.checked ?? false, qty: row?.qty ?? qtyInput(i.quantity),
      supplierId: chosenSupplier(i, row?.supplierId) };
  }
  const edit = (i: SuggestionItem, patch: Partial<SuggestionPick>) => {
    setDrafts((current) => {
      const rows = current.scope === scope ? current.rows : {};
      return { scope, rows: { ...rows, [i.product.id]: { ...rows[i.product.id], ...patch,
        unit: i.unit.id, supplier: i.supplier?.id ?? null, suggested: i.quantity } } };
    });
  };

  const groups = useMemo(() => {
    if (!data) return [];
    return data.suppliers.map((g) => ({ ...g, items: data.items.filter((i) => (i.supplier?.id ?? '') === (g.supplier?.id ?? '')) }));
  }, [data]);

  const order = (card: string, items: SuggestionItem[]) => {
    setFormError(null);
    setCreated(null);
    const lines = [];
    for (const i of items) {
      const p = picks[i.product.id];
      const quantity = p ? parseQty(p.qty) : null;
      if (quantity === null || quantity <= 0) return setFormError(t('{name}: miktar geçersiz.', { name: i.product.name }));
      const supplierId = p?.supplierId || i.supplier?.id;
      if (!supplierId) return setFormError(t('{name} için tedarikçi seçin.', { name: i.product.name }));
      lines.push({ productId: i.product.id, supplierId, quantity });
    }
    if (!lines.length) return setFormError(t('En az bir öneri seçin.'));
    create.mutate({ card, warehouseId, lines }, { onSuccess: (res) => {
      setCreated(res.orders);
      setDrafts((current) => {
        if (current.scope !== scope) return current;
        const rows = { ...current.rows };
        for (const item of items) delete rows[item.product.id];
        return { scope, rows };
      });
    } });
  };

  const selected = data ? data.items.filter((i) => picks[i.product.id]?.checked) : [];

  return (
    <Box>
      <SectionBar title={t('Sipariş önerisi')}>
        {data?.canOrder && (
          <Button variant="contained" disabled={!selected.length || create.isPending || q.isPlaceholderData} onClick={() => order('secilen', selected)}>
            {t('Seçilenlerden sipariş oluştur')}{selected.length ? ` (${selected.length})` : ''}
          </Button>
        )}
      </SectionBar>
      <Filters>
        <WarehouseSelect warehouses={warehouses} value={warehouseId} onChange={setDepo} required />
        <TextField
          size="small"
          type="number"
          label={t('Kaç günlük')}
          value={days}
          placeholder={data ? String(data.coverDays) : ''}
          onChange={(e) => setDays(e.target.value)}
          helperText={t('Takvimi olmayan tedarikçide')}
          slotProps={{ htmlInput: { min: 1, max: 90 }, inputLabel: { shrink: true } }}
          sx={{ width: 150 }}
        />
      </Filters>
      {created && (
        <Alert severity="success" onClose={() => setCreated(null)} sx={{ mb: 2 }}>
          {t('{n} taslak sipariş oluşturuldu:', { n: created.length })}{' '}
          {created.map((o, idx) => (
            <span key={o.id}>
              {idx > 0 && ', '}
              <Button size="small" onClick={() => ctx.openOrder(o.id)} sx={{ minWidth: 0, p: 0, verticalAlign: 'baseline' }}>
                {o.no} ({o.supplier.name})
              </Button>
            </span>
          ))}
          {t('. Onaylayıp tedarikçiye gönderin.')}
        </Alert>
      )}
      {formError && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {formError}
        </Alert>
      )}
      <ErrorAlert error={create.error} />
      {data?.overdue && <OverdueOrders orders={data.overdue} busy={q.isPlaceholderData} onOpen={ctx.openOrder} onIgnore={(ids) => setWithout(ids.join(','))} />}
      {!warehouseId ? (
        <EmptyState title={t('Depo seçin')} text={t('Öneri, seçilen deponun şubesindeki bütün depoların stoğuna ve tüketimine göre hesaplanır.')} />
      ) : q.isPending ? (
        <Loading label={t('Öneriler hesaplanıyor')} />
      ) : q.isError || !data ? (
        <ErrorAlert error={q.error} />
      ) : !data.items.length && ['empty', 'none', 'partial'].includes(coverageState(data)) ? (
        <EmptyCritical coverage={data} filtered={false} fallback={{ title: '', text: '' }} />
      ) : !data.items.length ? (
        <EmptyState
          title={t('Şu an sipariş önerisi yok')}
          text={data.overdue?.length ? t('Yukarıdaki siparişler gelirse yeni siparişe gerek yok.') : t('{name} şubesinde stoklar, bir sonraki teslime kadar kritik seviyenin üstünde kalıyor. Öneri için ürün kartlarında kritik ya da azami seviye tanımlı olmalı.', { name: data.branch.name })}
        />
      ) : (
        <Stack spacing={2}>
          <Typography variant="caption" color="text.secondary">
            {t('Son {gecmisGun} günün tüketimine göre; takvimi olmayan tedarikçide {kapsamGun} günlük ihtiyaç. Taslak siparişler hesaba katılmaz.', { gecmisGun: data.historyDays, kapsamGun: data.coverDays })}
          </Typography>
          {!data.canOrder && <Alert severity="info">{t('Sipariş oluşturmak için bu şubede stok yönetimi izni gerekir.')}</Alert>}
          {groups.map((g) => {
            const name = g.supplier?.name ?? t('Tedarikçisi belli olmayan ürünler');
            const { amount, belowMinimum } = groupTotals(g, picks);
            return (
              <Card key={g.supplier?.id ?? 'none'} variant="outlined" sx={{ p: 1.5 }} component="section" aria-label={name}>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} justifyContent="space-between" alignItems={{ sm: 'center' }}>
                  <Box>
                    <Typography variant="subtitle1" component="h3" sx={{ fontWeight: 600 }}>
                      {name}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {t('{n} ürün', { n: g.count })}
                      {g.deliveryDate ? t(' · ilk teslim {tarih}', { tarih: fmtDate(g.deliveryDate) }) : ''}
                      {amount !== null ? t(' · tahmini {tutar}', { tutar: fmtMoney(amount) }) : ''}
                      {g.minOrderAmount !== null ? t(' · en az sipariş {tutar}', { tutar: fmtMoney(g.minOrderAmount) }) : ''}
                    </Typography>
                  </Box>
                  {data.canOrder && (
                    <Button variant="outlined" size="small" disabled={create.isPending || q.isPlaceholderData} onClick={() => order(g.supplier?.id ?? '', g.items)} aria-label={t('{name} için sipariş oluştur', { name })}>
                      {t('Sipariş oluştur')}
                    </Button>
                  )}
                </Stack>
                {belowMinimum && (
                  <Alert severity="warning" sx={{ mt: 1 }}>
                    {t('Tahmini tutar tedarikçinin en az sipariş tutarının altında; ürün ekleyin ya da miktarı artırın.')}
                  </Alert>
                )}
                <Box sx={{ mt: 1 }}>
                  {g.items.map((i) => (
                    <ItemRow
                      key={i.product.id}
                      item={i}
                      ctx={ctx}
                      businessId={businessId}
                      target={{ warehouseId, branchId: data.branch.id }}
                      canOrder={data.canOrder}
                      pick={picks[i.product.id]}
                      onPick={(p) => edit(i, p)}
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
