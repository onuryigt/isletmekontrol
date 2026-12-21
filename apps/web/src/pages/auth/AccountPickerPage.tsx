import AddIcon from '@mui/icons-material/Add';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { Button, Card, CardActionArea, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';
import { FormEvent, useState } from 'react';
import { moduleTarget } from '../../lib/staffSite';
import { useLocation, useNavigate } from 'react-router-dom';

import type { AccountStatus, PhoneCodeSent } from '../../api/types';
import { EmptyState, ErrorAlert } from '../../components/common';
import { PhoneCodeInput, usePhoneVerificationRequired, validPhoneCode } from '../../components/PhoneVerification';
import { useSession } from '../../lib/session';
import { AuthShell } from './AuthShell';
import { t, tx, useLanguage } from '../../i18n';

const STATUS: Record<AccountStatus, { label: string; color: 'default' | 'success' | 'warning' | 'error' | 'info' }> = {
  TRIAL: { label: tx('Deneme'), color: 'info' },
  ACTIVE: { label: tx('Etkin'), color: 'success' },
  READ_ONLY: { label: tx('Salt okunur'), color: 'warning' },
  SUSPENDED: { label: tx('Askıda'), color: 'error' },
};

export function AccountPickerPage() {
  useLanguage(); // dil değişince sayfa yeniden çizilsin
  const { accounts, user, selectAccount, logout } = useSession();
  const navigate = useNavigate();
  const target = moduleTarget(useLocation().state?.from);
  const [creating, setCreating] = useState(false);

  function choose(id: string) {
    selectAccount(id);
    navigate(target ?? '/', { replace: true });
  }

  return (
    <AuthShell title={t('Hesap seçin')} subtitle={user ? t('{ad}, hangi hesapla devam etmek istersiniz?', { ad: user.fullName }) : undefined} wide>
      {accounts.length === 0 ? (
        <EmptyState
          title={t('Henüz bir hesaba üye değilsiniz')}
          text={t('Kendi işletmeniz için yeni bir hesap açabilir ya da sizi davet eden kişiden bağlantı isteyebilirsiniz.')}
        />
      ) : (
        <Stack spacing={1.5}>
          {accounts.map((a) => (
            <Card key={a.id}>
              <CardActionArea onClick={() => choose(a.id)} disabled={a.status === 'SUSPENDED'} sx={{ p: { xs: 1.5, sm: 2 }, textAlign: 'left', '&:hover': { bgcolor: (theme) => theme.palette.ds.accentSoft } }}>
                <Stack direction="row" alignItems="center" spacing={{ xs: 1, sm: 2 }}>
                  <Stack sx={{ flex: 1, minWidth: 0 }}>
                    <Typography fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>
                      {a.name}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {a.role.name}
                    </Typography>
                  </Stack>
                  <Chip size="small" label={t(STATUS[a.status].label)} color={STATUS[a.status].color} variant="outlined" />
                  {a.status !== 'SUSPENDED' && <ChevronRightIcon color="action" />}
                </Stack>
              </CardActionArea>
            </Card>
          ))}
        </Stack>
      )}
      <Stack direction="row" flexWrap="wrap" gap={1} sx={{ mt: 3 }} justifyContent="space-between">
        <Button startIcon={<AddIcon />} onClick={() => setCreating(true)}>
          {t('Yeni hesap aç')}
        </Button>
        <Button color="inherit" onClick={logout}>
          {t('Çıkış yap')}
        </Button>
      </Stack>
      <NewAccountDialog open={creating} onClose={() => setCreating(false)} onCreated={choose} />
    </AuthShell>
  );
}

export function NewAccountDialog({ open, onClose, onCreated }: { open: boolean; onClose(): void; onCreated(id: string): void }) {
  const { api, refreshMe, user } = useSession();
  const phoneRequired = usePhoneVerificationRequired();
  // SMS doğrulaması açıksa doğrulanmamış telefon yeniden kodla onaylanır.
  const mustVerify = phoneRequired && !(user?.phone && user.phoneVerified);
  const needsPhone = !user?.phone || mustVerify;
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [phoneCode, setPhoneCode] = useState('');
  const [touched, setTouched] = useState(false);
  const [accountName, setAccountName] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (mustVerify && !validPhoneCode(phoneCode)) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<{ account: { id: string } }>(
        '/accounts',
        {
          accountName: accountName.trim(),
          businessName: businessName.trim(),
          phone: needsPhone ? phone.trim() : undefined,
          phoneCode: mustVerify ? phoneCode : undefined,
        },
        { account: false },
      );
      await refreshMe();
      onCreated(res.account.id);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
      <form onSubmit={submit} noValidate>
        <DialogTitle>{t('Yeni hesap aç')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={error} />
          <Typography color="text.secondary" sx={{ mb: 2 }}>
            {t('Ayrı bir firma için ayrı hesap açın. Hesaplar birbirinin verisini görmez. Ücretsiz deneme kişi ve telefon numarası başına bir kez verilir; daha önce deneme kullandıysanız yeni hesap abone olunca açılır.')}
          </Typography>
          <Stack spacing={2}>
            {needsPhone && (
              <TextField label={t('Cep telefonu')} type="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
            )}
            {mustVerify && (
              <PhoneCodeInput
                phone={phone}
                code={phoneCode}
                onCode={setPhoneCode}
                showError={touched}
                send={() => api.post<PhoneCodeSent>('/me/phone/code', { phone: phone.trim(), purpose: 'NEW_ACCOUNT' }, { account: false })}
              />
            )}
            <TextField label={t('Hesap (firma) adı')} value={accountName} onChange={(e) => setAccountName(e.target.value)} />
            <TextField label={t('İlk işletmenin adı')} value={businessName} onChange={(e) => setBusinessName(e.target.value)} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>{t('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={busy || accountName.trim().length < 2 || businessName.trim().length < 2}>
            {t('Hesabı aç')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
