/**
 * Satıştan stok düşümü (50. aşama): ayar (aç/kapa, stok yetmezse ne
 * olacağı, iadeler), kasadan gelen fişlerin düşüm durumu, reçetesiz satılan
 * ürünler ve geriye dönük düşüm. Geriye dönük düşüm önce önizlenir; yazmak
 * ayrıca onay ister.
 */
import { Alert, Box, Button, Card, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, MenuItem, Stack, Switch, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { SectionCard, StatTile, StatusBadge } from '../../../components/ui';
import { fmtDate, fmtDateTime } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { fmtQty } from '../../../lib/stock';
import {
  type BackfillResult,
  LINE_STATUS_LABEL,
  type SaleSettings,
  type SaleSync,
  type SaleSyncStatus,
  STOCK2_INVALIDATE,
  STOCK2_PATHS,
  SYNC_STATUS_LABEL,
  useSaleSettings,
  useSaleSyncs,
} from '../../../lib/stock2';
import { BranchSelect, BusinessSelect, DayField, Filters, numCell, Pager, RangeFields, SearchField, type StockScope, todayKey, usePage, useStockScope, useUrlParam, useUrlRange } from './common';

const TONE: Record<SaleSyncStatus, 'ahead' | 'behind' | 'critical' | 'info'> = { DEDUCTED: 'ahead', PARTIAL: 'behind', NO_RECIPE: 'critical', SKIPPED: 'info', REVERSED: 'info' };

function SettingsCard({ businessId, settings }: { businessId: string; settings: SaleSettings }) {
  const [draft, setDraft] = useState(settings);
  useEffect(() => setDraft(settings), [settings]);
  const save = useAccountMutation((api, body: Record<string, unknown>) => api.put<SaleSettings>('/stock/sale-deduction/settings', body), STOCK2_INVALIDATE);
  const dirty = draft.saleDeduction !== settings.saleDeduction || draft.allowNegative !== settings.allowNegative || draft.restockReturns !== settings.restockReturns || draft.deductSince !== settings.deductSince;
  const disabled = !settings.canManage;
  return (
    <SectionCard
      title="Düşüm ayarı"
      subtitle={settings.updatedByName && settings.updatedAt ? `Son değişiklik: ${settings.updatedByName}, ${fmtDateTime(settings.updatedAt)}` : undefined}
      action={
        settings.canManage && (
          <Button
            variant="contained"
            size="small"
            disabled={!dirty || save.isPending}
            onClick={() => save.mutate({ businessId, saleDeduction: draft.saleDeduction, allowNegative: draft.allowNegative, restockReturns: draft.restockReturns, ...(draft.deductSince ? { deductSince: draft.deductSince } : {}) })}
          >
            Ayarı kaydet
          </Button>
        )
      }
    >
      <Stack spacing={1}>
        <FormControlLabel
          control={<Switch checked={draft.saleDeduction} disabled={disabled} onChange={(e) => setDraft({ ...draft, saleDeduction: e.target.checked })} />}
          label="Kasadan gelen satışları reçeteyle stoktan düş"
        />
        <FormControlLabel
          control={<Checkbox checked={draft.allowNegative} disabled={disabled || !draft.saleDeduction} onChange={(e) => setDraft({ ...draft, allowNegative: e.target.checked })} />}
          label="Stok yetmese de düş (bakiye eksiye düşer, sayımla düzeltilir)"
        />
        <FormControlLabel
          control={<Checkbox checked={draft.restockReturns} disabled={disabled || !draft.saleDeduction} onChange={(e) => setDraft({ ...draft, restockReturns: e.target.checked })} />}
          label="İade fişlerinde malzemeyi stoğa geri yaz"
        />
        {draft.saleDeduction && (
          <Box sx={{ maxWidth: 260 }}>
            <DayField label="Düşüm başlangıcı" value={draft.deductSince ?? ''} onChange={(v) => setDraft({ ...draft, deductSince: v || null })} max={todayKey()} disabled={disabled} fullWidth />
          </Box>
        )}
        <Typography variant="body2" color="text.secondary">
          Başlangıç gününden önceki fişler kendiliğinden düşülmez; geriye dönük düşümle işlenir. Aynı fiş yeniden gelirse ikinci kez düşülmez, yalnızca değişen kısmı yazılır; iptal edilen fişin düşümü geri alınır.
        </Typography>
        {!settings.canManage && <Alert severity="info">Ayarı işletmenin tamamında stok tanımı yetkisi olan kişi değiştirir.</Alert>}
        <ErrorAlert error={save.error} />
      </Stack>
    </SectionCard>
  );
}

function BackfillDialog({ scope, onClose }: { scope: StockScope; onClose(): void }) {
  const today = todayKey();
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [recompute, setRecompute] = useState(false);
  const [preview, setPreview] = useState<BackfillResult | null>(null);
  const [result, setResult] = useState<BackfillResult | null>(null);
  const run = useAccountMutation((api, dryRun: boolean) => api.post<BackfillResult>('/stock/sale-deduction/backfill', { businessId: scope.businessId, branchId: scope.branchId || undefined, from, to, dryRun, recompute }), STOCK2_INVALIDATE);
  const change = (fn: () => void) => {
    fn();
    setPreview(null);
  };
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Geriye dönük düşüm</DialogTitle>
      <DialogContent>
        {result?.result ? (
          <Alert severity="success">
            {result.saleCount} fiş işlendi: {result.result.deducted} fiş düşüldü, {result.result.partial} fiş kısmen düşüldü, {result.result.noRecipe} fiş reçetesiz, {result.result.reversed} fiş geri alındı.
            {result.orphanCount ? ` Silinmiş ${result.orphanCount} fişin düşümü geri alındı.` : ''}
          </Alert>
        ) : (
          <Stack spacing={2} sx={{ mt: 0.5 }}>
            <Typography variant="body2" color="text.secondary">
              Seçilen aralıktaki fişler reçeteyle yeniden uzlaştırılır: düşülmemiş fiş düşülür, değişen fişin farkı yazılır. Bir seferde en çok 92 gün işlenir.
              {scope.branchId ? ' Yalnızca seçili şube işlenir.' : ''}
            </Typography>
            <Stack direction="row" spacing={1.5}>
              <DayField label="Başlangıç" value={from} onChange={(v) => change(() => setFrom(v))} max={to} required fullWidth />
              <DayField label="Bitiş" value={to} onChange={(v) => change(() => setTo(v))} max={today} min={from} required fullWidth />
            </Stack>
            <FormControlLabel control={<Checkbox checked={recompute} onChange={(e) => change(() => setRecompute(e.target.checked))} />} label="Düşülmüş fişleri de reçetenin bugünkü haliyle yeniden hesapla" />
            {preview && (
              <Alert severity="info">
                Aralıkta {preview.saleCount} fiş var; {preview.syncedCount} fiş daha önce işlenmiş, {preview.pendingCount} fiş ilk kez işlenecek.
                {preview.orphanCount ? ` Silinmiş ${preview.orphanCount} fişin düşümü geri alınacak.` : ''} Stok hareketleri bu fişlerin gününe yazılır.
              </Alert>
            )}
            <ErrorAlert error={run.error} />
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{result ? 'Kapat' : 'Vazgeç'}</Button>
        {!result &&
          (preview ? (
            <Button variant="contained" disabled={run.isPending || preview.saleCount === 0} onClick={() => run.mutate(false, { onSuccess: setResult })}>
              {preview.saleCount} fişi işle
            </Button>
          ) : (
            <Button variant="contained" disabled={run.isPending || !from || !to || from > to} onClick={() => run.mutate(true, { onSuccess: setPreview })}>
              Önizle
            </Button>
          ))}
      </DialogActions>
    </Dialog>
  );
}

function SyncDialog({ sync, onClose }: { sync: SaleSync; onClose(): void }) {
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Fiş {sync.receiptNo ?? ''}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {fmtDate(sync.businessDate)} · {sync.branchName} · Son işlem {fmtDateTime(sync.syncedAt)}
        </Typography>
        <Table size="small" aria-label="Fiş satırları">
          <TableHead>
            <TableRow>
              <TableCell>Ürün</TableCell>
              <TableCell align="right">Adet</TableCell>
              <TableCell>Durum</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {sync.lines.map((l, i) => (
              <TableRow key={`${l.key}-${i}`}>
                <TableCell>{l.name}</TableCell>
                <TableCell align="right" sx={numCell}>
                  {l.key ? fmtQty(l.quantity) : ''}
                </TableCell>
                <TableCell>{LINE_STATUS_LABEL[l.status]}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Kapat</Button>
      </DialogActions>
    </Dialog>
  );
}

export function StockSaleDeductionPage() {
  const scope = useStockScope();
  const { range, setRange, error: rangeError, today } = useUrlRange('week');
  const [status, setStatus] = useUrlParam('durum');
  const [q, setQ] = useUrlParam('ara');
  const [page, setPage] = usePage();
  const [backfill, setBackfill] = useState(false);
  const [open, setOpen] = useState<SaleSync | null>(null);
  const settings = useSaleSettings(scope.businessId);
  const list = useSaleSyncs({ businessId: scope.businessId, branchId: scope.branchId, status, q: q.trim(), from: range.from, to: range.to, page });
  const data = list.data;
  const by = data?.total.byStatus ?? {};
  return (
    <>
      <PageHeader
        title="Satıştan stok düşümü"
        subtitle="Kasadan gelen her fiş reçeteyle stoktan düşülür. Reçetesi olmayan ürünler aşağıda toplanır."
        action={
          data?.canBackfill &&
          settings.data?.saleDeduction && (
            <Button data-tour="stok-dusum-geriye" variant="outlined" onClick={() => setBackfill(true)}>
              Geriye dönük düşüm
            </Button>
          )
        }
      />
      <Filters>
        <BusinessSelect scope={scope} />
        <BranchSelect branches={scope.branches} value={scope.branchId} onChange={scope.setBranchId} allLabel="Bütün şubeler" />
        <TextField select size="small" label="Durum" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 170 }}>
          <MenuItem value="">Bütün fişler</MenuItem>
          {(Object.keys(SYNC_STATUS_LABEL) as SaleSyncStatus[]).map((k) => (
            <MenuItem key={k} value={k}>
              {SYNC_STATUS_LABEL[k]}
            </MenuItem>
          ))}
        </TextField>
        <SearchField value={q} onChange={setQ} placeholder="Fiş numarası" />
        <RangeFields range={range} onRange={setRange} today={today} />
      </Filters>
      <ErrorAlert error={settings.error ?? list.error ?? scope.list.error} />
      {rangeError && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {rangeError}
        </Alert>
      )}
      <Grid container spacing={2} sx={{ mb: 2 }}>
        <Grid data-tour="stok-dusum-ayar" size={{ xs: 12, md: 5 }}>{settings.data && scope.businessId ? <SettingsCard businessId={scope.businessId} settings={settings.data} /> : <Loading rows={2} />}</Grid>
        <Grid data-tour="stok-dusum-recetesiz" size={{ xs: 12, md: 7 }}>
          <SectionCard title="Reçetesiz satılan ürünler" subtitle="Seçili aralıkta stoktan düşülemeyen satırlar">
            {!data ? (
              <Loading rows={2} />
            ) : data.missing.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                Bu aralıkta reçetesiz satılan ürün yok.
              </Typography>
            ) : (
              <Stack spacing={0.75}>
                {data.missing.slice(0, 10).map((m) => (
                  <Stack key={m.key} direction="row" justifyContent="space-between" spacing={2}>
                    <Typography variant="body2">{m.name}</Typography>
                    <Typography variant="body2" sx={numCell}>
                      {fmtQty(m.quantity)} adet · {m.receipts} fiş
                    </Typography>
                  </Stack>
                ))}
                <Box>
                  <Button size="small" component={RouterLink} to={`${STOCK2_PATHS.recipes}?durum=missing`}>
                    Reçete yaz
                  </Button>
                </Box>
              </Stack>
            )}
          </SectionCard>
        </Grid>
      </Grid>
      {settings.data && !settings.data.saleDeduction && (
        <Alert severity="info" sx={{ mb: 2 }}>
          Satıştan düşüm kapalı: kasadan gelen satışlar stoğa dokunmaz.
        </Alert>
      )}
      {list.isPending && !rangeError && <Loading />}
      {data && (
        <>
          <Stack data-tour="stok-dusum-durumlar" direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mb: 1.5 }}>
            {(Object.keys(SYNC_STATUS_LABEL) as SaleSyncStatus[]).map((k) => (
              <Chip key={k} size="small" label={`${SYNC_STATUS_LABEL[k]}: ${by[k] ?? 0}`} variant={status === k ? 'filled' : 'outlined'} onClick={() => setStatus(status === k ? '' : k)} />
            ))}
          </Stack>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label="İşlenen fiş" value={data.total.receipts} />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label="Reçetesiz ürün" value={data.missing.length} />
            </Grid>
          </Grid>
          {data.items.length === 0 ? (
            <EmptyState title="Bu aralıkta işlenen fiş yok" text="Düşüm açıkken kasadan gelen fişler burada görünür." />
          ) : (
            <>
              <TableContainer component={Card}>
                <Table data-tour="stok-dusum-tablo" size="small" aria-label="Fiş düşümleri">
                  <TableHead>
                    <TableRow>
                      <TableCell>Gün</TableCell>
                      <TableCell>Fiş</TableCell>
                      <TableCell>Durum</TableCell>
                      <TableCell align="right">Reçetesiz</TableCell>
                      <TableCell align="right">Stok yetersiz</TableCell>
                      <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>Şube</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {data.items.map((s) => (
                      <TableRow key={s.id} hover sx={{ cursor: 'pointer' }} onClick={() => setOpen(s)}>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(s.businessDate)}</TableCell>
                        <TableCell>{s.receiptNo ?? '–'}</TableCell>
                        <TableCell>
                          <StatusBadge status={TONE[s.status]} label={SYNC_STATUS_LABEL[s.status]} />
                        </TableCell>
                        <TableCell align="right" sx={numCell}>
                          {s.missingCount || '–'}
                        </TableCell>
                        <TableCell align="right" sx={numCell}>
                          {s.insufficientCount || '–'}
                        </TableCell>
                        <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{s.branchName}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
              <Pager page={data.page} pageSize={data.pageSize} count={data.count} onPage={setPage} />
            </>
          )}
        </>
      )}
      {backfill && <BackfillDialog scope={scope} onClose={() => setBackfill(false)} />}
      {open && <SyncDialog sync={open} onClose={() => setOpen(null)} />}
    </>
  );
}
