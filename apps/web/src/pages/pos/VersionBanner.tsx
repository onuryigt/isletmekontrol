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
    // A waiting worker cannot serve the next navigation. Reload only after takeover.
    window.addEventListener('pos-update-required', mandatory);
    if (hadController) sw.addEventListener('controllerchange', update);
    return () => {
      window.removeEventListener('pos-update-required', mandatory);
      sw?.removeEventListener('controllerchange', update);
    };
  }, []);
  useEffect(() => {
    if (!available || occupied) return;
    const timer = setTimeout(refresh, 5000);
    return () => clearTimeout(timer);
  }, [occupied, available, refresh]);
  if (!available && !required) return null;
  return <Alert severity={required ? 'error' : 'info'} sx={{ position: 'fixed', top: 'var(--rp-demo-height, 0px)', left: 0, right: 0, zIndex: 1500 }}
    action={<Button disabled={occupied && !required} color="inherit" onClick={refresh}>{t('Yenile', 'Reload')}</Button>}>
    {required ? t('Güncelleme zorunlu. Kayıtlı adisyonu yeniledikten sonra tekrar açabilirsiniz.', 'Update required. You can reopen the saved ticket after reloading.') :
      occupied ? t('Yeni sürüm hazır. Adisyon bitince yenilenecek.', 'Update ready. The screen will reload once the ticket is closed.') : t('Yeni sürüm hazır. Ekran 5 saniye içinde yenilenecek.', 'Update ready. Reloading in 5 seconds.')}
  </Alert>;
}
