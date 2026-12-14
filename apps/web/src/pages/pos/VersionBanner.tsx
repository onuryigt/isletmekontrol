import { Alert, Button } from '@mui/material';
import { useEffect, useState } from 'react';
import { useLanguage } from './terminalLanguage';
import { POS_VERSION } from './posApi';

const reload = () => window.location.reload();

/** İlk kurulum güncelleme sayılmaz. Adisyon doluyken sayfa kendiliğinden kapanmaz. */
export function VersionBanner({ occupied, minimum = 1, refresh = reload }: { occupied: boolean; minimum?: number; refresh?(): void }) {
  const { t } = useLanguage();
  const [available, setAvailable] = useState(false);
  const [required, setRequired] = useState(minimum > POS_VERSION);
  useEffect(() => {
    const mandatory = () => setRequired(true);
    const update = () => setAvailable(true);
    const sw = navigator.serviceWorker;
    const hadController = !!sw?.controller;
    let stopped = false;
    let reg: ServiceWorkerRegistration | undefined;
    let worker: ServiceWorker | null = null;
    const installed = () => { if (worker?.state === 'installed' && hadController) update(); };
    const found = () => {
      worker?.removeEventListener('statechange', installed);
      worker = reg?.installing ?? null;
      worker?.addEventListener('statechange', installed);
      installed();
    };
    window.addEventListener('pos-update-required', mandatory);
    if (hadController) sw.addEventListener('controllerchange', update);
    void sw?.getRegistration?.().then(r => {
      if (stopped || !r) return;
      reg = r;
      if (r.waiting && hadController) update();
      found();
      r.addEventListener('updatefound', found);
    }).catch(() => undefined);
    return () => {
      stopped = true;
      window.removeEventListener('pos-update-required', mandatory);
      sw?.removeEventListener('controllerchange', update);
      reg?.removeEventListener('updatefound', found);
      worker?.removeEventListener('statechange', installed);
    };
  }, []);
  useEffect(() => {
    if (!available || occupied) return;
    const timer = setTimeout(refresh, 5000);
    return () => clearTimeout(timer);
  }, [occupied, available, refresh]);
  if (!available && !required) return null;
  return <Alert severity={required ? 'error' : 'info'} sx={{ position: 'fixed', top: 0, left: 0, right: 0, zIndex: 1500 }}
    action={<Button disabled={occupied && !required} color="inherit" onClick={refresh}>{t('Yenile', 'Reload')}</Button>}>
    {required ? t('Güncelleme zorunlu. Kayıtlı adisyonu yeniledikten sonra tekrar açabilirsiniz.', 'Update required. You can reopen the saved ticket after reloading.') :
      occupied ? t('Yeni sürüm hazır. Adisyon bitince yenilenecek.', 'Update ready. The screen will reload once the ticket is closed.') : t('Yeni sürüm hazır. Ekran 5 saniye içinde yenilenecek.', 'Update ready. Reloading in 5 seconds.')}
  </Alert>;
}
