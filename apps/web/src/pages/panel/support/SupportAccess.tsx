import SecurityOutlined from '@mui/icons-material/SecurityOutlined';
import { Alert, Box, Button, Card, Chip, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link as RouterLink, useLocation } from 'react-router-dom';

import { ErrorAlert } from '../../../components/common';
import { EmailVerifyDialog, needsEmailVerification } from '../../../components/EmailVerification';
import { timeOf } from '../../../lib/format';
import { useSession } from '../../../lib/session';
import { t as translate } from '../../../i18n';

const MARK = '\u0000';

/** Çevrilmiş cümleyi yer tutucu yerinden böler, değeri kalın çizer. */
function withStrong(sentence: string, value: string) {
  const [before, after = ''] = sentence.split(MARK);
  return <>{before}<strong>{value}</strong>{after}</>;
}

/** Alanlar varsa görevli yalnız o işletmeyi görür; yoksa hesabın tamamını. */
interface Limit { businessId?: string; businessName?: string }
interface Pending extends Limit { id: string; expiresAt: string; minutes: number }
interface Status {
  pending: Pending | null;
  sessions: ({ id: string; staffName: string; reason: string; startedAt: string; expiresAt: string } & Limit)[];
  /** Yalnız birden çok işletmede gelir: izin tek işletmeyle sınırlanabilir. */
  businesses?: { id: string; name: string }[];
}
const endpoint = '/support/access';
const key = (id: string) => ['support-access', id] as const;

function useStatus(id: string) {
  const { api } = useSession();
  return useQuery({
    queryKey: key(id),
    queryFn: () => api.get<Status>(endpoint),
    refetchInterval: q => q.state.data?.pending || q.state.data?.sessions.length ? 8_000 : false,
    refetchOnWindowFocus: 'always',
    retry: false,
    staleTime: 5_000,
  });
}

export function SupportAccess() {
  const { accounts, accountId, view } = useSession();
  const account = accounts.find(a => a.id === accountId);
  if (!account?.role.isOwner || view) return null;
  return <AccessCard key={account.id} id={account.id} name={account.name} />;
}

/** Destek sayfasından başka bir yere geçen hesap sahibi erişimi görmeye devam eder. */
export function SupportAccessBanner() {
  const { pathname } = useLocation();
  const { accounts, accountId, view } = useSession();
  const account = accounts.find(a => a.id === accountId);
  if (!account?.role.isOwner || view || !/^\/panel(\/|$)/.test(pathname) || pathname === '/panel/destek') return null;
  return <AccessBanner id={account.id} key={account.id} />;
}

function AccessBanner({ id }: { id: string }) {
  const { data } = useStatus(id);
  const session = data?.sessions[0];
  if (!data?.pending && !session) return null;
  return <Alert severity="warning" role="status" sx={{
    position: 'fixed', zIndex: t => t.zIndex.drawer + 1, bottom: 'max(12px,env(safe-area-inset-bottom))', right: 12,
    maxWidth: 'calc(100vw - 24px)', boxShadow: 4, alignItems: 'center', overflowWrap: 'anywhere',
  }} action={<Button color="inherit" component={RouterLink} to="/panel/destek">{translate('Yönet')}</Button>}>
    {session ? translate('{gorevli} panelinizi görüntülüyor.', { gorevli: session.staffName }) : translate('Destek kodunuz kullanım bekliyor.')}
  </Alert>;
}

function LimitLine({ businessId, businessName }: Limit) {
  if (!businessId) return null;
  return <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{translate('Görebileceği yer: {isletme}', { isletme: businessName || '–' })}</Typography>;
}

function AccessCard({ id, name }: { id: string; name: string }) {
  const { api, user } = useSession();
  const [verify, setVerify] = useState(false);
  const qc = useQueryClient();
  const status = useStatus(id);
  const [issue, setIssue] = useState(false);
  const [minutes, setMinutes] = useState(15);
  const [chosen, setChosen] = useState('');
  const [secret, setSecret] = useState<{ id: string; code: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [revoked, setRevoked] = useState(false);
  const lock = useRef(false);
  const pending = status.data?.pending;
  const sessions = status.data?.sessions ?? [];
  const active = !!pending || sessions.length > 0;
  const businesses = status.data?.businesses;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  const left = pending ? Math.max(0, Math.ceil((Date.parse(pending.expiresAt) - now) / 1000)) : 0;
  useEffect(() => {
    if (!left || secret?.id !== pending?.id) setSecret(null);
  }, [pending?.id, secret?.id, left]);

  async function change(revoke: boolean) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    setRevoked(false);
    try {
      // Tek kullanımlık kod yalnızca bu ekranda tutulur. Sorgu önbelleğine sadece durum yazılır.
      const result = revoke
        ? await api.post(endpoint + '/revoke', {}).then(() => null)
        : await api.post<Pending & { code: string }>(endpoint, { minutes, ...(chosen && { businessId: chosen }) });
      await qc.cancelQueries({ queryKey: key(id) });
      qc.setQueryData<Status>(key(id), {
        ...(businesses && { businesses }),
        pending: result && { id: result.id, minutes: result.minutes, expiresAt: result.expiresAt, businessId: result.businessId, businessName: result.businessName },
        sessions: [],
      });
      setNow(Date.now());
      setSecret(result && { id: result.id, code: result.code });
      setRevoked(revoke);
      setIssue(false);
    } catch (e) {
      setError(e);
      void status.refetch();
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }

  return <Card component="section" aria-label={translate('Panel desteği')} variant="outlined" sx={{ p: { xs: 2, sm: 2.5 }, mb: 2 }}>
    <Stack spacing={1.5}>
      <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ xs: 'stretch', sm: 'center' }} spacing={1.5}>
        <Box sx={{ minWidth: 0, flexGrow: 1 }}>
          <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap>
            <SecurityOutlined color="primary" />
            <Typography component="h2" variant="subtitle1" fontWeight={700}>{translate('Panel desteği')}</Typography>
            <Chip size="small" color={active ? 'warning' : 'default'} label={sessions.length ? translate('Bağlı') : pending ? translate('Kod bekliyor') : translate('Salt okunur')} />
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mt: .5 }}>
            {active ? translate('Erişimi dilediğiniz anda durdurabilirsiniz.') : translate('Teknik ekibe panelinizi incelemesi için süreli erişim verin.')}
          </Typography>
        </Box>
        {active ?
          <Button variant="outlined" color="error" disabled={busy} onClick={() => void change(true)}>
            {sessions.length ? translate('Erişimi sonlandır') : translate('Kodu iptal et')}
          </Button> :
          needsEmailVerification(user) ? <Button variant="outlined" onClick={() => setVerify(true)}>{translate('E-postayı doğrula')}</Button> :
          <Button variant="outlined" disabled={!status.data || status.isError || busy} onClick={() => { setIssue(true); setChosen(''); setError(null); }}>
            {translate('Destek kodu oluştur')}
          </Button>}
      </Stack>
      {!active && needsEmailVerification(user) && <Typography variant="body2">{translate('Kod oluşturmak için önce e-posta adresinizi doğrulayın.')}</Typography>}
      {verify && <EmailVerifyDialog open onClose={() => setVerify(false)} />}
      <ErrorAlert error={status.error} onRetry={() => void status.refetch()} />
      {!issue && <ErrorAlert error={error} />}
      {pending && <Box sx={{ bgcolor: 'action.hover', p: 2, borderRadius: 2 }}>
        {left > 0 && secret?.id === pending.id ? <>
          <Typography variant="body2">{translate('Kodu yalnızca görüştüğünüz yetkili destek görevlisine okuyun. Mesajlara yazmayın.')}</Typography>
          <Typography component="output" sx={{ display: 'block', my: 1, fontFamily: 'monospace', fontSize: 'clamp(18px,5vw,28px)', letterSpacing: '.055em', fontWeight: 700 }}>
            {secret.code.match(/.{1,4}/g)?.join(' ')}
          </Typography>
        </> : <Typography variant="body2">{left ? translate('Kod güvenlik için tekrar gösterilmez. Yeni kod için önce mevcut kodu iptal edin.') : translate('Kodun süresi doldu.')}</Typography>}
        <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
          {translate('{sure} kaldı · Bağlantı süresi {dakika} dakika', { sure: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`, dakika: pending.minutes })}
        </Typography>
        <LimitLine {...pending} />
      </Box>}
      {sessions.map(s => <Alert severity="warning" key={s.id} sx={{ overflowWrap: 'anywhere' }}>
        {withStrong(translate('{gorevli} panelinizi salt okunur görüntülüyor.', { gorevli: MARK }), s.staffName)}{' '}{timeOf(s.startedAt)} – {timeOf(s.expiresAt)}
        <Typography variant="body2">{s.reason}</Typography>
        <LimitLine {...s} />
      </Alert>)}
      {revoked && !active && <Alert severity="success">{translate('Destek erişimi kapatıldı. Önceki kod kullanılamaz.')}</Alert>}
    </Stack>
    {issue && <Dialog open fullWidth maxWidth="xs" onClose={busy ? undefined : () => setIssue(false)} aria-labelledby="access-title">
      <DialogTitle id="access-title">{translate('Panel erişimine izin ver')}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
            {chosen ? translate('Destek görevlisi yalnız bu işletmenin şubelerini ve bilgilerini görebilir. Öteki işletmeleriniz, abonelik ve roller kapalıdır. Değişiklik yapamaz. Görüntüleme kayda geçer.')
              : withStrong(translate('Destek görevlisi {gorevli} hesabınızın tüm şubelerini ve hassas bilgilerini görebilir. Değişiklik yapamaz. Görüntüleme kayda geçer.', { gorevli: MARK }), name)}
          </Typography>
          {businesses && <TextField select fullWidth size="small" label={translate('Görebileceği yer')} value={chosen} disabled={busy}
            onChange={e => setChosen(e.target.value)}
            slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
            <MenuItem value="">{translate('Hesabın tamamı')}</MenuItem>
            {businesses.map(b => <MenuItem key={b.id} value={b.id}>{b.name}</MenuItem>)}
          </TextField>}
          <Typography variant="subtitle2">{translate('Bağlantı süresi')}</Typography>
          <ToggleButtonGroup exclusive fullWidth color="primary" disabled={busy} aria-label={translate('Bağlantı süresi')}
            value={minutes} onChange={(_, v) => { if (v) setMinutes(v); }}>
            {[15, 30, 60].map(m => <ToggleButton key={m} value={m}>{translate('{n} dk', { n: m })}</ToggleButton>)}
          </ToggleButtonGroup>
          <Typography variant="body2">{translate('Kod 10 dakika içinde bir kez kullanılabilir. Seçtiğiniz süre görevli bağlandığında başlar.')}</Typography>
          <ErrorAlert error={error} />
          {active && <Alert severity="warning">{translate('Hesabınızda başka bir destek bağlantısı var.')}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button disabled={busy} onClick={() => setIssue(false)}>{translate('Vazgeç')}</Button>
        <Button variant="contained" disabled={active || busy || status.isError} onClick={() => void change(false)}>{translate('Onayla ve kod oluştur')}</Button>
      </DialogActions>
    </Dialog>}
  </Card>;
}
