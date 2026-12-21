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
import { useState } from 'react';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { StatTile, StatusBadge } from '../../../components/ui';
import { FINANCE_INVALIDATE, kurusOf, type ManualRevenueDay, type ManualRevenueRow, tlInput, useManualRevenue, useManualRevenueDay } from '../../../lib/finance';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { DayField, FilterBar, filterOf, FinanceBranchSelect, MoneyField, type ScopeBranch, todayKey, useFinanceScope, useRange } from './common';

function DayForm({ day, onClose }: { day: ManualRevenueDay; onClose(): void }) {
  const [amounts, setAmounts] = useState<Record<string, string>>(() => Object.fromEntries(day.lines.map((l) => [l.lineId, l.amount ? tlInput(l.amount) : ''])));
  const [note, setNote] = useState(day.note ?? '');
  const [error, setError] = useState<string | null>(null);
  const save = useAccountMutation((api, body: Record<string, unknown>) => api.put('/finance/manual-revenue', body), FINANCE_INVALIDATE);
  const parsed = day.lines.map((l) => ({ line: l, text: (amounts[l.lineId] ?? '').trim(), amount: kurusOf(amounts[l.lineId] ?? '') }));
  const total = parsed.reduce((a, p) => a + (p.amount ?? 0), 0);
  const submit = () => {
    const bad = parsed.find((p) => p.text && p.amount === null);
    if (bad) return setError(`${bad.line.name} için geçerli bir tutar girin.`);
    if (total <= 0) return setError('En az bir ödeme kalemine tutar girin.');
    setError(null);
    save.mutate(
      { branchId: day.branchId, businessDate: day.businessDate, lines: parsed.map((p) => ({ lineId: p.line.lineId, amount: p.amount ?? 0 })), note: note.trim() || null },
      { onSuccess: onClose },
    );
  };
  return (
    <>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {day.tillNet !== null && (
            <Alert severity="warning">
              Bu gün için kasadan {fmtMoney(day.tillNet)} satış verisi geldi. Elle ciro kaydedilir ama raporlarda kasa verisi kullanılır; iki tutar toplanmaz.
            </Alert>
          )}
          {day.origin === 'CLOSING' && <Alert severity="info">Bu günün cirosu kasa kapanışındaki beyandan kaydedildi. Buradan kaydederseniz elle giriş olarak değişir.</Alert>}
          {day.lines.map((l) => (
            <MoneyField key={l.lineId} label={l.name} value={amounts[l.lineId] ?? ''} onChange={(v) => setAmounts((s) => ({ ...s, [l.lineId]: v }))} disabled={!day.canManage} fullWidth />
          ))}
          <TextField size="small" label="Not" value={note} onChange={(e) => setNote(e.target.value)} disabled={!day.canManage} fullWidth slotProps={{ htmlInput: { maxLength: 300 } }} />
          <Stack direction="row" justifyContent="space-between">
            <Typography color="text.secondary">Günün cirosu</Typography>
            <Typography sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{fmtMoney(total)}</Typography>
          </Stack>
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        {day.canManage && (
          <Button variant="contained" onClick={submit} disabled={save.isPending}>
            Kaydet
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
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Günlük ciro gir</DialogTitle>
      <DialogContent sx={{ pb: 0 }}>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <FinanceBranchSelect branches={branches} value={branchId} onChange={setBranchId} required fullWidth />
          <DayField label="İş günü" value={date} onChange={setDate} max={todayKey()} required fullWidth />
          {day.isPending && !!branchId && !!date && <Loading rows={2} />}
          <ErrorAlert error={day.error} />
        </Stack>
      </DialogContent>
      {day.data ? (
        <DayForm key={`${day.data.branchId}|${day.data.businessDate}|${day.data.total}`} day={day.data} onClose={onClose} />
      ) : (
        <DialogActions>
          <Button onClick={onClose}>Vazgeç</Button>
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
        title="Elle günlük ciro"
        subtitle="Kasası bağlı olmayan şubeler için günün cirosunu ödeme kalemlerine göre girin. Gider ve kâr raporları bu tutarı kullanır."
        action={
          data?.canCreate && (
            <Button data-tour="muh-ciro-yeni" variant="contained" startIcon={<AddIcon />} onClick={() => setEditing({ branchId: startBranch, day: todayKey() })}>
              Ciro gir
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
              ? 'Kasadan satış verisi gelen günlerde elle ciro raporlara girmez: iki kaynak hiçbir zaman toplanmaz. Elle girilen ciro Satışlar ekranında görünmez; yalnızca gider ve kasa raporlarında kullanılır.'
              : 'Satış ve kasa modülü kapalı: gider ve kasa raporları yalnızca burada girilen ciroyu kullanır.'}
          </Alert>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 6, md: 4 }}>
              <StatTile label="Raporlara giren elle ciro" value={fmtMoney(data.total)} note={`${data.items.length - data.ignoredCount} gün`} />
            </Grid>
            <Grid size={{ xs: 6, md: 4 }}>
              <StatTile label="Sayılmayan gün" value={String(data.ignoredCount)} note="Kasa verisi olduğu için" />
            </Grid>
          </Grid>
          {data.items.length === 0 ? (
            <EmptyState title="Bu aralıkta elle girilen ciro yok" text="Kasa bağlantısı olmayan şubelerde günün cirosunu buradan girin." />
          ) : (
            <TableContainer component={Card}>
              <Table data-tour="muh-ciro-tablo" size="small" aria-label="Elle girilen günlük cirolar">
                <TableHead>
                  <TableRow>
                    <TableCell>Gün</TableCell>
                    <TableCell>Şube</TableCell>
                    <TableCell align="right">Ciro</TableCell>
                    <TableCell>Durum</TableCell>
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>Giren</TableCell>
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
                        {r.ignored ? <StatusBadge status="behind" label={`Sayılmıyor: kasa verisi var${r.tillNet !== null ? ` (${fmtMoney(r.tillNet)})` : ''}`} /> : <StatusBadge status="ontrack" label={r.originLabel} />}
                      </TableCell>
                      <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{r.enteredByName ?? '–'}</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                        <Button size="small" onClick={() => setEditing({ branchId: r.branchId, day: r.businessDate })} aria-label={`${r.branchName} ${fmtDate(r.businessDate)} cirosunu ${r.canManage ? 'düzenle' : 'aç'}`}>
                          {r.canManage ? 'Düzenle' : 'Aç'}
                        </Button>
                        {r.canManage && (
                          <Button size="small" color="error" onClick={() => setDeleting(r)} aria-label={`${r.branchName} ${fmtDate(r.businessDate)} cirosunu sil`}>
                            Sil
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
        title="Ciro kaydı silinsin mi?"
        text={deleting ? `${deleting.branchName} şubesinin ${fmtDate(deleting.businessDate)} günü için girilen ${fmtMoney(deleting.total)} ciro silinir.` : ''}
        confirmLabel="Sil"
        danger
        busy={remove.isPending}
        error={remove.error}
        onConfirm={() => deleting && remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
        onClose={() => setDeleting(null)}
      />
    </>
  );
}
