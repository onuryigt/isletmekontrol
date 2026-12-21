/**
 * Ürün talepleri. Şube ya da depo, başka bir depodan ürün ister; tedarik eden
 * taraf satır satır onaylar (miktarı düşürebilir) ya da gerekçeyle reddeder.
 * Onay bekleyen talepler birleştirilebilir; onaylı talepler tek tıkla depo
 * transferine dönüşür (aynı yöndekiler tek transferde). "Bekleyen talepler"
 * sekmesi tedarik eden tarafa ürün bazında toplam ihtiyacı ve eksiği gösterir.
 */
import AddIcon from '@mui/icons-material/Add';
import CallMergeIcon from '@mui/icons-material/CallMerge';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import LocalShippingOutlinedIcon from '@mui/icons-material/LocalShippingOutlined';
import {
  Alert,
  Box,
  Button,
  Card,
  CardActionArea,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  Grid,
  IconButton,
  Link,
  MenuItem,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  type Theme,
  Typography,
  useMediaQuery,
} from '@mui/material';
import { type ReactNode, useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ApiError } from '../../../api/client';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { StatTile } from '../../../components/ui';
import { fmtDate, fmtDateTime } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { fmtQty, type LookupProduct, parseQty } from '../../../lib/stock';
import { STOCK2_PATHS } from '../../../lib/stock2';
import { PURCHASE_INVALIDATE, PURCHASING_PATH, type PurchaseSupplier, usePurchasingMeta } from '../../../lib/purchasing';
import {
  type ApproveBody,
  type CatalogProduct,
  type CatalogUnit,
  mergeable,
  type PendingDemand,
  REQUEST_INVALIDATE,
  REQUEST_STATUS_COLOR,
  REQUEST_STATUS_LABEL,
  requestApi,
  type RequestDetail,
  type RequestLineInput,
  requestPaths,
  type RequestStatus,
  type RequestView,
  type ShipBody,
  type ShipResult,
  shippableIds,
  usePendingDemands,
  useProductRequestDetails,
  useProductRequest,
  useProductRequests,
  useRequestCatalog,
  useRequestSources,
} from '../../../lib/stockRequests';
import {
  BranchSelect,
  DayField,
  ExportButtons,
  Filters,
  initialWarehouse,
  numCell,
  ProductPicker,
  QtyField,
  RangeFields,
  ReasonDialog,
  SearchField,
  type StockScope,
  todayKey,
  useStockScope,
  useUrlParam,
  useUrlRange,
  WarehouseSelect,
} from './common';

const useNarrow = () => useMediaQuery((t: Theme) => t.breakpoints.down('sm'));

export function RequestStatusChip({ status, label }: { status: RequestStatus; label?: string }) {
  const color = REQUEST_STATUS_COLOR[status];
  return <Chip size="small" color={color} variant={status === 'CANCELLED' ? 'outlined' : 'filled'} label={label ?? REQUEST_STATUS_LABEL[status]} />;
}

const qtyInput = (n: number) => String(n).replace('.', ',');

function sideText(r: Pick<RequestView, 'crossBusiness' | 'businessName' | 'branchName' | 'warehouseName'>) {
  return `${r.crossBusiness ? `${r.businessName} · ` : ''}${r.branchName} · ${r.warehouseName}`;
}

function supplyText(r: RequestView) {
  return `${r.crossBusiness ? `${r.supplyBusinessName} · ` : ''}${r.supplyBranchName} · ${r.supplyWarehouseName}`;
}

function TransferLink({ transfer }: { transfer: NonNullable<RequestView['transfer']> }) {
  return (
    <Link component={RouterLink} to={`${STOCK2_PATHS.transfers}?ara=${encodeURIComponent(transfer.documentNo)}`} aria-label={`Transfer ${transfer.documentNo} ayrıntısı`}>
      {transfer.documentNo}
      {transfer.hasDifference ? ' (teslimde fark var)' : ''}
    </Link>
  );
}

// ---------------------------------------------------------------------------
// Yeni talep ve düzeltme
// ---------------------------------------------------------------------------

interface LineDraft {
  key: number;
  productId: string;
  quantity: string;
  unitId: string;
  note: string;
}

let lineSeq = 0;
const emptyLine = (): LineDraft => ({ key: ++lineSeq, productId: '', quantity: '', unitId: '', note: '' });

const asLookup = (p: CatalogProduct): LookupProduct => ({
  id: p.id,
  name: p.name,
  code: p.code,
  barcodes: p.barcodes,
  brand: null,
  categoryName: p.categoryName,
  unitId: p.unitId,
  displayUnitId: null,
  family: p.family,
  lastCost: null,
});

function familyUnits(units: CatalogUnit[], p: CatalogProduct | undefined): CatalogUnit[] {
  if (!p) return [];
  const list = units.filter((u) => u.family === p.family);
  const head = list.find((u) => u.id === p.unitId);
  return head ? [head, ...list.filter((u) => u !== head)] : list;
}

function RequestDialog({ scope, editing, onClose, onSaved }: { scope: StockScope; editing?: RequestDetail; onClose(): void; onSaved?(r: RequestDetail): void }) {
  const narrow = useNarrow();
  const warehouses = scope.warehouses;
  const [warehouseId, setWarehouseId] = useState(() => editing?.warehouseId ?? initialWarehouse(scope, ''));
  const [supplyId, setSupplyId] = useState(editing?.supplyWarehouseId ?? '');
  const [neededDate, setNeededDate] = useState(editing?.neededDate ?? '');
  const [note, setNote] = useState(editing?.note ?? '');
  const [lines, setLines] = useState<LineDraft[]>(() =>
    editing
      ? [...editing.lines.map((l) => ({ key: ++lineSeq, productId: l.productId, quantity: qtyInput(l.quantity), unitId: l.unitId, note: l.note ?? '' })), emptyLine()]
      : [emptyLine()],
  );
  const [error, setError] = useState<string | null>(null);
  const sources = useRequestSources(editing ? '' : warehouseId);
  const sourceList = sources.data?.items ?? [];
  const source = sourceList.find((s) => s.id === supplyId);
  const catalog = useRequestCatalog(supplyId);
  const products = useMemo(() => catalog.data?.items ?? [], [catalog.data]);
  const lookups = useMemo(() => products.map(asLookup), [products]);
  const units = catalog.data?.units ?? [];
  const save = useAccountMutation(
    (api, body: { warehouseId: string; supplyWarehouseId: string; neededDate?: string; note?: string; lines: RequestLineInput[] }) =>
      editing ? requestApi.update(api, editing.id, { neededDate: body.neededDate, note: body.note, lines: body.lines }) : requestApi.create(api, body),
    REQUEST_INVALIDATE,
  );
  const setLine = (key: number, patch: Partial<LineDraft>) => setLines((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const pick = (key: number, p: LookupProduct | null) =>
    setLines((all) => {
      const next = all.map((l) => (l.key === key ? { ...l, productId: p?.id ?? '', unitId: p ? p.unitId : '' } : l));
      const last = next[next.length - 1];
      return p && last.key === key && next.length < 200 ? [...next, emptyLine()] : next;
    });
  const filled = lines.filter((l) => l.productId);

  const submit = () => {
    if (!warehouseId) return setError('Talep eden depoyu seçin.');
    if (!supplyId) return setError('Tedarik deposunu seçin.');
    if (filled.length === 0) return setError('En az bir ürün satırı ekleyin.');
    const seen = new Set<string>();
    const out: RequestLineInput[] = [];
    for (const [i, l] of filled.entries()) {
      const name = products.find((p) => p.id === l.productId)?.name ?? `${i + 1}. satır`;
      if (seen.has(l.productId)) return setError(`${name} iki kez eklenmiş. Aynı ürünü tek satırda isteyin.`);
      seen.add(l.productId);
      const quantity = parseQty(l.quantity);
      if (!quantity || quantity <= 0) return setError(`${name}: miktarı sıfırdan büyük bir sayı olarak girin.`);
      if (!l.unitId) return setError(`${name}: birimi seçin.`);
      out.push({ productId: l.productId, quantity, unitId: l.unitId, ...(l.note.trim() ? { note: l.note.trim() } : {}) });
    }
    setError(null);
    save.mutate(
      { warehouseId, supplyWarehouseId: supplyId, neededDate: neededDate || undefined, note: note.trim() || undefined, lines: out },
      {
        onSuccess: (r) => {
          onSaved?.(r);
          onClose();
        },
      },
    );
  };

  return (
    <Dialog open onClose={onClose} maxWidth="lg" fullWidth fullScreen={narrow}>
      <DialogTitle>{editing ? `Talebi düzelt: ${editing.documentNo}` : 'Yeni ürün talebi'}</DialogTitle>
      <DialogContent>
        <Grid container spacing={2} sx={{ mt: 0 }}>
          <Grid size={{ xs: 12, sm: 6, md: 4 }}>
            {editing ? (
              <TextField size="small" label="Talep eden depo" value={sideText(editing)} disabled fullWidth />
            ) : (
              <WarehouseSelect
                label="Talep eden depo"
                warehouses={warehouses}
                value={warehouseId}
                onChange={(id) => {
                  setWarehouseId(id);
                  setSupplyId('');
                  setLines([emptyLine()]);
                }}
                required
                fullWidth
              />
            )}
          </Grid>
          <Grid size={{ xs: 12, sm: 6, md: 4 }}>
            {editing ? (
              <TextField size="small" label="Tedarik deposu" value={supplyText(editing)} disabled fullWidth />
            ) : (
              <TextField
                select
                size="small"
                label="Tedarik deposu"
                value={sourceList.some((s) => s.id === supplyId) ? supplyId : ''}
                onChange={(e) => {
                  setSupplyId(e.target.value);
                  setLines([emptyLine()]);
                }}
                required
                fullWidth
                disabled={!warehouseId}
                helperText={warehouseId && sources.data && sourceList.length === 0 ? 'Bu depo için talep açılabilecek tedarik deposu yok.' : undefined}
              >
                {sourceList.map((s) => (
                  <MenuItem key={s.id} value={s.id}>
                    {s.sameBranch ? s.name : `${s.crossBusiness ? `${s.businessName} · ` : ''}${s.branchName} · ${s.name}`} ({s.requestableCount} ürün)
                  </MenuItem>
                ))}
              </TextField>
            )}
          </Grid>
          <Grid size={{ xs: 12, sm: 6, md: 4 }}>
            <DayField label="İstenen tarih" value={neededDate} onChange={setNeededDate} min={todayKey()} fullWidth />
          </Grid>
        </Grid>
        {source?.crossBusiness && (
          <Alert severity="info" sx={{ mt: 2 }}>
            Tedarik deposu başka işletmede. Sevkte ürünler sizin işletmenizde stok koduyla, bulunamazsa adıyla eşleştirilir.
          </Alert>
        )}
        <Typography variant="subtitle2" sx={{ mt: 2.5, mb: 1 }}>
          Ürünler
        </Typography>
        {!supplyId ? (
          <Alert severity="info">Ürün eklemek için önce tedarik deposunu seçin.</Alert>
        ) : catalog.isPending ? (
          <Loading rows={2} label="Ürünler yükleniyor" />
        ) : products.length === 0 && !catalog.error ? (
          <Alert severity="warning">Bu depoda talep edilebilir olarak işaretlenmiş ürün yok.</Alert>
        ) : (
          <Stack spacing={1.5} role="group" aria-label="Talep satırları">
            {lines.map((l, i) => {
              const p = products.find((x) => x.id === l.productId);
              const options = familyUnits(units, p);
              return (
                <Box key={l.key} sx={{ display: 'grid', gap: 1, alignItems: 'start', gridTemplateColumns: { xs: '1fr 1fr', md: 'minmax(220px, 3fr) 110px 100px minmax(140px, 2fr) 40px' } }}>
                  <Box sx={{ gridColumn: { xs: '1 / -1', md: 'auto' } }}>
                    <ProductPicker products={lookups} value={l.productId} onChange={(prod) => pick(l.key, prod)} label={`${i + 1}. ürün`} fullWidth />
                    {p && (
                      <Typography variant="caption" color={p.available > 0 ? 'text.secondary' : 'warning.main'} sx={{ display: 'block', mt: 0.25 }}>
                        Tedarik deposunda mevcut: {fmtQty(p.available)} {p.stockUnit}
                      </Typography>
                    )}
                  </Box>
                  <QtyField label="Miktar" value={l.quantity} onChange={(quantity) => setLine(l.key, { quantity })} disabled={!p} slotProps={{ htmlInput: { 'aria-label': `${i + 1}. satır miktar` } }} />
                  <TextField
                    select
                    size="small"
                    label="Birim"
                    value={options.some((u) => u.id === l.unitId) ? l.unitId : ''}
                    onChange={(e) => setLine(l.key, { unitId: e.target.value })}
                    disabled={!p}
                    slotProps={{ htmlInput: { 'aria-label': `${i + 1}. satır birim` } }}
                  >
                    {options.map((u) => (
                      <MenuItem key={u.id} value={u.id}>
                        {u.abbreviation}
                      </MenuItem>
                    ))}
                  </TextField>
                  <TextField
                    size="small"
                    label="Satır notu"
                    value={l.note}
                    onChange={(e) => setLine(l.key, { note: e.target.value })}
                    disabled={!p}
                    sx={{ gridColumn: { xs: '1 / 2', md: 'auto' } }}
                    slotProps={{ htmlInput: { maxLength: 200, 'aria-label': `${i + 1}. satır notu` } }}
                  />
                  <IconButton size="small" aria-label={`${i + 1}. satırı sil`} disabled={lines.length === 1} onClick={() => setLines((all) => all.filter((x) => x.key !== l.key))} sx={{ mt: 0.25, justifySelf: 'start' }}>
                    <DeleteOutlineIcon fontSize="small" />
                  </IconButton>
                </Box>
              );
            })}
            <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" useFlexGap gap={1}>
              <Button size="small" startIcon={<AddIcon />} onClick={() => setLines((all) => [...all, emptyLine()])} disabled={lines.length >= 200}>
                Satır ekle
              </Button>
              <Typography variant="body2">{filled.length} ürün</Typography>
            </Stack>
            <Typography variant="caption" color="text.secondary">
              Barkodu ya da stok kodunu okutunca ürün seçilir ve yeni satır açılır.
            </Typography>
          </Stack>
        )}
        <TextField size="small" label="Not" value={note} onChange={(e) => setNote(e.target.value)} fullWidth multiline minRows={1} sx={{ mt: 2 }} slotProps={{ htmlInput: { maxLength: 500 } }} />
        <Box sx={{ mt: 2 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error ?? catalog.error ?? sources.error} />
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          {editing ? 'Değişiklikleri kaydet' : 'Talebi gönder'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Onay
// ---------------------------------------------------------------------------

function ApproveDialog({ request, onClose, onDone }: { request: RequestDetail; onClose(): void; onDone(): void }) {
  const narrow = useNarrow();
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(request.lines.map((l) => [l.id, qtyInput(l.quantity)])));
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const approve = useAccountMutation((api, body: ApproveBody) => requestApi.approve(api, request.id, body), REQUEST_INVALIDATE);
  const submit = () => {
    const lines: { lineId: string; approvedQuantity: number }[] = [];
    let changed = false;
    for (const l of request.lines) {
      const q = parseQty(values[l.id] ?? '');
      if (q === null || q < 0) return setError(`${l.productName}: onaylanan miktarı sıfır ya da daha büyük bir sayı olarak girin.`);
      if (q > l.quantity) return setError(`${l.productName}: onaylanan miktar istenenden fazla olamaz.`);
      if (q !== l.quantity) changed = true;
      lines.push({ lineId: l.id, approvedQuantity: q });
    }
    if (lines.every((l) => l.approvedQuantity === 0)) return setError('En az bir satırda sıfırdan büyük miktar onaylayın; hiçbir şey gönderilmeyecekse talebi reddedin.');
    setError(null);
    approve.mutate({ ...(changed ? { lines } : {}), ...(note.trim() ? { note: note.trim() } : {}) }, { onSuccess: onDone });
  };
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth fullScreen={narrow}>
      <DialogTitle>Talebi onayla: {request.documentNo}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Her satırda gönderebileceğiniz miktarı girin. Sıfır yazılan satır gönderilmez. Mevcut, {request.supplyWarehouseName} deposundaki stoktur.
        </Typography>
        <Stack spacing={1.5} role="group" aria-label="Onaylanacak miktarlar">
          {request.lines.map((l) => {
            const q = parseQty(values[l.id] ?? '');
            return (
              <Box key={l.id} sx={{ display: 'grid', gap: 1, alignItems: 'center', gridTemplateColumns: { xs: '1fr', sm: 'minmax(160px, 2fr) 140px minmax(120px, 1fr)' } }}>
                <Box>
                  <Typography variant="body2">{l.productName}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    İstenen {fmtQty(l.quantity)} {l.unit}
                    {l.note ? ` · ${l.note}` : ''}
                  </Typography>
                </Box>
                <QtyField
                  label="Onaylanan"
                  value={values[l.id] ?? ''}
                  onChange={(v) => setValues((all) => ({ ...all, [l.id]: v }))}
                  unit={l.unit}
                  error={q === null || q > l.quantity}
                  slotProps={{ htmlInput: { 'aria-label': `${l.productName} onaylanan miktar` } }}
                />
                <Typography variant="body2" color={l.available > 0 ? 'text.secondary' : 'warning.main'}>
                  Mevcut: {fmtQty(l.available)} {l.stockUnit}
                </Typography>
              </Box>
            );
          })}
        </Stack>
        <TextField size="small" label="Onay notu" value={note} onChange={(e) => setNote(e.target.value)} fullWidth sx={{ mt: 2 }} slotProps={{ htmlInput: { maxLength: 300 } }} />
        <Box sx={{ mt: 2 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={approve.error} />
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" onClick={submit} disabled={approve.isPending}>
          Onayla
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Sevk
// ---------------------------------------------------------------------------

function isShortage(e: unknown) {
  return e instanceof ApiError && (e.code === 'INSUFFICIENT_STOCK' || e.status === 409);
}

function ShipDialog({ ids, labels, lines, onClose, onDone }: { ids: string[]; labels: string[]; lines?: RequestDetail['lines']; onClose(): void; onDone(): void }) {
  const narrow = useNarrow();
  const [transferDate, setTransferDate] = useState(todayKey());
  // Kısmi sevk: satır başına şimdi gönderilecek miktar; boş = kalanın tamamı.
  // Tek talepte satırlar verilir; çoklu seçimde istenirse ayrıntılar yüklenir.
  const [perLine, setPerLine] = useState(false);
  const details = useProductRequestDetails(lines ? [] : ids, perLine);
  const loaded = details.flatMap((d) => (d.data ? d.data.lines.map((l) => ({ ...l, doc: d.data!.documentNo })) : []));
  const open = (lines ? lines.map((l) => ({ ...l, doc: '' })) : perLine ? loaded : []).filter((l) => (l.remaining ?? 0) > 0);
  const [qty, setQty] = useState<Record<string, string>>({});
  const partialLines = open
    .filter((l) => qty[l.id] !== undefined && qty[l.id] !== '')
    .map((l) => ({ lineId: l.id, quantity: parseQty(qty[l.id]) ?? 0 }));
  const overflow = open.some((l) => {
    const v = qty[l.id];
    if (v === undefined || v === '') return false;
    const n = parseQty(v);
    return n === null || n < 0 || n > (l.remaining ?? 0);
  });
  const [note, setNote] = useState('');
  const [result, setResult] = useState<ShipResult | null>(null);
  const ship = useAccountMutation((api, body: ShipBody) => requestApi.ship(api, body), REQUEST_INVALIDATE);
  const run = (force: boolean) =>
    ship.mutate(
      { ids, transferDate, ...(note.trim() ? { note: note.trim() } : {}), ...(force ? { force: true } : {}), ...(partialLines.length ? { lines: partialLines } : {}) },
      {
        onSuccess: (r) => {
          setResult(r);
          onDone();
        },
      },
    );
  const shortage = isShortage(ship.error) ? (ship.error as ApiError).message : null;
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth fullScreen={narrow}>
      <DialogTitle>{result ? 'Sevk edildi' : `${ids.length} talebi sevk et`}</DialogTitle>
      <DialogContent>
        {result ? (
          <Stack spacing={1.5} aria-label="Oluşan transferler">
            <Alert severity="success">
              {result.transfers.length} transfer oluştu. Hedef depo teslim alınca stok girişi yapılır.
            </Alert>
            {result.transfers.map((t) => (
              <Box key={t.transferId}>
                <Link component={RouterLink} to={`${STOCK2_PATHS.transfers}?ara=${encodeURIComponent(t.transferNo)}`}>
                  {t.transferNo}
                </Link>
                <Typography variant="body2" color="text.secondary">
                  Talepler: {t.requests.map((r) => (r.partial ? `${r.documentNo} (kısmen; kalan sonra)` : r.documentNo)).join(', ')}
                </Typography>
              </Box>
            ))}
          </Stack>
        ) : (
          <Stack spacing={2} sx={{ mt: 0.5 }}>
            <Typography variant="body2" color="text.secondary">
              {labels.join(', ')}. Aynı tedarik deposundan aynı depoya gidenler tek transferde birleşir; onaylanan miktarlar gönderilir.
            </Typography>
            {!lines && !result && (
              <FormControlLabel control={<Checkbox checked={perLine} onChange={(e) => setPerLine(e.target.checked)} />} label="Satır satır miktar gir (kısmi sevk)" />
            )}
            {perLine && details.some((d) => d.isPending) && <Loading label="Talep satırları yükleniyor" />}
            {open.length > 0 && (
              <Stack spacing={1} aria-label="Sevk miktarları">
                <Typography variant="subtitle2">Şimdi gönderilecek miktar</Typography>
                <Typography variant="caption" color="text.secondary">
                  Boş bırakılan satırın kalanının tamamı gider. Eksik gönderilen satır için talep "kısmen sevk edildi" olur; kalan sonra gönderilir.
                </Typography>
                {open.map((l) => (
                  <Stack key={l.id} direction="row" spacing={1} alignItems="center">
                    <Typography variant="body2" sx={{ flex: 1 }}>
                      {l.doc ? `${l.doc} · ` : ''}
                      {l.productName}
                      <Typography component="span" variant="caption" color="text.secondary">
                        {' '}
                        · kalan {fmtQty(l.remaining ?? 0)} {l.unit}
                      </Typography>
                    </Typography>
                    <TextField
                      size="small"
                      sx={{ width: 120 }}
                      value={qty[l.id] ?? ''}
                      placeholder={fmtQty(l.remaining ?? 0)}
                      onChange={(e) => setQty({ ...qty, [l.id]: e.target.value })}
                      slotProps={{ htmlInput: { inputMode: 'decimal', 'aria-label': `${l.productName} sevk miktarı` } }}
                    />
                  </Stack>
                ))}
                {overflow && <Alert severity="error">Sevk miktarı 0 ile kalan arasında olmalı.</Alert>}
              </Stack>
            )}
            <DayField label="Transfer günü" value={transferDate} onChange={setTransferDate} max={todayKey()} required fullWidth />
            <TextField size="small" label="Not" value={note} onChange={(e) => setNote(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 500 } }} />
            {shortage ? (
              <Alert
                severity="warning"
                action={
                  <Button color="inherit" size="small" disabled={ship.isPending} onClick={() => run(true)}>
                    Yine de gönder
                  </Button>
                }
              >
                {shortage} Tedarik deposunda kayıtlı stok yetersiz görünüyor. Ürün gerçekten gönderiliyorsa yine de sevk edebilirsiniz; bakiye eksiye düşer ve sayımla düzeltilir.
              </Alert>
            ) : (
              <ErrorAlert error={ship.error} />
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{result ? 'Kapat' : 'Vazgeç'}</Button>
        {!result && (
          <Button variant="contained" startIcon={<LocalShippingOutlinedIcon />} onClick={() => run(false)} disabled={ship.isPending || !transferDate || overflow}>
            Sevk et
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Basit onay penceresi
// ---------------------------------------------------------------------------

function ConfirmDialog(props: { title: string; text: string; confirmLabel: string; withNote?: boolean; busy?: boolean; error?: unknown; danger?: boolean; onConfirm(note: string): void; onClose(): void }) {
  const [note, setNote] = useState('');
  return (
    <Dialog open onClose={props.onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{props.title}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <Typography variant="body2" color="text.secondary">
            {props.text}
          </Typography>
          {props.withNote && <TextField size="small" label="Not (isteğe bağlı)" value={note} onChange={(e) => setNote(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 300 } }} />}
          <ErrorAlert error={props.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose}>Vazgeç</Button>
        <Button variant="contained" color={props.danger ? 'error' : 'primary'} disabled={props.busy} onClick={() => props.onConfirm(note.trim())}>
          {props.confirmLabel}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Ayrıntı
// ---------------------------------------------------------------------------

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Box>
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
      <Typography component="div" variant="body2">
        {children}
      </Typography>
    </Box>
  );
}

function DetailLines({ r }: { r: RequestDetail }) {
  const narrow = useNarrow();
  if (narrow) {
    return (
      <Stack spacing={1} role="list" aria-label="Talep satırları">
        {r.lines.map((l) => (
          <Card key={l.id} variant="outlined" role="listitem" sx={{ p: 1.5 }}>
            <Typography variant="body2" fontWeight={600}>
              {l.productName}
            </Typography>
            <Typography variant="caption" color="text.secondary" display="block">
              {l.productCode}
            </Typography>
            <Stack direction="row" spacing={2} useFlexGap flexWrap="wrap" sx={{ mt: 0.5 }}>
              <Typography variant="body2">İstenen {fmtQty(l.quantity)} {l.unit}</Typography>
              <Typography variant="body2">Onaylanan {l.approvedQuantity === null ? '–' : `${fmtQty(l.approvedQuantity)} ${l.unit}`}</Typography>
              {(l.shippedQuantity ?? 0) > 0 && (
                <Typography variant="body2">
                  Sevk edilen {fmtQty(l.shippedQuantity ?? 0)} {l.unit}
                </Typography>
              )}
              <Typography variant="body2" color="text.secondary">
                Mevcut {fmtQty(l.available)} {l.stockUnit}
              </Typography>
            </Stack>
            {l.note && (
              <Typography variant="caption" color="text.secondary">
                Not: {l.note}
              </Typography>
            )}
          </Card>
        ))}
      </Stack>
    );
  }
  return (
    <TableContainer component={Card} variant="outlined">
      <Table size="small" aria-label="Talep satırları">
        <TableHead>
          <TableRow>
            <TableCell>Ürün</TableCell>
            <TableCell align="right">İstenen</TableCell>
            <TableCell align="right">Onaylanan</TableCell>
            <TableCell align="right">Mevcut</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {r.lines.map((l) => (
            <TableRow key={l.id}>
              <TableCell>
                {l.productName}
                <Typography variant="caption" color="text.secondary" display="block">
                  {l.productCode}
                  {l.note ? ` · ${l.note}` : ''}
                </Typography>
              </TableCell>
              <TableCell align="right" sx={numCell}>
                {fmtQty(l.quantity)} {l.unit}
              </TableCell>
              <TableCell align="right" sx={numCell}>
                {l.approvedQuantity === null ? '–' : `${fmtQty(l.approvedQuantity)} ${l.unit}`}
                {(l.shippedQuantity ?? 0) > 0 && (
                  <Typography variant="caption" color="text.secondary" display="block">
                    sevk {fmtQty(l.shippedQuantity ?? 0)}
                  </Typography>
                )}
              </TableCell>
              <TableCell align="right" sx={{ ...numCell, color: l.available > 0 ? undefined : 'warning.main' }}>
                {fmtQty(l.available)} {l.stockUnit}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

type Action = 'edit' | 'approve' | 'reject' | 'cancel' | 'revert' | 'ship' | null;

function RequestDetailDialog({ id, scope, onClose, onOpen }: { id: string; scope: StockScope; onClose(): void; onOpen(id: string): void }) {
  const narrow = useNarrow();
  const query = useProductRequest(id);
  const r = query.data;
  const [action, setAction] = useState<Action>(null);
  const act = useAccountMutation((api, v: { kind: 'reject' | 'cancel' | 'revert'; text?: string }) => {
    if (v.kind === 'reject') return requestApi.reject(api, id, v.text ?? '');
    if (v.kind === 'cancel') return requestApi.cancel(api, id, v.text);
    return requestApi.revert(api, id);
  }, REQUEST_INVALIDATE);
  const close = () => {
    act.reset();
    setAction(null);
  };

  if (action === 'edit' && r) return <RequestDialog scope={scope} editing={r} onClose={() => setAction(null)} />;
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth fullScreen={narrow}>
      <DialogTitle>{r ? `Ürün talebi ${r.documentNo}` : 'Ürün talebi'}</DialogTitle>
      <DialogContent>
        {query.isPending && <Loading label="Talep yükleniyor" />}
        <ErrorAlert error={query.error} />
        {r && (
          <Stack spacing={2}>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              <RequestStatusChip status={r.status} label={r.statusLabel} />
              <Typography variant="body2" color="text.secondary">
                {fmtDateTime(r.createdAt)} · {r.requestedByName}
              </Typography>
            </Stack>
            <Grid container spacing={2}>
              <Grid size={{ xs: 12, sm: 6 }}>
                <Field label="Talep eden">{sideText(r)}</Field>
              </Grid>
              <Grid size={{ xs: 12, sm: 6 }}>
                <Field label="Tedarik eden">{supplyText(r)}</Field>
              </Grid>
              <Grid size={{ xs: 6, sm: 3 }}>
                <Field label="İstenen tarih">{r.neededDate ? fmtDate(r.neededDate) : '–'}</Field>
              </Grid>
              <Grid size={{ xs: 6, sm: 3 }}>
                <Field label="Satır">{r.lineCount}</Field>
              </Grid>
              {r.transfer && (
                <Grid size={{ xs: 12, sm: 6 }}>
                  <Field label="Transfer">
                    <TransferLink transfer={r.transfer} />
                  </Field>
                </Grid>
              )}
            </Grid>
            {r.note && (
              <Typography variant="body2" color="text.secondary">
                Not: {r.note}
              </Typography>
            )}
            {r.decidedAt && (
              <Alert severity={r.status === 'REJECTED' ? 'warning' : 'info'}>
                {r.decidedByName} {fmtDateTime(r.decidedAt)} {r.status === 'REJECTED' ? 'reddetti' : r.status === 'CANCELLED' ? 'geri çekti' : 'karar verdi'}.
                {r.decisionNote ? ` ${r.status === 'REJECTED' ? 'Gerekçe' : 'Not'}: ${r.decisionNote}` : ''}
              </Alert>
            )}
            {r.mergedIntoId && (
              <Alert severity="info" action={<Button color="inherit" size="small" onClick={() => onOpen(r.mergedIntoId!)}>Aç</Button>}>
                Bu talep başka bir talepte birleştirildi.
              </Alert>
            )}
            <DetailLines r={r} />
            {r.merged.length > 0 && (
              <>
                <Divider />
                <Typography variant="subtitle2">Birleşen talepler</Typography>
                <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
                  {r.merged.map((m) => (
                    <Chip key={m.id} size="small" label={m.documentNo} onClick={() => onOpen(m.id)} aria-label={`Birleşen talep ${m.documentNo}`} />
                  ))}
                </Stack>
              </>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
        <Button onClick={onClose}>Kapat</Button>
        {r?.can.edit && <Button onClick={() => setAction('edit')}>Düzelt</Button>}
        {r?.can.cancel && (
          <Button color="error" onClick={() => setAction('cancel')}>
            Geri çek
          </Button>
        )}
        {r?.can.revert && <Button onClick={() => setAction('revert')}>Kararı geri al</Button>}
        {r?.can.reject && (
          <Button color="error" onClick={() => setAction('reject')}>
            Reddet
          </Button>
        )}
        {r?.can.approve && (
          <Button variant="contained" onClick={() => setAction('approve')}>
            Onayla
          </Button>
        )}
        {r?.can.ship && (
          <Button variant="contained" startIcon={<LocalShippingOutlinedIcon />} onClick={() => setAction('ship')}>
            Sevk et
          </Button>
        )}
      </DialogActions>
      {r && action === 'approve' && <ApproveDialog request={r} onClose={() => setAction(null)} onDone={() => setAction(null)} />}
      {r && action === 'ship' && <ShipDialog ids={[r.id]} labels={[r.documentNo]} lines={r.lines} onClose={() => setAction(null)} onDone={() => undefined} />}
      {r && action === 'reject' && (
        <ReasonDialog
          title="Talebi reddet"
          text="Talep eden tarafa gerekçe gösterilir. Kararı sonradan geri alabilirsiniz."
          confirmLabel="Reddet"
          minLength={5}
          busy={act.isPending}
          error={act.error}
          onConfirm={(reason) => act.mutate({ kind: 'reject', text: reason }, { onSuccess: close })}
          onClose={close}
        />
      )}
      {r && action === 'cancel' && (
        <ConfirmDialog
          title="Talebi geri çek"
          text="Talep tedarik eden tarafın listesinden düşer. Geri çekilen talep yeniden açılmaz; gerekirse yeni talep açın."
          confirmLabel="Geri çek"
          withNote
          danger
          busy={act.isPending}
          error={act.error}
          onConfirm={(note) => act.mutate({ kind: 'cancel', text: note || undefined }, { onSuccess: close })}
          onClose={close}
        />
      )}
      {r && action === 'revert' && (
        <ConfirmDialog
          title="Kararı geri al"
          text="Onay ya da ret kaldırılır, talep yeniden onay bekler."
          confirmLabel="Kararı geri al"
          busy={act.isPending}
          error={act.error}
          onConfirm={() => act.mutate({ kind: 'revert' }, { onSuccess: close })}
          onClose={close}
        />
      )}
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Talepler sekmesi
// ---------------------------------------------------------------------------

/** Liste süzgeçleri adreste tutulur. */
function useRequestFilter(scope: StockScope) {
  const { range, setRange, error: rangeError, today } = useUrlRange('last30');
  const [direction, setDirection] = useUrlParam('yon');
  const [status, setStatus] = useUrlParam('durum');
  const [q, setQ] = useUrlParam('ara');
  const filter = { branchId: scope.branchId, direction, status, q, from: range.from, to: range.to };
  return { filter, range, setRange, rangeError, today, direction, setDirection, status, setStatus, q, setQ };
}

function RequestsTab({ scope, selected, setSelected, onOpen, onAdd }: { scope: StockScope; selected: Set<string>; setSelected(s: Set<string>): void; onOpen(id: string): void; onAdd(): void }) {
  const narrow = useNarrow();
  const { filter, range, setRange, rangeError, today, direction, setDirection, status, setStatus, q, setQ } = useRequestFilter(scope);
  const [shipping, setShipping] = useState(false);
  const [merging, setMerging] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const list = useProductRequests(filter);
  const data = list.data;
  const items = useMemo(() => data?.items ?? [], [data]);
  const visibleSelected = items.filter((r) => selected.has(r.id));
  const hiddenSelected = selected.size - visibleSelected.length;
  const shipIds = shippableIds(items, selected);
  const merge = mergeable(items, selected);
  const mergeRun = useAccountMutation((api, ids: string[]) => requestApi.merge(api, ids), REQUEST_INVALIDATE);
  const toggle = (id: string, on: boolean) => {
    const next = new Set(selected);
    if (on) next.add(id);
    else next.delete(id);
    setSelected(next);
  };
  const allOn = items.length > 0 && items.every((r) => selected.has(r.id));
  const selectable = (r: RequestView) => ((r.status === 'APPROVED' || r.status === 'PARTIAL') && r.can.ship) || (r.status === 'PENDING' && r.can.merge);

  return (
    <>
      <Filters>
        <BranchSelect branches={scope.branches} value={scope.branchId} onChange={scope.setBranchId} allLabel="Bütün şubeler" />
        <TextField select size="small" label="Yön" value={direction} onChange={(e) => setDirection(e.target.value)} sx={{ minWidth: 170 }}>
          <MenuItem value="">Tümü</MenuItem>
          <MenuItem value="IN">Benim taleplerim</MenuItem>
          <MenuItem value="OUT">Bana gelenler</MenuItem>
        </TextField>
        <TextField select size="small" label="Durum" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 160 }}>
          <MenuItem value="">Tümü</MenuItem>
          {(Object.keys(REQUEST_STATUS_LABEL) as RequestStatus[]).map((k) => (
            <MenuItem key={k} value={k}>
              {REQUEST_STATUS_LABEL[k]}
            </MenuItem>
          ))}
        </TextField>
        <SearchField value={q} onChange={setQ} placeholder="Belge no, depo ya da ürün" />
        <RangeFields range={range} onRange={setRange} today={today} />
      </Filters>
      {rangeError && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {rangeError}
        </Alert>
      )}
      {notice && (
        <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}
      {list.isPending && <Loading label="Talepler yükleniyor" />}
      <ErrorAlert error={list.error ?? scope.list.error} />
      {data && (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label="Talep" value={data.total.count} />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label="Onay bekleyen" value={data.total.pending} />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label="Sevk bekleyen" value={data.total.approved} />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label="Sevk edilen" value={data.total.shipped} />
            </Grid>
          </Grid>
          <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} gap={1} sx={{ mb: 1 }} role="toolbar" aria-label="Seçili talepler">
            <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
              <Typography variant="body2" color="text.secondary">
                {selected.size ? `${selected.size} talep seçili` : 'Toplu işlem için talepleri seçin'}
              </Typography>
              <Button size="small" variant="contained" startIcon={<LocalShippingOutlinedIcon />} disabled={shipIds.length === 0} onClick={() => setShipping(true)}>
                Sevk et{shipIds.length ? ` (${shipIds.length})` : ''}
              </Button>
              <Button size="small" variant="outlined" startIcon={<CallMergeIcon />} disabled={merge.ids.length < 2} onClick={() => setMerging(true)} title={merge.reason ?? undefined}>
                Birleştir{merge.ids.length ? ` (${merge.ids.length})` : ''}
              </Button>
              {selected.size > 0 && (
                <Button size="small" onClick={() => setSelected(new Set())}>
                  Seçimi temizle
                </Button>
              )}
            </Stack>
            <ExportButtons path={requestPaths.export(filter)} name="urun-talepleri" disabled={items.length === 0} />
          </Stack>
          {hiddenSelected > 0 && (
            <Alert severity="info" sx={{ mb: 1 }}>
              Seçili {hiddenSelected} talep bu süzgeçlerle listede görünmüyor; toplu işleme yalnız görünenler girer.
            </Alert>
          )}
          {items.length === 0 ? (
            <EmptyState
              title="Bu aralıkta ürün talebi yok"
              text={data.canCreate ? 'Başka bir depodan ürün istemek için yeni talep açın.' : 'Süzgeçleri ya da tarih aralığını değiştirin.'}
              action={
                data.canCreate && (
                  <Button variant="contained" onClick={onAdd}>
                    Yeni talep
                  </Button>
                )
              }
            />
          ) : narrow ? (
            <Stack spacing={1} role="list" aria-label="Ürün talepleri">
              {items.map((r) => (
                <Card key={r.id} variant="outlined" role="listitem">
                  <Stack direction="row" alignItems="flex-start">
                    <Checkbox
                      checked={selected.has(r.id)}
                      disabled={!selectable(r)}
                      onChange={(e) => toggle(r.id, e.target.checked)}
                      slotProps={{ input: { 'aria-label': `${r.documentNo} seç` } }}
                    />
                    <CardActionArea onClick={() => onOpen(r.id)} sx={{ p: 1.25, pl: 0 }} aria-label={`${r.documentNo} ayrıntısı`}>
                      <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1}>
                        <Typography variant="body2" fontWeight={600}>
                          {r.documentNo}
                        </Typography>
                        <RequestStatusChip status={r.status} label={r.statusLabel} />
                      </Stack>
                      <Typography variant="body2">
                        {r.branchName} · {r.warehouseName} ← {r.supplyBranchName} · {r.supplyWarehouseName}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {fmtDate(r.createdAt.slice(0, 10))} · {r.lineCount} ürün
                        {r.neededDate ? ` · istenen ${fmtDate(r.neededDate)}` : ''}
                        {r.transfer ? ` · ${r.transfer.documentNo}` : ''}
                      </Typography>
                    </CardActionArea>
                  </Stack>
                </Card>
              ))}
            </Stack>
          ) : (
            <TableContainer component={Card}>
              <Table size="small" aria-label="Ürün talepleri">
                <TableHead>
                  <TableRow>
                    <TableCell padding="checkbox">
                      <Checkbox
                        checked={allOn}
                        indeterminate={!allOn && visibleSelected.length > 0}
                        onChange={(e) => setSelected(new Set(e.target.checked ? items.filter(selectable).map((r) => r.id) : []))}
                        slotProps={{ input: { 'aria-label': 'Tümünü seç' } }}
                      />
                    </TableCell>
                    <TableCell>Gün</TableCell>
                    <TableCell>Belge</TableCell>
                    <TableCell>Talep eden</TableCell>
                    <TableCell>Tedarik eden</TableCell>
                    <TableCell>İstenen tarih</TableCell>
                    <TableCell align="right">Ürün</TableCell>
                    <TableCell>Durum</TableCell>
                    <TableCell>Transfer</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {items.map((r) => (
                    <TableRow key={r.id} hover selected={selected.has(r.id)} sx={{ cursor: 'pointer' }} onClick={() => onOpen(r.id)}>
                      <TableCell padding="checkbox" onClick={(e) => e.stopPropagation()}>
                        <Checkbox
                          checked={selected.has(r.id)}
                          disabled={!selectable(r)}
                          onChange={(e) => toggle(r.id, e.target.checked)}
                          slotProps={{ input: { 'aria-label': `${r.documentNo} seç` } }}
                        />
                      </TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(r.createdAt.slice(0, 10))}</TableCell>
                      <TableCell>
                        {r.documentNo}
                        <Typography variant="caption" color="text.secondary" display="block">
                          {r.requestedByName}
                        </Typography>
                      </TableCell>
                      <TableCell>{sideText(r)}</TableCell>
                      <TableCell>{supplyText(r)}</TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.neededDate ? fmtDate(r.neededDate) : '–'}</TableCell>
                      <TableCell align="right" sx={numCell}>
                        {r.lineCount}
                      </TableCell>
                      <TableCell>
                        <RequestStatusChip status={r.status} label={r.statusLabel} />
                      </TableCell>
                      <TableCell onClick={(e) => e.stopPropagation()}>{r.transfer ? <TransferLink transfer={r.transfer} /> : '–'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </>
      )}
      {shipping && (
        <ShipDialog
          ids={shipIds}
          labels={items.filter((r) => shipIds.includes(r.id)).map((r) => r.documentNo)}
          onClose={() => setShipping(false)}
          onDone={() => setSelected(new Set())}
        />
      )}
      {merging && (
        <ConfirmDialog
          title="Talepleri birleştir"
          text={`${merge.ids.length} talep en eski talepte tek belgede birleşir; aynı ürünün miktarları toplanır. Birleşen talepler listede "birleşti" olarak kalır.`}
          confirmLabel="Birleştir"
          busy={mergeRun.isPending}
          error={mergeRun.error}
          onConfirm={() =>
            mergeRun.mutate(merge.ids, {
              onSuccess: (r) => {
                setMerging(false);
                setSelected(new Set());
                setNotice(`Talepler ${r.documentNo} numaralı talepte birleşti.`);
              },
            })
          }
          onClose={() => {
            mergeRun.reset();
            setMerging(false);
          }}
        />
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Eksikten satın alma siparişi
// ---------------------------------------------------------------------------

function DemandOrderDialog({ warehouseId, items, suppliers, onClose }: { warehouseId: string; items: PendingDemand[]; suppliers: PurchaseSupplier[]; onClose(): void }) {
  const narrow = useNarrow();
  const active = suppliers;
  const [rows, setRows] = useState(() => items.map((d) => ({ d, on: true, supplierId: d.lastSupplierId && active.some((s) => s.id === d.lastSupplierId) ? d.lastSupplierId : '', qty: String(d.shortage) })));
  const [done, setDone] = useState<{ id: string; no: string }[] | null>(null);
  const create = useAccountMutation(
    (api, body: { warehouseId: string; requestIds: string[]; lines: { productId: string; supplierId: string; quantity: number }[] }) =>
      api.post<{ orders: { id: string; no: string }[] }>('/purchasing/orders/from-stock-requests', body),
    [...REQUEST_INVALIDATE, ...PURCHASE_INVALIDATE],
  );
  const picked = rows.filter((r) => r.on);
  const invalid = picked.some((r) => !r.supplierId || !((parseQty(r.qty) ?? 0) > 0));
  const submit = () =>
    create.mutate(
      {
        warehouseId,
        requestIds: [...new Set(picked.flatMap((r) => r.d.requestIds))],
        lines: picked.map((r) => ({ productId: r.d.productId, supplierId: r.supplierId, quantity: parseQty(r.qty) ?? 0 })),
      },
      { onSuccess: (r) => setDone(r.orders) },
    );
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth fullScreen={narrow}>
      <DialogTitle>Eksikten satın alma siparişi</DialogTitle>
      <DialogContent>
        {done ? (
          <Stack spacing={1}>
            <Alert severity="success">{done.length} taslak sipariş açıldı. Onaylayıp tedarikçiye Satın alma sayfasından gönderin.</Alert>
            {done.map((o) => (
              <Link key={o.id} component={RouterLink} to={`${PURCHASING_PATH}?sekme=siparisler&siparis=${o.id}`}>
                {o.no}
              </Link>
            ))}
          </Stack>
        ) : (
          <Stack spacing={1.5} sx={{ mt: 0.5 }}>
            <Typography variant="body2" color="text.secondary">
              Tedarik deposundaki eksik, tedarikçi başına taslak siparişe dönüşür; notuna talep numaraları yazılır. Tedarikçi, ürünün son alındığı yerden önerilir.
            </Typography>
            {rows.map((r, i) => (
              <Stack key={r.d.productId} direction={narrow ? 'column' : 'row'} spacing={1} alignItems={narrow ? 'stretch' : 'center'}>
                <FormControlLabel
                  sx={{ flex: 1 }}
                  control={<Checkbox checked={r.on} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)))} />}
                  label={`${r.d.productName} · eksik ${fmtQty(r.d.shortage)} ${r.d.unit}`}
                />
                <TextField
                  select
                  size="small"
                  label="Tedarikçi"
                  sx={{ minWidth: 200 }}
                  value={r.supplierId}
                  disabled={!r.on}
                  onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, supplierId: e.target.value } : x)))}
                  slotProps={{ htmlInput: { 'aria-label': `${r.d.productName} tedarikçisi` } }}
                >
                  {active.map((s) => (
                    <MenuItem key={s.id} value={s.id}>
                      {s.name}
                    </MenuItem>
                  ))}
                </TextField>
                <TextField
                  size="small"
                  label={`Miktar (${r.d.unit})`}
                  sx={{ width: 130 }}
                  value={r.qty}
                  disabled={!r.on}
                  onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))}
                  slotProps={{ htmlInput: { inputMode: 'decimal' } }}
                />
              </Stack>
            ))}
            {invalid && <Alert severity="info">Seçili her satıra tedarikçi ve sıfırdan büyük miktar girin.</Alert>}
            <ErrorAlert error={create.error} />
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{done ? 'Kapat' : 'Vazgeç'}</Button>
        {!done && (
          <Button variant="contained" onClick={submit} disabled={create.isPending || picked.length === 0 || invalid}>
            Sipariş aç
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Bekleyen talepler sekmesi
// ---------------------------------------------------------------------------

function DemandsTab({ scope, onPick }: { scope: StockScope; onPick(d: PendingDemand): void }) {
  const narrow = useNarrow();
  const [supplyId, setSupplyId] = useUrlParam('tedarik');
  const [pendingRaw, setPendingRaw] = useUrlParam('bekleyen', '1');
  const [onlyShort, setOnlyShort] = useState(false);
  const warehouses = scope.warehouses.filter((w) => !scope.branchId || w.branchId === scope.branchId);
  const validSupply = warehouses.some((w) => w.id === supplyId) ? supplyId : '';
  const includePending = pendingRaw === '1';
  const filter = { supplyWarehouseId: validSupply || undefined, branchId: scope.branchId || undefined, includePending };
  const list = usePendingDemands(filter);
  const data = list.data;
  const items = (data?.items ?? []).filter((d) => !onlyShort || d.shortage > 0);
  const shortItems = (data?.items ?? []).filter((d) => d.shortage > 0 && d.supplyWarehouseId === validSupply);
  const [ordering, setOrdering] = useState(false);
  const meta = usePurchasingMeta();
  const canOrder = !!meta.data?.can.manage;

  return (
    <>
      <Filters>
        <BranchSelect branches={scope.branches} value={scope.branchId} onChange={scope.setBranchId} allLabel="Bütün şubeler" />
        <WarehouseSelect label="Tedarik deposu" warehouses={warehouses} value={validSupply} onChange={setSupplyId} allLabel="Bütün depolar" />
        <FormControlLabel control={<Checkbox checked={includePending} onChange={(e) => setPendingRaw(e.target.checked ? '1' : '0')} />} label="Onay bekleyenleri de say" />
        <FormControlLabel control={<Checkbox checked={onlyShort} onChange={(e) => setOnlyShort(e.target.checked)} />} label="Yalnız eksik olanlar" />
      </Filters>
      {list.isPending && <Loading label="Bekleyen talepler yükleniyor" />}
      <ErrorAlert error={list.error} />
      {data && (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 4 }}>
              <StatTile label="Ürün" value={data.total.products} />
            </Grid>
            <Grid size={{ xs: 4 }}>
              <StatTile label="Eksik ürün" value={data.total.short} />
            </Grid>
            <Grid size={{ xs: 4 }}>
              <StatTile label="Talep" value={data.total.requests} />
            </Grid>
          </Grid>
          <Stack direction="row" justifyContent="flex-end" spacing={1} sx={{ mb: 1 }}>
            {canOrder && (
              <Button size="small" variant="outlined" disabled={!validSupply || shortItems.length === 0} onClick={() => setOrdering(true)} title={validSupply ? undefined : 'Önce tedarik deposunu seçin'}>
                Eksikten satın alma siparişi
              </Button>
            )}
            <ExportButtons path={requestPaths.demandsExport(filter)} name="bekleyen-talepler" disabled={data.items.length === 0} />
          </Stack>
          {items.length === 0 ? (
            <EmptyState title="Bekleyen talep yok" text={onlyShort ? 'Eksik kalan ürün yok; bütün talepler mevcut stokla karşılanabiliyor.' : 'Size gelen onaylı ya da onay bekleyen talep olduğunda burada ürün bazında toplanır.'} />
          ) : narrow ? (
            <Stack spacing={1} role="list" aria-label="Bekleyen talepler">
              {items.map((d) => (
                <Card
                  key={`${d.supplyWarehouseId}:${d.productId}`}
                  variant="outlined"
                  role="listitem"
                  data-short={d.shortage > 0 ? 'true' : undefined}
                  sx={{ p: 1.5, borderColor: d.shortage > 0 ? 'error.main' : undefined }}
                >
                  <Stack direction="row" justifyContent="space-between" gap={1}>
                    <Typography variant="body2" fontWeight={600}>
                      {d.productName}
                    </Typography>
                    {d.shortage > 0 && <Chip size="small" color="error" label={`Eksik ${fmtQty(d.shortage)} ${d.unit}`} />}
                  </Stack>
                  <Typography variant="caption" color="text.secondary" display="block">
                    {d.supplyWarehouseName} · {d.branches.join(', ')}
                  </Typography>
                  <Typography variant="body2" sx={{ mt: 0.5 }}>
                    İstenen {fmtQty(d.quantity)} · mevcut {fmtQty(d.available)} {d.unit}
                  </Typography>
                  <Button size="small" sx={{ mt: 0.5, px: 0 }} onClick={() => onPick(d)} aria-label={`${d.productName}: ${d.requestCount} talebi seç`}>
                    {d.requestCount} talebi seç
                  </Button>
                </Card>
              ))}
            </Stack>
          ) : (
            <TableContainer component={Card}>
              <Table size="small" aria-label="Bekleyen talepler">
                <TableHead>
                  <TableRow>
                    <TableCell>Ürün</TableCell>
                    <TableCell>Tedarik deposu</TableCell>
                    <TableCell align="right">İstenen</TableCell>
                    <TableCell align="right">Onaylı</TableCell>
                    <TableCell align="right">Onay bekleyen</TableCell>
                    <TableCell align="right">Mevcut</TableCell>
                    <TableCell align="right">Eksik</TableCell>
                    <TableCell>Şubeler</TableCell>
                    <TableCell>İlk istenen</TableCell>
                    <TableCell />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {items.map((d) => {
                    const short = d.shortage > 0;
                    return (
                      <TableRow key={`${d.supplyWarehouseId}:${d.productId}`} data-short={short ? 'true' : undefined} sx={short ? { bgcolor: (t) => `${t.palette.error.main}14` } : undefined}>
                        <TableCell>
                          {d.productName}
                          <Typography variant="caption" color="text.secondary" display="block">
                            {d.productCode}
                          </Typography>
                        </TableCell>
                        <TableCell>{d.supplyWarehouseName}</TableCell>
                        <TableCell align="right" sx={numCell}>
                          {fmtQty(d.quantity)} {d.unit}
                        </TableCell>
                        <TableCell align="right" sx={numCell}>
                          {fmtQty(d.approved)}
                        </TableCell>
                        <TableCell align="right" sx={numCell}>
                          {fmtQty(d.pending)}
                        </TableCell>
                        <TableCell align="right" sx={numCell}>
                          {fmtQty(d.available)}
                        </TableCell>
                        <TableCell align="right" sx={{ ...numCell, color: short ? 'error.main' : undefined, fontWeight: short ? 700 : undefined }}>
                          {short ? <span aria-label={`Eksik ${fmtQty(d.shortage)} ${d.unit}`}>{fmtQty(d.shortage)}</span> : '–'}
                        </TableCell>
                        <TableCell>{d.branches.join(', ')}</TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{d.neededDate ? fmtDate(d.neededDate) : '–'}</TableCell>
                        <TableCell>
                          <Button size="small" onClick={() => onPick(d)} aria-label={`${d.productName}: ${d.requestCount} talebi seç`} sx={{ whiteSpace: 'nowrap' }}>
                            {d.requestCount} talep
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableContainer>
          )}
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
            Eksik = istenen toplam − depodaki mevcut. Satırdaki düğme ilgili talepleri seçip Talepler sekmesine geçer; oradan onaylıları sevk edebilirsiniz.
          </Typography>
        </>
      )}
      {ordering && meta.data && <DemandOrderDialog warehouseId={validSupply} items={shortItems} suppliers={meta.data.suppliers} onClose={() => setOrdering(false)} />}
    </>
  );
}

// ---------------------------------------------------------------------------
// Sayfa
// ---------------------------------------------------------------------------

export default function ProductRequestsPage() {
  const scope = useStockScope();
  const [tab, setTab] = useUrlParam('sekme');
  const [, setStatus] = useUrlParam('durum');
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [created, setCreated] = useState<string | null>(null);
  // Liste sekmesiyle aynı sorgu: önbellekten gelir, ikinci istek atılmaz.
  const meta = useProductRequests(useRequestFilter(scope).filter);
  const canCreate = !!meta.data?.canCreate;
  const current = tab === 'bekleyen' ? 'bekleyen' : 'talepler';

  return (
    <>
      <PageHeader
        title="Ürün talepleri"
        subtitle="Başka depodan ürün isteyin; tedarik eden onaylar, birleştirir ve tek tıkla transfer olarak sevk eder."
        action={
          canCreate && (
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setAdding(true)}>
              Yeni talep
            </Button>
          )
        }
      />
      <Tabs value={current} onChange={(_, v: string) => setTab(v === 'talepler' ? '' : v)} sx={{ mb: 2 }} variant="scrollable" allowScrollButtonsMobile aria-label="Ürün talepleri sekmeleri">
        <Tab value="talepler" label="Talepler" />
        <Tab value="bekleyen" label="Bekleyen talepler" />
      </Tabs>
      {created && (
        <Alert severity="success" sx={{ mb: 2 }} onClose={() => setCreated(null)}>
          {created} numaralı talep gönderildi.
        </Alert>
      )}
      {current === 'talepler' ? (
        <RequestsTab scope={scope} selected={selected} setSelected={setSelected} onOpen={setOpenId} onAdd={() => setAdding(true)} />
      ) : (
        <DemandsTab
          scope={scope}
          onPick={(d) => {
            setSelected(new Set(d.requestIds));
            setStatus('');
            setTab('');
          }}
        />
      )}
      {adding && <RequestDialog scope={scope} onClose={() => setAdding(false)} onSaved={(r) => setCreated(r.documentNo)} />}
      {openId && <RequestDetailDialog key={openId} id={openId} scope={scope} onClose={() => setOpenId(null)} onOpen={setOpenId} />}
    </>
  );
}
