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
  useLot,
  useLots,
  useRecall,
  useRecalls,
} from '../../../lib/stock-lots';
import { BranchSelect, BusinessSelect, Filters, numCell, ProductPicker, SearchField, useStockScope, useUrlParam, WarehouseSelect } from './common';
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
  RecallDocuments,
  unconfirmedCountText,
} from './LotsExtras';

const STATE_OPTIONS = [...LOT_STATE_OPTIONS.slice(0, 4), QUARANTINE_OPTION, ...LOT_STATE_OPTIONS.slice(4)];

function ExpiryChip({ lot }: { lot: Pick<LotX, 'expiryState' | 'daysLeft' | 'recalled' | 'quarantined'> }) {
  if (lot.recalled) return <Chip size="small" color="error" variant="outlined" label="Geri çağrıldı" />;
  if (lot.quarantined) return <QuarantineChip lot={lot} />;
  const t = expiryText(lot);
  return <Chip size="small" color={t.tone} variant={t.tone === 'default' ? 'outlined' : 'filled'} label={t.label} />;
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
      <DialogTitle>{d ? `Parti ${d.lot.lotNo}` : 'Parti'}</DialogTitle>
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
              {d.lot.transferred && <Chip size="small" variant="outlined" label="Transferle geldi" />}
            </Stack>
            <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(4, 1fr)' } }}>
              <StatTile size="md" label="Kalan" value={`${fmtQty(d.lot.remaining)} ${d.lot.product.unit}`} />
              <StatTile size="md" label="Toplam giren" value={`${fmtQty(d.lot.received)} ${d.lot.product.unit}`} />
              <StatTile size="md" label="Son kullanma" value={fmtDay(d.lot.expiryDate)} />
              <StatTile size="md" label="Depo" value={d.lot.warehouse.name} note={d.lot.branch.name} />
            </Box>
            {d.recall && (
              <Alert severity="error">
                Bu parti geri çağrıldı ({d.recall.sourceLabel}): {d.recall.reason}. Satış, transfer ve sayım çıkışları bu partiden düşmez.
              </Alert>
            )}
            {d.lot.quarantine && (
              <Alert severity="warning">
                Karantinada: {d.lot.quarantine.reason} ({d.lot.quarantine.byName}, {fmtDateTime(d.lot.quarantine.at)}). Satış, transfer ve sayım çıkışları bu partiden düşmez; imha için Zayi
                ekranında partiyi seçin.
              </Alert>
            )}
            {d.transfers.length > 0 && (
              <Box>
                <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                  Transferle gittiği depolar
                </Typography>
                <Stack spacing={0.5}>
                  {d.transfers.map((t) => (
                    <Typography key={t.id} variant="body2">
                      {t.branchName ?? 'Başka şube'} · {t.warehouse?.name ?? 'görme yetkiniz olmayan depo'}: {fmtQty(t.received)} {d.lot.product.unit} gitti
                      {t.remaining !== null ? `, ${fmtQty(t.remaining)} ${d.lot.product.unit} kaldı` : ''}
                    </Typography>
                  ))}
                </Stack>
              </Box>
            )}
            <Box>
              <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                Parti hareketleri
              </Typography>
              <ResponsiveTable
                label="Parti hareketleri"
                rows={d.history}
                rowKey={(h) => h.id}
                card={(h) => ({
                  label: `${fmtDateTime(h.at)} ${h.typeLabel}`,
                  title: h.typeLabel,
                  subtitle: [fmtDateTime(h.at), h.by, h.note].filter(Boolean).join(' · '),
                  amount: `${h.quantity > 0 ? '+' : ''}${fmtQty(h.quantity)}`,
                  tone: h.quantity < 0 ? 'error' : 'success',
                  fields: [{ label: 'Parti bakiyesi', value: fmtQty(h.balanceAfter) }],
                })}
              >
              <TableContainer component={Card} variant="outlined">
                <Table size="small" aria-label="Parti hareketleri">
                  <TableHead>
                    <TableRow>
                      <TableCell>Zaman</TableCell>
                      <TableCell>Tür</TableCell>
                      <TableCell align="right">Miktar</TableCell>
                      <TableCell align="right">Parti bakiyesi</TableCell>
                      <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>Kaydeden</TableCell>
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
                          {h.quantity > 0 ? '+' : ''}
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
            Ürün kartı
          </Button>
        )}
        {d?.recall && (
          <Button color="error" onClick={() => setRecallId(d.recall!.id)}>
            Geri çağırmayı aç
          </Button>
        )}
        {d?.canRecall && d.businessId && (
          <Button color="error" variant="outlined" onClick={() => setRecalling(true)}>
            Geri çağırma başlat
          </Button>
        )}
        {d?.canQuarantine && (
          <Button color="warning" variant={d.lot.quarantined ? 'outlined' : 'contained'} onClick={() => setQuarantining(true)}>
            {d.lot.quarantined ? 'Karantinadan çıkar' : 'Karantinaya al'}
          </Button>
        )}
        <Button onClick={onClose}>Kapat</Button>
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
          <StatTile label="Stokta parti" value={s.active} />
          <StatTile label={`${data!.soonDays} gün içinde bitecek`} value={s.soon} note={s.soonValue ? fmtMoney(s.soonValue) : undefined} />
          <StatTile label="Son kullanması geçen" value={s.expired} note={s.expiredValue ? fmtMoney(s.expiredValue) : undefined} />
          <StatTile label="Geri çağrılan" value={s.recalled} />
          {!!s.quarantined && <StatTile label="Karantinada" value={s.quarantined} />}
        </Box>
      )}
      <Filters>
        <TextField data-tour="stok-parti-durum" select size="small" label="Durum" value={state} onChange={(e) => setState(e.target.value)} sx={{ minWidth: 220 }}>
          {STATE_OPTIONS.map((o) => (
            <MenuItem key={o.key} value={o.key}>
              {o.label}
            </MenuItem>
          ))}
        </TextField>
        <WarehouseSelect warehouses={scope.warehouses.filter((w) => !scope.branchId || w.branchId === scope.branchId)} value={validWarehouse} onChange={setWarehouseId} allLabel="Bütün depolar" />
        <TextField data-tour="stok-parti-yaklasan" select size="small" label="Yaklaşan sayılır" value={soonDays} onChange={(e) => setSoonDays(Number(e.target.value))} sx={{ minWidth: 150 }}>
          {[3, 7, 14, 30].map((n) => (
            <MenuItem key={n} value={n}>
              {n} gün kala
            </MenuItem>
          ))}
        </TextField>
        <SearchField value={q} onChange={setQ} placeholder="Parti no, ürün adı ya da kodu" />
      </Filters>
      {s && s.expired > 0 && state !== 'EXPIRED' && (
        <Alert severity="warning" sx={{ mb: 2 }} action={<Button size="small" color="inherit" onClick={() => setState('EXPIRED')}>Göster</Button>}>
          Son kullanma tarihi geçmiş {s.expired} parti stokta görünüyor. Kullanılmayacaksa Zayi ekranından ilgili partiyi seçerek düşün.
        </Alert>
      )}
      {lots.isPending ? (
        <Loading rows={4} />
      ) : lots.isError ? (
        <ErrorAlert error={lots.error} onRetry={() => lots.refetch()} />
      ) : !data || data.items.length === 0 ? (
        <EmptyState
          title={state === 'ACTIVE' ? 'Stokta parti yok' : 'Bu süzgece uyan parti yok'}
          text="Parti takibini ürün kartında açın; sonraki stok girişlerinde parti numarası ve son kullanma tarihi sorulur."
          action={
            <Button component={RouterLink} to="/panel/stok/urunler" variant="outlined">
              Ürün kartlarına git
            </Button>
          }
        />
      ) : (
        <ResponsiveTable
          label="Partiler"
          rows={data.items}
          rowKey={(l) => l.id}
          card={(l) => ({
            label: `${l.lotNo} partisi`,
            title: `${l.lotNo} · ${l.product.name}`,
            subtitle: [l.product.code, `${l.warehouse.name} (${l.branch.name})`, l.transferred ? 'Transferle geldi' : null].filter(Boolean).join(' · '),
            amount: `${fmtQty(l.remaining)} ${l.product.unit}`,
            amountLabel: 'Kalan',
            badge: <ExpiryChip lot={l} />,
            fields: [
              { label: 'Son kullanma', value: fmtDay(l.expiryDate) },
              { label: 'Değer', value: l.value === null ? '–' : fmtMoney(l.value) },
            ],
            onOpen: () => setOpen(l.id),
          })}
        >
        <TableContainer component={Card}>
          <Table data-tour="stok-parti-tablo" size="small" aria-label="Partiler">
            <TableHead>
              <TableRow>
                <TableCell>Parti</TableCell>
                <TableCell>Ürün</TableCell>
                <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>Depo</TableCell>
                <TableCell>Son kullanma</TableCell>
                <TableCell align="right">Kalan</TableCell>
                <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                  Değer
                </TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {data.items.map((l) => (
                <TableRow key={l.id} hover sx={{ cursor: 'pointer' }} onClick={() => setOpen(l.id)}>
                  <TableCell>
                    <Link component="button" type="button" underline="hover" onClick={(e) => { e.stopPropagation(); setOpen(l.id); }} aria-label={`${l.lotNo} partisinin ayrıntısı`}>
                      {l.lotNo}
                    </Link>
                    {l.transferred && (
                      <Typography variant="caption" color="text.secondary" display="block">
                        Transferle geldi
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
          İlk 500 parti gösteriliyor; süzgeçleri daraltın.
        </Alert>
      )}
      {data && data.untracked.length > 0 && (
        <Alert severity="info" sx={{ mt: 2 }}>
          Partiye dağılmamış miktar (takip açılmadan önceki stok ya da partisiz girişler):{' '}
          {data.untracked
            .slice(0, 5)
            .map((u) => `${u.productName} · ${u.warehouseName}: ${fmtQty(u.quantity)} ${u.unit}`)
            .join('; ')}
          {data.untracked.length > 5 ? ` ve ${data.untracked.length - 5} kalem daha` : ''}. Bu miktar çıkışlarda partilerden sonra düşülür.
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
  const [error, setError] = useState<string | null>(null);
  const save = useAccountMutation((api, body: Record<string, unknown>) => api.post<RecallDetailX>('/stock/recalls', body), LOTS_INVALIDATE);
  const submit = () => {
    if (!productId) return setError('Ürünü seçin.');
    if (!lotNo) return setError('Partiyi seçin.');
    if (reason.trim().length < 3) return setError('Gerekçeyi yazın (en az 3 karakter).');
    setError(null);
    save.mutate({ businessId, productId, lotNo, source, reason: reason.trim(), responsibleName: responsibleName.trim() || null }, { onSuccess: (r) => onClose(r.recall.id) });
  };
  return (
    <Dialog open onClose={() => onClose()} maxWidth="sm" fullWidth>
      <DialogTitle>Parti geri çağır</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {lookup.isPending ? (
            <Loading rows={1} />
          ) : products.length === 0 ? (
            <Alert severity="info">Parti takibi açık ürün yok. Geri çağırma için ürün kartında parti takibini açın.</Alert>
          ) : (
            <ProductPicker products={products} value={productId} onChange={(p) => { setProductId(p?.id ?? ''); setLotNo(''); }} label="Ürün" fullWidth />
          )}
          <TextField select size="small" label="Parti" value={lotNos.includes(lotNo) ? lotNo : ''} onChange={(e) => setLotNo(e.target.value)} disabled={!productId || lots.isPending} helperText="Yalnız bu işletmenin aldığı partiler; transferle gelen partiyi gönderen işletme geri çağırır." fullWidth>
            {lotNos.map((n) => (
              <MenuItem key={n} value={n}>
                {n}
              </MenuItem>
            ))}
          </TextField>
          <TextField select size="small" label="Kaynak" value={source} onChange={(e) => setSource(e.target.value as RecallSource)} fullWidth>
            {RECALL_SOURCE_OPTIONS.map((o) => (
              <MenuItem key={o.key} value={o.key}>
                {o.label}
              </MenuItem>
            ))}
          </TextField>
          <TextField size="small" label="Gerekçe" value={reason} onChange={(e) => setReason(e.target.value)} multiline minRows={2} required fullWidth slotProps={{ htmlInput: { maxLength: 500 } }} />
          <TextField size="small" label="Sorumlu" placeholder="Boş bırakılırsa siz" value={responsibleName} onChange={(e) => setResponsible(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 120 } }} />
          <Alert severity="info">
            Başlatınca partinin bütün depolardaki ve transferle gittiği şubelerdeki kopyaları kullanımdan çekilir: satış, transfer ve sayım çıkışları bu partiden düşmez. Kapatmayı ikinci bir yetkili yapar.
          </Alert>
          {error && <Alert severity="error">{error}</Alert>}
          {save.error && <ErrorAlert error={save.error} />}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={() => onClose()}>Vazgeç</Button>
        <Button variant="contained" color="error" onClick={submit} disabled={save.isPending}>
          Geri çağırmayı başlat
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
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>{r ? `Geri çağırma: ${r.product.name} · ${r.lotNo}` : 'Geri çağırma'}</DialogTitle>
      <DialogContent>
        {q.isPending ? (
          <Loading rows={3} />
        ) : q.isError || !d || !r ? (
          <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
        ) : (
          <Stack spacing={2}>
            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
              <Chip size="small" color={r.status === 'OPEN' ? 'error' : 'default'} label={r.status === 'OPEN' ? 'Sürüyor' : 'Kapandı'} />
              <Chip size="small" variant="outlined" label={r.sourceLabel} />
            </Stack>
            <Typography variant="body2">
              <strong>Gerekçe:</strong> {r.reason}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Açan: {r.openedByName} · {fmtDateTime(r.openedAt)} · Sorumlu: {r.responsibleName}
              {r.closedAt && ` · Kapatan: ${r.closedByName} · ${fmtDateTime(r.closedAt)}`}
            </Typography>
            {r.dispositionLabel && (
              <Alert severity="success">
                {r.dispositionLabel}
                {r.disposedQuantity ? ` (${fmtQty(r.disposedQuantity)} ${r.product.unit})` : ''}
                {r.closeNote ? `: ${r.closeNote}` : ''}
              </Alert>
            )}
            <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, 1fr)' } }}>
              <StatTile size="md" label="Kapsanan depo" value={d.lots.length} />
              <StatTile size="md" label="Şube" value={d.branchCount} />
              <StatTile size="md" label="Kalan miktar" value={`${fmtQty(d.remaining)} ${r.product.unit}`} />
            </Box>
            <ResponsiveTable
              label="Geri çağrılan partiler"
              rows={d.lots}
              rowKey={(l) => l.id}
              card={(l) => ({
                label: `${l.branch.name} ${l.warehouse.name}`,
                title: `${l.branch.name} · ${l.warehouse.name}`,
                subtitle: l.transferred ? 'Transferle gitti' : undefined,
                amount: `${fmtQty(l.remaining)} ${r.product.unit}`,
                amountLabel: 'Kalan',
                tone: l.usedAfterRecall ? 'error' : undefined,
                fields: [
                  { label: 'Son kullanma', value: fmtDay(l.expiryDate) },
                  { label: 'Geri çağırmadan sonra çıkan', value: l.usedAfterRecall ? `${fmtQty(l.usedAfterRecall)} ${r.product.unit}` : '–' },
                ],
              })}
            >
            <TableContainer component={Card} variant="outlined">
              <Table size="small" aria-label="Geri çağrılan partiler">
                <TableHead>
                  <TableRow>
                    <TableCell>Şube / depo</TableCell>
                    <TableCell>Son kullanma</TableCell>
                    <TableCell align="right">Kalan</TableCell>
                    <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                      Geri çağırmadan sonra çıkan
                    </TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {d.lots.map((l) => (
                    <TableRow key={l.id}>
                      <TableCell>
                        {l.branch.name} · {l.warehouse.name}
                        {l.transferred && (
                          <Typography variant="caption" color="text.secondary" display="block">
                            Transferle gitti
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell>{fmtDay(l.expiryDate)}</TableCell>
                      <TableCell align="right" sx={numCell}>
                        {fmtQty(l.remaining)} {r.product.unit}
                      </TableCell>
                      <TableCell align="right" sx={{ ...numCell, display: { xs: 'none', sm: 'table-cell' }, color: l.usedAfterRecall ? 'error.main' : undefined }}>
                        {l.usedAfterRecall ? `${fmtQty(l.usedAfterRecall)} ${r.product.unit}` : '–'}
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
            <RecallCounts recallId={id} detail={d} />
            <RecallDocuments recallId={id} detail={d} />
            <PosBlocksSection blocks={d.posBlocks ?? []} />
            {d.menuItems.length > 0 && (
              <Box>
                <Typography variant="subtitle2">Bu malzemeyi kullanan reçeteler</Typography>
                <Typography variant="body2" color="text.secondary">
                  {d.menuItems.map((m) => m.name).join(', ')}. Partinin kullanılmadığından emin olmak için bu ürünlerin hazırlığını kontrol edin.
                </Typography>
              </Box>
            )}
            {r.status === 'OPEN' && !r.canClose && (
              <Alert severity="info">{r.openedByMe ? 'Geri çağırmayı siz açtınız; kapatmayı ikinci bir yetkili yapmalı (dört göz).' : 'Kapatmak için stok yönetimi yetkisi gerekir.'}</Alert>
            )}
            {r.status === 'OPEN' && r.canClose && closing && (
              <Box role="group" aria-label="Kapatma">
                <Typography variant="subtitle2">Kalan miktara ne yapıldı?</Typography>
                <RadioGroup value={disposition} onChange={(e) => setDisposition(e.target.value as RecallDisposition)}>
                  {DISPOSITION_OPTIONS.map((o) => (
                    <FormControlLabel
                      key={o.key}
                      value={o.key}
                      control={<Radio size="small" />}
                      label={
                        <span>
                          {o.label}
                          <Typography variant="caption" color="text.secondary" display="block">
                            {o.help}
                          </Typography>
                        </span>
                      }
                    />
                  ))}
                </RadioGroup>
                <TextField size="small" label="Not" value={note} onChange={(e) => setNote(e.target.value)} fullWidth sx={{ mt: 1 }} slotProps={{ htmlInput: { maxLength: 300 } }} />
                {countWarning && (
                  <Alert severity="warning" sx={{ mt: 1 }}>
                    {countWarning}
                  </Alert>
                )}
                {close.error && <ErrorAlert error={close.error} />}
              </Box>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Kapat</Button>
        {r?.status === 'OPEN' && r.canClose && !closing && (
          <Button variant="outlined" onClick={() => setClosing(true)}>
            Geri çağırmayı sonuçlandır
          </Button>
        )}
        {r?.status === 'OPEN' && r.canClose && closing && (
          <Button variant="contained" onClick={() => close.mutate({ disposition, note: note.trim() || null }, { onSuccess: (res) => setCloseWarning(res.warning ?? null) })} disabled={close.isPending}>
            Onayla ve kapat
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
        <TextField select size="small" label="Durum" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 170 }}>
          <MenuItem value="OPEN">Sürenler</MenuItem>
          <MenuItem value="CLOSED">Kapananlar</MenuItem>
          <MenuItem value="ALL">Tümü</MenuItem>
        </TextField>
        <Box sx={{ flex: 1 }} />
        {data?.canManage && scope.businessId && (
          <Button variant="contained" color="error" startIcon={<AddIcon />} onClick={() => setCreating(true)}>
            Geri çağırma başlat
          </Button>
        )}
      </Filters>
      {recalls.isPending ? (
        <Loading rows={3} />
      ) : recalls.isError ? (
        <ErrorAlert error={recalls.error} onRetry={() => recalls.refetch()} />
      ) : !data || data.items.length === 0 ? (
        <EmptyState
          title={status === 'OPEN' ? 'Süren geri çağırma yok' : 'Geri çağırma kaydı yok'}
          text="Tedarikçiden ya da resmî kurumdan uyarı gelirse veya iç kontrolde sorun bulunursa partiyi buradan geri çağırın."
        />
      ) : (
        <ResponsiveTable
          label="Geri çağırmalar"
          rows={data.items}
          rowKey={(r) => r.id}
          card={(r) => ({
            label: `${r.product.name} geri çağırması`,
            title: r.product.name,
            subtitle: `Parti ${r.lotNo} · ${r.lotCount} depo · ${r.sourceLabel}`,
            amount: r.remaining === null ? '–' : `${fmtQty(r.remaining)} ${r.product.unit}`,
            amountLabel: 'Kalan',
            badge: <Chip size="small" color={r.status === 'OPEN' ? 'error' : 'default'} label={r.status === 'OPEN' ? 'Sürüyor' : (r.dispositionLabel ?? 'Kapandı')} />,
            fields: [{ label: 'Açılış', value: `${fmtDateTime(r.openedAt)} · ${r.openedByName}` }],
            onOpen: () => setOpen(r.id),
          })}
        >
        <TableContainer component={Card}>
          <Table size="small" aria-label="Geri çağırmalar">
            <TableHead>
              <TableRow>
                <TableCell>Ürün / parti</TableCell>
                <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>Kaynak</TableCell>
                <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>Açılış</TableCell>
                <TableCell>Durum</TableCell>
                <TableCell align="right">Kalan</TableCell>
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
                      Parti {r.lotNo} · {r.lotCount} depo
                    </Typography>
                  </TableCell>
                  <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{r.sourceLabel}</TableCell>
                  <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                    {fmtDateTime(r.openedAt)}
                    <Typography variant="caption" color="text.secondary" display="block">
                      {r.openedByName}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Chip size="small" color={r.status === 'OPEN' ? 'error' : 'default'} label={r.status === 'OPEN' ? 'Sürüyor' : (r.dispositionLabel ?? 'Kapandı')} />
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
      <PageHeader title="Partiler ve geri çağırma" subtitle="Parti takipli ürünlerin son kullanma tarihleri, parti izi ve geri çağırmalar." />
      <Filters>
        <BusinessSelect scope={scope} />
        <BranchSelect branches={scope.branches} value={scope.branchId} onChange={scope.setBranchId} />
      </Filters>
      <Tabs data-tour="stok-parti-sekmeler" value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }} variant="scrollable" allowScrollButtonsMobile>
        <Tab value="partiler" label="Partiler" />
        <Tab value="geri-cagirma" label={recalls.data?.openCount ? `Geri çağırmalar (${recalls.data.openCount})` : 'Geri çağırmalar'} />
      </Tabs>
      {scope.list.isPending ? <Loading rows={3} /> : scope.list.isError ? <ErrorAlert error={scope.list.error} /> : tab === 'geri-cagirma' ? <RecallsTab scope={scope} /> : <LotsTab scope={scope} />}
    </>
  );
}
