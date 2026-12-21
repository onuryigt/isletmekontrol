/**
 * Envanter sayımı (50. aşama). Sayım kartı depo ve gün için açılır; sayan
 * kişi miktarları kaydeder (art arda okutmada ekler), onaya gönderir.
 * Stok düzeltme yetkisi olan kişi satırları ya da hepsini onaylar ve
 * "stokları eşitle" ile fark sayım düzeltmesi olarak yazılır. Onay
 * kaldırılabilir (gerekçeyle; düzeltmeler geri yazılır). Stok görme yetkisi
 * olmayan sayan kişi beklenen miktarı görmez (kör sayım). 47. aşamanın kör
 * sayımı ayrı bir türdür ve değişmez.
 */
import AddIcon from '@mui/icons-material/Add';
import QrCodeScannerIcon from '@mui/icons-material/QrCodeScanner';
import {
  Alert,
  Box,
  Button,
  Card,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  FormGroup,
  Grid,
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
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { useEffect, useMemo, useState } from 'react';
import { Link as RouterLink, useNavigate, useParams } from 'react-router-dom';

import { ApiError } from '../../../api/client';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { SectionCard, StatTile, StatusBadge } from '../../../components/ui';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { useSession } from '../../../lib/session';
import { fmtQty, parseQty, stockQs, useCategories } from '../../../lib/stock';
import { COUNT_STATUS_LABEL, type CountDetail, type CountLine, type CountStatus, countPath, type SaleSettings, STOCK2_INVALIDATE, STOCK2_PATHS, useCount, useCountCheck, useCounts, useSaleSettings } from '../../../lib/stock2';
import { initialWarehouse, BranchSelect, DayField, ExportButtons, Filters, kurusOf, Money, MoneyField, numCell, tlInput, RangeFields, ReasonDialog, ScanDialog, cameraScanSupported, type StockScope, todayKey, useStockScope, useUrlParam, useUrlRange, WarehouseSelect } from './common';

const TONE: Record<CountStatus, 'info' | 'behind' | 'ahead'> = { OPEN: 'info', SUBMITTED: 'behind', APPROVED: 'ahead' };

function NewCountDialog({ scope, selectedWarehouse, onClose, onCreated }: { selectedWarehouse?: string; scope: StockScope; onClose(): void; onCreated(ids: string[]): void }) {
  const warehouses = scope.warehouses.filter((w) => !scope.branchId || w.branchId === scope.branchId);
  const [picked, setPicked] = useState<string[]>(() => {
    const id = initialWarehouse(scope, selectedWarehouse ?? '');
    return id ? [id] : [];
  });
  const [countDate, setCountDate] = useState(todayKey());
  const [categoryIds, setCategoryIds] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const businessId = warehouses.find((w) => w.id === picked[0])?.businessId;
  const categories = useCategories(businessId);
  const create = useAccountMutation(
    (api, body: Record<string, unknown>) => api.post<{ created: string[]; skipped: { warehouseName: string; countId: string }[]; preview: unknown[] }>('/stock/counts', body),
    STOCK2_INVALIDATE,
  );
  const [skipped, setSkipped] = useState<{ warehouseName: string; countId: string }[] | null>(null);
  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const sameBusiness = new Set(picked.map((id) => warehouses.find((w) => w.id === id)?.businessId)).size <= 1;
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Sayım kartı aç</DialogTitle>
      <DialogContent>
        {skipped ? (
          <Alert severity="info">
            Şu depolarda bu gün için zaten sayım kartı var; yenisi açılmadı: {skipped.map((s) => s.warehouseName).join(', ')}.
          </Alert>
        ) : (
          <Stack spacing={2} sx={{ mt: 0.5 }}>
            <DayField label="Sayım günü" value={countDate} onChange={setCountDate} max={todayKey()} required fullWidth />
            <div>
              <Typography variant="subtitle2">Depolar</Typography>
              <FormGroup>
                {warehouses.map((w) => (
                  <FormControlLabel key={w.id} control={<Checkbox checked={picked.includes(w.id)} onChange={() => setPicked((p) => toggle(p, w.id))} />} label={`${scope.branches.length > 1 ? `${w.branchName} · ` : ''}${w.name}`} />
                ))}
              </FormGroup>
            </div>
            {sameBusiness && (categories.data?.items.length ?? 0) > 0 && (
              <div>
                <Typography variant="subtitle2">Kategoriler (boşsa bütün ürünler)</Typography>
                <FormGroup row>
                  {categories.data!.items.filter((c) => !c.archived).map((c) => (
                    <FormControlLabel key={c.id} control={<Checkbox checked={categoryIds.includes(c.id)} onChange={() => setCategoryIds((l) => toggle(l, c.id))} />} label={c.name} />
                  ))}
                </FormGroup>
              </div>
            )}
            <TextField size="small" label="Not" value={note} onChange={(e) => setNote(e.target.value)} slotProps={{ htmlInput: { maxLength: 300 } }} />
            <Typography variant="body2" color="text.secondary">
              Sayım kartı açılınca stok değişmez. Sayılan miktarlar onaylanıp stoklar eşitlenince fark sayım düzeltmesi olarak yazılır.
            </Typography>
            <ErrorAlert error={create.error} />
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{skipped ? 'Kapat' : 'Vazgeç'}</Button>
        {!skipped && (
          <Button
            variant="contained"
            disabled={create.isPending || picked.length === 0 || !countDate || picked.some(id => !warehouses.some(w => w.id === id))}
            onClick={() =>
              create.mutate(
                { warehouseIds: picked, countDate, categoryIds: sameBusiness && categoryIds.length ? categoryIds : undefined, note: note.trim() || undefined },
                { onSuccess: (r) => (r.skipped.length ? setSkipped(r.skipped) : onCreated(r.created)) },
              )
            }
          >
            Sayımı başlat
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

/**
 * İkinci sayım eşiği (işletme ayarı): sayım farkı tutarı bu eşiği aşan satır,
 * eşitlemeden önce ikinci kez sayılmak zorundadır (sunucu onayı reddeder).
 */
function RecountSetting({ businessId }: { businessId: string }) {
  const settings = useSaleSettings(businessId);
  const s = settings.data;
  const [value, setValue] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const save = useAccountMutation((a, body: Record<string, unknown>) => a.put<SaleSettings>('/stock/sale-deduction/settings', body), STOCK2_INVALIDATE);
  if (!s) return null;
  const current = value ?? tlInput(s.recountAmount ?? null);
  const amount = current.trim() ? kurusOf(current) : null;
  const invalid = current.trim() !== '' && (amount === null || amount <= 0);
  return (
    <Box sx={{ mb: 2 }}>
      <SectionCard title="İkinci sayım" subtitle="Fark tutarı bu eşiği aşan ürün, stoklar eşitlenmeden önce ikinci kez sayılır. Boş: kapalı.">
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
          <MoneyField label="Fark tutarı eşiği" value={current} onChange={(v) => { setSaved(false); setValue(v); }} placeholder="Kapalı" disabled={!s.canManage} error={invalid} sx={{ maxWidth: { sm: 220 } }} />
          {s.canManage && (
            <Button
              onClick={() =>
                save.mutate(
                  { businessId, saleDeduction: s.saleDeduction, allowNegative: s.allowNegative, restockReturns: s.restockReturns, ...(s.deductSince ? { deductSince: s.deductSince } : {}), recountAmount: amount },
                  { onSuccess: () => { setValue(null); setSaved(true); } },
                )
              }
              disabled={invalid || value === null || save.isPending}
            >
              Kaydet
            </Button>
          )}
          {saved && (
            <Typography variant="body2" color="success.main" role="status">
              Kaydedildi.
            </Typography>
          )}
        </Stack>
        <ErrorAlert error={save.error ?? settings.error} />
      </SectionCard>
    </Box>
  );
}

function RecountDialog({ line, busy, error, onSave, onClose }: { line: CountLine; busy: boolean; error: unknown; onSave(quantity: number): void; onClose(): void }) {
  const [text, setText] = useState('');
  const qty = parseQty(text);
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth aria-labelledby="ikinci-sayim-baslik">
      <DialogTitle id="ikinci-sayim-baslik">İkinci sayım: {line.productName}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          İlk sayım {fmtQty(line.firstCountedQuantity ?? line.countedQuantity ?? 0)} {line.unit}
          {line.firstCountedByName ?? line.countedByName ? ` (${line.firstCountedByName ?? line.countedByName})` : ''}. Ürünü yeniden sayıp bulduğunuz miktarı yazın; ilk sayım kayıtta kalır.
        </Typography>
        <TextField size="small" autoFocus fullWidth label={`İkinci sayım (${line.unit})`} value={text} onChange={(e) => setText(e.target.value)} slotProps={{ htmlInput: { inputMode: 'decimal' } }} error={text !== '' && (qty === null || qty < 0)} />
        <ErrorAlert error={error} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" disabled={busy || qty === null || qty < 0} onClick={() => qty !== null && onSave(qty)}>
          Kaydet
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function StockCountsPage() {
  const scope = useStockScope();
  const navigate = useNavigate();
  const { range, setRange, error: rangeError, today } = useUrlRange('last30');
  const [warehouseId, setWarehouseId] = useUrlParam('depo');
  const [status, setStatus] = useUrlParam('durum');
  const [archivedRaw, setArchived] = useUrlParam('arsiv');
  const [adding, setAdding] = useState(false);
  const warehouses = scope.warehouses.filter((w) => !scope.branchId || w.branchId === scope.branchId);
  const validWarehouse = warehouses.some((w) => w.id === warehouseId) ? warehouseId : '';
  const filter = { branchId: scope.branchId, warehouseId: validWarehouse, status, archived: archivedRaw === '1', from: range.from, to: range.to };
  const list = useCounts(filter);
  const data = list.data;
  return (
    <>
      <PageHeader
        title="Envanter sayımı"
        subtitle="Depoda gerçekte ne olduğunu sayın; onaylanınca fark sayım düzeltmesi olarak stoğa yazılır."
        action={
          <Stack direction="row" spacing={1}>
            {scope.branchId && (
              <Button data-tour="stok-sayim-kontrol" component={RouterLink} to={`${STOCK2_PATHS.countCheck}?sube=${scope.branchId}`}>
                Sayım kontrolü
              </Button>
            )}
            {data?.canCreate && (
              <Button data-tour="stok-sayim-yeni" variant="contained" startIcon={<AddIcon />} onClick={() => setAdding(true)}>
                Sayım başlat
              </Button>
            )}
          </Stack>
        }
      />
      <Filters>
        <BranchSelect branches={scope.branches} value={scope.branchId} onChange={scope.setBranchId} allLabel="Bütün şubeler" />
        <WarehouseSelect warehouses={warehouses} value={validWarehouse} onChange={setWarehouseId} allLabel="Bütün depolar" />
        <TextField data-tour="stok-sayim-durum" select size="small" label="Durum" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 160 }}>
          <MenuItem value="">Hepsi</MenuItem>
          {(Object.keys(COUNT_STATUS_LABEL) as CountStatus[]).map((k) => (
            <MenuItem key={k} value={k}>
              {COUNT_STATUS_LABEL[k]}
            </MenuItem>
          ))}
        </TextField>
        <FormControlLabel control={<Checkbox checked={archivedRaw === '1'} onChange={(e) => setArchived(e.target.checked ? '1' : '')} />} label="Arşivdekiler" />
        <RangeFields range={range} onRange={setRange} today={today} />
      </Filters>
      {rangeError && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {rangeError}
        </Alert>
      )}
      {scope.businessId && <RecountSetting businessId={scope.businessId} />}
      {list.isPending && <Loading />}
      <ErrorAlert error={list.error ?? scope.list.error} />
      {data && (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label="Sayılıyor" value={data.total.open} />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label="Onay bekliyor" value={data.total.submitted} />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label="Onaylandı" value={data.total.approved} />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label="Onaylı fark tutarı" value={fmtMoney(data.total.diffAmount)} />
            </Grid>
          </Grid>
          <Stack data-tour="stok-sayim-disa-aktar" direction="row" justifyContent="flex-end" sx={{ mb: 1 }}>
            <ExportButtons path={`/stock/counts/export${stockQs(filter)}`} name="sayimlar" disabled={data.items.length === 0} />
          </Stack>
          {data.items.length === 0 ? (
            <EmptyState
              title="Bu aralıkta sayım yok"
              text={data.canCreate ? 'Depo ve gün seçerek sayım kartı açın; ürünler kategori sırasıyla listelenir.' : 'Süzgeçleri ya da tarih aralığını değiştirin.'}
              action={
                data.canCreate && (
                  <Button variant="contained" onClick={() => setAdding(true)}>
                    Sayım başlat
                  </Button>
                )
              }
            />
          ) : (
            <ResponsiveTable
              label="Sayımlar"
              rows={data.items}
              rowKey={(c) => c.id}
              card={(c) => ({
                label: `${fmtDate(c.countDate)} ${c.warehouseName} sayımı`,
                title: `${fmtDate(c.countDate)} · ${c.warehouseName}`,
                subtitle: [scope.branches.length > 1 ? c.branchName : null, c.createdByName].filter(Boolean).join(' · '),
                amount: <Money v={c.diffAmount} />,
                amountLabel: 'Fark tutarı',
                badge: <StatusBadge status={TONE[c.status]} label={c.statusLabel} />,
                fields: [{ label: 'Sayılan', value: `${c.countedCount} / ${c.lineCount}` }],
                onOpen: () => navigate(countPath(c.id)),
              })}
            >
            <TableContainer component={Card}>
              <Table size="small" aria-label="Sayımlar">
                <TableHead>
                  <TableRow>
                    <TableCell>Gün</TableCell>
                    <TableCell>Depo</TableCell>
                    <TableCell>Durum</TableCell>
                    <TableCell align="right">Sayılan</TableCell>
                    <TableCell align="right">Fark tutarı</TableCell>
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>Açan</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {data.items.map((c) => (
                    <TableRow key={c.id} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(countPath(c.id))}>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(c.countDate)}</TableCell>
                      <TableCell>
                        {c.warehouseName}
                        {scope.branches.length > 1 && (
                          <Typography variant="caption" color="text.secondary" display="block">
                            {c.branchName}
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={TONE[c.status]} label={c.statusLabel} />
                      </TableCell>
                      <TableCell align="right" sx={numCell}>
                        {c.countedCount} / {c.lineCount}
                      </TableCell>
                      <TableCell align="right" sx={numCell}>
                        <Money v={c.diffAmount} />
                      </TableCell>
                      <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{c.createdByName}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
            </ResponsiveTable>
          )}
        </>
      )}
      {adding && (
        <NewCountDialog
          scope={scope}
          selectedWarehouse={validWarehouse}
          onClose={() => setAdding(false)}
          onCreated={(ids) => {
            setAdding(false);
            if (ids.length === 1) navigate(countPath(ids[0]));
          }}
        />
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Sayım kartı
// ---------------------------------------------------------------------------

function QtyCell({ line, editable, onSave, busy }: { line: CountLine; editable: boolean; busy: boolean; onSave(entry: { quantity?: number | null; outOfStock?: boolean }): void }) {
  const initial = line.countedQuantity === null ? '' : String(line.countedQuantity).replace('.', ',');
  const [text, setText] = useState(initial);
  useEffect(() => setText(initial), [initial]);
  if (!editable) return <>{line.countedQuantity === null ? '–' : `${fmtQty(line.countedQuantity)} ${line.unit}`}</>;
  const commit = () => {
    if (text === initial) return;
    if (!text.trim()) return onSave({ quantity: null });
    const q = parseQty(text);
    if (q === null || q < 0) return setText(initial);
    onSave({ quantity: q });
  };
  return (
    <TextField
      size="small"
      value={text}
      disabled={busy}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      sx={{ width: 120 }}
      slotProps={{ htmlInput: { inputMode: 'decimal', 'aria-label': `${line.productName}: sayılan miktar (${line.unit})` }, input: { endAdornment: <Typography variant="caption">{line.unit}</Typography> } }}
    />
  );
}

export function StockCountDetailPage() {
  const { id } = useParams();
  const { api } = useSession();
  const navigate = useNavigate();
  const count = useCount(id);
  const c = count.data;
  const [scanText, setScanText] = useState('');
  const [scanInfo, setScanInfo] = useState<string | null>(null);
  const [camera, setCamera] = useState(false);
  const [category, setCategory] = useState('');
  const [onlyDiff, setOnlyDiff] = useState(false);
  const [confirm, setConfirm] = useState<'submit' | 'approve' | 'archive' | null>(null);
  const [reopen, setReopen] = useState(false);
  const [recounting, setRecounting] = useState<CountLine | null>(null);
  const enter = useAccountMutation((a, entries: { productId: string; quantity?: number | null; unitId?: string; outOfStock?: boolean; add?: boolean }[]) => a.post(`/stock/counts/${id}/entries`, { entries }), STOCK2_INVALIDATE);
  const act = useAccountMutation((a, v: { path: string; body?: unknown }) => a.post<CountDetail>(`/stock/counts/${id}/${v.path}`, v.body ?? {}), STOCK2_INVALIDATE);
  const lines = useMemo(() => (c?.lines ?? []).filter((l) => (!category || l.categoryId === category) && (!onlyDiff || (l.diff !== null && l.diff !== 0))), [c, category, onlyDiff]);
  const categories = useMemo(() => [...new Map((c?.lines ?? []).map((l) => [l.categoryId, l.categoryName])).entries()], [c]);
  if (count.isPending) return <Loading />;
  if (!c) return <ErrorAlert error={count.error} />;
  const editable = c.can.count;
  const approving = c.status === 'SUBMITTED' && c.can.approve;

  const scan = async (code: string) => {
    if (!code.trim()) return;
    setScanInfo(null);
    try {
      const hit = await api.get<{ productId: string; name: string; unit: string; countedQuantity: number | null }>(`/stock/counts/${id}/scan${stockQs({ code: code.trim() })}`);
      enter.mutate([{ productId: hit.productId, quantity: 1, add: true }], { onSuccess: () => setScanInfo(`${hit.name}: 1 ${hit.unit} eklendi (${fmtQty((hit.countedQuantity ?? 0) + 1)} ${hit.unit}).`) });
    } catch (e) {
      setScanInfo(e instanceof ApiError ? e.message : 'Ürün bulunamadı.');
    }
    setScanText('');
  };

  return (
    <>
      <PageHeader
        title={`Sayım: ${c.warehouseName}`}
        subtitle={`${fmtDate(c.countDate)} · ${c.branchName} · ${c.statusLabel}${c.blind ? ' · Kör sayım: beklenen miktar gösterilmez' : ''}`}
        action={
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
            {!c.blind && <ExportButtons path={`/stock/counts/${c.id}/export`} name={`sayim-${c.countDate}`} />}
            {c.can.submit && (
              <Button variant="contained" onClick={() => setConfirm('submit')} disabled={c.total.countedCount === 0}>
                Onaya gönder
              </Button>
            )}
            {approving && (
              <Button variant="contained" onClick={() => setConfirm('approve')}>
                Stokları eşitle
              </Button>
            )}
            {c.can.reopen && (
              <Button color="warning" onClick={() => setReopen(true)}>
                {c.status === 'APPROVED' ? 'Onayı kaldır' : 'Yeniden aç'}
              </Button>
            )}
            {c.can.archive && !c.archived && (
              <Button color="error" onClick={() => setConfirm('archive')}>
                Arşivle
              </Button>
            )}
            {c.can.archive && c.archived && (
              <Button onClick={() => act.mutate({ path: 'restore' })} disabled={act.isPending}>
                Arşivden çıkar
              </Button>
            )}
          </Stack>
        }
      />
      {c.reopenReason && c.status === 'OPEN' && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {c.reopenedByName} sayımı yeniden açtı{c.reopenedAt ? ` (${fmtDateTime(c.reopenedAt)})` : ''}. Gerekçe: {c.reopenReason}
        </Alert>
      )}
      {c.status === 'APPROVED' && (
        <Alert severity="success" sx={{ mb: 2 }}>
          {c.approvedByName} {c.approvedAt ? fmtDateTime(c.approvedAt) : ''} stokları eşitledi. Fark sayım düzeltmesi olarak hareket defterine yazıldı.
        </Alert>
      )}
      {!!c.total.recountPending && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {c.total.recountPending} ürünün fark tutarı {fmtMoney(c.recountAmount ?? 0)} eşiğini aşıyor; stoklar eşitlenmeden önce ikinci kez sayılmalı: {c.lines.filter((l) => l.needsRecount).map((l) => l.productName).join(', ')}.
        </Alert>
      )}
      <Grid container spacing={2} sx={{ mb: 2 }}>
        <Grid size={{ xs: 6, sm: 3 }}>
          <StatTile label="Sayılan ürün" value={`${c.total.countedCount} / ${c.total.lineCount}`} />
        </Grid>
        {!c.blind && (
          <>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label="Fark tutarı" value={fmtMoney(c.total.diffAmount ?? 0)} note="Son alış fiyatıyla" />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label="Fazla çıkan" value={c.total.plus ?? 0} />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label="Eksik çıkan" value={c.total.minus ?? 0} />
            </Grid>
          </>
        )}
      </Grid>
      {editable && (
        <Box sx={{ mb: 2 }}>
          <SectionCard title="Hızlı sayım" subtitle="Barkodu ya da stok kodunu okutun; her okutma 1 birim ekler.">
            <Stack direction="row" spacing={1} alignItems="center">
              <TextField
                size="small"
                label="Barkod ya da stok kodu"
                value={scanText}
                onChange={(e) => setScanText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void scan(scanText);
                  }
                }}
                sx={{ minWidth: 260 }}
              />
              <Button onClick={() => void scan(scanText)} disabled={!scanText.trim() || enter.isPending}>
                Ekle
              </Button>
              {cameraScanSupported() && (
                <Button startIcon={<QrCodeScannerIcon />} onClick={() => setCamera(true)}>
                  Kamerayla okut
                </Button>
              )}
            </Stack>
            {scanInfo && (
              <Typography variant="body2" sx={{ mt: 1 }} role="status">
                {scanInfo}
              </Typography>
            )}
          </SectionCard>
        </Box>
      )}
      <Filters>
        <TextField select size="small" label="Kategori" value={category} onChange={(e) => setCategory(e.target.value)} sx={{ minWidth: 170 }}>
          <MenuItem value="">Hepsi</MenuItem>
          {categories.map(([cid, name]) => (
            <MenuItem key={cid} value={cid}>
              {name}
            </MenuItem>
          ))}
        </TextField>
        {!c.blind && <FormControlLabel control={<Checkbox checked={onlyDiff} onChange={(e) => setOnlyDiff(e.target.checked)} />} label="Yalnızca farklı olanlar" />}
      </Filters>
      <ErrorAlert error={enter.error ?? act.error} />
      <ResponsiveTable
        label="Sayım satırları"
        rows={lines}
        rowKey={(l) => l.id}
        card={(l) => ({
          label: l.productName,
          title: l.productName,
          subtitle: `${l.categoryName} · ${l.productCode}`,
          amount: !c.blind && l.diffAmount !== null ? <Money v={l.diffAmount} /> : undefined,
          amountLabel: !c.blind ? 'Fark tutarı' : undefined,
          tone: !c.blind && l.diff ? (l.diff < 0 ? 'error' : 'success') : undefined,
          select: approving
            ? {
                checked: l.approved,
                disabled: l.countedQuantity === null || act.isPending,
                onChange: (v) => act.mutate({ path: 'lines/approve', body: { productIds: [l.productId], approved: v } }),
                label: `${l.productName}: satırı onayla`,
              }
            : undefined,
          fields: [
            { label: 'Sayılan', value: <QtyCell line={l} editable={editable && !l.outOfStock} busy={enter.isPending} onSave={(v) => enter.mutate([{ productId: l.productId, ...v }])} /> },
            !c.blind && { label: 'Beklenen', value: l.expectedQuantity === null ? '–' : `${fmtQty(l.expectedQuantity)} ${l.unit}` },
            !c.blind && { label: 'Fark', value: l.diff === null ? '–' : `${l.diff > 0 ? '+' : ''}${fmtQty(l.diff)} ${l.unit}` },
            !!l.countedByName && { label: 'Sayan', value: l.countedByName },
            l.firstCountedQuantity !== null && l.firstCountedQuantity !== undefined && { label: 'İlk sayım', value: `${fmtQty(l.firstCountedQuantity)} ${l.unit}${l.firstCountedByName ? ` (${l.firstCountedByName})` : ''}` },
            l.needsRecount && { label: 'Durum', value: <Chip size="small" color="warning" label="İkinci sayım gerekli" /> },
          ],
          actions: c.can.recount && l.countedQuantity !== null ? (
            <Button size="small" color={l.needsRecount ? 'warning' : 'inherit'} onClick={() => setRecounting(l)}>
              İkinci sayım
            </Button>
          ) : editable ? (
            <FormControlLabel
              control={
                <Checkbox
                  checked={l.outOfStock}
                  onChange={(e) => enter.mutate([{ productId: l.productId, ...(e.target.checked ? { outOfStock: true } : { quantity: null }) }])}
                  slotProps={{ input: { 'aria-label': `${l.productName}: stokta yok` } }}
                />
              }
              label="Stokta yok"
            />
          ) : undefined,
        })}
      >
      <TableContainer component={Card}>
        <Table size="small" aria-label="Sayım satırları">
          <TableHead>
            <TableRow>
              {approving && <TableCell padding="checkbox">Onay</TableCell>}
              <TableCell>Ürün</TableCell>
              <TableCell>Sayılan</TableCell>
              {editable && <TableCell>Stokta yok</TableCell>}
              {!c.blind && (
                <>
                  <TableCell align="right">Beklenen</TableCell>
                  <TableCell align="right">Fark</TableCell>
                  <TableCell align="right">Fark tutarı</TableCell>
                </>
              )}
              <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>Sayan</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {lines.map((l) => (
              <TableRow key={l.id}>
                {approving && (
                  <TableCell padding="checkbox">
                    <Checkbox
                      checked={l.approved}
                      disabled={l.countedQuantity === null || act.isPending}
                      onChange={(e) => act.mutate({ path: 'lines/approve', body: { productIds: [l.productId], approved: e.target.checked } })}
                      slotProps={{ input: { 'aria-label': `${l.productName}: satırı onayla` } }}
                    />
                  </TableCell>
                )}
                <TableCell>
                  {l.productName}
                  <Typography variant="caption" color="text.secondary" display="block">
                    {l.categoryName} · {l.productCode}
                  </Typography>
                  {l.firstCountedQuantity !== null && l.firstCountedQuantity !== undefined && (
                    <Typography variant="caption" color="text.secondary" display="block">
                      İlk sayım {fmtQty(l.firstCountedQuantity)} {l.unit}
                      {l.firstCountedByName ? ` (${l.firstCountedByName})` : ''}, ikinci sayım {l.recountedByName ?? ''}
                    </Typography>
                  )}
                  {(l.needsRecount || (c.can.recount && l.countedQuantity !== null)) && (
                    <Stack direction="row" spacing={0.5} alignItems="center" sx={{ mt: 0.5 }}>
                      {l.needsRecount && <Chip size="small" color="warning" label="İkinci sayım gerekli" />}
                      {c.can.recount && l.countedQuantity !== null && (
                        <Button size="small" onClick={() => setRecounting(l)} aria-label={`${l.productName}: ikinci sayım`}>
                          İkinci sayım
                        </Button>
                      )}
                    </Stack>
                  )}
                </TableCell>
                <TableCell>
                  <QtyCell line={l} editable={editable && !l.outOfStock} busy={enter.isPending} onSave={(v) => enter.mutate([{ productId: l.productId, ...v }])} />
                </TableCell>
                {editable && (
                  <TableCell>
                    <Checkbox
                      checked={l.outOfStock}
                      onChange={(e) => enter.mutate([{ productId: l.productId, ...(e.target.checked ? { outOfStock: true } : { quantity: null }) }])}
                      slotProps={{ input: { 'aria-label': `${l.productName}: stokta yok` } }}
                    />
                  </TableCell>
                )}
                {!c.blind && (
                  <>
                    <TableCell align="right" sx={numCell}>
                      {l.expectedQuantity === null ? '–' : `${fmtQty(l.expectedQuantity)} ${l.unit}`}
                    </TableCell>
                    <TableCell align="right" sx={{ ...numCell, color: l.diff ? (l.diff < 0 ? 'error.main' : 'success.main') : undefined }}>
                      {l.diff === null ? '–' : `${l.diff > 0 ? '+' : ''}${fmtQty(l.diff)} ${l.unit}`}
                    </TableCell>
                    <TableCell align="right" sx={numCell}>
                      <Money v={l.diffAmount} />
                    </TableCell>
                  </>
                )}
                <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{l.countedByName ?? '–'}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      </ResponsiveTable>
      {recounting && (
        <RecountDialog
          line={recounting}
          busy={act.isPending}
          error={act.error}
          onSave={(quantity) => act.mutate({ path: 'recount', body: { productId: recounting.productId, quantity } }, { onSuccess: () => setRecounting(null) })}
          onClose={() => {
            act.reset();
            setRecounting(null);
          }}
        />
      )}
      {camera && (
        <ScanDialog
          onText={(t) => {
            setCamera(false);
            void scan(t);
          }}
          onClose={() => setCamera(false)}
        />
      )}
      <ConfirmDialog
        open={confirm !== null}
        title={confirm === 'submit' ? 'Onaya gönder' : confirm === 'approve' ? 'Stokları eşitle' : 'Sayımı arşivle'}
        text={
          confirm === 'submit'
            ? `${c.total.countedCount} ürün sayıldı, ${c.total.lineCount - c.total.countedCount} ürün sayılmadı (sayılmayanlara dokunulmaz). Gönderince beklenen miktar bu ana göre dondurulur ve sayım değiştirilemez.`
            : confirm === 'approve'
              ? `${c.total.approvedCount ? `${c.total.approvedCount} onaylı satır` : 'Sayılan bütün satırlar'} için fark sayım düzeltmesi olarak stoğa yazılır (fark tutarı ${fmtMoney(c.total.diffAmount ?? 0)}). Onay sonradan gerekçeyle kaldırılabilir.`
              : 'Sayım kartı arşive kaldırılır; stoğa dokunulmaz. Arşivden geri alınabilir.'
        }
        confirmLabel={confirm === 'submit' ? 'Onaya gönder' : confirm === 'approve' ? 'Stokları eşitle' : 'Arşivle'}
        danger={confirm === 'archive'}
        busy={act.isPending}
        error={act.error}
        onConfirm={() =>
          act.mutate(
            confirm === 'submit' ? { path: 'submit' } : confirm === 'approve' ? { path: 'approve', body: { approveAll: c.total.approvedCount === 0 } } : { path: 'archive' },
            { onSuccess: () => (confirm === 'archive' ? navigate(STOCK2_PATHS.counts) : setConfirm(null)) },
          )
        }
        onClose={() => {
          act.reset();
          setConfirm(null);
        }}
      />
      {reopen && (
        <ReasonDialog
          title={c.status === 'APPROVED' ? 'Onayı kaldır' : 'Sayımı yeniden aç'}
          text={c.status === 'APPROVED' ? 'Yazılan sayım düzeltmeleri ters hareketle geri alınır ve sayım yeniden açılır.' : 'Sayım yeniden açılır; sayılan miktarlar düzeltilebilir.'}
          confirmLabel={c.status === 'APPROVED' ? 'Onayı kaldır' : 'Yeniden aç'}
          minLength={5}
          busy={act.isPending}
          error={act.error}
          onConfirm={(reason) => act.mutate({ path: 'reopen', body: { reason } }, { onSuccess: () => setReopen(false) })}
          onClose={() => {
            act.reset();
            setReopen(false);
          }}
        />
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Sayım kontrolü
// ---------------------------------------------------------------------------

export function StockCountCheckPage() {
  const scope = useStockScope();
  const [date, setDate] = useUrlParam('gun', todayKey());
  const check = useCountCheck(scope.branchId || undefined, date);
  const d = check.data;
  return (
    <>
      <PageHeader title="Sayım kontrolü" subtitle="Şubenin bir gündeki bütün depo sayımları yan yana: önceki sayım, aradaki tüketim ve fark." />
      <Filters>
        <BranchSelect branches={scope.branches} value={scope.branchId} onChange={scope.setBranchId} />
        <DayField label="Sayım günü" value={date} onChange={setDate} max={todayKey()} />
        {d && <ExportButtons path={`/stock/counts/check/export${stockQs({ branchId: scope.branchId, date })}`} name={`sayim-kontrol-${date}`} disabled={d.items.length === 0} />}
      </Filters>
      {!scope.branchId && <Alert severity="info">Kontrol için şube seçin.</Alert>}
      {check.isPending && scope.branchId && <Loading />}
      <ErrorAlert error={check.error} />
      {d &&
        (d.warehouses.length === 0 ? (
          <EmptyState title="Bu gün için sayım yok" text="Sayım ekranından bu güne sayım kartı açın." />
        ) : (
          <>
            {d.recurring.length > 0 && (
              <Alert severity="warning" sx={{ mb: 2 }}>
                Son sayımlarda sürekli eksik çıkan ürünler: {d.recurring.map((r) => `${r.productName} (${r.times} kez, ${fmtMoney(r.amount)})`).join(', ')}.
              </Alert>
            )}
            <ResponsiveTable
              label="Sayım kontrolü"
              rows={d.items}
              rowKey={(i) => i.productId}
              card={(i) => ({
                label: i.productName,
                title: i.productName,
                subtitle: i.categoryName,
                amount: !d.blind && i.diffAmount !== null ? <Money v={i.diffAmount} /> : undefined,
                amountLabel: !d.blind ? 'Fark tutarı' : undefined,
                fields: [
                  ...i.cells.map((cell) => ({
                    label: d.warehouses.find((w) => w.id === cell.warehouseId)?.name ?? 'Depo',
                    value: `${cell.counted === null ? '–' : fmtQty(cell.counted)}${cell.previousCounted !== null ? ` (önceki ${fmtQty(cell.previousCounted)}${cell.consumed !== null ? `, tüketim ${fmtQty(cell.consumed)}` : ''})` : ''}`,
                  })),
                  { label: 'Toplam sayılan', value: i.counted === null ? '–' : `${fmtQty(i.counted)} ${i.unit}` },
                  !d.blind && { label: 'Beklenen', value: i.expected === null ? '–' : fmtQty(i.expected) },
                  !d.blind && { label: 'Fark', value: i.diff === null ? '–' : fmtQty(i.diff) },
                ],
              })}
            >
            <TableContainer component={Card}>
              <Table size="small" aria-label="Sayım kontrolü">
                <TableHead>
                  <TableRow>
                    <TableCell>Ürün</TableCell>
                    {d.warehouses.map((w) => (
                      <TableCell key={w.id} align="right">
                        {w.name}
                      </TableCell>
                    ))}
                    <TableCell align="right">Toplam sayılan</TableCell>
                    {!d.blind && (
                      <>
                        <TableCell align="right">Beklenen</TableCell>
                        <TableCell align="right">Fark</TableCell>
                        <TableCell align="right">Fark tutarı</TableCell>
                      </>
                    )}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {d.items.map((i) => (
                    <TableRow key={i.productId}>
                      <TableCell>
                        {i.productName}
                        <Typography variant="caption" color="text.secondary" display="block">
                          {i.categoryName}
                        </Typography>
                      </TableCell>
                      {i.cells.map((cell) => (
                        <TableCell key={cell.warehouseId} align="right" sx={numCell}>
                          {cell.counted === null ? '–' : fmtQty(cell.counted)}
                          {cell.previousCounted !== null && (
                            <Typography variant="caption" color="text.secondary" display="block">
                              Önceki {fmtQty(cell.previousCounted)}
                              {cell.consumed !== null ? ` · tüketim ${fmtQty(cell.consumed)}` : ''}
                            </Typography>
                          )}
                        </TableCell>
                      ))}
                      <TableCell align="right" sx={numCell}>
                        {i.counted === null ? '–' : `${fmtQty(i.counted)} ${i.unit}`}
                      </TableCell>
                      {!d.blind && (
                        <>
                          <TableCell align="right" sx={numCell}>
                            {i.expected === null ? '–' : fmtQty(i.expected)}
                          </TableCell>
                          <TableCell align="right" sx={numCell}>
                            {i.diff === null ? '–' : fmtQty(i.diff)}
                          </TableCell>
                          <TableCell align="right" sx={numCell}>
                            <Money v={i.diffAmount} />
                          </TableCell>
                        </>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
            </ResponsiveTable>
          </>
        ))}
    </>
  );
}
