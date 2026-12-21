import CloudOffIcon from '@mui/icons-material/CloudOffOutlined';
import { Box, Typography } from '@mui/material';
import { useEffect, useState } from 'react';

import { useDs } from '../design/ds';
import { t } from '../i18n';

/** Tarayıcının çevrim içi durumunu izler. */
export function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

/**
 * Personel uygulamasında bağlantı koptuğunda sayfanın üstünde duran şerit.
 * Giriş-çıkış ve mola sunucuya ulaşmadan kaydedilmez; bunu baştan söyler.
 */
export function OfflineBanner() {
  const online = useOnline();
  const ds = useDs();
  if (online) return null;
  return (
    <Box role="alert" sx={{ display: 'flex', gap: 1, alignItems: 'center', px: 2, py: 1.25, bgcolor: ds.warnSoft, color: ds.ink, borderBottom: `1px solid ${ds.line}` }}>
      <CloudOffIcon fontSize="small" sx={{ color: ds.warn }} aria-hidden />
      <Typography variant="body2">{t('İnternet bağlantısı yok. Giriş, çıkış ve mola bağlantı gelince kaydedilebilir.')}</Typography>
    </Box>
  );
}
