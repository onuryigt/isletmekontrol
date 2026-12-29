/**
 * Yöneticinin verdiği QR ile telefonu bağlama: /m/baglan#<jeton>. Jeton okunur
 * okunmaz adres çubuğundan silinir ve sunucuya yalnız istek gövdesinde gider.
 * Parolası olan kendi parolasıyla girer; kasa personeli e-posta ve parolasını kurar.
 */
import { Alert, Button, Stack, TextField, Typography } from '@mui/material';
import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import { ApiError, createApi } from '../../api/client';
import type { LoginChallenge, LoginResponse } from '../../api/types';
import { ErrorAlert, Loading } from '../../components/common';
import { t, useLanguage } from '../../i18n';
import type { PhoneLinkMode } from '../../lib/memberAccess';
import { useSession } from '../../lib/session';
import { type Consent, consentBody, consentGiven, LegalConsent } from '../legal/LegalConsent';
import { readInviteToken } from './AcceptInvitePage';
import { AuthShell } from './AuthShell';

interface Preview {
  mode: PhoneLinkMode;
  accountName: string;
  fullName: string;
  emailHint: string | null;
  expiresAt: string;
}

export function PhoneLinkPage() {
  useLanguage(); // dil değişince sayfa yeniden çizilsin
  const location = useLocation();
  const navigate = useNavigate();
  const { token: session, user, adoptToken, fetchImpl } = useSession();
  // Bu telefonda başkasının oturumu açık olabilir: istekler onun anahtarını taşımaz, yanlış parola o oturumu kapatmaz.
  const guest = useMemo(() => createApi({ getToken: () => null, getAccountId: () => null, fetchImpl }), [fetchImpl]);
  const [link] = useState(() => readInviteToken(location.hash, ''));
  const accountId = link.split('.')[0];
  useEffect(() => {
    if (location.hash) navigate(location.pathname, { replace: true });
  }, [location.hash, location.pathname, navigate]);

  // Sorgu önbelleğinde tutulmaz: girişte önbellek temizlenir ve kullanılmış bağlantı yeniden sorulup hata gösterirdi.
  const [preview, setPreview] = useState<{ data?: Preview; error?: unknown }>({});
  const load = useCallback(() => {
    setPreview({});
    guest.post<Preview>('/auth/phone-link/preview', { token: link }).then((data) => setPreview({ data }), (error: unknown) => setPreview({ error }));
  }, [guest, link]);
  useEffect(() => {
    if (link) load();
  }, [link, load]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [consent, setConsent] = useState<Consent>({ terms: false, privacy: false });
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const p = preview.data;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      if (challenge) {
        const res = await guest.post<LoginResponse>('/auth/login/2fa', { challenge, code: code.trim(), rememberDevice: false });
        await adoptToken(res.accessToken, accountId);
      } else {
        const body = p!.mode === 'SETUP' ? { token: link, email: email.trim(), password, ...consentBody(consent) } : { token: link, password };
        const res = await guest.post<LoginResponse | LoginChallenge>(`/auth/phone-link/${p!.mode === 'SETUP' ? 'setup' : 'login'}`, body);
        if ('twoFactorRequired' in res) {
          setChallenge(res.challenge);
          setBusy(false);
          return;
        }
        await adoptToken(res.accessToken, accountId);
      }
      navigate('/m', { replace: true });
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  if (!link || preview.error) {
    return (
      <AuthShell title={t('Bağlantı geçersiz')}>
        <Stack spacing={2}>
          {preview.error ? <ErrorAlert error={preview.error} onRetry={preview.error instanceof ApiError && preview.error.status === 404 ? undefined : load} /> : <Alert severity="warning">{t('Yöneticinizin gösterdiği QR kodunu yeniden okutun ya da yeni bir kod isteyin.')}</Alert>}
          <Button onClick={() => navigate('/', { replace: true })}>{t('Giriş sayfasına git')}</Button>
        </Stack>
      </AuthShell>
    );
  }
  if (!p) return <Loading />;

  if (challenge) {
    return (
      <AuthShell title={t('İki adımlı doğrulama')}>
        <form onSubmit={submit} noValidate>
          <Stack spacing={2}>
            <Typography color="text.secondary">{t('Doğrulayıcı uygulamadaki 6 haneli kodu ya da yedek kodlarınızdan birini girin.')}</Typography>
            <TextField label={t('Doğrulama kodu')} autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} autoFocus />
            <ErrorAlert error={error} />
            <Button type="submit" variant="contained" size="large" disabled={busy || !code.trim()}>
              {t('Doğrula')}
            </Button>
          </Stack>
        </form>
      </AuthShell>
    );
  }

  const setup = p.mode === 'SETUP';
  const left = error instanceof ApiError && error.code === 'PHONE_LINK_WRONG_PASSWORD' ? ((error.details as { attemptsLeft?: number } | undefined)?.attemptsLeft ?? null) : null;
  const ready = setup ? /.+@.+\..+/.test(email.trim()) && password.length >= 8 && consentGiven(consent) : !!password;
  return (
    <AuthShell title={t('Telefonunuzu bağlayın')}>
      <form onSubmit={submit} noValidate>
        <Stack spacing={2}>
          <Typography color="text.secondary">
            {setup
              ? t('Merhaba {ad}. {hesap} hesabına telefonunuzdan girmek için e-postanızı yazın ve bir parola belirleyin.', { ad: p.fullName, hesap: p.accountName })
              : t('Merhaba {ad}. {hesap} hesabına girmek için kendi parolanızı yazın.', { ad: p.fullName, hesap: p.accountName })}
          </Typography>
          {session && user && <Alert severity="warning">{t('Bu cihazda {email} ile açık oturum var. Devam ederseniz onun yerine siz girersiniz.', { email: user.email })}</Alert>}
          {setup ? (
            <TextField label={t('E-posta')} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
          ) : (
            p.emailHint && <TextField label={t('E-posta')} value={p.emailHint} disabled />
          )}
          <TextField
            label={setup ? t('Parola belirleyin') : t('Parola')}
            type="password"
            autoComplete={setup ? 'new-password' : 'current-password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            helperText={setup ? t('En az 8 karakter.') : undefined}
            autoFocus={!setup}
          />
          {setup && <LegalConsent value={consent} onChange={setConsent} />}
          <ErrorAlert error={error} />
          {left !== null && (
            <Typography variant="body2" color="text.secondary">
              {t('Kalan deneme: {n}', { n: left })}
            </Typography>
          )}
          <Button type="submit" variant="contained" size="large" disabled={busy || !ready}>
            {t('Telefonumu bağla')}
          </Button>
        </Stack>
      </form>
    </AuthShell>
  );
}
