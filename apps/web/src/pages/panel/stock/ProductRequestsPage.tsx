/**
 * Ürün talepleri. Şube ya da depo, başka bir depodan ürün ister; tedarik eden
 * taraf satır satır onaylar (miktarı düşürebilir) ya da gerekçeyle reddeder.
 * Onay bekleyen talepler birleştirilebilir; onaylı talepler tek tıkla depo
 * transferine dönüşür (aynı yöndekiler tek transferde). "Bekleyen talepler"
 * sekmesi tedarik eden tarafa ürün bazında toplam ihtiyacı ve eksiği gösterir.
 */
import { useQueryClient } from '@tanstack/react-query';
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
import { type ReactNode, useMemo, useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ApiError } from '../../../api/client';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { StatTile } from '../../../components/ui';
import { useFormDraft } from '../../../lib/formDraft';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { fmtQty, type LookupProduct, parseQty, useProductLookup, useWarehouses } from '../../../lib/stock';
import { STOCK2_PATHS, useTransferTargets } from '../../../lib/stock2';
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
  REQUEST_API,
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
import { ruleRefusal, useRequestCheck } from '../../../lib/requestRules';
import { ListFill } from './ListFill';
import { OrderTerms, RequestRulesDialog, Violations } from './RequestRules';
import { ApproveShare, ShareDialog } from './RequestShare';
import { emptyStage, stageBody, StageFields } from './TransferStages';
import { LotPick, type LotPicks, pickedLots, ShortLifeAlert, shortLifeOf } from './LotPick';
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
  useWarehouseDay,
  listDay,
} from './common';
import { t as translate } from '../../../i18n';
import { hasPlace, isRepeat, type Tap, tapOf } from '../../../lib/doubleTap';
import { useSafePost } from '../../../lib/safePost';

const useNarrow = () => useMediaQuery((t: Theme) => t.breakpoints.down('sm'));

export function RequestStatusChip({ status, preparing }: { status: RequestStatus; /** Mal henüz gönderilmedi: "Sevk edildi" yazılmaz. */ preparing?: boolean }) {
  const label = preparing && status === 'SHIPPED' ? translate('Sevkiyat hazırlanıyor') : translate(REQUEST_STATUS_LABEL[status]);
  return <Chip size="small" color={REQUEST_STATUS_COLOR[status]} variant={status === 'CANCELLED' ? 'outlined' : 'filled'} label={label} />;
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
    <Link component={RouterLink} to={`${STOCK2_PATHS.transfers}?ara=${encodeURIComponent(transfer.documentNo)}`} aria-label={translate('Transfer {documentNo} ayrıntısı', { documentNo: transfer.documentNo })}>
      {transfer.documentNo}
      {transfer.hasDifference ? translate(' (teslimde fark var)') : ''}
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
  /** Hazır listeden geldi: miktarı boş bırakılırsa istenmez. */
  fromList?: boolean;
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

function RequestDialog({ scope, editing, aware, onClose, onSaved }: { scope: StockScope; editing?: RequestDetail; /** Sunucu sipariş kuralını ve tutarı biliyor. */ aware: boolean; onClose(): void; onSaved?(r: RequestDetail): void }) {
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
  const catalog = useRequestCatalog(supplyId, aware ? warehouseId : undefined);
  const products = useMemo(() => catalog.data?.items ?? [], [catalog.data]);
  const lookups = useMemo(() => products.map(asLookup), [products]);
  const units = catalog.data?.units ?? [];
  /** Gönderilen isteğin kimliği taslakla saklanır: yenilenen sayfa aynı isteği sürdürür. */
  const [requestId, setRequestId] = useState<string | null>(null);
  const safe = useSafePost({ onHold: setRequestId });
  const save = useAccountMutation(
    (api, body: { warehouseId: string; supplyWarehouseId: string; neededDate?: string; note?: string; lines: RequestLineInput[]; confirmRules?: boolean }) =>
      editing ? requestApi.update(api, editing.id, { neededDate: body.neededDate, note: body.note, lines: body.lines, ...(body.confirmRules === undefined ? {} : { confirmRules: body.confirmRules }) }) : requestApi.create(safe, api, body),
    REQUEST_INVALIDATE,
  );
  const setLine = (key: number, patch: Partial<LineDraft>) => setLines((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const pick = (key: number, p: LookupProduct | null) =>
    setLines((all) => {
      const next = all.map((l) => (l.key === key ? { ...l, productId: p?.id ?? '', unitId: p ? p.unitId : '', fromList: false } : l));
      const last = next[next.length - 1];
      return p && last.key === key && next.length < 200 ? [...next, emptyLine()] : next;
    });
  const filled = lines.filter((l) => l.productId && (!l.fromList || l.quantity.trim()));
  const kept = useFormDraft({
    form: editing ? null : 'urun-talebi',
    value: filled.length || note.trim() ? { warehouseId, supplyId, neededDate, note, lines } : null,
    save,
    request: {
      id: requestId,
      resume: (id) => {
        safe.resume(REQUEST_API, id);
        setRequestId(id);
      },
    },
    usable: (v) => !v.warehouseId || warehouses.some((w) => w.id === v.warehouseId),
    restore: (v) => {
      setWarehouseId(v.warehouseId);
      setSupplyId(v.supplyId);
      setNeededDate(v.neededDate);
      setNote(v.note);
      setLines(v.lines.map((l) => ({ ...l, key: emptyLine().key })));
    },
  });

  // Sepetin kurala ve fiyata göre durumu, yazma durunca sorulur. Yarım satırlar beklenir.
  const ready = filled.flatMap((l) => {
    const quantity = parseQty(l.quantity);
    return quantity && quantity > 0 && l.unitId ? [{ productId: l.productId, quantity, unitId: l.unitId }] : [];
  });
  const draft = JSON.stringify(aware && warehouseId && supplyId && ready.length && new Set(ready.map((l) => l.productId)).size === ready.length ? { warehouseId, supplyWarehouseId: supplyId, ...(neededDate ? { neededDate } : {}), lines: ready } : null);
  const [asked, setAsked] = useState(draft);
  useEffect(() => {
    const timer = setTimeout(() => setAsked(draft), 500);
    return () => clearTimeout(timer);
  }, [draft]);
  const check = useRequestCheck(JSON.parse(asked) as object | null);
  const fresh = asked === draft && asked !== 'null' && !check.isPlaceholderData ? check.data : undefined;
  const pricing = fresh?.pricing;
  const priceOf = (l: LineDraft) => (fresh ? fresh.pricing?.lines.find((x) => x.productId === l.productId) : undefined);
  // Kayıt kurala takıldı: cevap yalnız o sepet için geçerlidir, değişince yeniden sorulur.
  const [refused, setRefused] = useState('');
  const refusal = refused === draft ? ruleRefusal(save.error) : null;
  const violations = refusal?.violations ?? fresh?.violations ?? [];

  const submit = (confirmRules = false) => {
    if (!warehouseId) return setError(translate('Talep eden depoyu seçin.'));
    if (!supplyId) return setError(translate('Tedarik deposunu seçin.'));
    if (filled.length === 0) return setError(lines.some((l) => l.fromList) ? translate('En az bir ürünün miktarını yazın.') : translate('En az bir ürün satırı ekleyin.'));
    const seen = new Set<string>();
    const out: RequestLineInput[] = [];
    for (const [i, l] of filled.entries()) {
      const name = products.find((p) => p.id === l.productId)?.name ?? translate('{sira}. satır', { sira: i + 1 });
      if (seen.has(l.productId)) return setError(translate('{name} iki kez eklenmiş. Aynı ürünü tek satırda isteyin.', { name }));
      seen.add(l.productId);
      const quantity = parseQty(l.quantity);
      if (!quantity || quantity <= 0) return setError(translate('{name}: miktarı sıfırdan büyük bir sayı olarak girin.', { name }));
      if (!l.unitId) return setError(translate('{name}: birimi seçin.', { name }));
      out.push({ productId: l.productId, quantity, unitId: l.unitId, ...(l.note.trim() ? { note: l.note.trim() } : {}) });
    }
    setError(null);
    save.mutate(
      { warehouseId, supplyWarehouseId: supplyId, neededDate: neededDate || undefined, note: note.trim() || undefined, lines: out, ...(aware ? { confirmRules } : {}) },
      {
        onError: () => setRefused(draft),
        onSuccess: (r) => {
          kept.clear();
          onSaved?.(r);
          onClose();
        },
      },
    );
  };

  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="lg" fullWidth fullScreen={narrow}>
      <DialogTitle>{editing ? translate('Talebi düzelt: {documentNo}', { documentNo: editing.documentNo }) : translate('Yeni ürün talebi')}</DialogTitle>
      <DialogContent inert={save.isPending}>
        {kept.notice}
        <Grid container spacing={2} sx={{ pt: 1 }}>
          <Grid size={{ xs: 12, sm: 6, md: 4 }}>
            {editing ? (
              <TextField size="small" label={translate('Talep eden depo')} value={sideText(editing)} disabled fullWidth />
            ) : (
              <WarehouseSelect
                label={translate('Talep eden depo')}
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
              <TextField size="small" label={translate('Tedarik deposu')} value={supplyText(editing)} disabled fullWidth />
            ) : (
              <TextField
                select
                size="small"
                label={translate('Tedarik deposu')}
                value={sourceList.some((s) => s.id === supplyId) ? supplyId : ''}
                onChange={(e) => {
                  setSupplyId(e.target.value);
                  setLines([emptyLine()]);
                }}
                required
                fullWidth
                disabled={!warehouseId}
                helperText={warehouseId && sources.data && sourceList.length === 0 ? translate('Bu depo için talep açılabilecek tedarik deposu yok.') : undefined}
              >
                {sourceList.map((s) => (
                  <MenuItem key={s.id} value={s.id}>
                    {s.sameBranch ? s.name : `${s.crossBusiness ? `${s.businessName} · ` : ''}${s.branchName} · ${s.name}`} {translate('({n} ürün)', { n: s.requestableCount })}
                  </MenuItem>
                ))}
              </TextField>
            )}
          </Grid>
          <Grid size={{ xs: 12, sm: 6, md: 4 }}>
            <DayField label={translate('İstenen tarih')} value={neededDate} onChange={setNeededDate} min={todayKey()} fullWidth />
          </Grid>
        </Grid>
        {aware && supplyId && catalog.data?.order && <OrderTerms order={catalog.data.order} value={neededDate} onPick={setNeededDate} />}
        {source?.crossBusiness && (
          <Alert severity="info" sx={{ mt: 2 }}>
            {translate('Tedarik deposu başka işletmede. Sevkte ürünler sizin işletmenizde stok koduyla, bulunamazsa adıyla eşleştirilir.')}
          </Alert>
        )}
        <Typography variant="subtitle2" sx={{ mt: 2.5, mb: 1 }}>
          {translate('Ürünler')}
        </Typography>
        {!supplyId ? (
          <Alert severity="info">{translate('Ürün eklemek için önce tedarik deposunu seçin.')}</Alert>
        ) : catalog.isPending ? (
          <Loading rows={2} label={translate('Ürünler yükleniyor')} />
        ) : products.length === 0 && !catalog.error ? (
          <Alert severity="warning">{translate('Bu depoda talep edilebilir olarak işaretlenmiş ürün yok.')}</Alert>
        ) : (
          <Stack spacing={1.5} role="group" aria-label={translate('Talep satırları')}>
            <ListFill
              businessId={source?.businessId ?? warehouses.find((w) => w.id === supplyId)?.businessId}
              warehouseId={supplyId}
              present={lines.flatMap((l) => (l.productId ? [l.productId] : []))}
              allowed={(l) => l.requestable && products.some((p) => p.id === l.productId)}
              onLines={(list) =>
                setLines((all) => [...all.filter((l) => l.productId), ...list.map((l) => ({ ...emptyLine(), productId: l.productId, unitId: l.unitId, quantity: l.quantity === null ? '' : qtyInput(l.quantity), fromList: true })), emptyLine()])
              }
            />
            {lines.map((l, i) => {
              const p = products.find((x) => x.id === l.productId);
              const options = familyUnits(units, p);
              return (
                <Box key={l.key} sx={{ display: 'grid', gap: 1, alignItems: 'start', gridTemplateColumns: { xs: '1fr 1fr', md: 'minmax(220px, 3fr) 110px 100px minmax(140px, 2fr) 40px' } }}>
                  <Box sx={{ gridColumn: { xs: '1 / -1', md: 'auto' } }}>
                    <ProductPicker products={lookups} value={l.productId} onChange={(prod) => pick(l.key, prod)} label={translate('{sira}. ürün', { sira: i + 1 })} fullWidth />
                    {p && (
                      <Typography variant="caption" color={p.available > 0 ? 'text.secondary' : 'warning.main'} sx={{ display: 'block', mt: 0.25 }}>
                        {translate('Tedarik deposunda mevcut:')}{' '}{fmtQty(p.available)} {p.stockUnit}
                        {!!p.packQuantity && ` · ${translate('koli {miktar} {birim}', { miktar: fmtQty(p.packQuantity), birim: p.stockUnit })}`}
                        {p.unitPrice != null && ` · ${fmtMoney(p.unitPrice, catalog.data?.pricesCurrency)} / ${units.find((u) => u.id === p.unitId)?.abbreviation ?? ''}`}
                        {priceOf(l)?.lineTotal != null && ` · ${translate('tutar {tutar}', { tutar: fmtMoney(priceOf(l)!.lineTotal!, pricing?.currency) })}`}
                      </Typography>
                    )}
                  </Box>
                  <QtyField label={translate('Miktar')} value={l.quantity} onChange={(quantity) => setLine(l.key, { quantity })} disabled={!p} slotProps={{ htmlInput: { 'aria-label': translate('{sira}. satır miktar', { sira: i + 1 }) } }} />
                  <TextField
                    select
                    size="small"
                    label={translate('Birim')}
                    value={options.some((u) => u.id === l.unitId) ? l.unitId : ''}
                    onChange={(e) => setLine(l.key, { unitId: e.target.value })}
                    disabled={!p}
                    slotProps={{ htmlInput: { 'aria-label': translate('{sira}. satır birim', { sira: i + 1 }) } }}
                  >
                    {options.map((u) => (
                      <MenuItem key={u.id} value={u.id}>
                        {u.abbreviation}
                      </MenuItem>
                    ))}
                  </TextField>
                  <TextField
                    size="small"
                    label={translate('Satır notu')}
                    value={l.note}
                    onChange={(e) => setLine(l.key, { note: e.target.value })}
                    disabled={!p}
                    sx={{ gridColumn: { xs: '1 / 2', md: 'auto' } }}
                    slotProps={{ htmlInput: { maxLength: 200, 'aria-label': translate('{sira}. satır notu', { sira: i + 1 }) } }}
                  />
                  <IconButton size="small" aria-label={translate('{sira}. satırı sil', { sira: i + 1 })} disabled={lines.length === 1} onClick={() => setLines((all) => all.filter((x) => x.key !== l.key))} sx={{ mt: 0.25, justifySelf: 'start' }}>
                    <DeleteOutlineIcon fontSize="small" />
                  </IconButton>
                </Box>
              );
            })}
            <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" useFlexGap gap={1}>
              <Button size="small" startIcon={<AddIcon />} onClick={() => setLines((all) => [...all, emptyLine()])} disabled={lines.length >= 200}>
                {translate('Satır ekle')}
              </Button>
              <Typography variant="body2">
                {translate('{n} ürün', { n: filled.length })}
                {pricing?.total != null && ` · ${translate('Toplam {tutar}', { tutar: fmtMoney(pricing.total, pricing.currency) })}`}
                {!!pricing?.unpricedCount && pricing.total != null && ` · ${translate('{n} ürünün fiyatı bilinmiyor', { n: pricing.unpricedCount })}`}
              </Typography>
            </Stack>
            <Typography variant="caption" color="text.secondary">
              {translate('Barkodu ya da stok kodunu okutunca ürün seçilir ve yeni satır açılır.')}
            </Typography>
          </Stack>
        )}
        <TextField size="small" label={translate('Not')} value={note} onChange={(e) => setNote(e.target.value)} fullWidth multiline minRows={1} sx={{ mt: 2 }} slotProps={{ htmlInput: { maxLength: 500 } }} />
        <Box sx={{ mt: 2 }}>
          {error && <Alert severity="error">{error}</Alert>}
          {!neededDate && fresh?.neededDate && !fresh.violations.some((v) => v.nextDate) && (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
              {translate('Gün seçmezseniz {gun} teslimine yazılır.', { gun: fmtDate(fresh.neededDate) })}
            </Typography>
          )}
          <Violations
            items={violations}
            onDate={setNeededDate}
            onQuantity={(productId, quantity) => setLines((all) => all.map((l) => (l.productId === productId ? { ...l, quantity: qtyInput(quantity) } : l)))}
            action={
              refusal?.confirmable && (
                <Button color="inherit" variant="outlined" disabled={save.isPending} onClick={() => submit(true)} sx={{ alignSelf: 'flex-start' }}>
                  {translate('Yine de gönder')}
                </Button>
              )
            }
          />
          <ErrorAlert error={(ruleRefusal(save.error) ? null : save.error) ?? catalog.error ?? sources.error} />
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" onClick={() => submit()} disabled={save.isPending}>
          {editing ? translate('Değişiklikleri kaydet') : translate('Talebi gönder|stok')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Onay
// ---------------------------------------------------------------------------

/** Talep gidince depoda kalacak; eksi ise kırmızı. */
function StockLeft({ left, reserved, unit }: { left: number | null | undefined; reserved?: number | null; unit: string }) {
  if (left == null) return null;
  const after = left - (reserved ?? 0);
  const n = (v: number) => fmtQty(Math.round(v * 10_000) / 10_000);
  return (
    <>
      <Typography component="span" variant="caption" display="block" color={left < 0 ? 'error' : 'text.secondary'}>
        {translate('Gidince kalan: {miktar} {birim}', { miktar: n(left), birim: unit })}
      </Typography>
      {!!reserved && (
        <Typography component="span" variant="caption" display="block" color={after < 0 ? 'error' : 'text.secondary'}>
          {translate('Öteki onaylı talepler {ayrilan}; hepsi gidince {miktar} {birim}', { ayrilan: n(reserved), miktar: n(after), birim: unit })}
        </Typography>
      )}
    </>
  );
}

function ApproveDialog({ request, openedBy, onClose, onDone }: { request: RequestDetail; /** Pencereyi açan dokunuş. */ openedBy: Tap | null; onClose(): void; onDone(): void }) {
  const narrow = useNarrow();
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(request.lines.map((l) => [l.id, qtyInput(l.quantity)])));
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [defer, setDefer] = useState(false);
  const typed = (l: RequestDetail['lines'][number]) => parseQty(values[l.id] ?? '');
  const lowered = request.lines.some((l) => {
    const q = typed(l);
    return q !== null && q >= 0 && q < l.quantity;
  });
  const deferrable = request.nextShipment !== undefined;
  /** Yazılan miktar gidince kalacak; aynı ürünün öteki satırları da sayılır. */
  const leftOf = (l: RequestDetail['lines'][number]) => {
    if (l.stockAfter == null || l.stockRatio === undefined) return null;
    return request.lines.filter((x) => x.productId === l.productId).reduce((sum, x) => sum + (x.quantity - (typed(x) ?? x.quantity)) * (x.stockRatio ?? 0), l.stockAfter);
  };
  const approve = useAccountMutation((api, body: ApproveBody) => requestApi.approve(api, request.id, body), REQUEST_INVALIDATE);
  const submit = () => {
    const lines: { lineId: string; approvedQuantity: number }[] = [];
    let changed = false;
    for (const l of request.lines) {
      const q = parseQty(values[l.id] ?? '');
      if (q === null || q < 0) return setError(translate('{productName}: onaylanan miktarı sıfır ya da daha büyük bir sayı olarak girin.', { productName: l.productName }));
      if (q > l.quantity) return setError(translate('{urun}: onaylanan miktar istenenden fazla olamaz.', { urun: l.productName }));
      if (q !== l.quantity) changed = true;
      lines.push({ lineId: l.id, approvedQuantity: q });
    }
    if (lines.every((l) => l.approvedQuantity === 0)) return setError(translate('En az bir satırda sıfırdan büyük miktar onaylayın; hiçbir şey gönderilmeyecekse talebi reddedin.'));
    setError(null);
    approve.mutate({ ...(changed ? { lines } : {}), ...(changed && deferrable && defer ? { deferShortage: true } : {}), ...(note.trim() ? { note: note.trim() } : {}) }, { onSuccess: onDone });
  };
  return (
    <Dialog open onClose={approve.isPending ? undefined : onClose} maxWidth="md" fullWidth fullScreen={narrow}>
      <DialogTitle>{translate('Talebi onayla:')}{' '}{request.documentNo}</DialogTitle>
      <DialogContent inert={approve.isPending}>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {translate('Her satırda gönderebileceğiniz miktarı girin. Sıfır yazılan satır gönderilmez. Mevcut, {depo} deposundaki stoktur.', { depo: request.supplyWarehouseName })}
        </Typography>
        {request.canShare && (
          <ApproveShare requestId={request.id} lines={request.lines} onApply={(list) => setValues((all) => ({ ...all, ...Object.fromEntries(list.map((x) => [x.lineId, qtyInput(x.quantity)])) }))} />
        )}
        <Stack spacing={1.5} role="group" aria-label={translate('Onaylanacak miktarlar')}>
          {request.lines.map((l) => {
            const q = parseQty(values[l.id] ?? '');
            return (
              <Box key={l.id} sx={{ display: 'grid', gap: 1, alignItems: 'center', gridTemplateColumns: { xs: '1fr', sm: 'minmax(160px, 2fr) 140px minmax(120px, 1fr)' } }}>
                <Box>
                  <Typography variant="body2">{l.productName}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {translate('İstenen')}{' '}{fmtQty(l.quantity)} {l.unit}
                    {l.note ? ` · ${l.note}` : ''}
                  </Typography>
                </Box>
                <QtyField
                  label={translate('Onaylanan')}
                  value={values[l.id] ?? ''}
                  onChange={(v) => setValues((all) => ({ ...all, [l.id]: v }))}
                  unit={l.unit}
                  error={q === null || q > l.quantity}
                  slotProps={{ htmlInput: { 'aria-label': translate('{productName} onaylanan miktar', { productName: l.productName }) } }}
                />
                <Typography variant="body2" color={l.available > 0 ? 'text.secondary' : 'warning.main'}>
                  {translate('Mevcut:')}{' '}{fmtQty(l.available)} {l.stockUnit}
                  <StockLeft left={leftOf(l)} reserved={l.reserved} unit={l.stockUnit} />
                </Typography>
              </Box>
            );
          })}
        </Stack>
        {deferrable && lowered && (
          <FormControlLabel sx={{ mt: 1 }} control={<Checkbox checked={defer} onChange={(e) => setDefer(e.target.checked)} />} label={translate('Eksik kalanı sonraki sevkiyata bırak (sevke hazır yeni talep açılır)')} />
        )}
        <TextField size="small" label={translate('Onay notu')} value={note} onChange={(e) => setNote(e.target.value)} fullWidth sx={{ mt: 2 }} slotProps={{ htmlInput: { maxLength: 300 } }} />
        <Box sx={{ mt: 2 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={approve.error} />
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={approve.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" onClick={(e) => { if (!hasPlace(e) || !isRepeat(openedBy, e)) submit(); }} disabled={approve.isPending}>
          {translate('Onayla')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Sevk
// ---------------------------------------------------------------------------

function isShortage(e: unknown) {
  return e instanceof ApiError && e.code === 'INSUFFICIENT_STOCK';
}

/** Parti seçimiyle ilgili hata: kişi seçimini düzeltip yeniden gönderebilir. */
const isLotError = (e: unknown) => e instanceof ApiError && !!e.code?.startsWith('LOT_');

function ShipDialog({ ids, labels, lines, supplyWarehouseId, onClose, onDone }: { ids: string[]; labels: string[]; lines?: RequestDetail['lines']; supplyWarehouseId: string; onClose(): void; onDone(): void }) {
  const narrow = useNarrow();
  const qc = useQueryClient();
  const ownDay = useWarehouseDay(supplyWarehouseId);
  // Gün seçilmediyse deponun şubesinde süren iş günüdür.
  const [pickedTransferDate, setTransferDate] = useState<string | null>(null);
  const transferDate = pickedTransferDate ?? ownDay;
  const [perLine, setPerLine] = useState(!!lines);
  // Toplu tam sevkte miktar gösterilmez, sunucu kilit altında kalanı gönderir.
  const details = useProductRequestDetails(lines ? [] : ids, perLine);
  const failed = details.find((d) => d.isError);
  // Form açıkken arka plandaki yenileme, görülen miktarı değiştirmesin.
  const [snapshot, setSnapshot] = useState(() => lines?.map((l) => ({ ...l, doc: '', warehouseId: supplyWarehouseId })));
  useEffect(() => {
    if (perLine && !snapshot && details.length && details.every((d) => d.data && !d.isError))
      setSnapshot(details.flatMap((d) => d.data!.lines.map((l) => ({ ...l, doc: d.data!.documentNo, warehouseId: d.data!.supplyWarehouseId }))));
  }, [perLine, snapshot, details]);
  const open = (perLine ? snapshot ?? [] : []).filter((l) => (l.remaining ?? 0) > 0);
  const waiting = perLine && (!snapshot || !open.length);
  const [qty, setQty] = useState<Record<string, string>>({});
  // Parti seçimi: sunucu biliyorsa ve ürün parti takipliyse.
  const targets = useTransferTargets(supplyWarehouseId);
  const acceptsLots = !!(targets.data as { acceptsLots?: boolean } | undefined)?.acceptsLots;
  const supplyBusinessId = useWarehouses().data?.items.find((w) => w.id === supplyWarehouseId)?.businessId;
  const lookup = useProductLookup(supplyBusinessId, acceptsLots && perLine);
  const tracked = (productId: string) => !!lookup.data?.items.find((p) => p.id === productId)?.trackLots;
  const [picks, setPicks] = useState<Record<string, LotPicks>>({});
  const quantityOf = (l: { id: string; remaining?: number }) => (perLine && qty[l.id]?.trim() ? parseQty(qty[l.id]) ?? 0 : l.remaining!);
  const partialLines = open.map((l) => {
    const lots = pickedLots(picks[l.id], quantityOf(l));
    return { lineId: l.id, shippedBefore: l.shippedQuantity ?? 0, quantity: quantityOf(l), ...(lots?.length ? { lots } : {}) };
  });
  const badLots = open.filter((l) => pickedLots(picks[l.id], quantityOf(l)) === null);
  const overflow = perLine && open.some((l) => {
    const v = qty[l.id];
    if (v === undefined || v === '') return false;
    const n = parseQty(v);
    return n === null || n < 0 || n > (l.remaining ?? 0);
  });
  const [note, setNote] = useState('');
  // Aşamaları bilmeyen sunucuda bölüm görünmez.
  const acceptsStages = !!targets.data?.acceptsPreparing;
  const [stage, setStage] = useState(emptyStage);
  const [result, setResult] = useState<ShipResult | null>(null);
  const ship = useAccountMutation((api, body: ShipBody) => requestApi.ship(api, body), REQUEST_INVALIDATE);
  const stale = ship.error instanceof ApiError && ship.error.status === 409 && !isShortage(ship.error) && !isLotError(ship.error);
  const [forced, setForced] = useState(false);
  const run = (force: boolean, confirmShortLife = false) => {
    setForced(force);
    ship.mutate(
      { ids, transferDate, ...(note.trim() ? { note: note.trim() } : {}), ...(force ? { force: true } : {}), ...(acceptsLots ? { confirmShortLife } : {}), ...(acceptsStages ? stageBody(stage, true) : {}), ...(partialLines.length ? { lines: partialLines } : {}) },
      {
        onError: (e) => {
          if (isLotError(e)) void qc.invalidateQueries({ queryKey: ['stock-lot-options'] });
          else if (e instanceof ApiError && e.status === 409 && !isShortage(e))
            for (const k of REQUEST_INVALIDATE) void qc.invalidateQueries({ queryKey: [k] });
        },
        onSuccess: (r) => {
          setResult(r);
          onDone();
        },
      },
    );
  };
  const shortLife = shortLifeOf(ship.error);
  const shortage = isShortage(ship.error) ? (ship.error as ApiError).message : null;
  return (
    <Dialog open onClose={ship.isPending ? undefined : onClose} maxWidth="sm" fullWidth fullScreen={narrow}>
      <DialogTitle>{result ? (stage.prepare ? translate('Sevkiyat hazırlandı') : translate('Sevk edildi')) : translate('{n} talebi sevk et', { n: ids.length })}</DialogTitle>
      <DialogContent inert={ship.isPending}>
        {result ? (
          <Stack spacing={1.5} aria-label={translate('Oluşan transferler')}>
            <Alert severity="success">
              {stage.prepare
                ? translate('{n} sevkiyat hazırlanıyor. Stok, transferi açıp gönderince düşer.', { n: result.transfers.length })
                : translate('{n} transfer oluştu. Hedef depo teslim alınca stok girişi yapılır.', { n: result.transfers.length })}
            </Alert>
            {result.transfers.map((t) => (
              <Box key={t.transferId}>
                <Link component={RouterLink} to={`${STOCK2_PATHS.transfers}?ara=${encodeURIComponent(t.transferNo)}`}>
                  {t.transferNo}
                </Link>
                <Typography variant="body2" color="text.secondary">
                  {translate('Talepler:')}{' '}{t.requests.map((r) => (r.partial ? translate('{belge} (kısmen; kalan sonra)', { belge: r.documentNo }) : r.documentNo)).join(', ')}
                </Typography>
              </Box>
            ))}
          </Stack>
        ) : (
          <Stack spacing={2} sx={{ mt: 0.5 }}>
            <Typography variant="body2" color="text.secondary">
              {labels.join(', ')}{translate('. Aynı tedarik deposundan aynı depoya gidenler tek transferde birleşir; onaylanan miktarlar gönderilir.')}
            </Typography>
            {!lines && !result && (
              <FormControlLabel control={<Checkbox checked={perLine} onChange={(e) => setPerLine(e.target.checked)} />} label={translate('Satır satır miktar gir (kısmi sevk)')} />
            )}
            {perLine && !snapshot && (failed ? <ErrorAlert error={failed.error} /> : <Loading label={translate('Talep satırları yükleniyor')} />)}
            {perLine && snapshot && !open.length && <Alert severity="info">{translate('Bekleyen talep yok')}</Alert>}
            {perLine && open.length > 0 && (
              <Stack spacing={1} aria-label={translate('Sevk miktarları')}>
                <Typography variant="subtitle2">{translate('Şimdi gönderilecek miktar')}</Typography>
                <Typography variant="caption" color="text.secondary">
                  {translate('Boş bırakılan satırın kalanının tamamı gider. Eksik gönderilen satır için talep "kısmen sevk edildi" olur; kalan sonra gönderilir.')}
                </Typography>
                {open.map((l) => (
                  <Stack key={l.id} spacing={1}>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Typography variant="body2" sx={{ flex: 1 }}>
                        {l.doc ? `${l.doc} · ` : ''}
                        {l.productName}
                        <Typography component="span" variant="caption" color="text.secondary">
                          {' '}
                          {translate('· kalan {miktar}', { miktar: `${fmtQty(l.remaining ?? 0)} ${l.unit}` })}
                        </Typography>
                      </Typography>
                      <TextField
                        size="small"
                        sx={{ width: 120 }}
                        value={qty[l.id] ?? ''}
                        placeholder={fmtQty(l.remaining ?? 0)}
                        onChange={(e) => setQty({ ...qty, [l.id]: e.target.value })}
                        slotProps={{ htmlInput: { inputMode: 'decimal', 'aria-label': translate('{urun} sevk miktarı', { urun: l.productName }) } }}
                      />
                    </Stack>
                    {acceptsLots && tracked(l.productId) && l.warehouseId === supplyWarehouseId &&
                      (picks[l.id] ? (
                        <LotPick warehouseId={l.warehouseId} productId={l.productId} productName={l.productName} unit={l.unit} value={picks[l.id]} onChange={(v) => setPicks({ ...picks, [l.id]: v })} />
                      ) : (
                        <Button size="small" sx={{ alignSelf: 'flex-start' }} onClick={() => setPicks({ ...picks, [l.id]: {} })} aria-label={translate('{urun}: parti seç', { urun: l.productName })}>
                          {translate('Parti seç')}
                        </Button>
                      ))}
                  </Stack>
                ))}
                {badLots.length > 0 && <Alert severity="error">{translate('{urun}: parti miktarları geçerli olmalı ve toplamı sevk miktarını aşmamalı.', { urun: badLots[0].productName })}</Alert>}
                {overflow && <Alert severity="error">{translate('Sevk miktarı 0 ile kalan arasında olmalı.')}</Alert>}
              </Stack>
            )}
            {acceptsStages && <StageFields value={stage} onChange={setStage} otherBranch />}
            <DayField label={stage.prepare ? translate('Hazırlama günü') : translate('Transfer günü')} value={transferDate} onChange={setTransferDate} max={todayKey()} required fullWidth />
            <TextField size="small" label={translate('Not')} value={note} onChange={(e) => setNote(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 500 } }} />
            {shortLife ? (
              <ShortLifeAlert warnings={shortLife} disabled={ship.isPending || waiting || overflow || badLots.length > 0 || !transferDate} onConfirm={() => run(forced, true)} />
            ) : shortage ? (
              <Alert
                severity="warning"
                action={
                  <Button color="inherit" size="small" disabled={ship.isPending || waiting || overflow || badLots.length > 0 || !transferDate} onClick={() => run(true)}>
                    {translate('Yine de gönder')}
                  </Button>
                }
              >
                {shortage}{' '}{translate('Tedarik deposunda kayıtlı stok yetersiz görünüyor. Ürün gerçekten gönderiliyorsa yine de sevk edebilirsiniz; bakiye eksiye düşer ve sayımla düzeltilir.')}
              </Alert>
            ) : (
              <ErrorAlert error={ship.error} />
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={ship.isPending}>{result ? translate('Kapat') : translate('Vazgeç')}</Button>
        {!result && (
          <Button variant="contained" startIcon={<LocalShippingOutlinedIcon />} onClick={() => run(false)} disabled={ship.isPending || waiting || stale || !transferDate || overflow || badLots.length > 0}>
            {stage.prepare ? translate('Sevkiyatı hazırla') : translate('Sevk et')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Basit onay penceresi
// ---------------------------------------------------------------------------

function ConfirmDialog(props: { title: string; text: string; confirmLabel: string; withNote?: boolean; busy?: boolean; error?: unknown; danger?: boolean; extra?: ReactNode; onConfirm(note: string): void; onClose(): void }) {
  const [note, setNote] = useState('');
  return (
    <Dialog open onClose={props.busy ? undefined : props.onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{props.title}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <Typography variant="body2" color="text.secondary">
            {props.text}
          </Typography>
          {props.withNote && <TextField size="small" label={translate('Not (isteğe bağlı)')} value={note} onChange={(e) => setNote(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 300 } }} />}
          <ErrorAlert error={props.error} />
          {props.extra}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose} disabled={props.busy}>{translate('Vazgeç')}</Button>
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
  const priced = r.lines.some((l) => l.lineTotal != null);
  if (narrow) {
    return (
      <Stack spacing={1} role="list" aria-label={translate('Talep satırları')}>
        {r.lines.map((l) => (
          <Card key={l.id} variant="outlined" role="listitem" sx={{ p: 1.5 }}>
            <Typography variant="body2" fontWeight={600}>
              {l.productName}
            </Typography>
            <Typography variant="caption" color="text.secondary" display="block">
              {l.productCode}
            </Typography>
            <Stack direction="row" spacing={2} useFlexGap flexWrap="wrap" sx={{ mt: 0.5 }}>
              <Typography variant="body2">{translate('İstenen')}{' '}{fmtQty(l.quantity)} {l.unit}</Typography>
              <Typography variant="body2">{translate('Onaylanan')}{' '}{l.approvedQuantity === null ? '–' : `${fmtQty(l.approvedQuantity)} ${l.unit}`}</Typography>
              {(l.shippedQuantity ?? 0) > 0 && (
                <Typography variant="body2">
                  {translate('Sevk edilen')}{' '}{fmtQty(l.shippedQuantity ?? 0)} {l.unit}
                </Typography>
              )}
              <Typography variant="body2" color="text.secondary">
                {translate('Mevcut')}{' '}{fmtQty(l.available)} {l.stockUnit}
              </Typography>
              {l.lineTotal != null && <Typography variant="body2">{translate('Tutar')}{' '}{fmtMoney(l.lineTotal, r.pricing?.currency)}</Typography>}
            </Stack>
            <StockLeft left={l.stockAfter} reserved={l.reserved} unit={l.stockUnit} />
            {l.note && (
              <Typography variant="caption" color="text.secondary">
                {translate('Not:')}{' '}{l.note}
              </Typography>
            )}
          </Card>
        ))}
      </Stack>
    );
  }
  return (
    <TableContainer component={Card} variant="outlined">
      <Table size="small" aria-label={translate('Talep satırları')}>
        <TableHead>
          <TableRow>
            <TableCell>{translate('Ürün')}</TableCell>
            <TableCell align="right">{translate('İstenen')}</TableCell>
            <TableCell align="right">{translate('Onaylanan')}</TableCell>
            <TableCell align="right">{translate('Mevcut')}</TableCell>
            {priced && <TableCell align="right">{translate('Tutar')}</TableCell>}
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
                    {translate('sevk')}{' '}{fmtQty(l.shippedQuantity ?? 0)}
                  </Typography>
                )}
              </TableCell>
              <TableCell align="right" sx={{ ...numCell, color: l.available > 0 ? undefined : 'warning.main' }}>
                {fmtQty(l.available)} {l.stockUnit}
                <Box sx={{ whiteSpace: 'normal' }}>
                  <StockLeft left={l.stockAfter} reserved={l.reserved} unit={l.stockUnit} />
                </Box>
              </TableCell>
              {priced && (
                <TableCell align="right" sx={numCell}>
                  {l.lineTotal == null ? '–' : fmtMoney(l.lineTotal, r.pricing?.currency)}
                  {l.unitPrice != null && (
                    <Typography variant="caption" color="text.secondary" display="block">
                      {fmtMoney(l.unitPrice, r.pricing?.currency)} / {l.unit}
                    </Typography>
                  )}
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

type Action = 'edit' | 'approve' | 'reject' | 'cancel' | 'revert' | 'ship' | null;

function RequestDetailDialog({ id, scope, aware, onClose, onOpen }: { id: string; scope: StockScope; aware: boolean; onClose(): void; onOpen(id: string): void }) {
  const narrow = useNarrow();
  const query = useProductRequest(id);
  const r = query.data;
  const [action, setAction] = useState<Action>(null);
  const [openedBy, setOpenedBy] = useState<Tap | null>(null);
  const act = useAccountMutation((api, v: { kind: 'reject' | 'cancel' | 'revert'; text?: string }) => {
    if (v.kind === 'reject') return requestApi.reject(api, id, v.text ?? '');
    if (v.kind === 'cancel') return requestApi.cancel(api, id, v.text);
    return requestApi.revert(api, id);
  }, REQUEST_INVALIDATE);
  const close = () => {
    act.reset();
    setAction(null);
  };
  const archive = useAccountMutation((api, on: boolean) => requestApi.archive(api, [id], on), REQUEST_INVALIDATE);
  // Eksikten açılan taslak sevk edildiyse karar geri alınamaz; kişi engelleyen talebe götürülür.
  const blocker = act.error instanceof ApiError && act.error.code === 'NEXT_SHIPMENT_USED' ? (act.error.details as { requestId?: string } | undefined)?.requestId : undefined;

  if (action === 'edit' && r) return <RequestDialog scope={scope} editing={r} aware={aware} onClose={() => setAction(null)} />;
  return (
    <Dialog open onClose={act.isPending || archive.isPending ? undefined : onClose} maxWidth="md" fullWidth fullScreen={narrow}>
      <DialogTitle>{r ? translate('Ürün talebi {documentNo}', { documentNo: r.documentNo }) : translate('Ürün talebi')}</DialogTitle>
      <DialogContent>
        {query.isPending && <Loading label={translate('Talep yükleniyor')} />}
        <ErrorAlert error={query.error} />
        {r && (
          <Stack spacing={2}>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              <RequestStatusChip status={r.status} preparing={r.preparing} />
              <Typography variant="body2" color="text.secondary">
                {fmtDateTime(r.createdAt)} · {r.requestedByName}
              </Typography>
            </Stack>
            <Grid container spacing={2}>
              <Grid size={{ xs: 12, sm: 6 }}>
                <Field label={translate('Talep eden')}>{sideText(r)}</Field>
              </Grid>
              <Grid size={{ xs: 12, sm: 6 }}>
                <Field label={translate('Tedarik eden')}>{supplyText(r)}</Field>
              </Grid>
              <Grid size={{ xs: 6, sm: 3 }}>
                <Field label={translate('İstenen tarih')}>{r.neededDate ? fmtDate(r.neededDate) : '–'}</Field>
              </Grid>
              <Grid size={{ xs: 6, sm: 3 }}>
                <Field label={translate('Satır')}>{r.lineCount}</Field>
              </Grid>
              {r.transfer && (
                <Grid size={{ xs: 12, sm: 6 }}>
                  <Field label={translate('Transfer')}>
                    <TransferLink transfer={r.transfer} />
                  </Field>
                </Grid>
              )}
            </Grid>
            {r.note && (
              <Typography variant="body2" color="text.secondary">
                {translate('Not:')}{' '}{r.note}
              </Typography>
            )}
            {r.decidedAt && (
              <Alert severity={r.status === 'REJECTED' ? 'warning' : 'info'}>
                {r.status === 'REJECTED'
                  ? translate('{kisi} {zaman} reddetti.', { kisi: r.decidedByName ?? '', zaman: fmtDateTime(r.decidedAt) })
                  : r.status === 'CANCELLED'
                    ? translate('{kisi} {zaman} geri çekti.', { kisi: r.decidedByName ?? '', zaman: fmtDateTime(r.decidedAt) })
                    : translate('{kisi} {zaman} karar verdi.', { kisi: r.decidedByName ?? '', zaman: fmtDateTime(r.decidedAt) })}
                {r.decisionNote ? ` ${r.status === 'REJECTED' ? translate('Gerekçe') : translate('Not')}: ${r.decisionNote}` : ''}
              </Alert>
            )}
            {r.mergedIntoId && (
              <Alert severity="info" action={<Button color="inherit" size="small" onClick={() => onOpen(r.mergedIntoId!)}>{translate('Aç')}</Button>}>
                {translate('Bu talep başka bir talepte birleştirildi.')}
              </Alert>
            )}
            {r.archivedAt && <Alert severity="info">{translate('Arşivde. {kisi} {zaman} arşivledi.', { kisi: r.archivedByName ?? '', zaman: fmtDateTime(r.archivedAt) })}</Alert>}
            {r.carriedFrom && (
              <Alert
                severity="info"
                action={
                  r.carriedFrom.type === 'REQUEST' ? (
                    <Button color="inherit" size="small" onClick={() => onOpen(r.carriedFrom!.id)}>{translate('Aç')}</Button>
                  ) : (
                    <Button color="inherit" size="small" component={RouterLink} to={`${STOCK2_PATHS.transfers}?ara=${encodeURIComponent(r.carriedFrom.documentNo)}`}>{translate('Aç')}</Button>
                  )
                }
              >
                {translate('{belge} belgesinde eksik kalan miktar için açıldı.', { belge: r.carriedFrom.documentNo })}
              </Alert>
            )}
            {r.nextShipment && (
              <Alert severity="info" action={<Button color="inherit" size="small" onClick={() => onOpen(r.nextShipment!.id)}>{translate('Aç')}</Button>}>
                {translate('Eksik kalan miktar {belge} talebiyle sonraki sevkiyata bırakıldı.', { belge: r.nextShipment.documentNo })}
              </Alert>
            )}
            <Violations items={r.ruleWarnings ?? []} />
            <DetailLines r={r} />
            {r.pricing?.total != null && (
              <Typography variant="body2" align="right" fontWeight={600}>
                {translate('Toplam {tutar}', { tutar: fmtMoney(r.pricing.total, r.pricing.currency) })}
                {!!r.pricing.unpricedCount && ` · ${translate('{n} ürünün fiyatı bilinmiyor', { n: r.pricing.unpricedCount })}`}
              </Typography>
            )}
            <ErrorAlert error={archive.error} />
            {r.merged.length > 0 && (
              <>
                <Divider />
                <Typography variant="subtitle2">{translate('Birleşen talepler')}</Typography>
                <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
                  {r.merged.map((m) => (
                    <Chip key={m.id} size="small" label={m.documentNo} onClick={() => onOpen(m.id)} aria-label={translate('Birleşen talep {documentNo}', { documentNo: m.documentNo })} />
                  ))}
                </Stack>
              </>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
        <Button onClick={onClose} disabled={act.isPending || archive.isPending}>{translate('Kapat')}</Button>
        {(r?.can.archive || r?.can.unarchive) && (
          <Button disabled={archive.isPending} onClick={() => archive.mutate(!!r.can.archive)}>
            {r.can.archive ? translate('Arşivle') : translate('Arşivden çıkar')}
          </Button>
        )}
        {r?.can.edit && <Button onClick={() => setAction('edit')}>{translate('Düzelt')}</Button>}
        {r?.can.cancel && (
          <Button color="error" onClick={() => setAction('cancel')}>
            {translate('Geri çek')}
          </Button>
        )}
        {r?.can.revert && <Button onClick={() => setAction('revert')}>{translate('Kararı geri al')}</Button>}
        {r?.can.reject && (
          <Button color="error" onClick={() => setAction('reject')}>
            {translate('Reddet')}
          </Button>
        )}
        {r?.can.approve && (
          <Button variant="contained" onClick={(e) => { setOpenedBy(tapOf(e)); setAction('approve'); }}>
            {translate('Onayla')}
          </Button>
        )}
        {r?.can.ship && (
          <Button variant="contained" startIcon={<LocalShippingOutlinedIcon />} onClick={() => setAction('ship')}>
            {translate('Sevk et')}
          </Button>
        )}
      </DialogActions>
      {r && action === 'approve' && <ApproveDialog request={r} openedBy={openedBy} onClose={() => setAction(null)} onDone={() => setAction(null)} />}
      {r && action === 'ship' && <ShipDialog ids={[r.id]} labels={[r.documentNo]} lines={r.lines} supplyWarehouseId={r.supplyWarehouseId} onClose={() => setAction(null)} onDone={() => undefined} />}
      {r && action === 'reject' && (
        <ReasonDialog
          title={translate('Talebi reddet|stok')}
          text={translate('Talep eden tarafa gerekçe gösterilir. Kararı sonradan geri alabilirsiniz.')}
          confirmLabel={translate('Reddet')}
          minLength={5}
          busy={act.isPending}
          error={act.error}
          onConfirm={(reason) => act.mutate({ kind: 'reject', text: reason }, { onSuccess: close })}
          onClose={close}
        />
      )}
      {r && action === 'cancel' && (
        <ConfirmDialog
          title={translate('Talebi geri çek')}
          text={translate('Talep tedarik eden tarafın listesinden düşer. Geri çekilen talep yeniden açılmaz; gerekirse yeni talep açın.')}
          confirmLabel={translate('Geri çek')}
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
          title={translate('Kararı geri al')}
          text={translate('Onay ya da ret kaldırılır, talep yeniden onay bekler.')}
          confirmLabel={translate('Kararı geri al')}
          busy={act.isPending}
          error={act.error}
          extra={blocker && <Button variant="outlined" onClick={() => onOpen(blocker)}>{translate('Engelleyen talebi aç')}</Button>}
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
  const { range, setRange, error: rangeError, today } = useUrlRange('last30', listDay(scope));
  const [direction, setDirection] = useUrlParam('yon');
  const [status, setStatus] = useUrlParam('durum');
  const [q, setQ] = useUrlParam('ara');
  const [archivedRaw, setArchived] = useUrlParam('arsiv');
  const archived = archivedRaw === '1';
  const filter = { branchId: scope.branchId, direction, status, q, from: range.from, to: range.to, archived };
  return { archived, setArchived, filter, range, setRange, rangeError, today, direction, setDirection, status, setStatus, q, setQ };
}

function RequestsTab({ scope, selected, setSelected, onOpen, onAdd }: { scope: StockScope; selected: Set<string>; setSelected(s: Set<string>): void; onOpen(id: string): void; onAdd(): void }) {
  const narrow = useNarrow();
  const { archived, setArchived, filter, range, setRange, rangeError, today, direction, setDirection, status, setStatus, q, setQ } = useRequestFilter(scope);
  const [rulesOpen, setRulesOpen] = useState(false);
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
  const selectable = (r: RequestView) => ((r.status === 'APPROVED' || r.status === 'PARTIAL') && r.can.ship) || (r.status === 'PENDING' && r.can.merge) || !!r.can.archive || !!r.can.unarchive;
  const archiveIds = visibleSelected.filter((r) => (archived ? r.can.unarchive : r.can.archive)).map((r) => r.id).slice(0, 100);
  const archiveRun = useAccountMutation((api, ids: string[]) => requestApi.archive(api, ids, !archived), REQUEST_INVALIDATE);

  return (
    <>
      <Filters>
        <BranchSelect branches={scope.branches} value={scope.branchId} onChange={scope.setBranchId} allLabel={translate('Bütün şubeler')} />
        <TextField select size="small" label={translate('Yön')} value={direction} onChange={(e) => setDirection(e.target.value)} sx={{ minWidth: 170 }}>
          <MenuItem value="">{translate('Tümü')}</MenuItem>
          <MenuItem value="IN">{translate('Benim taleplerim')}</MenuItem>
          <MenuItem value="OUT">{translate('Bana gelenler')}</MenuItem>
        </TextField>
        <TextField select size="small" label={translate('Durum')} value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 160 }}>
          <MenuItem value="">{translate('Tümü')}</MenuItem>
          <MenuItem value="WAITING">{translate('Karşılanmayı bekleyenler')}</MenuItem>
          {(Object.keys(REQUEST_STATUS_LABEL) as RequestStatus[]).map((k) => (
            <MenuItem key={k} value={k}>
              {translate(REQUEST_STATUS_LABEL[k])}
            </MenuItem>
          ))}
        </TextField>
        <SearchField value={q} onChange={setQ} placeholder={translate('Belge no, depo ya da ürün')} />
        <RangeFields range={range} onRange={setRange} today={today} />
        {(data?.canManageRules !== undefined || archived) && (
          <FormControlLabel
            control={
              <Checkbox
                checked={archived}
                onChange={(e) => {
                  setSelected(new Set());
                  setArchived(e.target.checked ? '1' : '');
                }}
              />
            }
            label={translate('Arşivdekiler')}
          />
        )}
        {data?.canManageRules && (
          <Button variant="outlined" onClick={() => setRulesOpen(true)}>
            {translate('Sipariş kuralları')}
          </Button>
        )}
      </Filters>
      <ErrorAlert error={archiveRun.error} />
      {rulesOpen && <RequestRulesDialog scope={scope} onClose={() => setRulesOpen(false)} />}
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
      {list.isPending && <Loading label={translate('Talepler yükleniyor|stok')} />}
      <ErrorAlert error={list.error ?? scope.list.error} />
      {data && (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label={translate('Talep|stok')} value={data.total.count} />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label={translate('Onay bekleyen')} value={data.total.pending} />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label={translate('Sevk bekleyen')} value={data.total.approved} />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label={translate('Sevk edilen')} value={data.total.shipped} />
            </Grid>
          </Grid>
          <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} gap={1} sx={{ mb: 1 }} role="toolbar" aria-label={translate('Seçili talepler')}>
            <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
              <Typography variant="body2" color="text.secondary">
                {selected.size ? translate('{size} talep seçili', { size: selected.size }) : translate('Toplu işlem için talepleri seçin')}
              </Typography>
              <Button size="small" variant="contained" startIcon={<LocalShippingOutlinedIcon />} disabled={shipIds.length === 0} onClick={() => setShipping(true)}>
                {translate('Sevk et')}{shipIds.length ? ` (${shipIds.length})` : ''}
              </Button>
              <Button size="small" variant="outlined" startIcon={<CallMergeIcon />} disabled={merge.ids.length < 2} onClick={() => setMerging(true)} title={merge.reason ?? undefined}>
                {translate('Birleştir')}{merge.ids.length ? ` (${merge.ids.length})` : ''}
              </Button>
              {archiveIds.length > 0 && (
                <Button
                  size="small"
                  variant="outlined"
                  disabled={archiveRun.isPending}
                  onClick={() =>
                    archiveRun.mutate(archiveIds, {
                      onSuccess: () => {
                        setSelected(new Set());
                        setNotice(archived ? translate('{n} talep arşivden çıkarıldı.', { n: archiveIds.length }) : translate('{n} talep arşivlendi.', { n: archiveIds.length }));
                      },
                    })
                  }
                >
                  {archived ? translate('Arşivden çıkar') : translate('Arşivle')} ({archiveIds.length})
                </Button>
              )}
              {selected.size > 0 && (
                <Button size="small" onClick={() => setSelected(new Set())}>
                  {translate('Seçimi temizle')}
                </Button>
              )}
            </Stack>
            <ExportButtons path={requestPaths.export(filter)} name="urun-talepleri" disabled={items.length === 0} />
          </Stack>
          {hiddenSelected > 0 && (
            <Alert severity="info" sx={{ mb: 1 }}>
              {translate('Seçili {n} talep bu süzgeçlerle listede görünmüyor; toplu işleme yalnız görünenler girer.', { n: hiddenSelected })}
            </Alert>
          )}
          {items.length === 0 ? (
            <EmptyState
              title={translate('Bu aralıkta ürün talebi yok')}
              text={data.canCreate ? translate('Başka bir depodan ürün istemek için yeni talep açın.') : translate('Süzgeçleri ya da tarih aralığını değiştirin.')}
              action={
                data.canCreate && (
                  <Button variant="contained" onClick={onAdd}>
                    {translate('Yeni talep|stok')}
                  </Button>
                )
              }
            />
          ) : narrow ? (
            <Stack spacing={1} role="list" aria-label={translate('Ürün talepleri')}>
              {items.map((r) => (
                <Card key={r.id} variant="outlined" role="listitem">
                  <Stack direction="row" alignItems="flex-start">
                    <Checkbox
                      checked={selected.has(r.id)}
                      disabled={!selectable(r)}
                      onChange={(e) => toggle(r.id, e.target.checked)}
                      slotProps={{ input: { 'aria-label': translate('{documentNo} seç', { documentNo: r.documentNo }) } }}
                    />
                    <CardActionArea onClick={() => onOpen(r.id)} sx={{ p: 1.25, pl: 0 }} aria-label={translate('{documentNo} ayrıntısı', { documentNo: r.documentNo })}>
                      <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1}>
                        <Typography variant="body2" fontWeight={600}>
                          {r.documentNo}
                        </Typography>
                        <RequestStatusChip status={r.status} preparing={r.preparing} />
                      </Stack>
                      <Typography variant="body2">
                        {r.branchName} · {r.warehouseName} ← {r.supplyBranchName} · {r.supplyWarehouseName}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {fmtDate(r.createdAt.slice(0, 10))} · {translate('{n} ürün', { n: r.lineCount })}
                        {r.neededDate ? translate(' · istenen {tarih}', { tarih: fmtDate(r.neededDate) }) : ''}
                        {r.transfer ? ` · ${r.transfer.documentNo}` : ''}
                        {r.ruleWarningCount ? ` · ${translate('{n} kural uyarısı', { n: r.ruleWarningCount })}` : ''}
                      </Typography>
                    </CardActionArea>
                  </Stack>
                </Card>
              ))}
            </Stack>
          ) : (
            <TableContainer component={Card}>
              <Table size="small" aria-label={translate('Ürün talepleri')}>
                <TableHead>
                  <TableRow>
                    <TableCell padding="checkbox">
                      <Checkbox
                        checked={allOn}
                        indeterminate={!allOn && visibleSelected.length > 0}
                        onChange={(e) => setSelected(new Set(e.target.checked ? items.filter(selectable).map((r) => r.id) : []))}
                        slotProps={{ input: { 'aria-label': translate('Tümünü seç') } }}
                      />
                    </TableCell>
                    <TableCell>{translate('Gün')}</TableCell>
                    <TableCell>{translate('Belge')}</TableCell>
                    <TableCell>{translate('Talep eden')}</TableCell>
                    <TableCell>{translate('Tedarik eden')}</TableCell>
                    <TableCell>{translate('İstenen tarih')}</TableCell>
                    <TableCell align="right">{translate('Ürün')}</TableCell>
                    <TableCell>{translate('Durum')}</TableCell>
                    <TableCell>{translate('Transfer')}</TableCell>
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
                          slotProps={{ input: { 'aria-label': translate('{documentNo} seç', { documentNo: r.documentNo }) } }}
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
                        <RequestStatusChip status={r.status} preparing={r.preparing} />
                        {!!r.ruleWarningCount && (
                          <Typography variant="caption" color="warning.main" display="block">
                            {translate('{n} kural uyarısı', { n: r.ruleWarningCount })}
                          </Typography>
                        )}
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
          supplyWarehouseId={items.find((r) => shipIds.includes(r.id))?.supplyWarehouseId ?? ''}
          labels={items.filter((r) => shipIds.includes(r.id)).map((r) => r.documentNo)}
          onClose={() => setShipping(false)}
          onDone={() => setSelected(new Set())}
        />
      )}
      {merging && (
        <ConfirmDialog
          title={translate('Talepleri birleştir')}
          text={translate('{n} talep en eski talepte tek belgede birleşir; aynı ürünün miktarları toplanır. Birleşen talepler listede "birleşti" olarak kalır.', { n: merge.ids.length })}
          confirmLabel={translate('Birleştir')}
          busy={mergeRun.isPending}
          error={mergeRun.error}
          onConfirm={() =>
            mergeRun.mutate(merge.ids, {
              onSuccess: (r) => {
                setMerging(false);
                setSelected(new Set());
                setNotice(translate('Talepler {documentNo} numaralı talepte birleşti.', { documentNo: r.documentNo }));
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
  const [rows, setRows] = useState(() => items.map((d) => ({ d, on: true, supplierId: d.lastSupplierId && active.some((s) => s.id === d.lastSupplierId) ? d.lastSupplierId : '', qty: String(d.shortage).replace('.', ',') })));
  const [done, setDone] = useState<{ id: string; no: string }[] | null>(null);
  const safe = useSafePost();
  const create = useAccountMutation(
    (api, body: { warehouseId: string; requestIds: string[]; lines: { productId: string; supplierId: string; quantity: number }[] }) =>
      safe.post<{ orders: { id: string; no: string }[] }>(api, '/purchasing/orders/from-stock-requests', body),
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
    <Dialog open onClose={create.isPending ? undefined : onClose} maxWidth="md" fullWidth fullScreen={narrow}>
      <DialogTitle>{translate('Eksikten satın alma siparişi')}</DialogTitle>
      <DialogContent inert={create.isPending}>
        {done ? (
          <Stack spacing={1}>
            <Alert severity="success">{translate('{n} taslak sipariş açıldı. Onaylayıp tedarikçiye Satın alma sayfasından gönderin.', { n: done.length })}</Alert>
            {done.map((o) => (
              <Link key={o.id} component={RouterLink} to={`${PURCHASING_PATH}?sekme=siparisler&siparis=${o.id}`}>
                {o.no}
              </Link>
            ))}
          </Stack>
        ) : (
          <Stack spacing={1.5} sx={{ mt: 0.5 }}>
            <Typography variant="body2" color="text.secondary">
              {translate('Tedarik deposundaki eksik, tedarikçi başına taslak siparişe dönüşür; notuna talep numaraları yazılır. Tedarikçi, ürünün son alındığı yerden önerilir.')}
            </Typography>
            {rows.map((r, i) => (
              <Stack key={r.d.productId} direction={narrow ? 'column' : 'row'} spacing={1} alignItems={narrow ? 'stretch' : 'center'}>
                <FormControlLabel
                  sx={{ flex: 1 }}
                  control={<Checkbox checked={r.on} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)))} />}
                  label={translate('{productName} · eksik {miktar} {unit}', { productName: r.d.productName, miktar: fmtQty(r.d.shortage), unit: r.d.unit })}
                />
                <TextField
                  select
                  size="small"
                  label={translate('Tedarikçi')}
                  sx={{ minWidth: 200 }}
                  value={r.supplierId}
                  disabled={!r.on}
                  onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, supplierId: e.target.value } : x)))}
                  slotProps={{ htmlInput: { 'aria-label': translate('{productName} tedarikçisi', { productName: r.d.productName }) } }}
                >
                  {active.map((s) => (
                    <MenuItem key={s.id} value={s.id}>
                      {s.name}
                    </MenuItem>
                  ))}
                </TextField>
                <QtyField
                  size="small"
                  label={translate('Miktar ({unit})', { unit: r.d.unit })}
                  sx={{ width: 130 }}
                  value={r.qty}
                  disabled={!r.on}
                  onChange={(qty) => setRows(rows.map((x, j) => (j === i ? { ...x, qty } : x)))}
                />
              </Stack>
            ))}
            {invalid && <Alert severity="info">{translate('Seçili her satıra tedarikçi ve sıfırdan büyük miktar girin.')}</Alert>}
            <ErrorAlert error={create.error} />
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={create.isPending}>{done ? translate('Kapat') : translate('Vazgeç')}</Button>
        {!done && (
          <Button variant="contained" onClick={submit} disabled={create.isPending || picked.length === 0 || invalid}>
            {translate('Sipariş aç')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Bekleyen talepler sekmesi
// ---------------------------------------------------------------------------

function DemandsTab({ scope, onPick, onOpen }: { scope: StockScope; onPick(d: PendingDemand): void; onOpen(id: string): void }) {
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
  const [sharing, setSharing] = useState<PendingDemand | null>(null);
  const shareButton = (d: PendingDemand) =>
    data?.canShare && d.shortage > 0 && d.pending > 0 && (
      <Button size="small" onClick={() => setSharing(d)} aria-label={translate('{urun} nasıl paylaştırılır?', { urun: d.productName })} sx={{ whiteSpace: 'nowrap', minHeight: { xs: 44, sm: 0 } }}>
        {translate('Paylaştır')}
      </Button>
    );

  return (
    <>
      <Filters>
        <BranchSelect branches={scope.branches} value={scope.branchId} onChange={scope.setBranchId} allLabel={translate('Bütün şubeler')} />
        <WarehouseSelect label={translate('Tedarik deposu')} warehouses={warehouses} value={validSupply} onChange={setSupplyId} allLabel={translate('Bütün depolar')} />
        <FormControlLabel control={<Checkbox checked={includePending} onChange={(e) => setPendingRaw(e.target.checked ? '1' : '0')} />} label={translate('Onay bekleyenleri de say')} />
        <FormControlLabel control={<Checkbox checked={onlyShort} onChange={(e) => setOnlyShort(e.target.checked)} />} label={translate('Yalnız eksik olanlar')} />
      </Filters>
      {list.isPending && <Loading label={translate('Bekleyen talepler yükleniyor')} />}
      <ErrorAlert error={list.error} />
      {data && (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 4 }}>
              <StatTile label={translate('Ürün')} value={data.total.products} />
            </Grid>
            <Grid size={{ xs: 4 }}>
              <StatTile label={translate('Eksik ürün')} value={data.total.short} />
            </Grid>
            <Grid size={{ xs: 4 }}>
              <StatTile label={translate('Talep|stok')} value={data.total.requests} />
            </Grid>
          </Grid>
          <Stack direction="row" justifyContent="flex-end" spacing={1} sx={{ mb: 1 }}>
            {canOrder && (
              <Button size="small" variant="outlined" disabled={!validSupply || shortItems.length === 0} onClick={() => setOrdering(true)} title={validSupply ? undefined : translate('Önce tedarik deposunu seçin')}>
                {translate('Eksikten satın alma siparişi')}
              </Button>
            )}
            <ExportButtons path={requestPaths.demandsExport(filter)} name="bekleyen-talepler" disabled={data.items.length === 0} />
          </Stack>
          {items.length === 0 ? (
            <EmptyState title={translate('Bekleyen talep yok')} text={onlyShort ? translate('Eksik kalan ürün yok; bütün talepler mevcut stokla karşılanabiliyor.') : translate('Size gelen onaylı ya da onay bekleyen talep olduğunda burada ürün bazında toplanır.')} />
          ) : narrow ? (
            <Stack spacing={1} role="list" aria-label={translate('Bekleyen talepler')}>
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
                    {d.shortage > 0 && <Chip size="small" color="error" label={translate('Eksik {miktar} {unit}', { miktar: fmtQty(d.shortage), unit: d.unit })} />}
                  </Stack>
                  <Typography variant="caption" color="text.secondary" display="block">
                    {d.supplyWarehouseName} · {d.branches.join(', ')}
                  </Typography>
                  <Typography variant="body2" sx={{ mt: 0.5 }}>
                    {translate('İstenen {istenen} · mevcut {mevcut}', { istenen: fmtQty(d.quantity), mevcut: `${fmtQty(d.available)} ${d.unit}` })}
                  </Typography>
                  <Button size="small" sx={{ mt: 0.5, px: 0 }} onClick={() => onPick(d)} aria-label={translate('{urun}: {n} talebi seç', { urun: d.productName, n: d.requestCount })}>
                    {translate('{n} talebi seç', { n: d.requestCount })}
                  </Button>
                  {shareButton(d)}
                </Card>
              ))}
            </Stack>
          ) : (
            <TableContainer component={Card}>
              <Table size="small" aria-label={translate('Bekleyen talepler')}>
                <TableHead>
                  <TableRow>
                    <TableCell>{translate('Ürün')}</TableCell>
                    <TableCell>{translate('Tedarik deposu')}</TableCell>
                    <TableCell align="right">{translate('İstenen')}</TableCell>
                    <TableCell align="right">{translate('Onaylı')}</TableCell>
                    <TableCell align="right">{translate('Onay bekleyen')}</TableCell>
                    <TableCell align="right">{translate('Mevcut')}</TableCell>
                    <TableCell align="right">{translate('Eksik|miktar')}</TableCell>
                    <TableCell>{translate('Şubeler')}</TableCell>
                    <TableCell>{translate('İlk istenen')}</TableCell>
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
                          {short ? <span aria-label={translate('Eksik {miktar} {unit}', { miktar: fmtQty(d.shortage), unit: d.unit })}>{fmtQty(d.shortage)}</span> : '–'}
                        </TableCell>
                        <TableCell>{d.branches.join(', ')}</TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{d.neededDate ? fmtDate(d.neededDate) : '–'}</TableCell>
                        <TableCell>
                          <Button size="small" onClick={() => onPick(d)} aria-label={translate('{urun}: {n} talebi seç', { urun: d.productName, n: d.requestCount })} sx={{ whiteSpace: 'nowrap' }}>
                            {translate('{n} talep', { n: d.requestCount })}
                          </Button>
                          {shareButton(d)}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableContainer>
          )}
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
            {translate('Eksik = istenen toplam − depodaki mevcut. Satırdaki düğme ilgili talepleri seçip Talepler sekmesine geçer; oradan onaylıları sevk edebilirsiniz.')}
          </Typography>
        </>
      )}
      {ordering && meta.data && <DemandOrderDialog warehouseId={validSupply} items={shortItems} suppliers={meta.data.suppliers} onClose={() => setOrdering(false)} />}
      {sharing && (
        <ShareDialog
          supplyWarehouseId={sharing.supplyWarehouseId}
          productId={sharing.productId}
          productName={sharing.productName}
          onClose={() => setSharing(null)}
          onOpen={(id) => {
            setSharing(null);
            onOpen(id);
          }}
        />
      )}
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
  const aware = meta.data?.canManageRules !== undefined;
  const current = tab === 'bekleyen' ? 'bekleyen' : 'talepler';

  return (
    <>
      <PageHeader
        title={translate('Ürün talepleri')}
        subtitle={translate('Başka depodan ürün isteyin; tedarik eden onaylar, birleştirir ve tek tıkla transfer olarak sevk eder.')}
        action={
          canCreate && (
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setAdding(true)}>
              {translate('Yeni talep|stok')}
            </Button>
          )
        }
      />
      <Tabs value={current} onChange={(_, v: string) => setTab(v === 'talepler' ? '' : v)} sx={{ mb: 2 }} variant="scrollable" allowScrollButtonsMobile aria-label={translate('Ürün talepleri sekmeleri')}>
        <Tab value="talepler" label={translate('Talepler')} />
        <Tab value="bekleyen" label={translate('Bekleyen talepler')} />
      </Tabs>
      {created && (
        <Alert severity="success" sx={{ mb: 2 }} onClose={() => setCreated(null)}>
          {translate('{belge} numaralı talep gönderildi.', { belge: created })}
        </Alert>
      )}
      {current === 'talepler' ? (
        <RequestsTab scope={scope} selected={selected} setSelected={setSelected} onOpen={setOpenId} onAdd={() => setAdding(true)} />
      ) : (
        <DemandsTab
          scope={scope}
          onOpen={setOpenId}
          onPick={(d) => {
            setSelected(new Set(d.requestIds));
            setStatus('');
            setTab('');
          }}
        />
      )}
      {adding && <RequestDialog scope={scope} aware={aware} onClose={() => setAdding(false)} onSaved={(r) => setCreated(r.documentNo)} />}
      {openId && <RequestDetailDialog key={openId} id={openId} scope={scope} aware={aware} onClose={() => setOpenId(null)} onOpen={setOpenId} />}
    </>
  );
}
