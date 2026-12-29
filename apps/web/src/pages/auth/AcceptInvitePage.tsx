import { Alert, Box, Button, Collapse, FormControlLabel, Stack, Switch, TextField, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { FormEvent, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import type { InvitationPreview } from '../../api/types';
import { ErrorAlert, Loading } from '../../components/common';
import { ProfileFields } from '../../components/personnel/ProfileFields';
import { formFromProfile, profileFormError, profilePatch, type ProfileForm } from '../../lib/personnel';
import { useSession } from '../../lib/session';
import { consentBody, consentGiven, LegalConsent, type Consent } from '../legal/LegalConsent';
import { retryIfBusy } from '../../lib/pinBusy';
import { AuthShell } from './AuthShell';
import { t, useLanguage } from '../../i18n';

/**
 * Davet bağlantısı: /davet#<jeton>. Jeton adres çubuğunun # kısmında durur,
 * böylece sunucu günlüklerine ve başka sitelere (Referer) gitmez.
 */
export function readInviteToken(hash: string, search: string): string {
  try {
    const fromHash = decodeURIComponent(hash.replace(/^#/, '')).trim();
    if (fromHash) return fromHash;
  } catch {
    // Bozuk bağlantıda eski bir davet parametresine dönme.
    return '';
  }
  return new URLSearchParams(search).get('t')?.trim() ?? '';
}

export function AcceptInvitePage() {
  const { key } = useLocation();
  // Aynı sekmede başka bir davete geçildiğinde kişisel bilgiler ve onaylar sıfırlanır.
  return <InviteForm key={key} />;
}

function InviteForm() {
  useLanguage(); // dil değişince sayfa yeniden çizilsin
  const location = useLocation();
  const navigate = useNavigate();
  const { api, token: session, user, login, logout, adoptToken, refreshMe, selectAccount } = useSession();
  // Adres durumunda taşınır: oturum açılınca dil değişip sayfa yeniden kurulsa da uyarı kalır.
  const pinRemoved = (location.state as { pinRemoved?: boolean } | null)?.pinRemoved === true;
  const inviteToken = readInviteToken(location.hash, location.search);
  const accountId = inviteToken.split('.')[0];

  const preview = useQuery({
    queryKey: ['invite-preview', inviteToken],
    queryFn: () => api.post<InvitationPreview>('/invitations/preview', { token: inviteToken }, { account: false }),
    enabled: !!inviteToken,
    retry: false,
  });

  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [consent, setConsent] = useState<Consent>({ terms: false, privacy: false });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  // Özlük bilgileri isteğe bağlı: doldurulursa yöneticinin onayına gider (39. aşama).
  const [withProfile, setWithProfile] = useState(false);
  const [profile, setProfile] = useState<ProfileForm>(() => formFromProfile(null));
  const profileBody = () => {
    if (!withProfile) return {};
    const body = profilePatch(profile, formFromProfile(null));
    return Object.keys(body).length ? { profile: body } : {};
  };
  const profileError = withProfile ? profileFormError(profile) : null;
  const profileSection = (
    <Box>
      <FormControlLabel
        control={<Switch checked={withProfile} onChange={(e) => setWithProfile(e.target.checked)} />}
        label={t('Özlük bilgilerimi şimdi gireyim (isteğe bağlı)')}
      />
      <Collapse in={withProfile} unmountOnExit>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {t('Doldurduğunuz bilgiler yöneticinizin onayından sonra personel dosyanıza işlenir. Hepsi isteğe bağlıdır; sonradan uygulamadaki Dosyam ekranından da gönderebilirsiniz. Kimlik numarası ve banka bilgileri şifreli saklanır.')}
        </Typography>
        <ProfileFields form={profile} onChange={(field, value) => setProfile((f) => ({ ...f, [field]: value }))} sensitive dense />
        {profileError && (
          <Alert severity="warning" sx={{ mt: 2 }}>
            {profileError}
          </Alert>
        )}
      </Collapse>
    </Box>
  );

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  /** Yetkili bir role geçen kişinin, başkasının verdiği PIN'i kalkar; bunu görmeden ilerlemez. */
  const leave = (res: { pinRemoved?: boolean } | undefined) =>
    res?.pinRemoved ? navigate('/davet', { replace: true, state: { pinRemoved: true } }) : navigate('/', { replace: true });

  const acceptAsNew = () => {
    void run(async () => {
      const res = await api.post<{ accessToken: string; pinRemoved?: boolean }>('/invitations/accept', { token: inviteToken, fullName: fullName.trim(), password, ...consentBody(consent), ...profileBody() }, { account: false });
      await adoptToken(res.accessToken, accountId);
      leave(res);
    });
  };

  const acceptAsMe = () =>
    void run(async () => {
      const res = await api.post<{ pinRemoved?: boolean }>('/invitations/accept', { token: inviteToken, ...profileBody() }, { account: false });
      await refreshMe();
      selectAccount(accountId);
      leave(res);
    });

  const loginThenStay = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await login(preview.data!.email, password);
      setPassword('');
      setBusy(false);
    });
  };

  if (pinRemoved) {
    return (
      <AuthShell title={t('Ekibe katıldınız')}>
        <Stack spacing={2}>
          <Alert severity="info">{t("Satış ekranı PIN'iniz kaldırıldı. Satış ekranına girmek için Hesabım sayfasından yeni PIN'inizi belirleyin.")}</Alert>
          <Button variant="contained" size="large" fullWidth sx={{ minHeight: 48 }} onClick={() => navigate('/', { replace: true })}>
            {t('Devam et')}
          </Button>
        </Stack>
      </AuthShell>
    );
  }
  if (!inviteToken) {
    return (
      <AuthShell title={t('Davet bağlantısı eksik')}>
        <Alert severity="warning">{t('Bağlantının tamamını açtığınızdan emin olun ya da sizi davet eden kişiden yeni bir bağlantı isteyin.')}</Alert>
      </AuthShell>
    );
  }
  if (preview.isPending) return <Loading />;
  if (preview.isError) {
    return (
      <AuthShell title={t('Davet geçersiz')}>
        <Alert severity="warning">{t('Bu davet bulunamadı, kullanılmış ya da süresi dolmuş. Sizi davet eden kişiden yeni bir bağlantı isteyin.')}</Alert>
      </AuthShell>
    );
  }

  const p = preview.data;
  const intro = (
    <Typography color="text.secondary" sx={{ mb: 2 }}>
      {t('{hesap} sizi {rol} olarak ekibine davet etti. Davet {email} adresine gönderildi.', { hesap: p.accountName, rol: p.roleName, email: p.email })}
    </Typography>
  );

  if (session && !user) return <Loading />;
  if (session && user) {
    const sameEmail = user.email.toLowerCase() === p.email.toLowerCase();
    return (
      <AuthShell title={t('Daveti kabul edin')} wide={withProfile}>
        {intro}
        {sameEmail ? (
          <Stack spacing={2}>
            {profileSection}
            <ErrorAlert error={error} onRetry={retryIfBusy(error, acceptAsMe)} />
            <Button variant="contained" size="large" fullWidth onClick={acceptAsMe} disabled={busy || !!profileError}>
              {t('Daveti kabul et')}
            </Button>
          </Stack>
        ) : (
          <Stack spacing={2}>
            <Alert severity="warning">
              {t('Şu an {email} ile giriş yaptınız. Bu davet başka bir e-posta adresine gönderildi.', { email: user.email })}
            </Alert>
            <Button variant="outlined" onClick={logout}>
              {t('Çıkış yap ve devam et')}
            </Button>
          </Stack>
        )}
      </AuthShell>
    );
  }

  if (p.hasUser) {
    return (
      <AuthShell title={t('Giriş yapıp katılın')}>
        {intro}
        <form onSubmit={loginThenStay} noValidate>
          <ErrorAlert error={error} />
          <Stack spacing={2}>
            <TextField label={t('E-posta')} value={p.email} disabled />
            <TextField label={t('Parola')} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
            <Button type="submit" variant="contained" size="large" disabled={busy || !password}>
              {t('Giriş yap')}
            </Button>
          </Stack>
        </form>
      </AuthShell>
    );
  }

  return (
    <AuthShell title={t('Ekibe katılın')} wide={withProfile}>
      {intro}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          acceptAsNew();
        }}
        noValidate
      >
        <Stack spacing={2}>
          <TextField label={t('Ad soyad')} autoComplete="name" value={fullName} onChange={(e) => setFullName(e.target.value)} autoFocus />
          <TextField
            label={t('Parola belirleyin')}
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            helperText={t('En az 8 karakter.')}
          />
          {profileSection}
          <LegalConsent value={consent} onChange={setConsent} />
          {/* Özlük bilgileri açıkken form uzundur: hata düğmenin yanında görünür. */}
          <ErrorAlert error={error} onRetry={retryIfBusy(error, acceptAsNew)} />
          <Button type="submit" variant="contained" size="large" disabled={busy || fullName.trim().length < 2 || password.length < 8 || !consentGiven(consent) || !!profileError}>
            {t('Katıl')}
          </Button>
        </Stack>
      </form>
    </AuthShell>
  );
}
