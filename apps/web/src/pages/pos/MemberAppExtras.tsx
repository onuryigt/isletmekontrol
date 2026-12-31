/**
 * Müşteri uygulaması ikinci tur bölümleri: rozetler ve öneriler, profil (doğum günü),
 * hediye kataloğu ve teslim kodları, masadan sipariş (mevcut QR menüsüyle), sipariş ve
 * ziyaret değerlendirmesi, şube listesi.
 */
import { Alert, Box, Button, Chip, FormControlLabel, LinearProgress, MenuItem, Rating, Stack, Switch, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { createApi } from '../../api/client';
import { API_BASE } from '../../config';
import { currentLanguage, dateFormat, t, tx, useT } from '../../i18n';
import { ErrorAlert, Loading } from '../../components/common';
import { SectionCard } from '../../components/ui';
import { fmtDate, fmtDateTime, fmtMoney } from '../../lib/format';
import { wasRepeat, withRequestId } from '../../lib/requestIds';
import { useSession } from '../../lib/session';
import { GuestMenu, type Menu, type PastBasket, type TipOptions } from './delivery/MobileMenu';
import type { Client } from './delivery/types';
import { type DeliveryAddress, DeliveryAddressForm, type DeliveryPlace, DeliverySummary } from './MemberDelivery';

export interface BranchItem {
  id: string; name: string; address: string | null; latitude: number | null; longitude: number | null; phone: string | null; note: string | null;
  hours: { day: number; open: string; close: string }[];
  state: { known: boolean; open: boolean; closesInMin: number | null; opensAt: string | null };
  /** Uygulamadan hangi sipariş alınıyor. */
  pickup?: boolean; delivery?: boolean;
  directionsUrl: string | null;
  mapUrl?: string | null;
  /** Şube fotoğrafı ve Google yorum adresi; eski sunucuda yok. */
  imageUrl?: string | null;
  reviewUrl?: string | null;
}
export interface Extras {
  catalog: { id: string; name: string; description: string | null; imageUrl: string | null; points: number; validDays: number; minVisits: number; soldOut: boolean; limitReached: boolean; locked: boolean; missing: number }[];
  redemptions: { id: string; productName: string; points: number; code: string | null; status: 'ISSUED' | 'REDEEMED' | 'CANCELLED' | 'EXPIRED'; expiresAt: string; closedAt: string | null; createdAt: string }[];
  badges: { id: string; name: string; hint: string; earned: boolean; progress: number; target: number }[];
  suggestions: { again: { name: string; reason: string }[]; discover: { name: string; reason: string }[] };
  branches: BranchItem[];
  /** Üyenin kullanabileceği ürün paketleri; eski sunucuda yok. */
  packages?: { id: string; name: string; /** Eski sunucuda yok. */ imageUrl?: string | null; items: string[]; total: number; left: number; leftToday: number; dailyLimit: number | null; expiresOn: string | null; daysLeft: number | null }[];
  profile: { birthMonth: number | null; birthDay: number | null; autoOff: boolean };
  /** k5-kapanis: ticari ileti izni; eski sunucuda yok. */
  consent?: { contactConsentAt: string | null; source: 'PANEL' | 'MEMBER' | null };
  /** Sunucu ürün ve servis puanını ayrı alıyor; eski sunucuda alan yoktur. */
  rateParts?: boolean;
  ratings: { id: string; kind: 'VISIT' | 'ORDER'; refId: string; stars: number; comment: string | null; reply: string | null; repliedAt: string | null; createdAt: string }[];
  orders: { id: string; provider?: string | null; /** Eski sunucuda yoktur. */ branchId?: string; branchName: string | null; number: string | null; ticketStatus: string | null; requestStatus: string | null; kind?: 'TABLE' | 'PICKUP'; delivery?: boolean; pickupStage?: string | null; total: number | null; payMode: 'CASHIER' | 'APP'; cardLinked: boolean; rated: boolean; createdAt: string }[];
  rateWindowDays: number;
}
type ProgramType = 'STAMP' | 'POINTS' | 'DISCOUNT';
const unitOf = (type: ProgramType, n: number) => (type === 'STAMP' ? t('{n} damga', { n }) : type === 'POINTS' ? t('{tutar} puan', { tutar: fmtMoney(n) }) : String(n));
const STATUS_TEXT: Record<string, string> = { ISSUED: tx('Kullanılabilir'), REDEEMED: tx('Teslim edildi'), CANCELLED: tx('İptal edildi (puan iade)'), EXPIRED: tx('Süresi doldu (puan iade)') };

export function useExtras(session: string) {
  const { api } = useSession();
  return useQuery({ queryKey: ['uye-extras', session], retry: false, queryFn: () => api.get<Extras>('/mobile-app/extras', { account: false, headers: { 'x-member-session': session } }) });
}

function useMember(session: string) {
  const { api } = useSession();
  const qc = useQueryClient();
  const init = { account: false, headers: { 'x-member-session': session } };
  const refresh = useCallback(() => { void qc.invalidateQueries({ queryKey: ['uye-extras'] }); void qc.invalidateQueries({ queryKey: ['uye-me'] }); }, [qc]);
  return { api, init, refresh };
}

/** Önceden ödediği paketler: kaç hakkı kaldı, bugün kaç tane alabilir, son gün ne zaman. */
export function PackagesCard({ extras }: { extras: Extras }) {
  if (!extras.packages?.length) return null;
  return (
    <SectionCard title={t('Paketlerim')} subtitle={t('Kasada kart kodunuzu gösterin; ürün paketinizden düşer.')}>
      <Stack spacing={1.5} role="list" aria-label={t('Paketlerim')}>
        {extras.packages.map((p) => (
          <Box key={p.id} role="listitem">
            {p.imageUrl && <Box component="img" src={API_BASE + p.imageUrl} alt="" loading="lazy" sx={{ display: 'block', width: '100%', height: 140, objectFit: 'cover', borderRadius: 2, mb: 1 }} />}
            <Stack direction="row" justifyContent="space-between" spacing={1}>
              <Typography fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>{p.name}</Typography>
              <Typography fontWeight={600} sx={{ whiteSpace: 'nowrap' }}>{t('Kalan {n} / {toplam}', { n: p.left, toplam: p.total })}</Typography>
            </Stack>
            <LinearProgress variant="determinate" value={(p.left / p.total) * 100} aria-label={t('{ad}: kalan hak', { ad: p.name })} sx={{ my: 0.5 }} />
            {!!p.items.length && <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{p.items.join(', ')}</Typography>}
            {p.dailyLimit !== null && <Typography variant="body2">{p.leftToday ? t('Bugün {n} tane alabilirsiniz', { n: p.leftToday }) : t('Bugünkü hakkınızı kullandınız')}</Typography>}
            {p.expiresOn && <Typography variant="body2" color="text.secondary">{t('Son gün: {tarih}', { tarih: fmtDate(p.expiresOn) })}{p.daysLeft !== null && ` · ${p.daysLeft ? t('{n} gün kaldı', { n: p.daysLeft }) : t('Bugün bitiyor')}`}</Typography>}
          </Box>
        ))}
      </Stack>
    </SectionCard>
  );
}

/** Rozetler (sıradakine ilerlemeyle) ve öneriler. */
export function BadgesCard({ extras }: { extras: Extras }) {
  return (
    <SectionCard title={t('Rozetlerim')} subtitle={t('{n} / {toplam} rozet', { n: extras.badges.filter((b) => b.earned).length, toplam: extras.badges.length })}>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 1 }} role="list" aria-label={t('Rozetler')}>
        {extras.badges.map((b) => (
          <Box key={b.id} role="listitem" sx={{ p: 1, border: 1, borderColor: b.earned ? 'success.main' : 'divider', borderRadius: 1, opacity: b.earned ? 1 : 0.8 }}>
            <Typography variant="body2" fontWeight={600}>{b.name}</Typography>
            <Typography variant="caption" color="text.secondary">{b.earned ? t('Kazanıldı') : b.hint}</Typography>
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
    <SectionCard title={t('Sana önerimiz')}>
      <Stack spacing={1} role="list" aria-label={t('Öneriler')}>
        {discover.map((s) => <Box key={'d' + s.name} role="listitem"><Typography fontWeight={600}>{s.name} <Chip component="span" size="small" label={t('Yeni')} color="primary" /></Typography><Typography variant="caption" color="text.secondary">{s.reason}</Typography></Box>)}
        {again.map((s) => <Box key={'a' + s.name} role="listitem"><Typography fontWeight={600}>{s.name}</Typography><Typography variant="caption" color="text.secondary">{t('Yine ister misin?')} {s.reason}</Typography></Box>)}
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
    <SectionCard title={t('Doğum günüm')} subtitle={t('Doğum gününde sürpriz için (yıl sorulmaz).')}>
      <Stack spacing={1.5}>
        <Stack direction="row" spacing={1}>
          <TextField select label={t('Ay')} value={month} onChange={(e) => setMonth(Number(e.target.value))} sx={{ flex: 1 }}>
            <MenuItem value={0}>{t('Seçilmedi')}</MenuItem>
            {Array.from({ length: 12 }, (_, i) => <MenuItem key={i} value={i + 1}>{dateFormat({ month: 'long' }).format(new Date(2024, i, 1))}</MenuItem>)}
          </TextField>
          <TextField select label={t('Gün')} value={day} onChange={(e) => setDay(Number(e.target.value))} sx={{ flex: 1 }}>
            <MenuItem value={0}>{t('Seçilmedi')}</MenuItem>
            {Array.from({ length: 31 }, (_, i) => <MenuItem key={i} value={i + 1}>{i + 1}</MenuItem>)}
          </TextField>
        </Stack>
        <FormControlLabel control={<Switch checked={autoOff} onChange={(e) => setAutoOff(e.target.checked)} />} label={t('Otomatik hatırlatmaları kapat')} />
        {save.isSuccess && <Alert severity="success">{t('Kaydedildi.')}</Alert>}
        <ErrorAlert error={save.error} />
        <Button variant="outlined" disabled={save.isPending || (!month) !== (!day)} onClick={() => save.mutate()}>{t('Kaydet')}</Button>
      </Stack>
    </SectionCard>
  );
}

/**
 * k5-kapanis: üyenin ticari ileti (doğum günü kutlaması, kampanya SMS'i) izni. Varsayılan kapalı;
 * üye açık rıza metnini okuyup anahtarla verir ya da geri alır. Sunucu zamanı ve kaynağı kaydeder.
 */
export function ContactConsentCard({ session, extras }: { session: string; extras: Extras }) {
  const t = useT();
  const { api, init, refresh } = useMember(session);
  const [state, setState] = useState(extras.consent ?? null);
  const save = useMutation({
    mutationFn: (consent: boolean) => api.put<{ contactConsentAt: string | null; source: 'PANEL' | 'MEMBER' | null }>('/mobile-app/consent', { consent }, init),
    onSuccess: (r) => { setState(r); refresh(); },
  });
  if (!state) return null;
  const on = !!state.contactConsentAt;
  return (
    <SectionCard title={t('İletişim izni')} subtitle={t('Doğum günü kutlaması ve kampanya mesajları için')}>
      <Stack spacing={1}>
        <Typography variant="body2" id="uye-iletisim-izni-metni">
          {t('Bu işletmenin kayıtlı telefonuma doğum günü kutlaması, hediye ve kampanya bilgisi içeren SMS göndermesine açık rızamla izin veriyorum. İznimi istediğim zaman bu ekrandan geri alabilirim; geri alınca yeni ileti gönderilmez.')}
        </Typography>
        <FormControlLabel
          control={<Switch checked={on} disabled={save.isPending} onChange={(e) => save.mutate(e.target.checked)} slotProps={{ input: { 'aria-describedby': 'uye-iletisim-izni-metni' } }} />}
          label={on ? t('İzin verdim') : t('İzin vermedim')}
        />
        {on && state.contactConsentAt && (
          <Typography variant="caption" color="text.secondary">
            {state.source === 'MEMBER'
              ? t('İzni {tarih} tarihinde bu ekrandan verdiniz.', { tarih: fmtDateTime(state.contactConsentAt) })
              : t('İzin {tarih} tarihinde işletme tarafından kaydedildi.', { tarih: fmtDateTime(state.contactConsentAt) })}
          </Typography>
        )}
        <ErrorAlert error={save.error} />
      </Stack>
    </SectionCard>
  );
}

/** Hediye kataloğu ve teslim kodlarım. */
export function CatalogSection({ session, extras, balance, type, accepts }: { session: string; extras: Extras; balance: number; type: ProgramType; accepts?: boolean }) {
  const { api, init, refresh } = useMember(session);
  const [last, setLast] = useState<{ code: string; expiresAt: string } | null>(null);
  const redeem = useMutation({ mutationFn: (productId: string) => withRequestId(accepts, ['redeem', session, productId], (id) => api.post<{ code: string | null; expiresAt: string; duplicate?: boolean }>('/mobile-app/redemptions', { productId, ...id }, init)), onSuccess: (r) => { setLast(r.code ? { code: r.code, expiresAt: r.expiresAt } : null); refresh(); }, onError: refresh });
  const cancel = useMutation({ mutationFn: (id: string) => api.post(`/mobile-app/redemptions/${id}/cancel`, {}, init), onSuccess: refresh });
  if (type === 'DISCOUNT') return null;
  const open = extras.redemptions.filter((r) => r.status === 'ISSUED');
  return (
    <Stack spacing={2}>
      {wasRepeat(redeem.data) && <Alert severity="info">{t('Bu istek daha önce alınmıştı, ikinci kez yapılmadı.')}</Alert>}
      {last && <Alert severity="success">{t('Hediye kodunuz')} <b dir="ltr">{last.code}</b>. {t('Kasada gösterin; {tarih} tarihine kadar geçerli.', { tarih: fmtDateTime(last.expiresAt) })}</Alert>}
      {open.length > 0 && (
        <SectionCard title={t('Kodlarım')} subtitle={t('Kasada kodu gösterin. Kullanılmayan kodun puanı süre dolunca kendiliğinden iade edilir.')}>
          <Stack spacing={1.5} role="list" aria-label={t('Hediye kodlarım')}>
            {open.map((r) => (
              <Box key={r.id} role="listitem" sx={{ p: 1.5, border: 1, borderColor: 'divider', borderRadius: 1, textAlign: 'center' }}>
                <Typography fontWeight={600}>{r.productName}</Typography>
                <Typography variant="h4" sx={{ letterSpacing: 6, fontWeight: 700 }} aria-label={t('Teslim kodu {kod}', { kod: r.code ?? '—' })}>{r.code ?? '—'}</Typography>
                <Typography variant="caption" color="text.secondary">{t('Son gün {tarih}', { tarih: fmtDateTime(r.expiresAt) })}</Typography>
                {r.points > 0 && <Box><Button size="small" disabled={cancel.isPending} onClick={() => cancel.mutate(r.id)}>{t('İptal et (puan iade)')}</Button></Box>}
              </Box>
            ))}
          </Stack>
        </SectionCard>
      )}
      <SectionCard title={t('Hediye kataloğu')} subtitle={t('Bakiyeniz {tutar}', { tutar: unitOf(type, balance) })}>
        {extras.catalog.length === 0 ? <Typography variant="body2" color="text.secondary">{t('Şu an katalogda hediye yok.')}</Typography> : (
          <Stack spacing={1.5} role="list" aria-label={t('Hediye kataloğu')}>
            {extras.catalog.map((p) => {
              const why = p.soldOut ? t('Tükendi') : p.limitReached ? t('Alma sınırınız doldu') : p.locked ? t('{n} ziyaretten sonra açılır', { n: p.minVisits }) : p.missing > 0 ? t('{tutar} eksik', { tutar: unitOf(type, p.missing) }) : null;
              return (
                <Stack key={p.id} role="listitem" direction="row" spacing={1.5} alignItems="center">
                  {p.imageUrl && <Box component="img" src={p.imageUrl} alt="" sx={{ width: 56, height: 56, objectFit: 'cover', borderRadius: 1 }} />}
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography fontWeight={600}>{p.name}</Typography>
                    <Typography variant="caption" color="text.secondary">{unitOf(type, p.points)}{p.description ? ` · ${p.description}` : ''}{why ? ` · ${why}` : ''}</Typography>
                  </Box>
                  <Button size="small" variant="contained" disabled={!!why || redeem.isPending} onClick={() => redeem.mutate(p.id)} aria-label={t('{ad} al', { ad: p.name })}>{t('Al')}</Button>
                </Stack>
              );
            })}
          </Stack>
        )}
        <ErrorAlert error={redeem.error ?? cancel.error} />
      </SectionCard>
      {extras.redemptions.some((r) => r.status !== 'ISSUED') && (
        <SectionCard title={t('Geçmiş hediyelerim')}>
          {extras.redemptions.filter((r) => r.status !== 'ISSUED').map((r) => <Typography key={r.id} variant="body2">{fmtDateTime(r.createdAt)} · {r.productName} · {t(STATUS_TEXT[r.status])}</Typography>)}
        </SectionCard>
      )}
    </Stack>
  );
}

/** Yıldızlı değerlendirme (ziyaret ya da uygulama siparişi). */
export function RateBox({ session, kind, refId, parts = false, existing }: { session: string; kind: 'VISIT' | 'ORDER'; refId: string; parts?: boolean; existing?: Extras['ratings'][number] }) {
  const { api, init, refresh } = useMember(session);
  const [stars, setStars] = useState<number | null>(null);
  const [productStars, setProductStars] = useState<number | null>(null);
  const [serviceStars, setServiceStars] = useState<number | null>(null);
  const [comment, setComment] = useState('');
  const send = useMutation({ mutationFn: () => api.post('/mobile-app/ratings', { kind, refId, stars, comment: comment || null, ...(productStars ? { productStars } : {}), ...(serviceStars ? { serviceStars } : {}) }, init), onSuccess: refresh });
  if (existing) {
    return (
      <Box>
        <Rating value={existing.stars} readOnly size="small" />
        {existing.reply && <Typography variant="caption" display="block" color="text.secondary">{t('İşletmenin yanıtı: {yanıt}', { yanıt: existing.reply })}</Typography>}
      </Box>
    );
  }
  return (
    <Stack spacing={1}>
      <Rating value={stars} onChange={(_, v) => setStars(v)} aria-label={t('Puan ver')} />
      {stars !== null && <>
        {parts && ([[t('Ürünler'), productStars, setProductStars], [t('Servis'), serviceStars, setServiceStars]] as const).map(([label, value, set]) => (
          <Stack key={label} direction="row" alignItems="center" justifyContent="space-between" spacing={1} role="radiogroup" aria-label={label}>
            <Typography variant="body2">{label}</Typography>
            <Rating value={value} onChange={(_, v) => set(v)} />
          </Stack>
        ))}
        <TextField size="small" label={t('Yorum (isteğe bağlı)')} value={comment} onChange={(e) => setComment(e.target.value)} slotProps={{ htmlInput: { maxLength: 500 } }} />
        <Button size="small" variant="outlined" disabled={send.isPending} onClick={() => send.mutate()}>{t('Değerlendir')}</Button>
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

/** Sunucunun karttan bahşiş seçeneklerini menüye açar; yalnız "Uygulamadan öde" seçiliyken çağrılır. */
function withPayTips<T>(quote: T, whole: boolean): T {
  const { appTips } = quote as { appTips?: TipOptions };
  return appTips ? { ...quote, payTips: { ...appTips, whole } } : quote;
}

/**
 * QR menü istemcisini sarar: sipariş başarıyla gidince aynı oturum ve istek kimliğiyle
 * siparişi üyenin kartına bağlar (yeni sipariş motoru yok; mevcut QR ucu kullanılır).
 */
export function linkedClient(base: Client, link: (body: { session: string; requestId: string; tip?: number }) => Promise<unknown>, payTips = false): Client {
  return {
    get: (path) => base.get(path),
    post: async <T,>(path: string, body: unknown) => {
      if (path !== '/order') {
        const out = await base.post<T>(path, body);
        return payTips && path === '/quote' ? withPayTips(out, false) : out;
      }
      // Bahşiş misafir siparişine değil, üyenin ödemesine yazılır.
      const { tip, ...order } = body as { session?: string; requestId?: string; tip?: number };
      const out = await base.post<T>(path, order);
      if (order.session && order.requestId) await link({ session: order.session, requestId: order.requestId, ...(tip ? { tip } : {}) });
      return out;
    },
  };
}

interface Detector { detect(src: CanvasImageSource): Promise<{ rawValue: string }[]> }

function QrScan({ onCode }: { onCode(v: string): void }) {
  const [on, setOn] = useState(false);
  const [err, setErr] = useState('');
  const onRead = useRef(onCode);
  useEffect(() => { onRead.current = onCode; }, [onCode]);
  const supported = typeof window !== 'undefined' && 'BarcodeDetector' in window && !!navigator.mediaDevices?.getUserMedia;
  useEffect(() => {
    if (!on) return;
    let stop = false;
    let stream: MediaStream | null = null;
    const video = document.createElement('video');
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (stop) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        video.srcObject = stream;
        await video.play();
        const Det = (window as unknown as { BarcodeDetector: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
        const det = new Det({ formats: ['qr_code'] });
        while (!stop) {
          const hits = await det.detect(video).catch(() => []);
          if (stop) return;
          if (hits[0]?.rawValue) { onRead.current(hits[0].rawValue); setOn(false); break; }
          await new Promise((r) => setTimeout(r, 300));
        }
      } catch {
        if (stop) return;
        setErr(tx('Kamera açılamadı; bağlantıyı yapıştırın.'));
        setOn(false);
      }
    })();
    return () => { stop = true; stream?.getTracks().forEach((t) => t.stop()); };
  }, [on]);
  if (!supported) return null;
  return <>{err && <Alert severity="info">{t(err)}</Alert>}<Button variant="outlined" onClick={() => { setErr(''); setOn((v) => !v); }}>{on ? t('Taramayı durdur') : t('Masadaki kodu okut')}</Button></>;
}

/** Üyenin eski sepetleri. Bu ucu bilmeyen sunucuda ve okuma aksarsa menü önerisiz açılır. */
const usePast = (session: string) => {
  const { api } = useSession();
  return useQuery({ queryKey: ['uye-gecen', session], retry: false, queryFn: () => api.get<{ items: PastBasket[] }>('/mobile-app/orders/again', { account: false, headers: { 'x-member-session': session } }) }).data?.items;
};

function TableMenu({ session, menuToken, payMode, onLinked }: { session: string; menuToken: string; payMode: 'CASHIER' | 'APP'; onLinked(r: { cardLinked: boolean; paymentError?: string }): void }) {
  const { api } = useSession();
  // Siparişi garsonun onayladığı menüde tutar onaydan önce belli değildir: hesap kasada ödenir.
  const [approves, setApproves] = useState(false);
  const pay = approves ? 'CASHIER' : payMode;
  const client = useMemo<Client>(() => {
    const init = { account: false, headers: { 'x-member-session': session } };
    const c = createApi({ getAccountId: () => null, getToken: () => null });
    const qrInit = { account: false, headers: { 'x-menu-token': menuToken } };
    const base: Client = { get: (p) => c.get('/pos/qr' + p, qrInit), post: (p, b) => c.post('/pos/qr' + p, b, qrInit) };
    return linkedClient(base, async ({ session: s, requestId, tip }) => {
      const r = await api.post<{ cardLinked: boolean; paymentError?: string }>('/mobile-app/orders', { menuToken, session: s, requestId, payMode: pay, ...(tip ? { tip } : {}) }, init);
      onLinked(r);
    }, pay === 'APP');
  }, [menuToken, pay, api, session, onLinked]);
  const menu = useQuery({ queryKey: ['uye-masa', menuToken], retry: false, queryFn: () => client.get<Menu | { branches: unknown[] }>('') });
  const past = usePast(session);
  const waiter = !!menu.data && 'style' in menu.data && !menu.data.style.direct;
  useEffect(() => { if (menu.data) setApproves(waiter); }, [menu.data, waiter]);
  if (menu.isPending || (menu.data && waiter !== approves)) return <Loading />;
  if (!menu.data) return <ErrorAlert error={menu.error} />;
  if ('branches' in menu.data) return <Alert severity="info">{t('Bu bağlantı masaya ait değil. Masadaki QR kodu okutun.')}</Alert>;
  return <>{approves && payMode === 'APP' && <Alert severity="info">{t('Bu masada siparişi garson onaylar. Hesabı kasada ödersiniz.')}</Alert>}<GuestMenu menu={menu.data} api={client} past={past} initialLanguage={currentLanguage()} /></>;
}

const PICKUP_STAGE: Record<string, string> = { PENDING: tx('Onay bekliyor'), PREPARING: tx('Hazırlanıyor'), READY: tx('Hazır, alabilirsiniz'), SERVED: tx('Teslim edildi'), REJECTED: tx('İptal edildi'), ON_WAY: tx('Yolda') };

interface PickupEvents { sending(on: boolean): void; /** Teslimat ücretinin güncel hâli. */ fee(amount: number): void }

/**
 * Gel-al ve eve servis (`delivery`): QR menü bileşeni aynen kullanılır; uçlar paket sipariş altyapısına giden gel-al uçlarıdır.
 * Masa ve ziyaret kaydı yoktur; sipariş paket panosuna düşer.
 */
export function pickupClient(base: Pick<ReturnType<typeof createApi>, 'get' | 'post'>, session: string, branchId: string, payMode: 'CASHIER' | 'APP', delivery?: DeliveryAddress, on?: PickupEvents): Client {
  const init = { account: false, headers: { 'x-member-session': session } };
  const root = '/mobile-app/pickup';
  const to = delivery && { delivery };
  /** Sepet başına ekranda yazan tutar. */
  const seen = new Map<string, number>();
  const cartOf = (body: unknown) => JSON.stringify((body as { lines?: unknown }).lines);
  return {
    get: <T,>(path: string) => base.get<T>(`${root}/${branchId}${path}${delivery ? '?delivery=1' : ''}`, init),
    post: async <T,>(path: string, body: unknown) => {
      if (path === '/quote') {
        const price = await base.post<T & { total?: number | null; acceptsSeenTotal?: boolean; deliveryFee?: number }>(`${root}/${branchId}/quote`, { ...(body as object), ...to }, init);
        if (price.acceptsSeenTotal && typeof price.total === 'number') seen.set(cartOf(body), price.total);
        if (price.deliveryFee !== undefined) on?.fee(price.deliveryFee);
        return payMode === 'APP' ? withPayTips(price, true) : price;
      }
      if (path === '/order') {
        on?.sending(true);
        // Ekranda yazan tutar gider; değiştiyse sunucu para almadan geri çevirir.
        try { return await base.post<T>(`${root}/${branchId}/order`, { ...(body as object), payMode, ...to, ...(seen.has(cartOf(body)) ? { seenTotal: seen.get(cartOf(body)) } : {}) }, init); }
        finally { on?.sending(false); }
      }
      if (path === '/track') return base.post<T>(`${root}/track`, body, init);
      return {} as T;
    },
  };
}

function PickupMenu({ session, branchId, payMode, place, on }: { session: string; branchId: string; payMode: 'CASHIER' | 'APP'; place?: DeliveryPlace; on: PickupEvents }) {
  const { api } = useSession();
  const client = useMemo(() => pickupClient(api, session, branchId, payMode, place?.delivery, on), [api, session, branchId, payMode, place, on]);
  const menu = useQuery({ queryKey: ['uye-gelal', session, branchId, payMode, !!place], retry: false, queryFn: () => client.get<Menu>('') });
  const past = usePast(session);
  if (menu.isPending) return <Loading />;
  if (!menu.data) return <ErrorAlert error={menu.error} />;
  // Bölgenin en az tutarı şubeninkinin yerine geçer.
  const shown = place && menu.data.minimum !== undefined ? { ...menu.data, minimum: place.minimum } : menu.data;
  return <GuestMenu menu={shown} api={client} past={past} initialLanguage={currentLanguage()} />;
}

/** Gel-al ve eve servis: şube seçilir, masa gerekmez; şube paket panosunda onaylar, hazır olunca ya da yola çıkınca bildirim gelir. */
function PickupSection({ session, token, fakePay, last }: { session: string; token: string; fakePay: boolean; /** Üyenin son gel-al ya da eve servis siparişi. */ last?: Extras['orders'][number] }) {
  const { api } = useSession();
  const list = useQuery({ queryKey: ['uye-subeler', token], retry: false, enabled: !!token, queryFn: () => api.get<{ items: BranchItem[] }>('/mobile-app/branches', { account: false, headers: { 'x-app-token': token } }) });
  const [branchId, setBranchId] = useState('');
  const [selectedMode, setPayMode] = useState<'CASHIER' | 'APP'>('CASHIER');
  const payMode = fakePay ? selectedMode : 'CASHIER';
  const [open, setOpen] = useState(false);
  const [chosenHome, setHome] = useState<boolean>();
  const wantsHome = chosenHome ?? !!last?.delivery;
  /** Menü açıkken adres değiştiriliyor: sepet durur. */
  const [changing, setChanging] = useState(false);
  const [sending, setSending] = useState(false);
  /** Menü açıkken ücret değiştiyse özet satırı da yenisini yazar. */
  const [fee, setFee] = useState<number>();
  const events = useMemo<PickupEvents>(() => ({ sending: setSending, fee: setFee }), []);
  const [place, setPlace] = useState<DeliveryPlace>();
  const all = list.data?.items ?? [];
  // Eski sunucuda `delivery` yoktur: seçim hiç gösterilmez.
  const delivers = all.some((b) => b.delivery);
  // Şube bu arada eve servisi kapattıysa üye boş listede kalmaz.
  const home = wantsHome && delivers;
  const branches = all.filter((b) => (home ? b.delivery : b.pickup !== false));
  // Üye seçmediyse tek şube ya da son sipariş verdiği şube hazır gelir; o şube şimdi kapalıysa kendi seçer.
  const usual = branches.find((b) => b.id === last?.branchId && !(b.state.known && !b.state.open));
  const picked = branches.some((b) => b.id === branchId) ? branchId : branches.length === 1 ? branches[0]!.id : !branchId && usual ? usual.id : '';
  /** Menü açılınca seçim sabitlenir: sipariş geçmişi yenilense de şube değişmez. */
  const start = () => { setBranchId(picked); setHome(home); setOpen(true); };
  return (
    <SectionCard title={delivers ? t('Gel-al ve eve servis') : t('Gel-al siparişi')} subtitle={home ? t('Siparişiniz adresinize gelir; yola çıkınca bildirim alırsınız.') : t('Masaya oturmadan sipariş verin; hazır olunca bildirim gelir, şubeden alırsınız.')}>
      <Stack spacing={1.5} data-tour="k-mobil-gelal">
        {!open && <>
          {delivers && (
            <ToggleButtonGroup exclusive size="small" value={home} onChange={(_, v) => v !== null && setHome(v)} aria-label={t('Sipariş türü')}>
              <ToggleButton value={false}>{t('Gel-al')}</ToggleButton>
              <ToggleButton value>{t('Eve servis')}</ToggleButton>
            </ToggleButtonGroup>
          )}
          <TextField select label={t('Şube')} value={picked} onChange={(e) => { setBranchId(e.target.value); setPlace(undefined); }} disabled={!branches.length} helperText={list.isSuccess && !branches.length ? t('Şube bilgisi yok.') : branches.length > 1 && picked && picked === usual?.id && !branchId ? t('Son sipariş verdiğiniz şube') : undefined}>
            {branches.map((b) => <MenuItem key={b.id} value={b.id}>{b.name}{b.state.known && !b.state.open ? t(' (kapalı)') : ''}</MenuItem>)}
          </TextField>
          <ToggleButtonGroup exclusive size="small" value={payMode} onChange={(_, v) => v && setPayMode(v)} aria-label={home ? t('Eve servis ödemesi') : t('Gel-al ödemesi')}>
            <ToggleButton value="CASHIER">{t('Teslimde öde')}</ToggleButton>
            {fakePay && <ToggleButton value="APP">{t('Uygulamadan öde')}</ToggleButton>}
          </ToggleButtonGroup>
          {payMode === 'APP' && fakePay && <Alert severity="warning">{t('Deneme kipi: gerçek tahsilat yapılmaz.')}</Alert>}
          {home ? picked && <DeliveryAddressForm key={picked} session={session} branchId={picked} last={place?.delivery} onReady={(p) => { setPlace(p); setFee(undefined); start(); }} />
            : <Button variant="contained" disabled={!picked} onClick={() => { setPlace(undefined); start(); }}>{t('Menüyü aç')}</Button>}
        </>}
        {open && <>
          {place && (changing
            ? <DeliveryAddressForm session={session} branchId={branchId} last={place.delivery} onReady={(p) => { setPlace(p); setFee(undefined); setChanging(false); }} onCancel={() => setChanging(false)} />
            : <DeliverySummary place={{ ...place, fee: fee ?? place.fee }} sending={sending} onChange={() => setChanging(true)} />)}
          <Box sx={{ display: changing ? 'none' : undefined }}><PickupMenu session={session} branchId={branchId} payMode={payMode} place={place} on={events} /></Box>
          {!changing && <Button disabled={sending} onClick={() => setOpen(false)}>{t('Başka şube')}</Button>}
        </>}
      </Stack>
    </SectionCard>
  );
}

/** Masadan sipariş: mevcut QR menüsü; sipariş üyenin kartına bağlanır. */
export function OrderSection({ session, extras, fakePay, appToken = '' }: { session: string; extras: Extras; fakePay: boolean; appToken?: string }) {
  const { refresh } = useMember(session);
  const [raw, setRaw] = useState('');
  const [token, setToken] = useState('');
  const [selectedMode, setPayMode] = useState<'CASHIER' | 'APP'>('CASHIER');
  const payMode = fakePay ? selectedMode : 'CASHIER';
  const [linked, setLinked] = useState<{ cardLinked: boolean; paymentError?: string } | null>(null);
  const onLinked = useMemo(() => (r: { cardLinked: boolean; paymentError?: string }) => { setLinked(r); refresh(); }, [refresh]);
  const rated = new Map(extras.ratings.filter((r) => r.kind === 'ORDER').map((r) => [r.refId, r]));
  return (
    <Stack spacing={2}>
      <SectionCard title={t('Masadan sipariş')} subtitle={t('Masadaki QR kodu okutun; sipariş kartınıza bağlanır, puanınız hesap kapanınca kendiliğinden yazılır.')}>
        <Stack spacing={1.5}>
          {!token && <>
            <QrScan onCode={(v) => { setRaw(v); setToken(menuTokenOf(v)); }} />
            <TextField label={t('Masa bağlantısı')} placeholder={t('Masadaki QR bağlantısını yapıştırın')} value={raw} onChange={(e) => setRaw(e.target.value)} />
            <ToggleButtonGroup exclusive size="small" value={payMode} onChange={(_, v) => v && setPayMode(v)} aria-label={t('Ödeme')}>
              <ToggleButton value="CASHIER">{t('Kasada öde')}</ToggleButton>
              {fakePay && <ToggleButton value="APP">{t('Uygulamadan öde')}</ToggleButton>}
            </ToggleButtonGroup>
            {payMode === 'APP' && fakePay && <Alert severity="warning">{t('Deneme kipi: gerçek tahsilat yapılmaz.')}</Alert>}
            <Button variant="contained" disabled={!menuTokenOf(raw)} onClick={() => setToken(menuTokenOf(raw))}>{t('Menüyü aç')}</Button>
          </>}
          {linked && <Alert severity={linked.paymentError ? 'warning' : 'success'}>{linked.cardLinked ? t('Sipariş kartınıza bağlandı; puanınız hesap kapanınca kendiliğinden yazılır.') : t('Sipariş kaydedildi; masada başka bir kart var.')}{linked.paymentError ? ' ' + t('Ödeme alınamadı: {hata}', { hata: linked.paymentError }) : ''}</Alert>}
          {token && <><TableMenu session={session} menuToken={token} payMode={payMode} onLinked={onLinked} /><Button onClick={() => { setToken(''); setRaw(''); }}>{t('Başka masa')}</Button></>}
        </Stack>
      </SectionCard>
      <PickupSection session={session} token={appToken} fakePay={fakePay} last={extras.orders.find((o) => o.kind === 'PICKUP')} />
      {extras.orders.length > 0 && (
        <SectionCard title={t('Uygulama siparişlerim')}>
          <Stack spacing={1.5} role="list" aria-label={t('Uygulama siparişlerim')}>
            {extras.orders.map((o) => (
              <Box key={o.id} role="listitem">
                <Stack direction="row" justifyContent="space-between"><Typography fontWeight={600}>{fmtDateTime(o.createdAt)}{o.number ? ' · ' + t('No {n}', { n: o.number }) : ''}</Typography>{o.total !== null && <Typography>{fmtMoney(o.total)}</Typography>}</Stack>
                <Typography variant="body2" color="text.secondary">{[o.branchName, o.kind === 'PICKUP' ? (o.delivery ? t('Eve servis') : t('Gel-al')) : null, o.kind === 'PICKUP' ? t(PICKUP_STAGE[o.pickupStage ?? 'PENDING'] ?? tx('Hazırlanıyor')) : o.requestStatus === 'PENDING' ? t('Onay bekliyor') : o.requestStatus === 'REJECTED' ? t('Reddedildi') : o.ticketStatus === 'OPEN' ? t('Hazırlanıyor') : t('Tamamlandı'), o.payMode === 'APP' && o.provider === 'FAKE' ? t('Deneme') : null, o.payMode === 'APP' ? t('Mobil ödeme') : o.delivery ? t('Kapıda ödenecek') : t('Kasada ödenecek'), o.cardLinked ? t('Kart bağlı') : null].filter(Boolean).join(' · ')}</Typography>
                <RateBox session={session} kind="ORDER" refId={o.id} parts={extras.rateParts} existing={rated.get(o.id)} />
              </Box>
            ))}
          </Stack>
        </SectionCard>
      )}
    </Stack>
  );
}
