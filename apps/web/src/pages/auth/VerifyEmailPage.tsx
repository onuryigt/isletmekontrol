import { Alert, Button } from '@mui/material';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { Link as RouterLink, useLocation } from 'react-router-dom';

import { errorText, Loading } from '../../components/common';
import { useSession } from '../../lib/session';
import { AuthShell } from './AuthShell';
import { t, useLanguage } from '../../i18n';

/**
 * E-postadaki doğrulama bağlantısı. Anahtar adresin # kısmında gelir;
 * giriş gerekmez, bağlantının kendisi e-postanın sahibi olunduğunu gösterir.
 */
export function VerifyEmailPage() {
  useLanguage(); // dil değişince sayfa yeniden çizilsin
  const { api, token: signedIn, refreshMe } = useSession();
  const location = useLocation();
  const linkToken = decodeURIComponent(location.hash.replace(/^#/, ''));
  const verify = useMutation({
    mutationFn: () => api.post<{ verified: boolean; email: string }>('/auth/email/verify-link', { token: linkToken }, { account: false }),
    onSuccess: () => (signedIn ? refreshMe() : undefined),
  });
  const started = useRef(false);
  useEffect(() => {
    if (linkToken && !started.current) {
      started.current = true;
      verify.mutate();
    }
  }, [linkToken, verify]);

  const next = (
    <Button component={RouterLink} to={signedIn ? '/' : '/giris'} variant="contained" fullWidth>
      {signedIn ? t('Panele git') : t('Giriş yap')}
    </Button>
  );

  if (!linkToken) {
    return (
      <AuthShell title={t('E-posta doğrulama')}>
        <Alert severity="warning" sx={{ mb: 2 }}>
          {t('Bağlantı eksik görünüyor. E-postadaki bağlantıyı tam olarak açın ya da uygulamaya girip kodu yazın.')}
        </Alert>
        {next}
      </AuthShell>
    );
  }
  return (
    <AuthShell title={t('E-posta doğrulama')}>
      {verify.isSuccess ? (
        <Alert severity="success" sx={{ mb: 2 }}>
          {t('{email} adresi doğrulandı.', { email: verify.data.email })}
        </Alert>
      ) : verify.isError ? (
        <Alert severity="error" sx={{ mb: 2 }}>
          {errorText(verify.error)}
        </Alert>
      ) : (
        <Loading label={t('Doğrulanıyor')} />
      )}
      {!verify.isPending && next}
    </AuthShell>
  );
}
