/**
 * SMS ile telefon doğrulaması: kod gönderme alanı ve "Telefonum" kartı.
 *
 * Doğrulama açıksa (`GET /auth/phone/config`) kayıt, yeni hesap ve telefon
 * değişikliği telefona gelen 6 haneli kodu ister. Kapalıysa bu alanlar
 * görünmez ve telefon kodsuz kaydedilir.
 */
import PhoneIphoneIcon from '@mui/icons-material/PhoneIphone';
import { Alert, Box, Button, Card, CardContent, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';
import { useMutation, useQuery } from '@tanstack/react-query';
import { FormEvent, useState } from 'react';

import type { PhoneCodeSent, PhoneConfig, User } from '../api/types';
import { useSession } from '../lib/session';
import { ErrorAlert, errorText } from './common';
import { useCountdown } from './EmailVerification';
import { t } from '../i18n';

const PHONE = /^\+?[0-9 ]{10,20}$/;

export function usePhoneConfig() {
  const { api } = useSession();
  return useQuery({
    queryKey: ['phone-config'],
    queryFn: () => api.get<PhoneConfig>('/auth/phone/config', { account: false }),
    staleTime: 5 * 60_000,
  });
}

/** Doğrulama açık mı. Ayar okunamazsa (eski sunucu) kapalı sayılır. */
export function usePhoneVerificationRequired(): boolean {
  return usePhoneConfig().data?.required === true;
}

export function validPhoneCode(code: string) {
  return /^\d{6}$/.test(code.replace(/[\s-]/g, ''));
}

/**
 * "Kod gönder" düğmesi ve kod alanı. `send` kodu gönderen isteği yapar;
 * gönderildikten sonra düğme yeniden gönderme süresi kadar bekler.
 */
export function PhoneCodeInput({
  phone,
  code,
  onCode,
  send,
  showError,
}: {
  phone: string;
  code: string;
  onCode(code: string): void;
  send(): Promise<PhoneCodeSent>;
  /** Form gönderilmeye çalışıldıysa boş/eksik kodu hata olarak göster. */
  showError?: boolean;
}) {
  const config = usePhoneConfig().data;
  const [sent, setSent] = useState<{ retryAfterSec: number; at: number; smsDelivered?: boolean } | null>(null);
  const wait = useCountdown(sent?.retryAfterSec, sent?.at);
  const request = useMutation({
    mutationFn: send,
    onSuccess: (r) => setSent({ retryAfterSec: r.retryAfterSec, at: Date.now(), smsDelivered: r.smsDelivered }),
  });
  const phoneOk = PHONE.test(phone.trim());
  const codeError = showError && !validPhoneCode(code) ? (sent ? t('Telefonunuza gelen 6 haneli kodu yazın.') : t('Önce "Kod gönder" ile telefonunuza kod isteyin.')) : undefined;
  const minutes = config?.ttlMinutes ?? 5;

  return (
    <Stack spacing={1}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'flex-start' }}>
        <Button
          variant="outlined"
          onClick={() => request.mutate()}
          disabled={!phoneOk || request.isPending || wait > 0}
          sx={{ whiteSpace: 'nowrap', minWidth: 170, height: 56 }}
        >
          {wait > 0 ? t('Yeniden gönder ({wait} sn)', { wait }) : sent ? t('Kodu yeniden gönder') : t('Kod gönder')}
        </Button>
        <TextField
          label={t('SMS kodu')}
          value={code}
          onChange={(e) => onCode(e.target.value.replace(/[^\d]/g, '').slice(0, 6))}
          inputProps={{ inputMode: 'numeric', autoComplete: 'one-time-code', maxLength: 6 }}
          error={!!codeError}
          helperText={codeError ?? (sent ? t('Kod {minutes} dakika geçerli.', { minutes }) : t('Telefonunuza 6 haneli bir kod göndereceğiz.'))}
          fullWidth
        />
      </Stack>
      {request.isError && <Alert severity="error">{errorText(request.error)}</Alert>}
      {sent && sent.smsDelivered === false && (
        <Alert severity="info" variant="outlined">
          {t('Test kurulumu: SMS gerçekten gönderilmiyor, kod sunucu günlüğüne yazıldı.')}
        </Alert>
      )}
    </Stack>
  );
}

/** Kişinin telefonu: doğrulanma durumu ve değiştirme. */
export function PhoneSettingsCard() {
  const { user } = useSession();
  const required = usePhoneVerificationRequired();
  const [open, setOpen] = useState(false);
  if (!user) return null;
  return (
    <Card>
      <CardContent>
        <Typography variant="h6" component="h2" gutterBottom>
          {t('Telefonum')}
        </Typography>
        <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 2 }}>
          <PhoneIphoneIcon color="action" />
          <Typography>{user.phone ?? t('Telefon kayıtlı değil')}</Typography>
          {user.phone && required && (
            <Chip size="small" color={user.phoneVerified ? 'success' : 'warning'} label={user.phoneVerified ? t('Doğrulandı') : t('Doğrulanmadı')} />
          )}
        </Stack>
        {user.phone && required && !user.phoneVerified && (
          <Alert severity="warning" variant="outlined" sx={{ mb: 2 }}>
            {t('Telefonunuz doğrulanmamış. Yeni hesap açmadan önce SMS koduyla doğrulamanız gerekir.')}
          </Alert>
        )}
        <Button variant="outlined" onClick={() => setOpen(true)}>
          {!user.phone ? t('Telefon ekle') : required && !user.phoneVerified ? t('Doğrula ya da değiştir') : t('Telefonu değiştir')}
        </Button>
      </CardContent>
      {open && <ChangePhoneDialog user={user} required={required} onClose={() => setOpen(false)} />}
    </Card>
  );
}

function ChangePhoneDialog({ user, required, onClose }: { user: User; required: boolean; onClose(): void }) {
  const { api, refreshMe } = useSession();
  const [phone, setPhone] = useState(user.phone && !user.phoneVerified ? user.phone : '');
  const [code, setCode] = useState('');
  const [touched, setTouched] = useState(false);
  const save = useMutation({
    mutationFn: () => api.put<{ user: User }>('/me/phone', { phone: phone.trim(), phoneCode: required ? code.replace(/[\s-]/g, '') : undefined }, { account: false }),
    onSuccess: async () => {
      await refreshMe();
      onClose();
    },
  });
  const phoneOk = PHONE.test(phone.trim());

  function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (!phoneOk || (required && !validPhoneCode(code))) return;
    save.mutate();
  }

  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} fullWidth maxWidth="sm">
      <form onSubmit={submit} noValidate>
        <DialogTitle>{user.phone ? t('Telefon numaram') : t('Telefon ekle')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField
              label={t('Cep telefonu')}
              type="tel"
              autoComplete="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              error={touched && !phoneOk}
              helperText={touched && !phoneOk ? t('Telefonu 05xx xxx xx xx biçiminde yazın.') : undefined}
            />
            {required && (
              <PhoneCodeInput
                phone={phone}
                code={code}
                onCode={setCode}
                showError={touched}
                send={() => api.post<PhoneCodeSent>('/me/phone/code', { phone: phone.trim(), purpose: 'CHANGE' }, { account: false })}
              />
            )}
            <Box>
              <Typography variant="body2" color="text.secondary">
                {t('Ücretsiz deneme hakkı telefon numarasına bağlıdır; numaranızı değiştirmek yeni bir deneme hakkı vermez.')}
              </Typography>
            </Box>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={save.isPending}>
            {t('Kaydet')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
