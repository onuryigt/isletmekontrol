/**
 * E-posta doğrulama: koddan doğrulama formu, panelde uyarı şeridi.
 *
 * Doğrulanmamış hesap paneli ve kurulum sihirbazını kullanır; ekip davet
 * etmek, abonelik başlatmak ve yeni hesap açmak için doğrulama gerekir.
 */
import MarkEmailReadIcon from '@mui/icons-material/MarkEmailRead';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FormEvent, lazy, Suspense, useEffect, useRef, useState } from 'react';

import type { EmailVerificationStatus } from '../api/types';
import { useSession } from '../lib/session';
import { errorText } from './common';
import { t as translate } from '../i18n';

const ChangeEmailDialog = lazy(() => import('../pages/panel/account/AccountPage').then((m) => ({ default: m.ChangeEmailDialog })));

/** Çevrilmiş cümlede yer tutucunun yerine kalın değer koyar (dil sırası korunur). */
const MARK = '\u0000';
function withStrong(sentence: string, value: string) {
  const [before, after = ''] = sentence.split(MARK);
  return <>{before}<strong>{value}</strong>{after}</>;
}

/** Eski API yanıtlarında alan yoksa doğrulanmış sayılır. */
export function needsEmailVerification(user: { emailVerified?: boolean } | null | undefined) {
  return !!user && user.emailVerified === false;
}

export function useEmailVerificationStatus(enabled = true) {
  const { api, token } = useSession();
  return useQuery({
    queryKey: ['email-verification', token],
    queryFn: () => api.get<EmailVerificationStatus>('/auth/email/verification', { account: false }),
    enabled: !!token && enabled,
  });
}

/** Saniye sayacı: verilen saniyeden geriye sayar. */
export function useCountdown(seconds: number | undefined, stamp: unknown) {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    const until = Date.now() + (seconds ?? 0) * 1000;
    const tick = () => setLeft(Math.max(0, Math.ceil((until - Date.now()) / 1000)));
    tick();
    if (!seconds) return;
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [seconds, stamp]);
  return left;
}

export function EmailVerifyForm({ onVerified }: { onVerified?: () => void }) {
  const { api, refreshMe } = useSession();
  const qc = useQueryClient();
  const status = useEmailVerificationStatus();
  const [code, setCode] = useState('');
  const [resent, setResent] = useState<{ retryAfterSec: number; at: number } | null>(null);
  const [changing, setChanging] = useState(false);
  const [changed, setChanged] = useState('');
  const wait = useCountdown(resent?.retryAfterSec ?? status.data?.retryAfterSec, resent?.at ?? status.dataUpdatedAt);

  const done = async () => {
    await refreshMe();
    await Promise.all([qc.invalidateQueries({ queryKey: ['email-verification'] }), qc.invalidateQueries({ queryKey: ['onboarding'] })]);
    onVerified?.();
  };
  const verify = useMutation({
    mutationFn: () => api.post<{ verified: boolean }>('/auth/email/verify', { code }, { account: false }),
    onSuccess: done,
  });
  const resend = useMutation({
    /** `true`: form açılınca kendiliğinden; "yeni kod" iletisi gösterilmez. */
    mutationFn: (_auto: boolean) => api.post<{ sent: boolean; retryAfterSec?: number; alreadyVerified?: boolean }>('/auth/email/verification', {}, { account: false }),
    onSuccess: async (r) => {
      if (r.alreadyVerified) return done();
      setResent({ retryAfterSec: r.retryAfterSec ?? 60, at: Date.now() });
      setCode('');
      verify.reset();
      await qc.invalidateQueries({ queryKey: ['email-verification'] });
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    verify.mutate();
  }

  const s = status.data;
  // Form açıldığında geçerli kod yoksa beklemeden gönderilir; yeni gönderilmişse (bekleme sürüyorsa) gönderilmez.
  const auto = useRef(false);
  const { mutate: send } = resend;
  useEffect(() => {
    if (!s || auto.current) return;
    auto.current = true;
    if (!s.verified && !s.pending && !s.retryAfterSec) send(true);
  }, [s, send]);
  if (s?.verified) {
    return (
      <Alert severity="success" icon={<MarkEmailReadIcon />}>
        {translate('E-posta adresiniz doğrulandı.')}
      </Alert>
    );
  }
  const digits = code.replace(/[\s-]/g, '');
  return (
    <>
    <Box component="form" onSubmit={submit} noValidate>
      <Typography variant="body2" sx={{ mb: 2 }}>
        {s ? (
          <>
            {withStrong(translate('{email} adresine 6 haneli bir kod gönderdik. Kod 60 dakika geçerli. E-postadaki bağlantıya tıklayarak da doğrulayabilirsiniz.', { email: MARK }), s.email)}
          </>
        ) : (
          translate('E-posta adresinize gönderdiğimiz 6 haneli kodu yazın.')
        )}
      </Typography>
      {s && s.emailed === false && (
        <Alert severity="info" variant="outlined" sx={{ mb: 2 }}>
          {translate('E-posta servisi henüz bağlı değil; kod sunucu günlüğüne yazıldı.')}
        </Alert>
      )}
      {s && !s.pending && !resent && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {translate('Geçerli bir kodunuz yok. Yeni kod isteyin.')}
        </Alert>
      )}
      <TextField
        label={translate('Doğrulama kodu')}
        value={code}
        onChange={(e) => setCode(e.target.value)}
        inputProps={{ inputMode: 'numeric', autoComplete: 'one-time-code', maxLength: 9 }}
        error={verify.isError}
        helperText={verify.isError ? errorText(verify.error) : undefined}
        autoFocus
      />
      {resend.isError && (
        <Alert severity="warning" sx={{ mt: 2 }}>
          {errorText(resend.error)}
        </Alert>
      )}
      {resend.isSuccess && !resend.variables && !resend.data.alreadyVerified && (
        <Alert severity="success" sx={{ mt: 2 }}>
          {translate('Yeni kod gönderildi. Önceki kod artık geçmez.')}
        </Alert>
      )}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mt: 2 }}>
        <Button type="submit" variant="contained" disabled={!/^\d{6}$/.test(digits) || verify.isPending}>
          {translate('Doğrula')}
        </Button>
        <Button onClick={() => resend.mutate(false)} disabled={wait > 0 || resend.isPending}>
          {wait > 0 ? translate('Yeni kod gönder ({wait} sn)', { wait }) : translate('Yeni kod gönder')}
        </Button>
      </Stack>
    </Box>
    {/* Kod formunun dışında: iç içe formda gönderme olayı dıştaki kodu da gönderirdi. */}
    {changed ? (
      <Alert severity="info" sx={{ mt: 2 }}>
        {translate('{email} adresine onay bağlantısı gönderdik. Bağlantıya tıklayınca adresiniz değişir ve doğrulanır.', { email: changed })}
      </Alert>
    ) : (
      s && (
        <Button size="small" onClick={() => setChanging(true)} sx={{ mt: 1 }}>
          {translate('Adres yanlış mı? Değiştir')}
        </Button>
      )
    )}
    {changing && s && (
      <Suspense fallback={null}>
        <ChangeEmailDialog
          current={s.email}
          onClose={() => setChanging(false)}
          onDone={(email) => {
            setChanging(false);
            setChanged(email);
          }}
        />
      </Suspense>
    )}
    </>
  );
}

export function EmailVerifyDialog({ open, onClose }: { open: boolean; onClose(): void }) {
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>{translate('E-posta adresinizi doğrulayın')}</DialogTitle>
      <DialogContent>{open && <EmailVerifyForm onVerified={onClose} />}</DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{translate('Kapat')}</Button>
      </DialogActions>
    </Dialog>
  );
}

/** Panelin üstünde: doğrulanmamış e-posta uyarısı. */
export function EmailVerifyBanner() {
  const { user } = useSession();
  const [open, setOpen] = useState(false);
  if (!needsEmailVerification(user)) return null;
  return (
    <>
      <Alert
        severity="info"
        square
        action={
          <Button color="inherit" size="small" onClick={() => setOpen(true)}>
            {translate('Kodu gir')}
          </Button>
        }
      >
        {translate('E-posta adresinizi doğrulayın. Doğrulamadan ekip davet edemez ve abonelik başlatamazsınız.')}
      </Alert>
      <EmailVerifyDialog open={open} onClose={() => setOpen(false)} />
    </>
  );
}
