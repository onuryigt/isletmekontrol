import { Alert, Button } from '@mui/material';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { APP_HEADERS, API_BASE, APP_VERSION } from '../../config';
import { useOffline, useOfflineOptional } from './offline/OfflineContext';
import { useLanguage } from './terminalLanguage';

const interval = 5 * 60_000;
const versionPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;
// Vite defaults to "0.1.0 · YYYY-MM-DD". POS_VERSION is a protocol number, not an app release.
export const terminalBuild = APP_VERSION.replace(/^[^A-Za-z0-9]+/, '').replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 40) || 'dev';
type Flags = { setupHints: boolean; queueStatus: boolean; releaseBanner: boolean };
interface Release { revision: number; targetVersion: string | null; flags: Flags }
const Scope = createContext<Release | null>(null);

function enabledRelease(data: unknown): Release | null {
  const row = data as (Release & { enabled: boolean }) | null;
  if (row?.enabled !== true || !Number.isSafeInteger(row.revision) || row.revision < 0 || row.revision > 2147483647 || !row.flags) return null;
  if (row.targetVersion !== null && (typeof row.targetVersion !== 'string' || !versionPattern.test(row.targetVersion))) return null;
  if ([row.flags.setupHints, row.flags.queueStatus, row.flags.releaseBanner].some(flag => typeof flag !== 'boolean')) return null;
  return {
    revision: row.revision, targetVersion: row.targetVersion,
    flags: {
      setupHints: row.flags.setupHints === true, queueStatus: row.flags.queueStatus === true,
      releaseBanner: row.flags.releaseBanner === true,
    },
  };
}

interface Props {
  terminalId?: string;
  token: string | null;
  fetchImpl?: typeof fetch;
  children: ReactNode;
}

/** Device-only telemetry. Keep optional reporting outside the sales connectivity monitor,
 * offline replay, staff session and the service worker's update flow. */
export function TerminalRollout({ terminalId, token, fetchImpl, children }: Props) {
  const off = useOffline();
  const health = off.conflicts.length || off.prints.some(p => p.status === 'failed') ? 'error' : 'ok';
  const paused = off.offline || off.conn.testMode || !off.conn.browserOnline;
  const [current, setCurrent] = useState<{ id: string; token: string; release: Release } | null>(null);
  const release = current && current.id === terminalId && current.token === token ? current.release : null;
  const last = useRef<{ id: string; token: string; health: string; at: number } | null>(null);
  // Acknowledge only after React committed a valid enabled policy for this pairing.
  const applied = useRef<number | undefined>(undefined);
  useEffect(() => { applied.current = release?.revision; }, [release]);
  useEffect(() => {
    if (import.meta.env.VITE_POS_DEMO === '1' || !terminalId || !token) {
      last.current = null;
      setCurrent(null);
      return;
    }
    let priorRevision = applied.current;
    setCurrent(prev => health === 'ok' && prev?.id === terminalId && prev?.token === token ? prev : null);
    if (paused) return;
    let stopped = false;
    let timer: number;
    let request: AbortController | undefined;
    const schedule = () => {
      if (stopped || request) return;
      clearTimeout(timer);
      if (document.hidden) return;
      const prev = last.current;
      const due = prev && prev.id === terminalId && prev.token === token && prev.health === health ? prev.at + interval - Date.now() : 0;
      timer = window.setTimeout(() => void report(terminalId, token), Math.max(0, Math.min(interval, due)));
    };
    async function report(id: string, key: string) {
      if (stopped || document.hidden) return;
      last.current = { id, token: key, health, at: Date.now() };
      const appliedRevision = health === 'error' ? priorRevision : applied.current;
      priorRevision = undefined;
      request = new AbortController();
      const timeout = window.setTimeout(() => request?.abort(), 12_000);
      try {
        const response = await (fetchImpl ?? fetch)(API_BASE + '/pos/terminal/rollout', {
          method: 'POST', headers: { ...APP_HEADERS, 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
          credentials: 'omit', cache: 'no-store', redirect: 'error', signal: request.signal,
          body: JSON.stringify({ version: terminalBuild, health, appliedRevision }),
        });
        const release = response.ok && health === 'ok' ? enabledRelease(await response.json()) : null;
        if (!stopped) setCurrent(release ? { id, token: key, release } : null);
      } catch {
        if (!stopped) setCurrent(null);
      } finally {
        clearTimeout(timeout);
        request = undefined;
        schedule();
      }
    }
    schedule();
    document.addEventListener('visibilitychange', schedule);
    return () => {
      stopped = true;
      request?.abort();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [terminalId, token, health, paused, fetchImpl]);

  return <Scope.Provider value={health === 'ok' && release ? release : null}>{children}</Scope.Provider>;
}

export function RolloutHints() {
  const release = useContext(Scope);
  const { t } = useLanguage();
  if (!release) return null;
  const { flags, targetVersion } = release;
  const changing = flags.releaseBanner && targetVersion && terminalBuild !== targetVersion;
  if (!changing && !flags.setupHints) return null;
  return <Alert role="status" severity="info" sx={{ borderRadius: 0 }}>
    {changing && <div>{t('Kasa sürümü', 'Terminal version')} {terminalBuild} · {t('Planlanan sürüm', 'Target version')} {targetVersion}</div>}
    {flags.setupHints && <div>{t('Vardiya başında şube ve kasa adını kontrol edin. Kasadan ayrılırken ekranı kilitleyin.', 'Check the branch and terminal before your shift. Lock the screen when you leave.')}</div>}
  </Alert>;
}

export function QueueReminder() {
  const release = useContext(Scope);
  const off = useOfflineOptional();
  const { t } = useLanguage();
  if (!off || !release?.flags.queueStatus) return null;
  if (!off.pending && !off.kitchen.length) return null;
  const description = [
    off.pending && t('Bekleyen işlem', 'Pending operations') + ' ' + off.pending,
    off.kitchen.length && t('Mutfağa gönderilecek', 'Awaiting kitchen') + ' ' + off.kitchen.length,
  ].filter(Boolean).join(' · ');
  return <Button aria-haspopup="dialog" onClick={off.openPanel} color="warning"
    variant="outlined" sx={{ minHeight: 44, gridColumn: '1 / -1', whiteSpace: 'normal' }}>
    {description} · {t('Kontrol et', 'Review')}
  </Button>;
}
