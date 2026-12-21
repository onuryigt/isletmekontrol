/**
 * Hesabım (54. aşama): kişinin kendi profili ve güvenliği. Yönetim panelinde
 * `/panel/hesabim`, personel ekranında `/m/hesabim` aynı içeriği gösterir.
 *
 * Profil: fotoğraf (53. aşamanın `/me/avatar` ucu), ad soyad, e-posta (doğrulama durumu), telefon (mevcut SMS
 * doğrulamasıyla) ve üye olunan hesaplar. Güvenlik: parola değiştirme
 * (mevcut parolayla; diğer oturumlar kapanır), e-posta değiştirme (yeni
 * adrese onay bağlantısı, eski adrese uyarı), açık oturumlar ve son
 * güvenlik olayları.
 */
import ComputerIcon from '@mui/icons-material/Computer';
import PhoneAndroidIcon from '@mui/icons-material/PhoneAndroid';
import TabletIcon from '@mui/icons-material/TabletMac';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  List,
  ListItem,
  ListItemIcon,
  ListItemText,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FormEvent, ReactNode, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import type { DeviceInfo, MyAccountOverview, UserSessionItem } from '../../../api/phase54';
import { ConfirmDialog, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { PhoneSettingsCard } from '../../../components/PhoneVerification';
import { ProfilePhotoEditor } from '../../../components/ProfilePhotoEditor';
import { fmtDateTime } from '../../../lib/format';
import { MY_ACCOUNT_KEYS, useMyAccount, useMySecurityEvents, useMySessions } from '../../../lib/phase54';
import { useSession } from '../../../lib/session';
import { MyPinCard } from '../pos/PosPinExtras';
import { TwoFactorCard } from './TwoFactorCard';

const TABS = [
  { slug: 'profil', label: 'Profil' },
  { slug: 'guvenlik', label: 'Güvenlik' },
] as const;

function useInvalidateMine() {
  const qc = useQueryClient();
  return () => Promise.all(MY_ACCOUNT_KEYS.map((k) => qc.invalidateQueries({ queryKey: [k] })));
}

/** Panel ve personel ekranının ortak içeriği. */
export function AccountContent({ header = true }: { header?: boolean }) {
  const [params, setParams] = useSearchParams();
  const tab = params.get('sekme') === 'guvenlik' ? 'guvenlik' : 'profil';
  const overview = useMyAccount();

  return (
    <Box sx={{ maxWidth: 880 }}>
      {header && <PageHeader title="Hesabım" subtitle="Profiliniz, parolanız, e-postanız ve açık oturumlarınız." />}
      <Tabs
        value={tab}
        onChange={(_, v: string) => {
          const next = new URLSearchParams(params);
          if (v === 'profil') next.delete('sekme');
          else next.set('sekme', v);
          setParams(next, { replace: true });
        }}
        sx={{ mb: 2 }}
      >
        {TABS.map((t) => (
          <Tab key={t.slug} value={t.slug} label={t.label} />
        ))}
      </Tabs>
      <ErrorAlert error={overview.error} />
      {overview.isPending ? <Loading /> : overview.data && (tab === 'profil' ? <ProfileSection data={overview.data} /> : <SecuritySection data={overview.data} />)}
      {/* D1b (A·P-129): kişi kendi satış ekranı PIN'ini buradan değiştirir. */}
      {tab === 'profil' && overview.data && (
        <Box sx={{ mt: 2 }}>
          <MyPinCard />
        </Box>
      )}
    </Box>
  );
}

export function AccountPage() {
  return <AccountContent />;
}

// ---- Profil ----

function ProfileSection({ data }: { data: MyAccountOverview }) {
  const { api, refreshMe } = useSession();
  const invalidate = useInvalidateMine();
  const [name, setName] = useState(data.user.fullName);
  const [saved, setSaved] = useState(false);
  const save = useMutation({
    mutationFn: () => api.put<{ fullName: string }>('/me/profile', { fullName: name.trim() }, { account: false }),
    onSuccess: async () => {
      setSaved(true);
      await Promise.all([invalidate(), refreshMe()]);
    },
  });
  const changed = name.trim() !== data.user.fullName;
  const nameOk = name.trim().length >= 2 && name.trim().length <= 120;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!nameOk || !changed) return;
    setSaved(false);
    save.mutate();
  }

  return (
    <Stack spacing={2}>
      <Card>
        <CardContent>
          <Typography variant="h6" component="h2" gutterBottom>
            Profil fotoğrafı
          </Typography>
          <ProfilePhotoEditor hint="Bütün işyerlerinizde aynıdır; yöneticileriniz ve ekip listesinde görünür." />
        </CardContent>
      </Card>
      <Card>
        <CardContent>
          <Typography variant="h6" component="h2" gutterBottom>
            Profil
          </Typography>
          <form onSubmit={submit} noValidate>
            <ErrorAlert error={save.error} />
            {saved && !changed && (
              <Alert severity="success" sx={{ mb: 2 }}>
                Adınız kaydedildi.
              </Alert>
            )}
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'flex-start' }}>
              <TextField
                label="Ad soyad"
                value={name}
                onChange={(e) => setName(e.target.value)}
                error={!nameOk}
                helperText={!nameOk ? 'Ad soyad 2 ile 120 karakter arasında olmalı.' : 'Bütün hesaplarınızda bu ad görünür.'}
                sx={{ flex: 1 }}
                autoComplete="name"
              />
              <Button type="submit" variant="contained" disabled={!changed || !nameOk || save.isPending} sx={{ mt: { sm: 1 } }}>
                Kaydet
              </Button>
            </Stack>
          </form>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 2 }}>
            <Typography color="text.secondary">E-posta:</Typography>
            <Typography>{data.user.email}</Typography>
            <Chip size="small" color={data.user.emailVerified ? 'success' : 'warning'} label={data.user.emailVerified ? 'Doğrulandı' : 'Doğrulanmadı'} />
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            E-posta adresinizi Güvenlik sekmesinden değiştirebilirsiniz.
          </Typography>
        </CardContent>
      </Card>
      <PhoneSettingsCard />
      <Card>
        <CardContent>
          <Typography variant="h6" component="h2" gutterBottom>
            Üye olduğunuz hesaplar
          </Typography>
          <List dense disablePadding>
            {data.memberships.map((m) => (
              <ListItem key={m.accountId} disableGutters>
                <ListItemText primary={m.accountName} secondary={`${m.roleName}${m.isOwner ? ' (hesap sahibi)' : ''} · ${fmtDateTime(m.since)} tarihinden beri`} />
              </ListItem>
            ))}
          </List>
        </CardContent>
      </Card>
    </Stack>
  );
}

// ---- Güvenlik ----

function deviceIcon(d: DeviceInfo): ReactNode {
  if (d.kind === 'phone' || d.kind === 'app') return <PhoneAndroidIcon />;
  if (d.kind === 'tablet') return <TabletIcon />;
  return <ComputerIcon />;
}

function SecuritySection({ data }: { data: MyAccountOverview }) {
  const [pwOpen, setPwOpen] = useState(false);
  const [emailOpen, setEmailOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const { api } = useSession();
  const invalidate = useInvalidateMine();
  const cancelEmail = useMutation({
    mutationFn: () => api.delete('/me/email-change'),
    onSuccess: () => invalidate(),
  });

  return (
    <Stack spacing={2}>
      {notice && (
        <Alert severity="success" onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}
      <Card>
        <CardContent>
          <Typography variant="h6" component="h2" gutterBottom>
            Parola
          </Typography>
          <Typography color="text.secondary" sx={{ mb: 2 }}>
            {data.security.passwordChangedAt ? `Son değişiklik: ${fmtDateTime(data.security.passwordChangedAt)}.` : 'Parolanız hesabı açtığınızdan beri değişmedi.'} Parola
            değişince bu cihaz dışındaki bütün oturumlar kapanır.
          </Typography>
          <Button variant="outlined" onClick={() => setPwOpen(true)}>
            Parolayı değiştir
          </Button>
        </CardContent>
      </Card>
      <Card>
        <CardContent>
          <Typography variant="h6" component="h2" gutterBottom>
            E-posta adresi
          </Typography>
          <Typography sx={{ mb: 1 }}>{data.user.email}</Typography>
          <ErrorAlert error={cancelEmail.error} />
          {data.pendingEmailChange ? (
            <Alert
              severity="info"
              sx={{ mb: 2 }}
              action={
                <Button color="inherit" size="small" onClick={() => cancelEmail.mutate()} disabled={cancelEmail.isPending}>
                  Vazgeç
                </Button>
              }
            >
              {data.pendingEmailChange.newEmail} adresine onay bağlantısı gönderildi. Bağlantıya tıklanana kadar şu anki adresiniz geçerli. Bağlantının süresi{' '}
              {fmtDateTime(data.pendingEmailChange.expiresAt)} tarihinde dolar.
            </Alert>
          ) : (
            <Typography color="text.secondary" sx={{ mb: 2 }}>
              Yeni adrese bir onay bağlantısı gider; eski adresinize de bilgi verilir.
            </Typography>
          )}
          <Button variant="outlined" onClick={() => setEmailOpen(true)}>
            {data.pendingEmailChange ? 'Başka bir adres gir' : 'E-postayı değiştir'}
          </Button>
        </CardContent>
      </Card>
      <TwoFactorCard />
      <SessionsCard />
      <SecurityEventsCard />
      {pwOpen && (
        <ChangePasswordDialog
          onClose={() => setPwOpen(false)}
          onDone={(closed) => {
            setPwOpen(false);
            setNotice(closed > 0 ? `Parolanız değişti. Diğer cihazlardaki ${closed} oturum kapatıldı.` : 'Parolanız değişti.');
          }}
        />
      )}
      {emailOpen && (
        <ChangeEmailDialog
          current={data.user.email}
          onClose={() => setEmailOpen(false)}
          onDone={(to) => {
            setEmailOpen(false);
            setNotice(`${to} adresine onay bağlantısı gönderildi. Bağlantıya tıklayınca adresiniz değişir.`);
          }}
        />
      )}
    </Stack>
  );
}

export function ChangePasswordDialog({ onClose, onDone }: { onClose(): void; onDone(closedSessions: number): void }) {
  const { api, swapToken } = useSession();
  const invalidate = useInvalidateMine();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [touched, setTouched] = useState(false);
  const save = useMutation({
    mutationFn: () =>
      api.post<{ accessToken: string; sessionId: string; closedSessions: number }>('/me/password', { currentPassword: current, newPassword: next }, { account: false }),
    onSuccess: async (r) => {
      // Eski jeton geçersiz: bu cihaz yeni oturumla devam eder.
      swapToken(r.accessToken);
      await invalidate();
      onDone(r.closedSessions);
    },
  });
  const tooShort = next.length < 8;
  const mismatch = next !== repeat;
  const same = next.length > 0 && next === current;

  function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (!current || tooShort || mismatch || same) return;
    save.mutate();
  }

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs">
      <form onSubmit={submit} noValidate>
        <DialogTitle>Parolayı değiştir</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField
              label="Mevcut parola"
              type="password"
              autoComplete="current-password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              error={touched && !current}
              helperText={touched && !current ? 'Mevcut parolanızı yazın.' : undefined}
            />
            <TextField
              label="Yeni parola"
              type="password"
              autoComplete="new-password"
              value={next}
              onChange={(e) => setNext(e.target.value)}
              error={touched && (tooShort || same)}
              helperText={touched && same ? 'Yeni parola eskisiyle aynı olamaz.' : 'En az 8 karakter.'}
            />
            <TextField
              label="Yeni parola (tekrar)"
              type="password"
              autoComplete="new-password"
              value={repeat}
              onChange={(e) => setRepeat(e.target.value)}
              error={touched && mismatch}
              helperText={touched && mismatch ? 'Parolalar aynı değil.' : undefined}
            />
            <Typography variant="body2" color="text.secondary">
              Değişiklikten sonra bu cihaz dışındaki bütün oturumlar kapanır.
            </Typography>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" disabled={save.isPending}>
            Parolayı değiştir
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function ChangeEmailDialog({ current, onClose, onDone }: { current: string; onClose(): void; onDone(newEmail: string): void }) {
  const { api } = useSession();
  const invalidate = useInvalidateMine();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [touched, setTouched] = useState(false);
  const save = useMutation({
    mutationFn: () => api.post('/me/email-change', { newEmail: email.trim(), currentPassword: password }, { account: false }),
    onSuccess: async () => {
      await invalidate();
      onDone(email.trim().toLowerCase());
    },
  });
  const emailOk = EMAIL.test(email.trim());
  const same = email.trim().toLowerCase() === current.toLowerCase();

  function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (!emailOk || same || !password) return;
    save.mutate();
  }

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs">
      <form onSubmit={submit} noValidate>
        <DialogTitle>E-postayı değiştir</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField
              label="Yeni e-posta"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              error={touched && (!emailOk || same)}
              helperText={touched && same ? 'Bu zaten şu anki adresiniz.' : touched && !emailOk ? 'Geçerli bir e-posta adresi yazın.' : undefined}
            />
            <TextField
              label="Mevcut parola"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              error={touched && !password}
              helperText={touched && !password ? 'Değişikliği onaylamak için parolanızı yazın.' : undefined}
            />
            <Typography variant="body2" color="text.secondary">
              Yeni adrese bir onay bağlantısı gider (24 saat geçerli). Bağlantıya tıklanana kadar şu anki adresinizle giriş yaparsınız.
            </Typography>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" disabled={save.isPending}>
            Onay bağlantısı gönder
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

function SessionsCard() {
  const sessions = useMySessions();
  const { api } = useSession();
  const invalidate = useInvalidateMine();
  const [closing, setClosing] = useState<UserSessionItem | null>(null);
  const [closeOthers, setCloseOthers] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const revoke = useMutation({
    mutationFn: (id: string) => api.delete(`/me/sessions/${id}`),
    onSuccess: async () => {
      setClosing(null);
      setDone('Oturum kapatıldı. O cihaz bir sonraki işleminde giriş ekranına döner.');
      await invalidate();
    },
  });
  const revokeOthers = useMutation({
    mutationFn: () => api.post<{ revoked: number }>('/me/sessions/revoke-others', {}, { account: false }),
    onSuccess: async (r) => {
      setCloseOthers(false);
      setDone(r.revoked > 0 ? `${r.revoked} oturum kapatıldı.` : 'Kapatılacak başka oturum yoktu.');
      await invalidate();
    },
  });
  const items = sessions.data?.items ?? [];
  const others = items.filter((s) => !s.current);

  return (
    <Card>
      <CardContent>
        <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1} sx={{ mb: 1 }}>
          <Typography variant="h6" component="h2">
            Açık oturumlar ve cihazlar
          </Typography>
          <Button color="error" variant="outlined" disabled={others.length === 0} onClick={() => setCloseOthers(true)}>
            Diğer oturumları kapat
          </Button>
        </Stack>
        <ErrorAlert error={sessions.error} />
        {done && (
          <Alert severity="success" sx={{ mb: 1 }} onClose={() => setDone(null)}>
            {done}
          </Alert>
        )}
        {sessions.data?.legacyToken && (
          <Alert severity="info" sx={{ mb: 1 }}>
            Bu cihazdaki giriş, oturum listesinden önce açılmış. Listede görünmesi için çıkış yapıp yeniden girin.
          </Alert>
        )}
        {sessions.isPending ? (
          <Loading rows={2} />
        ) : (
          <List dense disablePadding aria-label="Açık oturumlar">
            {items.map((s) => (
              <ListItem
                key={s.id}
                disableGutters
                secondaryAction={
                  s.current ? (
                    <Chip size="small" color="primary" label="Bu cihaz" />
                  ) : (
                    <Button size="small" color="error" onClick={() => setClosing(s)}>
                      Kapat
                    </Button>
                  )
                }
              >
                <ListItemIcon>{deviceIcon(s.device)}</ListItemIcon>
                <ListItemText
                  primary={s.device.label}
                  secondary={`Son etkinlik ${fmtDateTime(s.lastSeenAt)} · Giriş ${fmtDateTime(s.createdAt)}${s.lastIp ?? s.ip ? ` · ${s.lastIp ?? s.ip}` : ''}`}
                />
              </ListItem>
            ))}
            {items.length === 0 && <Typography color="text.secondary">Listelenecek oturum yok.</Typography>}
          </List>
        )}
      </CardContent>
      <ConfirmDialog
        open={!!closing}
        title="Oturum kapatılsın mı?"
        text={`${closing?.device.label ?? ''} cihazındaki oturum hemen kapanır; o cihazda yeniden giriş yapmak gerekir.`}
        confirmLabel="Oturumu kapat"
        danger
        busy={revoke.isPending}
        error={revoke.error}
        onConfirm={() => closing && revoke.mutate(closing.id)}
        onClose={() => setClosing(null)}
      />
      <ConfirmDialog
        open={closeOthers}
        title="Diğer oturumlar kapatılsın mı?"
        text={`Bu cihaz dışındaki ${others.length} oturum hemen kapanır. Bu cihazda açık kalırsınız.`}
        confirmLabel="Hepsini kapat"
        danger
        busy={revokeOthers.isPending}
        error={revokeOthers.error}
        onConfirm={() => revokeOthers.mutate()}
        onClose={() => setCloseOthers(false)}
      />
    </Card>
  );
}

function SecurityEventsCard() {
  const events = useMySecurityEvents();
  return (
    <Card>
      <CardContent>
        <Typography variant="h6" component="h2" gutterBottom>
          Son güvenlik olayları
        </Typography>
        <ErrorAlert error={events.error} />
        {events.isPending ? (
          <Loading rows={2} />
        ) : (events.data?.items.length ?? 0) === 0 ? (
          <Typography color="text.secondary">Henüz kayıt yok.</Typography>
        ) : (
          <List dense disablePadding aria-label="Güvenlik olayları">
            {events.data!.items.map((e) => (
              <ListItem key={e.id} disableGutters>
                <ListItemText primary={e.label} secondary={`${fmtDateTime(e.createdAt)} · ${e.device.label}${e.ip ? ` · ${e.ip}` : ''}`} />
              </ListItem>
            ))}
          </List>
        )}
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          Tanımadığınız bir olay görürseniz parolanızı değiştirin ve diğer oturumları kapatın.
        </Typography>
      </CardContent>
    </Card>
  );
}
