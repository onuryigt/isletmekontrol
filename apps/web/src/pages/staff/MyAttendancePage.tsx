import LoginIcon from '@mui/icons-material/Login';
import LogoutIcon from '@mui/icons-material/Logout';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import QrCodeScannerIcon from '@mui/icons-material/QrCodeScanner';
import { Alert, Box, Button, Card, CardContent, Divider, List, ListItem, ListItemText, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import type { AttendanceRecord } from '../../api/types';
import { ErrorAlert, Loading } from '../../components/common';
import { fmtDay, fmtDuration, minutesBetween, timeOf } from '../../lib/format';
import { getPosition } from '../../lib/geo';
import { useAccountMutation, useAttendanceMe } from '../../lib/queries';
import { StaffShell } from './StaffShell';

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
  const [branchId, setBranchId] = useState('');
  const [locating, setLocating] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const clockIn = useAccountMutation((api, body: object) => api.post<AttendanceRecord>('/attendance/clock-in', body), ['attendance-me', 'attendance']);
  const clockOut = useAccountMutation((api, body: object) => api.post<AttendanceRecord>('/attendance/clock-out', body), ['attendance-me', 'attendance']);

  if (me.isPending) return <StaffShell title="Giriş - çıkış"><Loading /></StaffShell>;
  if (me.isError) return <StaffShell title="Giriş - çıkış"><ErrorAlert error={me.error} /></StaffShell>;

  const { open, branches, recent, upcomingShifts } = me.data;
  const selected = branches.length === 1 ? branches[0] : branches.find((b) => b.id === branchId);
  const openBranch = open ? branches.find((b) => b.id === open.branchId) : undefined;
  const busy = locating || clockIn.isPending || clockOut.isPending;
  const nextShift = upcomingShifts[0];

  async function doClockIn() {
    setLocalError(null);
    clockIn.reset();
    if (!selected) {
      setLocalError('Hangi şubede olduğunuzu seçin.');
      return;
    }
    let pos = null;
    if (selected.requiresLocation) {
      setLocating(true);
      pos = await getPosition();
      setLocating(false);
      if (!pos) {
        setLocalError('Konumunuz alınamadı. Tarayıcıda konum iznini açıp tekrar deneyin.');
        return;
      }
    }
    clockIn.mutate({ branchId: selected.id, ...(pos ?? {}) });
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
    clockOut.mutate(pos ?? {});
  }

  return (
    <StaffShell title="Giriş - çıkış">
      <Card>
        <CardContent sx={{ textAlign: 'center', py: 4 }}>
          <Typography variant="h3" component="p" fontWeight={700} aria-label="Şu anki saat">
            {timeOf(now)}
          </Typography>
          <Typography color="text.secondary">{fmtDay(now)}</Typography>
          {open ? (
            <Alert severity="success" icon={false} sx={{ mt: 2, justifyContent: 'center' }}>
              {timeOf(open.clockInAt)} itibarıyla {open.branchName} şubesindesiniz · {fmtDuration(minutesBetween(open.clockInAt, now))}
            </Alert>
          ) : (
            <Typography sx={{ mt: 2 }} color="text.secondary">
              Şu an giriş yapılmış değil.
            </Typography>
          )}

          {!open && branches.length > 1 && (
            <TextField select fullWidth label="Şube" value={branchId} onChange={(e) => setBranchId(e.target.value)} sx={{ mt: 2, textAlign: 'left' }}>
              {branches.map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.businessName} · {b.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          {!open && branches.length === 0 && (
            <Alert severity="info" sx={{ mt: 2 }}>
              Henüz bir şubeye bağlı değilsiniz. Yöneticinizle görüşün.
            </Alert>
          )}
          {!open && selected?.requiresLocation && (
            <Stack direction="row" spacing={0.5} justifyContent="center" alignItems="center" sx={{ mt: 1.5 }} color="text.secondary">
              <PlaceIcon fontSize="small" />
              <Typography variant="body2">Giriş için şubenin {selected.radiusM} m yakınında olmalısınız.</Typography>
            </Stack>
          )}

          <Box sx={{ mt: 3 }}>
            {localError && <Alert severity="error" sx={{ mb: 2 }}>{localError}</Alert>}
            <ErrorAlert error={clockIn.error ?? clockOut.error} />
            {open ? (
              <Button size="large" variant="contained" color="error" startIcon={<LogoutIcon />} onClick={() => void doClockOut()} disabled={busy} sx={{ px: 6, py: 1.5 }}>
                Çıkış yap
              </Button>
            ) : (
              <Button size="large" variant="contained" color="success" startIcon={<LoginIcon />} onClick={() => void doClockIn()} disabled={busy || branches.length === 0} sx={{ px: 6, py: 1.5 }}>
                Giriş yap
              </Button>
            )}
            {locating && (
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                Konumunuz alınıyor…
              </Typography>
            )}
            {branches.length > 0 && (
              <Box sx={{ mt: 2 }}>
                <Button component={RouterLink} to="/m/qr" startIcon={<QrCodeScannerIcon />} disabled={busy}>
                  Kiosk QR'ı ile {open ? 'çıkış' : 'giriş'}
                </Button>
              </Box>
            )}
          </Box>
        </CardContent>
      </Card>

      {nextShift && (
        <Card sx={{ mt: 2 }}>
          <CardContent>
            <Typography variant="overline" color="text.secondary">
              Sıradaki vardiya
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
        Son 14 gün
      </Typography>
      {recent.length === 0 ? (
        <Typography color="text.secondary">Kayıt yok.</Typography>
      ) : (
        <Card>
          <List disablePadding>
            {recent.map((r, i) => (
              <Box key={r.id}>
                {i > 0 && <Divider component="li" />}
                <ListItem>
                  <ListItemText
                    primary={`${fmtDay(r.clockInAt)} · ${timeOf(r.clockInAt)} – ${r.clockOutAt ? timeOf(r.clockOutAt) : 'devam ediyor'}`}
                    secondary={`${r.branchName}${r.edited ? ' · yönetici düzeltti' : ''}`}
                  />
                  {r.clockOutAt && <Typography variant="body2">{fmtDuration(minutesBetween(r.clockInAt, r.clockOutAt))}</Typography>}
                </ListItem>
              </Box>
            ))}
          </List>
        </Card>
      )}
    </StaffShell>
  );
}
