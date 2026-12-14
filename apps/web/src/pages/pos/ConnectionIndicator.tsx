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
import { Box, ButtonBase, Typography } from '@mui/material';

import { useDs } from '../../design/ds';
import type { ConnState } from './offline/connectivity';
import { useOfflineOptional } from './offline/OfflineContext';
import { useFocusRing } from './ui';

export const CONN_LABEL: Record<ConnState, string> = { online: 'Çevrimiçi', weak: 'Bağlantı zayıf', offline: 'Çevrimdışı' };

export function ConnectionIndicator() {
  const off = useOfflineOptional();
  const ds = useDs();
  const ring = useFocusRing();
  if (!off) return null;
  const { conn, pending, conflicts, auth } = off;
  const state = conn.state;
  const label = conn.testMode ? 'Çevrimdışı (deneme)' : CONN_LABEL[state];
  const tone = state === 'online' ? { bg: 'transparent', fg: ds.ink2, border: ds.line2 } : state === 'weak' ? { bg: ds.warnSoft, fg: ds.warn, border: ds.warnSoft } : { bg: ds.critSoft, fg: ds.crit, border: ds.critSoft };
  const Icon = conn.testMode ? ScienceOutlinedIcon : state === 'online' ? CloudDoneOutlinedIcon : state === 'weak' ? NetworkCheckIcon : WifiOffIcon;
  const waiting = auth.reduce((n, a) => n + a.count, 0);
  const parts = [label, pending ? `kuyrukta ${pending} işlem` : null, conflicts.length ? `${conflicts.length} çakışma` : null, waiting ? `${waiting} işlem PIN bekliyor` : null].filter(Boolean);
  return (
    <Box role="status" aria-live="polite" sx={{ display: 'flex' }}>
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
            Kuyrukta {pending} işlem
          </Typography>
        )}
        {conflicts.length > 0 && (
          <Typography component="span" variant="body2" fontWeight={700} noWrap sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.25, px: 0.75, py: 0.125, borderRadius: '6px', bgcolor: ds.critSoft, color: ds.crit, border: `1px solid ${ds.crit}` }}>
            <ReportProblemOutlinedIcon sx={{ fontSize: 16 }} aria-hidden />
            {conflicts.length} çakışma
          </Typography>
        )}
      </ButtonBase>
    </Box>
  );
}
