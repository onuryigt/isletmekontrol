import { Alert, Button, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link as RouterLink, useLocation } from 'react-router-dom';

import { errorText } from '../../components/common';
import { useSession } from '../../lib/session';
import { AuthShell } from './AuthShell';
import { t, useLanguage } from '../../i18n';

/**
 * E-posta değişikliği onayı (54. aşama). Anahtar adresin # kısmında gelir
 * (sunucuya gitmez). Bağlantıyı açmak tek başına adresi değiştirmez: kişi
 * düğmeye basar; e-posta tarayıcılarının bağlantıyı önceden açması değişiklik
 * yapmasın.
 */
export function EmailChangeConfirmPage() {
  useLanguage(); // dil değişince sayfa yeniden çizilsin
  const { api, token: signedIn, refreshMe } = useSession();
  const qc = useQueryClient();
  const location = useLocation();
  const linkToken = decodeURIComponent(location.hash.replace(/^#/, ''));
  const confirm = useMutation({
    mutationFn: () => api.post<{ email: string }>('/auth/email-change/confirm', { token: linkToken }, { account: false }),
    onSuccess: async () => {
      if (signedIn) {
        await refreshMe();
        await qc.invalidateQueries({ queryKey: ['my-account'] });
      }
    },
  });

  const next = (
    <Button component={RouterLink} to={signedIn ? '/' : '/giris'} variant={confirm.isSuccess ? 'contained' : 'text'} fullWidth sx={{ mt: 1 }}>
      {signedIn ? t('Panele git') : t('Giriş yap')}
    </Button>
  );

  if (!linkToken) {
    return (
      <AuthShell title={t('E-posta değişikliği')}>
        <Alert severity="warning" sx={{ mb: 2 }}>
          {t('Bağlantı eksik görünüyor. E-postadaki bağlantıyı tam olarak açın.')}
        </Alert>
        {next}
      </AuthShell>
    );
  }
  return (
    <AuthShell title={t('E-posta değişikliği')}>
      {confirm.isSuccess ? (
        <Alert severity="success" sx={{ mb: 2 }}>
          {t('E-posta adresiniz {email} olarak değişti. Bundan sonra bu adresle giriş yapın.', { email: confirm.data.email })}
        </Alert>
      ) : (
        <>
          {confirm.isError && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {errorText(confirm.error)}
            </Alert>
          )}
          <Typography sx={{ mb: 2 }}>{t('Hesabınızın e-posta adresini bu bağlantının gönderildiği adresle değiştirmek için onaylayın.')}</Typography>
          <Button variant="contained" fullWidth onClick={() => confirm.mutate()} disabled={confirm.isPending}>
            {t('Adresimi değiştir')}
          </Button>
        </>
      )}
      {next}
    </AuthShell>
  );
}
