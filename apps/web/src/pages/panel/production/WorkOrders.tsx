/**
 * İş emirleri: durum süzgeci ve özet, arama, tarih aralığı, Excel çıktısı;
 * yeni iş emri (canlı malzeme ihtiyacı ve eksik uyarısı); ayrıntı penceresi
 * (işlem düğmeleri, üretim kaydı, olay zaman çizelgesi, partili hareketler).
 */
import AddIcon from '@mui/icons-material/Add';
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
  Divider,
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
import { useMemo, useState } from 'react';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { StatTile } from '../../../components/ui';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../lib/format';
import {
  ACTION_ORDER,
  errorCode,
  EVENT_LABEL,
  fmtDiff,
  fmtMinutes,
  PRODUCTION_INVALIDATE,
  type ProductionSuggestion,
  STEP_ACTION_LABEL,
  STEP_TONE,
  type StepAction,
  useProductionLines,
  useProductionRecipes,
  useRequirement,
  useWorkOrder,
  useWorkOrderPreview,
  useWorkOrders,
  WORK_ORDER_FILTERS,
  type WorkOrder,
  type WorkOrderAction,
  type WorkOrderDetail,
  type WorkOrderStep,
  workOrdersExportPath,
} from '../../../lib/production';
import { useAccountMutation } from '../../../lib/queries';
import { useSafePost } from '../../../lib/safePost';
import { fmtQty, parseQty, qtyInput } from '../../../lib/stock';
import { useDebounced } from '../../../lib/useDebounced';
import { DayField, ExportButtons, Filters, numCell, QtyField, ReasonDialog, SearchField, type StockScope, todayKey, useUrlParam, useWarehouseDay, WarehouseSelect } from '../stock/common';
import { Progress, RequirementTable, StatusChip } from './parts';
import { ProductionSuggest } from './ProductionSuggest';
import { t as translate, tx, signMark } from '../../../i18n';

const ACTION_LABEL: Record<WorkOrderAction, string> = {
  start: tx('Başlat'),
  record: tx('Üretim kaydet'),
  stop: tx('Durdur'),
  complete: tx('Tamamla'),
  cancel: tx('İptal et'),
  reverse: tx('Geri al|kayıt'),
};

// ---------------------------------------------------------------------------
// Liste
// ---------------------------------------------------------------------------

export function WorkOrdersTab({ scope }: { scope: StockScope }) {
  const [status, setStatus] = useUrlParam('durum', 'OPEN');
  const [from, setFrom] = useUrlParam('bas');
  const [to, setTo] = useUrlParam('bit');
  const [q, setQ] = useState('');
  const query = useDebounced(q.trim());
  const [open, setOpen] = useUrlParam('emir');
  // Öneriden açılırsa iş emri onunla dolu gelir.
  const [creating, setCreating] = useState<boolean | ProductionSuggestion>(false);
  const filter = { branchId: scope.branchId || undefined, businessId: scope.branchId ? undefined : scope.businessId, status, from: from || undefined, to: to || undefined, q: query || undefined };
  const list = useWorkOrders(filter);
  const data = list.data;
  const s = data?.summary;
  const rangeError = from && to && from > to ? translate('Başlangıç günü bitişten sonra olamaz.') : null;
  const seesCost = !!data?.items.some((o) => o.totalCost !== null);

  return (
    <>
      {s && (
        <Box sx={{ display: 'grid', gap: 1.5, mb: 2, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' } }}>
          <StatTile label={translate('Açık iş emri')} value={s.open} />
          <StatTile label={translate('Üretimde')} value={s.inProgress} />
          <StatTile label={translate('Planlanan')} value={s.planned} note={s.paused ? translate('{n} durduruldu', { n: s.paused }) : undefined} />
          <StatTile label={translate('Tamamlanan')} value={s.completed} />
        </Box>
      )}
      <ProductionSuggest businessId={filter.businessId} branchId={filter.branchId} onCreate={data?.canCreate && scope.businessId ? setCreating : undefined} />
      <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap" role="group" aria-label={translate('Durum süzgeci')} sx={{ mb: 1.5 }}>
        {WORK_ORDER_FILTERS.map((f) => (
          <Chip key={f.key} label={translate(f.label)} clickable color={status === f.key ? 'primary' : 'default'} variant={status === f.key ? 'filled' : 'outlined'} onClick={() => setStatus(f.key)} aria-pressed={status === f.key} />
        ))}
      </Stack>
      <Filters>
        <SearchField value={q} onChange={setQ} placeholder={translate('İş emri no, reçete ya da parti')} />
        <DayField label={translate('Plan tarihi başı')} value={from} onChange={setFrom} />
        <DayField label={translate('Plan tarihi sonu')} value={to} onChange={setTo} />
        {(from || to) && (
          <Button size="small" onClick={() => { setFrom(''); setTo(''); }}>
            {translate('Tarihleri temizle')}
          </Button>
        )}
        <Box sx={{ flex: 1 }} />
        <ExportButtons path={workOrdersExportPath(filter)} name="is-emirleri" disabled={!data?.items.length} />
        {data?.canCreate && scope.businessId && (
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating(true)}>
            {translate('Yeni iş emri')}
          </Button>
        )}
      </Filters>
      {rangeError && <Alert severity="warning" sx={{ mb: 2 }}>{rangeError}</Alert>}
      {list.isPending ? (
        <Loading rows={4} />
      ) : list.isError ? (
        <ErrorAlert error={list.error} onRetry={() => list.refetch()} />
      ) : !data || data.items.length === 0 ? (
        <EmptyState
          title={status === 'OPEN' && !query && !from && !to ? translate('Açık iş emri yok') : translate('Bu süzgece uyan iş emri yok')}
          text={translate('İş emri, yarı mamul reçetesinden açılır: başlatınca üretim kaydedilir, malzeme düşer, ürün depoya girer.')}
          action={
            data?.canCreate && scope.businessId ? (
              <Button variant="outlined" onClick={() => setCreating(true)}>
                {translate('İş emri aç')}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <TableContainer component={Card} sx={{ overflowX: 'auto' }}>
          <Table size="small" aria-label={translate('İş emirleri')}>
            <TableHead>
              <TableRow>
                <TableCell>{translate('İş emri')}</TableCell>
                <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{translate('Plan tarihi')}</TableCell>
                <TableCell>{translate('Durum')}</TableCell>
                <TableCell>{translate('İlerleme')}</TableCell>
                <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{translate('Hat / depo')}</TableCell>
                {seesCost && (
                  <TableCell align="right" sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                    {translate('Maliyet')}
                  </TableCell>
                )}
              </TableRow>
            </TableHead>
            <TableBody>
              {data.items.map((o) => (
                <OrderRow key={o.id} o={o} seesCost={seesCost} onOpen={() => setOpen(o.id)} />
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      {data?.truncated && (
        <Alert severity="info" sx={{ mt: 1 }}>
          {translate('İlk 500 iş emri gösteriliyor; süzgeçleri daraltın.')}
        </Alert>
      )}
      {creating && scope.businessId && (
        <NewWorkOrderDialog
          scope={scope}
          businessId={scope.businessId}
          draft={creating === true ? undefined : creating}
          onClose={(id) => {
            setCreating(false);
            if (id) setOpen(id);
          }}
        />
      )}
      {open && <WorkOrderDialog id={open} onClose={() => setOpen('')} />}
    </>
  );
}

function OrderRow({ o, seesCost, onOpen }: { o: WorkOrder; seesCost: boolean; onOpen(): void }) {
  return (
    <TableRow hover sx={{ cursor: 'pointer' }} onClick={onOpen}>
      <TableCell>
        <Link component="button" type="button" underline="hover" onClick={(e) => { e.stopPropagation(); onOpen(); }} aria-label={translate('İş emri #{no} ayrıntısı', { no: o.no })} sx={{ textAlign: 'left' }}>
          #{o.no} · {o.recipe.name}
        </Link>
        <Typography variant="caption" color="text.secondary" display="block">
          {fmtQty(o.producedQuantity)} / {fmtQty(o.plannedQuantity)} {o.product.unit}
          {o.lotNo ? translate(' · Parti {parti}', { parti: o.lotNo }) : ''}
          {o.steps ? translate(' · Adım {biten}/{toplam}{simdiki}', { biten: o.steps.closed, toplam: o.steps.total, simdiki: o.steps.current ? ` (${o.steps.current})` : '' }) : ''}
          <Box component="span" sx={{ display: { sm: 'none' } }}> · {fmtDate(o.plannedDate)}</Box>
        </Typography>
      </TableCell>
      <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' }, whiteSpace: 'nowrap' }}>{fmtDate(o.plannedDate)}</TableCell>
      <TableCell>
        <StatusChip status={o.status} label={o.statusLabel} />
      </TableCell>
      <TableCell>
        <Progress value={o.progress} label={translate('İş emri #{no} ilerlemesi', { no: o.no })} />
      </TableCell>
      <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>
        {o.line?.name ?? translate('Hat yok')}
        <Typography variant="caption" color="text.secondary" display="block">
          {o.branch.name} · {o.sourceWarehouse.name}
        </Typography>
      </TableCell>
      {seesCost && (
        <TableCell align="right" sx={{ ...numCell, display: { xs: 'none', md: 'table-cell' } }}>
          {o.totalCost === null ? '–' : fmtMoney(o.totalCost)}
          {o.costIncomplete && (
            <Typography variant="caption" color="warning.main" display="block">
              {translate('eksik maliyet')}
            </Typography>
          )}
        </TableCell>
      )}
    </TableRow>
  );
}

// ---------------------------------------------------------------------------
// Yeni iş emri
// ---------------------------------------------------------------------------

function NewWorkOrderDialog({ scope, businessId, draft, onClose }: { scope: StockScope; businessId: string; draft?: ProductionSuggestion; onClose(id?: string): void }) {
  const recipes = useProductionRecipes(businessId);
  const usable = (recipes.data?.items ?? []).filter((r) => !r.archived && r.lineCount > 0 && r.productId);
  const warehouses = scope.warehouses.filter((w) => w.businessId === businessId && (!scope.branchId || w.branchId === scope.branchId));
  const [recipeId, setRecipeId] = useState(draft?.recipe.id ?? '');
  const [sourceId, setSourceId] = useState(() => {
    const own = draft ? warehouses.filter((w) => w.branchId === draft.branch.id) : warehouses;
    return own.find((w) => w.id === draft?.last?.sourceWarehouseId)?.id ?? (own.length === 1 ? own[0].id : '');
  });
  /** Son iş emrindeki ürün deposu ve hat, yalnız malzeme deposu da aynıysa geçerlidir. */
  const last = draft?.last?.sourceWarehouseId === sourceId ? draft.last : null;
  const source = warehouses.find((w) => w.id === sourceId);
  const [outputId, setOutputId] = useState(() => (last && last.outputWarehouseId !== sourceId && scope.warehouses.some((w) => w.id === last.outputWarehouseId && w.branchId === draft?.branch.id) ? last.outputWarehouseId : ''));
  const lines = useProductionLines({ branchId: source?.branchId }, !!source);
  const [lineId, setLineId] = useState(last?.lineId ?? '');
  const [plannedDate, setPlannedDate] = useState(todayKey());
  const [qty, setQty] = useState(draft ? qtyInput(draft.quantity) : '');
  const [lotNo, setLotNo] = useState('');
  const [expiry, setExpiry] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const recipe = usable.find((r) => r.id === recipeId);
  const quantity = parseQty(qty);
  const debounced = useDebounced(quantity);
  const req = useRequirement(recipeId, sourceId, debounced);
  const safe = useSafePost();
  const save = useAccountMutation((api, body: Record<string, unknown>) => safe.post<WorkOrderDetail>(api, '/production/work-orders', body), PRODUCTION_INVALIDATE);
  const lineOptions = (lines.data?.items ?? []).filter((l) => !l.archived);

  const submit = () => {
    if (!recipeId) return setError(translate('Reçeteyi seçin.'));
    if (!sourceId) return setError(translate('Malzemenin düşeceği depoyu seçin.'));
    if (!quantity || quantity <= 0) return setError(translate('Üretilecek miktarı sıfırdan büyük bir sayı olarak girin.'));
    if (!plannedDate) return setError(translate('Plan tarihini seçin.'));
    setError(null);
    save.mutate(
      {
        recipeId,
        sourceWarehouseId: sourceId,
        outputWarehouseId: outputId || null,
        // Son iş emrinden gelen hat arşivlenmiş olabilir.
        lineId: lines.data && !lineOptions.some((l) => l.id === lineId) ? null : lineId || null,
        plannedDate,
        quantity,
        lotNo: lotNo.trim() || null,
        expiryDate: expiry || null,
        note: note.trim() || null,
      },
      { onSuccess: (d) => onClose(d.order.id) },
    );
  };

  return (
    <Dialog open onClose={save.isPending ? undefined : () => onClose()} maxWidth="md" fullWidth>
      <DialogTitle>{translate('Yeni iş emri')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {recipes.isPending ? (
            <Loading rows={1} />
          ) : recipes.isError ? (
            <ErrorAlert error={recipes.error} onRetry={() => recipes.refetch()} />
          ) : usable.length === 0 ? (
            <Alert severity="info">{translate('Üretilebilecek yarı mamul reçetesi yok. Stok ▸ Reçeteler ekranında yarı mamul reçetesi yazın.')}</Alert>
          ) : (
            <TextField select size="small" label={translate('Reçete')} value={recipeId} onChange={(e) => setRecipeId(e.target.value)} required fullWidth>
              {usable.map((r) => (
                <MenuItem key={r.id} value={r.id}>
                  {r.name}
                  {r.category ? ` · ${r.category.name}` : ''}{' '}{translate('(verim {miktar} {birim})', { miktar: fmtQty(r.yieldQuantity), birim: r.unit })}
                </MenuItem>
              ))}
            </TextField>
          )}
          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
            <WarehouseSelect warehouses={warehouses} value={sourceId} onChange={(id) => { setSourceId(id); setOutputId(''); setLineId(''); }} label={translate('Malzeme deposu')} required fullWidth />
            <WarehouseSelect
              warehouses={scope.warehouses.filter((w) => w.businessId === businessId && w.id !== sourceId)}
              value={outputId}
              onChange={setOutputId}
              label={translate('Ürün deposu')}
              allLabel={translate('Malzeme deposuyla aynı')}
              disabled={!source}
              fullWidth
            />
            {(() => {
              const out = scope.warehouses.find((w) => w.id === outputId);
              return out && source && out.branchId !== source.branchId ? (
                <Alert severity="info" sx={{ gridColumn: '1 / -1' }}>
                  {translate('Ürün doğrudan {sube} şubesinin deposuna girer; ayrıca transfer gerekmez.', { sube: out.branchName })}
                </Alert>
              ) : null;
            })()}
            <TextField select size="small" label={translate('Üretim hattı')} value={lineOptions.some((l) => l.id === lineId) ? lineId : ''} onChange={(e) => setLineId(e.target.value)} disabled={!source} fullWidth>
              <MenuItem value="">{translate('Hat seçilmedi')}</MenuItem>
              {lineOptions.map((l) => (
                <MenuItem key={l.id} value={l.id}>
                  {l.name}
                </MenuItem>
              ))}
            </TextField>
            <DayField label={translate('Plan tarihi')} value={plannedDate} onChange={setPlannedDate} required fullWidth />
            <QtyField label={translate('Üretilecek miktar')} value={qty} onChange={setQty} unit={recipe?.unit} required fullWidth />
            <TextField size="small" label={translate('Parti no')} placeholder={recipe ? translate('Boşsa üretim günüyle verilir') : undefined} value={lotNo} onChange={(e) => setLotNo(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 60 } }} />
            <DayField label={translate('Son kullanma')} value={expiry} onChange={setExpiry} fullWidth />
            <TextField size="small" label={translate('Not')} value={note} onChange={(e) => setNote(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 500 } }} />
          </Box>
          {recipeId && sourceId && quantity ? (
            req.isPending ? (
              <Loading rows={2} label={translate('Malzeme ihtiyacı hesaplanıyor')} />
            ) : req.isError ? (
              <ErrorAlert error={req.error} onRetry={() => req.refetch()} />
            ) : req.data ? (
              <RequirementTable
                data={req.data}
                help={source && {
                  target: { warehouseId: source.id, branchId: source.branchId },
                  unit: recipe?.unit ?? '',
                  onQuantity: (n) => setQty(qtyInput(n)),
                  onProduce: (id, n) => {
                    if (!usable.some((r) => r.id === id)) return;
                    setRecipeId(id);
                    // Yarı mamul, malzemenin düşeceği depoya girmeli; önceki ürünün deposu ona ait değildir.
                    setOutputId('');
                    setQty(qtyInput(n));
                    setLotNo('');
                    setExpiry('');
                  },
                }}
              />
            ) : null
          ) : (
            <Typography variant="body2" color="text.secondary">
              {translate('Reçete, depo ve miktarı seçince malzeme ihtiyacı ve depodaki miktar burada görünür.')}
            </Typography>
          )}
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={() => onClose()} disabled={save.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          {translate('İş emrini aç')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Üretim kaydı ve tamamlama
// ---------------------------------------------------------------------------

export function RecordDialog({ order, mode, onClose }: { order: WorkOrder; mode: 'record' | 'complete'; onClose(): void }) {
  const remaining = Math.max(0, order.plannedQuantity - order.producedQuantity);
  const canPost = mode === 'record' || order.status === 'IN_PROGRESS';
  const [qty, setQty] = useState(mode === 'record' && remaining ? String(remaining).replace('.', ',') : '');
  const ownDay = useWarehouseDay(order.sourceWarehouse.id);
  // Gün seçilmediyse malzeme deposunun şubesinde süren iş günüdür.
  const [pickedDay, setDay] = useState<string | null>(null);
  const day = pickedDay ?? ownDay;
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const quantity = parseQty(qty);
  const settled = useDebounced(quantity);
  const preview = useWorkOrderPreview(order.id, canPost ? settled : null);
  const save = useAccountMutation((api, body: Record<string, unknown>) => api.post<WorkOrderDetail>(`/production/work-orders/${order.id}/${mode}`, body), PRODUCTION_INVALIDATE);
  const short = errorCode(save.error) === 'INSUFFICIENT_STOCK';

  const send = (force: boolean) => {
    if (mode === 'record' && (!quantity || quantity <= 0)) return setError(translate('Üretilen miktarı sıfırdan büyük bir sayı olarak girin.'));
    if (qty.trim() && (!quantity || quantity <= 0)) return setError(translate('Miktar geçerli bir sayı olmalı.'));
    setError(null);
    const body: Record<string, unknown> = { day, note: note.trim() || null };
    if (mode === 'record') body.quantity = quantity;
    else if (quantity) body.quantity = quantity;
    if (force) body.force = true;
    save.mutate(body, { onSuccess: () => onClose() });
  };

  const title = mode === 'record' ? translate('Üretim kaydet · #{no}', { no: order.no }) : translate('İş emrini tamamla · #{no}', { no: order.no });
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography variant="body2" color="text.secondary">
            {translate('{recete}: {uretilen} / {planlanan} {birim} üretildi. Kaydedince malzeme {kaynakDepo} deposundan düşer, ürün {hedefDepo} deposuna girer.', { recete: order.recipe.name, uretilen: fmtQty(order.producedQuantity), planlanan: fmtQty(order.plannedQuantity), birim: order.product.unit, kaynakDepo: order.sourceWarehouse.name, hedefDepo: order.outputWarehouse.name })}
          </Typography>
          {canPost ? (
            <QtyField
              label={mode === 'record' ? translate('Üretilen miktar') : translate('Son üretim miktarı (isteğe bağlı)')}
              value={qty}
              onChange={setQty}
              unit={order.product.unit}
              required={mode === 'record'}
              autoFocus
              fullWidth
              helperText={mode === 'complete' ? translate('Boş bırakırsanız yalnız kapatılır.') : undefined}
            />
          ) : (
            <Alert severity="info">{translate('İş emri durdurulmuş; tamamlayınca yalnız kapatılır. Son üretimi kaydetmek için önce devam ettirin.')}</Alert>
          )}
          {canPost && <DayField label={translate('İş günü')} value={day} onChange={setDay} max={todayKey()} fullWidth />}
          <TextField size="small" label={translate('Not')} value={note} onChange={(e) => setNote(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 500 } }} />
          {canPost && quantity && preview.data && <RequirementTable data={preview.data} label={translate('Bu kayıtta düşecek malzeme')} help={{ target: { warehouseId: order.sourceWarehouse.id, branchId: order.branch.id }, unit: order.product.unit, onQuantity: (n) => setQty(qtyInput(n)) }} />}
          {error && <Alert severity="error">{error}</Alert>}
          {short ? (
            <Alert severity="warning">
              {(save.error as Error).message}
              {order.canForce
                ? translate(' Malzeme stokta görünmese de kaydedebilirsiniz; depo bakiyesi eksiye düşer ve kayıt notuna yazılır.')
                : translate(' Kaydetmek için malzeme girişi yapın ya da stok düzeltme yetkisi olan birine kaydettirin.')}
            </Alert>
          ) : (
            <ErrorAlert error={save.error} />
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
        {short && order.canForce && (
          <Button color="warning" variant="outlined" onClick={() => send(true)} disabled={save.isPending}>
            {translate('Yine de kaydet')}
          </Button>
        )}
        <Button variant="contained" onClick={() => send(false)} disabled={save.isPending}>
          {mode === 'record' ? translate('Kaydet') : translate('Tamamla')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Ayrıntı
// ---------------------------------------------------------------------------

/**
 * İş emrinin rotası: adımlar sırayla başlatılır ve bitirilir ya da gerekçeyle
 * atlanır. Bitmeyen adım varken iş emri tamamlanmaz.
 */
export function StepsPanel({ orderId, steps, orderStatus }: { orderId: string; steps: WorkOrderStep[]; orderStatus: WorkOrder['status'] }) {
  const [skipping, setSkipping] = useState<WorkOrderStep | null>(null);
  const act = useAccountMutation(
    (api, v: { stepNo: number; action: StepAction; note?: string }) => api.post<WorkOrderDetail>(`/production/work-orders/${orderId}/steps/${v.stepNo}/${v.action}`, v.note ? { note: v.note } : {}),
    PRODUCTION_INVALIDATE,
  );
  const closed = steps.filter((s) => s.status === 'DONE' || s.status === 'SKIPPED').length;
  const planned = steps.reduce((t, s) => t + s.plannedMinutes, 0);
  // Fark yalnız biten adımlardan: atlanan ve süren adım plan–gerçek karşılaştırmasına girmez.
  const done = steps.filter((s) => s.status === 'DONE' && s.diffMinutes !== null);
  const donePlanned = done.reduce((t, s) => t + s.plannedMinutes, 0);
  const doneActual = done.reduce((t, s) => t + (s.actualMinutes ?? 0), 0);
  const paused = steps.reduce((t, s) => t + (s.pausedMinutes ?? 0), 0);
  return (
    <Box>
      <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
        {translate('Rota · {biten}/{toplam} adım · plan {sure}', { biten: closed, toplam: steps.length, sure: fmtMinutes(planned) })}
      </Typography>
      {done.length > 0 && (
        <Typography variant="body2" sx={{ mb: 0.5 }} aria-label={translate('Plan ve gerçek süre')}>
          {translate('Biten {n} adım: plan {plan} · gerçek {gercek}', { n: done.length, plan: fmtMinutes(donePlanned), gercek: fmtMinutes(doneActual) })} ·{' '}
          <Box component="span" sx={{ fontWeight: 600, color: doneActual > donePlanned ? 'warning.main' : 'success.main' }}>
            {fmtDiff(doneActual - donePlanned)}
          </Box>
          {paused > 0 ? translate(' · duraklama {fmtMinutes} düşüldü', { fmtMinutes: fmtMinutes(paused) }) : ''}
        </Typography>
      )}
      {orderStatus !== 'IN_PROGRESS' && closed < steps.length && (orderStatus === 'PLANNED' || orderStatus === 'PAUSED') && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>
          {translate('Adımlar iş emri üretimdeyken ilerletilir.')}
        </Typography>
      )}
      <ErrorAlert error={act.error} />
      <Stack component="ol" spacing={0.75} aria-label={translate('İş emri adımları')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
        {steps.map((s) => (
          <Stack component="li" key={s.id} direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
            <Typography variant="body2" sx={{ fontWeight: 600, minWidth: 24 }}>
              {s.stepNo}.
            </Typography>
            <Typography variant="body2" sx={{ flex: '1 1 140px' }}>
              {s.name}
              <Typography component="span" variant="caption" color="text.secondary" display="block">
                {s.line?.name ?? translate('Hat yok')}{' '}{translate('· plan {sure}', { sure: fmtMinutes(s.plannedMinutes) })}
                {s.actualMinutes !== null ? ` · ${s.live ? translate('şu ana dek ') : translate('gerçek ')}${fmtMinutes(s.actualMinutes)}` : ''}
                {s.diffMinutes !== null && !s.live ? ` (${fmtDiff(s.diffMinutes)})` : ''}
                {s.pausedMinutes ? translate(' · duraklama {sure}', { sure: fmtMinutes(s.pausedMinutes) }) : ''}
                {s.byName ? ` · ${s.byName}` : ''}
                {s.note ? ` · ${s.note}` : ''}
              </Typography>
            </Typography>
            <Chip size="small" color={STEP_TONE[s.status]} variant={s.status === 'PENDING' ? 'outlined' : 'filled'} label={s.statusLabel} />
            {s.actions.map((a) => (
              <Button
                key={a}
                size="small"
                variant={a === 'skip' ? 'text' : 'outlined'}
                color={a === 'skip' ? 'warning' : 'primary'}
                disabled={act.isPending}
                aria-label={translate('{sira}. adım: {islem}', { sira: s.stepNo, islem: translate(STEP_ACTION_LABEL[a]) })}
                onClick={() => (a === 'skip' ? setSkipping(s) : act.mutate({ stepNo: s.stepNo, action: a }))}
              >
                {translate(STEP_ACTION_LABEL[a])}
              </Button>
            ))}
          </Stack>
        ))}
      </Stack>
      {skipping && (
        <ReasonDialog
          title={translate('{stepNo}. adım ({name}) atlansın mı?', { stepNo: skipping.stepNo, name: skipping.name })}
          text={translate('Atlanan adım iş emrinin geçmişinde gerekçesiyle görünür.')}
          confirmLabel={translate('Atla')}
          busy={act.isPending}
          error={act.error}
          onClose={() => setSkipping(null)}
          onConfirm={(note) => act.mutate({ stepNo: skipping.stepNo, action: 'skip', note }, { onSuccess: () => setSkipping(null) })}
        />
      )}
    </Box>
  );
}

export function WorkOrderDialog({ id, onClose }: { id: string; onClose(): void }) {
  const q = useWorkOrder(id);
  const d = q.data;
  const o = d?.order;
  const [dialog, setDialog] = useState<WorkOrderAction | null>(null);
  const act = useAccountMutation((api, v: { action: WorkOrderAction; body: Record<string, unknown> }) => api.post<WorkOrderDetail>(`/production/work-orders/${id}/${v.action}`, v.body), PRODUCTION_INVALIDATE);
  const actions = useMemo(() => (o ? ACTION_ORDER.filter((a) => o.actions.includes(a)) : []), [o]);
  const click = (a: WorkOrderAction) => {
    if (a === 'start' || a === 'stop') act.mutate({ action: a, body: {} });
    else setDialog(a);
  };
  return (
    <Dialog open onClose={act.isPending ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>{o ? translate('İş emri #{no}', { no: o.no }) : translate('İş emri')}</DialogTitle>
      <DialogContent>
        {q.isPending ? (
          <Loading rows={4} />
        ) : q.isError || !d || !o ? (
          <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
        ) : (
          <Stack spacing={2}>
            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
              <Typography variant="subtitle1">{o.recipe.name}</Typography>
              <StatusChip status={o.status} label={o.statusLabel} />
              {o.recipeVersionNo !== null && <Chip size="small" variant="outlined" label={translate('Reçete {recipeVersionNo}. sürüm', { recipeVersionNo: o.recipeVersionNo })} />}
              {o.planId && <Chip size="small" variant="outlined" label={translate('Plandan')} />}
            </Stack>
            <Progress value={o.progress} label={translate('Üretim ilerlemesi')} />
            <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(4, 1fr)' } }}>
              <StatTile size="md" label={translate('Planlanan')} value={`${fmtQty(o.plannedQuantity)} ${o.product.unit}`} note={fmtDate(o.plannedDate)} />
              <StatTile size="md" label={translate('Üretilen')} value={`${fmtQty(o.producedQuantity)} ${o.product.unit}`} />
              {o.totalCost !== null && <StatTile size="md" label={translate('Toplam maliyet')} value={fmtMoney(o.totalCost)} note={o.costIncomplete ? translate('Bazı malzemelerin maliyeti bilinmiyor') : undefined} />}
              {o.unitCost !== null && <StatTile size="md" label={translate('Birim maliyet')} value={fmtMoney(o.unitCost)} />}
            </Box>
            <Typography variant="body2" color="text.secondary">
              {o.branch.name}{' '}{translate('· Malzeme:')}{' '}{o.sourceWarehouse.name}{' '}{translate('· Ürün:')}{' '}{o.outputWarehouse.name}
              {o.outputBranch ? ` (${o.outputBranch.name})` : ''}
              {o.line ? translate(' · Hat: {hat}', { hat: o.line.name }) : ''}
              {o.lotNo ? translate(' · Parti {parti}', { parti: o.lotNo }) : ''}
              {o.expiryDate ? translate(' · SKT {tarih}', { tarih: fmtDate(o.expiryDate) }) : ''}
            </Typography>
            {o.note && <Typography variant="body2">{translate('Not:')}{' '}{o.note}</Typography>}
            {o.closedReason && <Alert severity={o.status === 'REVERSED' ? 'error' : 'info'}>{o.closedReason}</Alert>}
            <ErrorAlert error={act.error} />

            <Box>
              <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                {translate('Reçete (iş emri açıldığındaki, {miktar} {birim} verim için)', { miktar: fmtQty(d.yieldQuantity), birim: o.product.unit })}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {d.recipeLines.map((l) => `${l.productName} ${fmtQty(l.perBatch)} ${l.unit}`).join(' · ') || '–'}
              </Typography>
            </Box>

            {d.steps.length > 0 && <StepsPanel orderId={id} steps={d.steps} orderStatus={o.status} />}

            <Box>
              <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                {translate('Olaylar')}
              </Typography>
              {d.events.length === 0 ? (
                <Typography variant="body2" color="text.secondary">
                  {translate('Henüz işlem yok.')}
                </Typography>
              ) : (
                <Stack component="ol" spacing={1} aria-label={translate('İş emri olayları')} sx={{ listStyle: 'none', p: 0, m: 0, borderLeft: 2, borderColor: 'divider', pl: 1.5 }}>
                  {d.events.map((e) => (
                    <Box component="li" key={e.id}>
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>
                        {translate(EVENT_LABEL[e.type]) ?? e.type}
                        {e.quantity !== null && e.quantity !== 0 ? ` · ${e.quantity > 0 ? signMark('+') : ''}${fmtQty(e.quantity)} ${o.product.unit}` : ''}
                        {e.cost !== null && e.cost !== 0 ? ` · ${fmtMoney(e.cost)}` : ''}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {fmtDateTime(e.at)}
                        {e.byName ? ` · ${e.byName}` : ''}
                        {e.day ? translate(' · iş günü {tarih}', { tarih: fmtDate(e.day) }) : ''}
                        {e.note ? ` · ${e.note}` : ''}
                      </Typography>
                    </Box>
                  ))}
                </Stack>
              )}
            </Box>

            <Box>
              <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                {translate('Stok hareketleri')}
              </Typography>
              {d.movements.length === 0 ? (
                <Typography variant="body2" color="text.secondary">
                  {translate('Üretim kaydedilince malzeme çıkışları ve ürün girişi burada görünür.')}
                </Typography>
              ) : (
                <TableContainer component={Card} variant="outlined" sx={{ overflowX: 'auto' }}>
                  <Table size="small" aria-label={translate('İş emri stok hareketleri')}>
                    <TableHead>
                      <TableRow>
                        <TableCell>{translate('Ürün')}</TableCell>
                        <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{translate('Tür')}</TableCell>
                        <TableCell align="right">{translate('Miktar')}</TableCell>
                        <TableCell>{translate('Parti|stok')}</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {d.movements.map((m) => (
                        <TableRow key={m.id}>
                          <TableCell>
                            {m.product.name}
                            <Typography variant="caption" color="text.secondary" display="block">
                              {m.warehouse} · {fmtDate(m.day)}
                              <Box component="span" sx={{ display: { sm: 'none' } }}> · {m.typeLabel}</Box>
                            </Typography>
                          </TableCell>
                          <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{m.typeLabel}</TableCell>
                          <TableCell align="right" sx={{ ...numCell, color: m.quantity < 0 ? 'error.main' : 'success.main' }}>
                            {m.quantity > 0 ? signMark('+') : ''}
                            {fmtQty(m.quantity)} {m.product.unit}
                          </TableCell>
                          <TableCell>
                            {m.lots.length === 0
                              ? '–'
                              : m.lots.map((l) => (
                                  <Typography key={l.lotId} variant="body2" color={l.recalled ? 'error.main' : undefined}>
                                    {l.lotNo} ({fmtQty(Math.abs(l.quantity))}){l.recalled ? translate(' · geri çağrıldı') : ''}
                                  </Typography>
                                ))}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}
            </Box>
          </Stack>
        )}
      </DialogContent>
      <Divider />
      <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
        {actions.map((a) => (
          <Button
            key={a}
            variant={a === 'record' || (a === 'start' && !actions.includes('record')) ? 'contained' : 'outlined'}
            color={a === 'cancel' || a === 'reverse' ? 'error' : 'primary'}
            onClick={() => click(a)}
            disabled={act.isPending}
          >
            {a === 'start' && o?.status === 'PAUSED' ? translate('Devam ettir') : translate(ACTION_LABEL[a])}
          </Button>
        ))}
        <Box sx={{ flex: 1 }} />
        <Button onClick={onClose} disabled={act.isPending}>{translate('Kapat')}</Button>
      </DialogActions>
      {o && (dialog === 'record' || dialog === 'complete') && <RecordDialog order={o} mode={dialog} onClose={() => setDialog(null)} />}
      {o && dialog === 'cancel' && (
        <ReasonDialog
          title={translate('İş emri #{no} iptal edilsin mi?', { no: o.no })}
          text={translate('Üretim kaydı olmayan iş emri iptal edilir; stok etkilenmez.')}
          confirmLabel={translate('İptal et')}
          busy={act.isPending}
          error={act.error}
          onClose={() => setDialog(null)}
          onConfirm={(reason) => act.mutate({ action: 'cancel', body: { reason } }, { onSuccess: () => setDialog(null) })}
        />
      )}
      {o && dialog === 'reverse' && (
        <ReasonDialog
          title={translate('İş emri #{no} geri alınsın mı?', { no: o.no })}
          text={translate('Bütün stok hareketleri ters çevrilir: ürün depodan çıkar, malzemeler aynı partilere geri girer. Ürün kullanılmışsa geri alma yapılamaz.')}
          confirmLabel={translate('Geri al|kayıt')}
          busy={act.isPending}
          error={act.error}
          onClose={() => setDialog(null)}
          onConfirm={(reason) => act.mutate({ action: 'reverse', body: { reason } }, { onSuccess: () => setDialog(null) })}
        />
      )}
    </Dialog>
  );
}
