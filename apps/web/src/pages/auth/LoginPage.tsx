import { Button, Link, Stack, TextField, Typography } from '@mui/material';
import { FormEvent, useState } from 'react';
import { Link as RouterLink, useLocation, useNavigate } from 'react-router-dom';

import { ErrorAlert } from '../../components/common';
import { useSession } from '../../lib/session';
import { adminPath, isStaffSite, STAFF_ADMIN_BASE } from '../../lib/staffSite';
import { AuthShell } from './AuthShell';
import { t, useLanguage } from '../../i18n';

export function LoginPage() {
  useLanguage(); // dil değişince sayfa yeniden çizilsin
  const { login } = useSession();
  const location = useLocation();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await login(email.trim(), password);
      const from: unknown = location.state?.from;
      if (isStaffSite()) {
        // Personel adresi: her zaman yönetim paneli (geldiği panel sayfasına döner).
        const back = typeof from === 'string' && (from === STAFF_ADMIN_BASE || from.startsWith(STAFF_ADMIN_BASE + '/')) ? from : STAFF_ADMIN_BASE;
        navigate(back, { replace: true });
        return;
      }
      // Hesabı olmayan kişi ana sayfaya gider: işletmesiz platform yöneticisi oradan /yonetim'e, diğerleri hesap seçmeye.
      navigate(from === adminPath() ? adminPath() : res.accounts.length <= 1 ? '/' : '/hesaplar', { replace: true });
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  return (
    <AuthShell title={t('Giriş yap')} subtitle={t('İşletmenize ve ekibinize kaldığınız yerden devam edin.')}>
      <form onSubmit={submit} noValidate>
        <ErrorAlert error={error} />
        <Stack spacing={2}>
          <TextField label="E-posta" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
          <TextField label={t('Parola')} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          <Link component={RouterLink} to="/sifremi-unuttum" variant="body2" sx={{ alignSelf: 'flex-end', display: 'inline-flex', alignItems: 'center', minHeight: 36 }}>
            {t('Parolamı unuttum')}
          </Link>
          <Button type="submit" variant="contained" size="large" disabled={busy || !email || !password}>
            {t('Giriş yap')}
          </Button>
        </Stack>
      </form>
      {!isStaffSite() && <Typography sx={{ mt: 3, pt: 2.5, borderTop: 1, borderColor: 'divider' }} color="text.secondary" textAlign="center">
        {t('Hesabınız yok mu?')}{' '}
        <Link component={RouterLink} to="/kayit">
          {t('Ücretsiz deneyin')}
        </Link>
      </Typography>}
    </AuthShell>
  );
}
