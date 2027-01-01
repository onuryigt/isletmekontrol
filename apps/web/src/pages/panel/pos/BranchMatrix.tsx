/**
 * M23 ve M7 (üstünlük turu): şubeler arası fiyat ve satış durumu.
 *
 *  - BranchPriceMatrix: katalogda "Şube fiyatları" sekmesi; ürün × şube
 *    tablosu, varsayılandan sapma vurgusu, şubeler arası açıklık, süzgeçler.
 *    Ayrı fiyat listesi olan bölümler şubelerinin yanında kendi sütunundadır.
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
import { type BranchMatrix, type MatrixArea, cellText, DEVIATION_ALERT_BP, deviationText, filterMatrix, MATRIX_FILTERS, type MatrixCell, type MatrixFilter, type MatrixItem } from '../../../lib/posMenuUstun';
import { type PriceListDetail, PRICE_LISTS_INVALIDATE, usePriceLists } from '../../../lib/posPriceLists';
import { useAccountMutation, useAccountQuery } from '../../../lib/queries';
import { t } from '../../../i18n';
import { branchListOf, type CellChange, type CellDraft, cellKey, type Drafts, type ListChange, listChanges, listKey, MATRIX_SAVE_MAX, matrixChanges } from './branchMatrixDrafts';
import { EditCell, ListPriceCell } from './BranchMatrixCell';

function Cell({ c }: { c: MatrixCell }) {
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
      {((!listed && c.deviationBp) || c.soldOut) && (
        <Typography component="span" sx={{ fontSize: 11, color: c.soldOut ? ds.crit : alert ? ds.warn : ds.ink3 }}>
          {[c.soldOut ? t('tükendi') : '', !listed && deviationText(c.deviationBp) ? t(deviationText(c.deviationBp)) : ''].filter(Boolean).join(' · ')}
        </Typography>
      )}
    </Box>
  );
}

/** Bölümün fiyatı; ayrı fiyatı yoksa şubede geçen fiyat soluk yazılır. */
function AreaCell({ price, c }: { price: number | undefined; c: MatrixCell | undefined }) {
  const ds = useDs();
  if (c && !c.available) return <Typography component="span" sx={{ color: ds.ink3, fontSize: 13 }}>{t('Kapalı|anahtar')}</Typography>;
  const base = c ? (c.listPrice ?? c.price) : null;
  return (
    <Typography component="span" sx={{ fontVariantNumeric: 'tabular-nums', fontWeight: price === undefined ? 400 : 700, color: price === undefined ? ds.ink3 : undefined }}>
      {price !== undefined ? fmtMoney(price) : base === null ? '—' : fmtMoney(base)}
    </Typography>
  );
}

/** Kaydetmeden hemen önce okunan liste fiyatı ekrandakinden farklı. */
class ListPriceStale extends Error {}
const isStale = (e: unknown) => e instanceof ListPriceStale || (e instanceof ApiError && (e.code === 'POS_MATRIX_STALE' || e.code === 'POS_PRICE_LIST_STALE'));
/** `PUT /pos-admin/price-lists/:id/prices` bir istekte en çok bu kadar satır alır. */
const LIST_SAVE_MAX = 2000;

const PAGE = 25;

interface Saved { changed: number; drafted: number; listed: number }

export function BranchPriceMatrix({ businessId, onDirty }: { businessId: string; onDirty?(dirty: boolean): void }) {
  const ds = useDs();
  const [editing, setEditing] = useState(false);
  const [drafts, setDrafts] = useState<Drafts>({});
  const [reason, setReason] = useState('');
  const [page, setPage] = useState(0);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [filter, setFilter] = useState<MatrixFilter>('differs');
  const [query, setQuery] = useState('');
  const q = useAccountQuery<BranchMatrix>('pos-menu', `/pos/menu/branch-matrix?businessId=${businessId}&areas=1`, !!businessId, ['branch-matrix', businessId]);
  const rows = useMemo(() => (q.data ? filterMatrix(q.data.items, filter, query) : []), [q.data, filter, query]);
  const branches = q.data?.branches ?? [];
  const nameOf = new Map(branches.map((b) => [b.id, b.name]));
  const { cells, invalid } = useMemo(() => matrixChanges(q.data, drafts), [q.data, drafts]);
  const listed = useMemo(() => listChanges(q.data, drafts), [q.data, drafts]);
  const bad = invalid + listed.invalid;
  const count = cells.length + listed.lists.reduce((n, l) => n + l.changes.length, 0);
  // Liste fiyatı işletmenin tamamında yetki ister; listenin geçtiği öteki yerler de buradan okunur.
  const priceLists = usePriceLists(editing && (q.data?.areas?.length || q.data?.lists?.length) ? businessId : undefined);
  const canLists = !!priceLists.data?.canEdit;
  const dirty = editing && (count > 0 || bad > 0);
  useEffect(() => {
    onDirty?.(dirty);
    return () => onDirty?.(false);
  }, [dirty, onDirty]);
  const change = useCallback((key: string, patch: CellDraft) => setDrafts((p) => ({ ...p, [key]: { ...p[key], ...patch } })), []);
  const drop = (list: boolean) => setDrafts((p) => Object.fromEntries(Object.entries(p).filter(([k]) => k.startsWith('list:') !== list)));
  const save = useAccountMutation(async (api, v: { cells: CellChange[]; lists: { listId: string; changes: ListChange[] }[]; reason: string }) => {
    const done: Saved = { changed: 0, drafted: 0, listed: 0 };
    // Başkasının yazdığı liste fiyatı ezilmesin diye hiçbir şey yazmadan önce yeniden okunur; yeni sunucu kayıtta da bakar (`was`).
    const takesWas = new Set<string>();
    for (const l of v.lists) {
      const list = await api.get<PriceListDetail>(`/pos-admin/price-lists/${l.listId}`);
      if (list.acceptsWas) takesWas.add(l.listId);
      const now = new Map(list.prices.map((p) => [p.target, p.price]));
      if (l.changes.some((c) => (now.get(`item:${c.itemId}`) ?? null) !== c.was)) throw new ListPriceStale();
    }
    try {
      if (v.cells.length) {
        Object.assign(done, await api.put<{ changed: number; drafted: number }>('/pos/menu/branch-matrix', { businessId, cells: v.cells, ...(v.reason && { reason: v.reason }) }));
        drop(false);
      }
      for (const l of v.lists) {
        for (let i = 0; i < l.changes.length; i += LIST_SAVE_MAX) {
          const part = l.changes.slice(i, i + LIST_SAVE_MAX);
          await api.put(`/pos-admin/price-lists/${l.listId}/prices`, { prices: part.map((c) => ({ target: `item:${c.itemId}`, price: c.price, ...(takesWas.has(l.listId) && { was: c.was }) })) });
          done.listed += part.length;
        }
      }
    } catch (e) {
      // Yarıda kalan kayıtta yazılanlar söylenir, kalanlar kutularda durur.
      if (done.changed + done.listed) setSaved(done);
      throw e;
    }
    return done;
  }, PRICE_LISTS_INVALIDATE);
  const stop = () => {
    setEditing(false);
    setDrafts({});
    setReason('');
    save.reset();
  };
  const submit = () => {
    setSaved(null);
    save.mutate(
      { cells, lists: listed.lists, reason: reason.trim() },
      {
        onSuccess: (r) => {
          setSaved(r);
          stop();
        },
        // Başkası bu arada değiştirdi ya da kayıt yarıda kaldı: güncel fiyatlar gelir, yazılanlar durur ve farkıyla görünür.
        onError: () => void q.refetch(),
      },
    );
  };
  const last = Math.max(0, Math.ceil(rows.length / PAGE) - 1);
  const at = Math.min(page, last);
  // Düzenlemede her hücre bir yazı kutusudur; uzun katalog sayfa sayfa gelir.
  const shown = editing ? rows.slice(at * PAGE, (at + 1) * PAGE) : rows;
  const areas = q.data?.areas ?? [];
  // Bölüm sütunu, şubesinin hemen yanında durur.
  const columns = branches.flatMap((b) => [{ branch: b, area: undefined as MatrixArea | undefined }, ...areas.filter((a) => a.branchId === b.id).map((area) => ({ branch: b, area: area as MatrixArea | undefined }))]);
  const nameAt = (branchId: string, area?: MatrixArea) => [nameOf.get(branchId), area?.name].filter(Boolean).join(' · ');
  const cellAt = (r: MatrixItem, branchId: string) => r.cells.find((c) => c.branchId === branchId);
  const areaPrice = (r: MatrixItem, a: MatrixArea) => r.areaPrices?.find((p) => p.areaId === a.id)?.price;
  const cell = (r: MatrixItem, branchId: string, area?: MatrixArea) => {
    const c = cellAt(r, branchId);
    const label = `${r.name}, ${nameAt(branchId, area)}`;
    if (area) {
      if (!editing || !canLists || area.currency) return <AreaCell price={areaPrice(r, area)} c={c} />;
      const key = listKey(area.listId, r.id);
      return <ListPriceCell id={key} own={areaPrice(r, area) ?? null} base={c ? (c.listPrice ?? c.price) : r.price} label={label} text={drafts[key]?.price} disabled={save.isPending} onChange={change} />;
    }
    if (!c) return '—';
    if (!editing) return <Cell c={c} />;
    const listId = canLists && c.listPrice != null ? branchListOf(q.data, branchId) : undefined;
    const key = listId && listKey(listId, r.id);
    return <EditCell c={c} id={cellKey(r.id, branchId)} center={r.price} label={label} draft={drafts[cellKey(r.id, branchId)]} disabled={save.isPending} onChange={change} listId={key} listText={key ? drafts[key]?.price : undefined} />;
  };
  const spoken = (r: MatrixItem, branchId: string, area?: MatrixArea) => {
    const c = cellAt(r, branchId);
    if (!c) return undefined;
    if (area) {
      const price = areaPrice(r, area);
      return `${nameAt(branchId, area)}: ${c.available ? `${fmtMoney(price ?? c.listPrice ?? c.price)}, ${price === undefined ? t('şube fiyatı') : t('bölüme özel fiyat')}` : t('satışa kapalı')}`;
    }
    return `${nameOf.get(branchId)}: ${c.available ? fmtMoney(c.listPrice ?? c.price) + ', ' : ''}${t(cellText(c))}${c.deviationBp ? ', ' + t(deviationText(c.deviationBp)) : ''}`;
  };
  /** Değişen listeler ve geçtikleri bütün yerler; kaydetmeden önce gösterilir. */
  const affected = listed.lists.map((l) => {
    const row = priceLists.data?.lists.find((x) => x.id === l.listId);
    const branchIds = q.data?.lists?.find((x) => x.id === l.listId)?.branchIds ?? [];
    const places = [...branchIds.map((id) => nameOf.get(id) ?? ''), ...areas.filter((a) => a.listId === l.listId).map((a) => nameAt(a.branchId, a)), ...(row?.orderTypes ?? [])].filter(Boolean);
    return { id: l.listId, name: row?.name ?? '', n: l.changes.length, places };
  });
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
          {(saved.changed > 0 || !saved.listed) && t('{n} hücre kaydedildi.', { n: saved.changed })}
          {saved.listed > 0 && ` ${t('{n} liste fiyatı kaydedildi; hemen geçer.', { n: saved.listed })}`}
          {saved.drafted > 0 && ` ${t('{n} fiyat taslağa yazıldı; fiyat versiyonu yayınlanınca geçer.', { n: saved.drafted })}`}
        </Alert>
      )}
      {editing && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {t('Boş bırakılan fiyat merkez fiyatına döner. Kapattığınız ürün o şubede satılmaz.')}
          {canLists && areas.length > 0 && ` ${t('Bölüm sütununda boş bırakılan ürün, şubenin fiyatıyla satılır.')}`}
        </Typography>
      )}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 1.5, ...filterRowSx }} alignItems={{ sm: 'center' }} flexWrap="wrap" useFlexGap>
        <TextField size="small" label={t('Ürün ara')} value={query} onChange={(e) => { setQuery(e.target.value); setPage(0); }} sx={{ minWidth: { sm: 240 } }} />
        <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap role="group" aria-label={t('Süzgeç')}>
          {MATRIX_FILTERS.filter((f) => f.value !== 'area' || areas.length > 0).map((f) => (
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
          fields: columns.map(({ branch, area }) => ({ label: nameAt(branch.id, area) || t('Şube'), value: cell(r, branch.id, area) })),
        })}
      >
        <Box sx={{ overflowX: 'auto' }}>
          <Table size="small" aria-label={t('Ürün ve şube fiyat tablosu')}>
            <TableHead>
              <TableRow>
                <TableCell>{t('Ürün')}</TableCell>
                <TableCell align="right">{t('Merkez')}</TableCell>
                {columns.map(({ branch, area }) => (
                  <TableCell key={area?.id ?? branch.id} align="right">
                    {area ? area.name : branch.name}
                    {area && (
                      <Typography component="span" color="text.secondary" sx={{ display: 'block', fontSize: 12 }}>
                        {[branch.name, area.revenueCenter && area.revenueCenter.name !== area.name ? area.revenueCenter.name : ''].filter(Boolean).join(' · ')}
                      </Typography>
                    )}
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
                  {columns.map(({ branch, area }) => (
                    <TableCell key={area?.id ?? branch.id} align="right" aria-label={editing ? undefined : spoken(r, branch.id, area)}>
                      {cell(r, branch.id, area)}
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
          {affected.length > 0 && (
            <Box component="ul" aria-label={t('Değişecek fiyat listeleri')} sx={{ m: 0, mb: 1, p: 0, listStyle: 'none', maxHeight: 96, overflowY: 'auto' }}>
              {affected.map((l) => (
                <Typography key={l.id} component="li" variant="body2" color="text.secondary">
                  {t('"{ad}" listesinde {n} fiyat değişir. Geçerli olduğu yer: {yer}. Kaydedince hemen geçer; fiyat taslağına girmez.', { ad: l.name, n: l.n, yer: l.places.join(', ') })}
                </Typography>
              ))}
            </Box>
          )}
          {isStale(save.error) ? (
            <Alert severity="warning" sx={{ mb: 1 }}>
              {t('Bazı fiyatlar siz düzenlerken değişti. Yeni fiyatlar kutuların altında yazar; kontrol edip yeniden kaydedin.')}
            </Alert>
          ) : (
            <ErrorAlert error={save.error} />
          )}
          <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" alignItems="center">
            <Typography role="status" sx={{ flex: '1 1 160px' }}>
              {bad > 0 ? t('{n} fiyat okunamadı.', { n: bad }) : t('{n} hücre değişti.', { n: count })}
              {cells.length > MATRIX_SAVE_MAX && ` ${t('Bir kerede en çok {n} hücre kaydedilir.', { n: MATRIX_SAVE_MAX })}`}
            </Typography>
            <TextField size="small" label={t('Değişiklik nedeni')} value={reason} onChange={(e) => setReason(e.target.value)} disabled={save.isPending} sx={{ flex: '1 1 200px' }} slotProps={{ htmlInput: { maxLength: 200 } }} />
            <Button onClick={stop} disabled={save.isPending} sx={{ minHeight: 44 }}>
              {t('Vazgeç')}
            </Button>
            <Button variant="contained" onClick={submit} disabled={save.isPending || !count || bad > 0 || cells.length > MATRIX_SAVE_MAX} sx={{ minHeight: 44 }}>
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
