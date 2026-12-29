/** Nakit sınırı: tek işlemde alınan ve kasada biriken nakit için işletme ve şube ayarı, sınırı aşanlar. */
import { Alert, Box, Button, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import { useState } from 'react';

import { ApiError } from '../../../../api/client';
import { ErrorAlert, Loading, PageHeader } from '../../../../components/common';
import { ResponsiveTable } from '../../../../components/ResponsiveTable';
import { SectionCard } from '../../../../components/ui';
import { t } from '../../../../i18n';
import { type BranchLimits, type OwnLimits, useCashLimits } from '../../../../lib/cashLimits';
import { fmtDateTime, fmtMoney } from '../../../../lib/format';
import { can } from '../../../../lib/permissions';
import { useAccess } from '../../../../lib/session';
import { BusinessPicker, NoUnits, usePosBusiness } from '../common';
import { CashBreaches } from './CashBreaches';
import { CashLimitDialog } from './CashLimitDialog';

const singleText = (s: { mode: string; limit: number | null } | null) =>
  !s || s.mode === 'OFF' || !s.limit ? t('Sınır yok') : s.mode === 'BLOCK' ? t('{tutar} üstü engellenir', { tutar: fmtMoney(s.limit) }) : t('{tutar} üstünde uyarılır', { tutar: fmtMoney(s.limit) });
const tillText = (k: number | null | undefined) => (k ? t('{tutar} üstünde uyarılır', { tutar: fmtMoney(k) }) : t('Sınır yok'));
const source = (own: OwnLimits | null) => (!own || (!own.single && own.tillLimit == null) ? t('İşletmenin sınırı') : own.single && own.tillLimit != null ? t('Şubenin kendi sınırı') : t('Biri şubenin, biri işletmenin sınırı'));
const updated = (own: OwnLimits | null) => (own ? [own.updatedByName, fmtDateTime(own.updatedAt)].filter(Boolean).join(' · ') : '');

export function PosCashLimitsPage() {
  const { data: access } = useAccess();
  return (
    <>
      <PageHeader title={t('Nakit sınırı')} subtitle={t('Tek işlemde alınan ve kasada biriken nakde sınır koyun.')} />
      {can(access, 'POS_MANAGE') && <Settings />}
      {can(access, 'POS_REPORTS_VIEW') && <CashBreaches />}
    </>
  );
}

function Settings() {
  const { units, businessId, setBusinessId } = usePosBusiness();
  const q = useCashLimits(businessId);
  const [editing, setEditing] = useState<BranchLimits | 'business' | null>(null);
  if (units.query.isPending) return <Loading />;
  if (units.query.isError) return <ErrorAlert error={units.query.error} onRetry={() => void units.query.refetch()} />;
  if (!businessId) return <NoUnits />;
  const edit = (b: BranchLimits) => (
    <Button size="small" sx={{ minHeight: 44 }} aria-label={t('{ad}: nakit sınırını düzenle', { ad: b.name })} onClick={() => setEditing(b)}>
      {t('Düzenle')}
    </Button>
  );
  const label = t('Şubelerin nakit sınırı');
  return (
    <>
      {units.businesses.length > 1 && (
        <Box sx={{ mb: 2 }}>
          <BusinessPicker businesses={units.businesses} value={businessId} onChange={setBusinessId} />
        </Box>
      )}
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        q.error instanceof ApiError && q.error.status === 404 ? <Alert severity="info">{t('Nakit sınırı bu sunucu sürümünde yok.')}</Alert> : <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
      ) : (
        <>
          <Box data-tour="g-nakit-isletme">
            <SectionCard
              title={t('İşletme geneli')}
              subtitle={t('Kendi sınırı olmayan bütün şubelerde geçer.')}
              action={
                q.data.canEditBusiness && (
                  <Button sx={{ minHeight: 48 }} aria-label={t('İşletme geneli nakit sınırını düzenle')} onClick={() => setEditing('business')}>
                    {t('Düzenle')}
                  </Button>
                )
              }
            >
              <Typography>{t('Tek işlemde: {kural}', { kural: singleText(q.data.business?.single ?? null) })}</Typography>
              <Typography>{t('Kasada: {kural}', { kural: tillText(q.data.business?.tillLimit) })}</Typography>
              {q.data.business && (
                <Typography variant="body2" color="text.secondary">
                  {updated(q.data.business)}
                </Typography>
              )}
            </SectionCard>
          </Box>
          <Box data-tour="g-nakit-subeler" sx={{ mt: 2 }}>
            <SectionCard title={label} subtitle={t('Listede şubede şu an geçerli olan sınır yazar.')}>
              <ResponsiveTable
                label={label}
                rows={q.data.branches}
                rowKey={(b) => b.id}
                card={(b) => ({
                  title: b.name,
                  subtitle: source(b.own),
                  fields: [
                    { label: t('Tek işlemde'), value: singleText(b.effective.single) },
                    { label: t('Kasada'), value: tillText(b.effective.till) },
                    b.own && { label: t('Son değişiklik'), value: updated(b.own) },
                  ],
                  actions: edit(b),
                })}
              >
                <TableContainer>
                  <Table size="small" aria-label={label}>
                    <TableHead>
                      <TableRow>
                        <TableCell>{t('Şube')}</TableCell>
                        <TableCell>{t('Tek işlemde')}</TableCell>
                        <TableCell>{t('Kasada')}</TableCell>
                        <TableCell>{t('Kaynağı')}</TableCell>
                        <TableCell />
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {q.data.branches.map((b) => (
                        <TableRow key={b.id}>
                          <TableCell sx={{ overflowWrap: 'anywhere' }}>{b.name}</TableCell>
                          <TableCell>{singleText(b.effective.single)}</TableCell>
                          <TableCell>{tillText(b.effective.till)}</TableCell>
                          <TableCell>
                            {source(b.own)}
                            {b.own && (
                              <Typography variant="body2" color="text.secondary">
                                {updated(b.own)}
                              </Typography>
                            )}
                          </TableCell>
                          <TableCell align="right">{edit(b)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </ResponsiveTable>
            </SectionCard>
          </Box>
          {editing && (
            <CashLimitDialog
              key={editing === 'business' ? businessId : editing.id}
              businessId={businessId}
              branch={editing === 'business' ? undefined : editing}
              own={editing === 'business' ? q.data.business : editing.own}
              onClose={() => setEditing(null)}
            />
          )}
        </>
      )}
    </>
  );
}
