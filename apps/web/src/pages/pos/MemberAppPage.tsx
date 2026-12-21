/**
 * Müşteri uygulaması (`/uye#<uygulama belirteci>`): telefona kurulan web
 * uygulaması. Üye olma ya da telefonla (SMS) giriş, kart ve puan, kampanyalar,
 * hikâye ve slider, açılış duyurusu, sipariş geçmişi, üyeden üyeye puan
 * hediyesi, tarayıcı bildirimi ve uygulamadan ödeme (deneme sağlayıcısı).
 *
 * Belirteç ve oturum cihazda saklanır: ana ekrandan açılışta (`/uye`) adres
 * parçası olmasa da aynı işletme açılır.
 */
import { Alert, BottomNavigation, BottomNavigationAction, Box, Button, Checkbox, Container, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, IconButton, LinearProgress, Stack, TextField, Typography } from '@mui/material';
import CardGiftcardIcon from '@mui/icons-material/CardGiftcard';
import CloseIcon from '@mui/icons-material/Close';
import HistoryIcon from '@mui/icons-material/History';
import LoyaltyIcon from '@mui/icons-material/Loyalty';
import RestaurantMenuIcon from '@mui/icons-material/RestaurantMenu';
import StorefrontIcon from '@mui/icons-material/Storefront';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';

import { Barcode128 } from '../../components/Barcode128';
import { API_BASE } from '../../config';
import { ErrorAlert, Loading } from '../../components/common';
import { SectionCard } from '../../components/ui';
import { kurusOf } from '../../lib/finance';
import { fmtDateTime, fmtMoney } from '../../lib/format';
import { useSession } from '../../lib/session';
import { BadgesCard, CatalogSection, ContactConsentCard, OrderSection, ProfileCard, RateBox, SuggestionsCard, useExtras } from './MemberAppExtras';
import { BranchesSection, CardLocation, useNearby } from './MemberAppLocation';

interface Content { id: string; title: string; body: string | null; imageUrl: string | null; frames: { imageUrl: string; caption?: string | null }[]; linkUrl: string | null; updatedAt: string }
interface Home {
  business: string;
  program: { name: string; type: 'STAMP' | 'POINTS' | 'DISCOUNT'; stampThreshold: number; stampReward: string; codeFormat: string; cardTitle: string | null; earnRateBp: number; discountRateBp: number };
  stories: Content[];
  sliders: Content[];
  popup: Content | null;
  campaigns: { id: string; name: string; description: string | null; endsAt: string | null; membersOnly: boolean; couponCode: string | null }[];
  pushPublicKey: string;
  smsLogin: boolean;
  payments: string;
}
interface Me {
  member: { id: string; name: string; code: string; balance: number; visitCount: number; frozen: boolean };
  program: Home['program'];
  transactions: { id: string; kind: string; points: number; amount: number | null; note: string | null; reversed: boolean; branchName: string | null; createdAt: string }[];
  orders: { id: string; soldAt: string; total: number; status: string; branchName: string | null; items: { name: string; quantity: number; total: number }[] }[];
  gifts: { id: string; direction: 'SENT' | 'RECEIVED'; other: string; points: number; note: string | null; createdAt: string }[];
  giftsLeftToday: number;
  payments: { id: string; amount: number; note: string | null; status: string; createdAt: string }[];
  devices: number;
}

const TOKEN_KEY = 'uye-uygulama';
const sessionKey = (token: string) => 'uye-oturum:' + token.split('.')[1];
const read = (k: string) => { try { return localStorage.getItem(k) ?? ''; } catch { return ''; } };
const write = (k: string, v: string | null) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch { /* gizli kip */ } };
const TX_LABEL: Record<string, string> = { EARN: 'Kazanım', REDEEM: 'Kullanım', ADJUST: 'Düzeltme', EXPIRE: 'Süre dolumu' };

function unitOf(type: Home['program']['type'], n: number) {
  return type === 'STAMP' ? `${n} damga` : type === 'POINTS' ? fmtMoney(n) + ' puan' : String(n);
}

/** Ana ekrana kurulum ve bildirim için uygulamaya özel bildirge ve hizmet çalışanı. */
function useInstallable() {
  useEffect(() => {
    if (!document.querySelector('link[rel="manifest"][href="/uye.webmanifest"]')) {
      document.querySelectorAll('link[rel="manifest"]').forEach((l) => l.remove());
      const link = document.createElement('link');
      link.rel = 'manifest';
      link.href = '/uye.webmanifest';
      document.head.appendChild(link);
    }
  }, []);
}

export default function MemberAppPage() {
  const { hash } = useLocation();
  useInstallable();
  const fromHash = hash.slice(1);
  const [token, setToken] = useState(() => fromHash || read(TOKEN_KEY));
  useEffect(() => {
    if (fromHash && fromHash !== read(TOKEN_KEY)) {
      write(TOKEN_KEY, fromHash);
      setToken(fromHash);
    }
  }, [fromHash]);
  if (!token) return <Container maxWidth="sm" sx={{ py: 4 }}><Alert severity="info">Uygulamayı işletmenin paylaştığı bağlantıdan açın.</Alert></Container>;
  return <MemberApp key={token} token={token} />;
}

function MemberApp({ token }: { token: string }) {
  const { api } = useSession();
  const [session, setSessionState] = useState(() => read(sessionKey(token)));
  const setSession = (s: string | null) => { write(sessionKey(token), s); setSessionState(s ?? ''); };
  const init = { account: false, headers: { 'x-app-token': token } };
  const home = useQuery({ queryKey: ['uye-home', token], retry: false, queryFn: () => api.get<Home>('/mobile-app/home', init) });
  if (home.isPending) return <Loading />;
  if (!home.data) return <Container maxWidth="sm" sx={{ py: 4 }}><ErrorAlert error={home.error} /></Container>;
  return (
    <Container maxWidth="sm" sx={{ py: 2, pb: 10 }}>
      <Typography variant="h5" component="h1" sx={{ fontWeight: 700 }}>{home.data.business}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{home.data.program.cardTitle || home.data.program.name}</Typography>
      <Stories token={token} items={home.data.stories} />
      <Slider items={home.data.sliders} />
      <Popup token={token} item={home.data.popup} />
      {session ? <Signed token={token} session={session} home={home.data} onExpired={() => setSession(null)} /> : <SignIn token={token} home={home.data} onSession={setSession} />}
    </Container>
  );
}

function Stories({ token, items }: { token: string; items: Content[] }) {
  const { api } = useSession();
  const [open, setOpen] = useState<{ story: Content; frame: number } | null>(null);
  if (!items.length) return null;
  const frames = (s: Content) => (s.frames.length ? s.frames : s.imageUrl ? [{ imageUrl: s.imageUrl, caption: s.body }] : []);
  const show = (story: Content) => {
    setOpen({ story, frame: 0 });
    void api.post(`/mobile-app/contents/${story.id}/view`, {}, { account: false, headers: { 'x-app-token': token } }).catch(() => undefined);
  };
  const cur = open ? frames(open.story)[open.frame] : null;
  return (
    <>
      <Stack direction="row" spacing={1.5} sx={{ overflowX: 'auto', pb: 1, mb: 1 }} role="list" aria-label="Hikâyeler">
        {items.map((s) => (
          <Stack key={s.id} role="listitem" alignItems="center" spacing={0.5} sx={{ minWidth: 72 }}>
            <Box component="button" type="button" onClick={() => show(s)} aria-label={`${s.title} hikâyesini aç`} sx={{ p: '3px', border: 2, borderColor: 'primary.main', borderRadius: '50%', bgcolor: 'background.paper', cursor: 'pointer' }}>
              <Box component="img" src={frames(s)[0]?.imageUrl} alt="" sx={{ width: 60, height: 60, borderRadius: '50%', objectFit: 'cover', display: 'block' }} />
            </Box>
            <Typography variant="caption" noWrap sx={{ maxWidth: 72 }}>{s.title}</Typography>
          </Stack>
        ))}
      </Stack>
      <Dialog fullScreen open={!!open} onClose={() => setOpen(null)}>
        {open && cur && (
          <Box sx={{ position: 'relative', height: '100%', bgcolor: 'common.black', color: 'common.white' }} onClick={() => setOpen(open.frame + 1 < frames(open.story).length ? { ...open, frame: open.frame + 1 } : null)}>
            <LinearProgress variant="determinate" value={((open.frame + 1) / frames(open.story).length) * 100} sx={{ position: 'absolute', top: 0, left: 0, right: 0 }} />
            <IconButton aria-label="Kapat" onClick={(e) => { e.stopPropagation(); setOpen(null); }} sx={{ position: 'absolute', top: 8, right: 8, color: 'common.white' }}><CloseIcon /></IconButton>
            <Box component="img" src={cur.imageUrl} alt={open.story.title} sx={{ width: '100%', height: '100%', objectFit: 'contain' }} />
            <Box sx={{ position: 'absolute', bottom: 24, left: 16, right: 16 }}>
              <Typography variant="h6">{open.story.title}</Typography>
              {cur.caption && <Typography>{cur.caption}</Typography>}
              {open.story.linkUrl && <Button variant="contained" href={open.story.linkUrl} onClick={(e) => e.stopPropagation()} sx={{ mt: 1 }}>İncele</Button>}
            </Box>
          </Box>
        )}
      </Dialog>
    </>
  );
}

function Slider({ items }: { items: Content[] }) {
  if (!items.length) return null;
  return (
    <Stack direction="row" spacing={1} sx={{ overflowX: 'auto', scrollSnapType: 'x mandatory', mb: 2 }} aria-label="Öne çıkanlar">
      {items.map((s) => (
        <Box key={s.id} component={s.linkUrl ? 'a' : 'div'} href={s.linkUrl ?? undefined} sx={{ flex: '0 0 88%', scrollSnapAlign: 'start', borderRadius: 2, overflow: 'hidden', position: 'relative', display: 'block' }}>
          <Box component="img" src={s.imageUrl ?? ''} alt={s.title} sx={{ width: '100%', aspectRatio: '16 / 9', objectFit: 'cover', display: 'block' }} />
        </Box>
      ))}
    </Stack>
  );
}

function Popup({ token, item }: { token: string; item: Content | null }) {
  const { api } = useSession();
  const key = item ? `uye-duyuru:${item.id}:${item.updatedAt}` : '';
  const [open, setOpen] = useState(() => !!item && !read(key));
  useEffect(() => {
    if (open && item) void api.post(`/mobile-app/contents/${item.id}/view`, {}, { account: false, headers: { 'x-app-token': token } }).catch(() => undefined);
  }, [open, item, api, token]);
  if (!item) return null;
  const close = () => { write(key, '1'); setOpen(false); };
  return (
    <Dialog open={open} onClose={close} fullWidth maxWidth="xs">
      {item.imageUrl && <Box component="img" src={item.imageUrl} alt="" sx={{ width: '100%', display: 'block' }} />}
      <DialogTitle>{item.title}</DialogTitle>
      {item.body && <DialogContent><Typography>{item.body}</Typography></DialogContent>}
      <DialogActions>
        {item.linkUrl && <Button href={item.linkUrl} onClick={close}>İncele</Button>}
        <Button variant="contained" onClick={close}>Tamam</Button>
      </DialogActions>
    </Dialog>
  );
}

function SignIn({ token, home, onSession }: { token: string; home: Home; onSession(s: string): void }) {
  const { api } = useSession();
  const init = { account: false, headers: { 'x-app-token': token } };
  const [name, setName] = useState('');
  const [consent, setConsent] = useState(false);
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const join = useMutation({ mutationFn: () => api.post<{ session: string }>('/mobile-app/join', { name: name.trim(), consent }, init), onSuccess: (r) => onSession(r.session) });
  const ask = useMutation({ mutationFn: () => api.post('/mobile-app/login/code', { phone }, init) });
  const verify = useMutation({ mutationFn: () => api.post<{ session: string }>('/mobile-app/login/verify', { phone, code }, init), onSuccess: (r) => onSession(r.session) });
  return (
    <Stack spacing={2}>
      <Campaigns home={home} />
      <SectionCard title="Üye olun" subtitle="Kartınız hemen açılır; her alışverişte puan kazanırsınız.">
        <Stack spacing={2} component="form" onSubmit={(e) => { e.preventDefault(); if (consent && name.trim().length >= 2) join.mutate(); }}>
          <TextField required label="Ad veya takma ad" value={name} onChange={(e) => setName(e.target.value)} slotProps={{ htmlInput: { maxLength: 60 } }} />
          <FormControlLabel control={<Checkbox checked={consent} onChange={(_, v) => setConsent(v)} />} label="Bu işletmenin üyelik ve puan takibi için adımı ve kart hareketlerimi kaydetmesine izin veriyorum." />
          <Button type="submit" variant="contained" disabled={!consent || name.trim().length < 2 || join.isPending}>Üye ol</Button>
          <ErrorAlert error={join.error} />
        </Stack>
      </SectionCard>
      {home.smsLogin && (
        <SectionCard title="Zaten üyeyim" subtitle="Kasada kayıtlı telefonunuza giriş kodu gönderilir.">
          <Stack spacing={2}>
            <TextField label="Cep telefonu" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
            {ask.isSuccess ? (
              <>
                <TextField label="SMS kodu" inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} helperText="Numara kayıtlıysa kod birkaç saniyede gelir." />
                <Button variant="contained" disabled={code.length < 6 || verify.isPending} onClick={() => verify.mutate()}>Giriş yap</Button>
              </>
            ) : (
              <Button variant="outlined" disabled={phone.replace(/\D/g, '').length < 10 || ask.isPending} onClick={() => ask.mutate()}>Kod gönder</Button>
            )}
            <ErrorAlert error={ask.error ?? verify.error} />
          </Stack>
        </SectionCard>
      )}
    </Stack>
  );
}

function Campaigns({ home }: { home: Home }) {
  if (!home.campaigns.length) return null;
  return (
    <SectionCard title="Kampanyalar">
      <Stack spacing={1.5}>
        {home.campaigns.map((c) => (
          <Box key={c.id}>
            <Typography fontWeight={600}>{c.name}</Typography>
            {c.description && <Typography variant="body2">{c.description}</Typography>}
            <Typography variant="caption" color="text.secondary">
              {[c.membersOnly ? 'Üyelere özel' : null, c.couponCode ? `Kupon: ${c.couponCode}` : null, c.endsAt ? `${fmtDateTime(c.endsAt)} tarihine kadar` : null].filter(Boolean).join(' · ')}
            </Typography>
          </Box>
        ))}
      </Stack>
    </SectionCard>
  );
}

function b64uToBytes(s: string) {
  const raw = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

function PushToggle({ session, publicKey, devices }: { session: string; publicKey: string; devices: number }) {
  const { api } = useSession();
  const qc = useQueryClient();
  const supported = typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const enable = useMutation({
    mutationFn: async () => {
      if ((await Notification.requestPermission()) !== 'granted') throw new Error('Bildirim izni verilmedi. Tarayıcı ayarlarından açabilirsiniz.');
      const reg = await navigator.serviceWorker.register('/uye-sw.js?api=' + encodeURIComponent(API_BASE), { scope: '/uye' });
      await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(publicKey) }));
      const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
      await api.post('/mobile-app/push', { endpoint: json.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth }, { account: false, headers: { 'x-member-session': session } });
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['uye-me'] }),
  });
  if (!supported) return <Typography variant="body2" color="text.secondary">Bu tarayıcı bildirim desteklemiyor. iPhone'da önce “Ana ekrana ekle” ile kurun.</Typography>;
  return (
    <Stack spacing={1}>
      {devices > 0 ? <Alert severity="success">Bildirimler açık ({devices} cihaz).</Alert> : <Button variant="outlined" onClick={() => enable.mutate()} disabled={enable.isPending}>Bildirimleri aç</Button>}
      <ErrorAlert error={enable.error} />
    </Stack>
  );
}

function Signed({ token, session, home, onExpired }: { token: string; session: string; home: Home; onExpired(): void }) {
  const { api } = useSession();
  const qc = useQueryClient();
  const init = { account: false, headers: { 'x-member-session': session } };
  const [tab, setTab] = useState(0);
  const nearby = useNearby();
  const me = useQuery({ queryKey: ['uye-me', token, session], retry: false, queryFn: () => api.get<Me>('/mobile-app/me', init) });
  const extras = useExtras(session);
  const x = extras.data;
  const visitRatings = new Map((x?.ratings ?? []).filter((r) => r.kind === 'VISIT').map((r) => [r.refId, r]));
  const rateSince = Date.now() - (x?.rateWindowDays ?? 14) * 86_400_000;
  const status = (me.error as { status?: number } | null)?.status;
  useEffect(() => { if (status === 401) onExpired(); }, [status, onExpired]);
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['uye-me'] }); void qc.invalidateQueries({ queryKey: ['uye-extras'] }); };
  if (me.isPending) return <Loading />;
  if (!me.data) return <ErrorAlert error={me.error} />;
  const d = me.data;
  const type = d.program.type;
  return (
    <>
      {tab === 0 && (
        <Stack spacing={2}>
          <SectionCard title={`Merhaba ${d.member.name.split(' ')[0]}`} subtitle={d.member.frozen ? 'Kartınız incelemede; puan hareketleri geçici olarak durdu.' : `${d.member.visitCount} ziyaret`}>
            <Stack spacing={1.5} alignItems="center">
              <Typography variant="h4" sx={{ fontWeight: 700 }}>{type === 'DISCOUNT' ? `%${home.program.discountRateBp / 100} indirim` : unitOf(type, d.member.balance)}</Typography>
              {type === 'STAMP' && (
                <Box sx={{ width: '100%' }}>
                  <LinearProgress variant="determinate" value={Math.min(100, ((d.member.balance % d.program.stampThreshold) / d.program.stampThreshold) * 100)} />
                  <Typography variant="caption" color="text.secondary">{d.program.stampThreshold - (d.member.balance % d.program.stampThreshold)} damga sonra: {d.program.stampReward}</Typography>
                </Box>
              )}
              {d.program.codeFormat === 'BARCODE' ? <Barcode128 value={d.member.code} label={'Kart barkodu ' + d.member.code} /> : <Typography variant="h5" sx={{ letterSpacing: 3 }} aria-label="Kart kodu">{d.member.code}</Typography>}
              <Typography variant="caption" color="text.secondary">Kasada bu kodu gösterin.</Typography>
            </Stack>
          </SectionCard>
          <CardLocation token={token} nearby={nearby} onAll={() => setTab(4)} />
          {x && <BadgesCard extras={x} />}
          {x && <SuggestionsCard extras={x} />}
          <Campaigns home={home} />
          <SectionCard title="Bildirimler"><PushToggle session={session} publicKey={home.pushPublicKey} devices={d.devices} /></SectionCard>
          <PayCard session={session} onDone={refresh} fake={home.payments === 'FAKE'} />
          {x && <ProfileCard session={session} extras={x} />}
          {x && <ContactConsentCard session={session} extras={x} />}
          <Button onClick={() => { void api.post('/mobile-app/logout', {}, init).finally(onExpired); }}>Çıkış yap</Button>
        </Stack>
      )}
      {tab === 1 && (
        <Stack spacing={2}>
          {x && <CatalogSection session={session} extras={x} balance={d.member.balance} type={type} />}
          <GiftCard session={session} me={d} onDone={refresh} />
        </Stack>
      )}
      {tab === 2 && (x ? <OrderSection session={session} extras={x} fakePay={home.payments === 'FAKE'} appToken={token} /> : <Loading />)}
      {tab === 3 && (
        <Stack spacing={2}>
          <SectionCard title="Siparişlerim">
            {d.orders.length === 0 ? <Typography variant="body2" color="text.secondary">Kartla yapılmış sipariş yok.</Typography> : (
              <Stack spacing={1.5} role="list" aria-label="Siparişlerim">
                {d.orders.map((o) => (
                  <Box key={o.id} role="listitem">
                    <Stack direction="row" justifyContent="space-between"><Typography fontWeight={600}>{fmtDateTime(o.soldAt)}</Typography><Typography>{fmtMoney(o.total)}</Typography></Stack>
                    <Typography variant="body2" color="text.secondary">{[o.branchName, o.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')].filter(Boolean).join(' · ')}</Typography>
                    {x && (visitRatings.has(o.id) || new Date(o.soldAt).getTime() >= rateSince) && <RateBox session={session} kind="VISIT" refId={o.id} existing={visitRatings.get(o.id)} />}
                  </Box>
                ))}
              </Stack>
            )}
          </SectionCard>
          <SectionCard title="Puan hareketleri">
            <Stack spacing={1} role="list" aria-label="Puan hareketleri">
              {d.transactions.length === 0 ? <Typography variant="body2" color="text.secondary">Henüz hareket yok.</Typography> : d.transactions.map((t) => (
                <Stack key={t.id} role="listitem" direction="row" justifyContent="space-between">
                  <Box><Typography variant="body2">{TX_LABEL[t.kind] ?? t.kind}{t.reversed ? ' (geri alındı)' : ''}</Typography><Typography variant="caption" color="text.secondary">{fmtDateTime(t.createdAt)}{t.note ? ` · ${t.note}` : ''}</Typography></Box>
                  <Typography variant="body2" color={t.points < 0 ? 'error' : 'success.main'}>{t.points > 0 ? '+' : ''}{unitOf(type, t.points)}</Typography>
                </Stack>
              ))}
            </Stack>
          </SectionCard>
          {d.payments.length > 0 && (
            <SectionCard title="Ödemelerim">
              {d.payments.map((p) => <Typography key={p.id} variant="body2">{fmtDateTime(p.createdAt)} · {fmtMoney(p.amount)} · {p.status === 'PAID' ? 'Ödendi' : p.status === 'REFUNDED' ? 'İade edildi' : p.status === 'CANCELLED' ? 'İptal' : 'Reddedildi'}</Typography>)}
            </SectionCard>
          )}
        </Stack>
      )}
      {tab === 4 && <BranchesSection token={token} nearby={nearby} />}
      <BottomNavigation showLabels value={tab} onChange={(_, v: number) => setTab(v)} sx={{ position: 'fixed', bottom: 0, left: 0, right: 0, borderTop: 1, borderColor: 'divider' }}>
        <BottomNavigationAction label="Kartım" icon={<LoyaltyIcon />} />
        <BottomNavigationAction label="Hediye" icon={<CardGiftcardIcon />} />
        <BottomNavigationAction label="Sipariş" icon={<RestaurantMenuIcon />} />
        <BottomNavigationAction label="Geçmiş" icon={<HistoryIcon />} />
        <BottomNavigationAction label="Şubeler" icon={<StorefrontIcon />} />
      </BottomNavigation>
    </>
  );
}

function GiftCard({ session, me, onDone }: { session: string; me: Me; onDone(): void }) {
  const { api } = useSession();
  const [to, setTo] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const type = me.program.type;
  const points = type === 'STAMP' ? Number(amount) || 0 : (kurusOf(amount) ?? 0);
  const send = useMutation({ mutationFn: () => api.post('/mobile-app/gifts', { toCode: to, points, note: note || null }, { account: false, headers: { 'x-member-session': session } }), onSuccess: () => { setTo(''); setAmount(''); setNote(''); onDone(); } });
  if (type === 'DISCOUNT') return <Alert severity="info">Bu programda hediye edilecek puan yok.</Alert>;
  return (
    <Stack spacing={2}>
      <SectionCard title="Puan hediye et" subtitle={`Bakiyeniz ${unitOf(type, me.member.balance)} · bugün ${me.giftsLeftToday} hediye hakkınız var.`}>
        <Stack spacing={2}>
          <TextField label="Alıcının kart kodu" value={to} onChange={(e) => setTo(e.target.value)} inputMode="numeric" />
          <TextField label={type === 'STAMP' ? 'Damga' : 'Puan (TL)'} value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
          <TextField label="Not (isteğe bağlı)" value={note} onChange={(e) => setNote(e.target.value)} slotProps={{ htmlInput: { maxLength: 140 } }} />
          {send.isSuccess && <Alert severity="success">Hediye gönderildi.</Alert>}
          <ErrorAlert error={send.error} />
          <Button variant="contained" disabled={!to || points <= 0 || points > me.member.balance || me.giftsLeftToday === 0 || send.isPending} onClick={() => send.mutate()}>Gönder</Button>
        </Stack>
      </SectionCard>
      {me.gifts.length > 0 && (
        <SectionCard title="Hediyelerim">
          {me.gifts.map((g) => <Typography key={g.id} variant="body2">{fmtDateTime(g.createdAt)} · {g.direction === 'SENT' ? `${g.other} kişisine gönderdiniz` : `${g.other} gönderdi`} · {unitOf(type, g.points)}</Typography>)}
        </SectionCard>
      )}
    </Stack>
  );
}

function PayCard({ session, onDone, fake }: { session: string; onDone(): void; fake: boolean }) {
  const { api } = useSession();
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const kurus = kurusOf(amount) ?? 0;
  const pay = useMutation({ mutationFn: () => api.post('/mobile-app/payments', { amount: kurus, note: note || null }, { account: false, headers: { 'x-member-session': session } }), onSuccess: () => { setAmount(''); setNote(''); onDone(); } });
  return (
    <SectionCard title="Uygulamadan öde" subtitle="Masa ya da sipariş notuyla ödeme.">
      <Stack spacing={1.5}>
        {fake && <Alert severity="warning">Deneme kipi: gerçek tahsilat yapılmaz.</Alert>}
        <TextField label="Tutar (TL)" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        <TextField label="Not (ör. Masa 4)" value={note} onChange={(e) => setNote(e.target.value)} slotProps={{ htmlInput: { maxLength: 140 } }} />
        {pay.isSuccess && <Alert severity="success">Ödeme alındı.</Alert>}
        <ErrorAlert error={pay.error} />
        <Button variant="outlined" disabled={kurus < 100 || pay.isPending} onClick={() => pay.mutate()}>Öde</Button>
      </Stack>
    </SectionCard>
  );
}
