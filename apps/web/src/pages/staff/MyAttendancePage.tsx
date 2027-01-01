import { ApiError } from '../../api/client';
import LoginIcon from '@mui/icons-material/Login';
import LogoutIcon from '@mui/icons-material/Logout';
import FreeBreakfastIcon from '@mui/icons-material/FreeBreakfastOutlined';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import QrCodeScannerIcon from '@mui/icons-material/QrCodeScanner';
import { Alert, Box, Button, Card, CardContent, Divider, List, ListItem, ListItemText, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import type { ConfirmRequired } from '../../api/phase41';
import type { AttendanceBreak, AttendanceRecord } from '../../api/types';
import { ErrorAlert, Loading } from '../../components/common';
import { fmtDay, fmtDuration, minutesBetween, timeOf } from '../../lib/format';
import { getPosition } from '../../lib/geo';
import { confirmRequired } from '../../lib/phase41';
import { useAccountMutation, useAttendanceMe } from '../../lib/queries';
import { AllowanceLine, AttendanceExtras, CodeEntry, SecondConfirmDialog } from './AttendanceExtras';
import { myAttendanceStats } from './myAttendanceInsights';
import { DepartmentChoice } from './DepartmentChoice';
import { StaffShell } from './StaffShell';
import { t as translate } from '../../i18n';

function useNow(intervalMs = 30_000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

export function MyAttendancePage() {
  const me = useAttendanceMe();
  const now = useNow();
  // Keep a deliberate override only while the same shift is current.
  const [choice, choose] = useState<{suggestion?:string|null; id:string}>();
  useEffect(() => {
    if (me.data?.open || (choice && (choice.suggestion !== me.data?.suggestedBranchId ||
      (choice.id && !me.data?.branches.some(b => b.id === choice.id))))) choose(undefined);
  }, [choice, me.data]);
  const [locating, setLocating] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const clockIn = useAccountMutation((api, body: object) => api.post<AttendanceRecord>('/attendance/clock-in', body), ['attendance-me', 'attendance']);
  const clockOut = useAccountMutation((api, body: object) => api.post<AttendanceRecord>('/attendance/clock-out', body), ['attendance-me', 'attendance', 'breaks']);
  const [breakTypeId, setBreakTypeId] = useState('');
  // İkinci onay (41. aşama): sunucu sorarsa aynı istek onayla yinelenir.
  const [confirm, setConfirm] = useState<{ need: ConfirmRequired; direction: 'in' | 'out'; body: object } | null>(null);
  const ask = (direction: 'in' | 'out', body: object) => (err: unknown) => {
    if (err instanceof ApiError && err.code === 'ATTENDANCE_BRANCH_CHANGED') {
      setConfirm(null);
      choose(undefined);
      void me.refetch();
      return;
    }
    const need = confirmRequired(err);
    if (need) setConfirm({ need, direction, body });
  };
  const startBreak = useAccountMutation((api, body: object) => api.post<AttendanceBreak>('/attendance/break/start', body), ['attendance-me', 'attendance', 'breaks']);
  const endBreak = useAccountMutation((api) => api.post<AttendanceBreak>('/attendance/break/end', {}), ['attendance-me', 'attendance', 'breaks']);

  if (me.isPending) return <StaffShell title={translate('Giriş - çıkış')}><Loading /></StaffShell>;
  if (me.isError) return <StaffShell title={translate('Giriş - çıkış')}><ErrorAlert error={me.error} /></StaffShell>;

  const { open, branches, recent, upcomingShifts } = me.data;
  const breakTypes = me.data.breakTypes ?? [];
  const suggested = branches.find(b => b.id === me.data.suggestedBranchId);
  const manual = choice && choice.suggestion === me.data.suggestedBranchId;
  const selected = branches.length === 1 ? branches[0] : manual ? branches.find(b => b.id === choice.id) : suggested;
  const openBranch = open ? branches.find((b) => b.id === open.branchId) : undefined;
  const effective = open ? openBranch : selected;
  const codeEnabled = effective?.codeEntryEnabled ?? (branches.some(b => b.codeEntryEnabled !== undefined)
    ? branches.some(b => b.codeEntryEnabled) : me.data.policy?.codeEntryEnabled !== false);
  const busy = locating || clockIn.isPending || clockOut.isPending || startBreak.isPending || endBreak.isPending;
  const openBreak = open?.openBreak ?? null;
  const typesHere = openBranch ? breakTypes.filter((t) => t.businessId === openBranch.businessId) : [];
  const breakNow = openBreak ? Math.max(0, minutesBetween(openBreak.startedAt, now)) : 0;
  const breakLong = openBreak ? breakNow > openBreak.limitMinutes : false;
  const nextShift = upcomingShifts.find(shift => new Date(shift.endsAt) > now);

  async function doClockIn() {
    setLocalError(null);
    clockIn.reset();
    if (!selected) {
      setLocalError(translate('Hangi şubede olduğunuzu seçin.'));
      return;
    }
    let pos = null;
    if (selected.requiresLocation) {
      setLocating(true);
      pos = await getPosition();
      setLocating(false);
      if (!pos) {
        setLocalError(translate('Konumunuz alınamadı. Tarayıcıda konum iznini açıp tekrar deneyin.'));
        return;
      }
    }
    const body = { branchId: selected.id, ...(!manual && branches.length > 1 ? {automaticBranch:true} : {}), ...(pos ?? {}) };
    clockIn.mutate(body, { onError: ask('in', body) });
  }

  async function doClockOut() {
    setLocalError(null);
    clockOut.reset();
    let pos = null;
    if (openBranch?.requiresLocation) {
      setLocating(true);
      pos = await getPosition(5_000);
      setLocating(false);
    }
    const body = pos ?? {};
    clockOut.mutate(body, { onError: ask('out', body) });
  }

  return (
    <StaffShell title={translate('Giriş - çıkış')}>
      <Card>
        <CardContent sx={{ textAlign: 'center', py: 4 }}>
          <Typography variant="h3" component="p" fontWeight={700} aria-label={translate('Şu anki saat')}>
            {timeOf(now)}
          </Typography>
          <Typography color="text.secondary">{fmtDay(now)}</Typography>
          {me.data.missingClockOut && (
            <Alert severity="warning" sx={{ mt: 2, textAlign: 'left' }}>
              {translate('{zaman} girişinizin ({sube}) çıkışı yapılmamış. Bu kaydın süresi sayılmıyor; çıkış saatini yöneticiniz girecek. Bugün için yeniden giriş yapabilirsiniz.', { zaman: `${fmtDay(me.data.missingClockOut.clockInAt)} ${timeOf(me.data.missingClockOut.clockInAt)}`, sube: me.data.missingClockOut.branchName })}
            </Alert>
          )}
          {open ? (
            <Alert severity="success" icon={false} sx={{ mt: 2, justifyContent: 'center' }}>
              {translate('{saat} itibarıyla {sube} şubesindesiniz · {sure}', { saat: timeOf(open.clockInAt), sube: open.branchName, sure: fmtDuration(minutesBetween(open.clockInAt, now)) })}
            </Alert>
          ) : (
            <Typography sx={{ mt: 2 }} color="text.secondary">
              {translate('Şu an giriş yapılmış değil.')}
            </Typography>
          )}

          <DepartmentChoice key={open?.id} me={me.data} />

          {!open && selected && (
            <Stack direction="row" alignItems="center" justifyContent="center" flexWrap="wrap" gap={1} mt={1}>
              <Typography fontWeight={600}>{selected.businessName} · {selected.name}</Typography>
              {branches.length > 1 && <Button disabled={busy} onClick={() => {
                choose({suggestion:me.data.suggestedBranchId,id:''});
                setLocalError(null);
                clockIn.reset();
              }}>{translate('Şubeyi değiştir')}</Button>}
            </Stack>
          )}
          {!open && !selected && branches.length > 1 && (
            <TextField select fullWidth label={translate('Şube')} value="" disabled={busy}
              helperText={!manual ? translate('Vardiya planından tek bir şube belirlenemedi. Bugün çalıştığınız şubeyi seçin.') : undefined}
              onChange={(e) => {
              choose({suggestion:me.data.suggestedBranchId,id:e.target.value});
              setLocalError(null);
              clockIn.reset();
            }} sx={{ mt: 2, textAlign: 'left' }}>
              {branches.map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.businessName} · {b.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          {!open && branches.length === 0 && (
            <Alert severity="info" sx={{ mt: 2 }}>
              {translate('Henüz bir şubeye bağlı değilsiniz. Yöneticinizle görüşün.')}
            </Alert>
          )}
          {!open && selected?.requiresLocation && (
            <Stack direction="row" spacing={0.5} justifyContent="center" alignItems="center" sx={{ mt: 1.5 }} color="text.secondary">
              <PlaceIcon fontSize="small" />
              <Typography variant="body2">{translate('Giriş için şubenin {metre} m yakınında olmalısınız.', { metre: selected.radiusM ?? '' })}</Typography>
            </Stack>
          )}

          {openBreak && (
            <Alert severity={breakLong ? 'warning' : 'info'} icon={<FreeBreakfastIcon />} sx={{ mt: 1.5, justifyContent: 'center' }} role="status">
              {openBreak.typeName ? translate('{saat} itibarıyla {tur} molası', { saat: timeOf(openBreak.startedAt), tur: openBreak.typeName }) : translate('{saat} itibarıyla moladasınız', { saat: timeOf(openBreak.startedAt) })} · {fmtDuration(breakNow)}
              {breakLong && translate(' · {limitMinutes} dakikayı geçti', { limitMinutes: openBreak.limitMinutes })}
            </Alert>
          )}

          {open && <AllowanceLine allowance={me.data.breakAllowance} />}

          <Box sx={{ mt: 3 }}>
            {localError && <Alert severity="error" sx={{ mb: 2 }}>{localError}</Alert>}
            <ErrorAlert error={[clockIn.error, clockOut.error, startBreak.error, endBreak.error].find((e) => e && !confirmRequired(e)) ?? null} />
            {open && (
              <Box sx={{ mb: 2 }}>
                {openBreak ? (
                  <Button size="large" variant="contained" startIcon={<PlayArrowIcon />} onClick={() => endBreak.mutate(undefined)} disabled={busy} sx={{ px: 6, py: 1.5 }}>
                    {translate('Molayı bitir')}
                  </Button>
                ) : me.data.policy?.breaksEnabled === false ? (
                  <Typography>{translate('Bu işletmede yeni mola başlatma kapalı.')}</Typography>
                ) : (
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} justifyContent="center" alignItems="center">
                    {typesHere.length > 0 && (
                      <TextField select size="small" label={translate('Mola türü')} value={breakTypeId} onChange={(e) => setBreakTypeId(e.target.value)} sx={{ minWidth: 180, textAlign: 'left' }}>
                        <MenuItem value="">{translate('Genel mola')}</MenuItem>
                        {typesHere.map((t) => (
                          <MenuItem key={t.id} value={t.id}>
                            {t.name} {t.paid ? translate('(ücretli)') : translate('(ücretsiz)')}
                          </MenuItem>
                        ))}
                      </TextField>
                    )}
                    <Button
                      variant="outlined"
                      startIcon={<FreeBreakfastIcon />}
                      onClick={() => startBreak.mutate(breakTypeId && typesHere.some((t) => t.id === breakTypeId) ? { breakTypeId } : {})}
                      disabled={busy}
                    >
                      {translate('Mola başlat')}
                    </Button>
                  </Stack>
                )}
              </Box>
            )}
            {open ? (
              <Button size="large" variant="contained" color="error" startIcon={<LogoutIcon />} onClick={() => void doClockOut()} disabled={busy} sx={{ px: 6, py: 1.5 }}>
                {translate('Çıkış yap|mesai')}
              </Button>
            ) : (
              <Button size="large" variant="contained" color="success" startIcon={<LoginIcon />} onClick={() => void doClockIn()} disabled={busy || !selected} sx={{ px: 6, py: 1.5 }}>
                {translate('Giriş yap|mesai')}
              </Button>
            )}
            {locating && (
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                {translate('Konumunuz alınıyor…')}
              </Typography>
            )}
            {branches.length > 0 && (
              <Box sx={{ mt: 2 }}>
                <Button component={RouterLink} to="/m/qr" startIcon={<QrCodeScannerIcon />} disabled={busy}>
                  {translate('Kiosk QR\'ı ile')}{' '}{open ? translate('çıkış') : translate('giriş')}
                </Button>
                {codeEnabled && <CodeEntry branchId={branches.length > 1 ? effective?.id : undefined} key={[clockIn, clockOut, startBreak, endBreak].map(m => m.submittedAt).join('-')} />}
              </Box>
            )}
          </Box>
        </CardContent>
      </Card>

      {confirm && (
        <SecondConfirmDialog
          need={confirm.need}
          busy={clockIn.isPending || clockOut.isPending}
          error={confirm.direction === 'in' ? clockIn.error : clockOut.error}
          onClose={() => setConfirm(null)}
          onConfirm={(a) => (confirm.direction === 'in' ? clockIn : clockOut).mutate({ ...confirm.body, ...a }, { onSuccess: () => setConfirm(null), onError: ask(confirm.direction, confirm.body) })}
        />
      )}

      <AttendanceExtras me={me.data} selectedBranchId={effective?.id} />

      {nextShift && (
        <Card sx={{ mt: 2 }}>
          <CardContent>
            <Typography variant="overline" color="text.secondary">
              {translate('Sıradaki vardiya')}
            </Typography>
            <Typography fontWeight={600}>
              {fmtDay(nextShift.startsAt)} · {timeOf(nextShift.startsAt)} – {timeOf(nextShift.endsAt)}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {nextShift.branchName}
            </Typography>
          </CardContent>
        </Card>
      )}

      <Typography variant="subtitle1" fontWeight={700} sx={{ mt: 3, mb: 1 }}>
        {translate('Son 14 gün')}
      </Typography>
      {recent.length > 0 && <RecentSummary records={recent} />}
      {recent.length === 0 ? (
        <Typography color="text.secondary">{translate('Kayıt yok.')}</Typography>
      ) : (
        <Card>
          <List disablePadding>
            {recent.map((r, i) => (
              <Box key={r.id}>
                {i > 0 && <Divider component="li" />}
                <ListItem>
                  <ListItemText
                    primary={`${fmtDay(r.clockInAt)} · ${timeOf(r.clockInAt)} – ${r.missingClockOut ? translate('çıkış yapılmadı') : r.clockOutAt ? timeOf(r.clockOutAt) : translate('devam ediyor')}`}
                    secondary={`${r.branchName}${r.departmentName ? ` · ${r.departmentName}` : ''}${r.breakMinutes ? translate(' · mola {sure}', { sure: fmtDuration(r.breakMinutes) }) : ''}${r.edited ? translate(' · yönetici düzeltti') : ''}`}
                  />
                  {r.clockOutAt && !r.missingClockOut && (
                    <Typography variant="body2" title={r.unpaidBreakMinutes ? translate('Ücretsiz molalar düşülmüş net süre') : undefined}>
                      {fmtDuration(r.netMinutes ?? minutesBetween(r.clockInAt, r.clockOutAt))}
                    </Typography>
                  )}
                </ListItem>
              </Box>
            ))}
          </List>
        </Card>
      )}
    </StaffShell>
  );
}

function RecentSummary({ records }: { records: AttendanceRecord[] }) {
  const s = myAttendanceStats(records);
  const diff = s.thisWeekMinutes - s.lastWeekMinutes;
  const items = [
    { label: translate('Çalışılan gün'), value: String(s.days), note: s.days ? translate('günde ortalama {sure}', { sure: fmtDuration(s.avgMinutes) }) : '' },
    { label: translate('Net çalışma'), value: fmtDuration(s.netMinutes), note: s.breakMinutes ? translate('{sure} mola', { sure: fmtDuration(s.breakMinutes) }) : translate('mola yok') },
    {
      label: translate('Bu hafta'),
      value: fmtDuration(s.thisWeekMinutes),
      note: s.lastWeekMinutes ? translate('geçen hafta {sure}{deger}', { sure: fmtDuration(s.lastWeekMinutes), deger: diff ? (diff > 0 ? ', daha fazla' : ', daha az') : '' }) : '',
    },
  ];
  return (
    <Card component="section" aria-label={translate('Son 14 gün özeti')} sx={{ mb: 1.5 }}>
      <CardContent>
        <Stack direction="row" spacing={2} justifyContent="space-between">
          {items.map((it) => (
            <Box key={it.label} sx={{ minWidth: 0 }}>
              <Typography variant="caption" color="text.secondary">
                {it.label}
              </Typography>
              <Typography fontWeight={700}>{it.value}</Typography>
              {it.note && (
                <Typography variant="caption" color="text.secondary" component="div">
                  {it.note}
                </Typography>
              )}
            </Box>
          ))}
        </Stack>
        {(s.missing > 0 || s.edited > 0) && (
          <Typography variant="body2" color={s.missing ? 'warning.main' : 'text.secondary'} sx={{ mt: 1.5 }}>
            {[s.missing && translate('{missing} kayıtta çıkış yapılmadı; yöneticinize bildirin', { missing: s.missing }), s.edited && translate('{edited} kaydı yönetici düzeltti', { edited: s.edited })].filter(Boolean).join(' · ')}.
          </Typography>
        )}
      </CardContent>
    </Card>
  );
}
