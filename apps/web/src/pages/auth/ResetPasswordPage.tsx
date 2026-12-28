import { Alert, Button, LinearProgress, Link, Stack, TextField, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { FormEvent, useState } from 'react';
import { Link as RouterLink, useLocation } from 'react-router-dom';

import { ErrorAlert } from '../../components/common';
import { useSession } from '../../lib/session';
import { readDemo } from '../../components/DemoNotice';
import { roofPortal } from '../../lib/staffSite';
import { AuthShell, DemoLogin } from './AuthShell';
import { t, useLanguage } from '../../i18n';

/** Bağlantıdaki anahtar adres çubuğunun # kısmında gelir; sunucu günlüklerine düşmez. */
export function ResetPasswordPage() {
  useLanguage(); // dil değişince sayfa yeniden çizilsin
  const { hash, key } = useLocation();
  // HQ ve Team parolası e-postayla değil sunucudaki betiğin yazdığı bağlantıyla belirlenir; denemede de çalışır.
  if (readDemo() && !(roofPortal() && hash.length > 1)) return <AuthShell title={t('Deneme ortamı')} subtitle={t('Bu deneme ortamında parola yenileme e-postası gönderilmez.')}>
    <DemoLogin />
  </AuthShell>;
  return <ResetPasswordForm key={key} />;
}

function ResetPasswordForm() {
  const { api, token: signedIn, logout } = useSession();
  const location = useLocation();
  let resetToken = '';
  try { resetToken = decodeURIComponent(location.hash.slice(1)); } catch { /* Bozuk bağlantı da eksik sayılır. */ }
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [touched, setTouched] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  // Süresi dolmuş bağlantı parola yazdırmadan söylenir. Denetlenemezse form açılır; son sözü sunucu söyler.
  const check = useQuery({
    queryKey: ['reset-check', resetToken],
    queryFn: () => api.post<{ valid: boolean }>('/auth/password/reset/check', { token: resetToken }, { account: false }),
    enabled: !!resetToken, retry: false, staleTime: Infinity, gcTime: 0, refetchOnWindowFocus: false,
  });
  const tooShort = password.length < 8;
  const mismatch = password !== repeat;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (tooShort || mismatch) return;
    setBusy(true);
    setError(null);
    try {
      await api.post('/auth/password/reset', { token: resetToken, password }, { account: false });
      if (signedIn) logout();
      setDone(true);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  const expired = !done && check.data?.valid === false;
  if (!resetToken || expired) {
    return (
      <AuthShell title={t('Parolayı yenile')}>
        <Alert severity="warning" sx={{ mb: 2 }}>
          {expired
            ? t('Bu bağlantının süresi dolmuş ya da bağlantı daha önce kullanılmış. Yeni bir bağlantı isteyin.')
            : t('Bağlantı eksik görünüyor. E-postadaki bağlantıyı tam olarak açın ya da yeni bir bağlantı isteyin.')}
        </Alert>
        <Button component={RouterLink} to="/sifremi-unuttum" variant="contained">
          {t('Yeni bağlantı iste')}
        </Button>
      </AuthShell>
    );
  }

  if (check.isPending) return <AuthShell title={t('Yeni parola belirleyin')}><LinearProgress aria-label={t('Yükleniyor')} /></AuthShell>;

  return (
    <AuthShell title={t('Yeni parola belirleyin')} subtitle={t('Yeni parolanız en az 8 karakter olmalı.')}>
      {done ? (
        <>
          <Alert severity="success" sx={{ mb: 2 }}>
            {t('Parolanız değişti. Diğer cihazlardaki oturumlar kapatıldı.')}
          </Alert>
          <Button component={RouterLink} to="/giris" variant="contained" fullWidth>
            {t('Giriş yap')}
          </Button>
        </>
      ) : (
        <form onSubmit={submit} noValidate>
          <ErrorAlert error={error} />
          <Stack spacing={2}>
            <TextField
              label={t('Yeni parola')}
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              error={touched && tooShort}
              helperText={touched && tooShort ? t('Parola en az 8 karakter olmalı.') : ' '}
              required
              autoFocus
            />
            <TextField
              label={t('Yeni parola (tekrar)')}
              type="password"
              autoComplete="new-password"
              value={repeat}
              onChange={(e) => setRepeat(e.target.value)}
              error={touched && mismatch}
              helperText={touched && mismatch ? t('İki parola aynı değil.') : ' '}
              required
            />
            <Button type="submit" variant="contained" size="large" disabled={busy}>
              {t('Parolayı değiştir')}
            </Button>
          </Stack>
        </form>
      )}
      {!done && (
        <Typography sx={{ mt: 3 }} textAlign="center">
          <Link component={RouterLink} to="/sifremi-unuttum">
            {t('Yeni bağlantı iste')}
          </Link>
        </Typography>
      )}
    </AuthShell>
  );
}
