/**
 * POS-10a: üst çubuktaki bağlantı göstergesi (her zaman görünür): simge +
 * metin ("Çevrimiçi" / "Bağlantı zayıf" / "Çevrimdışı"), kuyruktaki işlem
 * sayacı ve çakışma sayısı. Yalnız renge dayanmaz; dokununca Bağlantı paneli.
 */
import CloudDoneOutlinedIcon from '@mui/icons-material/CloudDoneOutlined';
import HubOutlinedIcon from '@mui/icons-material/HubOutlined';
import NetworkCheckIcon from '@mui/icons-material/NetworkCheck';
import ReportProblemOutlinedIcon from '@mui/icons-material/ReportProblemOutlined';
import ScienceOutlinedIcon from '@mui/icons-material/ScienceOutlined';
import WifiOffIcon from '@mui/icons-material/WifiOff';
import { useEffect, useState } from 'react';
import { Alert, Box, ButtonBase, Typography } from '@mui/material';

import { useDs } from '../../design/ds';
import { posPhrase } from '../../lib/posPhrases';
import type { ConnState } from './offline/connectivity';
import { useOfflineOptional } from './offline/OfflineContext';
import { usePosShell } from './PosShell';
import { useLanguage } from './terminalLanguage';
import { useFocusRing } from './ui';

/** `ConnSnapshot.reason` cümlelerinin İngilizcesi; öteki diller sözlükten gelir. */
export const REASON_ENGLISH: Record<string, string> = {
  'Sunucuya ulaşılıyor.': 'Server reachable.',
  'Çevrimdışı deneme kipi: istekler yapay olarak kesiliyor.': 'Offline test mode: requests are blocked on purpose.',
  'Cihazın ağ bağlantısı yok (Wi-Fi / kablo).': 'The device has no network connection (Wi-Fi / cable).',
  'İnternet var, bulut sunucusuna ulaşılamıyor.': 'Internet works, but the cloud server is unreachable.',
  'Ağ var ama sunucuya ulaşılamıyor (internet kesik olabilir).': 'Network is up but the server is unreachable (internet may be down).',
  'Sunucuya ulaşılamadı; yeniden deneniyor.': 'Could not reach the server; retrying.',
  'Sunucu yavaş yanıt veriyor.': 'The server is responding slowly.',
  'Son 30 sn içinde bazı istekler başarısız oldu.': 'Some requests failed in the last 30 seconds.',
  'Canlı bağlantı koptu; yeniden bağlanıyor, ekran yoklamayla güncelleniyor.': 'Live connection lost; reconnecting, the screen updates by polling.',
};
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
  const off = useOfflineOptional();
  const shell = usePosShell();
  const ds = useDs();
  const ring = useFocusRing();
  const { t, en } = useLanguage();
  if (!off) return null;
  const { conn, pending, conflicts, auth } = off;
  const state = conn.state;
  const label = conn.testMode ? t('Çevrimdışı (deneme)', 'Offline test')
    : t(CONN_LABEL[state], { online: 'Online', offline: 'Offline', weak: 'Weak connection' }[state]);
  const tone = state === 'online' ? { bg: 'transparent', fg: ds.ink2, border: ds.line2 } : state === 'weak' ? { bg: ds.warnSoft, fg: ds.warn, border: ds.warnSoft } : { bg: ds.critSoft, fg: ds.crit, border: ds.critSoft };
  const Icon = conn.testMode ? ScienceOutlinedIcon : state === 'online' ? CloudDoneOutlinedIcon : state === 'weak' ? NetworkCheckIcon : WifiOffIcon;
  const waiting = auth.reduce((n, a) => n + (a.qrOnly ? 0 : a.count), 0);
  const queued = t(`Kuyrukta ${pending} işlem`, 'Queued: {n}').replace('{n}', String(pending));
  const conflictLabel = t(`${conflicts.length} çakışma`, 'Conflicts: {n}').replace('{n}', String(conflicts.length));
  const parts = [label, pending ? queued.replace(/^Kuyrukta/, 'kuyrukta') : null, conflicts.length ? conflictLabel : null,
    waiting ? t(`${waiting} işlem PIN bekliyor`, 'Awaiting PIN: {n}').replace('{n}', String(waiting)) : null].filter(Boolean);
  // Kesintide alt çubuk zaten kuyruk sayısıyla birlikte uyarıyor. Başarısız
  // site ya da bulut yoklaması tek başına kuyruğu durdurmadan da bildirilsin.
  const footerWarning = shell?.status && shell.status.internet !== 'ok';
  return (
    <Box role="status" aria-live="polite" sx={{ display: 'flex', minWidth: 0, maxWidth: '100%' }}>
      {!footerWarning && <ConnectionWarning message={conn.testMode ? label : !conn.browserOnline || conn.internet === false
        ? t('İnternet bağlantısını kontrol edin.', 'Check internet access.')
        : conn.cloud === false ? t('Bulut sunucusuna ulaşılamıyor.', 'Cloud unavailable.') : state === 'online' ? '' : label} />}
      <ButtonBase
        onClick={off.openPanel}
        aria-haspopup="dialog"
        aria-label={t('Bağlantı: {state}. Ayrıntılar için dokunun.', 'Connection: {state}. Tap for details.', { state: parts.join(', ') })}
        title={t(conn.reason, REASON_ENGLISH[conn.reason] ?? conn.reason)}
        sx={{ minHeight: 44, px: 1.25, gap: 0.75, borderRadius: '10px', bgcolor: tone.bg, color: tone.fg, border: `1px solid ${tone.border}`, flexWrap: 'wrap', maxWidth: '100%', ...ring,
          '@media (max-width: 1099px)': { gap: 0.5, px: 0.5, '& .pos-count-text': { display: 'none' } } }}
      >
        <Icon sx={{ fontSize: 20 }} aria-hidden />
        <Typography className="pos-connection-label" variant="body2" fontWeight={600} noWrap>
          {label}
        </Typography>
        {pending > 0 && (
          <Typography component="span" variant="body2" fontWeight={700} noWrap sx={{ px: 0.75, py: 0.125, borderRadius: '6px', bgcolor: ds.surface, color: ds.ink, border: `1px solid ${ds.line2}`, fontVariantNumeric: 'tabular-nums' }}>
            <span className="pos-count-text">{en ? `${pending} queued` : queued}</span>
            <Box component="span" sx={{ display: 'none', '@media (max-width: 1099px)': { display: 'inline' } }}>↥ {pending}</Box>
          </Typography>
        )}
        {conflicts.length > 0 && (
          <Typography component="span" variant="body2" fontWeight={700} noWrap sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.25, px: 0.75, py: 0.125, borderRadius: '6px', bgcolor: ds.critSoft, color: ds.crit, border: `1px solid ${ds.crit}` }}>
            <ReportProblemOutlinedIcon sx={{ fontSize: 16 }} aria-hidden />
            <span className="pos-count-text">{conflictLabel}</span>
            <Box component="span" sx={{ display: 'none', '@media (max-width: 1099px)': { display: 'inline' } }}>{conflicts.length}</Box>
          </Typography>
        )}
      </ButtonBase>
      <HubIndicator />
    </Box>
  );
}

const HUB_LIGHT_LABEL = { green: 'bağlı', yellow: 'yavaş', red: 'ulaşılamıyor' } as const;

/**
 * Yerel merkez göstergesi (kasa uygulaması ana kasa / ikinci kasa rolündeyse).
 * İkinci kasada: "Ana kasa: bağlı / yavaş / ulaşılamıyor" ve ana kasaya iletilen
 * işlem sayısı; ana kasada: bağlı cihaz ve buluta aktarılmayı bekleyen işlem.
 */
export function HubIndicator() {
  const off = useOfflineOptional();
  const ds = useDs();
  const { t } = useLanguage();
  if (!off || off.hub.role === 'none') return null;
  const hub = off.hub;
  let text: string;
  let tone: { bg: string; fg: string; border: string };
  if (hub.role === 'hub') {
    text = [t('Ana kasa (bu kasa): {n} cihaz bağlı', 'Main till (this till), devices connected: {n}', { n: hub.devices }),
      hub.pending ? t('{n} işlem bekliyor', 'Operations waiting: {n}', { n: hub.pending }) : '',
      hub.conflicts ? t('{n} aktarılamadı', 'Not transferred: {n}', { n: hub.conflicts }) : ''].filter(Boolean).join(' · ');
    tone = hub.conflicts ? { bg: ds.critSoft, fg: ds.crit, border: ds.critSoft } : { bg: 'transparent', fg: ds.ink2, border: ds.line2 };
    if (hub.printIssue) {
      // Ana kasada mutfak fişi, ödeme fişi veya çekmece bekliyor olabilir.
      text = `${text} · ${posPhrase(hub.printIssue, t)}`;
      if (!hub.conflicts) tone = { bg: ds.warnSoft, fg: ds.warn, border: ds.warnSoft };
    }
  } else {
    const light = hub.light ?? 'red';
    const atHub = off.entries.filter((e) => e.relay?.relayState === 'relayed').length;
    text = `${t('Ana kasa', 'Main till')}: ${t(HUB_LIGHT_LABEL[light], { green: 'connected', yellow: 'slow', red: 'unreachable' }[light])}${atHub ? ` · ${t('{n} işlem ana kasada', 'Operations at main till: {n}', { n: atHub })}` : ''}`;
    tone = light === 'green' ? { bg: 'transparent', fg: ds.ink2, border: ds.line2 } : light === 'yellow' ? { bg: ds.warnSoft, fg: ds.warn, border: ds.warnSoft } : { bg: ds.critSoft, fg: ds.crit, border: ds.critSoft };
  }
  if (hub.shellCode) {
    // Kasa uygulamasının sorunu (ör. kapı kullanımda).
    text = `${text} · ${hub.shellMessage ?? hub.shellCode}`;
    tone = { bg: ds.critSoft, fg: ds.crit, border: ds.critSoft };
  }
  return (
    <Box role="status" aria-label={text} title={hub.hubName ?? undefined}
      sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, minHeight: 44, px: 1, ml: 0.75, borderRadius: '10px', bgcolor: tone.bg, color: tone.fg, border: `1px solid ${tone.border}` }}>
      <HubOutlinedIcon sx={{ fontSize: 20 }} aria-hidden />
      <Typography variant="body2" fontWeight={600} noWrap title={text}>{text}</Typography>
    </Box>
  );
}
