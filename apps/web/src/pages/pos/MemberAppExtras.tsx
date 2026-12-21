/**
 * Müşteri uygulaması ikinci tur bölümleri: rozetler ve öneriler, profil (doğum günü),
 * hediye kataloğu ve teslim kodları, masadan sipariş (mevcut QR menüsüyle), sipariş ve
 * ziyaret değerlendirmesi, şube listesi.
 */
import { Alert, Box, Button, Chip, FormControlLabel, LinearProgress, MenuItem, Rating, Stack, Switch, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';

import { createApi } from '../../api/client';
import { ErrorAlert, Loading } from '../../components/common';
import { SectionCard, StatusBadge } from '../../components/ui';
import { fmtDateTime, fmtMoney } from '../../lib/format';
import { useSession } from '../../lib/session';
import { GuestMenu, type Menu } from './delivery/MobileMenu';
import type { Client } from './delivery/types';

export interface BranchItem {
  id: string; name: string; address: string | null; latitude: number | null; longitude: number | null; phone: string | null; note: string | null;
  hours: { day: number; open: string; close: string }[];
  state: { known: boolean; open: boolean; closesInMin: number | null; opensAt: string | null };
  directionsUrl: string | null;
}
export interface Extras {
  catalog: { id: string; name: string; description: string | null; imageUrl: string | null; points: number; validDays: number; minVisits: number; soldOut: boolean; limitReached: boolean; locked: boolean; missing: number }[];
  redemptions: { id: string; productName: string; points: number; code: string | null; status: 'ISSUED' | 'REDEEMED' | 'CANCELLED' | 'EXPIRED'; expiresAt: string; closedAt: string | null; createdAt: string }[];
  badges: { id: string; name: string; hint: string; earned: boolean; progress: number; target: number }[];
  suggestions: { again: { name: string; reason: string }[]; discover: { name: string; reason: string }[] };
  branches: BranchItem[];
  profile: { birthMonth: number | null; birthDay: number | null; autoOff: boolean };
  ratings: { id: string; kind: 'VISIT' | 'ORDER'; refId: string; stars: number; comment: string | null; reply: string | null; repliedAt: string | null; createdAt: string }[];
  orders: { id: string; branchName: string | null; number: string | null; ticketStatus: string | null; requestStatus: string | null; kind?: 'TABLE' | 'PICKUP'; pickupStage?: string | null; total: number | null; payMode: 'CASHIER' | 'APP'; cardLinked: boolean; rated: boolean; createdAt: string }[];
  rateWindowDays: number;
}
type ProgramType = 'STAMP' | 'POINTS' | 'DISCOUNT';
const unitOf = (type: ProgramType, n: number) => (type === 'STAMP' ? `${n} damga` : type === 'POINTS' ? fmtMoney(n) + ' puan' : String(n));
const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const DAYS = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
const STATUS_TEXT: Record<string, string> = { ISSUED: 'Kullanılabilir', REDEEMED: 'Teslim edildi', CANCELLED: 'İptal edildi (puan iade)', EXPIRED: 'Süresi doldu (puan iade)' };

export function useExtras(session: string) {
  const { api } = useSession();
  return useQuery({ queryKey: ['uye-extras', session], retry: false, queryFn: () => api.get<Extras>('/mobile-app/extras', { account: false, headers: { 'x-member-session': session } }) });
}

function useMember(session: string) {
  const { api } = useSession();
  const qc = useQueryClient();
  const init = { account: false, headers: { 'x-member-session': session } };
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['uye-extras'] }); void qc.invalidateQueries({ queryKey: ['uye-me'] }); };
  return { api, init, refresh };
}

/** Rozetler (sıradakine ilerlemeyle) ve öneriler. */
export function BadgesCard({ extras }: { extras: Extras }) {
  return (
    <SectionCard title="Rozetlerim" subtitle={`${extras.badges.filter((b) => b.earned).length} / ${extras.badges.length} rozet`}>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 1 }} role="list" aria-label="Rozetler">
        {extras.badges.map((b) => (
          <Box key={b.id} role="listitem" sx={{ p: 1, border: 1, borderColor: b.earned ? 'success.main' : 'divider', borderRadius: 1, opacity: b.earned ? 1 : 0.8 }}>
            <Typography variant="body2" fontWeight={600}>{b.name}</Typography>
            <Typography variant="caption" color="text.secondary">{b.earned ? 'Kazanıldı' : b.hint}</Typography>
            {!b.earned && <><LinearProgress variant="determinate" value={(b.progress / b.target) * 100} sx={{ mt: 0.5 }} /><Typography variant="caption">{b.progress}/{b.target}</Typography></>}
          </Box>
        ))}
      </Box>
    </SectionCard>
  );
}

export function SuggestionsCard({ extras }: { extras: Extras }) {
  const { again, discover } = extras.suggestions;
  if (!again.length && !discover.length) return null;
  return (
    <SectionCard title="Sana önerimiz">
      <Stack spacing={1} role="list" aria-label="Öneriler">
        {discover.map((s) => <Box key={'d' + s.name} role="listitem"><Typography fontWeight={600}>{s.name} <Chip size="small" label="Yeni" color="primary" /></Typography><Typography variant="caption" color="text.secondary">{s.reason}</Typography></Box>)}
        {again.map((s) => <Box key={'a' + s.name} role="listitem"><Typography fontWeight={600}>{s.name}</Typography><Typography variant="caption" color="text.secondary">Yine ister misin? {s.reason}</Typography></Box>)}
      </Stack>
    </SectionCard>
  );
}

export function ProfileCard({ session, extras }: { session: string; extras: Extras }) {
  const { api, init, refresh } = useMember(session);
  const [month, setMonth] = useState(extras.profile.birthMonth ?? 0);
  const [day, setDay] = useState(extras.profile.birthDay ?? 0);
  const [autoOff, setAutoOff] = useState(extras.profile.autoOff);
  const save = useMutation({ mutationFn: () => api.put('/mobile-app/profile', { birthMonth: month || null, birthDay: day || null, autoOff }, init), onSuccess: refresh });
  return (
    <SectionCard title="Doğum günüm" subtitle="Doğum gününde sürpriz için (yıl sorulmaz).">
      <Stack spacing={1.5}>
        <Stack direction="row" spacing={1}>
          <TextField select label="Ay" value={month} onChange={(e) => setMonth(Number(e.target.value))} sx={{ flex: 1 }}>
            <MenuItem value={0}>Seçilmedi</MenuItem>
            {MONTHS.map((m, i) => <MenuItem key={m} value={i + 1}>{m}</MenuItem>)}
          </TextField>
          <TextField select label="Gün" value={day} onChange={(e) => setDay(Number(e.target.value))} sx={{ flex: 1 }}>
            <MenuItem value={0}>Seçilmedi</MenuItem>
            {Array.from({ length: 31 }, (_, i) => <MenuItem key={i} value={i + 1}>{i + 1}</MenuItem>)}
          </TextField>
        </Stack>
        <FormControlLabel control={<Switch checked={autoOff} onChange={(e) => setAutoOff(e.target.checked)} />} label="Otomatik hatırlatmaları kapat" />
        {save.isSuccess && <Alert severity="success">Kaydedildi.</Alert>}
        <ErrorAlert error={save.error} />
        <Button variant="outlined" disabled={save.isPending || (!month) !== (!day)} onClick={() => save.mutate()}>Kaydet</Button>
      </Stack>
    </SectionCard>
  );
}

/** Hediye kataloğu ve teslim kodlarım. */
export function CatalogSection({ session, extras, balance, type }: { session: string; extras: Extras; balance: number; type: ProgramType }) {
  const { api, init, refresh } = useMember(session);
  const [last, setLast] = useState<{ code: string; expiresAt: string } | null>(null);
  const redeem = useMutation({ mutationFn: (productId: string) => api.post<{ code: string; expiresAt: string }>('/mobile-app/redemptions', { productId }, init), onSuccess: (r) => { setLast(r); refresh(); } });
  const cancel = useMutation({ mutationFn: (id: string) => api.post(`/mobile-app/redemptions/${id}/cancel`, {}, init), onSuccess: refresh });
  if (type === 'DISCOUNT') return null;
  const open = extras.redemptions.filter((r) => r.status === 'ISSUED');
  return (
    <Stack spacing={2}>
      {last && <Alert severity="success">Hediye kodunuz <b>{last.code}</b>. Kasada gösterin; {fmtDateTime(last.expiresAt)} tarihine kadar geçerli.</Alert>}
      {open.length > 0 && (
        <SectionCard title="Kodlarım" subtitle="Kasada kodu gösterin. Kullanılmayan kodun puanı süre dolunca kendiliğinden iade edilir.">
          <Stack spacing={1.5} role="list" aria-label="Hediye kodlarım">
            {open.map((r) => (
              <Box key={r.id} role="listitem" sx={{ p: 1.5, border: 1, borderColor: 'divider', borderRadius: 1, textAlign: 'center' }}>
                <Typography fontWeight={600}>{r.productName}</Typography>
                <Typography variant="h4" sx={{ letterSpacing: 6, fontWeight: 700 }} aria-label={`Teslim kodu ${r.code}`}>{r.code}</Typography>
                <Typography variant="caption" color="text.secondary">Son gün {fmtDateTime(r.expiresAt)}</Typography>
                <Box><Button size="small" disabled={cancel.isPending} onClick={() => cancel.mutate(r.id)}>İptal et (puan iade)</Button></Box>
              </Box>
            ))}
          </Stack>
        </SectionCard>
      )}
      <SectionCard title="Hediye kataloğu" subtitle={`Bakiyeniz ${unitOf(type, balance)}`}>
        {extras.catalog.length === 0 ? <Typography variant="body2" color="text.secondary">Şu an katalogda hediye yok.</Typography> : (
          <Stack spacing={1.5} role="list" aria-label="Hediye kataloğu">
            {extras.catalog.map((p) => {
              const why = p.soldOut ? 'Tükendi' : p.limitReached ? 'Alma sınırınız doldu' : p.locked ? `${p.minVisits} ziyaretten sonra açılır` : p.missing > 0 ? `${unitOf(type, p.missing)} eksik` : null;
              return (
                <Stack key={p.id} role="listitem" direction="row" spacing={1.5} alignItems="center">
                  {p.imageUrl && <Box component="img" src={p.imageUrl} alt="" sx={{ width: 56, height: 56, objectFit: 'cover', borderRadius: 1 }} />}
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography fontWeight={600}>{p.name}</Typography>
                    <Typography variant="caption" color="text.secondary">{unitOf(type, p.points)}{p.description ? ` · ${p.description}` : ''}{why ? ` · ${why}` : ''}</Typography>
                  </Box>
                  <Button size="small" variant="contained" disabled={!!why || redeem.isPending} onClick={() => redeem.mutate(p.id)} aria-label={`${p.name} al`}>Al</Button>
                </Stack>
              );
            })}
          </Stack>
        )}
        <ErrorAlert error={redeem.error ?? cancel.error} />
      </SectionCard>
      {extras.redemptions.some((r) => r.status !== 'ISSUED') && (
        <SectionCard title="Geçmiş hediyelerim">
          {extras.redemptions.filter((r) => r.status !== 'ISSUED').map((r) => <Typography key={r.id} variant="body2">{fmtDateTime(r.createdAt)} · {r.productName} · {STATUS_TEXT[r.status]}</Typography>)}
        </SectionCard>
      )}
    </Stack>
  );
}

/** Yıldızlı değerlendirme (ziyaret ya da uygulama siparişi). */
export function RateBox({ session, kind, refId, existing }: { session: string; kind: 'VISIT' | 'ORDER'; refId: string; existing?: Extras['ratings'][number] }) {
  const { api, init, refresh } = useMember(session);
  const [stars, setStars] = useState<number | null>(null);
  const [comment, setComment] = useState('');
  const send = useMutation({ mutationFn: () => api.post('/mobile-app/ratings', { kind, refId, stars, comment: comment || null }, init), onSuccess: refresh });
  if (existing) {
    return (
      <Box>
        <Rating value={existing.stars} readOnly size="small" />
        {existing.reply && <Typography variant="caption" display="block" color="text.secondary">İşletmenin yanıtı: {existing.reply}</Typography>}
      </Box>
    );
  }
  return (
    <Stack spacing={1}>
      <Rating value={stars} onChange={(_, v) => setStars(v)} aria-label="Puan ver" />
      {stars !== null && <>
        <TextField size="small" label="Yorum (isteğe bağlı)" value={comment} onChange={(e) => setComment(e.target.value)} slotProps={{ htmlInput: { maxLength: 500 } }} />
        <Button size="small" variant="outlined" disabled={send.isPending} onClick={() => send.mutate()}>Değerlendir</Button>
      </>}
      <ErrorAlert error={send.error} />
    </Stack>
  );
}

/** Masadaki QR bağlantısından belirteç: `#` sonrası, yoksa olduğu gibi. */
export function menuTokenOf(raw: string) {
  const v = raw.trim();
  const i = v.indexOf('#');
  return i >= 0 ? v.slice(i + 1) : v;
}

/**
 * QR menü istemcisini sarar: sipariş başarıyla gidince aynı oturum ve istek kimliğiyle
 * siparişi üyenin kartına bağlar (yeni sipariş motoru yok; mevcut QR ucu kullanılır).
 */
export function linkedClient(base: Client, link: (body: { session: string; requestId: string }) => Promise<unknown>): Client {
  return {
    get: (path) => base.get(path),
    post: async <T,>(path: string, body: unknown) => {
      const out = await base.post<T>(path, body);
      if (path === '/order') {
        const b = body as { session?: string; requestId?: string };
        if (b.session && b.requestId) await link({ session: b.session, requestId: b.requestId });
      }
      return out;
    },
  };
}

interface Detector { detect(src: CanvasImageSource): Promise<{ rawValue: string }[]> }

function QrScan({ onCode }: { onCode(v: string): void }) {
  const [on, setOn] = useState(false);
  const [err, setErr] = useState('');
  const supported = typeof window !== 'undefined' && 'BarcodeDetector' in window && !!navigator.mediaDevices?.getUserMedia;
  useEffect(() => {
    if (!on) return;
    let stop = false;
    let stream: MediaStream | null = null;
    const video = document.createElement('video');
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        video.srcObject = stream;
        await video.play();
        const Det = (window as unknown as { BarcodeDetector: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
        const det = new Det({ formats: ['qr_code'] });
        while (!stop) {
          const hits = await det.detect(video).catch(() => []);
          if (hits[0]?.rawValue) { onCode(hits[0].rawValue); setOn(false); break; }
          await new Promise((r) => setTimeout(r, 300));
        }
      } catch { setErr('Kamera açılamadı; bağlantıyı yapıştırın.'); setOn(false); }
    })();
    return () => { stop = true; stream?.getTracks().forEach((t) => t.stop()); };
  }, [on, onCode]);
  if (!supported) return null;
  return <>{err && <Alert severity="info">{err}</Alert>}<Button variant="outlined" onClick={() => setOn((v) => !v)}>{on ? 'Taramayı durdur' : 'Masadaki kodu okut'}</Button></>;
}

function TableMenu({ session, menuToken, payMode, onLinked }: { session: string; menuToken: string; payMode: 'CASHIER' | 'APP'; onLinked(r: { cardLinked: boolean; paymentError?: string }): void }) {
  const { api } = useSession();
  const client = useMemo<Client>(() => {
    const init = { account: false, headers: { 'x-member-session': session } };
    const c = createApi({ getAccountId: () => null, getToken: () => null });
    const qrInit = { account: false, headers: { 'x-menu-token': menuToken } };
    const base: Client = { get: (p) => c.get('/pos/qr' + p, qrInit), post: (p, b) => c.post('/pos/qr' + p, b, qrInit) };
    return linkedClient(base, async ({ session: s, requestId }) => {
      const r = await api.post<{ cardLinked: boolean; paymentError?: string }>('/mobile-app/orders', { menuToken, session: s, requestId, payMode }, init);
      onLinked(r);
    });
  }, [menuToken, payMode, api, session, onLinked]);
  const menu = useQuery({ queryKey: ['uye-masa', menuToken], retry: false, queryFn: () => client.get<Menu | { branches: unknown[] }>('') });
  if (menu.isPending) return <Loading />;
  if (!menu.data) return <ErrorAlert error={menu.error} />;
  if ('branches' in menu.data) return <Alert severity="info">Bu bağlantı masaya ait değil. Masadaki QR kodu okutun.</Alert>;
  return <GuestMenu menu={menu.data} api={client} />;
}

const PICKUP_STAGE: Record<string, string> = { PENDING: 'Onay bekliyor', PREPARING: 'Hazırlanıyor', READY: 'Hazır, alabilirsiniz', SERVED: 'Teslim edildi', REJECTED: 'İptal edildi' };

/**
 * Gel-al: QR menü bileşeni aynen kullanılır; uçlar paket sipariş altyapısına giden gel-al uçlarıdır.
 * Masa ve ziyaret kaydı yoktur; sipariş paket panosuna düşer.
 */
export function pickupClient(base: Pick<ReturnType<typeof createApi>, 'get' | 'post'>, session: string, branchId: string, payMode: 'CASHIER' | 'APP'): Client {
  const init = { account: false, headers: { 'x-member-session': session } };
  const root = '/mobile-app/pickup';
  return {
    get: <T,>(path: string) => base.get<T>(`${root}/${branchId}${path}`, init),
    post: async <T,>(path: string, body: unknown) => {
      if (path === '/quote') return base.post<T>(`${root}/${branchId}/quote`, body, init);
      if (path === '/order') return base.post<T>(`${root}/${branchId}/order`, { ...(body as object), payMode }, init);
      if (path === '/track') return base.post<T>(`${root}/track`, body, init);
      return {} as T;
    },
  };
}

function PickupMenu({ session, branchId, payMode }: { session: string; branchId: string; payMode: 'CASHIER' | 'APP' }) {
  const { api } = useSession();
  const client = useMemo(() => pickupClient(api, session, branchId, payMode), [api, session, branchId, payMode]);
  const menu = useQuery({ queryKey: ['uye-gelal', branchId, payMode], retry: false, queryFn: () => client.get<Menu>('') });
  if (menu.isPending) return <Loading />;
  if (!menu.data) return <ErrorAlert error={menu.error} />;
  return <GuestMenu menu={menu.data} api={client} />;
}

/** Gel-al siparişi: şube seçilir, masa gerekmez; şube paket panosunda onaylar, hazır olunca bildirim gelir. */
function PickupSection({ session, token, fakePay }: { session: string; token: string; fakePay: boolean }) {
  const { api } = useSession();
  const list = useQuery({ queryKey: ['uye-subeler', token], retry: false, enabled: !!token, queryFn: () => api.get<{ items: BranchItem[] }>('/mobile-app/branches', { account: false, headers: { 'x-app-token': token } }) });
  const [branchId, setBranchId] = useState('');
  const [payMode, setPayMode] = useState<'CASHIER' | 'APP'>('CASHIER');
  const [open, setOpen] = useState(false);
  const branches = list.data?.items ?? [];
  return (
    <SectionCard title="Gel-al siparişi" subtitle="Masaya oturmadan sipariş verin; hazır olunca bildirim gelir, şubeden alırsınız.">
      <Stack spacing={1.5} data-tour="k-mobil-gelal">
        {!open && <>
          <TextField select label="Şube" value={branchId} onChange={(e) => setBranchId(e.target.value)} disabled={!branches.length} helperText={list.isSuccess && !branches.length ? 'Şube bilgisi yok.' : undefined}>
            {branches.map((b) => <MenuItem key={b.id} value={b.id}>{b.name}{b.state.known && !b.state.open ? ' (kapalı)' : ''}</MenuItem>)}
          </TextField>
          <ToggleButtonGroup exclusive size="small" value={payMode} onChange={(_, v) => v && setPayMode(v)} aria-label="Gel-al ödemesi">
            <ToggleButton value="CASHIER">Teslimde öde</ToggleButton>
            <ToggleButton value="APP">Uygulamadan öde</ToggleButton>
          </ToggleButtonGroup>
          {payMode === 'APP' && fakePay && <Alert severity="warning">Deneme kipi: gerçek tahsilat yapılmaz.</Alert>}
          <Button variant="contained" disabled={!branchId} onClick={() => setOpen(true)}>Menüyü aç</Button>
        </>}
        {open && <><PickupMenu session={session} branchId={branchId} payMode={payMode} /><Button onClick={() => setOpen(false)}>Başka şube</Button></>}
      </Stack>
    </SectionCard>
  );
}

/** Masadan sipariş: mevcut QR menüsü; sipariş üyenin kartına bağlanır. */
export function OrderSection({ session, extras, fakePay, appToken = '' }: { session: string; extras: Extras; fakePay: boolean; appToken?: string }) {
  const { refresh } = useMember(session);
  const [raw, setRaw] = useState('');
  const [token, setToken] = useState('');
  const [payMode, setPayMode] = useState<'CASHIER' | 'APP'>('CASHIER');
  const [linked, setLinked] = useState<{ cardLinked: boolean; paymentError?: string } | null>(null);
  const onLinked = useMemo(() => (r: { cardLinked: boolean; paymentError?: string }) => { setLinked(r); refresh(); }, [refresh]);
  const rated = new Map(extras.ratings.filter((r) => r.kind === 'ORDER').map((r) => [r.refId, r]));
  return (
    <Stack spacing={2}>
      <SectionCard title="Masadan sipariş" subtitle="Masadaki QR kodu okutun; sipariş kartınıza bağlanır, puanınız hesap kapanınca kendiliğinden yazılır.">
        <Stack spacing={1.5}>
          {!token && <>
            <QrScan onCode={(v) => { setRaw(v); setToken(menuTokenOf(v)); }} />
            <TextField label="Masa bağlantısı" placeholder="Masadaki QR bağlantısını yapıştırın" value={raw} onChange={(e) => setRaw(e.target.value)} />
            <ToggleButtonGroup exclusive size="small" value={payMode} onChange={(_, v) => v && setPayMode(v)} aria-label="Ödeme">
              <ToggleButton value="CASHIER">Kasada öde</ToggleButton>
              <ToggleButton value="APP">Uygulamadan öde</ToggleButton>
            </ToggleButtonGroup>
            {payMode === 'APP' && fakePay && <Alert severity="warning">Deneme kipi: gerçek tahsilat yapılmaz.</Alert>}
            <Button variant="contained" disabled={!menuTokenOf(raw)} onClick={() => setToken(menuTokenOf(raw))}>Menüyü aç</Button>
          </>}
          {linked && <Alert severity={linked.paymentError ? 'warning' : 'success'}>{linked.cardLinked ? 'Sipariş kartınıza bağlandı; puanınız hesap kapanınca kendiliğinden yazılır.' : 'Sipariş kaydedildi; masada başka bir kart var.'}{linked.paymentError ? ` Ödeme alınamadı: ${linked.paymentError}` : ''}</Alert>}
          {token && <><TableMenu session={session} menuToken={token} payMode={payMode} onLinked={onLinked} /><Button onClick={() => { setToken(''); setRaw(''); }}>Başka masa</Button></>}
        </Stack>
      </SectionCard>
      <PickupSection session={session} token={appToken} fakePay={fakePay} />
      {extras.orders.length > 0 && (
        <SectionCard title="Uygulama siparişlerim">
          <Stack spacing={1.5} role="list" aria-label="Uygulama siparişlerim">
            {extras.orders.map((o) => (
              <Box key={o.id} role="listitem">
                <Stack direction="row" justifyContent="space-between"><Typography fontWeight={600}>{fmtDateTime(o.createdAt)}{o.number ? ` · No ${o.number}` : ''}</Typography>{o.total !== null && <Typography>{fmtMoney(o.total)}</Typography>}</Stack>
                <Typography variant="body2" color="text.secondary">{[o.branchName, o.kind === 'PICKUP' ? 'Gel-al' : null, o.kind === 'PICKUP' ? PICKUP_STAGE[o.pickupStage ?? 'PENDING'] ?? 'Hazırlanıyor' : o.requestStatus === 'PENDING' ? 'Onay bekliyor' : o.requestStatus === 'REJECTED' ? 'Reddedildi' : o.ticketStatus === 'OPEN' ? 'Hazırlanıyor' : 'Tamamlandı', o.payMode === 'APP' ? 'Uygulamadan ödendi' : 'Kasada ödenecek', o.cardLinked ? 'Kart bağlı' : null].filter(Boolean).join(' · ')}</Typography>
                <RateBox session={session} kind="ORDER" refId={o.id} existing={rated.get(o.id)} />
              </Box>
            ))}
          </Stack>
        </SectionCard>
      )}
    </Stack>
  );
}

const km = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const r = (x: number) => (x * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
};

/** Şubeler: açık mı, kapanışa kalan süre, adres, yol tarifi, telefon; konum izni varsa en yakın üstte. */
export function BranchesSection({ token }: { token: string }) {
  const { api } = useSession();
  const list = useQuery({ queryKey: ['uye-subeler', token], retry: false, queryFn: () => api.get<{ items: BranchItem[] }>('/mobile-app/branches', { account: false, headers: { 'x-app-token': token } }) });
  const [here, setHere] = useState<{ lat: number; lng: number } | null>(null);
  const locate = () => navigator.geolocation?.getCurrentPosition((p) => setHere({ lat: p.coords.latitude, lng: p.coords.longitude }), () => undefined, { timeout: 8000 });
  if (list.isPending) return <Loading />;
  if (!list.data) return <ErrorAlert error={list.error} />;
  const items = list.data.items.map((b) => ({ ...b, distance: here && b.latitude != null && b.longitude != null ? km(here, { lat: b.latitude, lng: b.longitude }) : null }));
  items.sort((x, y) => (x.distance ?? Infinity) - (y.distance ?? Infinity) || x.name.localeCompare(y.name, 'tr'));
  return (
    <SectionCard title="Şubeler" subtitle={here ? 'Size en yakın üstte.' : undefined}>
      <Stack spacing={2}>
        {!here && typeof navigator !== 'undefined' && !!navigator.geolocation && <Button size="small" onClick={locate}>En yakını göster</Button>}
        {items.length === 0 && <Typography variant="body2" color="text.secondary">Şube bilgisi yok.</Typography>}
        <Stack spacing={2} role="list" aria-label="Şubeler">
          {items.map((b) => (
            <Box key={b.id} role="listitem">
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
                <Typography fontWeight={600}>{b.name}</Typography>
                {b.state.known && <StatusBadge status={b.state.open ? 'ahead' : 'behind'} label={b.state.open ? 'Açık' : 'Kapalı'} />}
                {b.distance !== null && <Typography variant="caption" color="text.secondary">{b.distance < 1 ? `${Math.round(b.distance * 1000)} m` : `${b.distance.toFixed(1)} km`}</Typography>}
              </Stack>
              {b.state.open && b.state.closesInMin !== null && b.state.closesInMin <= 90 && <Typography variant="caption" color="warning.main">{b.state.closesInMin} dk sonra kapanıyor</Typography>}
              {!b.state.open && b.state.opensAt && <Typography variant="caption" color="text.secondary">Açılış: {b.state.opensAt}</Typography>}
              {b.address && <Typography variant="body2" color="text.secondary">{b.address}</Typography>}
              {b.hours.length > 0 && <Typography variant="caption" color="text.secondary" display="block">{[0, 1, 2, 3, 4, 5, 6].map((d) => { const h = b.hours.filter((x) => x.day === d); return `${DAYS[d]!.slice(0, 3)} ${h.length ? h.map((x) => `${x.open}-${x.close}`).join(', ') : 'kapalı'}`; }).join(' · ')}</Typography>}
              {b.note && <Typography variant="caption" display="block">{b.note}</Typography>}
              <Stack direction="row" spacing={1} sx={{ mt: 0.5 }}>
                {b.directionsUrl && <Button size="small" variant="outlined" href={b.directionsUrl} target="_blank" rel="noopener noreferrer">Yol tarifi</Button>}
                {b.phone && <Button size="small" href={`tel:${b.phone.replace(/[^\d+]/g, '')}`}>Ara</Button>}
              </Stack>
            </Box>
          ))}
        </Stack>
      </Stack>
    </SectionCard>
  );
}
