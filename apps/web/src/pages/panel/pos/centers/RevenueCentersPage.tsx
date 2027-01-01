/** Gelir merkezleri: bar, bahçe gibi satış yerleri; hangi salon bölümü ve cihaz hangi merkeze yazılır. */
import AddIcon from '@mui/icons-material/Add';
import { Alert, Box, Button, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { ApiError } from '../../../../api/client';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../../components/common';
import { ResponsiveTable } from '../../../../components/ResponsiveTable';
import { SectionCard } from '../../../../components/ui';
import { t } from '../../../../i18n';
import { fmtPct } from '../../../../lib/format';
import { can } from '../../../../lib/permissions';
import { usePosFloorPlan, usePosTerminals } from '../../../../lib/posPanel';
import { useAccountMutation } from '../../../../lib/queries';
import { centerCategoryName, centerRuleList, REVENUE_CENTERS_INVALIDATE, type RevenueCenter, useRevenueCenters } from '../../../../lib/revenueCenters';
import { useAccess } from '../../../../lib/session';
import { BranchPicker, NoUnits, usePosBranch } from '../common';
import { RevenueCenterDialog } from './RevenueCenterDialog';

const names = (rows: { name: string }[]) => rows.map((r) => r.name).join(', ') || t('Yok');

export function RevenueCentersPage() {
  const { data: access } = useAccess();
  const { units, branch, setBranchId } = usePosBranch();
  const q = useRevenueCenters(branch?.id);
  const floor = usePosFloorPlan(q.data ? branch?.id : undefined);
  const terminals = usePosTerminals(branch?.id);
  const [editing, setEditing] = useState<RevenueCenter | 'new' | null>(null);
  const [removing, setRemoving] = useState<RevenueCenter | null>(null);
  const remove = useAccountMutation((api, id: string) => api.delete(`/pos-admin/revenue-centers/${id}`), REVENUE_CENTERS_INVALIDATE);

  if (units.query.isPending) return <Loading />;
  if (units.query.isError) return <ErrorAlert error={units.query.error} onRetry={() => void units.query.refetch()} />;

  const centers = q.data?.centers ?? [];
  const areas = (floor.data?.areas ?? []).filter((a) => !a.archived);
  const devices = (terminals.data ?? []).filter((d) => d.status !== 'REVOKED');
  const unlinked = floor.data && centers.length ? areas.filter((a) => !a.revenueCenterId) : [];
  const ready = !!q.data && !!floor.data && !!terminals.data;
  const label = t('Gelir merkezleri');
  const categories = q.data?.categories;
  // Kapatılmış kategori hiçbir merkezde yoksa sütun açılmaz.
  const menus = !!categories && centers.some((c) => c.hiddenCategoryIds?.length);
  const closed = (c: RevenueCenter) => names((categories ?? []).filter((x) => c.hiddenCategoryIds?.includes(x.id)).map((x) => ({ name: centerCategoryName(x, categories!) })));
  const currencies = q.data?.currencies;
  const refusing = !!currencies && centers.some((c) => c.closedCurrencies?.some((x) => currencies.includes(x)));
  const refused = (c: RevenueCenter) => (c.closedCurrencies ?? []).filter((x) => currencies?.includes(x)).join(', ') || t('Yok');
  const stations = q.data?.stations;
  const stationName = (id: string) => stations?.find((s) => s.id === id)?.name;
  const swaps = (c: RevenueCenter) =>
    (c.stationSwaps ?? []).flatMap((x) => {
      const from = stationName(x.from);
      const to = stationName(x.to);
      return from && to ? [t('{yer} yerine {yeni}', { yer: from, yeni: to })] : [];
    });
  const swapping = centers.some((c) => swaps(c).length);
  const swapped = (c: RevenueCenter) => swaps(c).join(', ') || t('Değişmez');
  const taxed = !!q.data?.taxRates && centers.some((c) => c.taxRates?.length);
  const taxes = (c: RevenueCenter) =>
    (c.taxRates ?? []).flatMap((x) => {
      const category = categories?.find((k) => k.id === x.categoryId);
      return category ? [`${centerCategoryName(category, categories!)}: ${fmtPct(x.rateBp / 100, 2)}`] : [];
    }).join(', ') || t('Ürünün oranı');
  const ruleList = centerRuleList(q.data?.ticketRuleKeys);
  const ruled = ruleList.some((r) => centers.some((c) => c.ticketRules?.[r.key] !== undefined));
  const rules = (c: RevenueCenter) =>
    ruleList.flatMap((r) => {
      const on = c.ticketRules?.[r.key];
      return on === undefined ? [] : [`${t(r.label)}: ${on ? t('Evet') : t('Hayır')}`];
    }).join(', ') || t('Kasa ayarı');
  const actions = (c: RevenueCenter) => (
    <Stack direction="row" useFlexGap flexWrap="wrap" justifyContent="flex-end">
      <Button size="small" sx={{ minHeight: 44 }} disabled={!ready} aria-label={t('{ad}: düzenle', { ad: c.name })} onClick={() => setEditing(c)}>
        {t('Düzenle')}
      </Button>
      <Button size="small" color="error" sx={{ minHeight: 44 }} aria-label={t('{ad}: kaldır', { ad: c.name })} onClick={() => setRemoving(c)}>
        {t('Kaldır')}
      </Button>
    </Stack>
  );
  const add = q.data && (
    <Button variant="contained" startIcon={<AddIcon />} disabled={!ready || centers.length >= q.data.limit} onClick={() => setEditing('new')}>
      {t('Yeni gelir merkezi')}
    </Button>
  );
  return (
    <>
      <PageHeader title={label} subtitle={t('Bar ya da bahçe gibi satış yerlerinin gelirini ayrı izleyin.')} action={branch && add} />
      {!branch ? (
        <NoUnits />
      ) : (
        <>
          {units.branches.length > 1 && (
            <Box sx={{ mb: 2 }}>
              <BranchPicker branches={units.branches} value={branch.id} onChange={setBranchId} />
            </Box>
          )}
          {q.isPending ? (
            <Loading />
          ) : q.isError ? (
            q.error instanceof ApiError && q.error.status === 404 ? <Alert severity="info">{t('Gelir merkezi bu sunucu sürümünde yok.')}</Alert> : <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
          ) : (
            <Box data-tour="g-gelir-merkezleri">
              <ErrorAlert error={floor.error ?? terminals.error} onRetry={() => void Promise.all([floor.refetch(), terminals.refetch()])} />
              {!centers.length ? (
                <EmptyState title={t('Gelir merkezi yok')} text={t('Merkez açmazsanız satışlar bugünkü gibi yalnız şubeye yazılır.')} action={add} />
              ) : (
                <SectionCard
                  title={label}
                  subtitle={t('Masadaki satış bölümün merkezine, masasız satış cihazın merkezine yazılır.')}
                  action={
                    can(access, 'SALES_VIEW') && (
                      <Button component={Link} to={`/panel/satis-raporlari/matrix?dim=revenueCenter&branchId=${branch.id}`} sx={{ minHeight: 44 }}>
                        {t('Gelir raporu')}
                      </Button>
                    )
                  }
                >
                  <ResponsiveTable label={label} rows={centers} rowKey={(c) => c.id} card={(c) => ({ title: c.name, fields: [...(q.data.groups ? [{ label: t('Merkez grubu'), value: c.groupName || t('Yok') }] : []), { label: t('Bölümler'), value: names(c.areas) }, { label: t('Cihazlar'), value: names(c.terminals) }, ...(q.data.people ? [{ label: t('Kişiler'), value: names(c.members ?? []) }] : []), ...(menus ? [{ label: t('Satılmayan kategoriler'), value: closed(c) }] : []), ...(taxed ? [{ label: t('KDV oranları'), value: taxes(c) }] : []), ...(ruled ? [{ label: t('Adisyon kuralları'), value: rules(c) }] : []), ...(refusing ? [{ label: t('Alınmayan dövizler'), value: refused(c) }] : []), ...(swapping ? [{ label: t('Hazırlık yerleri'), value: swapped(c) }] : [])], actions: actions(c) })}>
                    <TableContainer>
                      <Table size="small" aria-label={label}>
                        <TableHead>
                          <TableRow>
                            <TableCell>{t('Gelir merkezi')}</TableCell>
                            {q.data.groups && <TableCell>{t('Merkez grubu')}</TableCell>}
                            <TableCell>{t('Bölümler')}</TableCell>
                            <TableCell>{t('Cihazlar')}</TableCell>
                            {q.data.people && <TableCell>{t('Kişiler')}</TableCell>}
                            {menus && <TableCell>{t('Satılmayan kategoriler')}</TableCell>}
                            {taxed && <TableCell>{t('KDV oranları')}</TableCell>}
                            {ruled && <TableCell>{t('Adisyon kuralları')}</TableCell>}
                            {refusing && <TableCell>{t('Alınmayan dövizler')}</TableCell>}
                            {swapping && <TableCell>{t('Hazırlık yerleri')}</TableCell>}
                            <TableCell />
                          </TableRow>
                        </TableHead>
                        <TableBody>
                          {centers.map((c) => (
                            <TableRow key={c.id}>
                              <TableCell sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{c.name}</TableCell>
                              {q.data.groups && <TableCell sx={{ overflowWrap: 'anywhere' }}>{c.groupName || t('Yok')}</TableCell>}
                              <TableCell sx={{ overflowWrap: 'anywhere' }}>{names(c.areas)}</TableCell>
                              <TableCell sx={{ overflowWrap: 'anywhere' }}>{names(c.terminals)}</TableCell>
                              {q.data.people && <TableCell sx={{ overflowWrap: 'anywhere' }}>{names(c.members ?? [])}</TableCell>}
                              {menus && <TableCell sx={{ overflowWrap: 'anywhere' }}>{closed(c)}</TableCell>}
                              {taxed && <TableCell sx={{ overflowWrap: 'anywhere' }}>{taxes(c)}</TableCell>}
                              {ruled && <TableCell sx={{ overflowWrap: 'anywhere' }}>{rules(c)}</TableCell>}
                              {refusing && <TableCell sx={{ overflowWrap: 'anywhere' }}>{refused(c)}</TableCell>}
                              {swapping && <TableCell sx={{ overflowWrap: 'anywhere' }}>{swapped(c)}</TableCell>}
                              <TableCell align="right">{actions(c)}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </TableContainer>
                  </ResponsiveTable>
                  {unlinked.length > 0 && (
                    <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
                      {t('Merkezi olmayan bölümler: {adlar}. Bu masaların satışı cihazın merkezine yazılır; onun da merkezi yoksa raporda ayrı satırda durur.', { adlar: names(unlinked) })}
                    </Typography>
                  )}
                  {centers.length >= q.data.limit && (
                    <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
                      {t('Bir şubede en çok {sayi} gelir merkezi olabilir.', { sayi: q.data.limit })}
                    </Typography>
                  )}
                </SectionCard>
              )}
            </Box>
          )}
          {editing && ready && (
            <RevenueCenterDialog key={editing === 'new' ? branch.id : editing.id} branchId={branch.id} center={editing === 'new' ? null : editing} centers={centers} areas={areas} devices={devices} people={q.data?.people} groups={q.data?.groups} categories={q.data?.categories} currencies={currencies} taxRates={q.data?.taxRates} ruleKeys={q.data?.ticketRuleKeys} stations={stations} onClose={() => setEditing(null)} />
          )}
          <ConfirmDialog
            open={!!removing}
            title={t('{ad} kaldırılsın mı?', { ad: removing?.name ?? '' })}
            text={t('Eski satışlar raporlarda bu adla kalır. Bölümleri ve cihazları merkezsiz olur.')}
            confirmLabel={t('Kaldır')}
            busy={remove.isPending}
            error={remove.error}
            onConfirm={() => removing && remove.mutate(removing.id, { onSuccess: () => setRemoving(null) })}
            onClose={() => {
              remove.reset();
              setRemoving(null);
            }}
          />
        </>
      )}
    </>
  );
}
