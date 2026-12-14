/**
 * POS-10a: üst çubuktaki bağlantı göstergesi (her zaman görünür): simge +
 * metin ("Çevrimiçi" / "Bağlantı zayıf" / "Çevrimdışı"), kuyruktaki işlem
 * sayacı ve çakışma sayısı. Yalnız renge dayanmaz; dokununca Bağlantı paneli.
 */
import CloudDoneOutlinedIcon from '@mui/icons-material/CloudDoneOutlined';
import NetworkCheckIcon from '@mui/icons-material/NetworkCheck';
import ReportProblemOutlinedIcon from '@mui/icons-material/ReportProblemOutlined';
import ScienceOutlinedIcon from '@mui/icons-material/ScienceOutlined';
import WifiOffIcon from '@mui/icons-material/WifiOff';
import { useEffect, useState } from 'react';
import { useLanguage } from './terminalLanguage';
import { Alert, Box, ButtonBase, Typography } from '@mui/material';

import { useDs } from '../../design/ds';
import type { ConnState } from './offline/connectivity';
import { useOfflineOptional } from './offline/OfflineContext';
import { useFocusRing } from './ui';

export const CONN_LABEL: Record<ConnState, string> = { online: 'Çevrimiçi', weak: 'Bağlantı zayıf', offline: 'Çevrimdışı' };

export function ConnectionWarning({ message }: { message: string }) {
  const [visible, show] = useState(false);
  useEffect(() => {
    show(!!message);
    if (!message) return;
    const timer = setTimeout(() => show(false), 60_000);
    return () => clearTimeout(timer);
  }, [message]);
  return visible && message ? <Alert role="status" severity="warning"
    sx={{ position: 'fixed', bottom: 72, left: '50%', transform: 'translateX(-50%)', maxWidth: '95vw', zIndex: 1250, pointerEvents: 'none' }}>
    {message}
  </Alert> : null;
}

export function ConnectionIndicator() {
  const { t } = useLanguage();
  const off = useOfflineOptional();
  const ds = useDs();
  const ring = useFocusRing();
  if (!off) return null;
  const { conn, pending, conflicts, auth } = off;
  const state = conn.state;
  const label = conn.testMode ? t('Çevrimdışı (deneme)', 'Offline test') : t(CONN_LABEL[state], state === 'online' ? 'Online' : state === 'offline' ? 'Offline' : 'Reconnecting');
  const tone = state === 'online' ? { bg: 'transparent', fg: ds.ink2, border: ds.line2 } : state === 'weak' ? { bg: ds.warnSoft, fg: ds.warn, border: ds.warnSoft } : { bg: ds.critSoft, fg: ds.crit, border: ds.critSoft };
  const Icon = conn.testMode ? ScienceOutlinedIcon : state === 'online' ? CloudDoneOutlinedIcon : state === 'weak' ? NetworkCheckIcon : WifiOffIcon;
  const waiting = auth.reduce((n, a) => n + a.count, 0);
  const parts = [label, pending ? t(`kuyrukta ${pending} işlem`, 'Queued: {n}').replace('{n}', String(pending)) : null, conflicts.length ? t(`${conflicts.length} çakışma`, 'Conflicts: {n}').replace('{n}', String(conflicts.length)) : null, waiting ? t(`${waiting} işlem PIN bekliyor`, 'Awaiting PIN: {n}').replace('{n}', String(waiting)) : null].filter(Boolean);
  return (
    <Box role="status" aria-live="polite" sx={{ display: 'flex' }}>
      <ConnectionWarning message={conn.testMode ? label : !conn.browserOnline || conn.internet === false
        ? t('İnternet bağlantısını kontrol edin.', 'Check internet access.')
        : conn.cloud === false ? t('Bulut sunucusuna ulaşılamıyor.', 'Cloud unavailable.') : state === 'online' ? '' : label} />
      <ButtonBase
        onClick={off.openPanel}
        aria-haspopup="dialog"
        aria-label={`Bağlantı: ${parts.join(', ')}. Ayrıntılar için dokunun.`}
        title={conn.reason}
        sx={{ minHeight: 44, px: 1.25, gap: 0.75, borderRadius: '10px', bgcolor: tone.bg, color: tone.fg, border: `1px solid ${tone.border}`, flexWrap: 'nowrap', ...ring }}
      >
        <Icon sx={{ fontSize: 20 }} aria-hidden />
        <Typography variant="body2" fontWeight={600} noWrap>
          {label}
        </Typography>
        {pending > 0 && (
          <Typography component="span" variant="body2" fontWeight={700} noWrap sx={{ px: 0.75, py: 0.125, borderRadius: '6px', bgcolor: ds.surface, color: ds.ink, border: `1px solid ${ds.line2}`, fontVariantNumeric: 'tabular-nums' }}>
            {t(`Kuyrukta ${pending} işlem`, 'Queued: {n}').replace('{n}', String(pending))}
          </Typography>
        )}
        {conflicts.length > 0 && (
          <Typography component="span" variant="body2" fontWeight={700} noWrap sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.25, px: 0.75, py: 0.125, borderRadius: '6px', bgcolor: ds.critSoft, color: ds.crit, border: `1px solid ${ds.crit}` }}>
            <ReportProblemOutlinedIcon sx={{ fontSize: 16 }} aria-hidden />
            {t(`${conflicts.length} çakışma`, 'Conflicts: {n}').replace('{n}', String(conflicts.length))}
          </Typography>
        )}
      </ButtonBase>
    </Box>
  );
}
