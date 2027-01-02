/**
 * Elle günlük ciro: kasası bağlı olmayan işletme günün cirosunu ödeme
 * kalemlerine göre yazar. Kasa verisi olan günde elle ciro raporlara
 * girmez (çift sayım olmaz); ekranda "sayılmıyor" olarak görünür.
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
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { useEffect, useState } from 'react';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { StatTile, StatusBadge } from '../../../components/ui';
import { FINANCE_INVALIDATE, kurusOf, type ManualRevenueDay, type ManualRevenueRow, tlInput, useManualRevenue, useManualRevenueDay } from '../../../lib/finance';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { DayField, FilterBar, filterOf, FinanceBranchSelect, MoneyField, type ScopeBranch, todayKey, useFinanceScope, useRange } from './common';
import { t } from '../../../i18n';

function DayForm({ day, onClose, onSaving }: { day: ManualRevenueDay; onClose(): void; onSaving(on: boolean): void }) {
  const [amounts, setAmounts] = useState<Record<string, string>>(() => Object.fromEntries(day.lines.map((l) => [l.lineId, l.amount ? tlInput(l.amount) : ''])));
  const [note, setNote] = useState(day.note ?? '');
  // Arkada yenilenen sürüm değil, kutulardaki tutarların okunduğu sürüm gider.
  const [opened] = useState(day.version);
  const [error, setError] = useState<string | null>(null);
  const save = useAccountMutation((api, body: Record<string, unknown>) => api.put('/finance/manual-revenue', body), FINANCE_INVALIDATE);
  useEffect(() => {
    onSaving(save.isPending);
    return () => onSaving(false);
  }, [onSaving, save.isPending]);
  const parsed = day.lines.map((l) => ({ line: l, text: (amounts[l.lineId] ?? '').trim(), amount: kurusOf(amounts[l.lineId] ?? '') }));
  const total = parsed.reduce((a, p) => a + (p.amount ?? 0), 0);
  const submit = () => {
    const bad = parsed.find((p) => p.text && p.amount === null);
    if (bad) return setError(t('{name} için geçerli bir tutar girin.', { name: bad.line.name }));
    if (total <= 0) return setError(t('En az bir ödeme kalemine tutar girin.'));
    setError(null);
    save.mutate(
      { branchId: day.branchId, businessDate: day.businessDate, lines: parsed.map((p) => ({ lineId: p.line.lineId, amount: p.amount ?? 0 })), note: note.trim() || null, ...(day.version !== undefined && { version: opened }) },
      { onSuccess: onClose },
    );
  };
  return (
    <>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {day.tillNet !== null && (
            <Alert severity="warning">
              {t('Bu gün için kasadan {tutar} satış verisi geldi. Elle ciro kaydedilir ama raporlarda kasa verisi kullanılır; iki tutar toplanmaz.', { tutar: fmtMoney(day.tillNet) })}
            </Alert>
          )}
          {day.origin === 'CLOSING' && <Alert severity="info">{t('Bu günün cirosu kasa kapanışındaki beyandan kaydedildi. Buradan kaydederseniz elle giriş olarak değişir.')}</Alert>}
          {day.lines.map((l) => (
            <MoneyField key={l.lineId} label={l.name} value={amounts[l.lineId] ?? ''} onChange={(v) => setAmounts((s) => ({ ...s, [l.lineId]: v }))} disabled={!day.canManage} fullWidth />
          ))}
          <TextField size="small" label={t('Not')} value={note} onChange={(e) => setNote(e.target.value)} disabled={!day.canManage} fullWidth slotProps={{ htmlInput: { maxLength: 300 } }} />
          <Stack direction="row" justifyContent="space-between">
            <Typography color="text.secondary">{t('Günün cirosu')}</Typography>
            <Typography sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{fmtMoney(total)}</Typography>
          </Stack>
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        {day.canManage && (
          <Button variant="contained" onClick={submit} disabled={save.isPending}>
            {t('Kaydet')}
          </Button>
        )}
      </DialogActions>
    </>
  );
}

function RevenueDialog({ branches, initial, onClose }: { branches: ScopeBranch[]; initial: { branchId: string; day: string }; onClose(): void }) {
  const [branchId, setBranchId] = useState(initial.branchId);
  const [date, setDate] = useState(initial.day);
  const day = useManualRevenueDay(branchId, date);
  const [saving, setSaving] = useState(false);
  // Kutular saklanan eski yanıtla dolmasın: başkası bu arada ciro girmiş olabilir.
  const ready = !!day.data && day.isFetchedAfterMount;
  return (
    <Dialog open onClose={saving ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{t('Günlük ciro gir')}</DialogTitle>
      <DialogContent sx={{ pb: 0 }}>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <FinanceBranchSelect branches={branches} value={branchId} onChange={setBranchId} disabled={saving} required fullWidth />
          <DayField label={t('İş günü')} value={date} onChange={setDate} max={todayKey()} disabled={saving} required fullWidth />
          {!ready && !day.error && !!branchId && !!date && <Loading rows={2} />}
          <ErrorAlert error={day.error} />
        </Stack>
      </DialogContent>
      {day.data && ready ? (
        <DayForm key={`${day.data.branchId}|${day.data.businessDate}`} day={day.data} onClose={onClose} onSaving={setSaving} />
      ) : (
        <DialogActions>
          <Button onClick={onClose}>{t('Vazgeç')}</Button>
        </DialogActions>
      )}
    </Dialog>
  );
}

export function ManualRevenuePage() {
  const scope = useFinanceScope();
  const { range, setRange, error: rangeError } = useRange();
  const list = useManualRevenue(filterOf(range, scope.branchId));
  const [editing, setEditing] = useState<{ branchId: string; day: string } | null>(null);
  const [deleting, setDeleting] = useState<ManualRevenueRow | null>(null);
  const remove = useAccountMutation((api, id: string) => api.delete(`/finance/manual-revenue/${id}`), FINANCE_INVALIDATE);
  const data = list.data;
  const writable = scope.branches.filter((b) => b.canManage);
  const startBranch = writable.some((b) => b.id === scope.branchId) ? scope.branchId : (writable[0]?.id ?? '');

  return (
    <>
      <PageHeader
        title={t('Elle günlük ciro')}
        subtitle={t('Kasası bağlı olmayan şubeler için günün cirosunu ödeme kalemlerine göre girin. Gider ve kâr raporları bu tutarı kullanır.')}
        action={
          data?.canCreate && (
            <Button data-tour="muh-ciro-yeni" variant="contained" startIcon={<AddIcon />} onClick={() => setEditing({ branchId: startBranch, day: todayKey() })}>
              {t('Ciro gir')}
            </Button>
          )
        }
      />
      <FilterBar branches={scope.branches} branchId={scope.branchId} onBranch={scope.setBranchId} range={range} onRange={setRange} />
      {rangeError && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {rangeError}
        </Alert>
      )}
      {list.isPending && <Loading />}
      <ErrorAlert error={list.error} />
      {data && (
        <>
          <Alert severity="info" sx={{ mb: 2 }}>
            {data.salesModuleOn
              ? t('Kasadan satış verisi gelen günlerde elle ciro raporlara girmez: iki kaynak hiçbir zaman toplanmaz. Elle girilen ciro Satışlar ekranında görünmez; yalnızca gider ve kasa raporlarında kullanılır.')
              : t('Satış ve kasa modülü kapalı: gider ve kasa raporları yalnızca burada girilen ciroyu kullanır.')}
          </Alert>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 6, md: 4 }}>
              <StatTile label={t('Raporlara giren elle ciro')} value={fmtMoney(data.total)} note={t('{n} gün', { n: data.items.length - data.ignoredCount })} />
            </Grid>
            <Grid size={{ xs: 6, md: 4 }}>
              <StatTile label={t('Sayılmayan gün')} value={String(data.ignoredCount)} note={t('Kasa verisi olduğu için')} />
            </Grid>
          </Grid>
          {data.items.length === 0 ? (
            <EmptyState title={t('Bu aralıkta elle girilen ciro yok')} text={t('Kasa bağlantısı olmayan şubelerde günün cirosunu buradan girin.')} />
          ) : (
            <TableContainer component={Card}>
              <Table data-tour="muh-ciro-tablo" size="small" aria-label={t('Elle girilen günlük cirolar')}>
                <TableHead>
                  <TableRow>
                    <TableCell>{t('Gün')}</TableCell>
                    <TableCell>{t('Şube')}</TableCell>
                    <TableCell align="right">{t('Ciro')}</TableCell>
                    <TableCell>{t('Durum')}</TableCell>
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{t('Giren|kişi')}</TableCell>
                    <TableCell />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {data.items.map((r) => (
                    <TableRow key={r.id} hover>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(r.businessDate)}</TableCell>
                      <TableCell>{r.branchName}</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                        {fmtMoney(r.total)}
                      </TableCell>
                      <TableCell>
                        {r.ignored ? <StatusBadge status="behind" label={r.tillNet !== null ? t('Sayılmıyor: kasa verisi var ({tutar})', { tutar: fmtMoney(r.tillNet) }) : t('Sayılmıyor: kasa verisi var')} /> : <StatusBadge status="ontrack" label={r.originLabel} />}
                      </TableCell>
                      <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{r.enteredByName ?? '–'}</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                        <Button size="small" onClick={() => setEditing({ branchId: r.branchId, day: r.businessDate })} aria-label={r.canManage ? t('{sube} {tarih} cirosunu düzenle', { sube: r.branchName, tarih: fmtDate(r.businessDate) }) : t('{sube} {tarih} cirosunu aç', { sube: r.branchName, tarih: fmtDate(r.businessDate) })}>
                          {r.canManage ? t('Düzenle') : t('Aç')}
                        </Button>
                        {r.canManage && (
                          <Button size="small" color="error" onClick={() => setDeleting(r)} aria-label={t('{branchName} {tarih} cirosunu sil', { branchName: r.branchName, tarih: fmtDate(r.businessDate) })}>
                            {t('Sil')}
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </>
      )}
      {editing && <RevenueDialog branches={scope.branches} initial={editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!deleting}
        title={t('Ciro kaydı silinsin mi?')}
        text={deleting ? t('{branchName} şubesinin {tarih} günü için girilen {tutar} ciro silinir.', { branchName: deleting.branchName, tarih: fmtDate(deleting.businessDate), tutar: fmtMoney(deleting.total) }) : ''}
        confirmLabel={t('Sil')}
        danger
        busy={remove.isPending}
        error={remove.error}
        onConfirm={() => deleting && remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
        onClose={() => setDeleting(null)}
      />
    </>
  );
}
