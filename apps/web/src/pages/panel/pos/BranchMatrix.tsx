/**
 * M23 ve M7 (üstünlük turu): şubeler arası fiyat ve satış durumu.
 *
 *  - BranchPriceMatrix: katalogda "Şube fiyatları" sekmesi; ürün × şube
 *    tablosu, varsayılandan sapma vurgusu, şubeler arası açıklık, süzgeçler.
 *    Dar ekranda ürün başına kart.
 *  - ItemBranchSummary: ürün kartında "şubelerde" özeti (hangi şubede
 *    kapalı, tükendi ya da farklı fiyatlı).
 */
import { Alert, Box, Button, Chip, Stack, Table, TableBody, TableCell, TableHead, TablePagination, TableRow, TextField, Typography } from '@mui/material';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { ApiError } from '../../../api/client';
import { ErrorAlert } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { filterRowSx, SectionCard } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { fmtMoney } from '../../../lib/format';
import { type BranchMatrix, cellText, DEVIATION_ALERT_BP, deviationText, filterMatrix, MATRIX_FILTERS, type MatrixCell, type MatrixFilter, type MatrixItem } from '../../../lib/posMenuUstun';
import { useAccountMutation, useAccountQuery } from '../../../lib/queries';
import { t } from '../../../i18n';
import { type CellDraft, cellKey, type Drafts, MATRIX_SAVE_MAX, matrixChanges } from './branchMatrixDrafts';
import { EditCell } from './BranchMatrixCell';

type AreaPrice = { name: string; price: number };

function Cell({ c, areas }: { c: MatrixCell; areas?: AreaPrice[] }) {
  const ds = useDs();
  const listed = c.listPrice != null;
  const alert = !listed && c.available && Math.abs(c.deviationBp ?? 0) >= DEVIATION_ALERT_BP;
  if (!c.available) return <Typography component="span" sx={{ color: ds.ink3, fontSize: 13 }}>{t('Kapalı|anahtar')}</Typography>;
  return (
    <Box component="span" sx={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-end' }}>
      <Typography component="span" sx={{ fontVariantNumeric: 'tabular-nums', fontWeight: c.override ? 700 : 400, color: alert ? ds.warn : undefined, textDecoration: c.soldOut ? 'line-through' : undefined }}>
        {fmtMoney(c.listPrice ?? c.price)}
      </Typography>
      {listed && (
        <Typography component="span" color="text.secondary" sx={{ fontSize: 12 }}>
          {t('fiyat listesinden')}
        </Typography>
      )}
      {(areas ?? []).map((a) => (
        <Typography key={a.name} component="span" color="text.secondary" sx={{ fontSize: 12 }}>
          {a.name}: {fmtMoney(a.price)}
        </Typography>
      ))}
      {((!listed && c.deviationBp) || c.soldOut) && (
        <Typography component="span" sx={{ fontSize: 11, color: c.soldOut ? ds.crit : alert ? ds.warn : ds.ink3 }}>
          {[c.soldOut ? t('tükendi') : '', !listed && deviationText(c.deviationBp) ? t(deviationText(c.deviationBp)) : ''].filter(Boolean).join(' · ')}
        </Typography>
      )}
    </Box>
  );
}

const PAGE = 25;

export function BranchPriceMatrix({ businessId, onDirty }: { businessId: string; onDirty?(dirty: boolean): void }) {
  const ds = useDs();
  const [editing, setEditing] = useState(false);
  const [drafts, setDrafts] = useState<Drafts>({});
  const [reason, setReason] = useState('');
  const [page, setPage] = useState(0);
  const [saved, setSaved] = useState<{ changed: number; drafted: number } | null>(null);
  const [filter, setFilter] = useState<MatrixFilter>('differs');
  const [query, setQuery] = useState('');
  const q = useAccountQuery<BranchMatrix>('pos-menu', `/pos/menu/branch-matrix?businessId=${businessId}&areas=1`, !!businessId, ['branch-matrix', businessId]);
  const rows = useMemo(() => (q.data ? filterMatrix(q.data.items, filter, query) : []), [q.data, filter, query]);
  const branches = q.data?.branches ?? [];
  const nameOf = new Map(branches.map((b) => [b.id, b.name]));
  const { cells, invalid } = useMemo(() => matrixChanges(q.data, drafts), [q.data, drafts]);
  const dirty = editing && (cells.length > 0 || invalid > 0);
  useEffect(() => {
    onDirty?.(dirty);
    return () => onDirty?.(false);
  }, [dirty, onDirty]);
  const change = useCallback((key: string, patch: CellDraft) => setDrafts((p) => ({ ...p, [key]: { ...p[key], ...patch } })), []);
  const save = useAccountMutation((api, body: object) => api.put<{ changed: number; drafted: number }>('/pos/menu/branch-matrix', body), ['pos-menu']);
  const stop = () => {
    setEditing(false);
    setDrafts({});
    setReason('');
    save.reset();
  };
  const submit = () =>
    save.mutate(
      { businessId, cells, ...(reason.trim() && { reason: reason.trim() }) },
      {
        onSuccess: (r) => {
          setSaved(r);
          stop();
        },
        // Başkası bu arada değiştirdi: yeni fiyatlar gelir, yazılanlar durur ve farkıyla görünür.
        onError: (e) => e instanceof ApiError && e.code === 'POS_MATRIX_STALE' && void q.refetch(),
      },
    );
  const last = Math.max(0, Math.ceil(rows.length / PAGE) - 1);
  const at = Math.min(page, last);
  // Düzenlemede her hücre bir yazı kutusudur; uzun katalog sayfa sayfa gelir.
  const shown = editing ? rows.slice(at * PAGE, (at + 1) * PAGE) : rows;
  const areasOf = (r: MatrixItem, branchId: string) => (r.areaPrices ?? []).flatMap((a) => { const area = q.data?.areas?.find((x) => x.id === a.areaId && x.branchId === branchId); return area ? [{ name: area.name, price: a.price }] : []; });
  const cell = (r: MatrixItem, c: MatrixCell) =>
    editing ? <EditCell c={c} id={cellKey(r.id, c.branchId)} center={r.price} label={`${r.name}, ${nameOf.get(c.branchId) ?? ''}`} draft={drafts[cellKey(r.id, c.branchId)]} disabled={save.isPending} onChange={change} /> : <Cell c={c} areas={areasOf(r, c.branchId)} />;
  return (
    <SectionCard
      title={t('Şube fiyatları')}
      subtitle={t('Her ürünün şubelerdeki geçerli fiyatı ve satış durumu. Kalın fiyat şubeye özeldir; merkez fiyatından %{oran} ve fazla sapan fiyat vurgulanır. Üstü çizili: şubede tükendi.', { oran: DEVIATION_ALERT_BP / 100 })}
      action={
        !editing &&
        !!q.data?.areas &&
        q.data.items.length > 0 && (
          <Button
            variant="outlined"
            sx={{ minHeight: 44 }}
            onClick={() => {
              setSaved(null);
              setFilter('all');
              setPage(0);
              setEditing(true);
            }}
          >
            {t('Fiyatları düzenle')}
          </Button>
        )
      }
    >
      {saved && (
        <Alert severity="success" sx={{ mb: 1.5 }} onClose={() => setSaved(null)}>
          {t('{n} hücre kaydedildi.', { n: saved.changed })}
          {saved.drafted > 0 && ` ${t('{n} fiyat taslağa yazıldı; fiyat versiyonu yayınlanınca geçer.', { n: saved.drafted })}`}
        </Alert>
      )}
      {editing && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {t('Boş bırakılan fiyat merkez fiyatına döner. Kapattığınız ürün o şubede satılmaz.')}
        </Typography>
      )}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 1.5, ...filterRowSx }} alignItems={{ sm: 'center' }} flexWrap="wrap" useFlexGap>
        <TextField size="small" label={t('Ürün ara')} value={query} onChange={(e) => { setQuery(e.target.value); setPage(0); }} sx={{ minWidth: { sm: 240 } }} />
        <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap role="group" aria-label={t('Süzgeç')}>
          {MATRIX_FILTERS.map((f) => (
            <Chip key={f.value} label={t(f.label)} color={filter === f.value ? 'primary' : 'default'} variant={filter === f.value ? 'filled' : 'outlined'} onClick={() => { setFilter(f.value); setPage(0); }} aria-pressed={filter === f.value} />
          ))}
        </Stack>
      </Stack>
      {branches.length === 1 && <Alert severity="info" sx={{ mb: 1.5 }}>{t('Yönettiğiniz tek şube var; kıyas için birden çok şube gerekir.')}</Alert>}
      <ResponsiveTable
        label={t('Şube fiyatları')}
        rows={shown}
        rowKey={(r) => r.id}
        loading={q.isPending}
        error={q.error}
        onRetry={() => void q.refetch()}
        empty={filter === 'all' && !query ? t('Katalogda ürün yok.') : t('Bu süzgece uyan ürün yok; şubelerde fiyatlar aynı.')}
        card={(r) => ({
          title: r.name,
          subtitle: `${t('Merkez {fiyat}', { fiyat: fmtMoney(r.price) })}${r.spread ? t(' · açıklık {tutar} ({sapma})', { tutar: fmtMoney(r.spread), sapma: t(deviationText(r.spreadBp)) }) : ''}`,
          tone: r.cells.some((c) => c.available && Math.abs(c.deviationBp ?? 0) >= DEVIATION_ALERT_BP) ? 'warning' : undefined,
          fields: r.cells.map((c) => ({ label: nameOf.get(c.branchId) ?? t('Şube'), value: cell(r, c) })),
        })}
      >
        <Box sx={{ overflowX: 'auto' }}>
          <Table size="small" aria-label={t('Ürün ve şube fiyat tablosu')}>
            <TableHead>
              <TableRow>
                <TableCell>{t('Ürün')}</TableCell>
                <TableCell align="right">{t('Merkez')}</TableCell>
                {branches.map((b) => (
                  <TableCell key={b.id} align="right">
                    {b.name}
                  </TableCell>
                ))}
                <TableCell align="right">{t('Açıklık')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {shown.map((r) => (
                <TableRow key={r.id} hover>
                  <TableCell component="th" scope="row">
                    {r.name}
                    {!r.active && <Typography component="span" sx={{ fontSize: 12, ml: 0.75 }} color="text.secondary">{t('(satışta değil)')}</Typography>}
                  </TableCell>
                  <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{fmtMoney(r.price)}</TableCell>
                  {r.cells.map((c) => (
                    <TableCell key={c.branchId} align="right" aria-label={editing ? undefined : `${nameOf.get(c.branchId)}: ${c.available ? fmtMoney(c.listPrice ?? c.price) + ', ' : ''}${t(cellText(c))}${c.deviationBp ? ', ' + t(deviationText(c.deviationBp)) : ''}`}>
                      {cell(r, c)}
                    </TableCell>
                  ))}
                  <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{r.spread ? `${fmtMoney(r.spread)} (${deviationText(r.spreadBp)})` : '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
      </ResponsiveTable>
      {editing && rows.length > PAGE && <TablePagination component="div" count={rows.length} page={at} rowsPerPage={PAGE} rowsPerPageOptions={[PAGE]} onPageChange={(_, p) => setPage(p)} />}
      {editing && (
        <Box role="group" aria-label={t('Değişiklikleri kaydet')} sx={{ position: 'sticky', bottom: 0, zIndex: 3, bgcolor: 'background.paper', borderTop: `1px solid ${ds.line}`, pt: 1.5, pb: 1, mt: 1 }}>
          {save.error instanceof ApiError && save.error.code === 'POS_MATRIX_STALE' ? (
            <Alert severity="warning" sx={{ mb: 1 }}>
              {t('Bazı fiyatlar siz düzenlerken değişti. Yeni fiyatlar kutuların altında yazar; kontrol edip yeniden kaydedin.')}
            </Alert>
          ) : (
            <ErrorAlert error={save.error} />
          )}
          <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" alignItems="center">
            <Typography role="status" sx={{ flex: '1 1 160px' }}>
              {invalid > 0 ? t('{n} fiyat okunamadı.', { n: invalid }) : t('{n} hücre değişti.', { n: cells.length })}
              {cells.length > MATRIX_SAVE_MAX && ` ${t('Bir kerede en çok {n} hücre kaydedilir.', { n: MATRIX_SAVE_MAX })}`}
            </Typography>
            <TextField size="small" label={t('Değişiklik nedeni')} value={reason} onChange={(e) => setReason(e.target.value)} disabled={save.isPending} sx={{ flex: '1 1 200px' }} slotProps={{ htmlInput: { maxLength: 200 } }} />
            <Button onClick={stop} disabled={save.isPending} sx={{ minHeight: 44 }}>
              {t('Vazgeç')}
            </Button>
            <Button variant="contained" onClick={submit} disabled={save.isPending || !cells.length || invalid > 0 || cells.length > MATRIX_SAVE_MAX} sx={{ minHeight: 44 }}>
              {t('Kaydet')}
            </Button>
          </Stack>
        </Box>
      )}
    </SectionCard>
  );
}

/** M7: ürün kartında şubelerdeki durum özeti. */
export function ItemBranchSummary({ businessId, itemId }: { businessId: string; itemId: string }) {
  const ds = useDs();
  const q = useAccountQuery<BranchMatrix>('pos-menu', `/pos/menu/branch-matrix?businessId=${businessId}&itemId=${itemId}`, !!businessId && !!itemId, ['branch-matrix', businessId, itemId]);
  const item = q.data?.items[0];
  if (q.isPending) return null;
  if (q.error || !item) return null;
  const names = new Map((q.data?.branches ?? []).map((b) => [b.id, b.name]));
  const same = !item.spread && !item.closedIn && !item.soldOutIn;
  return (
    <Box component="section" aria-labelledby={`ibs-${itemId}`} sx={{ border: `1px solid ${ds.line}`, borderRadius: 1.5, p: 1.5 }}>
      <Typography id={`ibs-${itemId}`} component="h3" sx={{ fontWeight: 700, mb: 0.5 }}>
        {t('Şubelerde')}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        {same
          ? t('{sube} şubede aynı fiyatla ({fiyat}) satışta.', { sube: item.cells.length, fiyat: fmtMoney(item.price) })
          : [item.overrides ? t('{sube} şubede özel fiyat', { sube: item.overrides }) : '', item.closedIn ? t('{sube} şubede satışa kapalı', { sube: item.closedIn }) : '', item.soldOutIn ? t('{sube} şubede tükendi', { sube: item.soldOutIn }) : '', item.spread ? t('açıklık {tutar}', { tutar: fmtMoney(item.spread) }) : ''].filter(Boolean).join(' · ')}
      </Typography>
      {!same && (
        <Box component="ul" aria-label={t('Şube durumları')} sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gap: 0.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
          {item.cells.map((c) => (
            <Stack key={c.branchId} component="li" direction="row" justifyContent="space-between" spacing={1} sx={{ fontSize: 14 }}>
              <span>{names.get(c.branchId)}</span>
              <Cell c={c} />
            </Stack>
          ))}
        </Box>
      )}
    </Box>
  );
}
