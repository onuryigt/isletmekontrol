/**
 * Üretim planı: plan listesi ve yeni plan; plan ayrıntısında kalem
 * düzenleyici (reçete, hat, gün, miktar), hat × gün kapasite tablosu
 * (aşım vurgulu), malzeme ihtiyacı (eksik vurgulu), kilitleme ve gerekçeli
 * kilit açma.
 */
import AddIcon from '@mui/icons-material/Add';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import LockIcon from '@mui/icons-material/Lock';
import LockOpenIcon from '@mui/icons-material/LockOpen';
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
  FormControlLabel,
  IconButton,
  Link,
  MenuItem,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import { useState } from 'react';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { StatTile } from '../../../components/ui';
import { fmtDate } from '../../../lib/format';
import {
  capacityGrid,
  fmtMinutes,
  type PlanDetail,
  PLAN_STATUS_LABEL,
  PRODUCTION_INVALIDATE,
  usePlan,
  usePlans,
  useProductionLines,
  useProductionRecipes,
} from '../../../lib/production';
import { useAccountMutation } from '../../../lib/queries';
import { fmtQty, parseQty, shiftDay } from '../../../lib/stock';
import { DayField, Filters, numCell, QtyField, ReasonDialog, type StockScope, todayKey, useUrlParam, WarehouseSelect } from '../stock/common';
import { StatusChip } from './parts';
import { WorkOrderDialog } from './WorkOrders';
import { t as translate } from '../../../i18n';

/** Kapasite aşımında kaydırma önerileri: tek tıkla kalem boş hatta alınır (sunucu hedef hattın o günkü boşluğunu yeniden denetler). */
function RebalanceSection({ d }: { d: PlanDetail }) {
  const move = useAccountMutation((api, v: { itemId: string; lineId: string }) => api.post<PlanDetail>(`/production/plans/${d.plan.id}/items/${v.itemId}/move`, { lineId: v.lineId }), PRODUCTION_INVALIDATE);
  return (
    <Box component="section" aria-label={translate('Kaydırma önerileri')}>
      <Typography variant="subtitle2" sx={{ mb: 0.75 }}>
        {translate('Kaydırma önerileri')}
      </Typography>
      <Stack spacing={1}>
        {d.rebalance!.map((r) => (
          <Stack key={r.itemId} direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} justifyContent="space-between" sx={{ p: 1, border: 1, borderColor: 'divider', borderRadius: 1 }}>
            <Typography variant="body2">
              <strong>{r.name}</strong> {translate('({gun}, {dakika} dk): {kaynakHat} → {hedefHat}', { gun: fmtDate(r.day), dakika: r.minutes, kaynakHat: r.fromLineName, hedefHat: r.toLineName })}
              <Typography component="span" variant="caption" color="text.secondary">
                {' '}
                {translate('· sonra {hat} hattında {dakika} dk boş kalır', { hat: r.toLineName, dakika: r.freeAfter })}
              </Typography>
            </Typography>
            {d.canEdit && (
              <Button size="small" variant="outlined" onClick={() => move.mutate({ itemId: r.itemId, lineId: r.toLineId })} disabled={move.isPending} aria-label={translate('{kalem} kalemini {hat} hattına al', { kalem: r.name, hat: r.toLineName })}>
                {translate('{hat} hattına al', { hat: r.toLineName })}
              </Button>
            )}
          </Stack>
        ))}
      </Stack>
      <ErrorAlert error={move.error} />
    </Box>
  );
}

const sticky = { position: 'sticky', left: 0, zIndex: 1, bgcolor: 'background.paper' } as const;

export function PlansTab({ scope }: { scope: StockScope }) {
  const [planId, setPlanId] = useUrlParam('plan');
  if (planId) return <PlanView id={planId} scope={scope} onBack={() => setPlanId('')} />;
  return <PlanList scope={scope} onOpen={setPlanId} />;
}

function PlanList({ scope, onOpen }: { scope: StockScope; onOpen(id: string): void }) {
  const plans = usePlans({ branchId: scope.branchId || undefined, businessId: scope.branchId ? undefined : scope.businessId });
  const [creating, setCreating] = useState(false);
  const data = plans.data;
  return (
    <>
      <Filters>
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1, minWidth: 200 }}>
          {translate('Planı taslakta hazırlayın; kilitleyince her kalem için iş emri açılır.')}
        </Typography>
        {data?.canCreate && (
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating(true)}>
            {translate('Yeni plan')}
          </Button>
        )}
      </Filters>
      {plans.isPending ? (
        <Loading rows={3} />
      ) : plans.isError ? (
        <ErrorAlert error={plans.error} onRetry={() => plans.refetch()} />
      ) : !data || data.items.length === 0 ? (
        <EmptyState title={translate('Üretim planı yok')} text={translate('Haftalık ya da günlük üretimi planlayın: hat kapasitesi ve malzeme ihtiyacı kilitlemeden önce görünür.')} />
      ) : (
        <TableContainer component={Card} sx={{ overflowX: 'auto' }}>
          <Table size="small" aria-label={translate('Üretim planları')}>
            <TableHead>
              <TableRow>
                <TableCell>{translate('Plan')}</TableCell>
                <TableCell>{translate('Tarih')}</TableCell>
                <TableCell>{translate('Durum')}</TableCell>
                <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                  {translate('Kalem|stok')}
                </TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {data.items.map((p) => (
                <TableRow key={p.id} hover sx={{ cursor: 'pointer' }} onClick={() => onOpen(p.id)}>
                  <TableCell>
                    <Link component="button" type="button" underline="hover" onClick={(e) => { e.stopPropagation(); onOpen(p.id); }}>
                      {p.name}
                    </Link>
                    <Typography variant="caption" color="text.secondary" display="block">
                      {p.branch.name}
                      {p.createdByName ? ` · ${p.createdByName}` : ''}
                    </Typography>
                  </TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                    {fmtDate(p.startDate)} – {fmtDate(p.endDate)}
                  </TableCell>
                  <TableCell>
                    <Chip size="small" color={p.status === 'LOCKED' ? 'success' : 'default'} variant={p.status === 'LOCKED' ? 'filled' : 'outlined'} label={translate(PLAN_STATUS_LABEL[p.status])} />
                  </TableCell>
                  <TableCell align="right" sx={{ ...numCell, display: { xs: 'none', sm: 'table-cell' } }}>
                    {p.itemCount}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      {creating && (
        <PlanFormDialog
          scope={scope}
          onClose={(id) => {
            setCreating(false);
            if (id) onOpen(id);
          }}
        />
      )}
    </>
  );
}

function PlanFormDialog({ scope, plan, onClose }: { scope: StockScope; plan?: PlanDetail['plan']; onClose(id?: string): void }) {
  const today = todayKey();
  const warehouses = scope.warehouses.filter((w) => (plan ? w.branchId === plan.branch.id : (!scope.branchId || w.branchId === scope.branchId) && (!scope.businessId || w.businessId === scope.businessId)));
  const [warehouseId, setWarehouseId] = useState(plan?.warehouse.id ?? (warehouses.length === 1 ? warehouses[0].id : ''));
  const [name, setName] = useState(plan?.name ?? '');
  const [start, setStart] = useState(plan?.startDate ?? today);
  const [end, setEnd] = useState(plan?.endDate ?? shiftDay(today, 6));
  const [note, setNote] = useState(plan?.note ?? '');
  const [error, setError] = useState<string | null>(null);
  const save = useAccountMutation(
    (api, body: Record<string, unknown>) => (plan ? api.patch<PlanDetail>(`/production/plans/${plan.id}`, body) : api.post<PlanDetail>('/production/plans', body)),
    PRODUCTION_INVALIDATE,
  );
  const submit = () => {
    if (!warehouseId) return setError(translate('Planın deposunu seçin.'));
    if (!name.trim()) return setError(translate('Plana ad verin.'));
    if (!start || !end) return setError(translate('Başlangıç ve bitiş gününü seçin.'));
    if (end < start) return setError(translate('Bitiş günü başlangıçtan önce olamaz.'));
    setError(null);
    save.mutate({ warehouseId, name: name.trim(), startDate: start, endDate: end, note: note.trim() || null }, { onSuccess: (d) => onClose(d.plan.id) });
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : () => onClose()} maxWidth="sm" fullWidth>
      <DialogTitle>{plan ? translate('Planı düzenle') : translate('Yeni üretim planı')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField size="small" label={translate('Plan adı')} value={name} onChange={(e) => setName(e.target.value)} required fullWidth autoFocus slotProps={{ htmlInput: { maxLength: 80 } }} />
          <WarehouseSelect warehouses={warehouses} value={warehouseId} onChange={setWarehouseId} label={translate('Depo')} required fullWidth />
          <Typography variant="caption" color="text.secondary">
            {translate('Hattı seçilmeyen kalemlerin malzemesi bu depodan hesaplanır; hattı olan kalemde hattın deposu kullanılır.')}
          </Typography>
          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: '1fr 1fr' }}>
            <DayField label={translate('Başlangıç')} value={start} onChange={setStart} required fullWidth />
            <DayField label={translate('Bitiş')} value={end} onChange={setEnd} min={start} required fullWidth />
          </Box>
          <TextField size="small" label={translate('Not')} value={note} onChange={(e) => setNote(e.target.value)} fullWidth multiline minRows={2} slotProps={{ htmlInput: { maxLength: 500 } }} />
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={() => onClose()} disabled={save.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          {plan ? translate('Kaydet') : translate('Planı oluştur')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Plan ayrıntısı
// ---------------------------------------------------------------------------

interface ItemDraft {
  key: number;
  recipeId: string;
  lineId: string;
  plannedDate: string;
  quantity: string;
}
let seq = 0;

function PlanView({ id, scope, onBack }: { id: string; scope: StockScope; onBack(): void }) {
  const q = usePlan(id);
  const d = q.data;
  const [editing, setEditing] = useState(false);
  const [locking, setLocking] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [order, setOrder] = useState<string | null>(null);
  const [onlyShort, setOnlyShort] = useState(false);
  const lock = useAccountMutation((api, _: void) => api.post<PlanDetail>(`/production/plans/${id}/lock`, {}), PRODUCTION_INVALIDATE);
  const unlock = useAccountMutation((api, reason: string) => api.post<PlanDetail>(`/production/plans/${id}/unlock`, { reason }), PRODUCTION_INVALIDATE);

  return (
    <>
      <Button startIcon={<ArrowBackIcon />} onClick={onBack} sx={{ mb: 1.5 }}>
        {translate('Planlara dön')}
      </Button>
      {q.isPending ? (
        <Loading rows={4} />
      ) : q.isError || !d ? (
        <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <Stack spacing={2.5}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} justifyContent="space-between" alignItems={{ sm: 'center' }}>
            <Box>
              <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
                <Typography variant="h6" component="h2">
                  {d.plan.name}
                </Typography>
                <Chip size="small" color={d.plan.status === 'LOCKED' ? 'success' : 'default'} label={translate(PLAN_STATUS_LABEL[d.plan.status])} />
              </Stack>
              <Typography variant="body2" color="text.secondary">
                {d.plan.branch.name} · {d.plan.warehouse.name} · {fmtDate(d.plan.startDate)} – {fmtDate(d.plan.endDate)}
                {d.plan.lockedByName ? translate(' · Kilitleyen: {kisi}', { kisi: d.plan.lockedByName }) : ''}
              </Typography>
              {d.plan.note && <Typography variant="body2">{d.plan.note}</Typography>}
            </Box>
            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
              {d.canEdit && (
                <Button variant="outlined" onClick={() => setEditing(true)}>
                  {translate('Planı düzenle')}
                </Button>
              )}
              {d.canLock && (
                <Button variant="contained" startIcon={<LockIcon />} onClick={() => setLocking(true)}>
                  {translate('Kilitle ve iş emirlerini aç')}
                </Button>
              )}
              {d.canUnlock && (
                <Button variant="outlined" color="warning" startIcon={<LockOpenIcon />} onClick={() => setUnlocking(true)}>
                  {translate('Kilidi aç')}
                </Button>
              )}
            </Stack>
          </Stack>

          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' } }}>
            <StatTile label={translate('Kalem|stok')} value={d.items.length} />
            <StatTile label={translate('Kapasite aşımı')} value={d.overloaded} note={translate('hat × gün')} />
            <StatTile label={translate('Eksik malzeme')} value={d.shortageCount} />
            <StatTile label={translate('Hattı seçilmemiş')} value={d.noLine} />
          </Box>
          {d.overloaded > 0 && <Alert severity="error">{translate('{n} hat-gün kapasiteyi aşıyor. Kalemleri başka güne ya da hatta kaydırın veya hattın günlük süresini artırın.', { n: d.overloaded })}</Alert>}
          {(d.rebalance?.length ?? 0) > 0 && <RebalanceSection d={d} />}
          {d.shortageCount > 0 && <Alert severity="warning">{translate('{n} malzeme depoda yetmiyor. Satın alma ya da transferle tamamlayın.', { n: d.shortageCount })}</Alert>}
          {d.noLine > 0 && <Alert severity="info">{translate('{n} kalemin hattı seçilmemiş; kapasite hesabına girmez.', { n: d.noLine })}</Alert>}
          <ErrorAlert error={lock.error} />

          <ItemsSection d={d} onOpenOrder={setOrder} />
          <CapacitySection d={d} />

          <Box>
            <Stack direction="row" alignItems="center" justifyContent="space-between" useFlexGap flexWrap="wrap" sx={{ mb: 1 }}>
              <Typography variant="subtitle1" component="h3">
                {translate('Malzeme ihtiyacı')}
              </Typography>
              <FormControlLabel control={<Switch size="small" checked={onlyShort} onChange={(e) => setOnlyShort(e.target.checked)} />} label={translate('Yalnız eksikler')} />
            </Stack>
            {d.materials.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                {translate('Kalem ekleyince malzeme ihtiyacı burada görünür.')}
              </Typography>
            ) : (
              <TableContainer component={Card} variant="outlined" sx={{ overflowX: 'auto' }}>
                <Table size="small" aria-label={translate('Plan malzeme ihtiyacı')}>
                  <TableHead>
                    <TableRow>
                      <TableCell sx={sticky}>{translate('Malzeme')}</TableCell>
                      <TableCell align="right">{translate('Gereken')}</TableCell>
                      <TableCell align="right">{translate('Depoda')}</TableCell>
                      <TableCell align="right">{translate('Eksik|miktar')}</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {d.materials
                      .filter((m) => !onlyShort || m.shortage > 0)
                      .map((m) => (
                        <TableRow key={`${m.warehouseId}|${m.productId}`} sx={m.shortage > 0 ? { bgcolor: (t) => alpha(t.palette.error.main, 0.08) } : undefined}>
                          <TableCell sx={sticky}>
                            {m.productName}
                            <Typography variant="caption" color="text.secondary" display="block">
                              {m.warehouseName}
                            </Typography>
                          </TableCell>
                          <TableCell align="right" sx={numCell}>
                            {fmtQty(m.required)} {m.unit}
                          </TableCell>
                          <TableCell align="right" sx={numCell}>
                            {fmtQty(m.available)} {m.unit}
                          </TableCell>
                          <TableCell align="right" sx={{ ...numCell, color: m.shortage > 0 ? 'error.main' : undefined, fontWeight: m.shortage > 0 ? 600 : undefined }}>
                            {m.shortage > 0 ? `${fmtQty(m.shortage)} ${m.unit}` : '–'}
                          </TableCell>
                        </TableRow>
                      ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </Box>

          {editing && <PlanFormDialog scope={scope} plan={d.plan} onClose={() => setEditing(false)} />}
          <ConfirmDialog
            open={locking}
            title={translate('Plan kilitlensin mi?')}
            text={translate('Her kalem için iş emri açılır ({n} iş emri). Kilitli plan düzenlenemez; kilidi açmak, başlamamış iş emirlerini iptal eder.', { n: d.items.length })}
            confirmLabel={translate('Kilitle')}
            busy={lock.isPending}
            error={lock.error}
            onClose={() => setLocking(false)}
            onConfirm={() => lock.mutate(undefined, { onSuccess: () => setLocking(false) })}
          />
          {unlocking && (
            <ReasonDialog
              title={translate('Planın kilidi açılsın mı?')}
              text={translate('Plandan açılan ve henüz başlamamış iş emirleri iptal edilir. Başlamış iş emri varsa kilit açılamaz.')}
              confirmLabel={translate('Kilidi aç')}
              busy={unlock.isPending}
              error={unlock.error}
              onClose={() => setUnlocking(false)}
              onConfirm={(reason) => unlock.mutate(reason, { onSuccess: () => setUnlocking(false) })}
            />
          )}
          {order && <WorkOrderDialog id={order} onClose={() => setOrder(null)} />}
        </Stack>
      )}
    </>
  );
}

function ItemsSection({ d, onOpenOrder }: { d: PlanDetail; onOpenOrder(id: string): void }) {
  const recipes = useProductionRecipes(d.canEdit ? d.plan.businessId : undefined);
  const lines = useProductionLines({ branchId: d.plan.branch.id }, d.canEdit);
  const [draft, setDraft] = useState<ItemDraft[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const save = useAccountMutation((api, items: Record<string, unknown>[]) => api.put<PlanDetail>(`/production/plans/${d.plan.id}/items`, { items }), PRODUCTION_INVALIDATE);
  const usable = (recipes.data?.items ?? []).filter((r) => !r.archived && r.lineCount > 0 && r.productId);
  const lineOptions = (lines.data?.items ?? []).filter((l) => !l.archived);
  const fromItems = (): ItemDraft[] => d.items.map((i) => ({ key: ++seq, recipeId: i.recipeId, lineId: i.lineId ?? '', plannedDate: i.plannedDate, quantity: String(i.quantity).replace('.', ',') }));
  const rows = draft ?? [];
  const set = (key: number, patch: Partial<ItemDraft>) => setDraft(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const add = () => setDraft([...rows, { key: ++seq, recipeId: '', lineId: '', plannedDate: d.days[0] ?? '', quantity: '' }]);
  const submit = () => {
    const out = [];
    for (const [i, r] of rows.entries()) {
      if (!r.recipeId) return setError(translate('{sira}. kalem: reçeteyi seçin.', { sira: i + 1 }));
      const q = parseQty(r.quantity);
      if (!q || q <= 0) return setError(translate('{sira}. kalem: miktarı sıfırdan büyük bir sayı olarak girin.', { sira: i + 1 }));
      if (!r.plannedDate) return setError(translate('{sira}. kalem: günü seçin.', { sira: i + 1 }));
      out.push({ recipeId: r.recipeId, lineId: r.lineId || null, plannedDate: r.plannedDate, quantity: q });
    }
    setError(null);
    save.mutate(out, { onSuccess: () => setDraft(null) });
  };

  return (
    <Box>
      <Stack direction="row" alignItems="center" justifyContent="space-between" useFlexGap flexWrap="wrap" sx={{ mb: 1 }}>
        <Typography variant="subtitle1" component="h3">
          {translate('Plan kalemleri')}
        </Typography>
        {d.canEdit && !draft && (
          <Button size="small" variant="outlined" onClick={() => setDraft(d.items.length ? fromItems() : [{ key: ++seq, recipeId: '', lineId: '', plannedDate: d.days[0] ?? '', quantity: '' }])}>
            {translate('Kalemleri düzenle')}
          </Button>
        )}
      </Stack>
      {draft ? (
        <Stack spacing={1.5} role="group" aria-label={translate('Plan kalemleri düzenleyici')}>
          {recipes.isPending ? <Loading rows={1} /> : recipes.isError ? <ErrorAlert error={recipes.error} onRetry={() => recipes.refetch()} /> : null}
          {rows.map((r, i) => {
            const recipe = usable.find((x) => x.id === r.recipeId);
            return (
              <Box key={r.key} sx={{ display: 'grid', gap: 1, alignItems: 'start', gridTemplateColumns: { xs: '1fr 1fr 40px', md: 'minmax(200px, 2fr) minmax(140px, 1fr) 150px 130px 40px' } }}>
                <TextField select size="small" label={translate('{sira}. kalem reçete', { sira: i + 1 })} value={usable.some((x) => x.id === r.recipeId) ? r.recipeId : ''} onChange={(e) => set(r.key, { recipeId: e.target.value })} sx={{ gridColumn: { xs: '1 / -1', md: 'auto' } }}>
                  {usable.map((x) => (
                    <MenuItem key={x.id} value={x.id}>
                      {x.name}
                    </MenuItem>
                  ))}
                </TextField>
                <TextField select size="small" label={translate('Hat')} value={lineOptions.some((l) => l.id === r.lineId) ? r.lineId : ''} onChange={(e) => set(r.key, { lineId: e.target.value })}>
                  <MenuItem value="">{translate('Hat yok')}</MenuItem>
                  {lineOptions.map((l) => (
                    <MenuItem key={l.id} value={l.id}>
                      {l.name}
                    </MenuItem>
                  ))}
                </TextField>
                <TextField select size="small" label={translate('Gün')} value={d.days.includes(r.plannedDate) ? r.plannedDate : ''} onChange={(e) => set(r.key, { plannedDate: e.target.value })}>
                  {d.days.map((day) => (
                    <MenuItem key={day} value={day}>
                      {fmtDate(day)}
                    </MenuItem>
                  ))}
                </TextField>
                <QtyField label={translate('Miktar')} value={r.quantity} onChange={(quantity) => set(r.key, { quantity })} unit={recipe?.unit} slotProps={{ htmlInput: { 'aria-label': translate('{sira}. kalem miktarı', { sira: i + 1 }) } }} />
                <IconButton size="small" aria-label={translate('{sira}. kalemi sil', { sira: i + 1 })} onClick={() => setDraft(rows.filter((x) => x.key !== r.key))} sx={{ mt: 0.25 }}>
                  <DeleteOutlineIcon fontSize="small" />
                </IconButton>
              </Box>
            );
          })}
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
            <Button size="small" startIcon={<AddIcon />} onClick={add} disabled={rows.length >= 300}>
              {translate('Kalem ekle')}
            </Button>
            <Box sx={{ flex: 1 }} />
            <Button size="small" onClick={() => { setDraft(null); setError(null); }}>
              {translate('Vazgeç')}
            </Button>
            <Button size="small" variant="contained" onClick={submit} disabled={save.isPending}>
              {translate('Kalemleri kaydet')}
            </Button>
          </Stack>
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      ) : d.items.length === 0 ? (
        <EmptyState title={translate('Planda kalem yok')} text={d.canEdit ? translate('Kalem ekleyin: reçete, hat, gün ve miktar.') : translate('Bu planı düzenleme yetkiniz yok.')} />
      ) : (
        <TableContainer component={Card} variant="outlined" sx={{ overflowX: 'auto' }}>
          <Table size="small" aria-label={translate('Plan kalemleri')}>
            <TableHead>
              <TableRow>
                <TableCell sx={sticky}>{translate('Reçete')}</TableCell>
                <TableCell>{translate('Gün')}</TableCell>
                <TableCell align="right">{translate('Miktar')}</TableCell>
                <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{translate('Hat')}</TableCell>
                <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                  {translate('Süre')}
                </TableCell>
                <TableCell>{translate('İş emri')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {d.items.map((i) => (
                <TableRow key={i.id}>
                  <TableCell sx={sticky}>
                    {i.recipeName}
                    <Typography variant="caption" color="text.secondary" display="block" sx={{ display: { sm: 'none' } }}>
                      {i.lineName ?? translate('Hat yok')}
                    </Typography>
                  </TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(i.plannedDate)}</TableCell>
                  <TableCell align="right" sx={numCell}>
                    {fmtQty(i.quantity)}
                    <Typography variant="caption" color="text.secondary" display="block">
                      {translate('{n} sefer', { n: i.batches })}
                    </Typography>
                  </TableCell>
                  <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{i.lineName ?? translate('Hat yok')}</TableCell>
                  <TableCell align="right" sx={{ ...numCell, display: { xs: 'none', sm: 'table-cell' } }}>
                    {i.minutes === null ? translate('Süre girilmemiş') : fmtMinutes(i.minutes)}{i.stepCount > 0 ? translate(' · {n} adım', { n: i.stepCount }) : ''}
                  </TableCell>
                  <TableCell>
                    {i.workOrder ? (
                      <Stack direction="row" spacing={0.5} alignItems="center">
                        <Link component="button" type="button" underline="hover" onClick={() => onOpenOrder(i.workOrder!.id)}>
                          #{i.workOrder.no}
                        </Link>
                        <StatusChip status={i.workOrder.status} label={i.workOrder.statusLabel} />
                      </Stack>
                    ) : (
                      '–'
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Box>
  );
}

function CapacitySection({ d }: { d: PlanDetail }) {
  const grid = capacityGrid(d.capacity);
  return (
    <Box>
      <Typography variant="subtitle1" component="h3" sx={{ mb: 1 }}>
        {translate('Hat kapasitesi')}
      </Typography>
      {grid.lines.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {translate('Hattı seçilmiş kalem yok. Kalemlere hat seçince günlük yük (hazırlık süresi / hattın günlük çalışma süresi) burada görünür.')}
        </Typography>
      ) : (
        <TableContainer component={Card} variant="outlined" sx={{ overflowX: 'auto' }}>
          <Table size="small" aria-label={translate('Hat kapasitesi')}>
            <TableHead>
              <TableRow>
                <TableCell sx={sticky}>{translate('Hat')}</TableCell>
                {grid.days.map((day) => (
                  <TableCell key={day} align="center" sx={{ whiteSpace: 'nowrap' }}>
                    {fmtDate(day)}
                  </TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {grid.lines.map((l) => (
                <TableRow key={l.id}>
                  <TableCell component="th" scope="row" sx={sticky}>
                    {l.name}
                  </TableCell>
                  {grid.days.map((day) => {
                    const c = grid.cell(l.id, day);
                    if (!c) return <TableCell key={day} align="center">–</TableCell>;
                    return (
                      <TableCell
                        key={day}
                        align="center"
                        data-over={c.over ? 'true' : undefined}
                        sx={{ ...numCell, bgcolor: c.over ? (t) => alpha(t.palette.error.main, 0.12) : c.load >= 85 ? 'warning.light' : undefined }}
                      >
                        <Typography variant="body2" sx={{ fontWeight: 600, color: c.over ? 'error.main' : undefined }}>
                          %{c.load}
                        </Typography>
                        <Typography variant="caption" color="text.secondary" display="block">
                          {fmtMinutes(c.required)} / {fmtMinutes(c.available)}
                        </Typography>
                        {c.over && <Chip size="small" color="error" label={translate('Aşım')} sx={{ mt: 0.5 }} />}
                        {c.unknown > 0 && (
                          <Typography variant="caption" color="warning.main" display="block">
                            {translate('{n} reçetenin süresi yok', { n: c.unknown })}
                          </Typography>
                        )}
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Box>
  );
}
