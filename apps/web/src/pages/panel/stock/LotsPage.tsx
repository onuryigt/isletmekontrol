/**
 * Partiler ve geri çağırma: parti takipli ürünlerin depo bazlı parti bakiyeleri,
 * son kullanma uyarıları (geçen / yaklaşan), parti hareket izi ve transferle
 * gittiği depolar; parti geri çağırma başlatma ve dört gözle kapatma.
 * İkinci tur: parti karantinası, geri çağırma belgeleri, depo sayımı ve satış
 * ekranında parti engeli (parçalar `LotsExtras.tsx` içinde).
 */
import AddIcon from '@mui/icons-material/Add';
import {
  Alert,
  Box,
  Button,
  Card,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Link,
  MenuItem,
  Radio,
  RadioGroup,
  Stack,
  Switch,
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
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { StatTile } from '../../../components/ui';
import { fmtDateTime, fmtMoney } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { fmtQty, productPath, useProductLookup } from '../../../lib/stock';
import {
  DISPOSITION_OPTIONS,
  expiryText,
  fmtDay,
  LOT_STATE_OPTIONS,
  type LotState,
  RECALL_SOURCE_OPTIONS,
  type RecallDisposition,
  type RecallSource,
  recallResult,
  recallSource,
  SPLIT_OPTION,
  useLot,
  useLots,
  useRecall,
  useRecalls,
} from '../../../lib/stock-lots';
import { BranchSelect, BusinessSelect, Filters, numCell, ProductPicker, SearchField, useStockScope, useUrlParam, WarehouseSelect } from './common';
import { LotLeftover } from './LotLeftover';
import {
  LotBlocksAlert,
  type LotDetailX,
  type LotListX,
  LOTS_INVALIDATE,
  type LotX,
  PosBlocksSection,
  QUARANTINE_OPTION,
  QuarantineChip,
  QuarantineDialog,
  RecallCounts,
  RecallSalesImpactCard,
  type RecallDetailX,
  type RecallLotX,
  RecallDocuments,
  unconfirmedCountText,
} from './LotsExtras';
import { buildSplit, RecallChain, RecallNotices, RecallTasks, type SplitDraft, splitDraft, SplitEditor, splitLots } from './RecallFollowUp';
import { t as translate, signMark } from '../../../i18n';

const STATE_OPTIONS = [...LOT_STATE_OPTIONS.slice(0, 4), QUARANTINE_OPTION, ...LOT_STATE_OPTIONS.slice(4)];

function ExpiryChip({ lot }: { lot: Pick<LotX, 'expiryState' | 'daysLeft' | 'recalled' | 'quarantined'> }) {
  if (lot.recalled) return <Chip size="small" color="error" variant="outlined" label={translate('Geri çağrıldı')} />;
  if (lot.quarantined) return <QuarantineChip lot={lot} />;
  const t = expiryText(lot);
  return <Chip size="small" color={t.tone} variant={t.tone === 'default' ? 'outlined' : 'filled'} label={translate(t.label)} />;
}

// ---------------------------------------------------------------------------
// Parti ayrıntısı
// ---------------------------------------------------------------------------

function LotDialog({ id, onClose }: { id: string; onClose(): void }) {
  const q = useLot(id);
  const d = q.data as LotDetailX | undefined;
  const [quarantining, setQuarantining] = useState(false);
  const [recalling, setRecalling] = useState(false);
  const [recallId, setRecallId] = useState<string | null>(null);
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>{d ? translate('Parti {parti}', { parti: d.lot.lotNo }) : translate('Parti|stok')}</DialogTitle>
      <DialogContent>
        {q.isPending ? (
          <Loading rows={3} />
        ) : q.isError || !d ? (
          <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
        ) : (
          <Stack spacing={2}>
            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
              <Typography variant="subtitle1">{d.lot.product.name}</Typography>
              <ExpiryChip lot={d.lot} />
              {d.lot.transferred && <Chip size="small" variant="outlined" label={translate('Transferle geldi')} />}
            </Stack>
            <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(4, 1fr)' } }}>
              <StatTile size="md" label={translate('Kalan')} value={`${fmtQty(d.lot.remaining)} ${d.lot.product.unit}`} />
              <StatTile size="md" label={translate('Toplam giren')} value={`${fmtQty(d.lot.received)} ${d.lot.product.unit}`} />
              <StatTile size="md" label={translate('Son kullanma')} value={fmtDay(d.lot.expiryDate)} note={d.lot.expiryComputed ? translate('Raf ömründen hesaplandı') : undefined} />
              <StatTile size="md" label={translate('Depo')} value={d.lot.warehouse.name} note={d.lot.branch.name} />
            </Box>
            {d.recall && (
              <Alert severity="error">
                {translate('Bu parti geri çağrıldı ({kaynak}): {gerekce}. Satış, transfer ve sayım çıkışları bu partiden düşmez.', { kaynak: recallSource(d.recall), gerekce: d.recall.reason })}
              </Alert>
            )}
            {d.lot.quarantine && (
              <Alert severity="warning">
                {translate('Karantinada: {gerekce} ({kisi}, {zaman}). Satış, transfer ve sayım çıkışları bu partiden düşmez; imha için Zayi ekranında partiyi seçin.', { gerekce: d.lot.quarantine.reason, kisi: d.lot.quarantine.byName, zaman: fmtDateTime(d.lot.quarantine.at) })}
              </Alert>
            )}
            {d.transfers.length > 0 && (
              <Box>
                <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                  {translate('Transferle gittiği depolar')}
                </Typography>
                <Stack spacing={0.5}>
                  {d.transfers.map((t) => (
                    <Typography key={t.id} variant="body2">
                      {t.branchName ?? translate('Başka şube')} · {t.warehouse?.name ?? translate('görme yetkiniz olmayan depo')}: {translate('{miktar} gitti', { miktar: `${fmtQty(t.received)} ${d.lot.product.unit}` })}
                      {t.remaining !== null ? translate(', {miktar} {unit} kaldı', { miktar: fmtQty(t.remaining), unit: d.lot.product.unit }) : ''}
                    </Typography>
                  ))}
                </Stack>
              </Box>
            )}
            <Box>
              <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                {translate('Parti hareketleri')}
              </Typography>
              <ResponsiveTable
                label={translate('Parti hareketleri')}
                rows={d.history}
                rowKey={(h) => h.id}
                card={(h) => ({
                  label: `${fmtDateTime(h.at)} ${h.typeLabel}`,
                  title: h.typeLabel,
                  subtitle: [fmtDateTime(h.at), h.by, h.note].filter(Boolean).join(' · '),
                  amount: `${h.quantity > 0 ? signMark('+') : ''}${fmtQty(h.quantity)}`,
                  tone: h.quantity < 0 ? 'error' : 'success',
                  fields: [{ label: translate('Parti bakiyesi'), value: fmtQty(h.balanceAfter) }],
                })}
              >
              <TableContainer component={Card} variant="outlined">
                <Table size="small" aria-label={translate('Parti hareketleri')}>
                  <TableHead>
                    <TableRow>
                      <TableCell>{translate('Zaman')}</TableCell>
                      <TableCell>{translate('Tür')}</TableCell>
                      <TableCell align="right">{translate('Miktar')}</TableCell>
                      <TableCell align="right">{translate('Parti bakiyesi')}</TableCell>
                      <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{translate('Kaydeden')}</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {d.history.map((h) => (
                      <TableRow key={h.id}>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDateTime(h.at)}</TableCell>
                        <TableCell>
                          {h.typeLabel}
                          {h.note && (
                            <Typography variant="caption" color="text.secondary" display="block">
                              {h.note}
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell align="right" sx={{ ...numCell, color: h.quantity < 0 ? 'error.main' : 'success.main' }}>
                          {h.quantity > 0 ? signMark('+') : ''}
                          {fmtQty(h.quantity)}
                        </TableCell>
                        <TableCell align="right" sx={numCell}>
                          {fmtQty(h.balanceAfter)}
                        </TableCell>
                        <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{h.by}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
              </ResponsiveTable>
            </Box>
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
        {d && (
          <Button component={RouterLink} to={productPath(d.lot.product.id, 'hareketler')}>
            {translate('Ürün kartı')}
          </Button>
        )}
        {d?.recall && (
          <Button color="error" onClick={() => setRecallId(d.recall!.id)}>
            {translate('Geri çağırmayı aç')}
          </Button>
        )}
        {d?.canRecall && d.businessId && (
          <Button color="error" variant="outlined" onClick={() => setRecalling(true)}>
            {translate('Geri çağırma başlat')}
          </Button>
        )}
        {d?.canQuarantine && (
          <Button color="warning" variant={d.lot.quarantined ? 'outlined' : 'contained'} onClick={() => setQuarantining(true)}>
            {d.lot.quarantined ? translate('Karantinadan çıkar') : translate('Karantinaya al')}
          </Button>
        )}
        <Button onClick={onClose}>{translate('Kapat')}</Button>
      </DialogActions>
      {quarantining && d && <QuarantineDialog lot={d.lot} onClose={() => setQuarantining(false)} />}
      {recalling && d?.businessId && (
        <OpenRecallDialog
          businessId={d.businessId}
          initial={{ productId: d.lot.product.id, lotNo: d.lot.lotNo }}
          onClose={(rid) => {
            setRecalling(false);
            if (rid) setRecallId(rid);
          }}
        />
      )}
      {recallId && <RecallDialog id={recallId} onClose={() => setRecallId(null)} />}
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Partiler sekmesi
// ---------------------------------------------------------------------------

function LotsTab({ scope }: { scope: ReturnType<typeof useStockScope> }) {
  const [state, setState] = useUrlParam('durum', 'ACTIVE');
  const [warehouseId, setWarehouseId] = useUrlParam('depo');
  const [q, setQ] = useState('');
  const [soonDays, setSoonDays] = useState(7);
  const [open, setOpen] = useState<string | null>(null);
  const validWarehouse = scope.warehouses.some((w) => w.id === warehouseId && (!scope.branchId || w.branchId === scope.branchId)) ? warehouseId : '';
  const lots = useLots({ branchId: scope.branchId || undefined, businessId: scope.branchId ? undefined : scope.businessId, warehouseId: validWarehouse || undefined, state: state as LotState, q: q.trim() || undefined, soonDays });
  const data = lots.data as LotListX | undefined;
  const s = data?.summary;

  return (
    <>
      <LotBlocksAlert businessId={scope.businessId || undefined} branchId={scope.branchId || undefined} />
      {s && (
        <Box sx={{ display: 'grid', gap: 1.5, mb: 2, gridTemplateColumns: { xs: '1fr 1fr', md: `repeat(${s.quarantined ? 5 : 4}, 1fr)` } }}>
          <StatTile label={translate('Stokta parti')} value={s.active} />
          <StatTile label={translate('{soonDays} gün içinde bitecek', { soonDays: data!.soonDays })} value={s.soon} note={s.soonValue ? fmtMoney(s.soonValue) : undefined} />
          <StatTile label={translate('Son kullanması geçen')} value={s.expired} note={s.expiredValue ? fmtMoney(s.expiredValue) : undefined} />
          <StatTile label={translate('Geri çağrılan')} value={s.recalled} />
          {!!s.quarantined && <StatTile label={translate('Karantinada')} value={s.quarantined} />}
        </Box>
      )}
      <LotLeftover businessId={scope.branchId ? undefined : scope.businessId || undefined} branchId={scope.branchId || undefined} onOpen={setOpen} />
      <Filters>
        <TextField data-tour="stok-parti-durum" select size="small" label={translate('Durum')} value={state} onChange={(e) => setState(e.target.value)} sx={{ minWidth: 220 }}>
          {STATE_OPTIONS.map((o) => (
            <MenuItem key={o.key} value={o.key}>
              {translate(o.label)}
            </MenuItem>
          ))}
        </TextField>
        <WarehouseSelect warehouses={scope.warehouses.filter((w) => !scope.branchId || w.branchId === scope.branchId)} value={validWarehouse} onChange={setWarehouseId} allLabel={translate('Bütün depolar')} />
        <TextField data-tour="stok-parti-yaklasan" select size="small" label={translate('Yaklaşan sayılır')} value={soonDays} onChange={(e) => setSoonDays(Number(e.target.value))} sx={{ minWidth: 150 }}>
          {[3, 7, 14, 30].map((n) => (
            <MenuItem key={n} value={n}>
              {translate('{n} gün kala', { n })}
            </MenuItem>
          ))}
        </TextField>
        <SearchField value={q} onChange={setQ} placeholder={translate('Parti no, ürün adı ya da kodu')} />
      </Filters>
      {s && s.expired > 0 && state !== 'EXPIRED' && (
        <Alert severity="warning" sx={{ mb: 2 }} action={<Button size="small" color="inherit" onClick={() => setState('EXPIRED')}>{translate('Göster')}</Button>}>
          {translate('Son kullanma tarihi geçmiş {n} parti stokta görünüyor. Kullanılmayacaksa Zayi ekranından ilgili partiyi seçerek düşün.', { n: s.expired })}
        </Alert>
      )}
      {lots.isPending ? (
        <Loading rows={4} />
      ) : lots.isError ? (
        <ErrorAlert error={lots.error} onRetry={() => lots.refetch()} />
      ) : !data || data.items.length === 0 ? (
        <EmptyState
          title={state === 'ACTIVE' ? translate('Stokta parti yok') : translate('Bu süzgece uyan parti yok')}
          text={translate('Parti takibini ürün kartında açın; sonraki stok girişlerinde parti numarası ve son kullanma tarihi sorulur.')}
          action={
            <Button component={RouterLink} to="/panel/stok/urunler" variant="outlined">
              {translate('Ürün kartlarına git')}
            </Button>
          }
        />
      ) : (
        <ResponsiveTable
          label={translate('Partiler')}
          rows={data.items}
          rowKey={(l) => l.id}
          card={(l) => ({
            label: translate('{lotNo} partisi', { lotNo: l.lotNo }),
            title: `${l.lotNo} · ${l.product.name}`,
            subtitle: [l.product.code, `${l.warehouse.name} (${l.branch.name})`, l.transferred ? translate('Transferle geldi') : null].filter(Boolean).join(' · '),
            amount: `${fmtQty(l.remaining)} ${l.product.unit}`,
            amountLabel: translate('Kalan'),
            badge: <ExpiryChip lot={l} />,
            fields: [
              { label: translate('Son kullanma'), value: fmtDay(l.expiryDate) },
              { label: translate('Değer'), value: l.value === null ? '–' : fmtMoney(l.value) },
            ],
            onOpen: () => setOpen(l.id),
          })}
        >
        <TableContainer component={Card}>
          <Table data-tour="stok-parti-tablo" size="small" aria-label={translate('Partiler')}>
            <TableHead>
              <TableRow>
                <TableCell>{translate('Parti|stok')}</TableCell>
                <TableCell>{translate('Ürün')}</TableCell>
                <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{translate('Depo')}</TableCell>
                <TableCell>{translate('Son kullanma')}</TableCell>
                <TableCell align="right">{translate('Kalan')}</TableCell>
                <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                  {translate('Değer')}
                </TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {data.items.map((l) => (
                <TableRow key={l.id} hover sx={{ cursor: 'pointer' }} onClick={() => setOpen(l.id)}>
                  <TableCell>
                    <Link component="button" type="button" underline="hover" onClick={(e) => { e.stopPropagation(); setOpen(l.id); }} aria-label={translate('{lotNo} partisinin ayrıntısı', { lotNo: l.lotNo })}>
                      {l.lotNo}
                    </Link>
                    {l.transferred && (
                      <Typography variant="caption" color="text.secondary" display="block">
                        {translate('Transferle geldi')}
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell>
                    {l.product.name}
                    <Typography variant="caption" color="text.secondary" display="block">
                      {l.product.code}
                    </Typography>
                  </TableCell>
                  <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                    {l.warehouse.name}
                    <Typography variant="caption" color="text.secondary" display="block">
                      {l.branch.name}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Stack spacing={0.5} alignItems="flex-start">
                      <span>{fmtDay(l.expiryDate)}</span>
                      <ExpiryChip lot={l} />
                    </Stack>
                  </TableCell>
                  <TableCell align="right" sx={numCell}>
                    {fmtQty(l.remaining)} {l.product.unit}
                  </TableCell>
                  <TableCell align="right" sx={{ ...numCell, display: { xs: 'none', sm: 'table-cell' } }}>
                    {l.value === null ? '–' : fmtMoney(l.value)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
        </ResponsiveTable>
      )}
      {data?.truncated && (
        <Alert severity="info" sx={{ mt: 1 }}>
          {translate('İlk 500 parti gösteriliyor; süzgeçleri daraltın.')}
        </Alert>
      )}
      {data && data.untracked.length > 0 && (
        <Alert severity="info" sx={{ mt: 2 }}>
          {translate('Partiye dağılmamış miktar (takip açılmadan önceki stok ya da partisiz girişler):')}{' '}
          {data.untracked
            .slice(0, 5)
            .map((u) => `${u.productName} · ${u.warehouseName}: ${fmtQty(u.quantity)} ${u.unit}`)
            .join('; ')}
          {data.untracked.length > 5 ? translate(' ve {n} kalem daha', { n: data.untracked.length - 5 }) : ''}{translate('. Bu miktar çıkışlarda partilerden sonra düşülür.')}
        </Alert>
      )}
      {open && <LotDialog id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

// ---------------------------------------------------------------------------
// Geri çağırma
// ---------------------------------------------------------------------------

function OpenRecallDialog({ businessId, initial, onClose }: { businessId: string; initial?: { productId: string; lotNo: string }; onClose(id?: string): void }) {
  const lookup = useProductLookup(businessId);
  const products = (lookup.data?.items ?? []).filter((p) => p.trackLots);
  const [productId, setProductId] = useState(initial?.productId ?? '');
  const lots = useLots({ businessId, productId, state: 'ALL' }, !!productId);
  const lotNos = [...new Set((lots.data?.items ?? []).filter((l) => !l.transferred).map((l) => l.lotNo))];
  const [lotNo, setLotNo] = useState(initial?.lotNo ?? '');
  const [source, setSource] = useState<RecallSource>('SUPPLIER');
  const [reason, setReason] = useState('');
  const [responsibleName, setResponsible] = useState('');
  const accepts = !!useRecalls({ businessId, status: 'OPEN' }).data?.acceptsSplit;
  const [includeProduced, setIncludeProduced] = useState(false);
  const [photoRequired, setPhotoRequired] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = useAccountMutation((api, body: Record<string, unknown>) => api.post<RecallDetailX>('/stock/recalls', body), LOTS_INVALIDATE);
  const submit = () => {
    if (!productId) return setError(translate('Ürünü seçin.'));
    if (!lotNo) return setError(translate('Partiyi seçin.'));
    if (reason.trim().length < 3) return setError(translate('Gerekçeyi yazın (en az 3 karakter).'));
    setError(null);
    save.mutate({ businessId, productId, lotNo, source, reason: reason.trim(), responsibleName: responsibleName.trim() || null, ...(accepts ? { includeProduced, photoRequired } : {}) }, { onSuccess: (r) => onClose(r.recall.id) });
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : () => onClose()} maxWidth="sm" fullWidth>
      <DialogTitle>{translate('Parti geri çağır')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {lookup.isPending ? (
            <Loading rows={1} />
          ) : products.length === 0 ? (
            <Alert severity="info">{translate('Parti takibi açık ürün yok. Geri çağırma için ürün kartında parti takibini açın.')}</Alert>
          ) : (
            <ProductPicker products={products} value={productId} onChange={(p) => { setProductId(p?.id ?? ''); setLotNo(''); }} label={translate('Ürün')} fullWidth />
          )}
          <TextField select size="small" label={translate('Parti|stok')} value={lotNos.includes(lotNo) ? lotNo : ''} onChange={(e) => setLotNo(e.target.value)} disabled={!productId || lots.isPending} helperText={translate('Yalnız bu işletmenin aldığı partiler; transferle gelen partiyi gönderen işletme geri çağırır.')} fullWidth>
            {lotNos.map((n) => (
              <MenuItem key={n} value={n}>
                {n}
              </MenuItem>
            ))}
          </TextField>
          <TextField select size="small" label={translate('Kaynak')} value={source} onChange={(e) => setSource(e.target.value as RecallSource)} fullWidth>
            {RECALL_SOURCE_OPTIONS.map((o) => (
              <MenuItem key={o.key} value={o.key}>
                {translate(o.label)}
              </MenuItem>
            ))}
          </TextField>
          <TextField size="small" label={translate('Gerekçe')} value={reason} onChange={(e) => setReason(e.target.value)} multiline minRows={2} required fullWidth slotProps={{ htmlInput: { maxLength: 500 } }} />
          <TextField size="small" label={translate('Sorumlu')} placeholder={translate('Boş bırakılırsa siz')} value={responsibleName} onChange={(e) => setResponsible(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 120 } }} />
          {accepts && (
            <Stack>
              <FormControlLabel control={<Switch checked={includeProduced} onChange={(e) => setIncludeProduced(e.target.checked)} />} label={translate('Bu malzemeden üretilenler de kullanımdan çekilsin')} />
              <Typography variant="caption" color="text.secondary">
                {translate('Kapalıyken üretilen partiler yalnız listelenir; sonradan tek tek çekebilirsiniz.')}
              </Typography>
              <FormControlLabel control={<Switch checked={photoRequired} onChange={(e) => setPhotoRequired(e.target.checked)} />} label={translate('Kapatırken imha ya da iade fotoğrafı istensin')} />
            </Stack>
          )}
          <Alert severity="info">
            {translate('Başlatınca partinin bütün depolardaki ve transferle gittiği şubelerdeki kopyaları kullanımdan çekilir: satış, transfer ve sayım çıkışları bu partiden düşmez. Kapatmayı ikinci bir yetkili yapar.')}
          </Alert>
          {error && <Alert severity="error">{error}</Alert>}
          {save.error && <ErrorAlert error={save.error} />}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={() => onClose()} disabled={save.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" color="error" onClick={submit} disabled={save.isPending}>
          {translate('Geri çağırmayı başlat')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function RecallDialog({ id, onClose }: { id: string; onClose(): void }) {
  const q = useRecall(id);
  const [disposition, setDisposition] = useState<RecallDisposition>('WASTED');
  const [note, setNote] = useState('');
  const [closing, setClosing] = useState(false);
  const close = useAccountMutation((api, body: Record<string, unknown>) => api.post<RecallDetailX>(`/stock/recalls/${id}/close`, body), LOTS_INVALIDATE);
  const [closeWarning, setCloseWarning] = useState<string | null>(null);
  const d = q.data as RecallDetailX | undefined;
  const r = d?.recall;
  const countWarning = d ? unconfirmedCountText(d) : null;
  const [split, setSplit] = useState<SplitDraft>({});
  const [splitError, setSplitError] = useState<string | null>(null);
  // Yapılacaklar ve üretim zinciri gelen sunucu bölmeyi de bilir.
  const canSplit = !!d?.productionChain;
  const openTasks = (d?.tasks ?? []).filter((x) => !x.done).length;
  const outcome = (l: RecallLotX) =>
    [l.wastedQuantity ? translate('imha {miktar}', { miktar: `${fmtQty(l.wastedQuantity)} ${l.product.unit}` }) : '', l.returnedQuantity ? translate('iade {miktar}', { miktar: `${fmtQty(l.returnedQuantity)} ${l.product.unit}` }) : ''].filter(Boolean).join(', ');
  // Kapanıştaki imha ve iade de çıkış sayılır; "sonradan kullanıldı" gibi görünmesin.
  const usedAfter = (l: RecallLotX) => Math.max(0, Math.round((l.usedAfterRecall - (l.wastedQuantity ?? 0) - (l.returnedQuantity ?? 0)) * 10000) / 10000);
  const finish = () => {
    const built = disposition === 'SPLIT' && d ? buildSplit(splitLots(d), split) : null;
    setSplitError(built?.error ?? null);
    if (built?.error) return;
    close.mutate({ disposition, note: note.trim() || null, ...(built ? { split: built.split } : {}) }, { onSuccess: (res) => setCloseWarning(res.warning ?? null) });
  };
  return (
    <Dialog open onClose={close.isPending ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>{r ? translate('Geri çağırma: {name} · {lotNo}', { name: r.product.name, lotNo: r.lotNo }) : translate('Geri çağırma')}</DialogTitle>
      <DialogContent>
        {q.isPending ? (
          <Loading rows={3} />
        ) : q.isError || !d || !r ? (
          <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
        ) : (
          <Stack spacing={2}>
            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
              <Chip size="small" color={r.status === 'OPEN' ? 'error' : 'default'} label={r.status === 'OPEN' ? translate('Sürüyor') : translate('Kapandı')} />
              <Chip size="small" variant="outlined" label={recallSource(r)} />
            </Stack>
            <Typography variant="body2">
              <strong>{translate('Gerekçe:')}</strong> {r.reason}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {translate('Açan:|kişi')}{' '}{r.openedByName} · {fmtDateTime(r.openedAt)}{' '}{translate('· Sorumlu:')}{' '}{r.responsibleName}
              {r.closedAt && translate(' · Kapatan: {kisi} · {zaman}', { kisi: r.closedByName ?? '', zaman: fmtDateTime(r.closedAt) })}
            </Typography>
            {r.dispositionLabel && (
              <Alert severity="success">
                {recallResult(r)}
                {r.disposedQuantity ? ` (${fmtQty(r.disposedQuantity)} ${r.product.unit})` : ''}
                {r.closeNote ? `: ${r.closeNote}` : ''}
              </Alert>
            )}
            <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, 1fr)' } }}>
              <StatTile size="md" label={translate('Kapsanan depo')} value={new Set(d.lots.map((l) => l.warehouse.id)).size} />
              <StatTile size="md" label={translate('Şube')} value={d.branchCount} />
              <StatTile size="md" label={translate('Kalan miktar')} value={`${fmtQty(d.remaining)} ${r.product.unit}`} />
            </Box>
            <ResponsiveTable
              label={translate('Geri çağrılan partiler')}
              rows={d.lots}
              rowKey={(l) => l.id}
              card={(l) => ({
                label: `${l.branch.name} ${l.warehouse.name}`,
                title: `${l.branch.name} · ${l.warehouse.name}`,
                subtitle: [l.produced && `${l.product.name} · ${l.lotNo}`, l.transferred && translate('Transferle gitti'), outcome(l)].filter(Boolean).join(' · ') || undefined,
                amount: `${fmtQty(l.remaining)} ${l.product.unit}`,
                amountLabel: translate('Kalan'),
                tone: usedAfter(l) ? 'error' : undefined,
                fields: [
                  { label: translate('Son kullanma'), value: fmtDay(l.expiryDate) },
                  { label: translate('Geri çağırmadan sonra çıkan'), value: usedAfter(l) ? `${fmtQty(usedAfter(l))} ${l.product.unit}` : '–' },
                ],
              })}
            >
            <TableContainer component={Card} variant="outlined">
              <Table size="small" aria-label={translate('Geri çağrılan partiler')}>
                <TableHead>
                  <TableRow>
                    <TableCell>{translate('Şube / depo')}</TableCell>
                    <TableCell>{translate('Son kullanma')}</TableCell>
                    <TableCell align="right">{translate('Kalan')}</TableCell>
                    <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                      {translate('Geri çağırmadan sonra çıkan')}
                    </TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {d.lots.map((l) => (
                    <TableRow key={l.id}>
                      <TableCell>
                        {l.branch.name} · {l.warehouse.name}
                        {(l.produced || outcome(l)) && (
                          <Typography variant="caption" color="text.secondary" display="block">
                            {[l.produced && `${l.product.name} · ${l.lotNo}`, outcome(l)].filter(Boolean).join(' · ')}
                          </Typography>
                        )}
                        {l.transferred && (
                          <Typography variant="caption" color="text.secondary" display="block">
                            {translate('Transferle gitti')}
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell>{fmtDay(l.expiryDate)}</TableCell>
                      <TableCell align="right" sx={numCell}>
                        {fmtQty(l.remaining)} {l.product.unit}
                      </TableCell>
                      <TableCell align="right" sx={{ ...numCell, display: { xs: 'none', sm: 'table-cell' }, color: usedAfter(l) ? 'error.main' : undefined }}>
                        {usedAfter(l) ? `${fmtQty(usedAfter(l))} ${l.product.unit}` : '–'}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
            </ResponsiveTable>
            {closeWarning && (
              <Alert severity="warning" role="status">
                {closeWarning}
              </Alert>
            )}
            {d.salesImpact && <RecallSalesImpactCard impact={d.salesImpact} unit={r.product.unit} />}
            <RecallChain recallId={id} detail={d} />
            <RecallTasks recallId={id} detail={d} />
            <RecallCounts recallId={id} detail={d} />
            <RecallNotices recallId={id} recall={r} />
            <RecallDocuments recallId={id} detail={d} />
            <PosBlocksSection blocks={d.posBlocks ?? []} />
            {d.menuItems.length > 0 && (
              <Box>
                <Typography variant="subtitle2">{translate('Bu malzemeyi kullanan reçeteler')}</Typography>
                <Typography variant="body2" color="text.secondary">
                  {d.menuItems.map((m) => m.name).join(', ')}{translate('. Partinin kullanılmadığından emin olmak için bu ürünlerin hazırlığını kontrol edin.')}
                </Typography>
              </Box>
            )}
            {r.status === 'OPEN' && !r.canClose && (
              <Alert severity="info">{r.openedByMe ? translate('Geri çağırmayı siz açtınız; kapatmayı ikinci bir yetkili yapmalı (dört göz).') : translate('Kapatmak için stok yönetimi yetkisi gerekir.')}</Alert>
            )}
            {r.status === 'OPEN' && r.canClose && closing && (
              <Box role="group" aria-label={translate('Kapatma')}>
                <Typography variant="subtitle2">{translate('Kalan miktara ne yapıldı?')}</Typography>
                <RadioGroup
                  value={disposition}
                  onChange={(e) => {
                    const next = e.target.value as RecallDisposition;
                    if (next === 'SPLIT') setSplit(splitDraft(d));
                    setSplitError(null);
                    setDisposition(next);
                  }}
                >
                  {[...DISPOSITION_OPTIONS, ...(canSplit ? [SPLIT_OPTION] : [])].map((o) => (
                    <FormControlLabel
                      key={o.key}
                      value={o.key}
                      control={<Radio size="small" />}
                      label={
                        <span>
                          {translate(o.label)}
                          <Typography variant="caption" color="text.secondary" display="block">
                            {translate(o.help)}
                          </Typography>
                        </span>
                      }
                    />
                  ))}
                </RadioGroup>
                {disposition === 'SPLIT' && <SplitEditor lots={splitLots(d)} draft={split} onChange={setSplit} />}
                <TextField size="small" label={translate('Not')} value={note} onChange={(e) => setNote(e.target.value)} fullWidth sx={{ mt: 1 }} slotProps={{ htmlInput: { maxLength: 300 } }} />
                {countWarning && (
                  <Alert severity="warning" sx={{ mt: 1 }}>
                    {countWarning}
                  </Alert>
                )}
                {openTasks > 0 && (
                  <Alert severity="warning" sx={{ mt: 1 }}>
                    {translate('Bitmemiş {n} iş var. Yine de kapatabilirsiniz.', { n: openTasks })}
                  </Alert>
                )}
                {r.photoRequired && disposition !== 'RELEASED' && !(d.documents ?? []).some((x) => x.mimeType.startsWith('image/')) && (
                  <Alert severity="warning" sx={{ mt: 1 }}>
                    {translate('Bu geri çağırmada fotoğraf isteniyor. Belgeler bölümünden imha ya da iade fotoğrafını ekleyin; PDF fotoğraf sayılmaz.')}
                  </Alert>
                )}
                {splitError && (
                  <Alert severity="error" sx={{ mt: 1 }}>
                    {splitError}
                  </Alert>
                )}
                {close.error && <ErrorAlert error={close.error} />}
              </Box>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={close.isPending}>{translate('Kapat')}</Button>
        {r?.status === 'OPEN' && r.canClose && !closing && (
          <Button variant="outlined" onClick={() => setClosing(true)}>
            {translate('Geri çağırmayı sonuçlandır')}
          </Button>
        )}
        {r?.status === 'OPEN' && r.canClose && closing && (
          <Button variant="contained" onClick={finish} disabled={close.isPending}>
            {translate('Onayla ve kapat')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

function RecallsTab({ scope }: { scope: ReturnType<typeof useStockScope> }) {
  const [status, setStatus] = useUrlParam('gc', 'OPEN');
  const recalls = useRecalls({ businessId: scope.businessId, status: status as 'OPEN' | 'CLOSED' | 'ALL' });
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const data = recalls.data;
  return (
    <>
      <Filters>
        <TextField select size="small" label={translate('Durum')} value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 170 }}>
          <MenuItem value="OPEN">{translate('Sürenler')}</MenuItem>
          <MenuItem value="CLOSED">{translate('Kapananlar|kayıt')}</MenuItem>
          <MenuItem value="ALL">{translate('Tümü')}</MenuItem>
        </TextField>
        <Box sx={{ flex: 1 }} />
        {data?.canManage && scope.businessId && (
          <Button variant="contained" color="error" startIcon={<AddIcon />} onClick={() => setCreating(true)}>
            {translate('Geri çağırma başlat')}
          </Button>
        )}
      </Filters>
      {recalls.isPending ? (
        <Loading rows={3} />
      ) : recalls.isError ? (
        <ErrorAlert error={recalls.error} onRetry={() => recalls.refetch()} />
      ) : !data || data.items.length === 0 ? (
        <EmptyState
          title={status === 'OPEN' ? translate('Süren geri çağırma yok') : translate('Geri çağırma kaydı yok')}
          text={translate('Tedarikçiden ya da resmî kurumdan uyarı gelirse veya iç kontrolde sorun bulunursa partiyi buradan geri çağırın.')}
        />
      ) : (
        <ResponsiveTable
          label={translate('Geri çağırmalar')}
          rows={data.items}
          rowKey={(r) => r.id}
          card={(r) => ({
            label: translate('{name} geri çağırması', { name: r.product.name }),
            title: r.product.name,
            subtitle: `${translate('Parti {parti} · {n} depo', { parti: r.lotNo, n: r.lotCount })} · ${recallSource(r)}`,
            amount: r.remaining === null ? '–' : `${fmtQty(r.remaining)} ${r.product.unit}`,
            amountLabel: translate('Kalan'),
            badge: <Chip size="small" color={r.status === 'OPEN' ? 'error' : 'default'} label={r.status === 'OPEN' ? translate('Sürüyor') : (recallResult(r) ?? translate('Kapandı'))} />,
            fields: [
              { label: translate('Açılış'), value: `${fmtDateTime(r.openedAt)} · ${r.openedByName}` },
              ...(r.openTaskCount ? [{ label: translate('Yapılacaklar'), value: translate('{n} iş bekliyor', { n: r.openTaskCount }) }] : []),
            ],
            onOpen: () => setOpen(r.id),
          })}
        >
        <TableContainer component={Card}>
          <Table size="small" aria-label={translate('Geri çağırmalar')}>
            <TableHead>
              <TableRow>
                <TableCell>{translate('Ürün / parti')}</TableCell>
                <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{translate('Kaynak')}</TableCell>
                <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{translate('Açılış')}</TableCell>
                <TableCell>{translate('Durum')}</TableCell>
                <TableCell align="right">{translate('Kalan')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {data.items.map((r) => (
                <TableRow key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => setOpen(r.id)}>
                  <TableCell>
                    <Link component="button" type="button" underline="hover" onClick={(e) => { e.stopPropagation(); setOpen(r.id); }}>
                      {r.product.name}
                    </Link>
                    <Typography variant="caption" color="text.secondary" display="block">
                      {translate('Parti {parti} · {n} depo', { parti: r.lotNo, n: r.lotCount })}
                    </Typography>
                  </TableCell>
                  <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{recallSource(r)}</TableCell>
                  <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                    {fmtDateTime(r.openedAt)}
                    <Typography variant="caption" color="text.secondary" display="block">
                      {r.openedByName}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Chip size="small" color={r.status === 'OPEN' ? 'error' : 'default'} label={r.status === 'OPEN' ? translate('Sürüyor') : (recallResult(r) ?? translate('Kapandı'))} />
                    {!!r.openTaskCount && (
                      <Typography variant="caption" color="text.secondary" display="block">
                        {translate('{n} iş bekliyor', { n: r.openTaskCount })}
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell align="right" sx={numCell}>
                    {r.remaining === null ? '–' : `${fmtQty(r.remaining)} ${r.product.unit}`}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
        </ResponsiveTable>
      )}
      {creating && scope.businessId && (
        <OpenRecallDialog
          businessId={scope.businessId}
          onClose={(id) => {
            setCreating(false);
            if (id) setOpen(id);
          }}
        />
      )}
      {open && <RecallDialog id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

export default function LotsPage() {
  const scope = useStockScope();
  const [tab, setTab] = useUrlParam('sekme', 'partiler');
  const recalls = useRecalls({ businessId: scope.businessId, status: 'OPEN' });
  return (
    <>
      <PageHeader title={translate('Partiler ve geri çağırma')} subtitle={translate('Parti takipli ürünlerin son kullanma tarihleri, parti izi ve geri çağırmalar.')} />
      <Filters>
        <BusinessSelect scope={scope} />
        <BranchSelect branches={scope.branches} value={scope.branchId} onChange={scope.setBranchId} />
      </Filters>
      <Tabs data-tour="stok-parti-sekmeler" value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }} variant="scrollable" allowScrollButtonsMobile>
        <Tab value="partiler" label={translate('Partiler')} />
        <Tab value="geri-cagirma" label={recalls.data?.openCount ? translate('Geri çağırmalar ({openCount})', { openCount: recalls.data.openCount }) : translate('Geri çağırmalar')} />
      </Tabs>
      {scope.list.isPending ? <Loading rows={3} /> : scope.list.isError ? <ErrorAlert error={scope.list.error} /> : tab === 'geri-cagirma' ? <RecallsTab scope={scope} /> : <LotsTab scope={scope} />}
    </>
  );
}
