/**
 * Toplu fatura okuma: birden çok fotoğraf, PDF ya da e-Fatura XML'i tek
 * partide yüklenir, sırayla okunur. Her belgenin tedarikçisi ve kalem
 * eşleşmeleri onaylanınca taslak alış faturası açılır; uygun olanlar toplu
 * onaylanır. Olası mükerrer belge ve belge toplamıyla okunan toplamın farkı
 * işaretlenir.
 */
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import CloudUploadIcon from '@mui/icons-material/CloudUploadOutlined';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Grid,
  IconButton,
  MenuItem,
  Link,
  Radio,
  RadioGroup,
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
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { fmtCredits, INVOICE_FILE_ACCEPT, INVOICE_TEXT_ACCEPT } from '../../../lib/ai';
import { saveBlob } from '../../../lib/download';
import { EBELGE_INVALIDATE, EBELGE_PATHS, type InvoiceReaderStatus, useInvoiceReader } from '../../../lib/ebelge';
import { financeQs } from '../../../lib/finance';
import { type CurrencyHint, isStaleCurrencyWarning, UncertainFields, Unsure, useDocumentCurrency } from './DocumentCurrency';
import { fmtDate, fmtDateTime, fmtRecordedMoney, fmtPct } from '../../../lib/format';
import { invoicePath, useLedgerScope } from '../../../lib/ledger';
import { moduleOn } from '../../../lib/modules';
import { can, canAny } from '../../../lib/permissions';
import { useAccountMutation } from '../../../lib/queries';
import { useAccess, useSession } from '../../../lib/session';
import { useWarehouses, type Warehouse } from '../../../lib/stock';
import { DayField, FinanceBranchSelect } from './common';
import { BusinessSelect, type LedgerBranch, PartySelect, useLedgerBranches } from './ledgerCommon';
import { t } from '../../../i18n';

type ItemStatus = 'QUEUED' | 'READING' | 'READ' | 'FAILED' | 'CONFIRMED' | 'DISMISSED';
type Counts = Record<ItemStatus, number>;

interface BatchHead {
  id: string;
  name: string;
  createdAt: string;
  createdByName: string;
  counts: Counts;
  total: number;
}

interface BatchItem extends CurrencyHint {
  uncertainFields?: string[];
  id: string;
  position: number;
  fileName: string;
  mimeType: string;
  hasFile: boolean;
  status: ItemStatus;
  statusLabel: string;
  attempts: number;
  error: string | null;
  via: 'XML' | 'READER' | null;
  supplierName: string | null;
  supplierTaxId: string | null;
  documentNo: string | null;
  documentDate: string | null;
  lineCount: number;
  draftTotal: number | null;
  expectedTotal: number | null;
  totalGap: number | null;
  duplicate: string | null;
  invoiceId: string | null;
  warehouseSet: boolean;
  warehouseId: string | null;
  confirmedByName: string | null;
}

interface BatchDetail {
  id: string;
  businessId: string;
  name: string;
  createdAt: string;
  createdByName: string;
  defaultWarehouseId: string | null;
  counts: Counts;
  busy: boolean;
  /** Okunmadan atlanan belge sayısı. Alan yoksa sunucu durdurmayı bilmez. */
  stopped?: number;
  items: BatchItem[];
}

interface ItemLine {
  index: number;
  productName: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  vatRate: number;
  match: { productId: string; productName: string; unitName: string; multiplier: number } | null;
  suggestion: { productId: string; productName: string; unitName: string } | null;
}

interface ItemDetail extends BatchItem {
  businessId?: string;
  stockEnabled: boolean;
  warnings: string[];
  supplier: { id: string; name: string; isSupplier: boolean; archived: boolean } | null;
  /** Belgede vergi numarası yokken adı birebir tutan tedarikçi; eski sunucuda alan yoktur. */
  suggestedSupplier?: { id: string; name: string } | null;
  lines: ItemLine[];
}

interface ConfirmAllResult {
  confirmed: { id: string; fileName: string; invoiceId: string }[];
  skipped: { id: string; fileName: string; reason: string }[];
}

const BASE = '/finance/invoice-reader/batches';
const INVALIDATE = ['invoice-batches', 'invoice-batch', 'invoice-batch-item', ...EBELGE_INVALIDATE];
const TONE: Partial<Record<ItemStatus, 'default' | 'success' | 'warning' | 'error' | 'info'>> = {
  QUEUED: 'info',
  READING: 'info',
  READ: 'warning',
  FAILED: 'error',
  CONFIRMED: 'success',
  DISMISSED: 'default',
};

function useBatchQuery<T>(key: string, path: string | null, poll = false) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: [key, accountId, path],
    queryFn: () => api.get<T>(path as string),
    enabled: !!accountId && !!path,
    refetchInterval: (q) => (poll && (q.state.data as { busy?: boolean } | undefined)?.busy ? 1500 : false),
  });
}

const waitsRate = (i: BatchItem) => i.status === 'READ' && !!i.currencyMismatch;
const unsureCount = (i: BatchItem) => (i.status === 'READ' ? (i.uncertainFields?.length ?? 0) : 0);
const hasGap = (i: BatchItem) => i.totalGap !== null && Math.abs(i.totalGap) > 100;
const hasFlags = (i: BatchItem) => !!i.duplicate || !!i.error || hasGap(i) || waitsRate(i) || unsureCount(i) > 0;

/** Belge uyarıları: mükerrer, toplam farkı, kur gereken belge, kesin okunamayan alanlar, okuma hatası. */
function Flags({ item }: { item: BatchItem }) {
  return (
    <Stack spacing={0.5}>
      {item.duplicate && <Chip size="small" color="warning" label={t('Olası mükerrer')} title={item.duplicate} />}
      {item.totalGap !== null && hasGap(item) && <Chip size="small" color="warning" label={t('Toplam farkı {tutar}', { tutar: fmtRecordedMoney(item.totalGap, item.currency) })} title={t('Belgedeki toplam ile okunan kalemlerin toplamı farklı')} />}
      {waitsRate(item) && <Chip size="small" color="warning" label={t('{para} belge, kur gerekli', { para: item.currency ?? '?' })} />}
      {unsureCount(item) > 0 && <Chip size="small" variant="outlined" color="warning" label={t('{n} alan kesin okunamadı', { n: unsureCount(item) })} />}
      {item.error && (
        <Typography variant="caption" color="error.main">
          {item.error}
        </Typography>
      )}
    </Stack>
  );
}

/** Belgenin ekranda önizlemesi: fotoğraf görüntü olarak, PDF tarayıcının PDF görüntüleyicisinde. */
function FilePreview({ item }: { item: BatchItem }) {
  const { api, accountId } = useSession();
  const previewable = item.hasFile && item.via !== 'XML' && (item.mimeType.startsWith('image/') || item.mimeType === 'application/pdf');
  const q = useQuery({
    queryKey: ['invoice-batch-file', accountId, item.id],
    queryFn: async () => (await api.download(`${BASE}/items/${item.id}/file`, item.fileName)).blob,
    enabled: previewable && !!accountId,
    staleTime: Infinity,
  });
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!q.data) return;
    const u = URL.createObjectURL(q.data);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [q.data]);
  if (!previewable) {
    return (
      <Box data-tour="muh-toplu-okuma-onizleme" sx={{ p: 2, border: 1, borderColor: 'divider', borderRadius: 2 }}>
        <Typography variant="body2" color="text.secondary">
          {item.via === 'XML' ? t('e-Fatura XML dosyası: alanlar doğrudan belgeden okundu, görüntü yok.') : t('Bu dosya önizlenemiyor; indirip açın.')}
        </Typography>
      </Box>
    );
  }
  return (
    <Box data-tour="muh-toplu-okuma-onizleme" sx={{ border: 1, borderColor: 'divider', borderRadius: 2, overflow: 'hidden', bgcolor: 'background.default', position: { md: 'sticky' }, top: { md: 0 } }}>
      {q.isPending && <Loading />}
      <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
      {url && item.mimeType === 'application/pdf' && <Box component="iframe" src={url} title={t('{fileName} önizleme', { fileName: item.fileName })} sx={{ width: '100%', height: { xs: 420, md: 640 }, border: 0, display: 'block' }} />}
      {url && item.mimeType.startsWith('image/') && <Box component="img" src={url} alt={t('{fileName} önizleme', { fileName: item.fileName })} sx={{ width: '100%', height: 'auto', maxHeight: { xs: 480, md: 720 }, objectFit: 'contain', display: 'block' }} />}
    </Box>
  );
}

/** Stoğa giriş deposu seçimi. `inheritLabel` verilirse ilk seçenek partinin varsayılanıdır. */
function WarehouseSelect(props: { warehouses: Warehouse[]; value: string; onChange(v: string): void; label: string; inheritLabel?: string; disabled?: boolean; helperText?: string }) {
  return (
    <TextField select size="small" label={props.label} value={props.value} onChange={(e) => props.onChange(e.target.value)} disabled={props.disabled} helperText={props.helperText} sx={{ minWidth: 220 }}>
      {props.inheritLabel && <MenuItem value="__inherit">{props.inheritLabel}</MenuItem>}
      <MenuItem value="">{t('Stoğa işleme')}</MenuItem>
      {props.warehouses.map((w) => (
        <MenuItem key={w.id} value={w.id}>
          {w.name} · {w.branchName}
        </MenuItem>
      ))}
    </TextField>
  );
}

function useBusinessWarehouses(businessId: string) {
  const { data: access } = useAccess();
  const ok = moduleOn(access, 'STOCK') && canAny(access, ['STOCK_VIEW', 'STOCK_ENTRY']);
  const q = useWarehouses({}, ok);
  return { ok, items: (q.data?.items ?? []).filter((w) => !w.archived && w.businessId === businessId) };
}

/** Belge penceresinde yazılıp henüz onaylanmayan alanlar: öbür belgeye geçince yerinde durur. */
interface ItemEdits {
  branchId?: string;
  mode?: 'found' | 'suggested' | 'create' | 'pick';
  picked?: string | null;
  documentNo?: string;
  documentDate?: string;
  acceptSuggestions?: boolean;
}

function ItemDialog({ id, siblings, onOpen, branches, businessId, defaultWarehouseId, onClose }: { id: string; siblings: BatchItem[]; onOpen(id: string): void; branches: LedgerBranch[]; businessId: string; defaultWarehouseId: string | null; onClose(): void }) {
  const q = useBatchQuery<ItemDetail>('invoice-batch-item', `${BASE}/items/${id}`);
  const { api } = useSession();
  const d = q.data;
  const writable = branches.filter((b) => b.businessId === businessId && b.canCreate);
  const [edits, setEdits] = useState<Record<string, ItemEdits>>({});
  const { branchId = writable[0]?.id ?? '', mode, picked = null, documentNo, documentDate, acceptSuggestions = true } = edits[id] ?? {};
  const edit = (patch: ItemEdits) => setEdits((all) => ({ ...all, [id]: { ...all[id], ...patch } }));
  const [fileError, setFileError] = useState<unknown>(null);
  const confirm = useAccountMutation((a, body: object) => a.post<{ invoiceId: string }>(`${BASE}/items/${id}/confirm`, body), INVALIDATE);
  const wh = useBusinessWarehouses(businessId);
  const setWarehouse = useAccountMutation((a, body: object) => a.post(`${BASE}/items/${id}/warehouse`, body), INVALIDATE);
  const whValue = !d ? '__inherit' : d.warehouseSet ? (d.warehouseId ?? '') : '__inherit';
  const defaultName = defaultWarehouseId ? (wh.items.find((w) => w.id === defaultWarehouseId)?.name ?? t('seçili depo')) : t('stoğa işleme');
  const supplierOk = !!d?.supplier && d.supplier.isSupplier && !d.supplier.archived;
  const suggested = d?.supplier ? null : (d?.suggestedSupplier ?? null);
  const partyMode = mode ?? (supplierOk ? 'found' : suggested ? 'suggested' : d?.supplierTaxId && !d?.supplier ? 'create' : 'pick');
  // Öğrenilmiş eşleşmeler tedarikçiye göre değişir: listeden seçilen için yeniden sorulur.
  const chosenId = partyMode === 'pick' && d?.status === 'READ' && d.suggestedSupplier !== undefined && picked !== suggested?.id ? picked : null;
  const chosen = useBatchQuery<ItemDetail>('invoice-batch-item', chosenId ? `${BASE}/items/${id}?partyId=${chosenId}` : null);
  // İlk yanıttaki eşleşmeler önerilen tedarikçinindir; başka seçimde onun gibi gösterilmez.
  const unknownMatches = d?.status === 'READ' && !!suggested && (partyMode === 'create' || (partyMode === 'pick' && !picked));
  // Tedarikçi seçilirken belge yeniden okunmuş veya başka kasada aktarılmış olabilir.
  const selected = chosenId ? chosen.data : undefined;
  const changed = !!selected && (selected.id !== id || selected.status !== 'READ' ||
    (!!selected.businessId && selected.businessId !== businessId) ||
    (selected.currency ?? null) !== (d?.currency ?? null) ||
    !!selected.currencyMismatch !== !!d?.currencyMismatch);
  const lines = (changed ? null : selected?.lines) ?? d?.lines ?? [];
  // Kişi görmediği öneriyi kabul etmiş olmasın: yanıt beklenirken onay kapalı, eşleşmeler görünmüyorsa öneri kabulü kapalı.
  const matchesPending = !!d?.stockEnabled && !!chosenId && chosen.isFetching && !chosen.data;
  const matchesHidden = changed || unknownMatches || (!!chosenId && !chosen.data);
  const accepting = acceptSuggestions && !matchesHidden;
  const matchText = (l: ItemLine) =>
    changed ? '–' : chosenId && !chosen.data ? (
      <Typography variant="body2" color="text.secondary">
        {chosen.isError ? '–' : t('Yükleniyor…')}
      </Typography>
    ) : unknownMatches ? (
      <Typography variant="body2" color="text.secondary">
        {t('Tedarikçiye göre belirlenir')}
      </Typography>
    ) : l.match ? (
      <Typography variant="body2">{l.match.productName || t('Eşleşti')}</Typography>
    ) : l.suggestion ? (
      <Typography variant="body2" color="text.secondary">
        {t('Öneri:')}{' '}{l.suggestion.productName}
      </Typography>
    ) : (
      <Typography variant="body2" color="text.secondary">
        {t('Eşleşme yok')}
      </Typography>
    );
  const unsure = (l: ItemLine, ...fields: string[]) => d?.status === 'READ' && fields.some((f) => !!d.uncertainFields?.includes(`lines.${l.index}.${f}`));
  const no = documentNo ?? d?.documentNo ?? '';
  const day = documentDate ?? d?.documentDate ?? '';
  const busy = confirm.isPending || setWarehouse.isPending;
  const index = siblings.findIndex((i) => i.id === id);
  const go = (next?: BatchItem) => {
    if (!next) return;
    confirm.reset();
    setWarehouse.reset();
    setFileError(null);
    onOpen(next.id);
  };
  // Onaydan sonra sırada onay bekleyen belge varsa pencere onunla sürer.
  const afterConfirm = () => {
    const next = siblings.slice(index + 1).find((i) => i.status === 'READ');
    if (next) go(next);
    else onClose();
  };
  const openFile = async () => {
    setFileError(null);
    try {
      const f = await api.download(`${BASE}/items/${id}/file`, d?.fileName ?? 'belge');
      saveBlob(f.blob, f.filename);
    } catch (e) {
      setFileError(e);
    }
  };
  const businessCurrency = useLedgerScope().data?.businesses.find((b) => b.id === businessId)?.currency;
  const decision = useDocumentCurrency(id, d && { ...d, businessCurrency }, confirm.error, busy, d?.draftTotal);
  const ready = !changed && decision.ready && d?.id === id && (!d.businessId || d.businessId === businessId) && d.status === 'READ' && !!branchId && !!day && (partyMode !== 'pick' || !!picked) && !matchesPending;
  return (
    <Dialog open onClose={confirm.isPending || setWarehouse.isPending ? undefined : onClose} maxWidth="lg" fullWidth aria-labelledby="batch-item-title">
      <DialogTitle id="batch-item-title">{d ? `${d.fileName}${d.supplierName ? ` · ${d.supplierName}` : ''}` : t('Belge')}</DialogTitle>
      <DialogContent>
        {siblings.length > 1 && index >= 0 && (
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
            <Button variant="outlined" startIcon={<ChevronLeftIcon />} disabled={index === 0 || busy} onClick={() => go(siblings[index - 1])} sx={{ minHeight: 44 }}>{t('Önceki belge')}</Button>
            <Typography variant="body2" role="status" sx={{ fontVariantNumeric: 'tabular-nums' }}>{t('Belge {sira} / {toplam}', { sira: index + 1, toplam: siblings.length })}</Typography>
            <Button variant="outlined" endIcon={<ChevronRightIcon />} disabled={index === siblings.length - 1 || busy} onClick={() => go(siblings[index + 1])} sx={{ minHeight: 44 }}>{t('Sonraki belge')}</Button>
          </Stack>
        )}
        {q.isPending && <Loading />}
        <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
        {d && (
          <Grid key={id} container spacing={2} sx={{ mt: 0.5 }}>
          <Grid size={{ xs: 12, md: 5 }}>
            <FilePreview item={d} />
          </Grid>
          <Grid size={{ xs: 12, md: 7 }}>
          <Stack spacing={2}>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              <Chip size="small" color={TONE[d.status]} label={d.statusLabel} />
              {d.via && <Chip size="small" variant="outlined" label={d.via === 'XML' ? t('e-Fatura XML') : t('Belge okuyucu')} />}
              {d.hasFile && (
                <Button size="small" onClick={() => void openFile()}>
                  {t('Belgeyi indir')}
                </Button>
              )}
              {d.invoiceId && (
                <Button size="small" component={RouterLink} to={invoicePath(d.invoiceId)}>
                  {t('Faturayı aç')}
                </Button>
              )}
            </Stack>
            <ErrorAlert error={fileError} />
            {d.duplicate && <Alert severity="warning">{t('Olası mükerrer:')}{' '}{d.duplicate}</Alert>}
            {d.totalGap !== null && Math.abs(d.totalGap) > 100 && (
              <Alert severity="warning">
                {t('Belgedeki toplam {belge}, okunan kalemlerin toplamı {okunan}. Kalemleri belgeyle karşılaştırın.', { belge: fmtRecordedMoney(d.expectedTotal ?? 0, d.currency), okunan: fmtRecordedMoney(d.draftTotal ?? 0, d.currency) })}
              </Alert>
            )}
            {d.warnings.filter((w) => !isStaleCurrencyWarning(w, d)).map((w) => (
              <Alert key={w} severity="info">
                {w}
              </Alert>
            ))}
            <UncertainFields fields={d.uncertainFields} />
            <ResponsiveTable
              label={t('Okunan kalemler')}
              rows={lines}
              rowKey={(l) => String(l.index)}
              card={(l) => ({
                title: <Unsure on={unsure(l, 'productName')}>{l.productName}</Unsure>,
                amount: <Unsure on={unsure(l, 'unitPrice')}>{fmtRecordedMoney(l.unitPrice, d.currency)}</Unsure>,
                amountLabel: t('Birim fiyat'),
                fields: [
                  { label: t('Miktar'), value: <Unsure on={unsure(l, 'quantity', 'unit')}>{l.quantity} {l.unit}</Unsure> },
                  { label: t('KDV'), value: <Unsure on={unsure(l, 'vatRate')}>{fmtPct(l.vatRate, 2)}</Unsure> },
                  d.stockEnabled && { label: t('Stok kartı'), value: matchText(l) },
                ],
              })}
            >
              <Table size="small" aria-label={t('Okunan kalemler')}>
                <TableHead>
                  <TableRow>
                    <TableCell>{t('Kalem|belge')}</TableCell>
                    <TableCell align="right">{t('Miktar')}</TableCell>
                    <TableCell align="right">{t('Birim fiyat')}</TableCell>
                    <TableCell align="right">{t('KDV')}</TableCell>
                    {d.stockEnabled && <TableCell>{t('Stok kartı')}</TableCell>}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {lines.map((l) => (
                    <TableRow key={l.index}>
                      <TableCell><Unsure on={unsure(l, 'productName')}>{l.productName}</Unsure></TableCell>
                      <TableCell align="right">
                        <Unsure on={unsure(l, 'quantity', 'unit')}>{l.quantity} {l.unit}</Unsure>
                      </TableCell>
                      <TableCell align="right"><Unsure on={unsure(l, 'unitPrice')}>{fmtRecordedMoney(l.unitPrice, d.currency)}</Unsure></TableCell>
                      <TableCell align="right"><Unsure on={unsure(l, 'vatRate')}>{fmtPct(l.vatRate, 2)}</Unsure></TableCell>
                      {d.stockEnabled && (
                        <TableCell>
                          {matchText(l)}
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </ResponsiveTable>
            {changed && <Alert severity="error">{t('Belge bilgileri değişti. Belgeyi kapatıp yeniden açın.')}</Alert>}
            <ErrorAlert error={chosen.error} onRetry={() => void chosen.refetch()} />
            {d.status === 'READ' && (
              <Stack spacing={1.5}>
                {writable.length === 0 ? (
                  <Alert severity="warning">{t('Bu işletmede fatura girebildiğiniz şube yok.')}</Alert>
                ) : (
                  <FinanceBranchSelect branches={writable} value={branchId} onChange={(v) => edit({ branchId: v })} required fullWidth />
                )}
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                  <TextField size="small" label={t('Belge no')} value={no} onChange={(e) => edit({ documentNo: e.target.value })} inputProps={{ maxLength: 40 }} />
                  <DayField label={t('Fatura tarihi')} value={day} onChange={(v) => edit({ documentDate: v })} required />
                </Stack>
                <Box>
                  <Typography variant="subtitle2">{t('Tedarikçi')}</Typography>
                  <RadioGroup value={partyMode} onChange={(e) => edit({ mode: e.target.value as ItemEdits['mode'] })}>
                    {supplierOk && <FormControlLabel value="found" control={<Radio />} label={t('{name} (vergi numarasıyla bulundu)', { name: d.supplier!.name })} />}
                    {suggested && <FormControlLabel value="suggested" control={<Radio />} label={t('{name} (belgedeki adla aynı)', { name: suggested.name })} />}
                    {!d.supplier && d.supplierName && <FormControlLabel value="create" control={<Radio />} label={t('Yeni tedarikçi kartı aç: {ad}', { ad: d.supplierTaxId ? `${d.supplierName} (VKN ${d.supplierTaxId})` : d.supplierName })} />}
                    <FormControlLabel value="pick" control={<Radio />} label={t('Tedarikçi seç')} />
                  </RadioGroup>
                  {partyMode === 'pick' && <PartySelect businessId={businessId} role="SUPPLIER" value={picked} onChange={(p) => edit({ picked: p?.id ?? null })} label={t('Tedarikçi')} required />}
                </Box>
                {d.stockEnabled && <FormControlLabel control={<Checkbox checked={accepting} disabled={matchesHidden} onChange={(e) => edit({ acceptSuggestions: e.target.checked })} />} label={t('Önerilen stok kartlarını da kabul et')} />}
                {d.stockEnabled && wh.ok && (
                  <Box data-tour="muh-toplu-okuma-depo">
                    <WarehouseSelect
                      warehouses={wh.items}
                      label={t('Stoğa giriş deposu')}
                      inheritLabel={t('Partinin deposu ({ad})', { ad: defaultName })}
                      value={whValue}
                      disabled={setWarehouse.isPending}
                      onChange={(v) => setWarehouse.mutate(v === '__inherit' ? { inherit: true } : { warehouseId: v || null })}
                      helperText={t('Fatura onaylanınca eşleşen kalemler bu depoya giriş olarak yazılır.')}
                    />
                  </Box>
                )}
                {decision.fields}
                <ErrorAlert error={confirm.error ?? setWarehouse.error} />
              </Stack>
            )}
          </Stack>
          </Grid>
          </Grid>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={confirm.isPending || setWarehouse.isPending}>{t('Kapat')}</Button>
        {d?.status === 'READ' && (
          <Button
            variant="contained"
            disabled={!ready || busy}
            onClick={() =>
              confirm.mutate(
                {
                  ...decision.body,
                  branchId,
                  documentNo: no.trim() || null,
                  documentDate: day,
                  acceptSuggestions: accepting,
                  ...(partyMode === 'pick' ? { partyId: picked } : partyMode === 'suggested' ? { partyId: suggested?.id } : partyMode === 'create' ? { createParty: true } : {}),
                },
                { onSuccess: afterConfirm },
              )
            }
          >
            {t('Onayla ve taslak fatura aç')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

function ConfirmAllDialog({ batch, branches, onClose }: { batch: BatchDetail; branches: LedgerBranch[]; onClose(): void }) {
  const writable = branches.filter((b) => b.businessId === batch.businessId && b.canCreate);
  const [branchId, setBranchId] = useState(writable[0]?.id ?? '');
  const [createParties, setCreateParties] = useState(true);
  const [acceptSuggestions, setAcceptSuggestions] = useState(false);
  const run = useAccountMutation((a, body: object) => a.post<ConfirmAllResult>(`${BASE}/${batch.id}/confirm-all`, body), INVALIDATE);
  const res = run.data;
  return (
    <Dialog open onClose={run.isPending ? undefined : onClose} maxWidth="sm" fullWidth aria-labelledby="confirm-all-title">
      <DialogTitle id="confirm-all-title">{t('Uygun belgeleri onayla')}</DialogTitle>
      <DialogContent>
        <Stack spacing={1.5} sx={{ mt: 1 }}>
          {!res && (
            <>
              <Alert severity="info">
                {t('Onay bekleyen {n} belgeden tedarikçisi vergi numarasıyla bulunan (ya da açılması seçilen) ve mükerrer görünmeyenler taslak alış faturası olur. Stoğa giriş deposu belgeye özel seçilmediyse partinin deposudur. Atlanan her belgenin nedeni listelenir.', { n: batch.counts.READ })}
              </Alert>
              {writable.length === 0 ? <Alert severity="warning">{t('Bu işletmede fatura girebildiğiniz şube yok.')}</Alert> : <FinanceBranchSelect branches={writable} value={branchId} onChange={setBranchId} required fullWidth />}
              <FormControlLabel control={<Checkbox checked={createParties} onChange={(e) => setCreateParties(e.target.checked)} />} label={t('Kartı olmayan tedarikçi için kart aç')} />
              <FormControlLabel control={<Checkbox checked={acceptSuggestions} onChange={(e) => setAcceptSuggestions(e.target.checked)} />} label={t('Önerilen stok kartlarını da kabul et')} />
            </>
          )}
          {res && (
            <>
              <Alert severity={res.confirmed.length ? 'success' : 'info'}>{t('{n} belge taslak faturaya aktarıldı.', { n: res.confirmed.length })}</Alert>
              {res.skipped.length > 0 && (
                <Table size="small" aria-label={t('Atlanan belgeler')}>
                  <TableHead>
                    <TableRow>
                      <TableCell>{t('Belge')}</TableCell>
                      <TableCell>{t('Neden atlandı')}</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {res.skipped.map((s) => (
                      <TableRow key={s.id}>
                        <TableCell>{s.fileName}</TableCell>
                        <TableCell>{s.reason}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </>
          )}
          <ErrorAlert error={run.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={run.isPending}>{t('Kapat')}</Button>
        {!res && (
          <Button variant="contained" disabled={!branchId || run.isPending} onClick={() => run.mutate({ branchId, createParties, acceptSuggestions })}>
            {t('Onayla')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

/** Partinin fotoğraf ve PDF'lerini okuyacak model; yüklemede, kalanları okumada ve yeniden okumada kullanılır. */
function ReaderModel({ models, balance, value, onChange }: { models: NonNullable<InvoiceReaderStatus['models']>; balance: number; value: string; onChange(v: string): void }) {
  const chosen = models.find((m) => m.key === value) ?? models[0];
  return (
    <TextField
      select
      size="small"
      label={t('Okuyacak model')}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      sx={{ maxWidth: { sm: 480 } }}
      slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
      helperText={t('Fotoğraf ve PDF bu modelle okunur. Bir sayfa için yaklaşık {kredi}, kalan: {kalan}.', { kredi: fmtCredits(chosen.credits), kalan: fmtCredits(balance) })}
    >
      <MenuItem value="">{t('Otomatik')} · {models[0].label}</MenuItem>
      {models.map((m) => (
        <MenuItem key={m.key} value={m.key} sx={{ whiteSpace: 'normal' }}>
          {m.label} · {t('bir sayfa için yaklaşık {kredi}', { kredi: fmtCredits(m.credits) })}
        </MenuItem>
      ))}
    </TextField>
  );
}

/** `model`: seçilen okuyucu (null: otomatik); seçim sunulmuyorsa verilmez ve belge kendi modeliyle okunur. */
function BatchView({ id, branches, canWrite, model }: { id: string; branches: LedgerBranch[]; canWrite: boolean; model?: string | null }) {
  const q = useBatchQuery<BatchDetail>('invoice-batch', `${BASE}/${id}`, true);
  const [open, setOpen] = useState<string | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);
  const act = useAccountMutation((a, v: { path: string; body?: object }) => a.post(v.path, v.body ?? {}), INVALIDATE);
  const b = q.data;
  const wh = useBusinessWarehouses(b?.businessId ?? '');
  const whName = (wid: string | null) => (wid ? (wh.items.find((w) => w.id === wid)?.name ?? 'Depo') : t('Stoğa işleme'));
  const move = (index: number, dir: -1 | 1) => {
    if (!b) return;
    const ids = b.items.map((i) => i.id);
    const j = index + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[index], ids[j]] = [ids[j], ids[index]];
    act.mutate({ path: `${BASE}/${id}/order`, body: { itemIds: ids } });
  };
  const actions = (i: BatchItem, index: number) => (
    <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap" useFlexGap>
      <Button size="small" onClick={() => setOpen(i.id)}>
        {i.status === 'READ' ? t('Eşleşmeleri onayla') : t('Aç')}
      </Button>
      {canWrite && (i.status === 'FAILED' || i.status === 'READ') && i.hasFile && (
        <Button size="small" disabled={act.isPending} onClick={() => act.mutate({ path: `${BASE}/items/${i.id}/reread`, body: { model } })}>
          {t('Yeniden oku')}
        </Button>
      )}
      {canWrite && (i.status === 'READ' || i.status === 'FAILED') && (
        <Button size="small" disabled={act.isPending} onClick={() => act.mutate({ path: `${BASE}/items/${i.id}/dismiss`, body: { dismissed: true } })}>
          {t('Atla')}
        </Button>
      )}
      {canWrite && i.status === 'DISMISSED' && (
        <Button size="small" disabled={act.isPending} onClick={() => act.mutate({ path: `${BASE}/items/${i.id}/dismiss`, body: { dismissed: false } })}>
          {t('Geri al')}
        </Button>
      )}
      {canWrite && b && b.items.length > 1 && (
        <>
          <IconButton size="small" aria-label={t('{fileName} yukarı', { fileName: i.fileName })} disabled={index === 0 || act.isPending} onClick={() => move(index, -1)}>
            <ArrowUpwardIcon fontSize="small" />
          </IconButton>
          <IconButton size="small" aria-label={t('{fileName} aşağı', { fileName: i.fileName })} disabled={index === b.items.length - 1 || act.isPending} onClick={() => move(index, 1)}>
            <ArrowDownwardIcon fontSize="small" />
          </IconButton>
        </>
      )}
    </Stack>
  );
  return (
    <Box data-tour="muh-toplu-okuma-belgeler">
      {q.isPending && <Loading />}
      <ErrorAlert error={q.error ?? act.error} onRetry={() => void q.refetch()} />
      {b && (
        <Stack spacing={1.5}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
            <Box sx={{ flex: 1 }}>
              <Typography component="h2" sx={{ fontSize: 18, fontWeight: 600 }}>
                {b.name}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {fmtDateTime(b.createdAt)} · {b.createdByName} · {t('{bekleyen} onay bekliyor · {aktarilan} aktarıldı · {okunamayan} okunamadı', { bekleyen: b.counts.READ, aktarilan: b.counts.CONFIRMED, okunamayan: b.counts.FAILED })}
                {b.busy ? ` · ${t('{n} belge okunuyor…', { n: b.counts.QUEUED + b.counts.READING })}` : ''}
              </Typography>
            </Box>
            {canWrite && wh.ok && (
              <Box data-tour="muh-toplu-okuma-varsayilan-depo">
                <WarehouseSelect
                  warehouses={wh.items}
                  label={t('Partinin stoğa giriş deposu')}
                  value={b.defaultWarehouseId ?? ''}
                  disabled={act.isPending}
                  onChange={(v) => act.mutate({ path: `${BASE}/${id}/warehouse`, body: { warehouseId: v || null } })}
                />
              </Box>
            )}
            {canWrite && b.stopped !== undefined && b.counts.QUEUED > 0 && (
              <Button variant="outlined" disabled={act.isPending} onClick={() => act.mutate({ path: `${BASE}/${id}/stop` })} sx={{ minHeight: 44 }}>
                {t('Okumayı durdur')}
              </Button>
            )}
            {canWrite && !!b.stopped && !b.busy && (
              <Button variant="outlined" disabled={act.isPending} onClick={() => act.mutate({ path: `${BASE}/${id}/resume`, body: { model } })} sx={{ minHeight: 44 }}>
                {t('Kalan {n} belgeyi oku', { n: b.stopped })}
              </Button>
            )}
            {canWrite && b.counts.READ > 0 && (
              <Button variant="contained" onClick={() => setConfirmAll(true)}>
                {t('Uygun olanları onayla')}
              </Button>
            )}
          </Stack>
          {b.items.some((i) => i.via === 'READER') && (
            <Alert severity="info">{t('Fotoğraf ve PDF belge okuyucuyla okunur; yapay zekâ okuyucusunda her okuma (yeniden okuma dahil) kredi harcar. e-Fatura XML\'i kredisiz okunur.')}</Alert>
          )}
          <ResponsiveTable
            label={t('Partideki belgeler')}
            rows={b.items}
            rowKey={(i) => i.id}
            card={(i, index) => ({
              title: i.fileName,
              subtitle: [i.supplierName, i.documentNo, i.documentDate ? fmtDate(i.documentDate) : null].filter(Boolean).join(' · ') || undefined,
              badge: <Chip size="small" color={TONE[i.status]} label={i.statusLabel} />,
              amount: i.draftTotal !== null ? fmtRecordedMoney(i.draftTotal, i.currency) : undefined,
              fields: [{ label: t('Sıra'), value: String(index + 1) }, wh.ok && { label: t('Depo'), value: i.warehouseSet ? whName(i.warehouseId) : t('{ad} (parti)', { ad: whName(b.defaultWarehouseId) }) }, hasFlags(i) && { label: t('Uyarı'), value: <Flags item={i} /> }],
              actions: actions(i, index),
              tone: i.status === 'FAILED' ? 'error' : i.duplicate || waitsRate(i) ? 'warning' : undefined,
            })}
          >
            <TableContainer>
              <Table size="small" aria-label={t('Partideki belgeler')}>
                <TableHead>
                  <TableRow>
                    <TableCell>{t('Sıra')}</TableCell>
                    <TableCell>{t('Dosya')}</TableCell>
                    <TableCell>{t('Durum')}</TableCell>
                    <TableCell>{t('Tedarikçi')}</TableCell>
                    <TableCell>{t('Belge')}</TableCell>
                    <TableCell align="right">{t('Okunan toplam')}</TableCell>
                    {wh.ok && <TableCell>{t('Depo')}</TableCell>}
                    <TableCell>{t('Uyarı')}</TableCell>
                    <TableCell />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {b.items.map((i, index) => (
                    <TableRow key={i.id}>
                      <TableCell>{index + 1}</TableCell>
                      <TableCell>{i.fileName}</TableCell>
                      <TableCell>
                        <Chip size="small" color={TONE[i.status]} label={i.statusLabel} />
                      </TableCell>
                      <TableCell>{i.supplierName ?? '—'}</TableCell>
                      <TableCell>{[i.documentNo, i.documentDate ? fmtDate(i.documentDate) : null].filter(Boolean).join(' · ') || '—'}</TableCell>
                      <TableCell align="right">{i.draftTotal !== null ? fmtRecordedMoney(i.draftTotal, i.currency) : '—'}</TableCell>
                      {wh.ok && (
                        <TableCell>
                          {i.warehouseSet ? whName(i.warehouseId) : (
                            <Typography variant="body2" color="text.secondary">
                              {whName(b.defaultWarehouseId)}{' '}{t('(parti)')}
                            </Typography>
                          )}
                        </TableCell>
                      )}
                      <TableCell>
                        <Flags item={i} />
                      </TableCell>
                      <TableCell>{actions(i, index)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </ResponsiveTable>
          {open && <ItemDialog id={open} siblings={b.items} onOpen={setOpen} branches={branches} businessId={b.businessId} defaultWarehouseId={b.defaultWarehouseId} onClose={() => setOpen(null)} />}
          {confirmAll && <ConfirmAllDialog batch={b} branches={branches} onClose={() => setConfirmAll(false)} />}
        </Stack>
      )}
    </Box>
  );
}

export function InvoiceBatchPage() {
  const scope = useLedgerBranches();
  const { data: access } = useAccess();
  const [params, setParams] = useSearchParams();
  const fromUrl = params.get('businessId');
  const businessId = fromUrl && scope.businesses.some((b) => b.id === fromUrl) ? fromUrl : scope.businessId;
  const batchId = params.get('parti');
  const canWrite = can(access, 'INVOICE_CREATE');
  const list = useBatchQuery<{ items: BatchHead[]; maxFiles?: number; filesPerRequest?: number }>('invoice-batches', businessId ? `${BASE}${financeQs({ businessId })}` : null);
  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const perRequest = list.data?.filesPerRequest ?? 20;
  const maxFiles = list.data?.maxFiles ?? 20;
  const [tooMany, setTooMany] = useState(0);
  const reader = useInvoiceReader(canWrite).data;
  const models = (reader?.enabled && reader.models) || [];
  const [picked, setPicked] = useState('');
  const model = models.length > 1 ? picked || null : undefined;
  const upload = useAccountMutation(async (api, files: File[]) => {
    const send = (path: string, part: File[]) => {
      const form = new FormData();
      for (const f of part) form.append('files', f);
      return api.upload<BatchDetail>(path, form);
    };
    const batch = await send(`${BASE}${financeQs({ businessId, model: model ?? undefined })}`, files.slice(0, perRequest));
    // Parti hemen açılır: sonraki bölüm yüklenemezse ilk belgeler ekranda kalır, hata üstte yazar.
    setParam('parti', batch.id);
    for (let i = perRequest; i < files.length; i += perRequest) await send(`${BASE}/${batch.id}/files${financeQs({ model: model ?? undefined })}`, files.slice(i, i + perRequest));
    return batch;
  }, INVALIDATE);
  return (
    <>
      <PageHeader
        title={t('Toplu fatura okuma')}
        subtitle={t('Birden çok faturayı birlikte yükleyin (fotoğraf, PDF, e-Fatura XML, CSV, JSON, HTML ya da metin); sırayla okunur, eşleşmeleri onayladığınız belge taslak alış faturası olur.')}
        action={
          <Stack data-tour="muh-toplu-okuma-yukle" direction="row" spacing={1} useFlexGap flexWrap="wrap">
            <Button variant="outlined" component={RouterLink} to={EBELGE_PATHS.incoming}>
              {t('e-Belge')}
            </Button>
            {canWrite && businessId && (
              <Button component="label" variant="contained" startIcon={<CloudUploadIcon />} disabled={upload.isPending}>
                {upload.isPending ? t('Yükleniyor…') : t('Belgeleri yükle')}
                <input
                  type="file"
                  hidden
                  multiple
                  accept={`${INVOICE_FILE_ACCEPT},${INVOICE_TEXT_ACCEPT}`}
                  aria-label={t('Fatura belgeleri')}
                  onChange={(e) => {
                    const files = Array.from(e.target.files ?? []);
                    e.target.value = '';
                    if (!files.length) return;
                    setTooMany(files.length > maxFiles ? files.length : 0);
                    upload.mutate(files.slice(0, maxFiles));
                  }}
                />
              </Button>
            )}
          </Stack>
        }
      />
      <Stack spacing={2}>
        <BusinessSelect businesses={scope.businesses} value={businessId} onChange={(id) => setParam('businessId', id)} />
        {models.length > 1 && <ReaderModel models={models} balance={reader?.balance ?? 0} value={picked} onChange={setPicked} />}
        <ErrorAlert error={upload.error} />
        {tooMany > 0 && !upload.isPending && !upload.error && (
          <Alert severity="warning" onClose={() => setTooMany(0)}>
            {t('{secilen} belge seçtiniz; bir partide en çok {n} belge okunur. İlk {n} belge yüklendi, kalanları ayrı bir partide yükleyin.', { secilen: tooMany, n: maxFiles })}
          </Alert>
        )}
        {batchId ? (
          <Box>
            <Link component="button" type="button" underline="hover" variant="body2" onClick={() => setParam('parti', '')} sx={{ mb: 1 }}>
              {t('← Partiler')}
            </Link>
            <BatchView key={batchId} id={batchId} branches={scope.branches} canWrite={canWrite} model={model} />
          </Box>
        ) : (
          <Box data-tour="muh-toplu-okuma-partiler">
            <ResponsiveTable
              label={t('Okuma partileri')}
              rows={list.data?.items ?? []}
              rowKey={(b) => b.id}
              loading={list.isPending && !!businessId}
              error={list.error}
              onRetry={() => void list.refetch()}
              empty={<EmptyState title={t('Henüz parti yok')} text={t('Bir seferde en çok {n} belge yükleyin; okunan belgeler burada parti parti listelenir.', { n: maxFiles })} />}
              card={(b) => ({
                title: b.name,
                subtitle: `${fmtDateTime(b.createdAt)} · ${b.createdByName}`,
                fields: [
                  { label: t('Belge'), value: String(b.total) },
                  { label: t('Onay bekleyen'), value: String(b.counts.READ) },
                  { label: t('Aktarılan'), value: String(b.counts.CONFIRMED) },
                  { label: t('Okunamayan'), value: String(b.counts.FAILED) },
                ],
                onOpen: () => setParam('parti', b.id),
              })}
            >
              <Table size="small" aria-label={t('Okuma partileri')}>
                <TableHead>
                  <TableRow>
                    <TableCell>{t('Parti|okuma')}</TableCell>
                    <TableCell>{t('Yükleyen')}</TableCell>
                    <TableCell align="right">{t('Belge')}</TableCell>
                    <TableCell align="right">{t('Onay bekleyen')}</TableCell>
                    <TableCell align="right">{t('Aktarılan')}</TableCell>
                    <TableCell align="right">{t('Okunamayan')}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {(list.data?.items ?? []).map((b) => (
                    <TableRow key={b.id} hover sx={{ cursor: 'pointer' }} onClick={() => setParam('parti', b.id)}>
                      <TableCell>
                        <Link component="button" type="button" underline="hover" onClick={() => setParam('parti', b.id)}>
                          {b.name}
                        </Link>
                        <Typography variant="caption" color="text.secondary" display="block">
                          {fmtDateTime(b.createdAt)}
                        </Typography>
                      </TableCell>
                      <TableCell>{b.createdByName}</TableCell>
                      <TableCell align="right">{b.total}</TableCell>
                      <TableCell align="right">{b.counts.READ}</TableCell>
                      <TableCell align="right">{b.counts.CONFIRMED}</TableCell>
                      <TableCell align="right">{b.counts.FAILED}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </ResponsiveTable>
          </Box>
        )}
      </Stack>
    </>
  );
}
