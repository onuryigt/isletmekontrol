import CoffeeOutlinedIcon from '@mui/icons-material/CoffeeOutlined';
import { Alert, Box, Button, Stack, Typography } from '@mui/material';
import { useEffect, useState } from 'react';
import { branchTime } from '../../lib/posD1a';
import { useOnline } from './hooks';
import type { AttendanceQr, PosApi, TerminalWork } from './posApi';
import { useLanguage } from './terminalLanguage';

/** QR personelin telefonunda işlenir. Terminalde giriş izni veya kişi bilgisi taşımaz. */
export function AttendanceCode({ api }: { api: PosApi }) {
  const { t } = useLanguage();
  const [qr, setQr] = useState<AttendanceQr>();
  const [pause, setPause] = useState(false);
  const [failed, setFailed] = useState(false);
  const online = useOnline();
  useEffect(() => {
    if (!online) { setQr(undefined); return; }
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const code = await api.attendanceQr();
        if (!active) return;
        if (!code.pause) setPause(false);
        setQr(code);
        setFailed(false);
        timer = setTimeout(refresh, Math.max(1000, code.refreshMs));
      } catch {
        if (!active) return;
        setQr(undefined);
        setFailed(true);
        timer = setTimeout(refresh, 5000);
      }
    }
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [api, online]);
  const shiftLabel = t('Giriş / çıkış', 'Clock in / out');
  const pauseLabel = t('Mola', 'Break');
  return <Stack alignItems="center" spacing={1}>
    <Stack direction="row">
      {(qr?.pause ? [shiftLabel, pauseLabel] : [shiftLabel]).map((label, i) =>
        <Button key={label} sx={{ minHeight: 48 }} aria-pressed={pause === !!i} variant={pause === !!i ? 'contained' : 'text'} onClick={() => setPause(!!i)}>{label}</Button>)}
    </Stack>
    {!online ? <Alert severity="warning">{t('Çevrimdışı', 'Offline')}</Alert> :
      failed ? <Alert severity="warning">{t('Mesai kodu yenilenemedi.', 'Attendance QR unavailable.')}</Alert> :
      qr && <Box component="img" width={192} height={192} alt={(pause ? pauseLabel : shiftLabel) + ' QR'}
        src={'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(pause && qr.pause ? qr.pause : qr.shift)} />}
  </Stack>;
}

export function AttendanceList({ work }: { work: TerminalWork }) {
  const { t } = useLanguage();
  return <Stack spacing={1}>
    {work.attendance?.map((r, i) => <Box key={r.start + i} sx={{ borderTop: 1, borderColor: 'divider', pt: 1 }}>
      <Typography fontWeight={700}>{r.name} · {t('Mesai', 'Shift')} {r.minutes} {t('dk', 'min')}</Typography>
      <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
        <span>{t('Giriş', 'In')} {branchTime(r.start, work.timezone)}</span>
        <span>{t('Çıkış', 'Out')} {r.end ? branchTime(r.end, work.timezone) : '—'}</span>
        <CoffeeOutlinedIcon fontSize="small" color={r.resting ? 'warning' : 'inherit'} titleAccess={t('Mola', 'Break')} />
        <span>{r.resting ? t('Molada', 'On break') : t('Mola', 'Break')} {r.pause} {t('dk', 'min')}</span>
      </Stack>
    </Box>)}
  </Stack>;
}
