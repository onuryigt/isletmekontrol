import { readDemo } from '../../components/DemoNotice';
import { Alert, Autocomplete, Box, Button, Checkbox, FormControl, FormControlLabel, FormLabel, Link, MenuItem, Radio, RadioGroup, Stack, TextField, Typography } from '@mui/material';
import { FormEvent, useEffect, useRef, useState } from 'react';
import { Link as RouterLink, useLocation, useNavigate } from 'react-router-dom';

import { ErrorAlert } from '../../components/common';
import { PhoneCodeInput, usePhoneVerificationRequired, validPhoneCode } from '../../components/PhoneVerification';
import type { BusinessModel, PhoneCodeSent } from '../../api/types';
import { planIntentFromSearch, savePlanIntent } from '../../lib/planIntent';
import { useSession } from '../../lib/session';
import { signupSourceFrom } from '../../lib/signupSource';
import { consentBody, consentGiven, LegalConsent, type Consent } from '../legal/LegalConsent';
import { AuthShell, DemoLogin } from './AuthShell';
import { PROVINCES } from '../../lib/provinces';
import { fold } from '../../lib/fold';
import { t, tx, useLanguage } from '../../i18n';

export const SECTORS = [tx('Kafe'), tx('Restoran'), tx('Pastane / Fırın'), tx('Perakende mağaza'), tx('Market'), tx('Güzellik / Kuaför'), tx('Spor salonu'), tx('Otel / Konaklama'), tx('Diğer')];

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type SignupModel = Extract<BusinessModel, 'SINGLE' | 'MULTI_BRANCH'>;

/** Kayıtta seçilen işletme yapısı. Franchise'ı yalnız destek ekibi açar. */
export const SIGNUP_MODELS: { value: SignupModel; label: string; help: string }[] = [
  { value: 'SINGLE', label: tx('Tek işletme'), help: tx('Tek bir noktada çalışıyorum. Panel sade kalır, şube ayarları görünmez.') },
  { value: 'MULTI_BRANCH', label: tx('Birden fazla şubem var'), help: tx('Şubeleri ayrı yönetirim; şube listesi ve şubeye özel ayarlar açık olur.') },
];

export function validateSignup(v: { fullName: string; email: string; password: string; businessName: string; phone: string }) {
  const errors: Record<string, string> = {};
  if (v.fullName.trim().length < 2) errors.fullName = t('Adınızı ve soyadınızı yazın.');
  if (!EMAIL.test(v.email.trim())) errors.email = t('Geçerli bir e-posta adresi yazın.');
  if (v.password.length < 8) errors.password = t('Parola en az 8 karakter olmalı.');
  if (v.businessName.trim().length < 2) errors.businessName = t('İşletmenizin adını yazın.');
  if (!v.phone.trim()) errors.phone = t('Telefon numaranızı yazın.');
  else if (!/^\+?[0-9 ]{10,20}$/.test(v.phone.trim())) errors.phone = t('Telefonu 05xx xxx xx xx biçiminde yazın.');
  return errors;
}

export function SignupPage() {
  useLanguage();
  if (readDemo()) return <AuthShell title={t('Deneme ortamı')} subtitle={t('Bu deneme ortamında yeni hesap oluşturulamaz.')}>
    <DemoLogin />
  </AuthShell>;
  return <SignupPageForm />;
}

function SignupPageForm() {
  const { signup, api } = useSession();
  const phoneRequired = usePhoneVerificationRequired();
  const [phoneCode, setPhoneCode] = useState('');
  const navigate = useNavigate();
  const { search } = useLocation();
  // Fiyat sayfasından gelen seçim (?sube=3&donem=yillik): abonelik ekranında hazır gelir.
  const [intent] = useState(() => planIntentFromSearch(search));
  const [v, setV] = useState({ fullName: '', email: '', password: '', phone: '', businessName: '', sector: '' });
  const [place, setPlace] = useState({ city: '', district: '' });
  // Fiyat sayfasında birden fazla şube seçildiyse çok şubeli ön seçili gelir.
  const [model, setModel] = useState<SignupModel>(() => ((intent?.branches ?? 1) > 1 ? 'MULTI_BRANCH' : 'SINGLE'));
  const [consent, setConsent] = useState<Consent>({ terms: false, privacy: false });
  const [source] = useState(() => signupSourceFrom(search));
  // İzin kişinin kendisi işaretlemeden verilmez; eski sunucuya yeni alan gönderilmez.
  const [marketing, setMarketing] = useState(false);
  const [accepts, setAccepts] = useState<string[]>([]);
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  // Robot kayıtlara karşı: sunucunun imzaladığı açılış zamanı ve ekranda görünmeyen alan.
  // Zaman alınamazsa kayıt yine yapılır; istek sınırı sunucuda geçerlidir.
  const [formToken, setFormToken] = useState<string>();
  const trap = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let live = true;
    api.get<{ formToken: string; accepts?: string[] }>('/auth/signup/form', { account: false }).then((form) => { if (live) { setFormToken(form.formToken); setAccepts(form.accepts ?? []); } }, () => undefined);
    return () => { live = false; };
  }, [api]);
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
        city: place.city.trim() || undefined,
        district: place.district.trim() || undefined,
        businessModel: model,
        ...consentBody(consent),
        ...(accepts.includes('marketingEmails') ? { marketingEmails: marketing } : {}),
        ...(source && accepts.includes('source') ? { source } : {}),
        ...(formToken ? { formToken } : {}),
        referralNote: trap.current?.value ?? '',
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
    <AuthShell title={t('Ücretsiz deneyin')} subtitle={t('14 gün boyunca bütün özellikler açık. Kart bilgisi istemiyoruz.')} wide>
      <form onSubmit={submit} noValidate>
        <Box aria-hidden="true" sx={{ position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clipPath: 'inset(50%)' }}>
          <input ref={trap} name="referralNote" type="text" tabIndex={-1} autoComplete="off" defaultValue="" />
        </Box>
        <ErrorAlert error={error} />
        <Stack spacing={2}>
          <Typography variant="h6" component="h2">
            {t('Siz')}
          </Typography>
          <TextField label={t('Ad soyad')} autoComplete="name" value={v.fullName} onChange={set('fullName')} error={!!show('fullName')} helperText={show('fullName')} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField label={t('E-posta')} type="email" autoComplete="email" value={v.email} onChange={set('email')} error={!!show('email')} helperText={show('email')} />
            <TextField
              label={t('Cep telefonu')}
              type="tel"
              autoComplete="tel"
              value={v.phone}
              onChange={set('phone')}
              error={!!show('phone')}
              helperText={show('phone') ?? t('Ücretsiz deneme her telefon numarasına bir kez verilir.')}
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
            label={t('Parola')}
            type="password"
            autoComplete="new-password"
            value={v.password}
            onChange={set('password')}
            error={!!show('password')}
            helperText={show('password') ?? t('En az 8 karakter.')}
          />
          <Typography variant="h6" component="h2" sx={{ pt: 2, borderTop: 1, borderColor: 'divider' }}>
            {t('İşletmeniz')}
          </Typography>
          <TextField label={t('İşletme adı')} value={v.businessName} onChange={set('businessName')} error={!!show('businessName')} helperText={show('businessName')} />
          <TextField select label={t('Sektör (isteğe bağlı)')} value={v.sector} onChange={set('sector')}>
            <MenuItem value="">{t('Seçilmedi')}</MenuItem>
            {SECTORS.map((s) => (
              <MenuItem key={s} value={s}>
                {t(s)}
              </MenuItem>
            ))}
          </TextField>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <Autocomplete
              sx={{ flex: { sm: '1 1 0' } }}
              freeSolo
              options={PROVINCES}
              filterOptions={(all, { inputValue }) => all.filter((p) => fold(p).startsWith(fold(inputValue)))}
              inputValue={place.city}
              onInputChange={(_, city) => setPlace({ ...place, city: city.slice(0, 60) })}
              renderInput={(params) => <TextField {...params} label={t('İl (isteğe bağlı)')} />}
            />
            <TextField sx={{ flex: { sm: '1 1 0' } }} label={t('İlçe (isteğe bağlı)')} value={place.district} onChange={(e) => setPlace({ ...place, district: e.target.value.slice(0, 60) })} />
          </Stack>
          {intent && (
            <Alert severity="success" variant="outlined">
              {intent.period === 'YEARLY' ? t('Seçtiğiniz plan: {n} şube, yıllık ödeme.', { n: intent.branches }) : t('Seçtiğiniz plan: {n} şube, aylık ödeme.', { n: intent.branches })}{' '}{t('Deneme sırasında ödeme alınmaz; abone olurken bu seçim hazır gelir, isterseniz değiştirirsiniz.')}
            </Alert>
          )}
          <FormControl>
            <FormLabel id="signup-model">{t('İşletme yapınız')}</FormLabel>
            <RadioGroup aria-labelledby="signup-model" value={model} onChange={(e) => setModel(e.target.value as SignupModel)}>
              {SIGNUP_MODELS.map((m) => (
                <FormControlLabel
                  key={m.value}
                  value={m.value}
                  control={<Radio />}
                  label={
                    <span>
                      <Typography component="span" fontWeight={600}>{t(m.label)}</Typography>
                      <Typography component="span" display="block" variant="body2" color="text.secondary">{t(m.help)}</Typography>
                    </span>
                  }
                  sx={{ alignItems: 'flex-start', mt: 1, '& .MuiRadio-root': { pt: 0.5 } }}
                />
              ))}
            </RadioGroup>
          </FormControl>
          <Alert severity="info" variant="outlined">
            {model === 'MULTI_BRANCH'
              ? t('Hesabınız ilk şubenizle, işletme adıyla açılır. Diğer şubelerinizi panelde Şubeler sayfasından eklersiniz.')
              : t('İşletmeniz işletme adıyla açılır. İleride şube açarsanız panelden çok şubeli yapıya geçebilirsiniz.')}{' '}
            {t('Ekip arkadaşlarınızı sonra ekleyebilirsiniz.')}
          </Alert>
          <LegalConsent value={consent} onChange={setConsent} showError={touched} />
          {accepts.includes('marketingEmails') && (
            <FormControlLabel
              control={<Checkbox checked={marketing} onChange={(e) => setMarketing(e.target.checked)} />}
              label={t('Yenilik ve kampanya e-postası almak istiyorum (isteğe bağlı). Hesabım sayfasından istediğim an kapatabilirim.')}
            />
          )}
          <Button type="submit" variant="contained" size="large" disabled={busy}>
            {t('Hesabımı oluştur')}
          </Button>
        </Stack>
      </form>
      <Typography sx={{ mt: 3 }} color="text.secondary" textAlign="center">
        {t('Zaten hesabınız var mı?')}{' '}
        <Link component={RouterLink} to="/giris">
          {t('Giriş yapın')}
        </Link>
      </Typography>
      <Typography sx={{ mt: 1 }} color="text.secondary" textAlign="center" variant="body2">
        <Link component={RouterLink} to="/fiyatlar">
          {t('Fiyatları görün')}
        </Link>
      </Typography>
    </AuthShell>
  );
}
