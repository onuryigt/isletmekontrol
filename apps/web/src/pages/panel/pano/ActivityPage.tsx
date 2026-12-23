/**
 * Durum akışı (51. aşama): hesapta kim, ne zaman, ne yaptı. İşlem kaydından
 * okunur; kişi yalnızca yetkisinin yettiği türleri ve şubeleri görür
 * (sunucu süzer). Türe, tarihe, şubeye ve "yalnız benim" seçimine göre
 * süzülür; süzgeçler adres çubuğunda kalır.
 */
import { Box, Button, FormControlLabel, MenuItem, Stack, Switch, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useEffect, useMemo, useState } from 'react';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { DateRangeField } from '../../../components/table/DateRangeField';
import { ExportMenu } from '../../../components/table/ExportMenu';
import { toExportTable } from '../../../components/table/exportTable';
import { useUrlFilters } from '../../../components/table/useUrlFilters';
import { filterRowSx, SectionCard } from '../../../components/ui';
import { isDay, presetRange } from '../../../lib/dateRange';
import { fmtDateTime } from '../../../lib/format';
import { type ActivityItem, useActivity } from '../../../lib/pano';
import { can } from '../../../lib/permissions';
import { useBranches, useBusinesses } from '../../../lib/queries';
import { useAccess, useSession } from '../../../lib/session';
import { BranchSelect } from '../BranchFilter';
import { t } from '../../../i18n';

const PAGE = 100;

export function ActivityPage() {
  const { user } = useSession();
  const { data: access } = useAccess();
  const week = useMemo(() => presetRange('last7'), []);
  const { values, set, reset, active } = useUrlFilters({
    tur: { default: '' },
    bas: { default: week.from, valid: isDay },
    bit: { default: week.to, valid: isDay },
    sube: { default: '' },
    ben: { default: '', valid: (v) => v === '1' },
  });
  const branches = useBranches(can(access, 'BRANCH_VIEW'));
  const businesses = useBusinesses(can(access, 'BUSINESS_VIEW'));
  const [before, setBefore] = useState<string | undefined>(undefined);
  const [pages, setPages] = useState<Record<string, ActivityItem[]>>({});
  const filter = { category: values.tur || undefined, from: values.bas, to: values.bit, branchId: values.sube || undefined, actorUserId: values.ben ? user?.id : undefined };
  const key = JSON.stringify(filter);
  const list = useActivity({ ...filter, before, limit: PAGE });

  // Süzgeç değişince listeyi baştan yükle.
  useEffect(() => {
    setBefore(undefined);
    setPages({});
  }, [key]);
  useEffect(() => {
    if (!list.data) return;
    // Sayfalar imlece göre tutulur: yeniden yükleme aynı sayfanın üstüne yazar, çift satır olmaz.
    setPages((p) => ({ ...p, [before ?? '']: list.data!.items }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list.data]);

  const rows = Object.values(pages).flat();
  const categories = list.data?.categories ?? [];
  const catLabel = categories.find((c) => c.key === values.tur)?.label;

  return (
    <>
      <PageHeader
        title={t('Durum akışı')}
        subtitle={t('Hesapta yapılan işlemler, en yeniden eskiye. Yalnızca yetkinizin yettiği kayıtlar görünür.')}
        action={
          <ExportMenu
            disabled={!rows.length}
            table={() =>
              toExportTable(
                t('Durum akışı'),
                [
                  { header: t('Zaman'), value: (r: ActivityItem) => fmtDateTime(r.at), width: 20 },
                  { header: t('Kişi'), value: (r) => r.actorName, width: 22 },
                  { header: t('İşlem|olay'), value: (r) => r.label, width: 34 },
                  { header: t('Konu'), value: (r) => r.subject ?? '', width: 30 },
                  { header: t('Şube'), value: (r) => r.branchName ?? '', width: 18 },
                  { header: t('Tür'), value: (r) => r.categoryLabel, width: 16 },
                ],
                rows,
                [catLabel, `${values.bas} – ${values.bit}`].filter(Boolean).join(' · '),
              )
            }
          />
        }
      />
      <ErrorAlert error={list.error} />
      <SectionCard>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ mb: 2, ...filterRowSx }} useFlexGap flexWrap="wrap">
          <TextField select size="small" label={t('Tür')} value={values.tur} onChange={(e) => set({ tur: e.target.value })} sx={{ minWidth: 180 }}>
            <MenuItem value="">{t('Hepsi')}</MenuItem>
            {categories.map((c) => (
              <MenuItem key={c.key} value={c.key}>
                {c.label}
              </MenuItem>
            ))}
          </TextField>
          <DateRangeField value={{ from: values.bas, to: values.bit }} onChange={(r) => set({ bas: r.from, bit: r.to })} maxDays={92} />
          {(branches.data?.length ?? 0) > 1 && (
            <Box sx={{ '& .MuiTextField-root': { minWidth: 200 }, '& .MuiInputBase-root': { height: 40 } }}>
              <BranchSelect branches={branches.data ?? []} businesses={businesses.data ?? []} value={values.sube} onChange={(id) => set({ sube: id })} allLabel={t('Bütün şubeler')} />
            </Box>
          )}
          <FormControlLabel control={<Switch checked={values.ben === '1'} onChange={(_, on) => set({ ben: on ? '1' : null })} />} label={t('Yalnız benim işlemlerim')} />
          {active > 0 && (
            <Button size="small" onClick={reset}>
              {t('Süzgeçleri temizle')}
            </Button>
          )}
        </Stack>
        {list.isPending && !rows.length ? (
          <Loading />
        ) : !rows.length ? (
          <EmptyState title={t('Bu süzgeçlerle işlem yok')} text={t('Tarih aralığını genişletin ya da türü değiştirin.')} />
        ) : (
          <>
            <TableContainer>
              <Table size="small" aria-label={t('Durum akışı')}>
                <TableHead>
                  <TableRow>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('Zaman')}</TableCell>
                    <TableCell>{t('Kişi')}</TableCell>
                    <TableCell>{t('İşlem|olay')}</TableCell>
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{t('Şube')}</TableCell>
                    <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{t('Tür')}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow key={r.id} hover>
                      <TableCell sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', color: 'text.secondary' }}>{fmtDateTime(r.at)}</TableCell>
                      <TableCell sx={{ fontWeight: r.mine ? 600 : 400 }}>{r.mine ? t('{ad} (siz)', { ad: r.actorName }) : r.actorName}</TableCell>
                      <TableCell>
                        <Typography variant="body2">{r.label}</Typography>
                        {r.subject && (
                          <Typography variant="caption" color="text.secondary">
                            {r.subject}
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{r.branchName ?? '–'}</TableCell>
                      <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' }, color: 'text.secondary' }}>{r.categoryLabel}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
            <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mt: 1.5 }}>
              <Typography variant="caption" color="text.secondary">
                {t('{n} işlem gösteriliyor', { n: rows.length })}
              </Typography>
              {list.data?.nextBefore && (
                <Button size="small" variant="outlined" disabled={list.isFetching} onClick={() => setBefore(list.data!.nextBefore!)}>
                  {t('Daha eskileri yükle')}
                </Button>
              )}
            </Stack>
          </>
        )}
      </SectionCard>
    </>
  );
}
