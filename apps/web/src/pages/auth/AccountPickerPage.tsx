import AddIcon from '@mui/icons-material/Add';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { Button, Card, CardActionArea, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';
import { FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import type { AccountStatus, PhoneCodeSent } from '../../api/types';
import { EmptyState, ErrorAlert } from '../../components/common';
import { PhoneCodeInput, usePhoneVerificationRequired, validPhoneCode } from '../../components/PhoneVerification';
import { useSession } from '../../lib/session';
import { AuthShell } from './AuthShell';

const STATUS: Record<AccountStatus, { label: string; color: 'default' | 'success' | 'warning' | 'error' | 'info' }> = {
  TRIAL: { label: 'Deneme', color: 'info' },
  ACTIVE: { label: 'Etkin', color: 'success' },
  READ_ONLY: { label: 'Salt okunur', color: 'warning' },
  SUSPENDED: { label: 'Askıda', color: 'error' },
};

export function AccountPickerPage() {
  const { accounts, user, selectAccount, logout } = useSession();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);

  function choose(id: string) {
    selectAccount(id);
    navigate('/', { replace: true });
  }

  return (
    <AuthShell title="Hesap seçin" subtitle={user ? `${user.fullName}, hangi hesapla devam etmek istersiniz?` : undefined} wide>
      {accounts.length === 0 ? (
        <EmptyState
          title="Henüz bir hesaba üye değilsiniz"
          text="Kendi işletmeniz için yeni bir hesap açabilir ya da sizi davet eden kişiden bağlantı isteyebilirsiniz."
        />
      ) : (
        <Stack spacing={1.5}>
          {accounts.map((a) => (
            <Card key={a.id}>
              <CardActionArea onClick={() => choose(a.id)} disabled={a.status === 'SUSPENDED'} sx={{ p: 2 }}>
                <Stack direction="row" alignItems="center" spacing={2}>
                  <Stack sx={{ flex: 1, minWidth: 0 }}>
                    <Typography fontWeight={600} noWrap>
                      {a.name}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {a.role.name}
                    </Typography>
                  </Stack>
                  <Chip size="small" label={STATUS[a.status].label} color={STATUS[a.status].color} variant="outlined" />
                  <ChevronRightIcon color="action" />
                </Stack>
              </CardActionArea>
            </Card>
          ))}
        </Stack>
      )}
      <Stack direction="row" spacing={1} sx={{ mt: 3 }} justifyContent="space-between">
        <Button startIcon={<AddIcon />} onClick={() => setCreating(true)}>
          Yeni hesap aç
        </Button>
        <Button color="inherit" onClick={logout}>
          Çıkış yap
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
  const [branchName, setBranchName] = useState('');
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
          branchName: branchName.trim() || undefined,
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
        <DialogTitle>Yeni hesap aç</DialogTitle>
        <DialogContent>
          <ErrorAlert error={error} />
          <Typography color="text.secondary" sx={{ mb: 2 }}>
            Ayrı bir firma için ayrı hesap açın. Hesaplar birbirinin verisini görmez. Ücretsiz deneme kişi ve telefon numarası başına bir
            kez verilir; daha önce deneme kullandıysanız yeni hesap abone olunca açılır.
          </Typography>
          <Stack spacing={2}>
            {needsPhone && (
              <TextField label="Cep telefonu" type="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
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
            <TextField label="Hesap (firma) adı" value={accountName} onChange={(e) => setAccountName(e.target.value)} />
            <TextField label="İlk işletmenin adı" value={businessName} onChange={(e) => setBusinessName(e.target.value)} />
            <TextField label="İlk şube adı" placeholder="Merkez" value={branchName} onChange={(e) => setBranchName(e.target.value)} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" disabled={busy || accountName.trim().length < 2 || businessName.trim().length < 2}>
            Hesabı aç
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
