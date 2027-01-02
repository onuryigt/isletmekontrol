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
  FormControlLabel,
  Switch,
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
import { t as translate, tx } from '../../../i18n';

const TABS = [
  { slug: 'profil', label: tx('Profil') },
  { slug: 'guvenlik', label: tx('Güvenlik') },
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
      {header && <PageHeader title={translate('Hesabım')} subtitle={translate('Profiliniz, parolanız, e-postanız ve açık oturumlarınız.')} />}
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
          <Tab key={t.slug} value={t.slug} label={translate(t.label)} />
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

function MarketingEmailsCard({ enabled }: { enabled: boolean }) {
  const { api } = useSession();
  const invalidate = useInvalidateMine();
  const save = useMutation({ networkMode: 'always', mutationFn: (on: boolean) => api.put('/me/marketing-emails', { enabled: on }, { account: false }), onSuccess: () => invalidate() });
  return (
    <Card>
      <CardContent>
        <Typography variant="h6" component="h2" gutterBottom>
          {translate('Yenilik ve kampanya e-postaları')}
        </Typography>
        <FormControlLabel
          control={<Switch checked={save.isPending ? save.variables : enabled} disabled={save.isPending} onChange={(e) => save.mutate(e.target.checked)} />}
          label={translate('E-posta ile haber verin')}
        />
        <Typography variant="body2" color="text.secondary">
          {translate('Kapatsanız da fatura, ödeme, parola ve bildirim e-postaları gelmeye devam eder.')}
        </Typography>
        <ErrorAlert error={save.error} />
      </CardContent>
    </Card>
  );
}

function ProfileSection({ data }: { data: MyAccountOverview }) {
  const { api, refreshMe } = useSession();
  const invalidate = useInvalidateMine();
  const [name, setName] = useState(data.user.fullName);
  const [saved, setSaved] = useState(false);
  const save = useMutation({
    networkMode: 'always',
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
            {translate('Profil fotoğrafı')}
          </Typography>
          <ProfilePhotoEditor hint={translate('Bütün işyerlerinizde aynıdır; yöneticileriniz ve ekip listesinde görünür.')} />
        </CardContent>
      </Card>
      <Card>
        <CardContent>
          <Typography variant="h6" component="h2" gutterBottom>
            {translate('Profil')}
          </Typography>
          <form onSubmit={submit} noValidate>
            <ErrorAlert error={save.error} />
            {saved && !changed && (
              <Alert severity="success" sx={{ mb: 2 }}>
                {translate('Adınız kaydedildi.')}
              </Alert>
            )}
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'flex-start' }}>
              <TextField
                label={translate('Ad soyad')}
                value={name}
                onChange={(e) => setName(e.target.value)}
                error={!nameOk}
                helperText={!nameOk ? translate('Ad soyad 2 ile 120 karakter arasında olmalı.') : translate('Bütün hesaplarınızda bu ad görünür.')}
                sx={{ flex: 1 }}
                autoComplete="name"
              />
              <Button type="submit" variant="contained" disabled={!changed || !nameOk || save.isPending} sx={{ mt: { sm: 1 } }}>
                {translate('Kaydet')}
              </Button>
            </Stack>
          </form>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 2 }}>
            <Typography color="text.secondary">{translate('E-posta:')}</Typography>
            <Typography>{data.user.email}</Typography>
            <Chip size="small" color={data.user.emailVerified ? 'success' : 'warning'} label={data.user.emailVerified ? translate('Doğrulandı') : translate('Doğrulanmadı')} />
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            {translate('E-posta adresinizi Güvenlik sekmesinden değiştirebilirsiniz.')}
          </Typography>
        </CardContent>
      </Card>
      <PhoneSettingsCard />
      {data.user.marketingEmails !== undefined && <MarketingEmailsCard enabled={data.user.marketingEmails} />}
      <Card>
        <CardContent>
          <Typography variant="h6" component="h2" gutterBottom>
            {translate('Üye olduğunuz hesaplar')}
          </Typography>
          <List dense disablePadding>
            {data.memberships.map((m) => (
              <ListItem key={m.accountId} disableGutters>
                <ListItemText primary={m.accountName} secondary={m.isOwner ? translate('{rol} (hesap sahibi) · {tarih} tarihinden beri', { rol: m.roleName, tarih: fmtDateTime(m.since) }) : translate('{rol} · {tarih} tarihinden beri', { rol: m.roleName, tarih: fmtDateTime(m.since) })} />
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
    networkMode: 'always',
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
            {translate('Parola')}
          </Typography>
          <Typography color="text.secondary" sx={{ mb: 2 }}>
            {data.security.passwordChangedAt ? translate('Son değişiklik: {fmtDateTime}.', { fmtDateTime: fmtDateTime(data.security.passwordChangedAt) }) : translate('Parolanız hesabı açtığınızdan beri değişmedi.')}{' '}{translate('Parola değişince bu cihaz dışındaki bütün oturumlar kapanır.')}
          </Typography>
          <Button variant="outlined" onClick={() => setPwOpen(true)}>
            {translate('Parolayı değiştir')}
          </Button>
        </CardContent>
      </Card>
      <Card>
        <CardContent>
          <Typography variant="h6" component="h2" gutterBottom>
            {translate('E-posta adresi')}
          </Typography>
          <Typography sx={{ mb: 1 }}>{data.user.email}</Typography>
          <ErrorAlert error={cancelEmail.error} />
          {data.pendingEmailChange ? (
            <Alert
              severity="info"
              sx={{ mb: 2 }}
              action={
                <Button color="inherit" size="small" onClick={() => cancelEmail.mutate()} disabled={cancelEmail.isPending}>
                  {translate('Vazgeç')}
                </Button>
              }
            >
              {translate('{eposta} adresine onay bağlantısı gönderildi. Bağlantıya tıklanana kadar şu anki adresiniz geçerli. Bağlantının süresi {tarih} tarihinde dolar.', { eposta: data.pendingEmailChange.newEmail, tarih: fmtDateTime(data.pendingEmailChange.expiresAt) })}
            </Alert>
          ) : (
            <Typography color="text.secondary" sx={{ mb: 2 }}>
              {translate('Yeni adrese bir onay bağlantısı gider; eski adresinize de bilgi verilir.')}
            </Typography>
          )}
          <Button variant="outlined" onClick={() => setEmailOpen(true)}>
            {data.pendingEmailChange ? translate('Başka bir adres gir') : translate('E-postayı değiştir')}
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
            setNotice(closed > 0 ? translate('Parolanız değişti. Diğer cihazlardaki {closed} oturum kapatıldı.', { closed }) : translate('Parolanız değişti.'));
          }}
        />
      )}
      {emailOpen && (
        <ChangeEmailDialog
          current={data.user.email}
          onClose={() => setEmailOpen(false)}
          onDone={(to) => {
            setEmailOpen(false);
            setNotice(translate('{to} adresine onay bağlantısı gönderildi. Bağlantıya tıklayınca adresiniz değişir.', { to }));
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
    networkMode: 'always',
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
    <Dialog open onClose={save.isPending ? undefined : onClose} fullWidth maxWidth="xs">
      <form onSubmit={submit} noValidate>
        <DialogTitle>{translate('Parolayı değiştir')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField
              label={translate('Mevcut parola')}
              type="password"
              autoComplete="current-password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              error={touched && !current}
              helperText={touched && !current ? translate('Mevcut parolanızı yazın.') : undefined}
            />
            <TextField
              label={translate('Yeni parola')}
              type="password"
              autoComplete="new-password"
              value={next}
              onChange={(e) => setNext(e.target.value)}
              error={touched && (tooShort || same)}
              helperText={touched && same ? translate('Yeni parola eskisiyle aynı olamaz.') : translate('En az 8 karakter.')}
            />
            <TextField
              label={translate('Yeni parola (tekrar)')}
              type="password"
              autoComplete="new-password"
              value={repeat}
              onChange={(e) => setRepeat(e.target.value)}
              error={touched && mismatch}
              helperText={touched && mismatch ? translate('Parolalar aynı değil.') : undefined}
            />
            <Typography variant="body2" color="text.secondary">
              {translate('Değişiklikten sonra bu cihaz dışındaki bütün oturumlar kapanır.')}
            </Typography>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={save.isPending}>
            {translate('Parolayı değiştir')}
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
    networkMode: 'always',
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
    <Dialog open onClose={save.isPending ? undefined : onClose} fullWidth maxWidth="xs">
      <form onSubmit={submit} noValidate>
        <DialogTitle>{translate('E-postayı değiştir')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField
              label={translate('Yeni e-posta')}
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              error={touched && (!emailOk || same)}
              helperText={touched && same ? translate('Bu zaten şu anki adresiniz.') : touched && !emailOk ? translate('Geçerli bir e-posta adresi yazın.') : undefined}
            />
            <TextField
              label={translate('Mevcut parola')}
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              error={touched && !password}
              helperText={touched && !password ? translate('Değişikliği onaylamak için parolanızı yazın.') : undefined}
            />
            <Typography variant="body2" color="text.secondary">
              {translate('Yeni adrese bir onay bağlantısı gider (24 saat geçerli). Bağlantıya tıklanana kadar şu anki adresinizle giriş yaparsınız.')}
            </Typography>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={save.isPending}>
            {translate('Onay bağlantısı gönder')}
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
    networkMode: 'always',
    mutationFn: (id: string) => api.delete(`/me/sessions/${id}`),
    onSuccess: async () => {
      setClosing(null);
      setDone(translate('Oturum kapatıldı. O cihaz bir sonraki işleminde giriş ekranına döner.'));
      await invalidate();
    },
  });
  const revokeOthers = useMutation({
    networkMode: 'always',
    mutationFn: () => api.post<{ revoked: number }>('/me/sessions/revoke-others', {}, { account: false }),
    onSuccess: async (r) => {
      setCloseOthers(false);
      setDone(r.revoked > 0 ? translate('{revoked} oturum kapatıldı.', { revoked: r.revoked }) : translate('Kapatılacak başka oturum yoktu.'));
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
            {translate('Açık oturumlar ve cihazlar')}
          </Typography>
          <Button color="error" variant="outlined" disabled={others.length === 0} onClick={() => setCloseOthers(true)}>
            {translate('Diğer oturumları kapat')}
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
            {translate('Bu cihazdaki giriş, oturum listesinden önce açılmış. Listede görünmesi için çıkış yapıp yeniden girin.')}
          </Alert>
        )}
        {sessions.isPending ? (
          <Loading rows={2} />
        ) : (
          <List dense disablePadding aria-label={translate('Açık oturumlar')}>
            {items.map((s) => (
              <ListItem
                key={s.id}
                disableGutters
                secondaryAction={
                  s.current ? (
                    <Chip size="small" color="primary" label={translate('Bu cihaz')} />
                  ) : (
                    <Button size="small" color="error" onClick={() => setClosing(s)}>
                      {translate('Kapat')}
                    </Button>
                  )
                }
              >
                <ListItemIcon>{deviceIcon(s.device)}</ListItemIcon>
                <ListItemText
                  primary={s.device.label}
                  secondary={translate('Son etkinlik {etkinlik} · Giriş {giris}', { etkinlik: fmtDateTime(s.lastSeenAt), giris: fmtDateTime(s.createdAt) }) + (s.lastIp ?? s.ip ? ` · ${s.lastIp ?? s.ip}` : '')}
                />
              </ListItem>
            ))}
            {items.length === 0 && <Typography color="text.secondary">{translate('Listelenecek oturum yok.')}</Typography>}
          </List>
        )}
      </CardContent>
      <ConfirmDialog
        open={!!closing}
        title={translate('Oturum kapatılsın mı?')}
        text={translate('{cihaz} cihazındaki oturum hemen kapanır; o cihazda yeniden giriş yapmak gerekir.', { cihaz: closing?.device.label ?? '' })}
        confirmLabel={translate('Oturumu kapat')}
        danger
        busy={revoke.isPending}
        error={revoke.error}
        onConfirm={() => closing && revoke.mutate(closing.id)}
        onClose={() => setClosing(null)}
      />
      <ConfirmDialog
        open={closeOthers}
        title={translate('Diğer oturumlar kapatılsın mı?')}
        text={translate('Bu cihaz dışındaki {length} oturum hemen kapanır. Bu cihazda açık kalırsınız.', { length: others.length })}
        confirmLabel={translate('Hepsini kapat')}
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
          {translate('Son güvenlik olayları')}
        </Typography>
        <ErrorAlert error={events.error} />
        {events.isPending ? (
          <Loading rows={2} />
        ) : (events.data?.items.length ?? 0) === 0 ? (
          <Typography color="text.secondary">{translate('Henüz kayıt yok.')}</Typography>
        ) : (
          <List dense disablePadding aria-label={translate('Güvenlik olayları')}>
            {events.data!.items.map((e) => (
              <ListItem key={e.id} disableGutters>
                <ListItemText primary={e.label} secondary={`${fmtDateTime(e.createdAt)} · ${e.device.label}${e.ip ? ` · ${e.ip}` : ''}`} />
              </ListItem>
            ))}
          </List>
        )}
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          {translate('Tanımadığınız bir olay görürseniz parolanızı değiştirin ve diğer oturumları kapatın.')}
        </Typography>
      </CardContent>
    </Card>
  );
}
