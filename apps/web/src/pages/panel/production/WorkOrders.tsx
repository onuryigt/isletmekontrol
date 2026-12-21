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
import { fmtQty, parseQty } from '../../../lib/stock';
import { useDebounced } from '../../../lib/useDebounced';
import { DayField, ExportButtons, Filters, numCell, QtyField, ReasonDialog, SearchField, type StockScope, todayKey, useUrlParam, WarehouseSelect } from '../stock/common';
import { Progress, RequirementTable, StatusChip } from './parts';

const ACTION_LABEL: Record<WorkOrderAction, string> = {
  start: 'Başlat',
  record: 'Üretim kaydet',
  stop: 'Durdur',
  complete: 'Tamamla',
  cancel: 'İptal et',
  reverse: 'Geri al',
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
  const [creating, setCreating] = useState(false);
  const filter = { branchId: scope.branchId || undefined, businessId: scope.branchId ? undefined : scope.businessId, status, from: from || undefined, to: to || undefined, q: query || undefined };
  const list = useWorkOrders(filter);
  const data = list.data;
  const s = data?.summary;
  const rangeError = from && to && from > to ? 'Başlangıç günü bitişten sonra olamaz.' : null;
  const seesCost = !!data?.items.some((o) => o.totalCost !== null);

  return (
    <>
      {s && (
        <Box sx={{ display: 'grid', gap: 1.5, mb: 2, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' } }}>
          <StatTile label="Açık iş emri" value={s.open} />
          <StatTile label="Üretimde" value={s.inProgress} />
          <StatTile label="Planlanan" value={s.planned} note={s.paused ? `${s.paused} durduruldu` : undefined} />
          <StatTile label="Tamamlanan" value={s.completed} />
        </Box>
      )}
      <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap" role="group" aria-label="Durum süzgeci" sx={{ mb: 1.5 }}>
        {WORK_ORDER_FILTERS.map((f) => (
          <Chip key={f.key} label={f.label} clickable color={status === f.key ? 'primary' : 'default'} variant={status === f.key ? 'filled' : 'outlined'} onClick={() => setStatus(f.key)} aria-pressed={status === f.key} />
        ))}
      </Stack>
      <Filters>
        <SearchField value={q} onChange={setQ} placeholder="İş emri no, reçete ya da parti" />
        <DayField label="Plan tarihi başı" value={from} onChange={setFrom} />
        <DayField label="Plan tarihi sonu" value={to} onChange={setTo} />
        {(from || to) && (
          <Button size="small" onClick={() => { setFrom(''); setTo(''); }}>
            Tarihleri temizle
          </Button>
        )}
        <Box sx={{ flex: 1 }} />
        <ExportButtons path={workOrdersExportPath(filter)} name="is-emirleri" disabled={!data?.items.length} />
        {data?.canCreate && scope.businessId && (
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating(true)}>
            Yeni iş emri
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
          title={status === 'OPEN' && !query && !from && !to ? 'Açık iş emri yok' : 'Bu süzgece uyan iş emri yok'}
          text="İş emri, yarı mamul reçetesinden açılır: başlatınca üretim kaydedilir, malzeme düşer, ürün depoya girer."
          action={
            data?.canCreate && scope.businessId ? (
              <Button variant="outlined" onClick={() => setCreating(true)}>
                İş emri aç
              </Button>
            ) : undefined
          }
        />
      ) : (
        <TableContainer component={Card} sx={{ overflowX: 'auto' }}>
          <Table size="small" aria-label="İş emirleri">
            <TableHead>
              <TableRow>
                <TableCell>İş emri</TableCell>
                <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>Plan tarihi</TableCell>
                <TableCell>Durum</TableCell>
                <TableCell>İlerleme</TableCell>
                <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>Hat / depo</TableCell>
                {seesCost && (
                  <TableCell align="right" sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                    Maliyet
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
          İlk 500 iş emri gösteriliyor; süzgeçleri daraltın.
        </Alert>
      )}
      {creating && scope.businessId && (
        <NewWorkOrderDialog
          scope={scope}
          businessId={scope.businessId}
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
        <Link component="button" type="button" underline="hover" onClick={(e) => { e.stopPropagation(); onOpen(); }} aria-label={`İş emri #${o.no} ayrıntısı`} sx={{ textAlign: 'left' }}>
          #{o.no} · {o.recipe.name}
        </Link>
        <Typography variant="caption" color="text.secondary" display="block">
          {fmtQty(o.producedQuantity)} / {fmtQty(o.plannedQuantity)} {o.product.unit}
          {o.lotNo ? ` · Parti ${o.lotNo}` : ''}
          {o.steps ? ` · Adım ${o.steps.closed}/${o.steps.total}${o.steps.current ? ` (${o.steps.current})` : ''}` : ''}
          <Box component="span" sx={{ display: { sm: 'none' } }}> · {fmtDate(o.plannedDate)}</Box>
        </Typography>
      </TableCell>
      <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' }, whiteSpace: 'nowrap' }}>{fmtDate(o.plannedDate)}</TableCell>
      <TableCell>
        <StatusChip status={o.status} label={o.statusLabel} />
      </TableCell>
      <TableCell>
        <Progress value={o.progress} label={`İş emri #${o.no} ilerlemesi`} />
      </TableCell>
      <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>
        {o.line?.name ?? 'Hat yok'}
        <Typography variant="caption" color="text.secondary" display="block">
          {o.branch.name} · {o.sourceWarehouse.name}
        </Typography>
      </TableCell>
      {seesCost && (
        <TableCell align="right" sx={{ ...numCell, display: { xs: 'none', md: 'table-cell' } }}>
          {o.totalCost === null ? '–' : fmtMoney(o.totalCost)}
          {o.costIncomplete && (
            <Typography variant="caption" color="warning.main" display="block">
              eksik maliyet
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

function NewWorkOrderDialog({ scope, businessId, onClose }: { scope: StockScope; businessId: string; onClose(id?: string): void }) {
  const recipes = useProductionRecipes(businessId);
  const usable = (recipes.data?.items ?? []).filter((r) => !r.archived && r.lineCount > 0 && r.productId);
  const warehouses = scope.warehouses.filter((w) => w.businessId === businessId && (!scope.branchId || w.branchId === scope.branchId));
  const [recipeId, setRecipeId] = useState('');
  const [sourceId, setSourceId] = useState(warehouses.length === 1 ? warehouses[0].id : '');
  const source = warehouses.find((w) => w.id === sourceId);
  const [outputId, setOutputId] = useState('');
  const lines = useProductionLines({ branchId: source?.branchId }, !!source);
  const [lineId, setLineId] = useState('');
  const [plannedDate, setPlannedDate] = useState(todayKey());
  const [qty, setQty] = useState('');
  const [lotNo, setLotNo] = useState('');
  const [expiry, setExpiry] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const recipe = usable.find((r) => r.id === recipeId);
  const quantity = parseQty(qty);
  const debounced = useDebounced(quantity);
  const req = useRequirement(recipeId, sourceId, debounced);
  const save = useAccountMutation((api, body: Record<string, unknown>) => api.post<WorkOrderDetail>('/production/work-orders', body), PRODUCTION_INVALIDATE);
  const lineOptions = (lines.data?.items ?? []).filter((l) => !l.archived);

  const submit = () => {
    if (!recipeId) return setError('Reçeteyi seçin.');
    if (!sourceId) return setError('Malzemenin düşeceği depoyu seçin.');
    if (!quantity || quantity <= 0) return setError('Üretilecek miktarı sıfırdan büyük bir sayı olarak girin.');
    if (!plannedDate) return setError('Plan tarihini seçin.');
    setError(null);
    save.mutate(
      {
        recipeId,
        sourceWarehouseId: sourceId,
        outputWarehouseId: outputId || null,
        lineId: lineId || null,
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
    <Dialog open onClose={() => onClose()} maxWidth="md" fullWidth>
      <DialogTitle>Yeni iş emri</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {recipes.isPending ? (
            <Loading rows={1} />
          ) : recipes.isError ? (
            <ErrorAlert error={recipes.error} onRetry={() => recipes.refetch()} />
          ) : usable.length === 0 ? (
            <Alert severity="info">Üretilebilecek yarı mamul reçetesi yok. Stok ▸ Reçeteler ekranında yarı mamul reçetesi yazın.</Alert>
          ) : (
            <TextField select size="small" label="Reçete" value={recipeId} onChange={(e) => setRecipeId(e.target.value)} required fullWidth>
              {usable.map((r) => (
                <MenuItem key={r.id} value={r.id}>
                  {r.name}
                  {r.category ? ` · ${r.category.name}` : ''} (verim {fmtQty(r.yieldQuantity)} {r.unit})
                </MenuItem>
              ))}
            </TextField>
          )}
          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
            <WarehouseSelect warehouses={warehouses} value={sourceId} onChange={(id) => { setSourceId(id); setOutputId(''); setLineId(''); }} label="Malzeme deposu" required fullWidth />
            <WarehouseSelect
              warehouses={scope.warehouses.filter((w) => w.businessId === businessId && w.id !== sourceId)}
              value={outputId}
              onChange={setOutputId}
              label="Ürün deposu"
              allLabel="Malzeme deposuyla aynı"
              disabled={!source}
              fullWidth
            />
            {(() => {
              const out = scope.warehouses.find((w) => w.id === outputId);
              return out && source && out.branchId !== source.branchId ? (
                <Alert severity="info" sx={{ gridColumn: '1 / -1' }}>
                  Ürün doğrudan {out.branchName} şubesinin deposuna girer; ayrıca transfer gerekmez.
                </Alert>
              ) : null;
            })()}
            <TextField select size="small" label="Üretim hattı" value={lineOptions.some((l) => l.id === lineId) ? lineId : ''} onChange={(e) => setLineId(e.target.value)} disabled={!source} fullWidth>
              <MenuItem value="">Hat seçilmedi</MenuItem>
              {lineOptions.map((l) => (
                <MenuItem key={l.id} value={l.id}>
                  {l.name}
                </MenuItem>
              ))}
            </TextField>
            <DayField label="Plan tarihi" value={plannedDate} onChange={setPlannedDate} required fullWidth />
            <QtyField label="Üretilecek miktar" value={qty} onChange={setQty} unit={recipe?.unit} required fullWidth />
            <TextField size="small" label="Parti no" placeholder={recipe ? 'Boşsa üretim günüyle verilir' : undefined} value={lotNo} onChange={(e) => setLotNo(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 60 } }} />
            <DayField label="Son kullanma" value={expiry} onChange={setExpiry} fullWidth />
            <TextField size="small" label="Not" value={note} onChange={(e) => setNote(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 500 } }} />
          </Box>
          {recipeId && sourceId && quantity ? (
            req.isPending ? (
              <Loading rows={2} label="Malzeme ihtiyacı hesaplanıyor" />
            ) : req.isError ? (
              <ErrorAlert error={req.error} onRetry={() => req.refetch()} />
            ) : req.data ? (
              <RequirementTable data={req.data} />
            ) : null
          ) : (
            <Typography variant="body2" color="text.secondary">
              Reçete, depo ve miktarı seçince malzeme ihtiyacı ve depodaki miktar burada görünür.
            </Typography>
          )}
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={() => onClose()}>Vazgeç</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          İş emrini aç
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
  const [day, setDay] = useState(todayKey());
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const quantity = parseQty(qty);
  const settled = useDebounced(quantity);
  const preview = useWorkOrderPreview(order.id, canPost ? settled : null);
  const save = useAccountMutation((api, body: Record<string, unknown>) => api.post<WorkOrderDetail>(`/production/work-orders/${order.id}/${mode}`, body), PRODUCTION_INVALIDATE);
  const short = errorCode(save.error) === 'INSUFFICIENT_STOCK';

  const send = (force: boolean) => {
    if (mode === 'record' && (!quantity || quantity <= 0)) return setError('Üretilen miktarı sıfırdan büyük bir sayı olarak girin.');
    if (qty.trim() && (!quantity || quantity <= 0)) return setError('Miktar geçerli bir sayı olmalı.');
    setError(null);
    const body: Record<string, unknown> = { day, note: note.trim() || null };
    if (mode === 'record') body.quantity = quantity;
    else if (quantity) body.quantity = quantity;
    if (force) body.force = true;
    save.mutate(body, { onSuccess: () => onClose() });
  };

  const title = mode === 'record' ? `Üretim kaydet · #${order.no}` : `İş emrini tamamla · #${order.no}`;
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography variant="body2" color="text.secondary">
            {order.recipe.name}: {fmtQty(order.producedQuantity)} / {fmtQty(order.plannedQuantity)} {order.product.unit} üretildi. Kaydedince malzeme {order.sourceWarehouse.name} deposundan düşer, ürün {order.outputWarehouse.name} deposuna girer.
          </Typography>
          {canPost ? (
            <QtyField
              label={mode === 'record' ? 'Üretilen miktar' : 'Son üretim miktarı (isteğe bağlı)'}
              value={qty}
              onChange={setQty}
              unit={order.product.unit}
              required={mode === 'record'}
              autoFocus
              fullWidth
              helperText={mode === 'complete' ? 'Boş bırakırsanız yalnız kapatılır.' : undefined}
            />
          ) : (
            <Alert severity="info">İş emri durdurulmuş; tamamlayınca yalnız kapatılır. Son üretimi kaydetmek için önce devam ettirin.</Alert>
          )}
          {canPost && <DayField label="İş günü" value={day} onChange={setDay} max={todayKey()} fullWidth />}
          <TextField size="small" label="Not" value={note} onChange={(e) => setNote(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 500 } }} />
          {canPost && quantity && preview.data && <RequirementTable data={preview.data} label="Bu kayıtta düşecek malzeme" />}
          {error && <Alert severity="error">{error}</Alert>}
          {short ? (
            <Alert severity="warning">
              {(save.error as Error).message}
              {order.canForce
                ? ' Malzeme stokta görünmese de kaydedebilirsiniz; depo bakiyesi eksiye düşer ve kayıt notuna yazılır.'
                : ' Kaydetmek için malzeme girişi yapın ya da stok düzeltme yetkisi olan birine kaydettirin.'}
            </Alert>
          ) : (
            <ErrorAlert error={save.error} />
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        {short && order.canForce && (
          <Button color="warning" variant="outlined" onClick={() => send(true)} disabled={save.isPending}>
            Yine de kaydet
          </Button>
        )}
        <Button variant="contained" onClick={() => send(false)} disabled={save.isPending}>
          {mode === 'record' ? 'Kaydet' : 'Tamamla'}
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
        Rota · {closed}/{steps.length} adım · plan {fmtMinutes(planned)}
      </Typography>
      {done.length > 0 && (
        <Typography variant="body2" sx={{ mb: 0.5 }} aria-label="Plan ve gerçek süre">
          Biten {done.length} adım: plan {fmtMinutes(donePlanned)} · gerçek {fmtMinutes(doneActual)} ·{' '}
          <Box component="span" sx={{ fontWeight: 600, color: doneActual > donePlanned ? 'warning.main' : 'success.main' }}>
            {fmtDiff(doneActual - donePlanned)}
          </Box>
          {paused > 0 ? ` · duraklama ${fmtMinutes(paused)} düşüldü` : ''}
        </Typography>
      )}
      {orderStatus !== 'IN_PROGRESS' && closed < steps.length && (orderStatus === 'PLANNED' || orderStatus === 'PAUSED') && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>
          Adımlar iş emri üretimdeyken ilerletilir.
        </Typography>
      )}
      <ErrorAlert error={act.error} />
      <Stack component="ol" spacing={0.75} aria-label="İş emri adımları" sx={{ listStyle: 'none', p: 0, m: 0 }}>
        {steps.map((s) => (
          <Stack component="li" key={s.id} direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
            <Typography variant="body2" sx={{ fontWeight: 600, minWidth: 24 }}>
              {s.stepNo}.
            </Typography>
            <Typography variant="body2" sx={{ flex: '1 1 140px' }}>
              {s.name}
              <Typography component="span" variant="caption" color="text.secondary" display="block">
                {s.line?.name ?? 'Hat yok'} · plan {fmtMinutes(s.plannedMinutes)}
                {s.actualMinutes !== null ? ` · ${s.live ? 'şu ana dek ' : 'gerçek '}${fmtMinutes(s.actualMinutes)}` : ''}
                {s.diffMinutes !== null && !s.live ? ` (${fmtDiff(s.diffMinutes)})` : ''}
                {s.pausedMinutes ? ` · duraklama ${fmtMinutes(s.pausedMinutes)}` : ''}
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
                aria-label={`${s.stepNo}. adım: ${STEP_ACTION_LABEL[a]}`}
                onClick={() => (a === 'skip' ? setSkipping(s) : act.mutate({ stepNo: s.stepNo, action: a }))}
              >
                {STEP_ACTION_LABEL[a]}
              </Button>
            ))}
          </Stack>
        ))}
      </Stack>
      {skipping && (
        <ReasonDialog
          title={`${skipping.stepNo}. adım (${skipping.name}) atlansın mı?`}
          text="Atlanan adım iş emrinin geçmişinde gerekçesiyle görünür."
          confirmLabel="Atla"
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
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>{o ? `İş emri #${o.no}` : 'İş emri'}</DialogTitle>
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
              {o.recipeVersionNo !== null && <Chip size="small" variant="outlined" label={`Reçete ${o.recipeVersionNo}. sürüm`} />}
              {o.planId && <Chip size="small" variant="outlined" label="Plandan" />}
            </Stack>
            <Progress value={o.progress} label="Üretim ilerlemesi" />
            <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(4, 1fr)' } }}>
              <StatTile size="md" label="Planlanan" value={`${fmtQty(o.plannedQuantity)} ${o.product.unit}`} note={fmtDate(o.plannedDate)} />
              <StatTile size="md" label="Üretilen" value={`${fmtQty(o.producedQuantity)} ${o.product.unit}`} />
              {o.totalCost !== null && <StatTile size="md" label="Toplam maliyet" value={fmtMoney(o.totalCost)} note={o.costIncomplete ? 'Bazı malzemelerin maliyeti bilinmiyor' : undefined} />}
              {o.unitCost !== null && <StatTile size="md" label="Birim maliyet" value={fmtMoney(o.unitCost)} />}
            </Box>
            <Typography variant="body2" color="text.secondary">
              {o.branch.name} · Malzeme: {o.sourceWarehouse.name} · Ürün: {o.outputWarehouse.name}
              {o.outputBranch ? ` (${o.outputBranch.name})` : ''}
              {o.line ? ` · Hat: ${o.line.name}` : ''}
              {o.lotNo ? ` · Parti ${o.lotNo}` : ''}
              {o.expiryDate ? ` · SKT ${fmtDate(o.expiryDate)}` : ''}
            </Typography>
            {o.note && <Typography variant="body2">Not: {o.note}</Typography>}
            {o.closedReason && <Alert severity={o.status === 'REVERSED' ? 'error' : 'info'}>{o.closedReason}</Alert>}
            <ErrorAlert error={act.error} />

            <Box>
              <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                Reçete (iş emri açıldığındaki, {fmtQty(d.yieldQuantity)} {o.product.unit} verim için)
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {d.recipeLines.map((l) => `${l.productName} ${fmtQty(l.perBatch)} ${l.unit}`).join(' · ') || '–'}
              </Typography>
            </Box>

            {d.steps.length > 0 && <StepsPanel orderId={id} steps={d.steps} orderStatus={o.status} />}

            <Box>
              <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                Olaylar
              </Typography>
              {d.events.length === 0 ? (
                <Typography variant="body2" color="text.secondary">
                  Henüz işlem yok.
                </Typography>
              ) : (
                <Stack component="ol" spacing={1} aria-label="İş emri olayları" sx={{ listStyle: 'none', p: 0, m: 0, borderLeft: 2, borderColor: 'divider', pl: 1.5 }}>
                  {d.events.map((e) => (
                    <Box component="li" key={e.id}>
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>
                        {EVENT_LABEL[e.type] ?? e.type}
                        {e.quantity !== null && e.quantity !== 0 ? ` · ${e.quantity > 0 ? '+' : ''}${fmtQty(e.quantity)} ${o.product.unit}` : ''}
                        {e.cost !== null && e.cost !== 0 ? ` · ${fmtMoney(e.cost)}` : ''}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {fmtDateTime(e.at)}
                        {e.byName ? ` · ${e.byName}` : ''}
                        {e.day ? ` · iş günü ${fmtDate(e.day)}` : ''}
                        {e.note ? ` · ${e.note}` : ''}
                      </Typography>
                    </Box>
                  ))}
                </Stack>
              )}
            </Box>

            <Box>
              <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                Stok hareketleri
              </Typography>
              {d.movements.length === 0 ? (
                <Typography variant="body2" color="text.secondary">
                  Üretim kaydedilince malzeme çıkışları ve ürün girişi burada görünür.
                </Typography>
              ) : (
                <TableContainer component={Card} variant="outlined" sx={{ overflowX: 'auto' }}>
                  <Table size="small" aria-label="İş emri stok hareketleri">
                    <TableHead>
                      <TableRow>
                        <TableCell>Ürün</TableCell>
                        <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>Tür</TableCell>
                        <TableCell align="right">Miktar</TableCell>
                        <TableCell>Parti</TableCell>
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
                            {m.quantity > 0 ? '+' : ''}
                            {fmtQty(m.quantity)} {m.product.unit}
                          </TableCell>
                          <TableCell>
                            {m.lots.length === 0
                              ? '–'
                              : m.lots.map((l) => (
                                  <Typography key={l.lotId} variant="body2" color={l.recalled ? 'error.main' : undefined}>
                                    {l.lotNo} ({fmtQty(Math.abs(l.quantity))}){l.recalled ? ' · geri çağrıldı' : ''}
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
            {a === 'start' && o?.status === 'PAUSED' ? 'Devam ettir' : ACTION_LABEL[a]}
          </Button>
        ))}
        <Box sx={{ flex: 1 }} />
        <Button onClick={onClose}>Kapat</Button>
      </DialogActions>
      {o && (dialog === 'record' || dialog === 'complete') && <RecordDialog order={o} mode={dialog} onClose={() => setDialog(null)} />}
      {o && dialog === 'cancel' && (
        <ReasonDialog
          title={`İş emri #${o.no} iptal edilsin mi?`}
          text="Üretim kaydı olmayan iş emri iptal edilir; stok etkilenmez."
          confirmLabel="İptal et"
          busy={act.isPending}
          error={act.error}
          onClose={() => setDialog(null)}
          onConfirm={(reason) => act.mutate({ action: 'cancel', body: { reason } }, { onSuccess: () => setDialog(null) })}
        />
      )}
      {o && dialog === 'reverse' && (
        <ReasonDialog
          title={`İş emri #${o.no} geri alınsın mı?`}
          text="Bütün stok hareketleri ters çevrilir: ürün depodan çıkar, malzemeler aynı partilere geri girer. Ürün kullanılmışsa geri alma yapılamaz."
          confirmLabel="Geri al"
          busy={act.isPending}
          error={act.error}
          onClose={() => setDialog(null)}
          onConfirm={(reason) => act.mutate({ action: 'reverse', body: { reason } }, { onSuccess: () => setDialog(null) })}
        />
      )}
    </Dialog>
  );
}
