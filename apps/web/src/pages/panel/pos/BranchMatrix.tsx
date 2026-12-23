/**
 * M23 ve M7 (üstünlük turu): şubeler arası fiyat ve satış durumu.
 *
 *  - BranchPriceMatrix: katalogda "Şube fiyatları" sekmesi; ürün × şube
 *    tablosu, varsayılandan sapma vurgusu, şubeler arası açıklık, süzgeçler.
 *    Dar ekranda ürün başına kart.
 *  - ItemBranchSummary: ürün kartında "şubelerde" özeti (hangi şubede
 *    kapalı, tükendi ya da farklı fiyatlı).
 */
import { Alert, Box, Chip, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useMemo, useState } from 'react';

import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { filterRowSx, SectionCard } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { fmtMoney } from '../../../lib/format';
import { type BranchMatrix, cellText, DEVIATION_ALERT_BP, deviationText, filterMatrix, MATRIX_FILTERS, type MatrixCell, type MatrixFilter } from '../../../lib/posMenuUstun';
import { useAccountQuery } from '../../../lib/queries';
import { t } from '../../../i18n';

function Cell({ c }: { c: MatrixCell }) {
  const ds = useDs();
  const alert = c.available && Math.abs(c.deviationBp ?? 0) >= DEVIATION_ALERT_BP;
  if (!c.available) return <Typography component="span" sx={{ color: ds.ink3, fontSize: 13 }}>{t('Kapalı|anahtar')}</Typography>;
  return (
    <Box component="span" sx={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-end' }}>
      <Typography component="span" sx={{ fontVariantNumeric: 'tabular-nums', fontWeight: c.override ? 700 : 400, color: alert ? ds.warn : undefined, textDecoration: c.soldOut ? 'line-through' : undefined }}>
        {fmtMoney(c.price)}
      </Typography>
      {(c.deviationBp || c.soldOut) && (
        <Typography component="span" sx={{ fontSize: 11, color: c.soldOut ? ds.crit : alert ? ds.warn : ds.ink3 }}>
          {[c.soldOut ? t('tükendi') : '', deviationText(c.deviationBp) ? t(deviationText(c.deviationBp)) : ''].filter(Boolean).join(' · ')}
        </Typography>
      )}
    </Box>
  );
}

export function BranchPriceMatrix({ businessId }: { businessId: string }) {
  const [filter, setFilter] = useState<MatrixFilter>('differs');
  const [query, setQuery] = useState('');
  const q = useAccountQuery<BranchMatrix>('pos-menu', `/pos/menu/branch-matrix?businessId=${businessId}`, !!businessId, ['branch-matrix', businessId]);
  const rows = useMemo(() => (q.data ? filterMatrix(q.data.items, filter, query) : []), [q.data, filter, query]);
  const branches = q.data?.branches ?? [];
  const nameOf = new Map(branches.map((b) => [b.id, b.name]));
  return (
    <SectionCard
      title={t('Şube fiyatları')}
      subtitle={t('Her ürünün şubelerdeki geçerli fiyatı ve satış durumu. Kalın fiyat şubeye özeldir; merkez fiyatından %{oran} ve fazla sapan fiyat vurgulanır. Üstü çizili: şubede tükendi.', { oran: DEVIATION_ALERT_BP / 100 })}
    >
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 1.5, ...filterRowSx }} alignItems={{ sm: 'center' }} flexWrap="wrap" useFlexGap>
        <TextField size="small" label={t('Ürün ara')} value={query} onChange={(e) => setQuery(e.target.value)} sx={{ minWidth: { sm: 240 } }} />
        <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap role="group" aria-label={t('Süzgeç')}>
          {MATRIX_FILTERS.map((f) => (
            <Chip key={f.value} label={t(f.label)} color={filter === f.value ? 'primary' : 'default'} variant={filter === f.value ? 'filled' : 'outlined'} onClick={() => setFilter(f.value)} aria-pressed={filter === f.value} />
          ))}
        </Stack>
      </Stack>
      {branches.length === 1 && <Alert severity="info" sx={{ mb: 1.5 }}>{t('Yönettiğiniz tek şube var; kıyas için birden çok şube gerekir.')}</Alert>}
      <ResponsiveTable
        label={t('Şube fiyatları')}
        rows={rows}
        rowKey={(r) => r.id}
        loading={q.isPending}
        error={q.error}
        onRetry={() => void q.refetch()}
        empty={filter === 'all' && !query ? t('Katalogda ürün yok.') : t('Bu süzgece uyan ürün yok; şubelerde fiyatlar aynı.')}
        card={(r) => ({
          title: r.name,
          subtitle: `${t('Merkez {fiyat}', { fiyat: fmtMoney(r.price) })}${r.spread ? t(' · açıklık {tutar} ({sapma})', { tutar: fmtMoney(r.spread), sapma: t(deviationText(r.spreadBp)) }) : ''}`,
          tone: r.cells.some((c) => c.available && Math.abs(c.deviationBp ?? 0) >= DEVIATION_ALERT_BP) ? 'warning' : undefined,
          fields: r.cells.map((c) => ({ label: nameOf.get(c.branchId) ?? t('Şube'), value: <Cell c={c} /> })),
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
              {rows.map((r) => (
                <TableRow key={r.id} hover>
                  <TableCell component="th" scope="row">
                    {r.name}
                    {!r.active && <Typography component="span" sx={{ fontSize: 12, ml: 0.75 }} color="text.secondary">{t('(satışta değil)')}</Typography>}
                  </TableCell>
                  <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{fmtMoney(r.price)}</TableCell>
                  {r.cells.map((c) => (
                    <TableCell key={c.branchId} align="right" aria-label={`${nameOf.get(c.branchId)}: ${c.available ? fmtMoney(c.price) + ', ' : ''}${t(cellText(c))}${c.deviationBp ? ', ' + t(deviationText(c.deviationBp)) : ''}`}>
                      <Cell c={c} />
                    </TableCell>
                  ))}
                  <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{r.spread ? `${fmtMoney(r.spread)} (${deviationText(r.spreadBp)})` : '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
      </ResponsiveTable>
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
