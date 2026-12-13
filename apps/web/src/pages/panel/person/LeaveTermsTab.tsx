/**
 * Personel kartında izin bakiyesi (P29) ve tarihli çalışma koşulları (P32), 40. aşama.
 */
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Grid,
  IconButton,
  MenuItem,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useState } from 'react';

import type { LeaveAdjustment, LeaveAdjustmentKind, WorkConditions, WorkConditionVersion } from '../../../api/leaveTerms';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { StatTile } from '../../../components/ui';
import { dayKey, fmtDate } from '../../../lib/format';
import {
  ADJUSTMENT_KIND_LABEL,
  balanceSentence,
  conditionText,
  fmtDays,
  fmtHours,
  fmtNum,
  LEAVE_KEYS,
  usePersonLeaveBalance,
  useWorkConditions,
  weekdayName,
} from '../../../lib/leaveTerms';
import { useAccountMutation } from '../../../lib/queries';
import { Row, SimpleTable } from '../SalesInsights';
import type { PersonTabProps } from './parts';

/** İzinler sekmesinin üstündeki bakiye bölümü. */
export function LeaveBalanceSection({ id }: { id: string }) {
  const balance = usePersonLeaveBalance(id);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<LeaveAdjustment | null>(null);
  const remove = useAccountMutation((api, adjId: string) => api.delete(`/leave-adjustments/${adjId}`), LEAVE_KEYS);
  if (balance.isPending) return <Loading rows={1} />;
  if (balance.error) return <ErrorAlert error={balance.error} />;
  const b = balance.data!;
  const c = b.current;
  return (
    <Box sx={{ mb: 2 }} component="section" aria-label="İzin bakiyesi">
      {b.status !== 'OK' || !c ? (
        <Alert severity="warning">{balanceSentence(b)} Özlük bilgileri sekmesinden işe giriş tarihini girin.</Alert>
      ) : (
        <>
          <Grid container spacing={1.5} sx={{ mb: 1.5 }}>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Kalan yıllık izin" value={fmtDays(c.remaining)} trend={c.remaining < 0 ? 'bad' : 'neutral'} note={b.pendingTotal ? `${fmtDays(b.pendingTotal)} onay bekliyor` : 'bekleyen talep yok'} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile
                label="Bu yılın hakkı"
                value={fmtDays(c.entitled)}
                note={`${c.serviceYears}. kıdem yılı${c.personal ? ' · kişiye özel' : ''}${c.ageMinimum ? ' · yaş nedeniyle en az 20' : ''}`}
              />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Devreden" value={fmtDays(c.carriedIn)} note={`düzeltme ${fmtNum(c.adjustments)} gün`} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Kullanılan" value={fmtDays(c.used)} note={`izin yılı ${fmtDate(c.from)} – ${fmtDate(c.to)}`} />
            </Grid>
          </Grid>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            {balanceSentence(b)}
          </Typography>
          {b.years.length > 1 && (
            <SimpleTable label="Yıllara göre izin bakiyesi" head={['İzin yılı', 'Hak', 'Devreden', 'Düzeltme', 'Kullanılan', 'Kalan']}>
              {[...b.years].reverse().map((y) => (
                <Row
                  key={y.index}
                  cells={[`${fmtDate(y.from)} – ${fmtDate(y.to)}`, fmtNum(y.entitled), fmtNum(y.carriedIn), fmtNum(y.adjustments), fmtNum(y.used), fmtNum(y.remaining)]}
                />
              ))}
            </SimpleTable>
          )}
        </>
      )}
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mt: 2, mb: 1 }}>
        <Typography fontWeight={700}>Bakiye düzeltmeleri</Typography>
        <Box sx={{ flex: 1 }} />
        {b.canManage && (
          <Button size="small" onClick={() => setAdding(true)}>
            Düzeltme ekle
          </Button>
        )}
      </Stack>
      {b.adjustments.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          Düzeltme yok. Önceki sistemden gelen bakiye ya da ücreti ödenen izin günleri buraya girilir.
        </Typography>
      ) : (
        <SimpleTable label="Bakiye düzeltmeleri" head={['Tarih', 'Tür', 'Gün', 'Açıklama', '']}>
          {b.adjustments.map((a) => (
            <Row
              key={a.id}
              cells={[
                fmtDate(a.effectiveOn),
                ADJUSTMENT_KIND_LABEL[a.kind],
                `${a.days > 0 ? '+' : ''}${fmtNum(a.days)}`,
                [a.note, a.createdBy].filter(Boolean).join(' · '),
                b.canManage ? (
                  <Tooltip key="d" title="Düzeltmeyi kaldır">
                    <IconButton size="small" aria-label="Düzeltmeyi kaldır" onClick={() => setRemoving(a)}>
                      <DeleteIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                ) : (
                  ''
                ),
              ]}
            />
          ))}
        </SimpleTable>
      )}
      {adding && <AdjustmentDialog membershipId={id} onClose={() => setAdding(false)} />}
      <ConfirmDialog
        open={!!removing}
        title="Düzeltme kaldırılsın mı?"
        text={removing ? `${fmtDate(removing.effectiveOn)} tarihli ${fmtNum(removing.days)} günlük düzeltme kaldırılır; bakiye yeniden hesaplanır. İşlem kayda geçer.` : ''}
        confirmLabel="Kaldır"
        danger
        busy={remove.isPending}
        error={remove.error}
        onClose={() => setRemoving(null)}
        onConfirm={() => removing && remove.mutate(removing.id, { onSuccess: () => setRemoving(null) })}
      />
    </Box>
  );
}

function AdjustmentDialog({ membershipId, onClose }: { membershipId: string; onClose(): void }) {
  const [kind, setKind] = useState<LeaveAdjustmentKind>('OPENING');
  const [days, setDays] = useState('');
  const [effectiveOn, setEffectiveOn] = useState(dayKey(new Date()));
  const [note, setNote] = useState('');
  const save = useAccountMutation((api, body: object) => api.post(`/leave-balances/${membershipId}/adjustments`, body), LEAVE_KEYS);
  const n = Number(days.replace(',', '.'));
  const valid = days !== '' && Number.isFinite(n) && n !== 0 && note.trim().length >= 3;
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Bakiye düzeltmesi</DialogTitle>
      <DialogContent>
        <ErrorAlert error={save.error} />
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField select label="Tür" value={kind} onChange={(e) => setKind(e.target.value as LeaveAdjustmentKind)}>
            {(Object.keys(ADJUSTMENT_KIND_LABEL) as LeaveAdjustmentKind[]).map((k) => (
              <MenuItem key={k} value={k}>
                {ADJUSTMENT_KIND_LABEL[k]}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            label="Gün"
            value={days}
            onChange={(e) => setDays(e.target.value)}
            helperText={kind === 'PAID_OUT' ? 'Ücreti ödenen gün bakiyeden düşer.' : 'Eklemek için artı, düşmek için eksi yazın (ör. 2 ya da -1,5).'}
            slotProps={{ htmlInput: { inputMode: 'decimal' } }}
          />
          <TextField type="date" label="Geçerli olduğu gün" value={effectiveOn} onChange={(e) => setEffectiveOn(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} helperText="Hangi izin yılına yazılacağını bu gün belirler." />
          <TextField label="Açıklama" value={note} onChange={(e) => setNote(e.target.value)} required multiline minRows={2} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" disabled={!valid || save.isPending} onClick={() => save.mutate({ kind, days: n, effectiveOn, note: note.trim() }, { onSuccess: onClose })}>
          Kaydet
        </Button>
      </DialogActions>
    </Dialog>
  );
}

const STATE_LABEL: Record<WorkConditionVersion['state'], string> = { CURRENT: 'Geçerli', UPCOMING: 'İleri tarihli', PAST: 'Geçmiş' };

/** Çalışma koşulları sekmesi (P32). */
export function WorkConditionsTab({ id }: PersonTabProps) {
  const cond = useWorkConditions(id);
  const [editing, setEditing] = useState<WorkConditionVersion | 'new' | null>(null);
  const [removing, setRemoving] = useState<WorkConditionVersion | null>(null);
  const remove = useAccountMutation((api, vid: string) => api.delete(`/work-conditions/versions/${vid}`), [...LEAVE_KEYS, 'work-conditions']);
  if (cond.isPending) return <Loading />;
  if (cond.error) return <ErrorAlert error={cond.error} />;
  const w = cond.data!;
  const c = w.current;
  return (
    <Stack spacing={2}>
      <Card>
        <CardContent>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
            <Box sx={{ flex: 1 }}>
              <Typography fontWeight={700}>{conditionText(c)}</Typography>
              <Typography variant="body2" color="text.secondary">
                {c.source === 'default' ? 'Hesabın varsayılan koşulu uygulanıyor.' : `${fmtDate(c.effectiveFrom!)} tarihinden beri geçerli.`} Haftalık {fmtHours(w.weeklyMinutes)}.
                {w.offWeekdays.length ? ` İzin günü: ${w.offWeekdays.map(weekdayName).join(', ')}.` : ''}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                Yıllık izin: {c.annualLeaveDays !== null ? `${c.annualLeaveDays} gün (kişiye özel)` : w.legalAnnualLeaveDays !== null ? `${w.legalAnnualLeaveDays} gün (kıdeme göre)` : 'işe giriş tarihi yok'}
                {c.overtimeRatePct !== null ? ` · fazla mesai katsayısı %${c.overtimeRatePct}` : ''}
              </Typography>
            </Box>
            {w.canEdit && (
              <Button variant="contained" onClick={() => setEditing('new')}>
                Yeni koşul ekle
              </Button>
            )}
          </Stack>
        </CardContent>
      </Card>
      <Typography variant="body2" color="text.secondary">
        Koşullar tarihlidir: yeni koşul girildiği günden sonrasına uygulanır, geçmiş puantaj ve bakiye eski koşulla hesaplanır. İzin günü sayımı, puantaj ve ücret tahmini bu bilgiyi kullanır.
      </Typography>
      {w.versions.length === 0 ? (
        <Card>
          <EmptyState title="Kişiye özel koşul yok" text={`Varsayılan: haftada ${w.defaults.weeklyDays} gün, günde ${fmtHours(w.defaults.dailyMinutes)}.`} />
        </Card>
      ) : (
        <SimpleTable label="Çalışma koşulu geçmişi" head={['Geçerlilik', 'Haftalık gün', 'Günlük süre', 'Hafta tatili', 'Yıllık izin', 'Katsayı', 'Not', '']}>
          {w.versions.map((v) => (
            <Row
              key={v.id}
              cells={[
                <Stack key="d" direction="row" spacing={1} alignItems="center">
                  <span>{fmtDate(v.effectiveFrom)}</span>
                  <Chip size="small" label={STATE_LABEL[v.state]} color={v.state === 'CURRENT' ? 'primary' : 'default'} variant={v.state === 'CURRENT' ? 'filled' : 'outlined'} />
                </Stack>,
                v.weeklyDays,
                fmtHours(v.dailyMinutes),
                v.paidWeeklyOff ? 'Ücretli' : 'Ücretsiz',
                v.annualLeaveDays === null ? 'Kıdeme göre' : (
                  <Typography key="a" component="span" color={v.belowLegal ? 'error' : undefined} fontSize="inherit">
                    {v.annualLeaveDays} gün{v.belowLegal ? ' (yasal hakkın altında)' : ''}
                  </Typography>
                ),
                v.overtimeRatePct === null ? 'İşletmenin' : `%${v.overtimeRatePct}`,
                v.note ?? '',
                w.canEdit ? (
                  <Stack key="x" direction="row" spacing={0.5} justifyContent="flex-end">
                    <Button size="small" onClick={() => setEditing(v)}>
                      Düzenle
                    </Button>
                    <IconButton size="small" aria-label="Koşulu kaldır" onClick={() => setRemoving(v)}>
                      <DeleteIcon fontSize="small" />
                    </IconButton>
                  </Stack>
                ) : (
                  ''
                ),
              ]}
            />
          ))}
        </SimpleTable>
      )}
      {editing && <ConditionDialog data={w} version={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!removing}
        title="Koşul kaldırılsın mı?"
        text={removing ? `${fmtDate(removing.effectiveFrom)} tarihli koşul kaldırılır; o tarihten sonrası bir önceki koşulla hesaplanır.` : ''}
        confirmLabel="Kaldır"
        danger
        busy={remove.isPending}
        error={remove.error}
        onClose={() => setRemoving(null)}
        onConfirm={() => removing && remove.mutate(removing.id, { onSuccess: () => setRemoving(null) })}
      />
    </Stack>
  );
}

function ConditionDialog({ data, version, onClose }: { data: WorkConditions; version: WorkConditionVersion | null; onClose(): void }) {
  const base = version ?? { ...data.current, note: null };
  const [effectiveFrom, setEffectiveFrom] = useState(version?.effectiveFrom ?? dayKey(new Date()));
  const [weeklyDays, setWeeklyDays] = useState(String(base.weeklyDays));
  const [dailyHours, setDailyHours] = useState(fmtNum(base.dailyMinutes / 60));
  const [paidWeeklyOff, setPaidWeeklyOff] = useState(base.paidWeeklyOff);
  const [annual, setAnnual] = useState(base.annualLeaveDays === null ? '' : String(base.annualLeaveDays));
  const [rate, setRate] = useState(base.overtimeRatePct === null ? '' : String(base.overtimeRatePct));
  const [note, setNote] = useState(base.note ?? '');
  const save = useAccountMutation((api, body: object) => api.post(`/work-conditions/${data.membershipId}`, body), [...LEAVE_KEYS, 'work-conditions']);
  const hours = Number(dailyHours.replace(',', '.'));
  const days = Number(weeklyDays);
  const valid = Number.isInteger(days) && days >= 1 && days <= 7 && hours > 0 && hours <= 24 && !!effectiveFrom;
  const below = annual !== '' && data.legalAnnualLeaveDays !== null && Number(annual) < data.legalAnnualLeaveDays;
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{version ? 'Çalışma koşulunu düzenle' : 'Yeni çalışma koşulu'}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={save.error} />
        <Grid container spacing={2} sx={{ mt: 0.5 }}>
          <Grid size={{ xs: 12, sm: 6 }}>
            <TextField fullWidth type="date" label="Geçerlilik başlangıcı" value={effectiveFrom} disabled={!!version} onChange={(e) => setEffectiveFrom(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
          </Grid>
          <Grid size={{ xs: 6, sm: 3 }}>
            <TextField fullWidth type="number" label="Haftalık gün" value={weeklyDays} onChange={(e) => setWeeklyDays(e.target.value)} slotProps={{ htmlInput: { min: 1, max: 7 } }} />
          </Grid>
          <Grid size={{ xs: 6, sm: 3 }}>
            <TextField fullWidth label="Günlük saat" value={dailyHours} onChange={(e) => setDailyHours(e.target.value)} slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
          </Grid>
          <Grid size={{ xs: 12, sm: 6 }}>
            <TextField
              fullWidth
              type="number"
              label="Yıllık izin günü (kişiye özel)"
              value={annual}
              onChange={(e) => setAnnual(e.target.value)}
              helperText={below ? `Yasal hakkın (${data.legalAnnualLeaveDays} gün) altında.` : 'Boş: kıdeme göre hesaplanır.'}
              error={below}
            />
          </Grid>
          <Grid size={{ xs: 12, sm: 6 }}>
            <TextField fullWidth type="number" label="Fazla mesai katsayısı (%)" value={rate} onChange={(e) => setRate(e.target.value)} helperText="Boş: işletmenin katsayısı. 150 = 1,5 kat." slotProps={{ htmlInput: { min: 100, max: 500 } }} />
          </Grid>
          <Grid size={12}>
            <FormControlLabel control={<Checkbox checked={paidWeeklyOff} onChange={(e) => setPaidWeeklyOff(e.target.checked)} />} label="Hafta tatili ücretli" />
          </Grid>
          <Grid size={12}>
            <TextField fullWidth label="Not" value={note} onChange={(e) => setNote(e.target.value)} />
          </Grid>
        </Grid>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button
          variant="contained"
          disabled={!valid || save.isPending}
          onClick={() =>
            save.mutate(
              {
                effectiveFrom,
                weeklyDays: days,
                dailyMinutes: Math.round(hours * 60),
                paidWeeklyOff,
                annualLeaveDays: annual === '' ? null : Number(annual),
                overtimeRatePct: rate === '' ? null : Number(rate),
                note: note.trim() || undefined,
              },
              { onSuccess: onClose },
            )
          }
        >
          Kaydet
        </Button>
      </DialogActions>
    </Dialog>
  );
}
