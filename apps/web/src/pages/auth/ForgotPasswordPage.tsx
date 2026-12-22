import { readDemo } from '../../components/DemoNotice';
import { Alert, Button, Link, Stack, TextField, Typography } from '@mui/material';
import { FormEvent, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ErrorAlert } from '../../components/common';
import { useSession } from '../../lib/session';
import { AuthShell, DemoLogin } from './AuthShell';
import { t, useLanguage } from '../../i18n';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function ForgotPasswordPage() {
  useLanguage();
  if (readDemo()) return <AuthShell title={t('Deneme ortamı')} subtitle={t('Bu deneme ortamında parola yenileme e-postası gönderilmez.')}>
    <DemoLogin />
  </AuthShell>;
  return <ForgotPasswordPageForm />;
}

function ForgotPasswordPageForm() {
  const { api } = useSession();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post('/auth/password/forgot', { email: email.trim() }, { account: false });
      setSent(true);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell title={t('Parolamı unuttum')} subtitle={t('E-posta adresinizi yazın, parolanızı yenilemeniz için bir bağlantı gönderelim.')}>
      {sent ? (
        <Alert severity="success">
          {t('Bu adresle bir hesap varsa yenileme bağlantısı gönderdik. Bağlantı bir saat geçerli. Gelen kutunuzda yoksa istenmeyen e-postalara da bakın.')}
        </Alert>
      ) : (
        <form onSubmit={submit} noValidate>
          <ErrorAlert error={error} />
          <Stack spacing={2}>
            <TextField label={t('E-posta')} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
            <Button type="submit" variant="contained" size="large" disabled={busy || !EMAIL.test(email.trim())}>
              {t('Bağlantı gönder')}
            </Button>
          </Stack>
        </form>
      )}
      <Typography sx={{ mt: 3 }} textAlign="center">
        <Link component={RouterLink} to="/giris">
          {t('Girişe dön')}
        </Link>
      </Typography>
    </AuthShell>
  );
}
