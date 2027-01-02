/**
 * Depo transferi (50. aşama). Kaynak depodan çıkış, hedef depoya giriş tek
 * belgedir. Aynı şubede hemen teslim alınır; başka şubeye giden transfer
 * hedef teslim alana kadar "yolda" kalır. Gider ve kasa modülü açıksa başka
 * şubeye giden transfer için irsaliye ve faturalar kendiliğinden oluşur.
 */
import { pricedTotal } from '../../../lib/stock';
import { fmtEntryPrice } from './entryPrice';
import { useQueryClient } from '@tanstack/react-query';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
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
  LinearProgress,
  Divider,
  FormControlLabel,
  Grid,
  IconButton,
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
  Typography,
} from '@mui/material';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import { useStockCreate, useStockSave } from './useStockCreate';
import { ApiError } from '../../../api/client';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { StatTile, StatusBadge } from '../../../components/ui';
import { useFormDraft } from '../../../lib/formDraft';
import { fmtDate, fmtDateTime, fmtPct } from '../../../lib/format';
import { saveBlob } from '../../../lib/download';
import { useAccountMutation } from '../../../lib/queries';
import { useSession } from '../../../lib/session';
import { fmtQty, type LookupProduct, parseQty, stockQs, useProductLookup } from '../../../lib/stock';
import {
  discountBpOf,
  INVOICE_KIND_LABEL,
  STOCK2_INVALIDATE,
  TRANSFER_STATUS_LABEL,
  type TransferDetail,
  transferLineTotal,
  type TransferRow,
  type TransferStatus,
  useTransfer,
  useTransfers,
  useTransferTargets,
} from '../../../lib/stock2';
import {
  initialWarehouse,
  BranchSelect,
  DayField,
  ExportButtons,
  Filters,
  kurusOf,
  amountTotal,
  Money,
  MoneyField,
  numCell,
  ProductPicker,
  QtyField,
  RangeFields,
  ReasonDialog,
  SearchField,
  type StockScope,
  tlInput,
  todayKey,
  unitsOfFamily,
  useStockScope,
  useUrlParam,
  useUrlRange,
  WarehouseSelect,
  BOLD_MARK,
  withBold,
  warehouseDay,
  listDay,
} from './common';
import { ReceiptSummary, ReceiveDialog, ReceivedNote, TransferDifferencesView } from './TransferShipping';
import { percentText, PriceOrigin, PriceRulesDialog, suggestionNote, useSuggestedPrices } from './TransferPrices';
import { emptyStage, isOpenWork, OPEN_WORK, OpenWorkChips, planBody, PlanFields, planOf, planText, StageActions, stageBody, StageFields, StageMarks, StageSummary } from './TransferStages';
import { t as translate } from '../../../i18n';

const TONE: Record<TransferStatus, 'behind' | 'ahead' | 'info'> = { PREPARING: 'info', IN_TRANSIT: 'behind', RECEIVED: 'ahead', CANCELLED: 'info' };

interface LineDraft {
  id?: string;
  key: number;
  productId: string;
  quantity: string;
  unitId: string;
  price: string;
  discount: string;
  /** Elle yazılmayan fiyat ve iskonto öneridir: gönderilmez, sunucu uygular. */
  priceTouched?: boolean;
  discountTouched?: boolean;
  /** Hazır taslakta gönderilecek parti; ürün ya da kaynak depo değişince kalkar. */
  lot?: { id: string; no: string };
}

let lineSeq = 0;
const emptyLine = (): LineDraft => ({ key: ++lineSeq, productId: '', quantity: '', unitId: '', price: '', discount: '' });

/** Başka ekranın hazırladığı taslak (ör. son gününe kadar bitmeyecek parti). */
interface TransferDraft {
  warehouseId: string;
  /** Hedef şube; depo, şubenin ilk hedef deposudur. */
  branchId: string;
  /** Hedef depo belliyse (ör. üretimin malzeme deposu). */
  targetWarehouseId?: string;
  productId: string;
  unitId: string;
  quantity: number;
  lotId?: string;
  lotNo?: string;
}

function TransferDialog({ scope, selectedWarehouse, editing, draft, onClose }: { selectedWarehouse?: string; scope: StockScope; editing?: TransferDetail; draft?: TransferDraft; onClose(): void }) {
  const qc = useQueryClient();
  const warehouses = scope.warehouses;
  const [sourceId, setSourceId] = useState(() => editing?.sourceWarehouseId
    // Hazırlanan transferin kaynağı üstteki şube seçimine bağlı değildir.
    ?? (draft && warehouses.find((w) => !w.archived && w.id === draft.warehouseId)?.id)
    ?? initialWarehouse(scope, draft ? '' : (selectedWarehouse ?? '')));
  const [chosenTarget, setTargetId] = useState<string | null>(editing?.targetWarehouseId ?? (draft ? null : ''));
  // Gün seçilmediyse deponun şubesinde süren iş günüdür.
  const [pickedTransferDate, setTransferDate] = useState<string | null>(editing?.transferDate ?? null);
  const transferDate = pickedTransferDate ?? warehouseDay(scope, sourceId);
  const [note, setNote] = useState(editing?.note ?? '');
  const [vat, setVat] = useState(String(editing?.vatRate ?? 10));
  const [receiveNow, setReceiveNow] = useState<boolean | null>(null);
  const [invoiced, setInvoiced] = useState(false);
  const [lines, setLines] = useState<LineDraft[]>(() =>
    editing
      ? [
          ...editing.lines.map((l) => ({
            key: ++lineSeq,
            id: l.id,
            productId: l.productId,
            quantity: String(l.quantity).replace('.', ','),
            unitId: l.unitId,
            price: tlInput(l.unitPrice),
            discount: l.discountBp ? percentText(l.discountBp) : '',
            priceTouched: true,
            discountTouched: true,
          })),
          emptyLine(),
        ]
      : draft
        ? [{ ...emptyLine(), productId: draft.productId, unitId: draft.unitId, quantity: String(draft.quantity).replace('.', ','), ...(draft.lotId ? { lot: { id: draft.lotId, no: draft.lotNo ?? '' } } : {}) }, emptyLine()]
        : [emptyLine()],
  );
  const [stage, setStage] = useState(emptyStage);
  const [plan, setPlan] = useState(() => planOf(editing));
  const [error, setError] = useState<string | null>(null);
  const [shortage, setShortage] = useState<string | null>(null);
  const source = warehouses.find((w) => w.id === sourceId);
  const lookup = useProductLookup(source?.businessId);
  const targets = useTransferTargets(editing ? '' : sourceId);
  const targetList = targets.data?.items ?? [];
  const targetId = chosenTarget ?? (targetList.find((t) => t.id === draft?.targetWarehouseId) ?? targetList.find((t) => t.branchId === draft?.branchId))?.id ?? '';
  const target = targetList.find((t) => t.id === targetId);
  const products = lookup.data?.items ?? [];
  const units = lookup.data?.units ?? [];
  const sameBranch = editing ? editing.sourceBranchId === editing.targetBranchId : !!target?.sameBranch;
  const canInvoice = !editing && !!targets.data?.financeActive && !!target && !target.sameBranch;
  const { create, close, confirmation, request } = useStockCreate(onClose, '/stock/transfers', STOCK2_INVALIDATE);
  const save = useStockSave(
    (api, body: Record<string, unknown>) => (editing ? api.put<TransferDetail>(`/stock/transfers/${editing.id}`, body) : create<TransferDetail>(body)),
    STOCK2_INVALIDATE,
  );
  const kept = useFormDraft({
    form: editing || draft ? null : 'transfer',
    request,
    value: lines.some((l) => l.productId) || note.trim() ? { sourceId, chosenTarget, transferDate, note, vat, receiveNow, invoiced, stage, lines } : null,
    save,
    usable: (v) => !v.sourceId || warehouses.some((w) => w.id === v.sourceId),
    restore: (v) => {
      setSourceId(v.sourceId);
      setTargetId(v.chosenTarget);
      setTransferDate(v.transferDate);
      setNote(v.note);
      setVat(v.vat);
      setReceiveNow(v.receiveNow);
      setInvoiced(v.invoiced);
      setStage(v.stage);
      setLines(v.lines.map((l) => ({ ...l, key: emptyLine().key })));
    },
  });
  const preparing = editing ? editing.status === 'PREPARING' : stage.prepare;
  const suggesting = editing ? editing.lines.some((l) => l.priceSource !== undefined) : !!targets.data?.acceptsPriceSuggestions;
  const prices = useSuggestedPrices({ sourceWarehouseId: sourceId, targetWarehouseId: targetId, transferDate }, lines, suggesting);
  /** Satırda görünen fiyat ve iskonto: elle yazılan, yoksa öneri. */
  const shown = (l: LineDraft) => {
    if (!suggesting) return { price: l.price, discount: l.discount, exact: null };
    const s = prices.of(l);
    return {
      price: l.priceTouched ? l.price : tlInput(s?.unitPrice),
      discount: l.discountTouched ? l.discount : s?.discountBp ? percentText(s.discountBp) : '',
      exact: l.priceTouched && l.price.trim() ? null : (s?.exactUnitPrice ?? s?.unitPrice ?? null),
    };
  };
  const setUnit = (l: LineDraft, unitId: string) => {
    // Kayıtlı satırın fiyatı eski birimindir: birim değişince öneri yeniden gelir. Fiyatı göremeyende satır olduğu gibi kalır, sunucu çevirir.
    const stale = suggesting && !!l.id && !!l.price;
    setLine(l.key, { unitId, ...(stale ? { priceTouched: false, discountTouched: false } : {}) });
  };
  const setLine = (key: number, patch: Partial<LineDraft>) => setLines((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const pick = (key: number, p: LookupProduct | null) =>
    setLines((all) => {
      const next = all.map((l) => (l.key === key ? { ...l, productId: p?.id ?? '', unitId: p ? p.unitId : '', lot: undefined, price: p ? tlInput(p.lastCost) : '', ...(suggesting ? { discount: '' } : {}), priceTouched: false, discountTouched: false } : l));
      const last = next[next.length - 1];
      return p && last.key === key && next.length < 200 ? [...next, emptyLine()] : next;
    });
  const filled = lines.filter((l) => l.productId);
  const preview = amountTotal(filled.map(l => {
    const quantity = parseQty(l.quantity);
    const original = editing?.lines.find((row) => row.id === l.id);
    const now = shown(l);
    const input = now.exact ?? kurusOf(now.price);
    const price = original && original.productId === l.productId && original.unitId === l.unitId && input === original.unitPrice
      ? original.exactUnitPrice ?? input : input;
    const discount = discountBpOf(now.discount);
    return quantity == null || price == null || discount == null ? null : transferLineTotal(quantity, price, discount);
  }));

  const submit = (force: boolean) => {
    if (!sourceId || (!editing && !source)) return setError(translate('Kaynak depoyu seçin.'));
    if (!editing && !targetId) return setError(translate('Hedef depoyu seçin.'));
    if (filled.length === 0) return setError(translate('En az bir ürün satırı ekleyin.'));
    const vatRate = Number(vat);
    if (!Number.isInteger(vatRate) || vatRate < 0 || vatRate > 100) return setError(translate('KDV oranını 0 ile 100 arasında tam sayı olarak girin.'));
    const out: Record<string, unknown>[] = [];
    for (const [i, l] of filled.entries()) {
      const name = products.find((p) => p.id === l.productId)?.name ?? translate('{sira}. satır', { sira: i + 1 });
      const quantity = parseQty(l.quantity);
      if (!quantity || quantity <= 0) return setError(translate('{name}: miktarı sıfırdan büyük bir sayı olarak girin.', { name }));
      if (!l.unitId) return setError(translate('{name}: birimi seçin.', { name }));
      const typedPrice = !suggesting || l.priceTouched ? l.price.trim() : '';
      const unitPrice = typedPrice ? kurusOf(typedPrice) : null;
      if (typedPrice && unitPrice === null) return setError(translate('{name}: birim fiyatı geçerli bir tutar olarak girin.', { name }));
      const discountBp = discountBpOf(shown(l).discount);
      if (discountBp === null) return setError(translate('{name}: iskontoyu 0 ile 100 arasında yüzde olarak girin.', { name }));
      // Yuvarlanmış öneriyi geri göndermek elle değişiklik sayılır: dokunulmayan alan hiç gitmez.
      const sendPrice = !suggesting || (!!l.priceTouched && (unitPrice !== null || !!l.id));
      const sendDiscount = !suggesting || !!l.discountTouched;
      out.push({ ...(l.id ? { id: l.id } : {}), productId: l.productId, quantity, unitId: l.unitId, ...(sendPrice ? { unitPrice } : {}), ...(sendDiscount ? { discountBp } : {}), ...(l.lot ? { lotId: l.lot.id } : {}) });
    }
    setError(null);
    setShortage(null);
    const body: Record<string, unknown> = { transferDate, note: note.trim() || undefined, vatRate, lines: out, ...(force ? { force: true } : {}) };
    if (!editing) {
      body.sourceWarehouseId = sourceId;
      body.targetWarehouseId = targetId;
      if (receiveNow !== null && !preparing) body.receiveNow = receiveNow;
      if (canInvoice && invoiced && !preparing) body.invoiced = true;
      if (targets.data?.acceptsPreparing) Object.assign(body, stageBody(stage, !sameBranch));
    } else if (editing.plannedAt !== undefined) Object.assign(body, planBody(plan, editing));
    save.mutate(body, {
      onSuccess: () => {
        kept.clear();
        onClose();
      },
      onError: (e) => {
        if (e instanceof ApiError && e.code === 'INSUFFICIENT_STOCK') setShortage(e.message);
        else if (e instanceof ApiError && e.status === 409 && e.code !== 'REQUEST_ID_REUSED')
          for (const k of STOCK2_INVALIDATE) void qc.invalidateQueries({ queryKey: [k] });
      },
    });
  };
  const saveError = save.error instanceof ApiError && save.error.code === 'INSUFFICIENT_STOCK' ? null : save.error;
  const effectiveReceive = receiveNow ?? sameBranch;

  return (
    <Dialog open onClose={save.isPending ? undefined : close} maxWidth="lg" fullWidth>
      <DialogTitle>{editing ? translate('Transferi düzenle: {belge}', { belge: editing.documentNo }) : translate('Depo transferi')}</DialogTitle>
      <DialogContent inert={save.isPending} sx={{ '&&': { pt: 1.5 } }}>
        {kept.notice}
        <Grid container spacing={2} sx={{ mt: 0 }}>
          <Grid size={{ xs: 12, sm: 6, md: 4 }}>
            <WarehouseSelect
              label={translate('Kaynak depo')}
              warehouses={warehouses}
              value={sourceId}
              onChange={(id) => {
                if (source && warehouses.find((w) => w.id === id)?.businessId !== source.businessId) setLines([emptyLine()]);
                else setLines((all) => all.map((l) => ({ ...l, lot: undefined })));
                setSourceId(id);
                setTargetId(source ? '' : chosenTarget);
                setShortage(null);
              }}
              required
              fullWidth
              disabled={!!editing}
            />
          </Grid>
          <Grid size={{ xs: 12, sm: 6, md: 4 }}>
            {editing ? (
              <TextField size="small" label={translate('Hedef depo')} value={`${editing.targetBranchName} · ${editing.targetWarehouseName}`} disabled fullWidth />
            ) : (
              <TextField select size="small" label={translate('Hedef depo')} value={targetList.some((t) => t.id === targetId) ? targetId : ''} onChange={(e) => setTargetId(e.target.value)} required fullWidth disabled={!sourceId}>
                {targetList.map((t) => (
                  <MenuItem key={t.id} value={t.id}>
                    {t.sameBranch ? t.name : `${t.crossBusiness ? `${t.businessName} · ` : ''}${t.branchName} · ${t.name}`}
                  </MenuItem>
                ))}
              </TextField>
            )}
          </Grid>
          <Grid size={{ xs: 6, md: 2 }}>
            <DayField label={preparing ? translate('Hazırlama günü') : translate('Transfer günü')} value={transferDate} onChange={setTransferDate} max={todayKey()} required fullWidth />
          </Grid>
          <Grid size={{ xs: 6, md: 2 }}>
            <TextField size="small" label={translate('KDV (%)')} value={vat} onChange={(e) => setVat(e.target.value)} fullWidth slotProps={{ htmlInput: { inputMode: 'numeric' } }} />
          </Grid>
        </Grid>
        {target?.crossBusiness && (
          <Alert severity="info" sx={{ mt: 2 }}>
            {translate('Hedef başka işletmede. Ürünler hedef işletmede önce stok koduyla, bulunamazsa adıyla eşleştirilir; eşleşen kart yoksa önce hedef işletmede kartı açın.')}
          </Alert>
        )}
        <Typography variant="subtitle2" sx={{ mt: 2.5, mb: 1 }}>
          {translate('Ürünler')}
        </Typography>
        {!source ? (
          <Alert severity="info">{translate('Ürün eklemek için önce kaynak depoyu seçin.')}</Alert>
        ) : lookup.isPending ? (
          <Loading rows={2} />
        ) : (
          <Stack spacing={1.25} role="group" aria-label={translate('Transfer satırları')}>
            {lines.map((l, i) => {
              const p = products.find((x) => x.id === l.productId);
              const now = shown(l);
              const options = p ? unitsOfFamily(units, p.family, p.unitId) : [];
              return (
                <Box key={l.key} sx={{ display: 'grid', gap: 1, alignItems: 'start', gridTemplateColumns: { xs: '1fr 1fr', md: prices.hidden ? 'minmax(200px, 3fr) 110px 100px 100px 40px' : 'minmax(200px, 3fr) 110px 100px 150px 100px 40px' } }}>
                  <Box sx={{ gridColumn: { xs: '1 / -1', md: 'auto' } }}>
                    <ProductPicker products={products} value={l.productId} onChange={(prod) => pick(l.key, prod)} label={translate('{sira}. ürün', { sira: i + 1 })} fullWidth />
                    {l.lot && (
                      <Chip size="small" sx={{ mt: 0.5 }} label={translate('Yalnız {parti} partisi gider', { parti: l.lot.no })} onDelete={() => setLine(l.key, { lot: undefined })} />
                    )}
                  </Box>
                  <QtyField label={translate('Miktar')} value={l.quantity} onChange={(quantity) => setLine(l.key, { quantity })} disabled={!p} slotProps={{ htmlInput: { 'aria-label': translate('{sira}. satır miktar', { sira: i + 1 }) } }} />
                  <TextField select size="small" label={translate('Birim')} value={options.some((u) => u.id === l.unitId) ? l.unitId : ''} onChange={(e) => setUnit(l, e.target.value)} disabled={!p}>
                    {options.map((u) => (
                      <MenuItem key={u.id} value={u.id}>
                        {u.abbreviation}
                      </MenuItem>
                    ))}
                  </TextField>
                  {!prices.hidden && (
                    <Box>
                      <MoneyField label={translate('Birim fiyat')} value={now.price} onChange={(price) => setLine(l.key, { price, priceTouched: true, ...(l.discountTouched ? {} : { discount: now.discount, discountTouched: true }) })} disabled={!p} helperText={suggesting ? suggestionNote(prices.of(l), !!l.priceTouched, prices.markupBp) : undefined} fullWidth slotProps={{ htmlInput: { 'aria-label': translate('{sira}. satır birim fiyat', { sira: i + 1 }) } }} />
                      {suggesting && l.priceTouched && prices.of(l)?.unitPrice != null && (
                        <Button size="small" onClick={() => setLine(l.key, { priceTouched: false, discountTouched: false })} aria-label={translate('{sira}. satırda öneriye dön', { sira: i + 1 })}>
                          {translate('Öneriye dön')}
                        </Button>
                      )}
                    </Box>
                  )}
                  <TextField size="small" label={translate('İskonto %')} value={now.discount} onChange={(e) => setLine(l.key, { discount: e.target.value, discountTouched: true })} disabled={!p} slotProps={{ htmlInput: { inputMode: 'decimal', 'aria-label': translate('{sira}. satır iskonto', { sira: i + 1 }) } }} />
                  <IconButton size="small" aria-label={translate('{sira}. satırı sil', { sira: i + 1 })} disabled={lines.length === 1} onClick={() => setLines((all) => all.filter((x) => x.key !== l.key))} sx={{ mt: 0.25 }}>
                    <DeleteOutlineIcon fontSize="small" />
                  </IconButton>
                </Box>
              );
            })}
            <Stack direction="row" justifyContent="space-between" alignItems="center">
              <Button size="small" startIcon={<AddIcon />} onClick={() => setLines((all) => [...all, emptyLine()])} disabled={lines.length >= 200}>
                {translate('Satır ekle')}
              </Button>
              <Typography variant="body2">
                {withBold(translate('{n} ürün · Tutar (KDV hariç) {tutar}', { n: filled.length, tutar: BOLD_MARK }), <Money v={preview} />)}
              </Typography>
            </Stack>
            <Typography variant="caption" color="text.secondary">
              {translate('Barkod okuyucuyla ürün kutusuna okutun ya da stok kodunu yazın: ürün seçilir ve yeni satır açılır.')}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {prices.hidden
                ? translate('Fiyatı görme yetkiniz yok; transfer önerilen fiyatla kaydedilir.')
                : !suggesting
                  ? translate('Birim fiyat boş bırakılırsa ürünün son alış fiyatı kullanılır. Hedef depoda maliyet bu fiyattan yazılır.')
                  : targetId
                    ? translate('Fiyat sırayla depo çiftinin kuralından, ürün kartındaki şube fiyatından ya da maliyetten gelir. Elle yazdığınız fiyat değişmez.')
                    : translate('Hedef depoyu seçince önerilen fiyatlar gelir.')}
            </Typography>
          </Stack>
        )}
        <Stack spacing={0.5} sx={{ mt: 2 }}>
          <TextField size="small" label={translate('Not')} value={note} onChange={(e) => setNote(e.target.value)} slotProps={{ htmlInput: { maxLength: 500 } }} />
          {editing
            ? editing.plannedAt !== undefined && (
                <Box sx={{ pt: 1 }}>
                  <PlanFields value={plan} onChange={setPlan} />
                </Box>
              )
            : target && targets.data?.acceptsPreparing && <StageFields value={stage} onChange={setStage} otherBranch={!target.sameBranch} />}
          {!editing && target && !preparing && (
            <FormControlLabel
              control={<Checkbox checked={effectiveReceive} onChange={(e) => setReceiveNow(e.target.checked)} />}
              label={sameBranch ? translate('Hedef depoya hemen gir') : translate('Hedef şube teslim almış say (beklemeden girer)')}
            />
          )}
          {canInvoice && !preparing && <FormControlLabel control={<Checkbox checked={invoiced} onChange={(e) => setInvoiced(e.target.checked)} />} label={translate('İrsaliye ve faturaları da oluştur (kaynakta satış faturası ve irsaliye, hedefte alış faturası)')} />}
        </Stack>
        <Box sx={{ mt: 2 }}>
          {error && <Alert severity="error">{error}</Alert>}
          {shortage && (
            <Alert
              severity="warning"
              action={
                <Button color="inherit" size="small" disabled={save.isPending} onClick={() => submit(true)}>
                  {translate('Yine de gönder')}
                </Button>
              }
            >
              {shortage}{' '}{translate('Kaynak depoda kayıtlı stok yetersiz görünüyor. Ürün gerçekten gönderildiyse yine de kaydedebilirsiniz; bakiye eksiye düşer ve sayımla düzeltilir.')}
            </Alert>
          )}
          <ErrorAlert error={saveError ?? lookup.error ?? targets.error ?? prices.error} />
        </Box>
      </DialogContent>
      {confirmation}
      {save.isPending && <LinearProgress />}
      <DialogActions>
        <Button disabled={save.isPending} onClick={close}>{translate('Vazgeç')}</Button>
        <Button variant="contained" onClick={() => submit(false)} disabled={save.isPending || (saveError instanceof ApiError && saveError.status === 409 && saveError.code !== 'REQUEST_ID_REUSED')}>
          {editing ? translate('Değişiklikleri kaydet') : preparing ? translate('Sevkiyatı hazırla') : translate('Transferi kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function TransferDetailDialog({ id, scope, onClose }: { id: string; scope: StockScope; onClose(): void }) {
  const transfer = useTransfer(id);
  const t = transfer.data;
  const { api: sessionApi } = useSession();
  const [cancelling, setCancelling] = useState(false);
  const [editing, setEditing] = useState(false);
  const [receiving, setReceiving] = useState(false);
  const act = useAccountMutation((api, v: { path: string; body?: unknown }) => api.post<TransferDetail>(`/stock/transfers/${id}/${v.path}`, v.body ?? {}), STOCK2_INVALIDATE);
  // Teslim farkı iade tutanağı: indirilir (kayıt yazmaz).
  const note = useMutation({
    networkMode: 'always',
    mutationFn: async () => {
      const r = await sessionApi.download(`/stock/transfers/${id}/difference-note`, 'iade-tutanagi.pdf');
      saveBlob(r.blob, r.filename);
    },
  });
  const draft = useAccountMutation((api) => api.post<{ invoices: { id: string }[] }>(`/stock/transfers/${id}/difference-invoice`, {}), [...STOCK2_INVALIDATE, 'ledger-invoices']);
  if (editing && t) return <TransferDialog scope={scope} editing={t} onClose={() => setEditing(false)} />;
  return (
    <Dialog open onClose={act.isPending || note.isPending || draft.isPending ? undefined : onClose} maxWidth="md" fullWidth sx={t?.handover ? {
      '@media print': {
        '& .MuiDialogActions-root, & .MuiBackdrop-root': { display: 'none' },
        '& .MuiDialog-container, & .MuiDialog-paper, & .MuiDialogContent-root, & .MuiTableContainer-root': {
          display: 'block', overflow: 'visible', height: 'auto', maxHeight: 'none', boxShadow: 'none',
        },
        '& tr': { breakInside: 'avoid' },
      },
    } : undefined}>
      <DialogTitle>{t ? translate('Transfer {belge}', { belge: t.documentNo }) : translate('Transfer')}</DialogTitle>
      <DialogContent>
        {transfer.isPending && <Loading />}
        <ErrorAlert error={transfer.error ?? act.error} />
        {t && (
          <Stack spacing={2}>
            <Stack direction="row" spacing={1} alignItems="center">
              <StatusBadge status={TONE[t.status]} label={translate(TRANSFER_STATUS_LABEL[t.status])} />
              {t.hasDifference && <Chip size="small" color="warning" label={translate('Farklı teslim')} />}
              <Typography variant="body2" color="text.secondary">
                {fmtDate(t.transferDate)} · {t.sentByName ?? t.preparedByName}
              </Typography>
            </Stack>
            <Grid container spacing={2}>
              <Grid size={{ xs: 12, sm: 6 }}>
                <Typography variant="caption" color="text.secondary">
                  {translate('Kaynak')}
                </Typography>
                <Typography>
                  {t.crossBusiness ? `${t.sourceBusinessName} · ` : ''}
                  {t.sourceBranchName} · {t.sourceWarehouseName}
                </Typography>
              </Grid>
              <Grid size={{ xs: 12, sm: 6 }}>
                <Typography variant="caption" color="text.secondary">
                  {translate('Hedef|varış')}
                </Typography>
                <Typography>
                  {t.crossBusiness ? `${t.targetBusinessName} · ` : ''}
                  {t.targetBranchName} · {t.targetWarehouseName}
                </Typography>
              </Grid>
            </Grid>
            <StageSummary transfer={t} />
            {t.receivedAt && (
              <Typography variant="body2">
                {translate('{kisi} {zaman} teslim aldı.', { kisi: t.receivedByName ?? '', zaman: fmtDateTime(t.receivedAt) })}
              </Typography>
            )}
            {t.cancelledAt && (
              <Alert severity="info">
                {translate('{kisi} {zaman} iptal etti. Gerekçe: {gerekce}', { kisi: t.cancelledByName ?? '', zaman: fmtDateTime(t.cancelledAt), gerekce: t.cancelReason ?? '' })}
              </Alert>
            )}
            <TableContainer component={Card} variant="outlined">
              <Table size="small" aria-label={translate('Transfer satırları')}>
                <TableHead>
                  <TableRow>
                    <TableCell>{translate('Ürün')}</TableCell>
                    <TableCell align="right">{translate('Miktar')}</TableCell>
                    <TableCell align="right">{translate('Birim fiyat')}</TableCell>
                    <TableCell align="right">{translate('İskonto')}</TableCell>
                    <TableCell align="right">{translate('Tutar')}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {t.lines.map((l) => (
                    <TableRow key={l.id}>
                      <TableCell>
                        {l.productName}
                        {l.targetProductName !== l.productName && (
                          <Typography variant="caption" color="text.secondary" display="block">
                            {translate('Hedefte: {urun} ({miktar})', { urun: l.targetProductName, miktar: `${fmtQty(l.targetQuantity)} ${l.targetUnit}` })}
                          </Typography>
                        )}
                        <PriceOrigin line={l} />
                      </TableCell>
                      <TableCell align="right" sx={numCell}>
                        {fmtQty(l.quantity)} {l.unit}
                        <ReceivedNote line={l} />
                      </TableCell>
                      <TableCell align="right" sx={numCell}>
                        {fmtEntryPrice(l)}
                      </TableCell>
                      <TableCell align="right" sx={numCell}>
                        {l.discountBp ? fmtPct(l.discountBp / 100, 2) : '–'}
                      </TableCell>
                      <TableCell align="right" sx={numCell}>
                        <Money v={l.lineTotal} />
                      </TableCell>
                    </TableRow>
                  ))}
                  <TableRow>
                    <TableCell colSpan={4}>
                      <strong>{translate('Toplam (KDV hariç, KDV %{oran})', { oran: t.vatRate })}</strong>
                    </TableCell>
                    <TableCell align="right" sx={numCell}>
                      <strong>{pricedTotal(t.totalAmount, t.unpricedCount)}</strong>
                    </TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </TableContainer>
            {t.despatch && (
              <Typography variant="body2">
                {translate('e-İrsaliye: {no}', { no: t.despatch.number })}
                <Typography component="span" variant="body2" color="text.secondary">
                  {[t.despatch.at && fmtDateTime(t.despatch.at), t.despatch.source].filter(Boolean).map((x) => ` · ${x}`).join('')}
                </Typography>
              </Typography>
            )}
            <ReceiptSummary transfer={t} />
            {t.invoices.length > 0 && (
              <>
                <Divider />
                <Typography variant="subtitle2">{translate('Belgeler')}</Typography>
                {t.invoices.map((inv) => (
                  <Typography key={inv.id} variant="body2">
                    {translate(INVOICE_KIND_LABEL[inv.kind])} {inv.documentNo} · <Money v={inv.grandTotal} />
                    {inv.status === 'CANCELLED' ? translate(' · İptal') : ''}
                  </Typography>
                ))}
              </>
            )}
            {(t.differenceInvoices ?? []).length > 0 && (
              <Stack spacing={0.5} aria-label={translate('Fark faturası taslakları')}>
                <Typography variant="subtitle2">{translate('Fark (iade) faturası')}</Typography>
                {(t.differenceInvoices ?? []).map((inv) => (
                  <Typography key={inv.id} variant="body2">
                    {inv.kind === 'PURCHASE' ? translate('Alış iadesi') : translate('Satış iadesi')} {inv.documentNo} · <Money v={inv.grandTotal} /> · {inv.status === 'DRAFT' ? translate('Taslak (onayınızı bekliyor)') : inv.status === 'CANCELLED' ? translate('İptal|durum') : inv.status === 'APPROVED' ? translate('Onaylı') : inv.status}
                  </Typography>
                ))}
              </Stack>
            )}
            {(note.error || draft.error) && <ErrorAlert error={note.error ?? draft.error} />}
            {draft.data && <Alert severity="success">{translate('Fark faturası taslağı açıldı; tutanak taslağa eklendi. Onay için fatura ekranına geçin.')}</Alert>}
            {t.handover && (
              <Stack sx={{ display: 'none', displayPrint: 'flex', mt: 3, breakInside: 'avoid' }} spacing={4}>
                <Typography variant="h6">{translate('Teslim ve gönderim formu')}</Typography>
                <Typography>{translate('Gönderen · Adı, tarih ve imza __________________________')}</Typography>
                <Typography>{translate('Teslim alan · Adı, tarih ve imza ________________________')}</Typography>
              </Stack>
            )}
            {t.note && (
              <Typography variant="body2" color="text.secondary">
                {translate('Not:')}{' '}{t.note}
              </Typography>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={act.isPending || note.isPending || draft.isPending}>{translate('Kapat')}</Button>
        {t?.handover && <Button onClick={() => window.print()}>{translate('Teslim ve gönderim formu')}</Button>}
        {t?.can.edit && <Button onClick={() => setEditing(true)}>{translate('Düzenle')}</Button>}
        {t?.status === 'RECEIVED' && t.hasDifference && (
          <Button onClick={() => note.mutate()} disabled={note.isPending}>
            {translate('İade tutanağı (PDF)')}
          </Button>
        )}
        {t?.can.differenceInvoice && !(t.differenceInvoices ?? []).some((i) => i.status !== 'CANCELLED') && (
          <Button onClick={() => draft.mutate()} disabled={draft.isPending}>
            {translate('Fark faturası taslağı')}
          </Button>
        )}
        {t?.can.invoice && (
          <Button onClick={() => act.mutate({ path: 'invoice' })} disabled={act.isPending}>
            {translate('Fatura oluştur')}
          </Button>
        )}
        {t?.can.cancel && (
          <Button color="error" onClick={() => setCancelling(true)}>
            {translate('İptal et')}
          </Button>
        )}
        {t?.can.receive && (
          <Button variant="contained" onClick={() => setReceiving(true)} disabled={act.isPending}>
            {translate('Teslim al|stok')}
          </Button>
        )}
        {t && <StageActions transfer={t} />}
      </DialogActions>
      {receiving && t && <ReceiveDialog transfer={t} onClose={() => setReceiving(false)} />}
      {cancelling && t && (
        <ReasonDialog
          title={translate('Transferi iptal et')}
          text={t.status === 'PREPARING' ? translate('Hazırlanan sevkiyat kapanır; stok hiç düşmediği için değişmez. Bağlı talep yeniden sevk edilebilir.') : translate('{deger} ters hareketle geri alınır{v2}.', { deger: t.status === 'RECEIVED' ? 'Hedef depodaki giriş ve kaynak depodaki çıkış' : 'Kaynak depodaki çıkış', v2: t.invoices.length ? ', bağlı irsaliye ve faturalar iptal edilir' : '' })}
          confirmLabel={translate('Transferi iptal et')}
          minLength={5}
          busy={act.isPending}
          error={act.error}
          onConfirm={(reason) => act.mutate({ path: 'cancel', body: { reason } }, { onSuccess: () => setCancelling(false) })}
          onClose={() => {
            act.reset();
            setCancelling(false);
          }}
        />
      )}
    </Dialog>
  );
}

export function StockTransfersPage() {
  const scope = useStockScope();
  const { range, setRange, error: rangeError, today } = useUrlRange('last30', listDay(scope));
  const [warehouseId, setWarehouseId] = useUrlParam('depo');
  const [direction, setDirection] = useUrlParam('yon');
  const [status, setStatus] = useUrlParam('durum');
  const [q, setQ] = useUrlParam('ara');
  const [group, setGroup] = useUrlParam('grup');
  const [view, setView] = useUrlParam('gorunum');
  const location = useLocation();
  const navigate = useNavigate();
  const draft = (location.state as { transfer?: TransferDraft } | null)?.transfer;
  const [adding, setAdding] = useState(!!draft);
  const closeAdding = () => {
    setAdding(false);
    // Taslak bir kez kullanılır: yenilemede ya da ikinci transferde geri gelmesin.
    if (draft) navigate({ pathname: location.pathname, search: location.search }, { replace: true });
  };
  const [openId, setOpenId] = useState<string | null>(null);
  const warehouses = scope.warehouses.filter((w) => !scope.branchId || w.branchId === scope.branchId);
  const validWarehouse = warehouses.some((w) => w.id === warehouseId) ? warehouseId : '';
  // Sunucunun aşamaları bildiği ilk yanıttan anlaşılır; eski sunucuya yeni süzgeç gitmez.
  const [stages, setStages] = useState(false);
  const [pricing, setPricing] = useState(false);
  const openWork = stages && isOpenWork(status);
  const filter = {
    branchId: scope.branchId,
    warehouseId: validWarehouse,
    direction,
    q,
    groupByProduct: group === '1' || undefined,
    // Açık işte tarih sınırı yoktur: eski açık sevkiyat da görünür.
    ...(openWork ? OPEN_WORK[status] : { status: isOpenWork(status) ? '' : status, from: range.from, to: range.to, includePreparing: stages || undefined }),
  };
  const list = useTransfers(filter);
  if (list.data?.acceptsPreparing && !stages) setStages(true);
  const differencesView = view === 'fark';
  const data = list.data;
  const side = (t: TransferRow, which: 'source' | 'target') =>
    which === 'source' ? `${t.sourceBranchId === t.targetBranchId ? '' : `${t.sourceBranchName} · `}${t.sourceWarehouseName}` : `${t.sourceBranchId === t.targetBranchId ? '' : `${t.targetBranchName} · `}${t.targetWarehouseName}`;
  return (
    <>
      <PageHeader
        title={translate('Depo transferi')}
        subtitle={translate('Depolar, şubeler ve işletmeler arasında ürün gönderin; çıkış ve giriş tek belgede izlenir.')}
        action={
          data?.canCreate && (
            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
              {stages && <Button onClick={() => setPricing(true)}>{translate('Fiyat kuralları')}</Button>}
              <Button data-tour="stok-transfer-yeni" variant="contained" startIcon={<AddIcon />} onClick={() => setAdding(true)}>
                {translate('Transfer yap')}
              </Button>
            </Stack>
          )
        }
      />
      <Tabs value={differencesView ? 'fark' : ''} onChange={(_, v: string) => setView(v)} sx={{ mb: 2 }} variant="scrollable" allowScrollButtonsMobile>
        <Tab value="" label={translate('Transferler')} />
        <Tab value="fark" label={translate('Teslim farkları')} />
      </Tabs>
      <Filters>
        <BranchSelect branches={scope.branches} value={scope.branchId} onChange={scope.setBranchId} allLabel={translate('Bütün şubeler')} />
        <WarehouseSelect warehouses={warehouses} value={validWarehouse} onChange={setWarehouseId} allLabel={translate('Bütün depolar')} />
        {!differencesView && (<>
        <TextField data-tour="stok-transfer-yon" select size="small" label={translate('Yön')} value={direction} onChange={(e) => setDirection(e.target.value)} sx={{ minWidth: 130 }}>
          <MenuItem value="">{translate('Hepsi')}</MenuItem>
          <MenuItem value="OUT">{translate('Giden')}</MenuItem>
          <MenuItem value="IN">{translate('Gelen')}</MenuItem>
        </TextField>
        <TextField data-tour="stok-transfer-durum" select size="small" label={translate('Durum')} value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 150 }}>
          <MenuItem value="">{translate('Hepsi')}</MenuItem>
          {(Object.keys(TRANSFER_STATUS_LABEL) as TransferStatus[]).filter((k) => stages || k !== 'PREPARING').map((k) => (
            <MenuItem key={k} value={k}>
              {translate(TRANSFER_STATUS_LABEL[k])}
            </MenuItem>
          ))}
          {stages && <MenuItem value="LATE">{translate('Gecikti')}</MenuItem>}
          {stages && <MenuItem value="PENDING">{translate('Karar bekliyor')}</MenuItem>}
        </TextField>
        <SearchField value={q} onChange={setQ} placeholder={translate('Belge no ya da ürün ara')} />
        <FormControlLabel control={<Checkbox checked={group === '1'} onChange={(e) => setGroup(e.target.checked ? '1' : '')} />} label={translate('Ürüne göre grupla')} />
        </>)}
        {(differencesView || !openWork) && <RangeFields range={range} onRange={setRange} today={today} />}
      </Filters>
      {rangeError && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {rangeError}
        </Alert>
      )}
      {differencesView && <TransferDifferencesView filter={{ branchId: scope.branchId, warehouseId: validWarehouse, from: range.from, to: range.to }} onOpen={setOpenId} />}
      {!differencesView && stages && <OpenWorkChips filter={{ branchId: scope.branchId, warehouseId: validWarehouse }} value={status} onChange={setStatus} />}
      {!differencesView && list.isPending && <Loading />}
      <ErrorAlert error={differencesView ? scope.list.error : (list.error ?? scope.list.error)} />
      {!differencesView && data && (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 12, sm: 4 }}>
              <StatTile label={translate('Transfer')} value={data.total.count} />
            </Grid>
            <Grid size={{ xs: 6, sm: 4 }}>
              <StatTile label={translate('Yolda')} value={data.total.inTransit} />
            </Grid>
            <Grid size={{ xs: 6, sm: 4 }}>
              <StatTile label={translate('Tutar (KDV hariç)')} value={pricedTotal(data.total.amount, data.total.unpricedCount)} />
            </Grid>
          </Grid>
          <Stack data-tour="stok-transfer-disa-aktar" direction="row" justifyContent="flex-end" sx={{ mb: 1 }}>
            <ExportButtons path={`/stock/transfers/export${stockQs(filter)}`} name="transferler" disabled={data.items.length === 0} />
          </Stack>
          {data.items.length === 0 ? (
            <EmptyState
              title={openWork ? translate('Bu durumda sevkiyat yok') : translate('Bu aralıkta transfer yok')}
              text={data.canCreate ? translate('Kaynak ve hedef depoyu seçip ürünleri ekleyerek ilk transferi yapın.') : translate('Süzgeçleri ya da tarih aralığını değiştirin.')}
              action={
                data.canCreate && (
                  <Button variant="contained" onClick={() => setAdding(true)}>
                    {translate('Transfer yap')}
                  </Button>
                )
              }
            />
          ) : data.groups ? (
            <ResponsiveTable
              label={translate('Ürüne göre transferler')}
              rows={data.groups}
              rowKey={(g) => g.productId}
              card={(g) => ({
                label: g.productName,
                title: g.productName,
                subtitle: g.productCode,
                amount: pricedTotal(g.amount, g.unpricedCount),
                amountLabel: translate('Tutar'),
                fields: [
                  { label: translate('Miktar'), value: `${fmtQty(g.quantity)} ${g.unit}` },
                  { label: translate('Transfer'), value: g.transfers },
                ],
              })}
            >
              <TableContainer component={Card}>
                <Table size="small" aria-label={translate('Ürüne göre transferler')}>
                  <TableHead>
                    <TableRow>
                      <TableCell>{translate('Ürün')}</TableCell>
                      <TableCell align="right">{translate('Miktar')}</TableCell>
                      <TableCell align="right">{translate('Transfer')}</TableCell>
                      <TableCell align="right">{translate('Tutar')}</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {data.groups.map((g) => (
                      <TableRow key={g.productId}>
                        <TableCell>
                          {g.productName}
                          <Typography variant="caption" color="text.secondary" display="block">
                            {g.productCode}
                          </Typography>
                        </TableCell>
                        <TableCell align="right" sx={numCell}>
                          {fmtQty(g.quantity)} {g.unit}
                        </TableCell>
                        <TableCell align="right" sx={numCell}>
                          {g.transfers}
                        </TableCell>
                        <TableCell align="right" sx={numCell}>
                          {pricedTotal(g.amount, g.unpricedCount)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </ResponsiveTable>
          ) : (
            <Box data-tour="stok-transfer-tablo">
              <ResponsiveTable
                label={translate('Transferler')}
                rows={data.items}
                rowKey={(t) => t.id}
                card={(t) => ({
                  label: translate('Transfer {documentNo}', { documentNo: t.documentNo }),
                  title: `${side(t, 'source')} → ${side(t, 'target')}`,
                  subtitle: [fmtDate(t.transferDate), t.documentNo, t.invoiced ? translate('Faturalı') : null, planText(t)].filter(Boolean).join(' · '),
                  amount: pricedTotal(t.totalAmount, t.unpricedCount),
                  amountLabel: translate('Tutar'),
                  badge: (
                    <>
                      <StatusBadge status={TONE[t.status]} label={translate(TRANSFER_STATUS_LABEL[t.status])} />
                      {t.hasDifference && <Chip size="small" color="warning" variant="outlined" label={translate('Farklı teslim')} sx={{ ml: 0.5 }} />}
                      <StageMarks row={t} />
                    </>
                  ),
                  onOpen: () => setOpenId(t.id),
                })}
              >
                <TableContainer component={Card}>
                  <Table size="small" aria-label={translate('Transferler')}>
                    <TableHead>
                      <TableRow>
                        <TableCell>{translate('Gün')}</TableCell>
                        <TableCell>{translate('Belge')}</TableCell>
                        <TableCell>{translate('Kaynak')}</TableCell>
                        <TableCell>{translate('Hedef|varış')}</TableCell>
                        <TableCell>{translate('Durum')}</TableCell>
                        <TableCell align="right">{translate('Tutar')}</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {data.items.map((t) => (
                        <TableRow key={t.id} hover sx={{ cursor: 'pointer' }} onClick={() => setOpenId(t.id)}>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(t.transferDate)}</TableCell>
                          <TableCell>
                            {t.documentNo}
                            {t.invoiced && (
                              <Typography variant="caption" color="text.secondary" display="block">
                                {translate('Faturalı')}
                              </Typography>
                            )}
                            {planText(t) && (
                              <Typography variant="caption" color="text.secondary" display="block">
                                {planText(t)}
                              </Typography>
                            )}
                          </TableCell>
                          <TableCell>{side(t, 'source')}</TableCell>
                          <TableCell>{side(t, 'target')}</TableCell>
                          <TableCell>
                            <StatusBadge status={TONE[t.status]} label={translate(TRANSFER_STATUS_LABEL[t.status])} />
                            {t.hasDifference && <Chip size="small" color="warning" variant="outlined" label={translate('Farklı teslim')} sx={{ ml: 0.5 }} />}
                            <StageMarks row={t} />
                          </TableCell>
                          <TableCell align="right" sx={numCell}>
                            {pricedTotal(t.totalAmount, t.unpricedCount)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </ResponsiveTable>
            </Box>
          )}
        </>
      )}
      {adding && (!draft || scope.warehouses.length > 0) && <TransferDialog scope={scope} draft={draft} selectedWarehouse={direction === 'OUT' ? validWarehouse : undefined} onClose={closeAdding} />}
      {pricing && <PriceRulesDialog scope={scope} onClose={() => setPricing(false)} />}
      {openId && <TransferDetailDialog id={openId} scope={scope} onClose={() => setOpenId(null)} />}
    </>
  );
}
