import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Stack, Switch } from '@mui/material';
import { useContext, useEffect, useState, useSyncExternalStore } from 'react';
import { LanguageScope, useLanguage } from './terminalLanguage';

function subscribe(refresh: () => void) {
  window.addEventListener('pos-handheld', refresh);
  return () => window.removeEventListener('pos-handheld', refresh);
}

/** Tercih yalnız bu tarayıcı ve eşlenmiş terminal için geçerli. */
export function useTerminalOption(name: string, terminalId?: string) {
  const scope = useContext(LanguageScope);
  const key = 'pos-handheld.' + (terminalId ?? scope.id) + '.' + name;
  const enabled = useSyncExternalStore(subscribe, () => {
    try { return localStorage.getItem(key) === '1'; } catch { return false; }
  });
  return [enabled, () => {
    try { localStorage.setItem(key, enabled ? '0' : '1'); } catch { return; }
    window.dispatchEvent(new Event('pos-handheld'));
  }] as const;
}

export function useSalesManifest() {
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel=manifest]');
    if (!link || link.dataset.roofShortcut) return;
    const previous = link.href;
    link.href = '/satis.webmanifest';
    return () => { link.href = previous; };
  }, []);
}

export function useKeepScreen(terminalId: string) {
  const [enabled] = useTerminalOption('wake', terminalId);
  useEffect(() => {
    if (!enabled || !navigator.wakeLock) return;
    let active: WakeLockSentinel | undefined;
    let seq = 0;
    async function refresh() {
      const n = ++seq;
      if (active) void active.release().catch(() => undefined);
      active = undefined;
      if (document.hidden) return;
      try {
        const lock = await navigator.wakeLock.request('screen');
        if (seq !== n) await lock.release();
        else active = lock;
      } catch { /* Düşük pilde tarayıcı isteği reddedebilir. */ }
    }
    void refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => {
      ++seq;
      document.removeEventListener('visibilitychange', refresh);
      void active?.release().catch(() => undefined);
    };
  }, [enabled, terminalId]);
}

export function HandheldSettings({ close }: { close(): void }) {
  const { t } = useLanguage();
  const [wake, toggleWake] = useTerminalOption('wake');
  const [market, toggleMarket] = useTerminalOption('market');
  const [failed, setFailed] = useState(false);
  const orientation = screen.orientation as (ScreenOrientation & { lock?(value: string): Promise<void> }) | undefined;
  async function rotate(mode: string) {
    try {
      if (mode === 'auto') orientation?.unlock();
      else await orientation?.lock?.(mode);
      setFailed(false);
    } catch { setFailed(true); }
  }
  return <Dialog open onClose={close} fullWidth maxWidth="xs">
    <DialogTitle>{t('El terminali', 'Handheld')}</DialogTitle>
    <DialogContent><Stack spacing={1}>
      <FormControlLabel control={<Switch checked={wake} disabled={!navigator.wakeLock} onChange={toggleWake} />} label={t('Ekranı açık tut', 'Keep screen awake')} />
      <FormControlLabel control={<Switch checked={market} onChange={toggleMarket} />} label={t('Market QR satırlarını birleştir', 'Join market QR lines')} />
      {orientation?.lock && <Stack direction="row">
        {['auto', 'portrait', 'landscape'].map((mode, i) => <Button key={mode} sx={{ minHeight: 48 }} onClick={() => void rotate(mode)}>
          {[t('Serbest', 'Auto'), t('Dikey', 'Portrait'), t('Yatay', 'Landscape')][i]}</Button>)}
      </Stack>}
      {failed && <Alert severity="info">{t('Yön değişikliği için tam ekran gerekebilir.', 'Changing orientation may require full screen.')}</Alert>}
    </Stack></DialogContent>
    <DialogActions><Button onClick={close}>{t('Kapat', 'Close')}</Button></DialogActions>
  </Dialog>;
}
