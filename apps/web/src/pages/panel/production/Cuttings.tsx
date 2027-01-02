/**
 * Parçalama: bütün et, karkas ya da bütün balık bir depodan düşer, parçaları
 * depoya girer. Kayıt listesi, ayrıntı ve geri alma, ürün başına verim.
 */
import AddIcon from '@mui/icons-material/Add';
import { Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Link, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { StatTile } from '../../../components/ui';
import { t, tx } from '../../../i18n';
import { fmtDate, fmtDateTime, fmtMoney, fmtPct } from '../../../lib/format';
import { type Cutting, type CuttingYield, PRODUCTION_INVALIDATE, useCutting, useCuttings, useCuttingYields } from '../../../lib/production';
import { useAccountMutation } from '../../../lib/queries';
import { fmtQty, useProductLookup } from '../../../lib/stock';
import { type Column, ResponsiveTable } from '../purchasing/parts';
import { Filters, Pager, ProductPicker, RangeFields, ReasonDialog, type StockScope, todayKey, usePage, useUrlParam } from '../stock/common';
import { CuttingShortfalls } from './CuttingShortfalls';
import { NewCuttingDialog } from './NewCutting';

const pct = (n: number | null) => (n === null ? '–' : fmtPct(n, 2));
const wasteText = (c: Cutting) => (c.waste ? `${fmtQty(c.waste.quantity)} ${c.waste.unit} (${pct(c.waste.percent)})` : t('Hesaplanamaz'));

export function CuttingsTab({ scope }: { scope: StockScope }) {
  const [view, setView] = useUrlParam('gorunum');
  const [from, setFrom] = useUrlParam('bas');
  const [to, setTo] = useUrlParam('bit');
  const [status, setStatus] = useUrlParam('durum');
  const [productId, setProductId] = useUrlParam('urun');
  const [open, setOpen] = useUrlParam('parcalama');
  const [page, setPage] = usePage();
  const [creating, setCreating] = useState(false);
  const yields = view === 'verim';
  const filter = { businessId: scope.businessId, branchId: scope.branchId || undefined, productId: productId || undefined, from: from || undefined, to: to || undefined };
  const list = useCuttings({ ...filter, status: status || undefined, page });
  const rates = useCuttingYields(filter, yields);
  const lookup = useProductLookup(scope.businessId);
  const q = yields ? rates : list;
  const data = list.data;
  const range = { from: from || q.data?.from || '', to: to || q.data?.to || '' };
  const reset = (fn: () => void) => () => {
    setPage(1);
    fn();
  };
  const newButton = data?.canCreate ? (
    <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating(true)}>
      {t('Yeni parçalama')}
    </Button>
  ) : undefined;

  const columns: Column<Cutting>[] = [
    {
      id: 'no',
      header: tx('Kayıt|parçalama'),
      primary: true,
      cell: (c) => (
        <Link component="button" type="button" underline="hover" onClick={() => setOpen(c.id)} aria-label={t('Parçalama #{no} ayrıntısı', { no: c.no })} sx={{ textAlign: 'start', minHeight: { xs: 44, sm: 'auto' } }}>
          #{c.no} · {c.product.name}
        </Link>
      ),
    },
    { id: 'status', header: tx('Durum'), primary: true, cell: (c) => <Chip size="small" variant="outlined" color={c.status === 'DONE' ? 'success' : 'error'} label={c.status === 'DONE' ? t('Kaydedildi') : t('Geri alındı')} /> },
    { id: 'day', header: tx('Tarih'), cell: (c) => fmtDate(c.businessDate) },
    { id: 'qty', header: tx('Parçalanan'), align: 'right', cell: (c) => `${fmtQty(c.quantity)} ${c.unit}` },
    { id: 'pieces', header: tx('Parçalar'), cell: (c) => c.lines.map((l) => `${l.product.name} ${fmtQty(l.quantity)} ${l.unit}`).join(' · ') },
    { id: 'waste', header: tx('Fire'), align: 'right', cell: wasteText },
    { id: 'wh', header: tx('Depo'), cell: (c) => `${c.branch.name} · ${c.sourceWarehouse.name}` },
  ];
  const yieldColumns: Column<CuttingYield>[] = [
    { id: 'name', header: tx('Ürün'), primary: true, cell: (y) => y.product.name },
    { id: 'count', header: tx('Kayıt sayısı'), align: 'right', cell: (y) => y.cuttings },
    { id: 'waste', header: tx('Ortalama fire'), align: 'right', cell: (y) => pct(y.wastePercent) },
    { id: 'pieces', header: tx('Genelde çıkan'), cell: (y) => y.pieces.map((p) => `${p.product.name} ${p.yieldPercent === null ? t('(oran hesaplanamaz)') : fmtPct(p.yieldPercent)}`).join(' · ') },
  ];

  return (
    <>
      <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap" role="group" aria-label={t('Görünüm')} sx={{ mb: 1.5 }}>
        {[
          { key: '', label: t('Kayıtlar') },
          { key: 'verim', label: t('Verim') },
        ].map((v) => (
          <Chip key={v.key} label={v.label} clickable color={view === v.key ? 'primary' : 'default'} variant={view === v.key ? 'filled' : 'outlined'} aria-pressed={view === v.key} onClick={() => setView(v.key)} />
        ))}
      </Stack>
      <Filters>
        <ProductPicker products={lookup.data?.items ?? []} value={productId} onChange={(p) => reset(() => setProductId(p?.id ?? ''))()} label={t('Parçalanan ürün')} sx={{ minWidth: 220 }} />
        {!yields && (
          <TextField select size="small" label={t('Durum')} value={status} onChange={(e) => reset(() => setStatus(e.target.value))()} sx={{ minWidth: 150 }}>
            <MenuItem value="">{t('Tümü')}</MenuItem>
            <MenuItem value="DONE">{t('Kaydedildi')}</MenuItem>
            <MenuItem value="REVERSED">{t('Geri alındı')}</MenuItem>
          </TextField>
        )}
        <RangeFields
          range={range}
          today={todayKey()}
          onRange={(r) => {
            setPage(1);
            setFrom(r.from);
            setTo(r.to);
          }}
        />
        <Box sx={{ flex: 1 }} />
        {newButton}
      </Filters>
      {yields && <CuttingShortfalls filter={filter} onOpen={setOpen} />}
      {q.isPending ? (
        <Loading rows={4} />
      ) : q.isError ? (
        <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
      ) : yields ? (
        !rates.data?.items.length ? (
          <EmptyState title={t('Bu aralıkta parçalama yok')} text={t('Parçalama kaydettikçe her üründen genelde ne kadar parça ve fire çıktığı burada görünür.')} />
        ) : (
          <ResponsiveTable label={t('Parçalama verimi')} rows={rates.data.items} columns={yieldColumns} rowKey={(y) => y.product.id} />
        )
      ) : !data?.items.length ? (
        <EmptyState title={status || productId || from || to ? t('Bu süzgece uyan parçalama yok') : t('Son 31 günde parçalama yok')} text={t('Bütün et, karkas ya da bütün balığı parçalara ayırınca burada kaydedin: ürün depodan düşer, parçaları depoya girer. Reçete gerekmez.')} action={newButton} />
      ) : (
        <>
          <ResponsiveTable label={t('Parçalama kayıtları')} rows={data.items} columns={columns} rowKey={(c) => c.id} />
          <Pager page={data.page} pageSize={data.pageSize} count={data.total} onPage={setPage} />
        </>
      )}
      {creating && scope.businessId && (
        <NewCuttingDialog
          scope={scope}
          businessId={scope.businessId}
          onClose={(id) => {
            setCreating(false);
            if (id) setOpen(id);
          }}
        />
      )}
      {open && <CuttingDialog id={open} onClose={() => setOpen('')} />}
    </>
  );
}

export function CuttingDialog({ id, onClose }: { id: string; onClose(): void }) {
  const q = useCutting(id);
  const [reversing, setReversing] = useState(false);
  const reverse = useAccountMutation((api, reason: string) => api.post<Cutting>(`/production/cuttings/${id}/reverse`, { reason }), PRODUCTION_INVALIDATE);
  const c = q.data;
  const columns: Column<Cutting['lines'][number]>[] = [
    { id: 'name', header: tx('Parça'), primary: true, cell: (l) => l.product.name },
    { id: 'qty', header: tx('Miktar'), align: 'right', cell: (l) => `${fmtQty(l.quantity)} ${l.unit}` },
    { id: 'yield', header: tx('Verim'), align: 'right', cell: (l) => pct(l.yieldPercent) },
    ...(c && c.lines.some((l) => l.costShareBp !== null) ? [{ id: 'share', header: tx('Maliyet payı'), align: 'right' as const, cell: (l: Cutting['lines'][number]) => (l.costShareBp === null ? '–' : fmtPct(l.costShareBp / 100, 2)) }] : []),
    ...(c && !c.costHidden ? [{ id: 'cost', header: tx('Maliyet'), align: 'right' as const, cell: (l: Cutting['lines'][number]) => (l.cost === null ? '–' : fmtMoney(l.cost)) }] : []),
    ...(c && c.lines.some((l) => l.lotNo) ? [{ id: 'lot', header: tx('Parti no'), cell: (l: Cutting['lines'][number]) => l.lotNo ?? '–' }] : []),
  ];
  return (
    <Dialog open onClose={reverse.isPending ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>{c ? t('Parçalama #{no}', { no: c.no }) : t('Parçalama')}</DialogTitle>
      <DialogContent>
        {q.isPending ? (
          <Loading rows={3} />
        ) : q.isError || !c ? (
          <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
        ) : (
          <Stack spacing={2}>
            <Typography variant="subtitle1" sx={{ overflowWrap: 'anywhere' }}>{c.product.name}</Typography>
            <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr 1fr', sm: `repeat(${c.costHidden ? 2 : 3}, 1fr)` } }}>
              <StatTile size="md" label={t('Parçalanan')} value={`${fmtQty(c.quantity)} ${c.unit}`} note={fmtDate(c.businessDate)} />
              <StatTile size="md" label={t('Fire')} value={c.waste ? `${fmtQty(c.waste.quantity)} ${c.waste.unit}` : '–'} note={c.waste ? pct(c.waste.percent) : t('Adetle sayılan üründe hesaplanmaz')} />
              {!c.costHidden && <StatTile size="md" label={t('Maliyet')} value={c.totalCost === null ? '–' : fmtMoney(c.totalCost)} note={c.costIncomplete ? t('Ürünün alış fiyatı bilinmiyor; parçaların fiyatı değişmedi.') : undefined} />}
            </Box>
            {c.reversed && <Alert severity="error">{t('{kisi} {zaman} günü geri aldı: {sebep}', { kisi: c.reversed.byName ?? '–', zaman: fmtDateTime(c.reversed.at), sebep: c.reversed.reason ?? '' })}</Alert>}
            <ResponsiveTable label={t('Çıkan parçalar')} rows={c.lines} columns={columns} rowKey={(l) => l.product.id} />
            <Typography variant="body2" color="text.secondary">
              {t('Çıkan depo: {depo}', { depo: `${c.branch.name} · ${c.sourceWarehouse.name}` })}
              {' · '}
              {t('Giren depo: {depo}', { depo: `${c.outputBranch.name} · ${c.outputWarehouse.name}` })}
              {' · '}
              {t('{kisi} kaydetti, {zaman}', { kisi: c.createdByName ?? '–', zaman: fmtDateTime(c.createdAt) })}
            </Typography>
            {c.note && <Typography variant="body2">{t('Not: {not}', { not: c.note })}</Typography>}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        {c?.canReverse && (
          <Button color="error" onClick={() => setReversing(true)}>
            {t('Parçalamayı geri al')}
          </Button>
        )}
        <Button onClick={onClose} disabled={reverse.isPending}>{t('Kapat')}</Button>
      </DialogActions>
      {reversing && c && (
        <ReasonDialog
          title={t('Parçalama #{no} geri alınsın mı?', { no: c.no })}
          text={t('Ürün depoya döner, parçalar depodan düşer. Parçalardan biri kullanılmışsa geri alınamaz. Parçalara yazılmış son alış fiyatı geri dönmez.')}
          confirmLabel={t('Geri al|kayıt')}
          busy={reverse.isPending}
          error={reverse.error}
          onClose={() => {
            reverse.reset();
            setReversing(false);
          }}
          onConfirm={(reason) => reverse.mutate(reason, { onSuccess: () => setReversing(false) })}
        />
      )}
    </Dialog>
  );
}
