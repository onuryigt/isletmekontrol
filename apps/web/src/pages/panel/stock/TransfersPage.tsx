/**
 * Depo transferi (50. aşama). Kaynak depodan çıkış, hedef depoya giriş tek
 * belgedir. Aynı şubede hemen teslim alınır; başka şubeye giden transfer
 * hedef teslim alana kadar "yolda" kalır. Gider ve kasa modülü açıksa başka
 * şubeye giden transfer için irsaliye ve faturalar kendiliğinden oluşur.
 */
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

import { ApiError } from '../../../api/client';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { StatTile, StatusBadge } from '../../../components/ui';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../lib/format';
import { saveBlob } from '../../../lib/download';
import { useAccountMutation } from '../../../lib/queries';
import { useSession } from '../../../lib/session';
import { fmtQty, type LookupProduct, parseQty, stockQs, useProductLookup } from '../../../lib/stock';
import {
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
} from './common';
import { ReceiptSummary, ReceiveDialog, ReceivedNote, TransferDifferencesView } from './TransferShipping';

const TONE: Record<TransferStatus, 'behind' | 'ahead' | 'info'> = { IN_TRANSIT: 'behind', RECEIVED: 'ahead', CANCELLED: 'info' };

interface LineDraft {
  key: number;
  productId: string;
  quantity: string;
  unitId: string;
  price: string;
  discount: string;
}

let lineSeq = 0;
const emptyLine = (): LineDraft => ({ key: ++lineSeq, productId: '', quantity: '', unitId: '', price: '', discount: '' });

/** Yüzde metnini on bine çevirir ("12,5" → 1250). */
export function discountBpOf(text: string): number | null {
  if (!text.trim()) return 0;
  const n = Number(text.replace(',', '.'));
  if (!Number.isFinite(n) || n < 0 || n > 100) return null;
  return Math.round(n * 100);
}

function TransferDialog({ scope, selectedWarehouse, editing, onClose }: { selectedWarehouse?: string; scope: StockScope; editing?: TransferDetail; onClose(): void }) {
  const warehouses = scope.warehouses;
  const [sourceId, setSourceId] = useState(() => editing?.sourceWarehouseId ?? initialWarehouse(scope, selectedWarehouse ?? ''));
  const [targetId, setTargetId] = useState(editing?.targetWarehouseId ?? '');
  const [transferDate, setTransferDate] = useState(editing?.transferDate ?? todayKey());
  const [note, setNote] = useState(editing?.note ?? '');
  const [vat, setVat] = useState(String(editing?.vatRate ?? 10));
  const [receiveNow, setReceiveNow] = useState<boolean | null>(null);
  const [invoiced, setInvoiced] = useState(false);
  const [lines, setLines] = useState<LineDraft[]>(() =>
    editing
      ? [
          ...editing.lines.map((l) => ({
            key: ++lineSeq,
            productId: l.productId,
            quantity: String(l.quantity).replace('.', ','),
            unitId: l.unitId,
            price: tlInput(l.unitPrice),
            discount: l.discountBp ? String(l.discountBp / 100).replace('.', ',') : '',
          })),
          emptyLine(),
        ]
      : [emptyLine()],
  );
  const [error, setError] = useState<string | null>(null);
  const [shortage, setShortage] = useState<string | null>(null);
  const source = warehouses.find((w) => w.id === sourceId);
  const lookup = useProductLookup(source?.businessId);
  const targets = useTransferTargets(editing ? '' : sourceId);
  const targetList = targets.data?.items ?? [];
  const target = targetList.find((t) => t.id === targetId);
  const products = lookup.data?.items ?? [];
  const units = lookup.data?.units ?? [];
  const sameBranch = editing ? editing.sourceBranchId === editing.targetBranchId : !!target?.sameBranch;
  const canInvoice = !editing && !!targets.data?.financeActive && !!target && !target.sameBranch;
  const save = useAccountMutation(
    (api, body: Record<string, unknown>) => (editing ? api.put<TransferDetail>(`/stock/transfers/${editing.id}`, body) : api.post<TransferDetail>('/stock/transfers', body)),
    STOCK2_INVALIDATE,
  );
  const setLine = (key: number, patch: Partial<LineDraft>) => setLines((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const pick = (key: number, p: LookupProduct | null) =>
    setLines((all) => {
      const next = all.map((l) => (l.key === key ? { ...l, productId: p?.id ?? '', unitId: p ? p.unitId : '', price: p ? tlInput(p.lastCost) : '' } : l));
      const last = next[next.length - 1];
      return p && last.key === key && next.length < 200 ? [...next, emptyLine()] : next;
    });
  const filled = lines.filter((l) => l.productId);
  const preview = filled.reduce((s, l) => {
    const q = parseQty(l.quantity) ?? 0;
    const price = kurusOf(l.price) ?? 0;
    return s + transferLineTotal(q, price, discountBpOf(l.discount) ?? 0);
  }, 0);

  const submit = (force: boolean) => {
    if (!sourceId || (!editing && !source)) return setError('Kaynak depoyu seçin.');
    if (!editing && !targetId) return setError('Hedef depoyu seçin.');
    if (filled.length === 0) return setError('En az bir ürün satırı ekleyin.');
    const vatRate = Number(vat);
    if (!Number.isInteger(vatRate) || vatRate < 0 || vatRate > 100) return setError('KDV oranını 0 ile 100 arasında tam sayı olarak girin.');
    const out: Record<string, unknown>[] = [];
    for (const [i, l] of filled.entries()) {
      const name = products.find((p) => p.id === l.productId)?.name ?? `${i + 1}. satır`;
      const quantity = parseQty(l.quantity);
      if (!quantity || quantity <= 0) return setError(`${name}: miktarı sıfırdan büyük bir sayı olarak girin.`);
      if (!l.unitId) return setError(`${name}: birimi seçin.`);
      const unitPrice = l.price.trim() ? kurusOf(l.price) : null;
      if (l.price.trim() && unitPrice === null) return setError(`${name}: birim fiyatı geçerli bir tutar olarak girin.`);
      const discountBp = discountBpOf(l.discount);
      if (discountBp === null) return setError(`${name}: iskontoyu 0 ile 100 arasında yüzde olarak girin.`);
      out.push({ productId: l.productId, quantity, unitId: l.unitId, unitPrice, discountBp });
    }
    setError(null);
    setShortage(null);
    const body: Record<string, unknown> = { transferDate, note: note.trim() || undefined, vatRate, lines: out, ...(force ? { force: true } : {}) };
    if (!editing) {
      body.sourceWarehouseId = sourceId;
      body.targetWarehouseId = targetId;
      if (receiveNow !== null) body.receiveNow = receiveNow;
      if (canInvoice && invoiced) body.invoiced = true;
    }
    save.mutate(body, {
      onSuccess: onClose,
      onError: (e) => {
        if (e instanceof ApiError && e.code === 'INSUFFICIENT_STOCK') setShortage(e.message);
      },
    });
  };
  const saveError = save.error instanceof ApiError && save.error.code === 'INSUFFICIENT_STOCK' ? null : save.error;
  const effectiveReceive = receiveNow ?? sameBranch;

  return (
    <Dialog open onClose={onClose} maxWidth="lg" fullWidth>
      <DialogTitle>{editing ? `Transferi düzenle: ${editing.documentNo}` : 'Depo transferi'}</DialogTitle>
      <DialogContent>
        <Grid container spacing={2} sx={{ mt: 0 }}>
          <Grid size={{ xs: 12, sm: 6, md: 4 }}>
            <WarehouseSelect
              label="Kaynak depo"
              warehouses={warehouses}
              value={sourceId}
              onChange={(id) => {
                if (warehouses.find((w) => w.id === id)?.businessId !== source?.businessId) setLines([emptyLine()]);
                setSourceId(id);
                setTargetId('');
                setShortage(null);
              }}
              required
              fullWidth
              disabled={!!editing}
            />
          </Grid>
          <Grid size={{ xs: 12, sm: 6, md: 4 }}>
            {editing ? (
              <TextField size="small" label="Hedef depo" value={`${editing.targetBranchName} · ${editing.targetWarehouseName}`} disabled fullWidth />
            ) : (
              <TextField select size="small" label="Hedef depo" value={targetList.some((t) => t.id === targetId) ? targetId : ''} onChange={(e) => setTargetId(e.target.value)} required fullWidth disabled={!sourceId}>
                {targetList.map((t) => (
                  <MenuItem key={t.id} value={t.id}>
                    {t.sameBranch ? t.name : `${t.crossBusiness ? `${t.businessName} · ` : ''}${t.branchName} · ${t.name}`}
                  </MenuItem>
                ))}
              </TextField>
            )}
          </Grid>
          <Grid size={{ xs: 6, md: 2 }}>
            <DayField label="Transfer günü" value={transferDate} onChange={setTransferDate} max={todayKey()} required fullWidth />
          </Grid>
          <Grid size={{ xs: 6, md: 2 }}>
            <TextField size="small" label="KDV (%)" value={vat} onChange={(e) => setVat(e.target.value)} fullWidth slotProps={{ htmlInput: { inputMode: 'numeric' } }} />
          </Grid>
        </Grid>
        {target?.crossBusiness && (
          <Alert severity="info" sx={{ mt: 2 }}>
            Hedef başka işletmede. Ürünler hedef işletmede önce stok koduyla, bulunamazsa adıyla eşleştirilir; eşleşen kart yoksa önce hedef işletmede kartı açın.
          </Alert>
        )}
        <Typography variant="subtitle2" sx={{ mt: 2.5, mb: 1 }}>
          Ürünler
        </Typography>
        {!source ? (
          <Alert severity="info">Ürün eklemek için önce kaynak depoyu seçin.</Alert>
        ) : lookup.isPending ? (
          <Loading rows={2} />
        ) : (
          <Stack spacing={1.25} role="group" aria-label="Transfer satırları">
            {lines.map((l, i) => {
              const p = products.find((x) => x.id === l.productId);
              const options = p ? unitsOfFamily(units, p.family, p.unitId) : [];
              return (
                <Box key={l.key} sx={{ display: 'grid', gap: 1, alignItems: 'start', gridTemplateColumns: { xs: '1fr 1fr', md: 'minmax(200px, 3fr) 110px 100px 130px 100px 40px' } }}>
                  <Box sx={{ gridColumn: { xs: '1 / -1', md: 'auto' } }}>
                    <ProductPicker products={products} value={l.productId} onChange={(prod) => pick(l.key, prod)} label={`${i + 1}. ürün`} fullWidth />
                  </Box>
                  <QtyField label="Miktar" value={l.quantity} onChange={(quantity) => setLine(l.key, { quantity })} disabled={!p} slotProps={{ htmlInput: { 'aria-label': `${i + 1}. satır miktar` } }} />
                  <TextField select size="small" label="Birim" value={options.some((u) => u.id === l.unitId) ? l.unitId : ''} onChange={(e) => setLine(l.key, { unitId: e.target.value })} disabled={!p}>
                    {options.map((u) => (
                      <MenuItem key={u.id} value={u.id}>
                        {u.abbreviation}
                      </MenuItem>
                    ))}
                  </TextField>
                  <MoneyField label="Birim fiyat" value={l.price} onChange={(price) => setLine(l.key, { price })} disabled={!p} slotProps={{ htmlInput: { 'aria-label': `${i + 1}. satır birim fiyat` } }} />
                  <TextField size="small" label="İskonto %" value={l.discount} onChange={(e) => setLine(l.key, { discount: e.target.value })} disabled={!p} slotProps={{ htmlInput: { inputMode: 'decimal', 'aria-label': `${i + 1}. satır iskonto` } }} />
                  <IconButton size="small" aria-label={`${i + 1}. satırı sil`} disabled={lines.length === 1} onClick={() => setLines((all) => all.filter((x) => x.key !== l.key))} sx={{ mt: 0.25 }}>
                    <DeleteOutlineIcon fontSize="small" />
                  </IconButton>
                </Box>
              );
            })}
            <Stack direction="row" justifyContent="space-between" alignItems="center">
              <Button size="small" startIcon={<AddIcon />} onClick={() => setLines((all) => [...all, emptyLine()])} disabled={lines.length >= 200}>
                Satır ekle
              </Button>
              <Typography variant="body2">
                {filled.length} ürün · Tutar (KDV hariç) <strong>{fmtMoney(preview)}</strong>
              </Typography>
            </Stack>
            <Typography variant="caption" color="text.secondary">
              Barkod okuyucuyla ürün kutusuna okutun ya da stok kodunu yazın: ürün seçilir ve yeni satır açılır.
            </Typography>
            <Typography variant="caption" color="text.secondary">
              Birim fiyat boş bırakılırsa ürünün son alış fiyatı kullanılır. Hedef depoda maliyet bu fiyattan yazılır.
            </Typography>
          </Stack>
        )}
        <Stack spacing={0.5} sx={{ mt: 2 }}>
          <TextField size="small" label="Not" value={note} onChange={(e) => setNote(e.target.value)} slotProps={{ htmlInput: { maxLength: 500 } }} />
          {!editing && target && (
            <FormControlLabel
              control={<Checkbox checked={effectiveReceive} onChange={(e) => setReceiveNow(e.target.checked)} />}
              label={sameBranch ? 'Hedef depoya hemen gir' : 'Hedef şube teslim almış say (beklemeden girer)'}
            />
          )}
          {canInvoice && <FormControlLabel control={<Checkbox checked={invoiced} onChange={(e) => setInvoiced(e.target.checked)} />} label="İrsaliye ve faturaları da oluştur (kaynakta satış faturası ve irsaliye, hedefte alış faturası)" />}
        </Stack>
        <Box sx={{ mt: 2 }}>
          {error && <Alert severity="error">{error}</Alert>}
          {shortage && (
            <Alert
              severity="warning"
              action={
                <Button color="inherit" size="small" disabled={save.isPending} onClick={() => submit(true)}>
                  Yine de gönder
                </Button>
              }
            >
              {shortage} Kaynak depoda kayıtlı stok yetersiz görünüyor. Ürün gerçekten gönderildiyse yine de kaydedebilirsiniz; bakiye eksiye düşer ve sayımla düzeltilir.
            </Alert>
          )}
          <ErrorAlert error={saveError ?? lookup.error ?? targets.error} />
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" onClick={() => submit(false)} disabled={save.isPending}>
          {editing ? 'Değişiklikleri kaydet' : 'Transferi kaydet'}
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
    mutationFn: async () => {
      const r = await sessionApi.download(`/stock/transfers/${id}/difference-note`, 'iade-tutanagi.pdf');
      saveBlob(r.blob, r.filename);
    },
  });
  const draft = useAccountMutation((api) => api.post<{ invoices: { id: string }[] }>(`/stock/transfers/${id}/difference-invoice`, {}), [...STOCK2_INVALIDATE, 'ledger-invoices']);
  if (editing && t) return <TransferDialog scope={scope} editing={t} onClose={() => setEditing(false)} />;
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth sx={t?.handover ? {
      '@media print': {
        '& .MuiDialogActions-root, & .MuiBackdrop-root': { display: 'none' },
        '& .MuiDialog-container, & .MuiDialog-paper, & .MuiDialogContent-root, & .MuiTableContainer-root': {
          display: 'block', overflow: 'visible', height: 'auto', maxHeight: 'none', boxShadow: 'none',
        },
        '& tr': { breakInside: 'avoid' },
      },
    } : undefined}>
      <DialogTitle>{t ? `Transfer ${t.documentNo}` : 'Transfer'}</DialogTitle>
      <DialogContent>
        {transfer.isPending && <Loading />}
        <ErrorAlert error={transfer.error ?? act.error} />
        {t && (
          <Stack spacing={2}>
            <Stack direction="row" spacing={1} alignItems="center">
              <StatusBadge status={TONE[t.status]} label={t.statusLabel} />
              {t.hasDifference && <Chip size="small" color="warning" label="Farklı teslim" />}
              <Typography variant="body2" color="text.secondary">
                {fmtDate(t.transferDate)} · {t.sentByName}
              </Typography>
            </Stack>
            <Grid container spacing={2}>
              <Grid size={{ xs: 12, sm: 6 }}>
                <Typography variant="caption" color="text.secondary">
                  Kaynak
                </Typography>
                <Typography>
                  {t.crossBusiness ? `${t.sourceBusinessName} · ` : ''}
                  {t.sourceBranchName} · {t.sourceWarehouseName}
                </Typography>
              </Grid>
              <Grid size={{ xs: 12, sm: 6 }}>
                <Typography variant="caption" color="text.secondary">
                  Hedef
                </Typography>
                <Typography>
                  {t.crossBusiness ? `${t.targetBusinessName} · ` : ''}
                  {t.targetBranchName} · {t.targetWarehouseName}
                </Typography>
              </Grid>
            </Grid>
            {t.receivedAt && (
              <Typography variant="body2">
                {t.receivedByName} {fmtDateTime(t.receivedAt)} teslim aldı.
              </Typography>
            )}
            {t.cancelledAt && (
              <Alert severity="info">
                {t.cancelledByName} {fmtDateTime(t.cancelledAt)} iptal etti. Gerekçe: {t.cancelReason}
              </Alert>
            )}
            <TableContainer component={Card} variant="outlined">
              <Table size="small" aria-label="Transfer satırları">
                <TableHead>
                  <TableRow>
                    <TableCell>Ürün</TableCell>
                    <TableCell align="right">Miktar</TableCell>
                    <TableCell align="right">Birim fiyat</TableCell>
                    <TableCell align="right">İskonto</TableCell>
                    <TableCell align="right">Tutar</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {t.lines.map((l) => (
                    <TableRow key={l.id}>
                      <TableCell>
                        {l.productName}
                        {l.targetProductName !== l.productName && (
                          <Typography variant="caption" color="text.secondary" display="block">
                            Hedefte: {l.targetProductName} ({fmtQty(l.targetQuantity)} {l.targetUnit})
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell align="right" sx={numCell}>
                        {fmtQty(l.quantity)} {l.unit}
                        <ReceivedNote line={l} />
                      </TableCell>
                      <TableCell align="right" sx={numCell}>
                        <Money v={l.unitPrice} />
                      </TableCell>
                      <TableCell align="right" sx={numCell}>
                        {l.discountBp ? `%${fmtQty(l.discountBp / 100)}` : '–'}
                      </TableCell>
                      <TableCell align="right" sx={numCell}>
                        <Money v={l.lineTotal} />
                      </TableCell>
                    </TableRow>
                  ))}
                  <TableRow>
                    <TableCell colSpan={4}>
                      <strong>Toplam (KDV hariç, KDV %{t.vatRate})</strong>
                    </TableCell>
                    <TableCell align="right" sx={numCell}>
                      <strong>{fmtMoney(t.totalAmount)}</strong>
                    </TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </TableContainer>
            <ReceiptSummary transfer={t} />
            {t.invoices.length > 0 && (
              <>
                <Divider />
                <Typography variant="subtitle2">Belgeler</Typography>
                {t.invoices.map((inv) => (
                  <Typography key={inv.id} variant="body2">
                    {INVOICE_KIND_LABEL[inv.kind]} {inv.documentNo} · {fmtMoney(inv.grandTotal)}
                    {inv.status === 'CANCELLED' ? ' · İptal' : ''}
                  </Typography>
                ))}
              </>
            )}
            {(t.differenceInvoices ?? []).length > 0 && (
              <Stack spacing={0.5} aria-label="Fark faturası taslakları">
                <Typography variant="subtitle2">Fark (iade) faturası</Typography>
                {(t.differenceInvoices ?? []).map((inv) => (
                  <Typography key={inv.id} variant="body2">
                    {inv.kind === 'PURCHASE' ? 'Alış iadesi' : 'Satış iadesi'} {inv.documentNo} · {fmtMoney(inv.grandTotal)} · {inv.status === 'DRAFT' ? 'Taslak (onayınızı bekliyor)' : inv.status === 'CANCELLED' ? 'İptal' : inv.status === 'APPROVED' ? 'Onaylı' : inv.status}
                  </Typography>
                ))}
              </Stack>
            )}
            {(note.error || draft.error) && <ErrorAlert error={note.error ?? draft.error} />}
            {draft.data && <Alert severity="success">Fark faturası taslağı açıldı; tutanak taslağa eklendi. Onay için fatura ekranına geçin.</Alert>}
            {t.handover && (
              <Stack sx={{ display: 'none', displayPrint: 'flex', mt: 3, breakInside: 'avoid' }} spacing={4}>
                <Typography variant="h6">Teslim ve gönderim formu</Typography>
                <Typography>Gönderen · Adı, tarih ve imza __________________________</Typography>
                <Typography>Teslim alan · Adı, tarih ve imza ________________________</Typography>
              </Stack>
            )}
            {t.note && (
              <Typography variant="body2" color="text.secondary">
                Not: {t.note}
              </Typography>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Kapat</Button>
        {t?.handover && <Button onClick={() => window.print()}>Teslim ve gönderim formu</Button>}
        {t?.can.edit && <Button onClick={() => setEditing(true)}>Düzenle</Button>}
        {t?.status === 'RECEIVED' && t.hasDifference && (
          <Button onClick={() => note.mutate()} disabled={note.isPending}>
            İade tutanağı (PDF)
          </Button>
        )}
        {t?.can.differenceInvoice && !(t.differenceInvoices ?? []).some((i) => i.status !== 'CANCELLED') && (
          <Button onClick={() => draft.mutate()} disabled={draft.isPending}>
            Fark faturası taslağı
          </Button>
        )}
        {t?.can.invoice && (
          <Button onClick={() => act.mutate({ path: 'invoice' })} disabled={act.isPending}>
            Fatura oluştur
          </Button>
        )}
        {t?.can.cancel && (
          <Button color="error" onClick={() => setCancelling(true)}>
            İptal et
          </Button>
        )}
        {t?.can.receive && (
          <Button variant="contained" onClick={() => setReceiving(true)} disabled={act.isPending}>
            Teslim al
          </Button>
        )}
      </DialogActions>
      {receiving && t && <ReceiveDialog transfer={t} onClose={() => setReceiving(false)} />}
      {cancelling && t && (
        <ReasonDialog
          title="Transferi iptal et"
          text={`${t.status === 'RECEIVED' ? 'Hedef depodaki giriş ve kaynak depodaki çıkış' : 'Kaynak depodaki çıkış'} ters hareketle geri alınır${t.invoices.length ? ', bağlı irsaliye ve faturalar iptal edilir' : ''}.`}
          confirmLabel="Transferi iptal et"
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
  const { range, setRange, error: rangeError, today } = useUrlRange('last30');
  const [warehouseId, setWarehouseId] = useUrlParam('depo');
  const [direction, setDirection] = useUrlParam('yon');
  const [status, setStatus] = useUrlParam('durum');
  const [q, setQ] = useUrlParam('ara');
  const [group, setGroup] = useUrlParam('grup');
  const [view, setView] = useUrlParam('gorunum');
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const warehouses = scope.warehouses.filter((w) => !scope.branchId || w.branchId === scope.branchId);
  const validWarehouse = warehouses.some((w) => w.id === warehouseId) ? warehouseId : '';
  const filter = { branchId: scope.branchId, warehouseId: validWarehouse, direction, status, q, from: range.from, to: range.to, groupByProduct: group === '1' || undefined };
  const list = useTransfers(filter);
  const differencesView = view === 'fark';
  const data = list.data;
  const side = (t: TransferRow, which: 'source' | 'target') =>
    which === 'source' ? `${t.sourceBranchId === t.targetBranchId ? '' : `${t.sourceBranchName} · `}${t.sourceWarehouseName}` : `${t.sourceBranchId === t.targetBranchId ? '' : `${t.targetBranchName} · `}${t.targetWarehouseName}`;
  return (
    <>
      <PageHeader
        title="Depo transferi"
        subtitle="Depolar, şubeler ve işletmeler arasında ürün gönderin; çıkış ve giriş tek belgede izlenir."
        action={
          data?.canCreate && (
            <Button data-tour="stok-transfer-yeni" variant="contained" startIcon={<AddIcon />} onClick={() => setAdding(true)}>
              Transfer yap
            </Button>
          )
        }
      />
      <Tabs value={differencesView ? 'fark' : ''} onChange={(_, v: string) => setView(v)} sx={{ mb: 2 }} variant="scrollable" allowScrollButtonsMobile>
        <Tab value="" label="Transferler" />
        <Tab value="fark" label="Teslim farkları" />
      </Tabs>
      <Filters>
        <BranchSelect branches={scope.branches} value={scope.branchId} onChange={scope.setBranchId} allLabel="Bütün şubeler" />
        <WarehouseSelect warehouses={warehouses} value={validWarehouse} onChange={setWarehouseId} allLabel="Bütün depolar" />
        {!differencesView && (<>
        <TextField data-tour="stok-transfer-yon" select size="small" label="Yön" value={direction} onChange={(e) => setDirection(e.target.value)} sx={{ minWidth: 130 }}>
          <MenuItem value="">Hepsi</MenuItem>
          <MenuItem value="OUT">Giden</MenuItem>
          <MenuItem value="IN">Gelen</MenuItem>
        </TextField>
        <TextField data-tour="stok-transfer-durum" select size="small" label="Durum" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 150 }}>
          <MenuItem value="">Hepsi</MenuItem>
          {(Object.keys(TRANSFER_STATUS_LABEL) as TransferStatus[]).map((k) => (
            <MenuItem key={k} value={k}>
              {TRANSFER_STATUS_LABEL[k]}
            </MenuItem>
          ))}
        </TextField>
        <SearchField value={q} onChange={setQ} placeholder="Belge no ya da ürün ara" />
        <FormControlLabel control={<Checkbox checked={group === '1'} onChange={(e) => setGroup(e.target.checked ? '1' : '')} />} label="Ürüne göre grupla" />
        </>)}
        <RangeFields range={range} onRange={setRange} today={today} />
      </Filters>
      {rangeError && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {rangeError}
        </Alert>
      )}
      {differencesView && <TransferDifferencesView filter={{ branchId: scope.branchId, warehouseId: validWarehouse, from: range.from, to: range.to }} onOpen={setOpenId} />}
      {!differencesView && list.isPending && <Loading />}
      <ErrorAlert error={differencesView ? scope.list.error : (list.error ?? scope.list.error)} />
      {!differencesView && data && (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 12, sm: 4 }}>
              <StatTile label="Transfer" value={data.total.count} />
            </Grid>
            <Grid size={{ xs: 6, sm: 4 }}>
              <StatTile label="Yolda" value={data.total.inTransit} />
            </Grid>
            <Grid size={{ xs: 6, sm: 4 }}>
              <StatTile label="Tutar (KDV hariç)" value={fmtMoney(data.total.amount)} />
            </Grid>
          </Grid>
          <Stack data-tour="stok-transfer-disa-aktar" direction="row" justifyContent="flex-end" sx={{ mb: 1 }}>
            <ExportButtons path={`/stock/transfers/export${stockQs(filter)}`} name="transferler" disabled={data.items.length === 0} />
          </Stack>
          {data.items.length === 0 ? (
            <EmptyState
              title="Bu aralıkta transfer yok"
              text={data.canCreate ? 'Kaynak ve hedef depoyu seçip ürünleri ekleyerek ilk transferi yapın.' : 'Süzgeçleri ya da tarih aralığını değiştirin.'}
              action={
                data.canCreate && (
                  <Button variant="contained" onClick={() => setAdding(true)}>
                    Transfer yap
                  </Button>
                )
              }
            />
          ) : data.groups ? (
            <ResponsiveTable
              label="Ürüne göre transferler"
              rows={data.groups}
              rowKey={(g) => g.productId}
              card={(g) => ({
                label: g.productName,
                title: g.productName,
                subtitle: g.productCode,
                amount: <Money v={g.amount} />,
                amountLabel: 'Tutar',
                fields: [
                  { label: 'Miktar', value: `${fmtQty(g.quantity)} ${g.unit}` },
                  { label: 'Transfer', value: g.transfers },
                ],
              })}
            >
              <TableContainer component={Card}>
                <Table size="small" aria-label="Ürüne göre transferler">
                  <TableHead>
                    <TableRow>
                      <TableCell>Ürün</TableCell>
                      <TableCell align="right">Miktar</TableCell>
                      <TableCell align="right">Transfer</TableCell>
                      <TableCell align="right">Tutar</TableCell>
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
                          <Money v={g.amount} />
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
                label="Transferler"
                rows={data.items}
                rowKey={(t) => t.id}
                card={(t) => ({
                  label: `Transfer ${t.documentNo}`,
                  title: `${side(t, 'source')} → ${side(t, 'target')}`,
                  subtitle: [fmtDate(t.transferDate), t.documentNo, t.invoiced ? 'Faturalı' : null].filter(Boolean).join(' · '),
                  amount: <Money v={t.totalAmount} />,
                  amountLabel: 'Tutar',
                  badge: (
                    <>
                      <StatusBadge status={TONE[t.status]} label={t.statusLabel} />
                      {t.hasDifference && <Chip size="small" color="warning" variant="outlined" label="Farklı teslim" sx={{ ml: 0.5 }} />}
                    </>
                  ),
                  onOpen: () => setOpenId(t.id),
                })}
              >
                <TableContainer component={Card}>
                  <Table size="small" aria-label="Transferler">
                    <TableHead>
                      <TableRow>
                        <TableCell>Gün</TableCell>
                        <TableCell>Belge</TableCell>
                        <TableCell>Kaynak</TableCell>
                        <TableCell>Hedef</TableCell>
                        <TableCell>Durum</TableCell>
                        <TableCell align="right">Tutar</TableCell>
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
                                Faturalı
                              </Typography>
                            )}
                          </TableCell>
                          <TableCell>{side(t, 'source')}</TableCell>
                          <TableCell>{side(t, 'target')}</TableCell>
                          <TableCell>
                            <StatusBadge status={TONE[t.status]} label={t.statusLabel} />
                            {t.hasDifference && <Chip size="small" color="warning" variant="outlined" label="Farklı teslim" sx={{ ml: 0.5 }} />}
                          </TableCell>
                          <TableCell align="right" sx={numCell}>
                            <Money v={t.totalAmount} />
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
      {adding && <TransferDialog scope={scope} selectedWarehouse={direction === 'OUT' ? validWarehouse : undefined} onClose={() => setAdding(false)} />}
      {openId && <TransferDetailDialog id={openId} scope={scope} onClose={() => setOpenId(null)} />}
    </>
  );
}
