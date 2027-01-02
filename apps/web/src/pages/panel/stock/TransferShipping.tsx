/**
 * Depo transferinde satır satır teslim alma, teslim farkı, fark fotoğrafı ve
 * fark raporu. Transfer sayfası bu parçaları kullanır; mevcut transfer akışı
 * değişmez ("Hepsi tam geldi" eskisi gibi tamamını alır).
 */
import AddAPhotoIcon from '@mui/icons-material/AddAPhoto';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
  Link,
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
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { type ChangeEvent, useEffect, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { StatTile } from '../../../components/ui';
import { useSession } from '../../../lib/session';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { fmtQty, parseQty, stockQs } from '../../../lib/stock';
import {
  DIFFERENCE_REASON_LABEL,
  type DifferenceReason,
  type ReceiveBody,
  STOCK2_INVALIDATE,
  type TransferDetail,
  type TransferDifferenceRow,
  type TransferPhoto,
  useTransferDifferences,
} from '../../../lib/stock2';
import { REQUEST_PATH } from '../../../lib/stockRequests';
import { shrinkPhoto } from '../../staff/TaskPhotos';
import { amountTotal, ExportButtons, Money, numCell, QtyField } from './common';
import { TransferRepeatsPanel } from './TransferRepeats';
import { ShortageChoice, type ShortagePick } from './TransferStages';
import { t as translate, signMark } from '../../../i18n';

const REASONS = Object.keys(DIFFERENCE_REASON_LABEL) as DifferenceReason[];

interface ReceiveDraft {
  received: string;
  damaged: string;
  reason: '' | DifferenceReason;
  note: string;
}

const qtyText = (n: number) => String(n).replace('.', ',');

/**
 * Teslim alma penceresi. Satır gövdesi yalnız sayımı gönderilenden farklı
 * olan (ya da neden/not yazılan) satırlar için gönderilir; verilmeyen satır
 * gönderildiği gibi alınmış sayılır.
 */
export function ReceiveDialog({ transfer, onClose, onDone }: { transfer: TransferDetail; onClose(): void; onDone?(t: TransferDetail): void }) {
  const theme = useTheme();
  const narrow = useMediaQuery(theme.breakpoints.down('sm'));
  const [drafts, setDrafts] = useState<Record<string, ReceiveDraft>>(() =>
    Object.fromEntries(transfer.lines.map((l) => [l.id, { received: qtyText(l.quantity), damaged: '', reason: '', note: '' }])),
  );
  const [shortageAction, setShortageAction] = useState<ShortagePick>('');
  // Kararı gönderenin verdiği sevkiyatta seçim yalnız öneridir ve zorunlu değildir.
  const stages = transfer.sourceDecides !== undefined;
  const sourceDecides = !!transfer.sourceDecides;
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const receive = useAccountMutation((api, body: ReceiveBody) => api.post<TransferDetail>(`/stock/transfers/${transfer.id}/receive`, body), STOCK2_INVALIDATE);
  const setDraft = (id: string, patch: Partial<ReceiveDraft>) => setDrafts((all) => ({ ...all, [id]: { ...all[id], ...patch } }));

  const rows = transfer.lines.map((l) => {
    const d = drafts[l.id];
    const received = parseQty(d.received);
    const damaged = d.damaged.trim() ? parseQty(d.damaged) : 0;
    const short = received !== null && received < l.quantity;
    const over = received !== null && received > l.quantity;
    const differs = received !== null && (received !== l.quantity || (damaged ?? 0) > 0);
    return { l, d, received, damaged, short, over, differs };
  });
  const anyShort = rows.some((r) => r.short);

  const send = (body: ReceiveBody) => receive.mutate(body, { onSuccess: (t) => (onDone ? onDone(t) : onClose()) });

  const submit = () => {
    const lines: NonNullable<ReceiveBody['lines']> = [];
    for (const r of rows) {
      const name = r.l.productName;
      if (r.received === null || r.received < 0) return setError(translate('{name}: gelen miktarı sıfır ya da daha büyük bir sayı olarak girin.', { name }));
      if (r.damaged === null || r.damaged < 0) return setError(translate('{name}: hasarlı miktarı sıfır ya da daha büyük bir sayı olarak girin.', { name }));
      if (r.damaged > r.received) return setError(translate('{name}: hasarlı miktar gelen miktardan çok olamaz.', { name }));
      if (r.differs || r.d.reason || r.d.note.trim()) {
        lines.push({
          lineId: r.l.id,
          receivedQuantity: r.received,
          ...(r.damaged > 0 ? { damagedQuantity: r.damaged } : {}),
          ...(r.d.reason ? { reason: r.d.reason } : {}),
          ...(r.d.note.trim() ? { note: r.d.note.trim() } : {}),
        });
      }
    }
    if (anyShort && !shortageAction && !sourceDecides) return setError(translate('Eksik gelen ürün var: eksik miktarın kaynağa geri mi alınacağını yoksa yolda kayıp mı sayılacağını seçin.'));
    setError(null);
    send({ ...(lines.length ? { lines } : {}), ...(anyShort && shortageAction ? { shortageAction } : {}), ...(note.trim() ? { note: note.trim() } : {}) });
  };

  return (
    <Dialog open onClose={receive.isPending ? undefined : onClose} maxWidth="lg" fullWidth fullScreen={narrow}>
      <DialogTitle>{translate('Teslim al:')}{' '}{transfer.documentNo}</DialogTitle>
      <DialogContent inert={receive.isPending}>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {translate('Gelen ürünleri sayın. Eksik, fazla ya da hasarlı satırı düzeltin; hasarlı kısım depoya girmez. Hepsi tam geldiyse doğrudan "Hepsi tam geldi" deyin.')}
        </Typography>
        <Stack spacing={1.5} role="group" aria-label={translate('Teslim satırları')}>
          {rows.map(({ l, d, short, over, differs }, i) => (
            <Card key={l.id} variant="outlined" sx={{ borderColor: differs ? 'warning.main' : undefined, bgcolor: differs ? 'warning.50' : undefined }}>
              <CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
                <Stack direction="row" justifyContent="space-between" alignItems="baseline" flexWrap="wrap" useFlexGap spacing={1} sx={{ mb: 1 }}>
                  <Typography fontWeight={600}>{l.productName}</Typography>
                  <Typography variant="body2" color="text.secondary">
                    {translate('Gönderilen {miktar}', { miktar: `${fmtQty(l.quantity)} ${l.unit}` })}
                  </Typography>
                  {differs && <Chip size="small" color="warning" label={short ? translate('Eksik|miktar') : over ? translate('Fazla') : translate('Hasarlı')} />}
                </Stack>
                <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr 1fr', md: '120px 120px 170px 1fr' } }}>
                  <QtyField label={translate('Gelen')} value={d.received} onChange={(received) => setDraft(l.id, { received })} slotProps={{ htmlInput: { 'aria-label': translate('{sira}. satır gelen miktar', { sira: i + 1 }) } }} />
                  <QtyField label={translate('Hasarlı')} value={d.damaged} onChange={(damaged) => setDraft(l.id, { damaged })} slotProps={{ htmlInput: { 'aria-label': translate('{sira}. satır hasarlı miktar', { sira: i + 1 }) } }} />
                  <TextField
                    select
                    size="small"
                    label={translate('Neden')}
                    value={d.reason}
                    onChange={(e) => setDraft(l.id, { reason: e.target.value as ReceiveDraft['reason'] })}
                    slotProps={{ select: { inputProps: { 'aria-label': translate('{sira}. satır fark nedeni', { sira: i + 1 }) } } }}
                    sx={{ gridColumn: { xs: '1 / -1', md: 'auto' } }}
                  >
                    <MenuItem value="">{translate('Kendiliğinden')}</MenuItem>
                    {REASONS.map((r) => (
                      <MenuItem key={r} value={r}>
                        {translate(DIFFERENCE_REASON_LABEL[r])}
                      </MenuItem>
                    ))}
                  </TextField>
                  <TextField
                    size="small"
                    label={translate('Satır notu')}
                    value={d.note}
                    onChange={(e) => setDraft(l.id, { note: e.target.value })}
                    slotProps={{ htmlInput: { maxLength: 300, 'aria-label': translate('{sira}. satır notu', { sira: i + 1 }) } }}
                    sx={{ gridColumn: { xs: '1 / -1', md: 'auto' } }}
                  />
                </Box>
              </CardContent>
            </Card>
          ))}
        </Stack>
        {anyShort && (
          <Box sx={{ mt: 2 }}>
            {sourceDecides && (
              <Alert severity="info" sx={{ mb: 1 }}>
                {translate('Karar gönderende. Dilerseniz öneri seçin; gelen sağlam miktar hemen depoya girer.')}
              </Alert>
            )}
            <ShortageChoice
              title={sourceDecides ? translate('Eksik için öneriniz (isteğe bağlı)') : translate('Eksik miktar ne olsun?')}
              value={shortageAction}
              onChange={setShortageAction}
              stages={stages}
              canLeave={stages && !sourceDecides}
            />
          </Box>
        )}
        <TextField size="small" label={translate('Teslim notu')} value={note} onChange={(e) => setNote(e.target.value)} fullWidth sx={{ mt: 2 }} slotProps={{ htmlInput: { maxLength: 500 } }} />
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
          {translate('Teslim aldıktan sonra farkın fotoğrafını transfer ayrıntısından ekleyebilirsiniz.')}
        </Typography>
        <Box sx={{ mt: 2 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={receive.error} />
        </Box>
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
        <Button onClick={onClose} disabled={receive.isPending}>{translate('Vazgeç')}</Button>
        <Button onClick={() => send({})} disabled={receive.isPending}>
          {translate('Hepsi tam geldi')}
        </Button>
        <Button variant="contained" onClick={submit} disabled={receive.isPending}>
          {translate('Sayıma göre teslim al')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Fotoğraf yetkiyle (oturum başlığıyla) indirilir, sayfada geçici adresle gösterilir. */
function useTransferPhotoUrl(transferId: string, photoId: string) {
  const { api, accountId } = useSession();
  const blob = useQuery({
    queryKey: ['stock-transfer-photo', accountId, photoId],
    queryFn: async () => (await api.download(`/stock/transfers/${transferId}/photos/${photoId}`, 'foto.jpg')).blob,
    staleTime: Infinity,
    gcTime: 10 * 60_000,
  });
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob.data || typeof URL.createObjectURL !== 'function') return;
    const u = URL.createObjectURL(blob.data);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob.data]);
  return { url, loading: blob.isPending };
}

function PhotoThumb({ transferId, photo, label, canRemove }: { transferId: string; photo: TransferPhoto; label: string; canRemove: boolean }) {
  const { url, loading } = useTransferPhotoUrl(transferId, photo.id);
  const [open, setOpen] = useState(false);
  const remove = useAccountMutation((api, id: string) => api.delete(`/stock/transfers/${transferId}/photos/${id}`), STOCK2_INVALIDATE);
  const title = translate('{label} fotoğrafı: {createdByName}, {zaman}', { label, createdByName: photo.createdByName, zaman: fmtDateTime(photo.createdAt) });
  return (
    <>
      <ButtonBase onClick={() => setOpen(true)} aria-label={title} sx={{ width: 64, height: 64, borderRadius: 1, overflow: 'hidden', bgcolor: 'action.hover', border: 1, borderColor: 'divider' }}>
        {url ? <Box component="img" src={url} alt="" sx={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : loading ? <CircularProgress size={18} /> : null}
      </ButtonBase>
      {open && (
        <Dialog open onClose={remove.isPending ? undefined : () => setOpen(false)} maxWidth="md">
          <DialogTitle>{title}</DialogTitle>
          <DialogContent>{url && <Box component="img" src={url} alt={title} sx={{ maxWidth: '100%', display: 'block' }} />}</DialogContent>
          <DialogActions>
            {canRemove && (
              <Button color="error" startIcon={<DeleteOutlineIcon />} disabled={remove.isPending} onClick={() => remove.mutate(photo.id, { onSuccess: () => setOpen(false) })}>
                {translate('Fotoğrafı kaldır')}
              </Button>
            )}
            <Button onClick={() => setOpen(false)} disabled={remove.isPending}>{translate('Kapat')}</Button>
          </DialogActions>
        </Dialog>
      )}
    </>
  );
}

/** Teslim farkı fotoğrafları: satıra ya da transferin geneline bağlanır. */
export function TransferPhotos({ transfer }: { transfer: TransferDetail }) {
  const input = useRef<HTMLInputElement>(null);
  const [lineId, setLineId] = useState('');
  const photos = transfer.photos ?? [];
  const canAdd = !!transfer.can.addPhoto && photos.length < 20;
  const upload = useAccountMutation(async (api, v: { file: File; lineId: string }) => {
    const form = new FormData();
    const blob = await shrinkPhoto(v.file);
    form.append('photo', blob, blob === v.file ? v.file.name || 'foto.jpg' : 'foto.jpg');
    return api.upload<TransferPhoto>(`/stock/transfers/${transfer.id}/photos${stockQs({ lineId: v.lineId || undefined })}`, form);
  }, STOCK2_INVALIDATE);
  if (photos.length === 0 && !canAdd) return null;
  const labelOf = (p: TransferPhoto) => transfer.lines.find((l) => l.id === p.lineId)?.productName ?? translate('Transfer');

  function onPick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) upload.mutate({ file, lineId });
  }

  return (
    <Box>
      <Typography variant="subtitle2" sx={{ mb: 1 }}>
        {translate('Fark fotoğrafları')}
      </Typography>
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
        {photos.map((p) => (
          <PhotoThumb key={p.id} transferId={transfer.id} photo={p} label={labelOf(p)} canRemove={!!transfer.can.addPhoto} />
        ))}
        {canAdd && (
          <>
            <TextField select size="small" label={translate('Fotoğraf hangi satır için')} value={lineId} onChange={(e) => setLineId(e.target.value)} sx={{ minWidth: 200 }}>
              <MenuItem value="">{translate('Transferin geneli')}</MenuItem>
              {transfer.lines.map((l) => (
                <MenuItem key={l.id} value={l.id}>
                  {l.productName}
                </MenuItem>
              ))}
            </TextField>
            <Button variant="outlined" size="small" startIcon={upload.isPending ? <CircularProgress size={16} /> : <AddAPhotoIcon />} disabled={upload.isPending} onClick={() => input.current?.click()}>
              {upload.isPending ? translate('Yükleniyor…') : translate('Fotoğraf ekle')}
            </Button>
            <input ref={input} type="file" accept="image/jpeg,image/png,image/webp,image/*" capture="environment" hidden data-testid="transfer-foto" onChange={onPick} />
          </>
        )}
      </Stack>
      <ErrorAlert error={upload.error} />
    </Box>
  );
}

/** Teslim farkı özeti: ayrıntı penceresinde satır tablosunun altında. */
export function ReceiptSummary({ transfer }: { transfer: TransferDetail }) {
  const diffs = transfer.lines.filter((l) => l.differenceReason || (l.damagedQuantity ?? 0) > 0 || (l.receivedQuantity != null && l.receivedQuantity !== l.quantity));
  const loss = amountTotal(transfer.lines.map(l => l.lossAmount));
  const requests = transfer.requests ?? [];
  return (
    <Stack spacing={1.5}>
      {transfer.hasDifference && (
        <Alert severity="warning" icon={false}>
          <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
            {translate('Farklı teslim')}
            {transfer.shortageActionLabel ? translate(' · Eksik: {islem}', { islem: transfer.shortageActionLabel }) : ''}
            {loss != null && loss > 0 ? translate(' · Kayıp değeri {tutar}', { tutar: fmtMoney(loss) }) : ''}
          </Typography>
          <Stack component="ul" spacing={0.25} sx={{ m: 0, pl: 2.5 }} aria-label={translate('Teslim farkları')}>
            {diffs.map((l) => (
              <Typography component="li" variant="body2" key={l.id}>
                {translate('{urun}: gönderilen {gonderilen}, gelen {gelen}', { urun: l.productName, gonderilen: fmtQty(l.quantity), gelen: fmtQty(l.receivedQuantity ?? l.quantity) })}
                {(l.damagedQuantity ?? 0) > 0 ? translate(', hasarlı {miktar}', { miktar: fmtQty(l.damagedQuantity!) }) : ''} {l.unit}
                {l.differenceReasonLabel ? ` · ${l.differenceReasonLabel}` : ''}
                {l.differenceNote ? ` · ${l.differenceNote}` : ''}
                {(l.lossAmount ?? 0) > 0 ? ` · ${fmtMoney(l.lossAmount!)}` : ''}
              </Typography>
            ))}
          </Stack>
        </Alert>
      )}
      {transfer.receiveNote && (
        <Typography variant="body2" color="text.secondary">
          {translate('Teslim notu:')}{' '}{transfer.receiveNote}
        </Typography>
      )}
      {requests.length > 0 && (
        <Typography variant="body2">
          {translate('Ürün talebi:')}{' '}
          {requests.map((r, i) => (
            <span key={r.id}>
              {i > 0 && ', '}
              <Link component={RouterLink} to={`${REQUEST_PATH}?ara=${encodeURIComponent(r.documentNo)}`}>
                {r.documentNo}
              </Link>
            </span>
          ))}
        </Typography>
      )}
      {transfer.status === 'RECEIVED' && <TransferPhotos transfer={transfer} />}
    </Stack>
  );
}

function DecisionText({ row }: { row: TransferDifferenceRow }) {
  if (!row.decision) return null;
  return (
    <Typography variant="caption" color={row.decision === 'PENDING' ? 'warning.main' : 'text.secondary'} display="block">
      {row.decision === 'PENDING' ? translate('Karar bekliyor') : translate('Kararı veren: {kisi}', { kisi: row.decidedByName ?? '' })}
      {row.decisionNote ? ` · ${row.decisionNote}` : ''}
    </Typography>
  );
}

/** Teslim farkları raporu: farklı teslim edilen satırlar, toplamlar, dışa aktarma. */
export function TransferDifferencesView({ filter, onOpen }: { filter: { branchId?: string; warehouseId?: string; from: string; to: string }; onOpen(id: string): void }) {
  const theme = useTheme();
  const narrow = useMediaQuery(theme.breakpoints.down('sm'));
  const [reason, setReason] = useState('');
  const [decision, setDecision] = useState('');
  const f = { ...filter, reason: reason || undefined, decision: decision || undefined };
  const report = useTransferDifferences(f);
  const data = report.data;
  // Alan hiç gelmezse sunucu gönderenin kararını bilmez.
  const pending = data?.total.pendingDecisions;
  return (
    <>
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
        <TextField select size="small" label={translate('Fark nedeni')} value={reason} onChange={(e) => setReason(e.target.value)} sx={{ minWidth: 170 }}>
          <MenuItem value="">{translate('Hepsi')}</MenuItem>
          {REASONS.map((r) => (
            <MenuItem key={r} value={r}>
              {translate(DIFFERENCE_REASON_LABEL[r])}
            </MenuItem>
          ))}
        </TextField>
        {(pending !== undefined || decision) && (
          <TextField select size="small" label={translate('Karar|fark')} value={decision} onChange={(e) => setDecision(e.target.value)} sx={{ minWidth: 170 }}>
            <MenuItem value="">{translate('Hepsi')}</MenuItem>
            <MenuItem value="PENDING">{translate('Karar bekliyor')}</MenuItem>
            <MenuItem value="DECIDED">{translate('Karara bağlandı')}</MenuItem>
          </TextField>
        )}
        <Box sx={{ flex: 1 }} />
        <ExportButtons path={`/stock/transfer-differences/export${stockQs(f)}`} name="transfer-farklari" disabled={!data || data.items.length === 0} />
      </Stack>
      {report.isPending && <Loading />}
      <ErrorAlert error={report.error} />
      {data && (
        <>
          {!!pending && (
            <Alert severity="warning" sx={{ mb: 2 }}>
              {translate('{n} sevkiyatın farkı gönderenin kararını bekliyor.', { n: pending })}
            </Alert>
          )}
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label={translate('Farklı transfer')} value={data.total.transfers} />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label={translate('Eksik satır')} value={data.total.short} />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label={translate('Fazla / hasarlı')} value={`${data.total.over} / ${data.total.damaged}`} />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label={translate('Kayıp değeri')} value={<Money v={data.total.lossAmount} />} />
            </Grid>
          </Grid>
          <TransferRepeatsPanel filter={filter} onOpen={onOpen} />
          {data.items.length === 0 ? (
            <EmptyState title={translate('Bu aralıkta teslim farkı yok')} text={translate('Teslim alırken eksik, fazla ya da hasarlı girilen satırlar burada listelenir.')} />
          ) : narrow ? (
            <Stack spacing={1} aria-label={translate('Teslim farkları')}>
              {data.items.map((r) => (
                <Card key={r.lineId} variant="outlined">
                  <ButtonBase onClick={() => onOpen(r.transferId)} sx={{ display: 'block', width: '100%', textAlign: 'left', p: 1.5 }} aria-label={translate('{documentNo} {productName} farkını aç', { documentNo: r.documentNo, productName: r.productName })}>
                    <Stack direction="row" justifyContent="space-between">
                      <Typography fontWeight={600}>{r.productName}</Typography>
                      <Typography color={r.difference < 0 ? 'error.main' : 'warning.main'} fontWeight={600}>
                        {r.difference > 0 ? signMark('+') : ''}
                        {fmtQty(r.difference)} {r.unit}
                      </Typography>
                    </Stack>
                    <Typography variant="body2" color="text.secondary">
                      {r.documentNo} · {r.target}
                    </Typography>
                    <Typography variant="body2">
                      {r.reasonLabel || translate('Fark')}
                      {r.damaged > 0 ? translate(' · hasarlı {miktar}', { miktar: fmtQty(r.damaged) }) : ''}
                      {r.lossAmount != null && r.lossAmount > 0 ? ` · ${fmtMoney(r.lossAmount)}` : ''}
                      {r.photoCount > 0 ? translate(' · {photoCount} fotoğraf', { photoCount: r.photoCount }) : ''}
                    </Typography>
                    <DecisionText row={r} />
                  </ButtonBase>
                </Card>
              ))}
            </Stack>
          ) : (
            <TableContainer component={Card}>
              <Table size="small" aria-label={translate('Teslim farkları')}>
                <TableHead>
                  <TableRow>
                    <TableCell>{translate('Teslim|stok')}</TableCell>
                    <TableCell>{translate('Belge')}</TableCell>
                    <TableCell>{translate('Kaynak → Hedef')}</TableCell>
                    <TableCell>{translate('Ürün')}</TableCell>
                    <TableCell align="right">{translate('Gönderilen')}</TableCell>
                    <TableCell align="right">{translate('Gelen')}</TableCell>
                    <TableCell align="right">{translate('Hasarlı')}</TableCell>
                    <TableCell align="right">{translate('Fark')}</TableCell>
                    <TableCell>{translate('Neden')}</TableCell>
                    <TableCell align="right">{translate('Kayıp')}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {data.items.map((r) => (
                    <TableRow key={r.lineId} hover sx={{ cursor: 'pointer' }} onClick={() => onOpen(r.transferId)}>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.receivedAt ? fmtDate(r.receivedAt.slice(0, 10)) : fmtDate(r.transferDate)}</TableCell>
                      <TableCell>
                        {r.documentNo}
                        {r.photoCount > 0 && (
                          <Typography variant="caption" color="text.secondary" display="block">
                            {translate('{n} fotoğraf', { n: r.photoCount })}
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell>
                        {r.source} → {r.target}
                      </TableCell>
                      <TableCell>{r.productName}</TableCell>
                      <TableCell align="right" sx={numCell}>
                        {fmtQty(r.sent)} {r.unit}
                      </TableCell>
                      <TableCell align="right" sx={numCell}>
                        {fmtQty(r.received)}
                      </TableCell>
                      <TableCell align="right" sx={numCell}>
                        {r.damaged ? fmtQty(r.damaged) : '–'}
                      </TableCell>
                      <TableCell align="right" sx={{ ...numCell, color: r.difference < 0 ? 'error.main' : r.difference > 0 ? 'warning.main' : undefined }}>
                        {r.difference > 0 ? signMark('+') : ''}
                        {fmtQty(r.difference)}
                      </TableCell>
                      <TableCell>
                        {r.reasonLabel}
                        {r.note && (
                          <Typography variant="caption" color="text.secondary" display="block">
                            {r.note}
                          </Typography>
                        )}
                        <DecisionText row={r} />
                      </TableCell>
                      <TableCell align="right" sx={numCell}>
                        <Money v={r.lossAmount} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </>
      )}
    </>
  );
}

/** Satırın teslim sayımı: ayrıntı tablosunda miktarın altına küçük not. */
export function ReceivedNote({ line }: { line: TransferDetail['lines'][number] }) {
  if (line.receivedQuantity == null) return null;
  const parts = [translate('gelen {miktar}', { miktar: fmtQty(line.receivedQuantity) })];
  if ((line.damagedQuantity ?? 0) > 0) parts.push(translate('hasarlı {miktar}', { miktar: fmtQty(line.damagedQuantity!) }));
  return (
    <Typography variant="caption" color={line.differenceReason ? 'warning.main' : 'text.secondary'} display="block">
      {parts.join(', ')}
    </Typography>
  );
}
