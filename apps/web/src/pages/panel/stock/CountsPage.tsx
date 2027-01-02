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
  type Theme,
  Typography,
  useMediaQuery,
} from '@mui/material';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { useMemo, useState } from 'react';
import { useIsMutating, useMutation, useQueryClient } from '@tanstack/react-query';
import { useLeaveGuard } from '../pos/leaveGuard';
import { Link as RouterLink, useNavigate, useParams } from 'react-router-dom';

import { ApiError } from '../../../api/client';
import { enterNext, SEQUENCE } from '../../../lib/enterNext';
import { ambiguousQuantityHint } from '../../../lib/numberInput';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader, RecordError } from '../../../components/common';
import { SectionCard, StatTile, StatusBadge } from '../../../components/ui';
import { fmtDate, fmtDateTime, fmtPct } from '../../../lib/format';
import { canAny } from '../../../lib/permissions';
import { useAccountMutation } from '../../../lib/queries';
import { useAccess, useSession } from '../../../lib/session';
import { fmtQty, parseQty, stockQs, useCategories } from '../../../lib/stock';
import { useDebounced } from '../../../lib/useDebounced';
import { COUNT_STATUS_LABEL, type CountDetail, type CountLine, type CountStatus, countPath, type SaleSettings, STOCK2_INVALIDATE, STOCK2_PATHS, useCount, useCountCheck, useCounts, useSaleSettings } from '../../../lib/stock2';
import { initialWarehouse, BranchSelect, DayField, ExportButtons, Filters, kurusOf, Money, MoneyField, numCell, stockAmount, tlInput, RangeFields, ReasonDialog, ScanDialog, SearchField, cameraScanSupported, type StockScope, todayKey, useStockScope, useUrlParam, useUrlRange, warehouseDay, WarehouseSelect, workDayKey, scopeDay } from './common';
import { CountSuggest } from './CountSuggest';
import { CountWhyDialog } from './CountWhyDialog';
import { t as translate, signMark } from '../../../i18n';

const TONE: Record<CountStatus, 'info' | 'behind' | 'ahead'> = { OPEN: 'info', SUBMITTED: 'behind', APPROVED: 'ahead' };

/** Farkın beklenene oranı; fark yoksa ya da beklenen sıfırsa yazılmaz. */
const hasErrorRate = <T extends { diff: number | null; errorRate: number | null }>(r: T): r is T & { errorRate: number } => !!r.diff && r.errorRate != null;

function ErrorRate({ row }: { row: { diff: number | null; errorRate: number | null } }) {
  if (!hasErrorRate(row)) return null;
  return (
    <Typography variant="caption" color="text.secondary" display="block">
      {translate('Hata {oran}', { oran: fmtPct(row.errorRate) })}
    </Typography>
  );
}

function NewCountDialog({ scope, selectedWarehouse, onClose, onCreated }: { selectedWarehouse?: string; scope: StockScope; onClose(): void; onCreated(ids: string[]): void }) {
  const warehouses = scope.warehouses.filter((w) => !scope.branchId || w.branchId === scope.branchId);
  const [picked, setPicked] = useState<string[]>(() => {
    const id = initialWarehouse(scope, selectedWarehouse ?? '');
    return id ? [id] : [];
  });
  // Gün seçilmediyse deponun şubesinde süren iş günüdür.
  const [pickedCountDate, setCountDate] = useState<string | null>(null);
  const manyDays = pickedCountDate === null && new Set(picked.map((id) => warehouseDay(scope, id))).size > 1;
  const countDate = pickedCountDate ?? warehouseDay(scope, picked[0] ?? '');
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
    <Dialog open onClose={create.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{translate('Sayım kartı aç')}</DialogTitle>
      <DialogContent>
        {skipped ? (
          <Alert severity="info">
            {translate('Şu depolarda bu gün için zaten sayım kartı var; yenisi açılmadı:')}{' '}{skipped.map((s) => s.warehouseName).join(', ')}.
          </Alert>
        ) : (
          <Stack spacing={2} sx={{ mt: 0.5 }}>
            <DayField label={translate('Sayım günü')} value={countDate} onChange={setCountDate} max={todayKey()} required fullWidth />
            <div>
              <Typography variant="subtitle2">{translate('Depolar')}</Typography>
              <FormGroup>
                {warehouses.map((w) => (
                  <FormControlLabel key={w.id} control={<Checkbox checked={picked.includes(w.id)} onChange={() => setPicked((p) => toggle(p, w.id))} />} label={`${scope.branches.length > 1 ? `${w.branchName} · ` : ''}${w.name}`} />
                ))}
              </FormGroup>
            </div>
            {sameBusiness && (categories.data?.items.length ?? 0) > 0 && (
              <div>
                <Typography variant="subtitle2">{translate('Kategoriler (boşsa bütün ürünler)')}</Typography>
                <FormGroup row>
                  {categories.data!.items.filter((c) => !c.archived).map((c) => (
                    <FormControlLabel key={c.id} control={<Checkbox checked={categoryIds.includes(c.id)} onChange={() => setCategoryIds((l) => toggle(l, c.id))} />} label={c.name} />
                  ))}
                </FormGroup>
              </div>
            )}
            <TextField size="small" label={translate('Not')} value={note} onChange={(e) => setNote(e.target.value)} slotProps={{ htmlInput: { maxLength: 300 } }} />
            <Typography variant="body2" color="text.secondary">
              {translate('Sayım kartı açılınca stok değişmez. Sayılan miktarlar onaylanıp stoklar eşitlenince fark sayım düzeltmesi olarak yazılır.')}
            </Typography>
            <ErrorAlert error={create.error} />
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={create.isPending}>{skipped ? translate('Kapat') : translate('Vazgeç')}</Button>
        {!skipped && (
          <Button
            variant="contained"
            disabled={create.isPending || picked.length === 0 || !countDate || picked.some(id => !warehouses.some(w => w.id === id))}
            onClick={() =>
              create.mutate(
                { warehouseIds: picked, ...(manyDays ? {} : { countDate }), categoryIds: sameBusiness && categoryIds.length ? categoryIds : undefined, note: note.trim() || undefined },
                { onSuccess: (r) => (r.skipped.length ? setSkipped(r.skipped) : onCreated(r.created)) },
              )
            }
          >
            {translate('Sayımı başlat')}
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
      <SectionCard title={translate('İkinci sayım')} subtitle={translate('Fark tutarı bu eşiği aşan ürün, stoklar eşitlenmeden önce ikinci kez sayılır. Boş: kapalı.')}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
          <MoneyField label={translate('Fark tutarı eşiği')} value={current} onChange={(v) => { setSaved(false); setValue(v); }} placeholder={translate('Kapalı')} disabled={!s.canManage} error={invalid} sx={{ maxWidth: { sm: 220 } }} />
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
              {translate('Kaydet')}
            </Button>
          )}
          {saved && (
            <Typography variant="body2" color="success.main" role="status">
              {translate('Kaydedildi.')}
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
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="ikinci-sayim-baslik">
      <DialogTitle id="ikinci-sayim-baslik">{translate('İkinci sayım:')}{' '}{line.productName}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {translate('İlk sayım {miktar}', { miktar: `${fmtQty(line.firstCountedQuantity ?? line.countedQuantity ?? 0)} ${line.unit}` })}
          {line.firstCountedByName ?? line.countedByName ? ` (${line.firstCountedByName ?? line.countedByName})` : ''}{translate('. Ürünü yeniden sayıp bulduğunuz miktarı yazın; ilk sayım kayıtta kalır.')}
        </Typography>
        <TextField size="small" autoFocus fullWidth label={translate('İkinci sayım ({unit})', { unit: line.unit })} value={text} onChange={(e) => setText(e.target.value)} slotProps={{ htmlInput: { inputMode: 'decimal' } }} helperText={ambiguousQuantityHint(text)} error={text !== '' && (qty === null || qty < 0)} />
        <ErrorAlert error={error} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>{translate('Vazgeç')}</Button>
        <Button variant="contained" disabled={busy || qty === null || qty < 0} onClick={() => qty !== null && onSave(qty)}>
          {translate('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function StockCountsPage() {
  // Yalnız sayım yapan kişi stok ayarlarını okuyamaz.
  const seesSettings = canAny(useAccess().data, ['STOCK_VIEW', 'STOCK_MANAGE', 'STOCK_ADJUST']);
  const scope = useStockScope();
  const navigate = useNavigate();
  const { range, setRange, error: rangeError, today } = useUrlRange('last30', scopeDay(scope));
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
        title={translate('Envanter sayımı')}
        subtitle={translate('Depoda gerçekte ne olduğunu sayın; onaylanınca fark sayım düzeltmesi olarak stoğa yazılır.')}
        action={
          <Stack direction="row" spacing={1}>
            {scope.branchId && (
              <Button data-tour="stok-sayim-kontrol" component={RouterLink} to={`${STOCK2_PATHS.countCheck}?sube=${scope.branchId}`}>
                {translate('Sayım kontrolü')}
              </Button>
            )}
            {data?.canCreate && (
              <Button data-tour="stok-sayim-yeni" variant="contained" startIcon={<AddIcon />} onClick={() => setAdding(true)}>
                {translate('Sayım başlat')}
              </Button>
            )}
          </Stack>
        }
      />
      <Filters>
        <BranchSelect branches={scope.branches} value={scope.branchId} onChange={scope.setBranchId} allLabel={translate('Bütün şubeler')} />
        <WarehouseSelect warehouses={warehouses} value={validWarehouse} onChange={setWarehouseId} allLabel={translate('Bütün depolar')} />
        <TextField data-tour="stok-sayim-durum" select size="small" label={translate('Durum')} value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 160 }}>
          <MenuItem value="">{translate('Hepsi')}</MenuItem>
          {(Object.keys(COUNT_STATUS_LABEL) as CountStatus[]).map((k) => (
            <MenuItem key={k} value={k}>
              {translate(COUNT_STATUS_LABEL[k])}
            </MenuItem>
          ))}
        </TextField>
        <FormControlLabel control={<Checkbox checked={archivedRaw === '1'} onChange={(e) => setArchived(e.target.checked ? '1' : '')} />} label={translate('Arşivdekiler')} />
        <RangeFields range={range} onRange={setRange} today={today} />
      </Filters>
      {rangeError && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {rangeError}
        </Alert>
      )}
      <CountSuggest businessId={scope.branchId ? undefined : scope.businessId} branchId={scope.branchId || undefined} warehouseId={validWarehouse || undefined} canCreate={!!data?.canCreate} onOpen={(id) => navigate(countPath(id))} />
      {scope.businessId && seesSettings && <RecountSetting businessId={scope.businessId} />}
      {list.isPending && <Loading />}
      <ErrorAlert error={list.error ?? scope.list.error} />
      {data && (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label={translate('Sayılıyor')} value={data.total.open} />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label={translate('Onay bekliyor')} value={data.total.submitted} />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label={translate('Onaylandı')} value={data.total.approved} />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label={translate('Onaylı fark tutarı')} value={stockAmount(data.total.diffAmount)} />
            </Grid>
          </Grid>
          <Stack data-tour="stok-sayim-disa-aktar" direction="row" justifyContent="flex-end" sx={{ mb: 1 }}>
            <ExportButtons path={`/stock/counts/export${stockQs(filter)}`} name="sayimlar" disabled={data.items.length === 0} />
          </Stack>
          {data.items.length === 0 ? (
            <EmptyState
              title={translate('Bu aralıkta sayım yok')}
              text={data.canCreate ? translate('Depo ve gün seçerek sayım kartı açın; ürünler kategori sırasıyla listelenir.') : translate('Süzgeçleri ya da tarih aralığını değiştirin.')}
              action={
                data.canCreate && (
                  <Button variant="contained" onClick={() => setAdding(true)}>
                    {translate('Sayım başlat')}
                  </Button>
                )
              }
            />
          ) : (
            <ResponsiveTable
              label={translate('Sayımlar')}
              rows={data.items}
              rowKey={(c) => c.id}
              card={(c) => ({
                label: translate('{tarih} {warehouseName} sayımı', { tarih: fmtDate(c.countDate), warehouseName: c.warehouseName }),
                title: `${fmtDate(c.countDate)} · ${c.warehouseName}`,
                subtitle: [scope.branches.length > 1 ? c.branchName : null, c.createdByName, c.createdAt && fmtDateTime(c.createdAt)].filter(Boolean).join(' · '),
                amount: <Money v={c.diffAmount} />,
                amountLabel: translate('Fark tutarı'),
                badge: <StatusBadge status={TONE[c.status]} label={c.statusLabel} />,
                fields: [{ label: translate('Sayılan'), value: `${c.countedCount} / ${c.lineCount}` }],
                onOpen: () => navigate(countPath(c.id)),
              })}
            >
            <TableContainer component={Card}>
              <Table size="small" aria-label={translate('Sayımlar')}>
                <TableHead>
                  <TableRow>
                    <TableCell>{translate('Gün')}</TableCell>
                    <TableCell>{translate('Depo')}</TableCell>
                    <TableCell>{translate('Durum')}</TableCell>
                    <TableCell align="right">{translate('Sayılan')}</TableCell>
                    <TableCell align="right">{translate('Fark tutarı')}</TableCell>
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{translate('Açan|kişi')}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {data.items.map((c) => (
                    <TableRow key={c.id} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(countPath(c.id))}>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(c.countDate)}</TableCell>
                      <TableCell>
                        {c.warehouseName}
                        {c.createdAt && <Typography variant="caption" color="text.secondary" display="block">{fmtDateTime(c.createdAt)}</Typography>}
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

type Entry = { productId: string; quantity?: number | null; outOfStock?: boolean; add?: boolean };
type Draft = { text: string; availability?: boolean; state: 'editing' | 'saving' | 'failed' };

function QtyCell({ line, editable, draft, change, save }: {
  line: CountLine; editable: boolean; draft?: Draft;
  change(text: string): void; save(text: string, quantity: number | null): void;
}) {
  if (!editable) return <>{line.countedQuantity === null ? '–' : `${fmtQty(line.countedQuantity)} ${line.unit}`}</>;
  const text = draft?.text ?? (line.countedQuantity === null ? '' : String(line.countedQuantity).replace('.', ','));
  const quantity = text.trim() ? parseQty(text) : null;
  const invalid = !!text.trim() && (quantity === null || quantity < 0);
  const failed = draft?.state === 'failed';
  return (
    <Stack alignItems="flex-start">
      <TextField
        size="small"
        value={text}
        error={invalid || failed}
        helperText={ambiguousQuantityHint(text) ?? (invalid ? translate('Geçerli bir sayı girin.') : undefined)}
        onChange={(e) => change(e.target.value)}
        onBlur={() => { if (draft?.state === 'editing' && !invalid) save(text, quantity); }}
        onKeyDown={enterNext}
        sx={{ width: 120 }}
        slotProps={{ htmlInput: { inputMode: 'decimal', ...SEQUENCE, 'aria-label': translate('{productName}: sayılan miktar ({unit})', { productName: line.productName, unit: line.unit }) }, input: { endAdornment: <Typography variant="caption" sx={{ whiteSpace: 'nowrap', pl: 0.5 }}>{line.unit}</Typography> } }}
      />
      {failed && <Button onClick={() => save(text, quantity)}>{translate('Yeniden dene')}</Button>}
    </Stack>
  );
}

export function StockCountDetailPage() {
  const { id } = useParams();
  const { accountId } = useSession();
  return <CountEditor key={JSON.stringify([accountId, id])} id={id} />;
}

function CountEditor({ id }: { id?: string }) {
  const { api, accountId } = useSession();
  const navigate = useNavigate();
  const count = useCount(id);
  const c = count.data;
  const [scanText, setScanText] = useState('');
  const [scanInfo, setScanInfo] = useState<string | null>(null);
  const [camera, setCamera] = useState(false);
  const [category, setCategory] = useState('');
  const [onlyDiff, setOnlyDiff] = useState(false);
  const [onlyLeft, setOnlyLeft] = useState(false);
  const [confirm, setConfirm] = useState<'submit' | 'approve' | 'archive' | null>(null);
  const [reopen, setReopen] = useState(false);
  const [recounting, setRecounting] = useState<CountLine | null>(null);
  // Adreste durur: kayıtlara gidip geri dönünce pencere yine açıktır.
  const [whyId, setWhyId] = useUrlParam('neden');
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [scanning, setScanning] = useState(false);
  const client = useQueryClient();
  const mutationKey = ['stock-count-entry', accountId, id];
  // Aynı sayımın yazıları sırayla tamamlanır. Bekleyen istekler de onayı kilitler.
  const pending = useIsMutating({ mutationKey }) > 0;
  const enter = useMutation({
    networkMode: 'always',
    mutationKey, scope: { id: JSON.stringify(mutationKey) }, retry: false,
    mutationFn: (entries: Entry[]) => api.post(`/stock/counts/${id}/entries`, { entries }),
    onSuccess: async () => {
      await Promise.all(STOCK2_INVALIDATE.map(k => client.invalidateQueries({ queryKey: [k] })));
    },
  });
  const phone = useMediaQuery((theme: Theme) => theme.breakpoints.down('sm'));
  const unsettled = pending || scanning || Object.keys(drafts).length > 0;
  const leave = useLeaveGuard(unsettled);
  const edit = (productId: string, text: string) =>
    setDrafts(old => ({ ...old, [productId]: { text, state: 'editing' } }));
  async function saveEntry(productId: string, text: string, quantity: number | null, availability?: boolean) {
    const draft: Draft = { text, availability, state: 'saving' };
    setDrafts(old => ({ ...old, [productId]: draft }));
    let failed = false;
    try { await enter.mutateAsync([availability ? { productId, outOfStock: true } : { productId, quantity }]); }
    catch { failed = true; }
    setDrafts(old => {
      // Eski yanıt, aynı ürüne sonradan yazılan değeri silmemeli.
      if (old[productId] !== draft) return old;
      const next = { ...old };
      if (failed) next[productId] = { ...draft, state: 'failed' };
      else delete next[productId];
      return next;
    });
  }
  const quantityCell = (line: CountLine) => {
    const draft = drafts[line.productId];
    if (draft?.availability !== undefined) {
      return <Stack>
        {draft.availability ? translate('Stokta yok') : '–'}
        {draft.state === 'failed' && <Button onClick={() => void saveEntry(line.productId, '', null, draft.availability)}>{translate('Yeniden dene')}</Button>}
      </Stack>;
    }
    return <QtyCell line={line} editable={!!c?.can.count && !line.outOfStock} draft={draft}
      change={text => edit(line.productId, text)} save={(text, qty) => void saveEntry(line.productId, text, qty)} />;
  };
  const act = useAccountMutation((a, v: { path: string; body?: unknown }) => a.post<CountDetail>(`/stock/counts/${id}/${v.path}`, v.body ?? {}), STOCK2_INVALIDATE);
  const lines = useMemo(() => {
    const shown = (c?.lines ?? []).filter((l) => !!drafts[l.productId] || ((!category || l.categoryId === category) && (!onlyDiff || (l.diff !== null && l.diff !== 0)) && (!onlyLeft || (l.countedQuantity === null && !l.outOfStock))));
    // Farklar süzülünce tutarı büyük olan önce gelir: farkın çoğu birkaç kalemdedir.
    return onlyDiff ? [...shown].sort((a, b) => Math.abs(b.diffAmount ?? 0) - Math.abs(a.diffAmount ?? 0)) : shown;
  }, [c, category, onlyDiff, onlyLeft, drafts]);
  const whyLine = whyId && !c?.blind ? c?.lines.find((l) => l.productId === whyId) : undefined;
  const whyButton = (l: CountLine) => !c?.blind && !!l.diff && !drafts[l.productId] && (
    <Button size="small" sx={{ minHeight: { xs: 44, md: 32 } }} aria-label={translate('{urun}: fark nereden geldi?', { urun: l.productName })} onClick={() => setWhyId(l.productId)}>{translate('Neden?')}</Button>
  );
  const categories = useMemo(() => [...new Map((c?.lines ?? []).map((l) => [l.categoryId, l.categoryName])).entries()], [c]);
  if (count.isPending) return <Loading />;
  if (!c) return <RecordError error={count.error} to={STOCK2_PATHS.counts} label={translate('Sayım')} />;
  const editable = c.can.count;
  const approving = c.status === 'SUBMITTED' && c.can.approve;
  const left = c.total.lineCount - c.total.countedCount;
  // Son kutu yazılırken de basılabilir: basınca kaydedilir, onay penceresi kaydın bitmesini bekler. Odak basarken düşmez; düşseydi düğme kapanır, dokunuş boşa giderdi.
  const stuck = pending || scanning || Object.values(drafts).some((d) => d.state !== 'editing' || (d.text.trim() !== '' && !((parseQty(d.text) ?? -1) >= 0)));
  const submitButton = c.can.submit && (
    <Button variant="contained" onMouseDown={(e) => e.preventDefault()} onClick={() => { (document.activeElement as HTMLElement | null)?.blur(); setConfirm('submit'); }} disabled={stuck || (c.total.countedCount === 0 && !unsettled)}>
      {translate('Onaya gönder')}
    </Button>
  );

  const cardActions = (l: CountLine) => {
    const why = whyButton(l);
    const own = c.can.recount && l.countedQuantity !== null ? (
      <Button size="small" color={l.needsRecount ? 'warning' : 'inherit'} onClick={() => setRecounting(l)}>
        {translate('İkinci sayım')}
      </Button>
    ) : editable ? (
      <FormControlLabel
        control={
          <Checkbox
            checked={drafts[l.productId]?.availability ?? l.outOfStock}
            onChange={(e) => void saveEntry(l.productId, '', null, e.target.checked)}
            slotProps={{ input: { 'aria-label': translate('{productName}: stokta yok', { productName: l.productName }) } }}
          />
        }
        label={translate('Stokta yok')}
      />
    ) : null;
    return why || own ? <>{why}{own}</> : undefined;
  };

  const scan = async (code: string) => {
    if (!code.trim() || unsettled) return;
    setScanning(true);
    setScanInfo(null);
    try {
      const hit = await api.get<{ productId: string; name: string; unit: string; countedQuantity: number | null }>(`/stock/counts/${id}/scan${stockQs({ code: code.trim() })}`);
      enter.mutate([{ productId: hit.productId, quantity: 1, add: true }], { onSuccess: () => setScanInfo(translate('{urun}: 1 {birim} eklendi ({toplam}).', { urun: hit.name, birim: hit.unit, toplam: `${fmtQty((hit.countedQuantity ?? 0) + 1)} ${hit.unit}` })) });
    } catch (e) {
      setScanInfo(e instanceof ApiError ? e.message : translate('Ürün bulunamadı.'));
    }
    setScanning(false);
    setScanText('');
  };

  return (
    <>
      {leave.dialog}
      <PageHeader
        title={translate('Sayım: {warehouseName}', { warehouseName: c.warehouseName })}
        subtitle={`${fmtDate(c.countDate)} · ${c.branchName} · ${c.statusLabel}${c.blind ? translate(' · Kör sayım: beklenen miktar gösterilmez') : ''}`}
        action={
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
            {!c.blind && <ExportButtons path={`/stock/counts/${c.id}/export`} name={`sayim-${c.countDate}`} />}
            {submitButton}
            {approving && (
              <Button variant="contained" onClick={() => setConfirm('approve')}>
                {translate('Stokları eşitle')}
              </Button>
            )}
            {c.can.reopen && (
              <Button color="warning" onClick={() => setReopen(true)}>
                {c.status === 'APPROVED' ? translate('Onayı kaldır') : translate('Yeniden aç')}
              </Button>
            )}
            {c.can.archive && !c.archived && (
              <Button color="error" disabled={unsettled} onClick={() => setConfirm('archive')}>
                {translate('Arşivle')}
              </Button>
            )}
            {c.can.archive && c.archived && (
              <Button onClick={() => act.mutate({ path: 'restore' })} disabled={act.isPending}>
                {translate('Arşivden çıkar')}
              </Button>
            )}
          </Stack>
        }
      />
      {c.pendingCountId && (
        <Alert severity="info" sx={{ mb: 2 }} action={
          <Button component={RouterLink} to={countPath(c.pendingCountId)} size="small">{translate('Sayım kartına git')}</Button>
        }>
          {translate('Bu depoda önceki bir sayım onay bekliyor. Miktarları kaydedebilirsiniz. Bu kartı göndermek için önceki sayımın sonuçlanması gerekiyor.')}
        </Alert>
      )}
      {c.reopenReason && c.status === 'OPEN' && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {translate('{kisi} sayımı yeniden açtı', { kisi: c.reopenedByName ?? '' })}{c.reopenedAt ? ` (${fmtDateTime(c.reopenedAt)})` : ''}{translate('. Gerekçe:')}{' '}{c.reopenReason}
        </Alert>
      )}
      {c.status === 'APPROVED' && (
        <Alert severity="success" sx={{ mb: 2 }}>
          {translate('{kisi} {zaman} stokları eşitledi. Fark sayım düzeltmesi olarak hareket defterine yazıldı.', { kisi: c.approvedByName ?? '', zaman: c.approvedAt ? fmtDateTime(c.approvedAt) : '' })}
        </Alert>
      )}
      {!!c.total.recountPending && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {translate('{n} ürünün fark tutarı {tutar} eşiğini aşıyor; stoklar eşitlenmeden önce ikinci kez sayılmalı:', { n: c.total.recountPending, tutar: stockAmount(c.recountAmount) })}{' '}{c.lines.filter((l) => l.needsRecount).map((l) => l.productName).join(', ')}.
        </Alert>
      )}
      <Grid container spacing={2} sx={{ mb: 2 }}>
        <Grid size={{ xs: 6, sm: 3 }}>
          <StatTile label={translate('Sayılan ürün')} value={`${c.total.countedCount} / ${c.total.lineCount}`} />
        </Grid>
        {!c.blind && (
          <>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label={translate('Fark tutarı')} value={stockAmount(c.total.diffAmount)} note={translate('Son alış fiyatıyla')} />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label={translate('Fazla çıkan')} value={c.total.plus ?? 0} />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label={translate('Eksik çıkan')} value={c.total.minus ?? 0} />
            </Grid>
          </>
        )}
      </Grid>
      {editable && (
        <Box sx={{ mb: 2 }}>
          <SectionCard title={translate('Hızlı sayım')} subtitle={translate('Barkodu ya da stok kodunu okutun; her okutma 1 birim ekler.')}>
            <Stack direction="row" spacing={1} alignItems="center">
              <TextField
                size="small"
                label={translate('Barkod ya da stok kodu')}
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
              <Button onClick={() => void scan(scanText)} disabled={!scanText.trim() || unsettled}>
                {translate('Ekle')}
              </Button>
              {cameraScanSupported() && (
                <Button startIcon={<QrCodeScannerIcon />} disabled={unsettled} onClick={() => setCamera(true)}>
                  {translate('Kamerayla okut')}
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
        <TextField select size="small" label={translate('Kategori')} value={category} onChange={(e) => setCategory(e.target.value)} sx={{ minWidth: 170 }}>
          <MenuItem value="">{translate('Hepsi')}</MenuItem>
          {categories.map(([cid, name]) => (
            <MenuItem key={cid} value={cid}>
              {name}
            </MenuItem>
          ))}
        </TextField>
        {!c.blind && <FormControlLabel control={<Checkbox checked={onlyDiff} onChange={(e) => setOnlyDiff(e.target.checked)} />} label={translate('Yalnızca farklı olanlar')} />}
        {editable && (left > 0 || onlyLeft) && <FormControlLabel control={<Checkbox checked={onlyLeft} onChange={(e) => setOnlyLeft(e.target.checked)} />} label={translate('Yalnızca sayılmayanlar ({n})', { n: left })} />}
      </Filters>
      <ErrorAlert error={enter.error ?? act.error} />
      <ResponsiveTable
        label={translate('Sayım satırları')}
        rows={lines}
        rowKey={(l) => l.id}
        card={(l) => ({
          label: l.productName,
          title: l.productName,
          subtitle: `${l.categoryName} · ${l.productCode}`,
          amount: !c.blind && l.diffAmount !== null ? <Money v={l.diffAmount} /> : undefined,
          amountLabel: !c.blind ? translate('Fark tutarı') : undefined,
          tone: !c.blind && l.diff ? (l.diff < 0 ? 'error' : 'success') : undefined,
          select: approving
            ? {
                checked: l.approved,
                disabled: l.countedQuantity === null || act.isPending,
                onChange: (v) => act.mutate({ path: 'lines/approve', body: { productIds: [l.productId], approved: v } }),
                label: translate('{productName}: satırı onayla', { productName: l.productName }),
              }
            : undefined,
          fields: [
            { label: translate('Sayılan'), value: quantityCell(l) },
            !c.blind && { label: translate('Beklenen'), value: l.expectedQuantity === null ? '–' : `${fmtQty(l.expectedQuantity)} ${l.unit}` },
            !c.blind && { label: translate('Fark'), value: l.diff === null ? '–' : `${l.diff > 0 ? signMark('+') : ''}${fmtQty(l.diff)} ${l.unit}` },
            !c.blind && hasErrorRate(l) && { label: translate('Hata oranı'), value: fmtPct(l.errorRate) },
            !!l.countedByName && { label: translate('Sayan'), value: l.countedByName },
            l.firstCountedQuantity !== null && l.firstCountedQuantity !== undefined && { label: translate('İlk sayım'), value: `${fmtQty(l.firstCountedQuantity)} ${l.unit}${l.firstCountedByName ? ` (${l.firstCountedByName})` : ''}` },
            l.needsRecount && { label: translate('Durum'), value: <Chip size="small" color="warning" label={translate('İkinci sayım gerekli')} /> },
          ],
          actions: cardActions(l),
        })}
      >
      <TableContainer component={Card}>
        <Table size="small" aria-label={translate('Sayım satırları')}>
          <TableHead>
            <TableRow>
              {approving && <TableCell padding="checkbox">{translate('Onay')}</TableCell>}
              <TableCell>{translate('Ürün')}</TableCell>
              <TableCell>{translate('Sayılan')}</TableCell>
              {editable && <TableCell>{translate('Stokta yok')}</TableCell>}
              {!c.blind && (
                <>
                  <TableCell align="right">{translate('Beklenen')}</TableCell>
                  <TableCell align="right">{translate('Fark')}</TableCell>
                  <TableCell align="right">{translate('Fark tutarı')}</TableCell>
                </>
              )}
              <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{translate('Sayan')}</TableCell>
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
                      slotProps={{ input: { 'aria-label': translate('{productName}: satırı onayla', { productName: l.productName }) } }}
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
                      {translate('İlk sayım {miktar}', { miktar: `${fmtQty(l.firstCountedQuantity)} ${l.unit}` })}
                      {l.firstCountedByName ? ` (${l.firstCountedByName})` : ''}{translate(', ikinci sayım')}{' '}{l.recountedByName ?? ''}
                    </Typography>
                  )}
                  {(l.needsRecount || (c.can.recount && l.countedQuantity !== null)) && (
                    <Stack direction="row" spacing={0.5} alignItems="center" sx={{ mt: 0.5 }}>
                      {l.needsRecount && <Chip size="small" color="warning" label={translate('İkinci sayım gerekli')} />}
                      {c.can.recount && l.countedQuantity !== null && (
                        <Button size="small" onClick={() => setRecounting(l)} aria-label={translate('{productName}: ikinci sayım', { productName: l.productName })}>
                          {translate('İkinci sayım')}
                        </Button>
                      )}
                    </Stack>
                  )}
                </TableCell>
                <TableCell>
                  {quantityCell(l)}
                </TableCell>
                {editable && (
                  <TableCell>
                    <Checkbox
                      checked={drafts[l.productId]?.availability ?? l.outOfStock}
                      onChange={(e) => void saveEntry(l.productId, '', null, e.target.checked)}
                      slotProps={{ input: { 'aria-label': translate('{productName}: stokta yok', { productName: l.productName }) } }}
                    />
                  </TableCell>
                )}
                {!c.blind && (
                  <>
                    <TableCell align="right" sx={numCell}>
                      {l.expectedQuantity === null ? '–' : `${fmtQty(l.expectedQuantity)} ${l.unit}`}
                    </TableCell>
                    <TableCell align="right" sx={{ ...numCell, color: l.diff ? (l.diff < 0 ? 'error.main' : 'success.main') : undefined }}>
                      {l.diff === null ? '–' : `${l.diff > 0 ? signMark('+') : ''}${fmtQty(l.diff)} ${l.unit}`}
                      <ErrorRate row={l} />
                      {whyButton(l)}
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
      {phone && editable && (
        <Box role="group" aria-label={translate('Sayımı bitir')} sx={{ position: 'sticky', bottom: 0, zIndex: 3, mt: 2, py: 1.25, pr: 7, display: 'flex', gap: 1.5, alignItems: 'center', justifyContent: 'space-between', bgcolor: 'background.default', borderTop: 1, borderColor: 'divider' }}>
          <Typography role="status" sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
            {translate('{sayilan} / {toplam} sayıldı', { sayilan: c.total.countedCount, toplam: c.total.lineCount })}
          </Typography>
          {submitButton}
        </Box>
      )}
      {whyLine && <CountWhyDialog key={whyLine.productId} countId={c.id} productId={whyLine.productId} productName={whyLine.productName} onClose={() => setWhyId('')} />}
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
        title={confirm === 'submit' ? translate('Onaya gönder') : confirm === 'approve' ? translate('Stokları eşitle') : translate('Sayımı arşivle')}
        text={
          confirm === 'submit'
            ? translate('{sayilan} ürün sayıldı, {sayilmayan} ürün sayılmadı (sayılmayanlara dokunulmaz). Gönderince beklenen miktar bu ana göre dondurulur ve sayım değiştirilemez.', { sayilan: c.total.countedCount, sayilmayan: c.total.lineCount - c.total.countedCount })
            : confirm === 'approve'
              ? (c.total.approvedCount
                ? translate('{n} onaylı satır için fark sayım düzeltmesi olarak stoğa yazılır (fark tutarı {tutar}). Onay sonradan gerekçeyle kaldırılabilir.', { n: c.total.approvedCount, tutar: stockAmount(c.total.diffAmount) })
                : translate('Sayılan bütün satırlar için fark sayım düzeltmesi olarak stoğa yazılır (fark tutarı {tutar}). Onay sonradan gerekçeyle kaldırılabilir.', { tutar: stockAmount(c.total.diffAmount) }))
              : translate('Sayım kartı arşive kaldırılır; stoğa dokunulmaz. Arşivden geri alınabilir.')
        }
        confirmLabel={confirm === 'submit' ? translate('Onaya gönder') : confirm === 'approve' ? translate('Stokları eşitle') : translate('Arşivle')}
        danger={confirm === 'archive'}
        busy={act.isPending}
        blocked={unsettled}
        error={act.error ?? (confirm === 'submit' && Object.values(drafts).some((d) => d.state === 'failed') ? enter.error : null)}
        onConfirm={() =>
          !unsettled && act.mutate(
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
          title={c.status === 'APPROVED' ? translate('Onayı kaldır') : translate('Sayımı yeniden aç')}
          text={c.status === 'APPROVED' ? translate('Yazılan sayım düzeltmeleri ters hareketle geri alınır ve sayım yeniden açılır.') : translate('Sayım yeniden açılır; sayılan miktarlar düzeltilebilir.')}
          confirmLabel={c.status === 'APPROVED' ? translate('Onayı kaldır') : translate('Yeniden aç')}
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
  const [date, setDate] = useUrlParam('gun', workDayKey(scope.branches.find((b) => b.id === scope.branchId)));
  const [warehouseId, setWarehouseId] = useUrlParam('depo');
  const [query, setQuery] = useUrlParam('ara');
  const q = useDebounced(query.trim());
  const warehouses = scope.warehouses.filter((w) => w.branchId === scope.branchId);
  const warehouse = warehouses.some((w) => w.id === warehouseId) ? warehouseId : '';
  const filters = { branchId: scope.branchId || undefined, date, warehouseId: warehouse || undefined, q: q || undefined };
  const check = useCountCheck(filters);
  const d = check.data;
  return (
    <>
      <PageHeader title={translate('Sayım kontrolü')} subtitle={translate('Şubenin bir gündeki bütün depo sayımları yan yana: önceki sayım, aradaki tüketim ve fark.')} />
      <Filters>
        <BranchSelect branches={scope.branches} value={scope.branchId} onChange={scope.setBranchId} />
        <DayField label={translate('Sayım günü')} value={date} onChange={setDate} max={todayKey()} />
        {warehouses.length > 1 && <WarehouseSelect warehouses={warehouses} value={warehouse} onChange={setWarehouseId} allLabel={translate('Bütün depolar')} />}
        <SearchField value={query} onChange={setQuery} placeholder={translate('Ürün ya da stok kodu')} />
        {d && <ExportButtons path={`/stock/counts/check/export${stockQs(filters)}`} name={`sayim-kontrol-${date}`} disabled={d.items.length === 0} />}
      </Filters>
      {!scope.branchId && <Alert severity="info">{translate('Kontrol için şube seçin.')}</Alert>}
      {check.isPending && scope.branchId && <Loading />}
      <ErrorAlert error={check.error} />
      {d &&
        (d.warehouses.length === 0 ? (
          <EmptyState title={translate('Bu gün için sayım yok')} text={translate('Sayım ekranından bu güne sayım kartı açın.')} />
        ) : d.items.length === 0 && q ? (
          <EmptyState title={translate('Eşleşen ürün yok')} text={translate('Aramayı ya da depo seçimini değiştirin.')} />
        ) : (
          <>
            <Grid container spacing={2} sx={{ mb: 2 }}>
              <Grid size={{ xs: 6, sm: 3 }}>
                <StatTile label={translate('Sayılan ürün')} value={`${d.total.counted} / ${d.total.products}`} />
              </Grid>
              {!d.blind && (
                <Grid size={{ xs: 6, sm: 3 }}>
                  <StatTile
                    label={translate('Toplam fark tutarı')}
                    value={stockAmount(d.total.diffAmount)}
                    note={d.total.unpriced ? translate('Alış fiyatı olmayan {n} ürün katılmadı', { n: d.total.unpriced }) : translate('Son alış fiyatıyla')}
                  />
                </Grid>
              )}
            </Grid>
            {d.recurring.length > 0 && (
              <Alert severity="warning" sx={{ mb: 2 }}>
                {translate('Son sayımlarda sürekli eksik çıkan ürünler:')}{' '}{d.recurring.map((r) => translate('{urun} ({n} kez, {tutar})', { urun: r.productName, n: r.times, tutar: stockAmount(r.amount) })).join(', ')}.
              </Alert>
            )}
            <ResponsiveTable
              label={translate('Sayım kontrolü')}
              rows={d.items}
              rowKey={(i) => i.productId}
              card={(i) => ({
                label: i.productName,
                title: i.productName,
                subtitle: i.categoryName,
                amount: !d.blind && i.diffAmount !== null ? <Money v={i.diffAmount} /> : undefined,
                amountLabel: !d.blind ? translate('Fark tutarı') : undefined,
                fields: [
                  ...i.cells.map((cell) => ({
                    label: d.warehouses.find((w) => w.id === cell.warehouseId)?.name ?? translate('Depo'),
                    value: `${cell.counted === null ? '–' : fmtQty(cell.counted)}${cell.previousCounted !== null ? (cell.consumed !== null ? translate(' (önceki {onceki}, tüketim {tuketim})', { onceki: fmtQty(cell.previousCounted), tuketim: fmtQty(cell.consumed) }) : translate(' (önceki {onceki})', { onceki: fmtQty(cell.previousCounted) })) : ''}`,
                  })),
                  { label: translate('Toplam sayılan'), value: i.counted === null ? '–' : `${fmtQty(i.counted)} ${i.unit}` },
                  !d.blind && { label: translate('Beklenen'), value: i.expected === null ? '–' : fmtQty(i.expected) },
                  !d.blind && { label: translate('Fark'), value: i.diff === null ? '–' : fmtQty(i.diff) },
                  !d.blind && hasErrorRate(i) && { label: translate('Hata oranı'), value: fmtPct(i.errorRate) },
                ],
              })}
            >
            <TableContainer component={Card}>
              <Table size="small" aria-label={translate('Sayım kontrolü')}>
                <TableHead>
                  <TableRow>
                    <TableCell>{translate('Ürün')}</TableCell>
                    {d.warehouses.map((w) => (
                      <TableCell key={w.id} align="right">
                        {w.name}
                      </TableCell>
                    ))}
                    <TableCell align="right">{translate('Toplam sayılan')}</TableCell>
                    {!d.blind && (
                      <>
                        <TableCell align="right">{translate('Beklenen')}</TableCell>
                        <TableCell align="right">{translate('Fark')}</TableCell>
                        <TableCell align="right">{translate('Fark tutarı')}</TableCell>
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
                              {translate('Önceki|değer')}{' '}{fmtQty(cell.previousCounted)}
                              {cell.consumed !== null ? translate(' · tüketim {miktar}', { miktar: fmtQty(cell.consumed) }) : ''}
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
                            <ErrorRate row={i} />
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
