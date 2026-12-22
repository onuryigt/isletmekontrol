import { Alert, Box, Button, Dialog, Stack, TextField, Typography } from '@mui/material';
import { FormEvent, useRef, useState } from 'react';
import LockOutlined from '@mui/icons-material/LockOutlined';

import { ApiError } from '../../api/client';
import type { LoginChallenge, LoginResponse } from '../../api/types';
import { useLanguage } from '../../i18n';

type Props = {
  authenticate(input: { password: string } | { challenge: string; code: string }): Promise<LoginResponse | LoginChallenge | null>;
  logout(): void;
};

/** Alttaki form bellekte kalır. Kişi doğrulanmadan form görünmez ve kapanmaz. */
export function SessionLock({ authenticate, logout }: Props) {
  const { t } = useLanguage();
  const [challenge, setChallenge] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const [error, setError] = useState('');
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (sending.current) return;
    const field = event.currentTarget.elements.namedItem('answer') as HTMLInputElement;
    const answer = field.value;
    if (!answer) return;
    field.value = '';
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await authenticate(challenge ? { challenge, code: answer.trim() } : { password: answer });
      if (result && 'twoFactorRequired' in result) setChallenge(result.challenge);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('Bir hata oluştu. Lütfen tekrar deneyin.'));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  return (
    <Dialog open fullScreen disableEscapeKeyDown aria-labelledby="session-lock-title"
      sx={{ zIndex: theme => theme.zIndex.tooltip + 1, '& .MuiDialog-paper': { bgcolor: 'background.default' } }}>
      <Box sx={{ m: 'auto', width: '100%', maxWidth: 420, p: 3, boxSizing: 'border-box' }}>
        <Stack component="form" onSubmit={submit} spacing={2.5}>
          <LockOutlined color="primary" sx={{ fontSize: 36 }} />
          <Typography id="session-lock-title" component="h1" variant="h5" fontWeight={700}>
            {t('Oturumunuz sona erdi. Lütfen yeniden giriş yapın.')}
          </Typography>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField key={challenge ?? 'password'} name="answer" autoFocus required disabled={busy}
            type={challenge ? 'text' : 'password'} autoComplete={challenge ? 'one-time-code' : 'current-password'}
            label={challenge ? t('Doğrulama kodu ya da yedek kod') : t('Parola')} />
          <Button type="submit" variant="contained" size="large" disabled={busy} sx={{ minHeight: 48 }}>{t('Giriş yap')}</Button>
          {challenge && <Button disabled={busy} onClick={() => { setError(''); setChallenge(null); }}>{t('Geri dön')}</Button>}
          <Button color="inherit" onClick={logout}>{t('Çıkış yap')}</Button>
        </Stack>
      </Box>
    </Dialog>
  );
}
