/**
 * Partiler ekranının ikinci tur parçaları: parti karantinası (al / çıkar),
 * geri çağırma belgeleri (yükle / indir / kaldır), gelen geri çağırmada depo
 * sayımı ve dört gözle onayı, satış ekranında parti engeliyle kapanan ürünler.
 */
import AttachFileIcon from '@mui/icons-material/AttachFile';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import DownloadIcon from '@mui/icons-material/Download';
import { Alert, Box, Button, Card, Chip, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, Stack, TextField, Typography } from '@mui/material';
import { useRef, useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { saveBlob } from '../../../lib/download';
import { fmtDateTime } from '../../../lib/format';
import { useAccountMutation, useAccountQuery } from '../../../lib/queries';
import { useSession } from '../../../lib/session';
import { fmtQty, parseQty, qtyInput, STOCK_INVALIDATE, stockQs } from '../../../lib/stock';
import { fmtDay, type Lot, type LotDetail, type LotList, type LotState, type RecallDetail } from '../../../lib/stock-lots';
import { currentLocale, t, tx, signMark } from '../../../i18n';
import { BOLD_MARK, QtyField, withBold } from './common';
import type { ProductionChain, RecallTask } from './RecallFollowUp';

// ---------------------------------------------------------------------------
// Tipler (sunucunun ikinci turda eklediği alanlar; eski yanıtlarda olmayabilir)
// ---------------------------------------------------------------------------

export interface LotQuarantine {
  at: string;
  reason: string;
  byName: string;
}
export type LotX = Lot & { quarantined?: boolean; quarantine?: LotQuarantine | null };
export type LotListX = Omit<LotList, 'items' | 'summary'> & { items: LotX[]; summary: LotList['summary'] & { quarantined?: number } };
export type LotDetailX = Omit<LotDetail, 'lot'> & { lot: LotX; canQuarantine?: boolean; canRecall?: boolean; businessId?: string };
/** Geri çağrılan partilerin satış etkisi (parti izinden porsiyon tahmini). */
export interface RecallSalesImpact {
  saleCount: number;
  soldQuantity: number;
  portions: number;
  items: { name: string; portions: number }[];
  unmatchedQuantity: number;
  firstDay: string | null;
  lastDay: string | null;
}
export type LotStateX = LotState | 'QUARANTINE';

export type CountStatus = 'NOT_COUNTED' | 'PENDING' | 'CONFIRMED';
export interface RecallCount {
  id: string;
  systemQuantity: number;
  countedQuantity: number;
  difference: number;
  note: string | null;
  countedByName: string;
  countedAt: string;
  countedByMe: boolean;
  confirmedByName: string | null;
  confirmedAt: string | null;
  canConfirm: boolean;
}
export interface RecallDoc {
  id: string;
  fileName: string;
  mimeType: string;
  size: number;
  uploadedByName: string;
  createdAt: string;
}
export type RecallLotX = RecallDetail['lots'][number] & LotX & { produced?: boolean; wastedQuantity?: number | null; returnedQuantity?: number | null; countStatus?: CountStatus; count?: RecallCount | null; canCount?: boolean };
export type RecallDetailX = Omit<RecallDetail, 'lots'> & {
  lots: RecallLotX[];
  countSummary?: { total: number; notCounted: number; pending: number; confirmed: number };
  documents?: RecallDoc[];
  canAddDocuments?: boolean;
  canRemoveDocuments?: boolean;
  posBlocks?: { branchId: string; branchName: string; items: { menuItemId: string | null; optionId?: string | null; name: string }[] }[];
  warning?: string | null;
  salesImpact?: RecallSalesImpact;
  productionChain?: ProductionChain;
  tasks?: RecallTask[];
  canManageTasks?: boolean;
};
export interface LotBlockList {
  items: { id: string; branchId: string; branchName: string; menuItemId: string | null; optionId?: string | null; name: string; since: string }[];
}

export const LOTS_INVALIDATE = [...STOCK_INVALIDATE, 'stock-lot-blocks'];

export const QUARANTINE_OPTION = { key: 'QUARANTINE' as const, label: tx('Karantinadakiler') };

const DOC_TYPES = 'application/pdf,image/jpeg,image/png,image/webp';
const MAX_DOC_BYTES = 10 * 1024 * 1024;

export const fmtSize = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toLocaleString(currentLocale(), { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(n / 1024)).toLocaleString(currentLocale())} KB`);

// ---------------------------------------------------------------------------
// Karantina
// ---------------------------------------------------------------------------

export function QuarantineChip({ lot }: { lot: Pick<LotX, 'quarantined'> }) {
  if (!lot.quarantined) return null;
  return <Chip size="small" color="warning" label={t('Karantinada')} />;
}

/** Karantinaya alma (gerekçe zorunlu) ya da karantinadan çıkarma penceresi. */
export function QuarantineDialog({ lot, onClose }: { lot: LotX; onClose(): void }) {
  const releasing = !!lot.quarantined;
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const save = useAccountMutation(
    (api, body: Record<string, unknown>) => api.post<LotDetailX>(`/stock/lots/${lot.id}/${releasing ? 'release' : 'quarantine'}`, body),
    LOTS_INVALIDATE,
  );
  const submit = () => {
    if (!releasing && text.trim().length < 3) return setError(t('Gerekçeyi yazın (en az 3 karakter).'));
    setError(null);
    save.mutate(releasing ? { note: text.trim() || null } : { reason: text.trim() }, { onSuccess: onClose });
  };
  const title = releasing ? t('{parti} partisini karantinadan çıkar', { parti: lot.lotNo }) : t('{parti} partisini karantinaya al', { parti: lot.lotNo });
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth aria-labelledby="karantina-baslik">
      <DialogTitle id="karantina-baslik">{title}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography variant="body2" color="text.secondary">
            {lot.product.name} · {lot.warehouse.name}{' '}{t('· kalan {miktar}', { miktar: `${fmtQty(lot.remaining)} ${lot.product.unit}` })}
          </Typography>
          {releasing ? (
            <>
              {lot.quarantine && (
                <Alert severity="info">
                  {t('Karantina gerekçesi:')}{' '}{lot.quarantine.reason} ({lot.quarantine.byName}, {fmtDateTime(lot.quarantine.at)})
                </Alert>
              )}
              <TextField size="small" label={t('Not')} placeholder={t('Ör. laboratuvar sonucu temiz')} value={text} onChange={(e) => setText(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 300 } }} />
              <Alert severity="success">{t('Çıkarınca parti yeniden satış, transfer ve sayım çıkışlarında kullanılır.')}</Alert>
            </>
          ) : (
            <>
              <TextField
                size="small"
                label={t('Karantina gerekçesi')}
                value={text}
                onChange={(e) => setText(e.target.value)}
                multiline
                minRows={2}
                required
                fullWidth
                slotProps={{ htmlInput: { maxLength: 500 } }}
              />
              <Alert severity="warning">
                {t('Karantinadaki parti otomatik çıkışlarda (satış, transfer, sayım) kullanılmaz. Satış deposunda başka kullanılabilir stok kalmazsa bu malzemeyi kullanan ürünler satış ekranında "tükendi" görünür.')}
              </Alert>
            </>
          )}
          {error && <Alert severity="error">{error}</Alert>}
          {save.error && <ErrorAlert error={save.error} />}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" color={releasing ? 'primary' : 'warning'} onClick={submit} disabled={save.isPending}>
          {releasing ? t('Karantinadan çıkar') : t('Karantinaya al')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Satış ekranı parti engeli
// ---------------------------------------------------------------------------

/** Kapsamdaki şubelerde parti engeliyle satış ekranında kapalı ürünler. */
export function LotBlocksAlert({ businessId, branchId }: { businessId?: string; branchId?: string }) {
  const path = `/stock/lot-blocks${stockQs({ businessId: branchId ? undefined : businessId, branchId })}`;
  const q = useAccountQuery<LotBlockList>('stock-lot-blocks', path, !!(businessId || branchId), [path]);
  const items = q.data?.items ?? [];
  if (!items.length) return null;
  const branches = new Set(items.map((i) => i.branchId)).size;
  return (
    <Alert severity="warning" sx={{ mb: 2 }} role="status">
      {t('Satış ekranında parti engeliyle "tükendi" görünen {n} ürün var', { n: items.length })}
      {branches > 1 ? t(' ({n} şube)', { n: branches }) : ''}: {items.slice(0, 6).map((i) => (branches > 1 ? `${i.name} (${i.branchName})` : i.name)).join(', ')}
      {items.length > 6 ? t(' ve {n} ürün daha', { n: items.length - 6 }) : ''}{t('. Engel, geri çağrılan ya da karantinadaki parti dışında kullanılabilir stok gelince kendiliğinden kalkar.')}
    </Alert>
  );
}

export function PosBlocksSection({ blocks }: { blocks: NonNullable<RecallDetailX['posBlocks']> }) {
  if (!blocks.length) return null;
  return (
    <Box component="section" aria-label={t('Satış ekranında kapanan ürünler')}>
      <Typography variant="subtitle2">{t('Satış ekranında kapanan ürünler')}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>
        {t('Kullanılabilir stok kalmadığı için bu ürünler satış ekranında "tükendi" görünüyor; engel kalkınca kendiliğinden açılır.')}
      </Typography>
      <Stack spacing={0.5}>
        {blocks.map((b) => (
          <Typography key={b.branchId} variant="body2">
            <strong>{b.branchName}:</strong> {b.items.map((i) => i.name).join(', ')}
          </Typography>
        ))}
      </Stack>
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Belgeler
// ---------------------------------------------------------------------------

export function RecallDocuments({ recallId, detail }: { recallId: string; detail: RecallDetailX }) {
  const { api } = useSession();
  const input = useRef<HTMLInputElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<unknown>(null);
  const [removing, setRemoving] = useState<RecallDoc | null>(null);
  const docs = detail.documents ?? [];
  const upload = useAccountMutation((a, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return a.upload<RecallDoc>(`/stock/recalls/${recallId}/documents`, form);
  }, LOTS_INVALIDATE);
  const remove = useAccountMutation((a, docId: string) => a.delete(`/stock/recalls/${recallId}/documents/${docId}`), LOTS_INVALIDATE);
  const pick = (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_DOC_BYTES) return setError(t('Belge en fazla 10 MB olabilir.'));
    setError(null);
    upload.mutate(file);
  };
  const download = async (d: RecallDoc) => {
    setDownloadError(null);
    try {
      const file = await api.download(`/stock/recalls/${recallId}/documents/${d.id}`, d.fileName);
      saveBlob(file.blob, d.fileName);
    } catch (e) {
      setDownloadError(e);
    }
  };
  return (
    <Box component="section" aria-label={t('Belgeler')}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 0.5 }}>
        <Typography variant="subtitle2" sx={{ flex: 1 }}>
          {t('Belgeler')}{docs.length ? ` (${docs.length})` : ''}
        </Typography>
        {detail.canAddDocuments && (
          <Button size="small" variant="outlined" startIcon={<AttachFileIcon />} onClick={() => input.current?.click()} disabled={upload.isPending}>
            {upload.isPending ? t('Yükleniyor…') : t('Belge ekle')}
          </Button>
        )}
        <input
          ref={input}
          type="file"
          hidden
          accept={DOC_TYPES}
          aria-label={t('Geri çağırma belgesi seç')}
          onChange={(e) => {
            pick(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </Stack>
      {docs.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {t('Henüz belge yok. Tedarikçi yazısı, resmî yazı, laboratuvar sonucu ya da fotoğraf ekleyin (PDF, JPEG, PNG, WebP; en çok 10 MB).')}
        </Typography>
      ) : (
        <Stack spacing={0.5}>
          {docs.map((d) => (
            <Card key={d.id} variant="outlined" sx={{ px: 1.5, py: 0.75, display: 'flex', alignItems: 'center', gap: 1 }}>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="body2" noWrap title={d.fileName}>
                  {d.fileName}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {fmtSize(d.size)} · {d.uploadedByName} · {fmtDateTime(d.createdAt)}
                </Typography>
              </Box>
              <IconButton size="small" aria-label={t('{fileName} belgesini indir', { fileName: d.fileName })} onClick={() => void download(d)}>
                <DownloadIcon fontSize="small" />
              </IconButton>
              {detail.canRemoveDocuments && (
                <IconButton size="small" aria-label={t('{fileName} belgesini kaldır', { fileName: d.fileName })} onClick={() => setRemoving(d)}>
                  <DeleteOutlineIcon fontSize="small" />
                </IconButton>
              )}
            </Card>
          ))}
        </Stack>
      )}
      {detail.recall.status !== 'OPEN' && docs.length > 0 && (
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
          {t('Kapanmış geri çağırmaya belge eklenebilir ama belgeler silinemez.')}
        </Typography>
      )}
      {error && <Alert severity="error" sx={{ mt: 1 }}>{error}</Alert>}
      {upload.error && <ErrorAlert error={upload.error} />}
      {downloadError ? <ErrorAlert error={downloadError} /> : null}
      {removing && (
        <Dialog open onClose={remove.isPending ? undefined : () => setRemoving(null)} maxWidth="xs" fullWidth aria-labelledby="belge-sil-baslik">
          <DialogTitle id="belge-sil-baslik">{t('Belgeyi kaldır')}</DialogTitle>
          <DialogContent>
            <Typography variant="body2">{t('{dosya} belgesi kaldırılsın mı? Bu işlem geri alınamaz.', { dosya: removing.fileName })}</Typography>
            {remove.error && <ErrorAlert error={remove.error} />}
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setRemoving(null)} disabled={remove.isPending}>{t('Vazgeç')}</Button>
            <Button color="error" variant="contained" disabled={remove.isPending} onClick={() => remove.mutate(removing.id, { onSuccess: () => setRemoving(null) })}>
              {t('Kaldır')}
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Depo sayımı
// ---------------------------------------------------------------------------

const STATUS: Record<CountStatus, { label: string; color: 'default' | 'warning' | 'success' }> = {
  NOT_COUNTED: { label: tx('Sayılmadı'), color: 'default' },
  PENDING: { label: tx('Onay bekliyor'), color: 'warning' },
  CONFIRMED: { label: tx('Onaylandı'), color: 'success' },
};

function CountForm({ recallId, lot, unit, onDone }: { recallId: string; lot: RecallLotX; unit: string; onDone(): void }) {
  const [qty, setQty] = useState(lot.count ? qtyInput(lot.count.countedQuantity) : '');
  const [note, setNote] = useState(lot.count?.note ?? '');
  const [error, setError] = useState<string | null>(null);
  const save = useAccountMutation((api, body: Record<string, unknown>) => api.post<RecallDetailX>(`/stock/recalls/${recallId}/counts`, body), LOTS_INVALIDATE);
  const label = `${lot.branch.name} · ${lot.warehouse.name}`;
  const submit = () => {
    const n = parseQty(qty);
    if (n === null) return setError(t('Sayılan miktarı yazın (0 ya da daha büyük).'));
    setError(null);
    save.mutate({ lotId: lot.id, countedQuantity: n, note: note.trim() || null }, { onSuccess: onDone });
  };
  return (
    <Stack spacing={1} sx={{ mt: 1 }} role="group" aria-label={t('{label} sayımı', { label })}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
        <QtyField
          label={t('Sayılan kalan ({unit})', { unit })}
          value={qty}
          onChange={setQty}
          slotProps={{ htmlInput: { 'aria-label': t('{label} sayılan miktar', { label }) } }}
          sx={{ minWidth: 160 }}
        />
        <TextField size="small" label={t('Not')} value={note} onChange={(e) => setNote(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 300 } }} />
      </Stack>
      {error && <Alert severity="error">{error}</Alert>}
      {save.error && <ErrorAlert error={save.error} />}
      <Stack direction="row" spacing={1} justifyContent="flex-end">
        <Button size="small" onClick={onDone}>
          {t('Vazgeç')}
        </Button>
        <Button size="small" variant="contained" onClick={submit} disabled={save.isPending}>
          {t('Sayımı kaydet')}
        </Button>
      </Stack>
    </Stack>
  );
}

export function RecallCounts({ recallId, detail }: { recallId: string; detail: RecallDetailX }) {
  const [counting, setCounting] = useState<string | null>(null);
  const confirm = useAccountMutation((api, countId: string) => api.post<RecallDetailX>(`/stock/recalls/${recallId}/counts/${countId}/confirm`, {}), LOTS_INVALIDATE);
  const lots = detail.lots.filter((l) => l.visible !== false && l.countStatus);
  const s = detail.countSummary;
  if (!s || !lots.length) return null;
  const open = detail.recall.status === 'OPEN';
  return (
    <Box component="section" aria-label={t('Depo sayımı')}>
      <Typography variant="subtitle2">{t('Depo sayımı')}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        {t('Partinin bulunduğu her depo kalan miktarı sayar; ikinci bir yetkili onaylar (sayan kişi onaylayamaz). Onayda fark partiye sayım düzeltmesi olarak yazılır.')}{' '}
        <strong>
          {t('{toplam} depo: {sayilmadi} sayılmadı, {bekleyen} onay bekliyor, {onaylanan} onaylandı.', { toplam: s.total, sayilmadi: s.notCounted, bekleyen: s.pending, onaylanan: s.confirmed })}
        </strong>
      </Typography>
      <Stack spacing={1}>
        {lots.map((l) => {
          const st = STATUS[l.countStatus ?? 'NOT_COUNTED'];
          const c = l.count;
          // Üretilen parti başka birimde olabilir.
          const unit = l.product.unit;
          return (
            <Card key={l.id} variant="outlined" sx={{ p: 1.5 }}>
              <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
                <Typography variant="body2" sx={{ flex: 1, minWidth: 160 }}>
                  {l.produced && `${l.product.name} · `}
                  {l.branch.name} · {l.warehouse.name}
                  <Typography component="span" variant="caption" color="text.secondary" display="block">
                    {t('Sistemde kalan:')}{' '}{fmtQty(l.remaining)} {unit}
                  </Typography>
                </Typography>
                <Chip size="small" color={st.color} variant={st.color === 'default' ? 'outlined' : 'filled'} label={t(st.label)} />
              </Stack>
              {c && (
                <Typography variant="body2" sx={{ mt: 0.5 }}>
                  {t('Sayılan {sayilan} (sayım anında sistem {sistem}, fark {fark})', { sayilan: `${fmtQty(c.countedQuantity)} ${unit}`, sistem: fmtQty(c.systemQuantity), fark: `${c.difference > 0 ? signMark('+') : ''}${fmtQty(c.difference)}` })} · {c.countedByName}, {fmtDateTime(c.countedAt)}
                  {c.confirmedAt && t(' · Onaylayan: {kisi}, {zaman}', { kisi: c.confirmedByName ?? '', zaman: fmtDateTime(c.confirmedAt) })}
                  {c.note && (
                    <Typography component="span" variant="caption" color="text.secondary" display="block">
                      {t('Not:')}{' '}{c.note}
                    </Typography>
                  )}
                </Typography>
              )}
              {c && !c.confirmedAt && c.countedByMe && open && (
                <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
                  {t('Sayımı siz girdiniz; onayı ikinci bir yetkili vermeli (dört göz).')}
                </Typography>
              )}
              {counting === l.id ? (
                <CountForm recallId={recallId} lot={l} unit={unit} onDone={() => setCounting(null)} />
              ) : (
                (l.canCount || c?.canConfirm) && (
                  <Stack direction="row" spacing={1} justifyContent="flex-end" sx={{ mt: 1 }}>
                    {l.canCount && (
                      <Button size="small" variant="outlined" onClick={() => setCounting(l.id)} aria-label={`${l.branch.name} · ${l.warehouse.name} ${c ? t('yeniden say') : t('say')}`}>
                        {c ? t('Yeniden say') : t('Say')}
                      </Button>
                    )}
                    {c?.canConfirm && (
                      <Button size="small" variant="contained" disabled={confirm.isPending} onClick={() => confirm.mutate(c.id)} aria-label={t('{name} · {name2} sayımını onayla', { name: l.branch.name, name2: l.warehouse.name })}>
                        {t('Onayla')}
                      </Button>
                    )}
                  </Stack>
                )
              )}
            </Card>
          );
        })}
      </Stack>
      {confirm.error && <ErrorAlert error={confirm.error} />}
    </Box>
  );
}

/** Kapatmadan önce: onaylanmamış sayım uyarısı (kapatma engellenmez). */
export function unconfirmedCountText(detail: RecallDetailX): string | null {
  const s = detail.countSummary;
  if (!s || s.confirmed === s.total) return null;
  const parts = [s.pending ? t('{pending} depoda sayım onay bekliyor', { pending: s.pending }) : '', s.notCounted ? t('{notCounted} depo sayılmadı', { notCounted: s.notCounted }) : ''].filter(Boolean);
  return t('Depo sayımı tamamlanmadı: {liste}. Yine de kapatabilirsiniz; durum kayda geçer.', { liste: parts.join(', ') });
}

/** Geri çağırmanın satışa etkisi: partiden satışla düşen miktar ve tahmini porsiyon. */
export function RecallSalesImpactCard({ impact, unit }: { impact: RecallSalesImpact; unit: string }) {
  if (!impact.saleCount) {
    return (
      <Alert severity="success" variant="outlined">
        {t('Bu partiden satışla düşüm yok: müşteriye ulaşmış porsiyon görünmüyor.')}
      </Alert>
    );
  }
  return (
    <Box component="section" aria-label={t('Satış etkisi')}>
      <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
        {t('Satış etkisi (tahmin)')}
      </Typography>
      <Alert severity="warning" sx={{ mb: 1 }}>
        {impact.firstDay && impact.lastDay ? t('{donem} arasında ', { donem: `${fmtDay(impact.firstDay)}${impact.firstDay !== impact.lastDay ? ` – ${fmtDay(impact.lastDay)}` : ''}` }) : ''}
        {withBold(t('{fis} fişte bu partiden {miktar} satışla düştü; tahminen {porsiyon} müşteriye ulaştı.', { fis: impact.saleCount, miktar: `${fmtQty(impact.soldQuantity)} ${unit}`, porsiyon: BOLD_MARK }), t('{n} porsiyon', { n: fmtQty(impact.portions) }))}
      </Alert>
      {impact.items.length > 0 && (
        <Stack component="ul" spacing={0.25} sx={{ m: 0, pl: 2.5 }} aria-label={t('Ürün başına tahmini porsiyon')}>
          {impact.items.map((i) => (
            <Typography key={i.name} component="li" variant="body2">
              {i.name}: {t('{n} porsiyon', { n: fmtQty(i.portions) })}
            </Typography>
          ))}
        </Stack>
      )}
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
        {t('Fişteki reçeteli satırlar partiden düşen paya göre bölünür; aynı fişte ürünü içeren birden çok satır varsa pay aynı oranla dağıtılır.')}
        {impact.unmatchedQuantity > 0 ? t(' {miktar} {unit} reçetesi eşlenemeyen satıştan düştü.', { miktar: fmtQty(impact.unmatchedQuantity), unit }) : ''}
      </Typography>
    </Box>
  );
}
