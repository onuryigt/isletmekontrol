import { initialRecordBranch } from '../BranchFilter';
/**
 * Gün sonu kasa kapanışı: şube ve gün listesi (girilmeyen günler dahil),
 * özet ve kapanış formu. Bildirimler bu ekrana `?sube=…&gun=…` ile gelir;
 * form o şube ve günle açılır.
 */
import AddIcon from '@mui/icons-material/Add';
import {
  Alert,
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { StackedTable } from '../../../components/table/StackedTable';
import { BranchTextField } from '../../../components/BranchTextField';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { StatTile, StatusBadge } from '../../../components/ui';
import { type ClosingBranch, type ClosingListRow, CLOSING_STATUS_BADGE, diffLabel, useClosings, VERDICT_BADGE } from '../../../lib/finance';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { ClosingFormDialog } from './ClosingFormDialog';
import { DayField, FilterBar, filterOf, Money, useFinanceScope, useRange } from './common';
import { t, tx } from '../../../i18n';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f-]{36}$/i;

const STATUS_FILTERS: { value: string; label: string }[] = [
  { value: '', label: tx('Bütün durumlar') },
  { value: 'NOT_ENTERED', label: tx('Girilmedi') },
  { value: 'DRAFT', label: tx('Taslak') },
  { value: 'SUBMITTED', label: tx('Onay bekliyor') },
  { value: 'APPROVED', label: tx('Onaylandı') },
  { value: 'REOPENED', label: tx('Yeniden açıldı') },
];

function statusLabel(r: ClosingListRow): string {
  return r.missing ? t('Girilmedi (eksik gün)') : r.statusLabel;
}

/** Yeni kapanış: şube ve gün seçimi. */
function NewClosingDialog({ branches, initialBranch, onPick, onClose }: { branches: ClosingBranch[]; initialBranch: string; onPick(branchId: string, day: string): void; onClose(): void }) {
  const [branchId, setBranchId] = useState(() => initialRecordBranch(branches, initialBranch));
  const branch = branches.find((b) => b.id === branchId);
  const [day, setDay] = useState(() => branch?.today ?? '');
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{t('Kapanış gir')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {branches.length === 1 && branch ? <Typography>{t('Şube ·')}{' '}{branch.name}</Typography> : <BranchTextField
            branches={branches}
            size="small"
            label={t('Şube')}
            value={branchId}
            onChange={(e) => {
              setBranchId(e.target.value);
              setDay(branches.find((b) => b.id === e.target.value)?.today ?? '');
            }}
            fullWidth
          />}
          <DayField label={t('İş günü')} value={day} onChange={setDay} max={branch?.today} fullWidth />
          <Typography variant="body2" color="text.secondary">
            {t('Kapanış, gün bittikten sonra girilir. Düzenleme yetkisi olmayanlar en fazla 2 gün geriye girebilir.')}
          </Typography>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={!branch || !DAY_RE.test(day)} onClick={() => onPick(branchId, day)}>
          {t('Formu aç')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function CashClosingPage() {
  const scope = useFinanceScope();
  const { range, setRange, error: rangeError } = useRange(14);
  const [status, setStatus] = useState('');
  const [params, setParams] = useSearchParams();
  const [open, setOpen] = useState<{ branchId: string; day: string } | null>(() => {
    const branchId = params.get('sube') ?? '';
    const day = params.get('gun') ?? '';
    return UUID_RE.test(branchId) && DAY_RE.test(day) ? { branchId, day } : null;
  });
  const [picking, setPicking] = useState(false);
  const list = useClosings({ ...filterOf(range, scope.branchId), status });
  const data = list.data;
  const submitBranches = (data?.branches ?? []).filter((b) => b.canSubmit);
  const seesSystem = (data?.branches ?? []).some((b) => b.seesSystem);
  const canSubmitIn = new Set(submitBranches.map((b) => b.id));

  const close = () => {
    setOpen(null);
    if (params.has('gun')) {
      const next = new URLSearchParams(params);
      next.delete('gun');
      setParams(next, { replace: true });
    }
  };

  return (
    <>
      <PageHeader
        title={t('Kasa kapanışı')}
        subtitle={t('Gün sonunda kasayı sayın, ödeme kalemlerini beyan edin; yönetici satış verisiyle karşılaştırıp onaylar.')}
        action={
          submitBranches.length > 0 && (
            <Button data-tour="muh-kasa-yeni" variant="contained" startIcon={<AddIcon />} onClick={() => setPicking(true)}>
              {t('Kapanış gir')}
            </Button>
          )
        }
      />
      <Button data-tour="muh-kasa-yazdir" onClick={() => window.print()}>{t('Kapanışları yazdır / PDF')}</Button>
      <FilterBar branches={scope.branches} branchId={scope.branchId} onBranch={scope.setBranchId} range={range} onRange={setRange}>
        <TextField data-tour="muh-kasa-durum" select size="small" label={t('Durum')} value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 170 }}>
          {STATUS_FILTERS.map((s) => (
            <MenuItem key={s.value} value={s.value}>
              {t(s.label)}
            </MenuItem>
          ))}
        </TextField>
      </FilterBar>
      {rangeError && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {rangeError}
        </Alert>
      )}
      {list.isPending && <Loading />}
      <ErrorAlert error={list.error} />

      {data && (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Girilen kapanış')} value={String(data.summary.entered)} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Eksik gün')} value={String(data.summary.missing)} trend={data.summary.missing ? 'bad' : 'neutral'} note={data.summary.missing ? t('Günü biten ama kapanışı girilmeyen') : undefined} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Onay bekleyen')} value={String(data.summary.pendingApproval)} />
            </Grid>
            {seesSystem && (
              <Grid size={{ xs: 6, md: 3 }}>
                <StatTile label={t('Toplam fark')} value={diffLabel(data.summary.totalDiff, fmtMoney)} note={t('{diffDays} günde fark var', { diffDays: data.summary.diffDays })} trend={data.summary.diffDays ? 'bad' : 'neutral'} />
              </Grid>
            )}
          </Grid>

          {data.items.length === 0 ? (
            <EmptyState title={t('Bu aralıkta gösterilecek gün yok')} text={t('Tarih aralığını ya da durum süzgecini değiştirin.')} />
          ) : (
            <ResponsiveTable
              label={t('Kasa kapanışları')}
              rows={data.items}
              rowKey={(r) => `${r.branchId}|${r.businessDate}`}
              card={(r) => ({
                label: t('{branchName} {tarih} kapanışı', { branchName: r.branchName, tarih: fmtDate(r.businessDate) }),
                title: r.branchName,
                subtitle: [fmtDate(r.businessDate), r.enteredByName].filter(Boolean).join(' · '),
                amount: r.declaredTotal !== null ? fmtMoney(r.declaredTotal) : undefined,
                amountLabel: t('Beyan toplamı'),
                badge: (
                  <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap">
                    <StatusBadge status={r.missing ? 'critical' : CLOSING_STATUS_BADGE[r.status]} label={statusLabel(r)} />
                    {seesSystem && r.verdict && r.verdict !== 'NO_SYSTEM' && <StatusBadge status={VERDICT_BADGE[r.verdict]} label={r.verdict === 'OK' ? t('Fark yok') : diffLabel(r.totalDiff, fmtMoney)} />}
                  </Stack>
                ),
                fields: [
                  r.countedCash !== null && { label: t('Sayılan nakit'), value: fmtMoney(r.countedCash) },
                  seesSystem && r.systemTotal !== null && { label: t('Sistem'), value: fmtMoney(r.systemTotal) },
                  !!r.undeclaredTotal && { label: t('Beyanın sayılmayan kısmı'), value: fmtMoney(r.undeclaredTotal) },
                  seesSystem && !!r.carriedCollections?.total && { label: t('Günler arası adisyon tahsilatı'), value: fmtMoney(r.carriedCollections.total) },
                  seesSystem && !!r.openingDifferences?.length && { label: t('Açılış farkı'), value: r.openingDifferences.map((x) => fmtMoney(x.openingDifference)).join(' · ') },
                ],
                onOpen: r.closingId || canSubmitIn.has(r.branchId) ? () => setOpen({ branchId: r.branchId, day: r.businessDate }) : undefined,
              })}
            >
            <StackedTable component={Card}>
              <Table data-tour="muh-kasa-tablo" size="small" aria-label={t('Kasa kapanışları')}>
                <TableHead>
                  <TableRow>
                    <TableCell>{t('Gün')}</TableCell>
                    <TableCell>{t('Şube')}</TableCell>
                    <TableCell>{t('Durum')}</TableCell>
                    <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                      {t('Sayılan nakit')}
                    </TableCell>
                    <TableCell align="right">{t('Beyan toplamı')}</TableCell>
                    {seesSystem && (
                      <TableCell align="right" sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                        {t('Sistem')}
                      </TableCell>
                    )}
                    {seesSystem && <TableCell>{t('Fark')}</TableCell>}
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{t('Giren|kişi')}</TableCell>
                    <TableCell />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {data.items.map((r) => (
                    <TableRow key={`${r.branchId}|${r.businessDate}`} hover>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(r.businessDate)}</TableCell>
                      <TableCell>{r.branchName}</TableCell>
                      <TableCell>
                        <StatusBadge status={r.missing ? 'critical' : CLOSING_STATUS_BADGE[r.status]} label={statusLabel(r)} />
                      </TableCell>
                      <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                        <Money v={r.countedCash} />
                      </TableCell>
                      <TableCell align="right">
                        <Money v={r.declaredTotal} />
                        {!!r.undeclaredTotal && (
                          <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                            {t('Beyanın sayılmayan kısmı')}: {fmtMoney(r.undeclaredTotal)}
                          </Typography>
                        )}
                      </TableCell>
                      {seesSystem && (
                        <TableCell align="right" sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                          <Money v={r.systemTotal} />
                          {!!r.carriedCollections?.total && (
                            <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                              {t('Günler arası adisyon tahsilatı')}: {fmtMoney(r.carriedCollections.total)}
                            </Typography>
                          )}
                        </TableCell>
                      )}
                      {seesSystem && (
                        <TableCell>
                          {r.verdict && r.verdict !== 'NO_SYSTEM' ? (
                            <StatusBadge status={VERDICT_BADGE[r.verdict]} label={r.verdict === 'OK' ? t('Fark yok') : diffLabel(r.totalDiff, fmtMoney)} />
                          ) : (
                            '–'
                          )}
                          {!!r.openingDifferences?.length && (
                            <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                              {t('Açılış farkı')}: {r.openingDifferences.map((x) => fmtMoney(x.openingDifference)).join(' · ')}
                            </Typography>
                          )}
                        </TableCell>
                      )}
                      <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{r.enteredByName ?? '–'}</TableCell>
                      <TableCell align="right">
                        {(r.closingId || canSubmitIn.has(r.branchId)) && (
                          <Button size="small" onClick={() => setOpen({ branchId: r.branchId, day: r.businessDate })} aria-label={t('{branchName} {tarih} kapanışını aç', { branchName: r.branchName, tarih: fmtDate(r.businessDate) })}>
                            {r.closingId ? t('Aç') : t('Gir')}
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </StackedTable>
            </ResponsiveTable>
          )}
        </>
      )}

      {picking && (
        <NewClosingDialog
          branches={submitBranches}
          initialBranch={scope.branchId}
          onClose={() => setPicking(false)}
          onPick={(branchId, day) => {
            setPicking(false);
            setOpen({ branchId, day });
          }}
        />
      )}
      {open && <ClosingFormDialog branchId={open.branchId} day={open.day} onClose={close} />}
    </>
  );
}
