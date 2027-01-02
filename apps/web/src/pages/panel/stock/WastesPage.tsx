/**
 * Zayi: bozulan, dökülen ya da kullanılamayan ürünlerin kaydı. Nedene,
 * ürüne ya da güne göre gruplanır; toplam maliyet son alış fiyatıyla
 * hesaplanır. Kayıt silinmez, gerekçeyle iptal edilir. İsteğe bağlı fotoğraf.
 */
import { pricedTotal } from '../../../lib/stock';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import PhotoCameraOutlinedIcon from '@mui/icons-material/PhotoCameraOutlined';
import {
  Alert,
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
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { useEffect, useRef, useState } from 'react';

import { useSearchParams } from 'react-router-dom';
import { WasteLimits } from './WasteLimits';
import { WasteWeekdays } from './WasteWeekdays';
import { WasteWhyDialog } from './WasteWhyDialog';
import { useStockCreate, useStockSave } from './useStockCreate';
import { ApiError } from '../../../api/client';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { Meter, SectionCard, StatTile, StatusBadge } from '../../../components/ui';
import { useFormDraft } from '../../../lib/formDraft';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { linkLost } from '../../../lib/safePost';
import { useSession } from '../../../lib/session';
import { fmtQty, type LookupProduct, parseQty, STOCK_INVALIDATE, stockQs, useProductLookup, useWasteReasons, useWastes, type Waste, type WasteList, type WasteGroupBy } from '../../../lib/stock';
import {
  initialWarehouse,
  BranchSelect,
  DayField,
  ExportButtons,
  Filters,
  Money,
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
  warehouseDay,
  scopeDay,
} from './common';
import { LotSelect } from './LotSelect';
import { t, tx } from '../../../i18n';

const GROUPS: { key: WasteGroupBy; label: string; title: string }[] = [
  { key: 'reason', label: tx('Neden'), title: tx('Nedene göre') },
  { key: 'product', label: tx('Ürün'), title: tx('Ürüne göre') },
  { key: 'day', label: tx('Gün'), title: tx('Güne göre') },
];
const PHOTO_TYPES = 'image/jpeg,image/png,image/webp';

interface LineDraft {
  key: number;
  productId: string;
  quantity: string;
  unitId: string;
  reasonId: string;
  note: string;
  photo: File | null;
  lotId: string;
}

let lineSeq = 0;
const emptyLine = (reasonId = ''): LineDraft => ({ key: ++lineSeq, productId: '', quantity: '', unitId: '', reasonId, note: '', photo: null, lotId: '' });

function WasteDialog({ scope, selectedWarehouse, onClose }: { selectedWarehouse?: string; scope: StockScope; onClose(): void }) {
  const warehouses = scope.warehouses;
  const [warehouseId, setWarehouseId] = useState(() => initialWarehouse(scope, selectedWarehouse ?? ''));
  // Gün seçilmediyse deponun şubesinde süren iş günüdür.
  const [pickedWasteDate, setWasteDate] = useState<string | null>(null);
  const wasteDate = pickedWasteDate ?? warehouseDay(scope, warehouseId);
  const [lines, setLines] = useState<LineDraft[]>(() => [emptyLine()]);
  const [error, setError] = useState<string | null>(null);
  const [shortage, setShortage] = useState<string | null>(null);
  const warehouse = warehouses.find((w) => w.id === warehouseId);
  const lookup = useProductLookup(warehouse?.businessId);
  const reasons = useWasteReasons(warehouse?.businessId);
  const products = lookup.data?.items ?? [];
  const units = lookup.data?.units ?? [];
  const reasonList = reasons.data?.items ?? [];
  const { isCurrentSession, reportUnsentFile } = useSession();
  const { create, close, confirmation, request } = useStockCreate(onClose, '/stock/wastes', STOCK_INVALIDATE);
  const save = useStockSave(async (api, v: { body: Record<string, unknown>; photos: (File | null)[] }) => {
    const res = await create<{ items: Waste[] }>(v.body);
    // Fotoğraflar kayıttan sonra yüklenir; biri yüklenemezse kayıt yine de geçerlidir.
    const failed: string[] = [];
    let lost = false;
    for (const [i, file] of v.photos.entries()) {
      const waste = res.items[i];
      if (!file || !waste) continue;
      if (!isCurrentSession()) { reportUnsentFile(); break; }
      if (lost) { failed.push(waste.productName); continue; }
      const form = new FormData();
      form.append('photo', file);
      await api.upload(`/stock/wastes/${waste.id}/photo`, form).catch((e) => { failed.push(waste.productName); lost = linkLost(e); });
    }
    return { ...res, failed };
  }, STOCK_INVALIDATE);

  const draft = useFormDraft({
    form: 'zayi',
    request,
    files: lines.some((l) => l.photo),
    // Fotoğraf cihazda saklanmaz; sürdürülen kayıtta yeniden eklenir.
    value: lines.some((l) => l.productId) ? { warehouseId, wasteDate, lines: lines.map((l) => ({ ...l, photo: null })) } : null,
    save,
    usable: (v) => !v.warehouseId || warehouses.some((w) => w.id === v.warehouseId),
    restore: (v) => {
      setWarehouseId(v.warehouseId);
      setWasteDate(v.wasteDate);
      setLines(v.lines.map((l) => ({ ...l, key: emptyLine().key })));
    },
  });

  const setLine = (key: number, patch: Partial<LineDraft>) => setLines((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const pick = (key: number, p: LookupProduct | null) =>
    setLines((all) => {
      const next = all.map((l) => (l.key === key ? { ...l, productId: p?.id ?? '', unitId: p ? (p.displayUnitId ?? p.unitId) : '', lotId: '' } : l));
      const last = next[next.length - 1];
      return p && last.key === key && next.length < 50 ? [...next, emptyLine(last.reasonId)] : next;
    });
  const filled = lines.filter((l) => l.productId);
  const [photoWarning, setPhotoWarning] = useState<string | null>(null);

  const submit = (force: boolean) => {
    if (!warehouse) return setError(t('Depoyu seçin.'));
    if (!wasteDate) return setError(t('Zayi gününü seçin.'));
    if (filled.length === 0) return setError(t('En az bir ürün satırı ekleyin.'));
    const out: Record<string, unknown>[] = [];
    for (const [i, l] of filled.entries()) {
      const name = products.find((p) => p.id === l.productId)?.name ?? t('{sira}. satır', { sira: i + 1 });
      const quantity = parseQty(l.quantity);
      if (!quantity || quantity <= 0) return setError(t('{name}: miktarı sıfırdan büyük bir sayı olarak girin.', { name }));
      if (!l.unitId) return setError(t('{name}: birimi seçin.', { name }));
      if (!l.reasonId) return setError(t('{name}: zayi nedenini seçin.', { name }));
      out.push({ productId: l.productId, quantity, unitId: l.unitId, reasonId: l.reasonId, note: l.note.trim() || null, ...(l.lotId ? { lotId: l.lotId } : {}) });
    }
    setError(null);
    setShortage(null);
    save.mutate(
      { body: { warehouseId, wasteDate, lines: out, ...(force ? { force: true } : {}) }, photos: filled.map((l) => l.photo) },
      {
        onSuccess: (res) => {
          draft.clear();
          if (res.failed.length) setPhotoWarning(t('Zayi kaydedildi ancak şu ürünlerin fotoğrafı yüklenemedi: {liste}. Kaydı açıp yeniden ekleyebilirsiniz.', { liste: res.failed.join(', ') }));
          else onClose();
        },
        onError: (e) => {
          if (e instanceof ApiError && e.code === 'INSUFFICIENT_STOCK') setShortage(e.message);
        },
      },
    );
  };
  const saveError = save.error instanceof ApiError && save.error.code === 'INSUFFICIENT_STOCK' ? null : save.error;

  return (
    <Dialog open onClose={save.isPending ? undefined : close} maxWidth="lg" fullWidth>
      <DialogTitle>{t('Zayi kaydı')}</DialogTitle>
      <DialogContent inert={save.isPending} sx={{ '&&': { pt: 1.5 } }}>
        {photoWarning ? (
          <Alert severity="warning">{photoWarning}</Alert>
        ) : (
          <>
            {draft.notice}
            <Grid container spacing={2} sx={{ mt: 0 }}>
              <Grid size={{ xs: 12, sm: 6 }}>
                <WarehouseSelect
                  warehouses={warehouses}
                  value={warehouseId}
                  onChange={(id) => {
                    if (warehouses.find((w) => w.id === id)?.businessId !== warehouse?.businessId) setLines([emptyLine()]);
                    setWarehouseId(id);
                    setShortage(null);
                  }}
                  required
                  fullWidth
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 6 }}>
                <DayField label={t('Zayi günü')} value={wasteDate} onChange={setWasteDate} max={todayKey()} required fullWidth />
              </Grid>
            </Grid>
            <Typography variant="subtitle2" sx={{ mt: 2.5, mb: 1 }}>
              {t('Ürünler')}
            </Typography>
            {!warehouse ? (
              <Alert severity="info">{t('Ürün eklemek için önce depoyu seçin.')}</Alert>
            ) : lookup.isPending || reasons.isPending ? (
              <Loading rows={2} />
            ) : products.length === 0 ? (
              <Alert severity="info">{t('Bu işletmede henüz ürün kartı yok.')}</Alert>
            ) : (
              <Stack spacing={1.25} role="group" aria-label={t('Zayi satırları')}>
                {lines.map((l, i) => {
                  const p = products.find((x) => x.id === l.productId);
                  const options = p ? unitsOfFamily(units, p.family, p.displayUnitId ?? p.unitId) : [];
                  return (
                    <Box key={l.key} sx={{ display: 'grid', gap: 1, alignItems: 'start', gridTemplateColumns: { xs: '1fr 1fr', md: 'minmax(200px, 3fr) 110px 100px minmax(140px, 1.6fr) minmax(140px, 2fr) 40px 40px' } }}>
                      <Box sx={{ gridColumn: { xs: '1 / -1', md: 'auto' } }}>
                        <ProductPicker products={products} value={l.productId} onChange={(prod) => pick(l.key, prod)} label={t('{sira}. ürün', { sira: i + 1 })} autoFocus={i === 0} fullWidth />
                      </Box>
                      <QtyField label={t('Miktar')} value={l.quantity} onChange={(quantity) => setLine(l.key, { quantity })} disabled={!p} slotProps={{ htmlInput: { 'aria-label': t('{sira}. satır miktar', { sira: i + 1 }) } }} />
                      <TextField select size="small" label={t('Birim')} value={options.some((u) => u.id === l.unitId) ? l.unitId : ''} onChange={(e) => setLine(l.key, { unitId: e.target.value })} disabled={!p}>
                        {options.map((u) => (
                          <MenuItem key={u.id} value={u.id}>
                            {u.abbreviation}
                          </MenuItem>
                        ))}
                      </TextField>
                      <TextField select size="small" label={t('Neden')} value={reasonList.some((r) => r.id === l.reasonId) ? l.reasonId : ''} onChange={(e) => setLine(l.key, { reasonId: e.target.value })} disabled={!p}>
                        {reasonList.map((r) => (
                          <MenuItem key={r.id} value={r.id}>
                            {r.label ?? r.name}
                          </MenuItem>
                        ))}
                      </TextField>
                      <TextField size="small" label={t('Not')} value={l.note} onChange={(e) => setLine(l.key, { note: e.target.value })} disabled={!p} slotProps={{ htmlInput: { maxLength: 300, 'aria-label': t('{sira}. satır not', { sira: i + 1 }) } }} />
                      <IconButton component="label" size="small" disabled={!p} color={l.photo ? 'primary' : 'default'} aria-label={l.photo ? t('{sira}. satır fotoğrafı: {name}', { sira: i + 1, name: l.photo.name }) : t('{sira}. satıra fotoğraf ekle', { sira: i + 1 })} sx={{ mt: 0.25 }}>
                        <PhotoCameraOutlinedIcon fontSize="small" />
                        <input type="file" hidden accept={PHOTO_TYPES} onChange={(e) => setLine(l.key, { photo: e.target.files?.[0] ?? null })} />
                      </IconButton>
                      <IconButton size="small" aria-label={t('{sira}. satırı sil', { sira: i + 1 })} disabled={lines.length === 1} onClick={() => setLines((all) => all.filter((x) => x.key !== l.key))} sx={{ mt: 0.25 }}>
                        <DeleteOutlineIcon fontSize="small" />
                      </IconButton>
                      {p?.trackLots && (
                        <Box sx={{ gridColumn: '1 / -1', maxWidth: 520 }}>
                          <LotSelect warehouseId={warehouseId} productId={p.id} value={l.lotId} onChange={(lotId) => setLine(l.key, { lotId })} ariaLabel={t('{sira}. satır parti', { sira: i + 1 })} />
                        </Box>
                      )}
                    </Box>
                  );
                })}
                <Stack direction="row" justifyContent="space-between" alignItems="center">
                  <Button size="small" sx={{ flexShrink: 0, whiteSpace: 'nowrap' }} startIcon={<AddIcon />} onClick={() => setLines((all) => [...all, emptyLine(all[all.length - 1]?.reasonId)])} disabled={lines.length >= 50}>
                    {t('Satır ekle')}
                  </Button>
                  <Typography variant="body2" color="text.secondary">
                    {t('{n} ürün · Fotoğraf isteğe bağlıdır', { n: filled.length })}
                  </Typography>
                </Stack>
              </Stack>
            )}
            <Box sx={{ mt: 2 }}>
              {error && <Alert severity="error">{error}</Alert>}
              {shortage && (
                <Alert
                  severity="warning"
                  action={
                    <Button color="inherit" size="small" disabled={save.isPending} onClick={() => submit(true)}>
                      {t('Yine de kaydet')}
                    </Button>
                  }
                >
                  {shortage}{' '}{t('Kayıtlı stok yetersiz görünüyor. Zayi gerçekten olduysa yine de kaydedebilirsiniz; bakiye eksiye düşer ve sayımla düzeltilir.')}
                </Alert>
              )}
              <ErrorAlert error={saveError ?? lookup.error ?? reasons.error} />
            </Box>
          </>
        )}
      </DialogContent>
      {confirmation}
      {save.isPending && <LinearProgress />}
      <DialogActions>
        <Button disabled={save.isPending} onClick={close}>{photoWarning ? t('Kapat') : t('Vazgeç')}</Button>
        {!photoWarning && (
          <Button variant="contained" onClick={() => submit(false)} disabled={save.isPending}>
            {t('Zayi kaydet')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

/** Zayi fotoğrafı: yetkili istekle indirilir ve pencerede gösterilir. */
function WastePhoto({ wasteId }: { wasteId: string }) {
  const { api } = useSession();
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    let alive = true;
    let made: string | null = null;
    api
      .download(`/stock/wastes/${wasteId}/photo`, 'zayi.jpg')
      .then((file) => {
        if (!alive) return;
        made = URL.createObjectURL(file.blob);
        setUrl(made);
      })
      .catch((e: unknown) => alive && setError(e));
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [api, wasteId]);
  if (error) return <ErrorAlert error={error} />;
  if (!url) return <Loading rows={1} label={t('Fotoğraf yükleniyor')} />;
  return <Box component="img" src={url} alt={t('Zayi fotoğrafı')} sx={{ maxWidth: '100%', maxHeight: 320, borderRadius: 2, display: 'block' }} />;
}

function WasteDetailDialog({ waste, seesCost, onClose }: { waste: Waste; seesCost: boolean; onClose(): void }) {
  const input = useRef<HTMLInputElement | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [removing, setRemoving] = useState(false);
  const cancel = useAccountMutation((api, reason: string) => api.post(`/stock/wastes/${waste.id}/cancel`, { reason }), STOCK_INVALIDATE);
  const upload = useAccountMutation((api, file: File) => {
    const form = new FormData();
    form.append('photo', file);
    return api.upload(`/stock/wastes/${waste.id}/photo`, form);
  }, STOCK_INVALIDATE);
  const removePhoto = useAccountMutation((api, _: void) => api.delete(`/stock/wastes/${waste.id}/photo`), STOCK_INVALIDATE);
  const active = waste.status === 'ACTIVE';
  return (
    <Dialog open onClose={cancel.isPending || upload.isPending || removePhoto.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{t('Zayi ayrıntısı')}</DialogTitle>
      <DialogContent>
        <Stack spacing={1.5}>
          <Stack direction="row" spacing={2} alignItems="center" useFlexGap flexWrap="wrap">
            <Typography variant="body2">
              <strong>{waste.productName}</strong> · {waste.productCode}
            </Typography>
            {active ? <StatusBadge status="ahead" label={t('Geçerli')} /> : <StatusBadge status="critical" label={t('İptal edildi')} />}
          </Stack>
          <Typography variant="body2">
            {fmtDate(waste.wasteDate)} · {fmtQty(waste.quantity)} {waste.unit}
            {waste.unit !== waste.baseUnit ? ` (${fmtQty(waste.baseQuantity)} ${waste.baseUnit})` : ''} · {waste.reasonName}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {waste.branchName} · {waste.warehouseName} · {waste.createdByName}, {fmtDateTime(waste.createdAt)}
            {seesCost ? t(' · Maliyet: {tutar}', { tutar: waste.costAmount === null ? t('alış fiyatı yok') : fmtMoney(waste.costAmount) }) : ''}
          </Typography>
          {waste.note && <Typography variant="body2">{t('Not:')}{' '}{waste.note}</Typography>}
          {waste.source === 'POS' && (
            <Alert severity="info">
              {t('Satış ekranından kaydedildi')}{waste.posTicketNumber != null ? t(' (adisyon #{no})', { no: waste.posTicketNumber }) : ''}{t('. Bu kayıt buradan iptal edilemez; yanlışsa satış ekranında zayi işlemini geri alın.')}
            </Alert>
          )}
          {!active && (
            <Alert severity="warning">
              {t('{kisi} tarafından {zaman} iptal edildi. Gerekçe: {gerekce}', { kisi: waste.cancelledByName ?? '', zaman: waste.cancelledAt ? fmtDateTime(waste.cancelledAt) : '', gerekce: waste.cancelReason ?? '' })}
            </Alert>
          )}
          {waste.hasPhoto ? <WastePhoto wasteId={waste.id} /> : <Typography variant="body2" color="text.secondary">{t('Fotoğraf eklenmemiş.')}</Typography>}
          {waste.canCancel && active && (
            <Stack direction="row" spacing={1}>
              <Button size="small" startIcon={<PhotoCameraOutlinedIcon />} disabled={upload.isPending} onClick={() => input.current?.click()}>
                {waste.hasPhoto ? t('Fotoğrafı değiştir') : t('Fotoğraf ekle')}
              </Button>
              {waste.hasPhoto && (
                <Button size="small" color="error" onClick={() => setRemoving(true)}>
                  {t('Fotoğrafı kaldır')}
                </Button>
              )}
              <input
                ref={input}
                type="file"
                hidden
                accept={PHOTO_TYPES}
                aria-label={t('Zayi fotoğrafı')}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) upload.mutate(file, { onSuccess: onClose });
                }}
              />
            </Stack>
          )}
          <ErrorAlert error={upload.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        {waste.canCancel && active && (
          <Button color="error" onClick={() => setCancelling(true)}>
            {t('Zayi kaydını iptal et')}
          </Button>
        )}
        <Button onClick={onClose} disabled={cancel.isPending || upload.isPending || removePhoto.isPending}>{t('Kapat')}</Button>
      </DialogActions>
      {cancelling && (
        <ReasonDialog
          title={t('Zayi kaydı iptal edilsin mi?')}
          text={t('Zayi edilen miktar ters hareketle stoğa geri eklenir. Kayıt silinmez; iptal edildi olarak görünür.')}
          confirmLabel={t('Zayi kaydını iptal et')}
          busy={cancel.isPending}
          error={cancel.error}
          onConfirm={(reason) => cancel.mutate(reason, { onSuccess: onClose })}
          onClose={() => {
            cancel.reset();
            setCancelling(false);
          }}
        />
      )}
      <ConfirmDialog
        open={removing}
        title={t('Fotoğraf kaldırılsın mı?')}
        text={t('Fotoğraf kalıcı olarak silinir; zayi kaydı değişmez.')}
        confirmLabel={t('Fotoğrafı kaldır')}
        danger
        busy={removePhoto.isPending}
        error={removePhoto.error}
        onConfirm={() => removePhoto.mutate(undefined, { onSuccess: onClose })}
        onClose={() => {
          removePhoto.reset();
          setRemoving(false);
        }}
      />
    </Dialog>
  );
}

export function StockWastesPage() {
  const scope = useStockScope();
  const { range, setRange, error: rangeError, today } = useUrlRange('month', scopeDay(scope));
  const [warehouseId, setWarehouseId] = useUrlParam('depo');
  const [reasonId, setReasonId] = useUrlParam('neden');
  const [status, setStatus] = useUrlParam('durum');
  const [groupRaw, setGroup] = useUrlParam('grup', 'reason');
  const [q, setQ] = useUrlParam('ara');
  const [page, setPage] = usePage();
  const [, setParams] = useSearchParams();
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<Waste | null>(null);
  const [why, setWhy] = useState(false);
  const groupBy = (GROUPS.some((g) => g.key === groupRaw) ? groupRaw : 'reason') as WasteGroupBy;
  const warehouses = scope.warehouses.filter((w) => !scope.branchId || w.branchId === scope.branchId);
  const validWarehouse = warehouses.some((w) => w.id === warehouseId) ? warehouseId : '';
  const filter = { branchId: scope.branchId, warehouseId: validWarehouse, reasonId, status, groupBy, q: q.trim(), from: range.from, to: range.to };
  const list = useWastes({ ...filter, page });
  const data = list.data;
  const filtered = !!(validWarehouse || reasonId || status || q.trim());
  // Eksik maliyeti sıfır gibi çizme veya diğer çubukların ölçeğine katma.
  const groupAmount = (group: WasteList['groups'][number]) => {
    if (!data?.seesCost) return group.count;
    if (group.unpricedCount == null && data.total.unpricedCount !== 0) return null;
    return group.unpricedCount ? null : group.cost;
  };
  const groupMax = (data?.groups ?? []).reduce((max, group) => Math.max(max, groupAmount(group) ?? 0), 1);
  // Kayıt iptal edilince ya da fotoğrafı değişince açık pencere güncel kaydı gösterir.
  const current = open ? (data?.items.find((w) => w.id === open.id) ?? open) : null;

  return (
    <>
      <PageHeader
        title={t('Zayi')}
        subtitle={t('Bozulan, dökülen, son kullanma tarihi geçen ya da kullanılamayan ürünler: nedeniyle ve maliyetiyle.')}
        action={
          data?.canCreate && (
            <Button data-tour="stok-zayi-yeni" variant="contained" startIcon={<AddIcon />} onClick={() => setAdding(true)}>
              {t('Zayi kaydet')}
            </Button>
          )
        }
      />
      <Filters>
        <BranchSelect branches={scope.branches} value={scope.branchId} onChange={scope.setBranchId} allLabel={t('Bütün şubeler')} />
        <WarehouseSelect warehouses={warehouses} value={validWarehouse} onChange={setWarehouseId} allLabel={t('Bütün depolar')} />
        <TextField data-tour="stok-zayi-neden" select size="small" label={t('Neden')} value={!data || data.reasons.some((r) => r.id === reasonId) ? reasonId : ''} onChange={(e) => setReasonId(e.target.value)} sx={{ minWidth: 170 }}>
          <MenuItem value="">{t('Bütün nedenler')}</MenuItem>
          {(data?.reasons ?? []).map((r) => (
            <MenuItem key={r.id} value={r.id}>
              {r.name}
              {r.archived ? t(' (arşivli)') : ''}
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label={t('Durum')} value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 150 }}>
          <MenuItem value="">{t('Bütün kayıtlar')}</MenuItem>
          <MenuItem value="ACTIVE">{t('Geçerli')}</MenuItem>
          <MenuItem value="CANCELLED">{t('İptal edilen')}</MenuItem>
        </TextField>
        <SearchField value={q} onChange={setQ} placeholder={t('Ürün, stok kodu ya da not')} />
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
            <Grid size={{ xs: 6, sm: 4 }}>
              <StatTile label={t('Zayi kaydı')} value={data.total.count} note={t('İptal edilenler hariç')} />
            </Grid>
            {data.seesCost && (
              <>
                <Grid size={{ xs: 6, sm: 4 }}>
                  <StatTile label={t('Zayi maliyeti')} value={pricedTotal(data.total.cost, data.total.unpricedCount)} note={t('Son alış fiyatıyla')} />
                </Grid>
                <Grid size={{ xs: 12, sm: 4 }}>
                  <StatTile label={t('Maliyeti hesaplanamayan')} value={data.total.unpricedCount ?? '–'} note={t('Alış fiyatı olmayan ürünler')} />
                </Grid>
              </>
            )}
          </Grid>
          {data.seesCost && status !== 'CANCELLED' && (
            <Button variant="outlined" onClick={() => setWhy(true)} sx={{ mb: 2, minHeight: 44 }}>
              {t('Zayi neden değişti?')}
            </Button>
          )}

          {data.seesCost && <WasteLimits branchId={scope.branchId || undefined} />}
          <WasteWeekdays
            filter={{ branchId: scope.branchId, warehouseId: validWarehouse, reasonId, q: q.trim() }}
            onShow={(r, days) =>
              setParams(
                (prev) => {
                  const next = new URLSearchParams(prev);
                  for (const [key, value] of [['ara', r.productName], ['bas', days.from], ['bit', days.to]]) next.set(key, value);
                  for (const key of ['sayfa', 'durum']) next.delete(key);
                  return next;
                },
                { replace: true },
              )
            }
          />

          {data.groups.length > 0 && (
            <Box sx={{ mb: 2 }}>
              <SectionCard
                title={t(GROUPS.find((g) => g.key === groupBy)?.title ?? '')}
                action={
                  <ToggleButtonGroup data-tour="stok-zayi-gruplama" size="small" exclusive value={groupBy} onChange={(_, v: WasteGroupBy | null) => v && setGroup(v)} aria-label={t('Gruplama')}>
                    {GROUPS.map((g) => (
                      <ToggleButton key={g.key} value={g.key}>
                        {t(g.label)}
                      </ToggleButton>
                    ))}
                  </ToggleButtonGroup>
                }
              >
                <Stack spacing={1.25}>
                  {data.groups.slice(0, 12).map((g) => {
                    const label = groupBy === 'day' ? fmtDate(g.key) : g.label;
                    const amount = groupAmount(g);
                    return (
                      <div key={g.key}>
                        <Stack direction="row" justifyContent="space-between" spacing={2}>
                          <Typography variant="body2">{label}</Typography>
                          <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums', textAlign: 'end' }}>
                            {t('{n} kayıt', { n: g.count })}{g.quantity !== null && g.unit ? ` · ${fmtQty(g.quantity)} ${g.unit}` : ''}
                            {data.seesCost ? ` · ${pricedTotal(g.unpricedCount ? g.cost : amount, g.unpricedCount)}` : ''}
                          </Typography>
                        </Stack>
                        {amount !== null && <Meter value={amount} max={groupMax} label={t('{label}: {count} kayıt', { label, count: g.count })} height={6} />}
                      </div>
                    );
                  })}
                  {data.groups.length > 12 && (
                    <Typography variant="caption" color="text.secondary">
                      {t('İlk 12 grup gösteriliyor; tamamı dışa aktarılan dosyada.')}
                    </Typography>
                  )}
                </Stack>
              </SectionCard>
            </Box>
          )}

          <Stack data-tour="stok-zayi-disa-aktar" direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
            <Typography variant="body2" color="text.secondary">
              {fmtDate(data.from)} – {fmtDate(data.to)} · {t('{n} kayıt', { n: data.count })}
            </Typography>
            <ExportButtons path={`/stock/wastes/export${stockQs(filter)}`} name="zayi" disabled={data.count === 0} />
          </Stack>
          {data.items.length === 0 ? (
            <EmptyState
              title={filtered ? t('Süzgeçlere uyan zayi kaydı yok') : t('Bu aralıkta zayi kaydı yok')}
              text={data.canCreate && !filtered ? t('Bozulan ya da dökülen ürünü nedeniyle kaydedin; stoktan düşülür ve maliyeti raporlanır.') : t('Süzgeçleri ya da tarih aralığını değiştirin.')}
              action={
                data.canCreate &&
                !filtered && (
                  <Button variant="contained" onClick={() => setAdding(true)}>
                    {t('Zayi kaydet')}
                  </Button>
                )
              }
            />
          ) : (
            <>
              <Box data-tour="stok-zayi-tablo">
                <ResponsiveTable
                  label={t('Zayi kayıtları')}
                  rows={data.items}
                  rowKey={(w) => w.id}
                  card={(w) => ({
                    label: `${w.productName} · ${fmtDate(w.wasteDate)}`,
                    title: w.productName,
                    subtitle: [fmtDate(w.wasteDate), w.productCode, w.hasPhoto ? t('Fotoğraflı') : null, w.source === 'POS' ? t('Satış ekranı{v}', { v: w.posTicketNumber != null ? `, adisyon #${w.posTicketNumber}` : '' }) : null].filter(Boolean).join(' · '),
                    amount: data.seesCost ? <Money v={w.costAmount} /> : `${fmtQty(w.quantity)} ${w.unit}`,
                    amountLabel: data.seesCost ? t('Maliyet') : t('Miktar'),
                    badge: w.status === 'CANCELLED' ? <StatusBadge status="critical" label={t('İptal edildi')} /> : undefined,
                    fields: [
                      data.seesCost && { label: t('Miktar'), value: `${fmtQty(w.quantity)} ${w.unit}` },
                      { label: t('Neden'), value: w.reasonName },
                      { label: t('Depo'), value: scope.branches.length > 1 ? `${w.warehouseName} · ${w.branchName}` : w.warehouseName },
                      !!w.note && { label: t('Not'), value: w.note },
                      { label: t('Kaydeden'), value: w.createdByName },
                    ],
                    onOpen: () => setOpen(w),
                  })}
                >
                  <TableContainer component={Card}>
                    <Table size="small" aria-label={t('Zayi kayıtları')}>
                      <TableHead>
                        <TableRow>
                          <TableCell>{t('Gün')}</TableCell>
                          <TableCell>{t('Ürün')}</TableCell>
                          <TableCell align="right">{t('Miktar')}</TableCell>
                          <TableCell>{t('Neden')}</TableCell>
                          {data.seesCost && <TableCell align="right">{t('Maliyet')}</TableCell>}
                          <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{t('Depo')}</TableCell>
                          <TableCell sx={{ display: { xs: 'none', lg: 'table-cell' } }}>{t('Not')}</TableCell>
                          <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{t('Kaydeden')}</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {data.items.map((w) => (
                          <TableRow key={w.id} hover sx={{ cursor: 'pointer', ...(w.status === 'CANCELLED' ? { opacity: 0.55 } : {}) }} onClick={() => setOpen(w)}>
                            <TableCell sx={{ whiteSpace: 'nowrap' }}>
                              {fmtDate(w.wasteDate)}
                              {w.status === 'CANCELLED' && (
                                <Typography variant="caption" color="error" display="block">
                                  {t('İptal edildi')}
                                </Typography>
                              )}
                            </TableCell>
                            <TableCell>
                              {w.productName}
                              <Typography variant="caption" color="text.secondary" display="block">
                                {w.productCode}
                                {w.hasPhoto ? t(' · Fotoğraflı') : ''}
                                {w.source === 'POS' ? t(' · Satış ekranı{v}', { v: w.posTicketNumber != null ? `, adisyon #${w.posTicketNumber}` : '' }) : ''}
                              </Typography>
                            </TableCell>
                            <TableCell align="right" sx={numCell}>
                              {fmtQty(w.quantity)} {w.unit}
                            </TableCell>
                            <TableCell>{w.reasonName}</TableCell>
                            {data.seesCost && (
                              <TableCell align="right" sx={numCell}>
                                <Money v={w.costAmount} />
                              </TableCell>
                            )}
                            <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                              {w.warehouseName}
                              {scope.branches.length > 1 && (
                                <Typography variant="caption" color="text.secondary" display="block">
                                  {w.branchName}
                                </Typography>
                              )}
                            </TableCell>
                            <TableCell sx={{ display: { xs: 'none', lg: 'table-cell' }, maxWidth: 240 }}>{w.note ?? '–'}</TableCell>
                            <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{w.createdByName}</TableCell>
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
      {why && <WasteWhyDialog filter={{ branchId: scope.branchId, warehouseId: validWarehouse, reasonId, q: q.trim(), from: range.from, to: range.to }} onClose={() => setWhy(false)} />}
      {adding && <WasteDialog scope={scope} selectedWarehouse={validWarehouse} onClose={() => setAdding(false)} />}
      {current && data && <WasteDetailDialog waste={current} seesCost={data.seesCost} onClose={() => setOpen(null)} />}
    </>
  );
}
