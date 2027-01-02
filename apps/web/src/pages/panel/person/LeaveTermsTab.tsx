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
import { dayKey, fmtDate, fmtPct } from '../../../lib/format';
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
import { useSafePost } from '../../../lib/safePost';
import { Row, SimpleTable } from '../SalesInsights';
import type { PersonTabProps } from './parts';
import { t, tx, signMark } from '../../../i18n';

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
    <Box sx={{ mb: 2 }} component="section" aria-label={t('İzin bakiyesi')}>
      {b.status !== 'OK' || !c ? (
        <Alert severity="warning">{balanceSentence(b)}{' '}{t('Özlük bilgileri sekmesinden işe giriş tarihini girin.')}</Alert>
      ) : (
        <>
          <Grid container spacing={1.5} sx={{ mb: 1.5 }}>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Kalan yıllık izin')} value={fmtDays(c.remaining)} trend={c.remaining < 0 ? 'bad' : 'neutral'} note={b.pendingTotal ? t('{gun} onay bekliyor', { gun: fmtDays(b.pendingTotal) }) : t('bekleyen talep yok')} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile
                label={t('Bu yılın hakkı')}
                value={fmtDays(c.entitled)}
                note={t('{n}. kıdem yılı', { n: c.serviceYears }) + (c.personal ? ' · ' + t('kişiye özel') : '') + (c.ageMinimum ? ' · ' + t('yaş nedeniyle en az 20') : '')}
              />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Devreden')} value={fmtDays(c.carriedIn)} note={t('düzeltme {n} gün', { n: fmtNum(c.adjustments) })} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Kullanılan')} value={fmtDays(c.used)} note={t('izin yılı {bas} – {bit}', { bas: fmtDate(c.from), bit: fmtDate(c.to) })} />
            </Grid>
          </Grid>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            {balanceSentence(b)}
          </Typography>
          {b.years.length > 1 && (
            <SimpleTable label={t('Yıllara göre izin bakiyesi')} head={[t('İzin yılı'), t('Hak'), t('Devreden'), t('Düzeltme'), t('Kullanılan'), t('Kalan')]}>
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
        <Typography fontWeight={700}>{t('Bakiye düzeltmeleri')}</Typography>
        <Box sx={{ flex: 1 }} />
        {b.canManage && (
          <Button size="small" onClick={() => setAdding(true)}>
            {t('Düzeltme ekle')}
          </Button>
        )}
      </Stack>
      {b.adjustments.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {t('Düzeltme yok. Önceki sistemden gelen bakiye ya da ücreti ödenen izin günleri buraya girilir.')}
        </Typography>
      ) : (
        <SimpleTable label={t('Bakiye düzeltmeleri')} head={[t('Tarih'), t('Tür'), t('Gün'), t('Açıklama'), '']}>
          {b.adjustments.map((a) => (
            <Row
              key={a.id}
              cells={[
                fmtDate(a.effectiveOn),
                t(ADJUSTMENT_KIND_LABEL[a.kind]),
                `${a.days > 0 ? signMark('+') : ''}${fmtNum(a.days)}`,
                [a.note, a.createdBy].filter(Boolean).join(' · '),
                b.canManage ? (
                  <Tooltip key="d" title={t('Düzeltmeyi kaldır')}>
                    <IconButton size="small" aria-label={t('Düzeltmeyi kaldır')} onClick={() => setRemoving(a)}>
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
        title={t('Düzeltme kaldırılsın mı?')}
        text={removing ? t('{tarih} tarihli {n} günlük düzeltme kaldırılır; bakiye yeniden hesaplanır. İşlem kayda geçer.', { tarih: fmtDate(removing.effectiveOn), n: fmtNum(removing.days) }) : ''}
        confirmLabel={t('Kaldır')}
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
  const safe = useSafePost();
  const save = useAccountMutation((api, body: object) => safe.post(api, `/leave-balances/${membershipId}/adjustments`, body), LEAVE_KEYS);
  const n = Number(days.replace(',', '.'));
  const valid = days.trim() !== '' && Number.isFinite(n) && (n !== 0 || kind === 'OPENING') && note.trim().length >= 3;
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{t('Bakiye düzeltmesi')}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={save.error} />
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField select label={t('Tür')} value={kind} onChange={(e) => setKind(e.target.value as LeaveAdjustmentKind)}>
            {(Object.keys(ADJUSTMENT_KIND_LABEL) as LeaveAdjustmentKind[]).map((k) => (
              <MenuItem key={k} value={k}>
                {t(ADJUSTMENT_KIND_LABEL[k])}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            label={t('Gün')}
            value={days}
            onChange={(e) => setDays(e.target.value)}
            helperText={kind === 'PAID_OUT' ? t('Ücreti ödenen gün bakiyeden düşer.') : kind === 'OPENING' ? t('Ekranda görünen kalan gün ile gerçekte kalan arasındaki farkı yazın: 28 görünüyor ama 10 günü kaldıysa -18. Doğruysa 0 yazın.') : t('Eklemek için artı, düşmek için eksi yazın (ör. 2 ya da -1,5).')}
            slotProps={{ htmlInput: { inputMode: 'decimal' } }}
          />
          <TextField type="date" label={t('Geçerli olduğu gün')} value={effectiveOn} onChange={(e) => setEffectiveOn(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} helperText={t('Hangi izin yılına yazılacağını bu gün belirler.')} />
          <TextField label={t('Açıklama')} value={note} onChange={(e) => setNote(e.target.value)} required multiline minRows={2} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={!valid || save.isPending} onClick={() => save.mutate({ kind, days: n, effectiveOn, note: note.trim() }, { onSuccess: onClose })}>
          {t('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

const STATE_LABEL: Record<WorkConditionVersion['state'], string> = { CURRENT: tx('Geçerli'), UPCOMING: tx('İleri tarihli'), PAST: tx('Geçmiş') };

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
                {c.source === 'default' ? t('Hesabın varsayılan koşulu uygulanıyor.') : t('{tarih} tarihinden beri geçerli.', { tarih: fmtDate(c.effectiveFrom!) })}{' '}{t('Haftalık {sure}.', { sure: fmtHours(w.weeklyMinutes) })}
                {w.offWeekdays.length ? ' ' + t('İzin günü: {gunler}.', { gunler: w.offWeekdays.map((d) => t(weekdayName(d))).join(', ') }) : ''}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {t('Yıllık izin:')}{' '}{c.annualLeaveDays !== null ? t('{n} gün (kişiye özel)', { n: c.annualLeaveDays }) : w.legalAnnualLeaveDays !== null ? t('{n} gün (kıdeme göre)', { n: w.legalAnnualLeaveDays }) : t('işe giriş tarihi yok')}
                {c.overtimeRatePct !== null ? ' · ' + t('fazla mesai katsayısı %{n}', { n: c.overtimeRatePct }) : ''}
              </Typography>
            </Box>
            {w.canEdit && (
              <Button variant="contained" onClick={() => setEditing('new')}>
                {t('Yeni koşul ekle')}
              </Button>
            )}
          </Stack>
        </CardContent>
      </Card>
      <Typography variant="body2" color="text.secondary">
        {t('Koşullar tarihlidir: yeni koşul girildiği günden sonrasına uygulanır, geçmiş puantaj ve bakiye eski koşulla hesaplanır. İzin günü sayımı, puantaj ve ücret tahmini bu bilgiyi kullanır.')}
      </Typography>
      {w.versions.length === 0 ? (
        <Card>
          <EmptyState title={t('Kişiye özel koşul yok')} text={t('Varsayılan: haftada {n} gün, günde {sure}.', { n: w.defaults.weeklyDays, sure: fmtHours(w.defaults.dailyMinutes) })} />
        </Card>
      ) : (
        <SimpleTable label={t('Çalışma koşulu geçmişi')} head={[t('Geçerlilik'), t('Haftalık gün'), t('Günlük süre'), t('Hafta tatili'), t('Yıllık izin'), t('Katsayı'), t('Not'), '']}>
          {w.versions.map((v) => (
            <Row
              key={v.id}
              cells={[
                <Stack key="d" direction="row" spacing={1} alignItems="center">
                  <span>{fmtDate(v.effectiveFrom)}</span>
                  <Chip size="small" label={t(STATE_LABEL[v.state])} color={v.state === 'CURRENT' ? 'primary' : 'default'} variant={v.state === 'CURRENT' ? 'filled' : 'outlined'} />
                </Stack>,
                v.weeklyDays,
                fmtHours(v.dailyMinutes),
                v.paidWeeklyOff ? t('Ücretli') : t('Ücretsiz'),
                v.annualLeaveDays === null ? t('Kıdeme göre') : (
                  <Typography key="a" component="span" color={v.belowLegal ? 'error' : undefined} fontSize="inherit">
                    {t('{n} gün', { n: v.annualLeaveDays })}{v.belowLegal ? ' ' + t('(yasal hakkın altında)') : ''}
                  </Typography>
                ),
                v.overtimeRatePct === null ? t('İşletmenin') : fmtPct(v.overtimeRatePct, 2),
                v.note ?? '',
                w.canEdit ? (
                  <Stack key="x" direction="row" spacing={0.5} justifyContent="flex-end">
                    <Button size="small" onClick={() => setEditing(v)}>
                      {t('Düzenle')}
                    </Button>
                    <IconButton size="small" aria-label={t('Koşulu kaldır')} onClick={() => setRemoving(v)}>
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
        title={t('Koşul kaldırılsın mı?')}
        text={removing ? t('{tarih} tarihli koşul kaldırılır; o tarihten sonrası bir önceki koşulla hesaplanır.', { tarih: fmtDate(removing.effectiveFrom) }) : ''}
        confirmLabel={t('Kaldır')}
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
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{version ? t('Çalışma koşulunu düzenle') : t('Yeni çalışma koşulu')}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={save.error} />
        <Grid container spacing={2} sx={{ mt: 0.5 }}>
          <Grid size={{ xs: 12, sm: 6 }}>
            <TextField fullWidth type="date" label={t('Geçerlilik başlangıcı')} value={effectiveFrom} disabled={!!version} onChange={(e) => setEffectiveFrom(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
          </Grid>
          <Grid size={{ xs: 6, sm: 3 }}>
            <TextField fullWidth type="number" label={t('Haftalık gün')} value={weeklyDays} onChange={(e) => setWeeklyDays(e.target.value)} slotProps={{ htmlInput: { min: 1, max: 7 } }} />
          </Grid>
          <Grid size={{ xs: 6, sm: 3 }}>
            <TextField fullWidth label={t('Günlük saat')} value={dailyHours} onChange={(e) => setDailyHours(e.target.value)} slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
          </Grid>
          <Grid size={{ xs: 12, sm: 6 }}>
            <TextField
              fullWidth
              type="number"
              label={t('Yıllık izin günü (kişiye özel)')}
              value={annual}
              onChange={(e) => setAnnual(e.target.value)}
              helperText={below ? t('Yasal hakkın ({n} gün) altında.', { n: data.legalAnnualLeaveDays ?? '' }) : t('Boş: kıdeme göre hesaplanır.')}
              error={below}
            />
          </Grid>
          <Grid size={{ xs: 12, sm: 6 }}>
            <TextField fullWidth type="number" label={t('Fazla mesai katsayısı (%)')} value={rate} onChange={(e) => setRate(e.target.value)} helperText={t('Boş: işletmenin katsayısı. 150 = 1,5 kat.')} slotProps={{ htmlInput: { min: 100, max: 500 } }} />
          </Grid>
          <Grid size={12}>
            <FormControlLabel control={<Checkbox checked={paidWeeklyOff} onChange={(e) => setPaidWeeklyOff(e.target.checked)} />} label={t('Hafta tatili ücretli')} />
          </Grid>
          <Grid size={12}>
            <TextField fullWidth label={t('Not')} value={note} onChange={(e) => setNote(e.target.value)} />
          </Grid>
        </Grid>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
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
          {t('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
