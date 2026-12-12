import { Alert, Button, Link, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { FormEvent, useState } from 'react';
import { Link as RouterLink, useLocation, useNavigate } from 'react-router-dom';

import { ErrorAlert } from '../../components/common';
import { PhoneCodeInput, usePhoneVerificationRequired, validPhoneCode } from '../../components/PhoneVerification';
import type { PhoneCodeSent } from '../../api/types';
import { planIntentFromSearch, savePlanIntent } from '../../lib/planIntent';
import { useSession } from '../../lib/session';
import { consentBody, consentGiven, LegalConsent, type Consent } from '../legal/LegalConsent';
import { AuthShell } from './AuthShell';

export const SECTORS = ['Kafe', 'Restoran', 'Pastane / Fırın', 'Perakende mağaza', 'Market', 'Güzellik / Kuaför', 'Spor salonu', 'Otel / Konaklama', 'Diğer'];

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateSignup(v: { fullName: string; email: string; password: string; businessName: string; phone: string }) {
  const errors: Record<string, string> = {};
  if (v.fullName.trim().length < 2) errors.fullName = 'Adınızı ve soyadınızı yazın.';
  if (!EMAIL.test(v.email.trim())) errors.email = 'Geçerli bir e-posta adresi yazın.';
  if (v.password.length < 8) errors.password = 'Parola en az 8 karakter olmalı.';
  if (v.businessName.trim().length < 2) errors.businessName = 'İşletmenizin adını yazın.';
  if (!v.phone.trim()) errors.phone = 'Telefon numaranızı yazın.';
  else if (!/^\+?[0-9 ]{10,20}$/.test(v.phone.trim())) errors.phone = 'Telefonu 05xx xxx xx xx biçiminde yazın.';
  return errors;
}

export function SignupPage() {
  const { signup, api } = useSession();
  const phoneRequired = usePhoneVerificationRequired();
  const [phoneCode, setPhoneCode] = useState('');
  const navigate = useNavigate();
  const { search } = useLocation();
  // Fiyat sayfasından gelen seçim (?sube=3&donem=yillik): abonelik ekranında hazır gelir.
  const [intent] = useState(() => planIntentFromSearch(search));
  const [v, setV] = useState({ fullName: '', email: '', password: '', phone: '', businessName: '', sector: '', branchName: '' });
  const [consent, setConsent] = useState<Consent>({ terms: false, privacy: false });
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const errors = validateSignup(v);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  const show = (k: string) => (touched ? errors[k] : undefined);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (Object.keys(errors).length || !consentGiven(consent)) return;
    if (phoneRequired && !validPhoneCode(phoneCode)) return;
    setBusy(true);
    setError(null);
    try {
      await signup({
        fullName: v.fullName.trim(),
        email: v.email.trim(),
        password: v.password,
        phone: v.phone.trim(),
        phoneCode: phoneRequired ? phoneCode : undefined,
        businessName: v.businessName.trim(),
        sector: v.sector || undefined,
        branchName: v.branchName.trim() || undefined,
        ...consentBody(consent),
      });
      savePlanIntent(intent);
      // Bu telefonla daha önce deneme kullanıldıysa hesap denemesiz (salt okunur) açılır;
      // panel bunu söyler ve sahibe "Aboneliğe git" düğmesini gösterir.
      navigate('/panel', { replace: true });
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  return (
    <AuthShell title="Ücretsiz deneyin" subtitle="14 gün boyunca bütün özellikler açık. Kart bilgisi istemiyoruz." wide>
      <form onSubmit={submit} noValidate>
        <ErrorAlert error={error} />
        <Stack spacing={2}>
          <Typography variant="subtitle2" color="text.secondary">
            Siz
          </Typography>
          <TextField label="Ad soyad" autoComplete="name" value={v.fullName} onChange={set('fullName')} error={!!show('fullName')} helperText={show('fullName')} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField label="E-posta" type="email" autoComplete="email" value={v.email} onChange={set('email')} error={!!show('email')} helperText={show('email')} />
            <TextField
              label="Cep telefonu"
              type="tel"
              autoComplete="tel"
              value={v.phone}
              onChange={set('phone')}
              error={!!show('phone')}
              helperText={show('phone') ?? 'Ücretsiz deneme her telefon numarasına bir kez verilir.'}
            />
          </Stack>
          {phoneRequired && (
            <PhoneCodeInput
              phone={v.phone}
              code={phoneCode}
              onCode={setPhoneCode}
              showError={touched}
              send={() => api.post<PhoneCodeSent>('/auth/phone/code', { phone: v.phone.trim() }, { account: false })}
            />
          )}
          <TextField
            label="Parola"
            type="password"
            autoComplete="new-password"
            value={v.password}
            onChange={set('password')}
            error={!!show('password')}
            helperText={show('password') ?? 'En az 8 karakter.'}
          />
          <Typography variant="subtitle2" color="text.secondary" sx={{ pt: 1 }}>
            İşletmeniz
          </Typography>
          <TextField label="İşletme adı" value={v.businessName} onChange={set('businessName')} error={!!show('businessName')} helperText={show('businessName')} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField select label="Sektör (isteğe bağlı)" value={v.sector} onChange={set('sector')}>
              <MenuItem value="">Seçilmedi</MenuItem>
              {SECTORS.map((s) => (
                <MenuItem key={s} value={s}>
                  {s}
                </MenuItem>
              ))}
            </TextField>
            <TextField label="İlk şube adı" placeholder="Merkez" value={v.branchName} onChange={set('branchName')} />
          </Stack>
          {intent && (
            <Alert severity="success" variant="outlined">
              Seçtiğiniz plan: {intent.branches} şube, {intent.period === 'YEARLY' ? 'yıllık' : 'aylık'} ödeme. Deneme sırasında ödeme alınmaz; abone olurken bu seçim hazır
              gelir, isterseniz değiştirirsiniz.
            </Alert>
          )}
          <Alert severity="info" variant="outlined">
            Daha sonra yeni işletmeler, şubeler ve ekip arkadaşları ekleyebilirsiniz.
          </Alert>
          <LegalConsent value={consent} onChange={setConsent} showError={touched} />
          <Button type="submit" variant="contained" size="large" disabled={busy}>
            Hesabımı oluştur
          </Button>
        </Stack>
      </form>
      <Typography sx={{ mt: 3 }} color="text.secondary" textAlign="center">
        Zaten hesabınız var mı?{' '}
        <Link component={RouterLink} to="/giris">
          Giriş yapın
        </Link>
      </Typography>
      <Typography sx={{ mt: 1 }} color="text.secondary" textAlign="center" variant="body2">
        <Link component={RouterLink} to="/fiyatlar">
          Fiyatları görün
        </Link>
      </Typography>
    </AuthShell>
  );
}
