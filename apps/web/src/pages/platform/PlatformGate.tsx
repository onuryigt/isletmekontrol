/**
 * Yönetici paneline giriş kapısı: kişi platform yöneticisi mi, iki adımlı
 * doğrulama kurulu mu, bu sekmede yönetici oturumu açık mı?
 */
import { Alert, Box, Button, Card, CardContent, Link, Stack, TextField, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FormEvent, ReactNode, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ErrorAlert, Loading } from '../../components/common';
import { useSession } from '../../lib/session';
import { isStaffSite } from '../../lib/staffSite';
import { PlatformProvider, usePlatform, usePlatformMe } from './platformApi';

interface SessionResponse {
  platformSession: string;
  expiresAt: string;
}

function Shell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Box sx={{ p: 2, maxWidth: 460, mx: 'auto', mt: { xs: 2, sm: 8 } }}>
      <Card variant="outlined">
        <CardContent>
          <Typography variant="h5" component="h1" gutterBottom>
            {title}
          </Typography>
          {children}
        </CardContent>
      </Card>
    </Box>
  );
}

function CodeField({ value, onChange }: { value: string; onChange(v: string): void }) {
  return (
    <TextField
      label="Doğrulama kodu"
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
      inputProps={{ inputMode: 'numeric', autoComplete: 'one-time-code', maxLength: 6 }}
      fullWidth
      required
      autoFocus
    />
  );
}

/** İlk kez: parola → anahtar → koddan onay. */
function TwoFactorSetup() {
  const { api } = useSession();
  const p = usePlatform();
  const qc = useQueryClient();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const setup = useMutation({
    mutationFn: () => api.post<{ secret: string; otpauthUri: string }>('/platform/2fa/setup', { password }, { account: false }),
  });
  const confirm = useMutation({
    mutationFn: () => api.post<SessionResponse>('/platform/2fa/confirm', { code }, { account: false }),
    onSuccess: (r) => {
      p.setSession({ token: r.platformSession, expiresAt: r.expiresAt });
      qc.invalidateQueries({ queryKey: ['platform', 'me'] });
    },
  });

  if (!setup.data) {
    return (
      <Shell title="İki adımlı doğrulamayı kurun">
        <Typography color="text.secondary" sx={{ mb: 2 }}>
          Yönetici paneli, parolanızın yanında telefonunuzdaki doğrulayıcı uygulamanın (Google Authenticator, Microsoft Authenticator, 1Password gibi) ürettiği kodu ister. Başlamak için parolanızı girin.
        </Typography>
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            setup.mutate();
          }}
        >
          <Stack spacing={2}>
            <ErrorAlert error={setup.error} />
            <TextField label="Parola" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required fullWidth />
            <Button type="submit" variant="contained" disabled={setup.isPending || !password}>
              Devam
            </Button>
          </Stack>
        </form>
      </Shell>
    );
  }

  return (
    <Shell title="Doğrulayıcıya ekleyin">
      <Stack spacing={2}>
        <Typography color="text.secondary">
          Doğrulayıcı uygulamada “anahtar ile ekle” seçeneğini açıp aşağıdaki anahtarı yazın. Telefonunuzdan açıyorsanız bağlantıya dokunmanız yeterli.
        </Typography>
        <Box sx={{ p: 1.5, bgcolor: 'action.hover', borderRadius: 1, fontFamily: 'monospace', fontSize: 18, letterSpacing: 2, wordBreak: 'break-all' }} data-testid="totp-secret">
          {setup.data.secret.replace(/(.{4})/g, '$1 ').trim()}
        </Box>
        <Link href={setup.data.otpauthUri}>Doğrulayıcı uygulamada aç</Link>
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            confirm.mutate();
          }}
        >
          <Stack spacing={2}>
            <ErrorAlert error={confirm.error} />
            <Typography>Uygulamanın gösterdiği 6 haneli kodu girin:</Typography>
            <CodeField value={code} onChange={setCode} />
            <Button type="submit" variant="contained" disabled={confirm.isPending || code.length !== 6}>
              Doğrulamayı aç
            </Button>
          </Stack>
        </form>
      </Stack>
    </Shell>
  );
}

/** 2FA kurulu: bu sekme için yönetici oturumu açar. */
function SessionCodeForm({ minutes }: { minutes: number }) {
  const { api } = useSession();
  const p = usePlatform();
  const [code, setCode] = useState('');
  const qc = useQueryClient();
  const start = useMutation({
    mutationFn: () => api.post<SessionResponse>('/platform/session', { code }, { account: false }),
    onSuccess: async (r) => {
      // Oturum kapalıyken ekip yetkisi değişmiş olabilir.
      await qc.invalidateQueries({ queryKey: ['platform', 'me'] });
      p.setSession({ token: r.platformSession, expiresAt: r.expiresAt });
    },
  });
  return (
    <Shell title="Yönetici paneli">
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          start.mutate();
        }}
      >
        <Stack spacing={2}>
          <Typography color="text.secondary">
            Doğrulayıcı uygulamadaki kodu girin. Oturum bu sekmede {minutes} dakika açık kalır.
          </Typography>
          <ErrorAlert error={start.error} />
          <CodeField value={code} onChange={setCode} />
          <Button type="submit" variant="contained" disabled={start.isPending || code.length !== 6}>
            Giriş
          </Button>
        </Stack>
      </form>
    </Shell>
  );
}

function Gate({ children }: { children: ReactNode }) {
  const { logout } = useSession();
  const me = usePlatformMe();
  const p = usePlatform();
  if (me.isPending) return <Loading />;
  if (me.isError) {
    return (
      <Shell title="Yönetici paneli">
        <ErrorAlert error={me.error} />
      </Shell>
    );
  }
  if (!me.data.isPlatformAdmin) {
    return (
      <Shell title="Yönetici paneli">
        <Alert severity="warning" sx={{ mb: 2 }}>
          <strong>Bu alan yalnızca platform yöneticileri içindir.</strong>
          <div>İşletme sahibi hesabı otomatik olarak firma yönetimine erişemez. Firma yöneticinizden Ekip sayfasında bu e-posta adresine görev tanımlamasını isteyin. İlk yönetici sunucudan tanımlanır.</div>
        </Alert>
        {isStaffSite() ? (
          // Personel adresinde müşteri paneli yok: başka kullanıcıyla girmek için çıkış.
          <Button onClick={logout}>Çıkış yap</Button>
        ) : (
          <Button component={RouterLink} to="/">
            Ana sayfaya dön
          </Button>
        )}
      </Shell>
    );
  }
  if (!me.data.twoFactorEnabled) return <TwoFactorSetup />;
  if (!p.session) return <SessionCodeForm minutes={me.data.sessionMinutes} />;
  return <>{children}</>;
}

export function PlatformGate({ children }: { children: ReactNode }) {
  return (
    <PlatformProvider>
      <Gate>{children}</Gate>
    </PlatformProvider>
  );
}
