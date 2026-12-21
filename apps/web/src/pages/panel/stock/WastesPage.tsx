/**
 * Zayi: bozulan, dökülen ya da kullanılamayan ürünlerin kaydı. Nedene,
 * ürüne ya da güne göre gruplanır; toplam maliyet son alış fiyatıyla
 * hesaplanır. Kayıt silinmez, gerekçeyle iptal edilir. İsteğe bağlı fotoğraf.
 */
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

import { ApiError } from '../../../api/client';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { Meter, SectionCard, StatTile, StatusBadge } from '../../../components/ui';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { useSession } from '../../../lib/session';
import { fmtQty, type LookupProduct, parseQty, STOCK_INVALIDATE, stockQs, useProductLookup, useWasteReasons, useWastes, type Waste, type WasteGroupBy } from '../../../lib/stock';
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
} from './common';
import { LotSelect } from './LotSelect';

const GROUPS: { key: WasteGroupBy; label: string; title: string }[] = [
  { key: 'reason', label: 'Neden', title: 'Nedene göre' },
  { key: 'product', label: 'Ürün', title: 'Ürüne göre' },
  { key: 'day', label: 'Gün', title: 'Güne göre' },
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
  const [wasteDate, setWasteDate] = useState(todayKey());
  const [lines, setLines] = useState<LineDraft[]>(() => [emptyLine()]);
  const [error, setError] = useState<string | null>(null);
  const [shortage, setShortage] = useState<string | null>(null);
  const warehouse = warehouses.find((w) => w.id === warehouseId);
  const lookup = useProductLookup(warehouse?.businessId);
  const reasons = useWasteReasons(warehouse?.businessId);
  const products = lookup.data?.items ?? [];
  const units = lookup.data?.units ?? [];
  const reasonList = reasons.data?.items ?? [];
  const save = useAccountMutation(async (api, v: { body: Record<string, unknown>; photos: (File | null)[] }) => {
    const res = await api.post<{ items: Waste[] }>('/stock/wastes', v.body);
    // Fotoğraflar kayıttan sonra yüklenir; biri yüklenemezse kayıt yine de geçerlidir.
    const failed: string[] = [];
    for (const [i, file] of v.photos.entries()) {
      const waste = res.items[i];
      if (!file || !waste) continue;
      const form = new FormData();
      form.append('photo', file);
      await api.upload(`/stock/wastes/${waste.id}/photo`, form).catch(() => failed.push(waste.productName));
    }
    return { ...res, failed };
  }, STOCK_INVALIDATE);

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
    if (!warehouse) return setError('Depoyu seçin.');
    if (!wasteDate) return setError('Zayi gününü seçin.');
    if (filled.length === 0) return setError('En az bir ürün satırı ekleyin.');
    const out: Record<string, unknown>[] = [];
    for (const [i, l] of filled.entries()) {
      const name = products.find((p) => p.id === l.productId)?.name ?? `${i + 1}. satır`;
      const quantity = parseQty(l.quantity);
      if (!quantity || quantity <= 0) return setError(`${name}: miktarı sıfırdan büyük bir sayı olarak girin.`);
      if (!l.unitId) return setError(`${name}: birimi seçin.`);
      if (!l.reasonId) return setError(`${name}: zayi nedenini seçin.`);
      out.push({ productId: l.productId, quantity, unitId: l.unitId, reasonId: l.reasonId, note: l.note.trim() || null, ...(l.lotId ? { lotId: l.lotId } : {}) });
    }
    setError(null);
    setShortage(null);
    save.mutate(
      { body: { warehouseId, wasteDate, lines: out, ...(force ? { force: true } : {}) }, photos: filled.map((l) => l.photo) },
      {
        onSuccess: (res) => (res.failed.length ? setPhotoWarning(`Zayi kaydedildi ancak şu ürünlerin fotoğrafı yüklenemedi: ${res.failed.join(', ')}. Kaydı açıp yeniden ekleyebilirsiniz.`) : onClose()),
        onError: (e) => {
          if (e instanceof ApiError && e.code === 'INSUFFICIENT_STOCK') setShortage(e.message);
        },
      },
    );
  };
  const saveError = save.error instanceof ApiError && save.error.code === 'INSUFFICIENT_STOCK' ? null : save.error;

  return (
    <Dialog open onClose={onClose} maxWidth="lg" fullWidth>
      <DialogTitle>Zayi kaydı</DialogTitle>
      <DialogContent>
        {photoWarning ? (
          <Alert severity="warning">{photoWarning}</Alert>
        ) : (
          <>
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
                <DayField label="Zayi günü" value={wasteDate} onChange={setWasteDate} max={todayKey()} required fullWidth />
              </Grid>
            </Grid>
            <Typography variant="subtitle2" sx={{ mt: 2.5, mb: 1 }}>
              Ürünler
            </Typography>
            {!warehouse ? (
              <Alert severity="info">Ürün eklemek için önce depoyu seçin.</Alert>
            ) : lookup.isPending || reasons.isPending ? (
              <Loading rows={2} />
            ) : products.length === 0 ? (
              <Alert severity="info">Bu işletmede henüz ürün kartı yok.</Alert>
            ) : (
              <Stack spacing={1.25} role="group" aria-label="Zayi satırları">
                {lines.map((l, i) => {
                  const p = products.find((x) => x.id === l.productId);
                  const options = p ? unitsOfFamily(units, p.family, p.displayUnitId ?? p.unitId) : [];
                  return (
                    <Box key={l.key} sx={{ display: 'grid', gap: 1, alignItems: 'start', gridTemplateColumns: { xs: '1fr 1fr', md: 'minmax(200px, 3fr) 110px 100px minmax(140px, 1.6fr) minmax(140px, 2fr) 40px 40px' } }}>
                      <Box sx={{ gridColumn: { xs: '1 / -1', md: 'auto' } }}>
                        <ProductPicker products={products} value={l.productId} onChange={(prod) => pick(l.key, prod)} label={`${i + 1}. ürün`} autoFocus={i === 0} fullWidth />
                      </Box>
                      <QtyField label="Miktar" value={l.quantity} onChange={(quantity) => setLine(l.key, { quantity })} disabled={!p} slotProps={{ htmlInput: { 'aria-label': `${i + 1}. satır miktar` } }} />
                      <TextField select size="small" label="Birim" value={options.some((u) => u.id === l.unitId) ? l.unitId : ''} onChange={(e) => setLine(l.key, { unitId: e.target.value })} disabled={!p}>
                        {options.map((u) => (
                          <MenuItem key={u.id} value={u.id}>
                            {u.abbreviation}
                          </MenuItem>
                        ))}
                      </TextField>
                      <TextField select size="small" label="Neden" value={reasonList.some((r) => r.id === l.reasonId) ? l.reasonId : ''} onChange={(e) => setLine(l.key, { reasonId: e.target.value })} disabled={!p}>
                        {reasonList.map((r) => (
                          <MenuItem key={r.id} value={r.id}>
                            {r.name}
                          </MenuItem>
                        ))}
                      </TextField>
                      <TextField size="small" label="Not" value={l.note} onChange={(e) => setLine(l.key, { note: e.target.value })} disabled={!p} slotProps={{ htmlInput: { maxLength: 300, 'aria-label': `${i + 1}. satır not` } }} />
                      <IconButton component="label" size="small" disabled={!p} color={l.photo ? 'primary' : 'default'} aria-label={l.photo ? `${i + 1}. satır fotoğrafı: ${l.photo.name}` : `${i + 1}. satıra fotoğraf ekle`} sx={{ mt: 0.25 }}>
                        <PhotoCameraOutlinedIcon fontSize="small" />
                        <input type="file" hidden accept={PHOTO_TYPES} onChange={(e) => setLine(l.key, { photo: e.target.files?.[0] ?? null })} />
                      </IconButton>
                      <IconButton size="small" aria-label={`${i + 1}. satırı sil`} disabled={lines.length === 1} onClick={() => setLines((all) => all.filter((x) => x.key !== l.key))} sx={{ mt: 0.25 }}>
                        <DeleteOutlineIcon fontSize="small" />
                      </IconButton>
                      {p?.trackLots && (
                        <Box sx={{ gridColumn: '1 / -1', maxWidth: 520 }}>
                          <LotSelect warehouseId={warehouseId} productId={p.id} value={l.lotId} onChange={(lotId) => setLine(l.key, { lotId })} ariaLabel={`${i + 1}. satır parti`} />
                        </Box>
                      )}
                    </Box>
                  );
                })}
                <Stack direction="row" justifyContent="space-between" alignItems="center">
                  <Button size="small" startIcon={<AddIcon />} onClick={() => setLines((all) => [...all, emptyLine(all[all.length - 1]?.reasonId)])} disabled={lines.length >= 50}>
                    Satır ekle
                  </Button>
                  <Typography variant="body2" color="text.secondary">
                    {filled.length} ürün · Fotoğraf isteğe bağlıdır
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
                      Yine de kaydet
                    </Button>
                  }
                >
                  {shortage} Kayıtlı stok yetersiz görünüyor. Zayi gerçekten olduysa yine de kaydedebilirsiniz; bakiye eksiye düşer ve sayımla düzeltilir.
                </Alert>
              )}
              <ErrorAlert error={saveError ?? lookup.error ?? reasons.error} />
            </Box>
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{photoWarning ? 'Kapat' : 'Vazgeç'}</Button>
        {!photoWarning && (
          <Button variant="contained" onClick={() => submit(false)} disabled={save.isPending}>
            Zayi kaydet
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
  if (!url) return <Loading rows={1} label="Fotoğraf yükleniyor" />;
  return <Box component="img" src={url} alt="Zayi fotoğrafı" sx={{ maxWidth: '100%', maxHeight: 320, borderRadius: 2, display: 'block' }} />;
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
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Zayi ayrıntısı</DialogTitle>
      <DialogContent>
        <Stack spacing={1.5}>
          <Stack direction="row" spacing={2} alignItems="center" useFlexGap flexWrap="wrap">
            <Typography variant="body2">
              <strong>{waste.productName}</strong> · {waste.productCode}
            </Typography>
            {active ? <StatusBadge status="ahead" label="Geçerli" /> : <StatusBadge status="critical" label="İptal edildi" />}
          </Stack>
          <Typography variant="body2">
            {fmtDate(waste.wasteDate)} · {fmtQty(waste.quantity)} {waste.unit}
            {waste.unit !== waste.baseUnit ? ` (${fmtQty(waste.baseQuantity)} ${waste.baseUnit})` : ''} · {waste.reasonName}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {waste.branchName} · {waste.warehouseName} · {waste.createdByName}, {fmtDateTime(waste.createdAt)}
            {seesCost ? ` · Maliyet: ${waste.costAmount === null ? 'alış fiyatı yok' : fmtMoney(waste.costAmount)}` : ''}
          </Typography>
          {waste.note && <Typography variant="body2">Not: {waste.note}</Typography>}
          {waste.source === 'POS' && (
            <Alert severity="info">
              Satış ekranından kaydedildi{waste.posTicketNumber != null ? ` (adisyon #${waste.posTicketNumber})` : ''}. Bu kayıt buradan iptal edilemez; yanlışsa satış ekranında zayi işlemini geri alın.
            </Alert>
          )}
          {!active && (
            <Alert severity="warning">
              {waste.cancelledByName} tarafından {waste.cancelledAt ? fmtDateTime(waste.cancelledAt) : ''} iptal edildi. Gerekçe: {waste.cancelReason}
            </Alert>
          )}
          {waste.hasPhoto ? <WastePhoto wasteId={waste.id} /> : <Typography variant="body2" color="text.secondary">Fotoğraf eklenmemiş.</Typography>}
          {waste.canCancel && active && (
            <Stack direction="row" spacing={1}>
              <Button size="small" startIcon={<PhotoCameraOutlinedIcon />} disabled={upload.isPending} onClick={() => input.current?.click()}>
                {waste.hasPhoto ? 'Fotoğrafı değiştir' : 'Fotoğraf ekle'}
              </Button>
              {waste.hasPhoto && (
                <Button size="small" color="error" onClick={() => setRemoving(true)}>
                  Fotoğrafı kaldır
                </Button>
              )}
              <input
                ref={input}
                type="file"
                hidden
                accept={PHOTO_TYPES}
                aria-label="Zayi fotoğrafı"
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
            Zayi kaydını iptal et
          </Button>
        )}
        <Button onClick={onClose}>Kapat</Button>
      </DialogActions>
      {cancelling && (
        <ReasonDialog
          title="Zayi kaydı iptal edilsin mi?"
          text="Zayi edilen miktar ters hareketle stoğa geri eklenir. Kayıt silinmez; iptal edildi olarak görünür."
          confirmLabel="Zayi kaydını iptal et"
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
        title="Fotoğraf kaldırılsın mı?"
        text="Fotoğraf kalıcı olarak silinir; zayi kaydı değişmez."
        confirmLabel="Fotoğrafı kaldır"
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
  const { range, setRange, error: rangeError, today } = useUrlRange('month');
  const [warehouseId, setWarehouseId] = useUrlParam('depo');
  const [reasonId, setReasonId] = useUrlParam('neden');
  const [status, setStatus] = useUrlParam('durum');
  const [groupRaw, setGroup] = useUrlParam('grup', 'reason');
  const [q, setQ] = useUrlParam('ara');
  const [page, setPage] = usePage();
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<Waste | null>(null);
  const groupBy = (GROUPS.some((g) => g.key === groupRaw) ? groupRaw : 'reason') as WasteGroupBy;
  const warehouses = scope.warehouses.filter((w) => !scope.branchId || w.branchId === scope.branchId);
  const validWarehouse = warehouses.some((w) => w.id === warehouseId) ? warehouseId : '';
  const filter = { branchId: scope.branchId, warehouseId: validWarehouse, reasonId, status, groupBy, q: q.trim(), from: range.from, to: range.to };
  const list = useWastes({ ...filter, page });
  const data = list.data;
  const filtered = !!(validWarehouse || reasonId || status || q.trim());
  const groupMax = Math.max(1, ...(data?.groups ?? []).map((g) => (data?.seesCost ? (g.cost ?? 0) : g.count)));
  // Kayıt iptal edilince ya da fotoğrafı değişince açık pencere güncel kaydı gösterir.
  const current = open ? (data?.items.find((w) => w.id === open.id) ?? open) : null;

  return (
    <>
      <PageHeader
        title="Zayi"
        subtitle="Bozulan, dökülen, son kullanma tarihi geçen ya da kullanılamayan ürünler: nedeniyle ve maliyetiyle."
        action={
          data?.canCreate && (
            <Button data-tour="stok-zayi-yeni" variant="contained" startIcon={<AddIcon />} onClick={() => setAdding(true)}>
              Zayi kaydet
            </Button>
          )
        }
      />
      <Filters>
        <BranchSelect branches={scope.branches} value={scope.branchId} onChange={scope.setBranchId} allLabel="Bütün şubeler" />
        <WarehouseSelect warehouses={warehouses} value={validWarehouse} onChange={setWarehouseId} allLabel="Bütün depolar" />
        <TextField data-tour="stok-zayi-neden" select size="small" label="Neden" value={!data || data.reasons.some((r) => r.id === reasonId) ? reasonId : ''} onChange={(e) => setReasonId(e.target.value)} sx={{ minWidth: 170 }}>
          <MenuItem value="">Bütün nedenler</MenuItem>
          {(data?.reasons ?? []).map((r) => (
            <MenuItem key={r.id} value={r.id}>
              {r.name}
              {r.archived ? ' (arşivli)' : ''}
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label="Durum" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 150 }}>
          <MenuItem value="">Bütün kayıtlar</MenuItem>
          <MenuItem value="ACTIVE">Geçerli</MenuItem>
          <MenuItem value="CANCELLED">İptal edilen</MenuItem>
        </TextField>
        <SearchField value={q} onChange={setQ} placeholder="Ürün, stok kodu ya da not" />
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
              <StatTile label="Zayi kaydı" value={data.total.count} note="İptal edilenler hariç" />
            </Grid>
            {data.seesCost && (
              <>
                <Grid size={{ xs: 6, sm: 4 }}>
                  <StatTile label="Zayi maliyeti" value={fmtMoney(data.total.cost ?? 0)} note="Son alış fiyatıyla" />
                </Grid>
                <Grid size={{ xs: 12, sm: 4 }}>
                  <StatTile label="Maliyeti hesaplanamayan" value={data.total.unpricedCount ?? 0} note="Alış fiyatı olmayan ürünler" />
                </Grid>
              </>
            )}
          </Grid>

          {data.groups.length > 0 && (
            <Box sx={{ mb: 2 }}>
              <SectionCard
                title={GROUPS.find((g) => g.key === groupBy)?.title}
                action={
                  <ToggleButtonGroup data-tour="stok-zayi-gruplama" size="small" exclusive value={groupBy} onChange={(_, v: WasteGroupBy | null) => v && setGroup(v)} aria-label="Gruplama">
                    {GROUPS.map((g) => (
                      <ToggleButton key={g.key} value={g.key}>
                        {g.label}
                      </ToggleButton>
                    ))}
                  </ToggleButtonGroup>
                }
              >
                <Stack spacing={1.25}>
                  {data.groups.slice(0, 12).map((g) => {
                    const label = groupBy === 'day' ? fmtDate(g.key) : g.label;
                    const amount = data.seesCost ? (g.cost ?? 0) : g.count;
                    return (
                      <div key={g.key}>
                        <Stack direction="row" justifyContent="space-between" spacing={2}>
                          <Typography variant="body2">{label}</Typography>
                          <Typography variant="body2" sx={numCell}>
                            {g.count} kayıt{g.quantity !== null && g.unit ? ` · ${fmtQty(g.quantity)} ${g.unit}` : ''}
                            {data.seesCost ? ` · ${fmtMoney(g.cost ?? 0)}` : ''}
                          </Typography>
                        </Stack>
                        <Meter value={amount} max={groupMax} label={`${label}: ${g.count} kayıt`} height={6} />
                      </div>
                    );
                  })}
                  {data.groups.length > 12 && (
                    <Typography variant="caption" color="text.secondary">
                      İlk 12 grup gösteriliyor; tamamı dışa aktarılan dosyada.
                    </Typography>
                  )}
                </Stack>
              </SectionCard>
            </Box>
          )}

          <Stack data-tour="stok-zayi-disa-aktar" direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
            <Typography variant="body2" color="text.secondary">
              {fmtDate(data.from)} – {fmtDate(data.to)} · {data.count} kayıt
            </Typography>
            <ExportButtons path={`/stock/wastes/export${stockQs(filter)}`} name="zayi" disabled={data.count === 0} />
          </Stack>
          {data.items.length === 0 ? (
            <EmptyState
              title={filtered ? 'Süzgeçlere uyan zayi kaydı yok' : 'Bu aralıkta zayi kaydı yok'}
              text={data.canCreate && !filtered ? 'Bozulan ya da dökülen ürünü nedeniyle kaydedin; stoktan düşülür ve maliyeti raporlanır.' : 'Süzgeçleri ya da tarih aralığını değiştirin.'}
              action={
                data.canCreate &&
                !filtered && (
                  <Button variant="contained" onClick={() => setAdding(true)}>
                    Zayi kaydet
                  </Button>
                )
              }
            />
          ) : (
            <>
              <Box data-tour="stok-zayi-tablo">
                <ResponsiveTable
                  label="Zayi kayıtları"
                  rows={data.items}
                  rowKey={(w) => w.id}
                  card={(w) => ({
                    label: `${w.productName} · ${fmtDate(w.wasteDate)}`,
                    title: w.productName,
                    subtitle: [fmtDate(w.wasteDate), w.productCode, w.hasPhoto ? 'Fotoğraflı' : null, w.source === 'POS' ? `Satış ekranı${w.posTicketNumber != null ? `, adisyon #${w.posTicketNumber}` : ''}` : null].filter(Boolean).join(' · '),
                    amount: data.seesCost ? <Money v={w.costAmount} /> : `${fmtQty(w.quantity)} ${w.unit}`,
                    amountLabel: data.seesCost ? 'Maliyet' : 'Miktar',
                    badge: w.status === 'CANCELLED' ? <StatusBadge status="critical" label="İptal edildi" /> : undefined,
                    fields: [
                      data.seesCost && { label: 'Miktar', value: `${fmtQty(w.quantity)} ${w.unit}` },
                      { label: 'Neden', value: w.reasonName },
                      { label: 'Depo', value: scope.branches.length > 1 ? `${w.warehouseName} · ${w.branchName}` : w.warehouseName },
                      !!w.note && { label: 'Not', value: w.note },
                      { label: 'Kaydeden', value: w.createdByName },
                    ],
                    onOpen: () => setOpen(w),
                  })}
                >
                  <TableContainer component={Card}>
                    <Table size="small" aria-label="Zayi kayıtları">
                      <TableHead>
                        <TableRow>
                          <TableCell>Gün</TableCell>
                          <TableCell>Ürün</TableCell>
                          <TableCell align="right">Miktar</TableCell>
                          <TableCell>Neden</TableCell>
                          {data.seesCost && <TableCell align="right">Maliyet</TableCell>}
                          <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>Depo</TableCell>
                          <TableCell sx={{ display: { xs: 'none', lg: 'table-cell' } }}>Not</TableCell>
                          <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>Kaydeden</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {data.items.map((w) => (
                          <TableRow key={w.id} hover sx={{ cursor: 'pointer', ...(w.status === 'CANCELLED' ? { opacity: 0.55 } : {}) }} onClick={() => setOpen(w)}>
                            <TableCell sx={{ whiteSpace: 'nowrap' }}>
                              {fmtDate(w.wasteDate)}
                              {w.status === 'CANCELLED' && (
                                <Typography variant="caption" color="error" display="block">
                                  İptal edildi
                                </Typography>
                              )}
                            </TableCell>
                            <TableCell>
                              {w.productName}
                              <Typography variant="caption" color="text.secondary" display="block">
                                {w.productCode}
                                {w.hasPhoto ? ' · Fotoğraflı' : ''}
                                {w.source === 'POS' ? ` · Satış ekranı${w.posTicketNumber != null ? `, adisyon #${w.posTicketNumber}` : ''}` : ''}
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
      {adding && <WasteDialog scope={scope} selectedWarehouse={validWarehouse} onClose={() => setAdding(false)} />}
      {current && data && <WasteDetailDialog waste={current} seesCost={data.seesCost} onClose={() => setOpen(null)} />}
    </>
  );
}
