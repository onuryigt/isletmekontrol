import { readDemo } from '../../components/DemoNotice';
import Visibility from "@mui/icons-material/Visibility";
import VisibilityOff from "@mui/icons-material/VisibilityOff";
import { IconButton, InputAdornment, Button, Checkbox, FormControlLabel, Link, Stack, TextField, Typography } from '@mui/material';
import { FormEvent, useState } from 'react';
import { Link as RouterLink, useLocation, useNavigate } from 'react-router-dom';

import { ErrorAlert } from '../../components/common';
import { BRAND } from '../../config';
import { useSession } from '../../lib/session';
import { adminPath, isStaffSite, moduleTarget, roofPortal, STAFF_ADMIN_BASE } from '../../lib/staffSite';
import { LoginShell } from './LoginShell';
import { t, useLanguage } from '../../i18n';
import type { LoginResponse } from '../../api/types';

export function LoginPage() {
  useLanguage(); // dil değişince sayfa yeniden çizilsin
  const portal = roofPortal();
  const { login, loginSecondStep } = useSession();
  const location = useLocation();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  // u-merkez G10: iki adımlı doğrulama açıksa parolanın ardından kod sorulur.
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [remember, setRemember] = useState(false);
  const [useBackup, setUseBackup] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const first = challenge ? await loginSecondStep(challenge, code, remember) : await login(email.trim(), password);
      if ('twoFactorRequired' in first) {
        setChallenge(first.challenge);
        setBusy(false);
        return;
      }
      go(first);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  function go(res: LoginResponse) {
    const from: unknown = location.state?.from;
    if (isStaffSite()) {
      // Personel adresi: her zaman yönetim paneli (geldiği panel sayfasına döner).
      const back = typeof from === 'string' && (from === STAFF_ADMIN_BASE || from.startsWith(STAFF_ADMIN_BASE + '/')) ? from : STAFF_ADMIN_BASE;
      navigate(back, { replace: true });
      return;
    }
    const target = moduleTarget(from);
    if (target && res.accounts.length) {
      navigate(res.accounts.length === 1 ? target : '/hesaplar', { replace: true, state: { from: target } });
      return;
    }
    // Hesabı olmayan kişi ana sayfaya gider: işletmesiz platform yöneticisi oradan /yonetim'e, diğerleri hesap seçmeye.
    navigate(from === adminPath() ? adminPath() : res.accounts.length <= 1 ? '/' : '/hesaplar', { replace: true });
  }

  if (challenge) {
    return (
      <LoginShell title={t('İki adımlı doğrulama')} subtitle={useBackup ? t('Yedek kodlarınızdan birini girin.') : t('Telefonunuzdaki doğrulayıcı uygulamanın gösterdiği 6 haneli kodu girin.')}>
        <form onSubmit={submit} noValidate>
          <ErrorAlert error={error} />
          <Stack spacing={2}>
            <TextField
              label={useBackup ? t('Yedek kod') : t('Doğrulama kodu')}
              inputMode={useBackup ? 'text' : 'numeric'}
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              required
              autoFocus
            />
            <FormControlLabel control={<Checkbox checked={remember} onChange={(e) => setRemember(e.target.checked)} />} label={t('Bu cihazı 30 gün hatırla')} />
            <Button type="submit" variant="contained" size="large" disabled={busy || !code.trim()}>
              {t('Doğrula')}
            </Button>
            <Link component="button" type="button" variant="body2" onClick={() => { setUseBackup((v) => !v); setCode(''); }} sx={{ alignSelf: 'flex-start' }}>
              {useBackup ? t('Doğrulayıcı kodunu kullan') : t('Telefonum yanımda değil: yedek kod kullan')}
            </Link>
            <Link component="button" type="button" variant="body2" onClick={() => { setChallenge(null); setCode(''); setError(null); }} sx={{ alignSelf: 'flex-start' }}>
              {t('Geri dön')}
            </Link>
          </Stack>
        </form>
      </LoginShell>
    );
  }

  return (
    <LoginShell title={portal ? BRAND + ' ' + portal : t('Giriş yap')} subtitle={
      portal === 'HQ' ? t('Şirket sahibi hesabınızla giriş yapın.') :
      portal === 'Team' ? t('Size tanımlanan @roofpos.com adresiyle giriş yapın.') :
      t('İşletmenize ve ekibinize kaldığınız yerden devam edin.')}>
      <form onSubmit={submit} noValidate>
        <ErrorAlert error={error} />
        <Stack spacing={2}>
          <TextField label={t('E-posta')} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
          <TextField label={t('Parola')} type={visible ? "text" : "password"} slotProps={{ input: { endAdornment: (
            <InputAdornment position="end">
              <IconButton type="button" aria-label={visible ? t("Gizle") : t("Göster")} onClick={() => setVisible(!visible)} edge="end">
                {visible ? <VisibilityOff fontSize="small" /> : <Visibility fontSize="small" />}
              </IconButton>
            </InputAdornment>
          ) } }} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          {!readDemo() && <Link component={RouterLink} to="/sifremi-unuttum" variant="body2" sx={{ alignSelf: 'flex-end', display: 'inline-flex', alignItems: 'center', minHeight: 36 }}>
            {t('Parolamı unuttum')}
          </Link>}
          <Button type="submit" variant="contained" size="large" disabled={busy || !email || !password}>
            {t('Giriş yap')}
          </Button>
        </Stack>
      </form>
      {!isStaffSite() && !readDemo() && <Typography sx={{ mt: 3, pt: 2.5, borderTop: 1, borderColor: 'divider' }} color="text.secondary" textAlign="center">
        {t('Hesabınız yok mu?')}{' '}
        <Link component={RouterLink} to="/kayit">
          {t('Ücretsiz deneyin')}
        </Link>
      </Typography>}
    </LoginShell>
  );
}
