/**
 * Misafirin oturumsuz rezervasyon sayfası (docs/sozlesme/rezervasyon.md bölüm 8): kişi, gün ve boş saat
 * seçilir, istek işletmeye düşer. İkinci sayfa isteğin durumunu gösterir ve misafirin iptal etmesini sağlar.
 */
import { Alert, Box, Button, MenuItem, Rating, Stack, TextField, Typography } from '@mui/material';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { ApiError } from '../../api/client';
import { API_BASE } from '../../config';
import { errorText, Loading } from '../../components/common';
import { t } from '../../i18n';
import { fmtLongDay } from '../../lib/format';
import { type PreorderItem, preorderLine } from '../../lib/reservations';
import { useSafePost } from '../../lib/safePost';
import { useSession } from '../../lib/session';
import { AuthShell } from '../auth/AuthShell';
import { BASE, placeOf, PUBLIC } from './rezervasyonOrtak';

interface Page {
  businessName: string;
  branchName: string;
  phone: string | null;
  address: string | null;
  today: string;
  lastDay: string;
  closedDays: string[];
  maxParty: number;
  note: string | null;
  /** Sunucu e-posta gönderebiliyorsa gelir; yoksa alan sorulmaz. */
  acceptsEmail?: boolean;
}
interface Request {
  ref: string;
  status: 'PENDING' | 'CONFIRMED' | 'SEATED' | 'CANCELLED' | 'REJECTED' | 'CLOSED';
  day: string;
  time: string;
  partySize: number;
  businessName: string;
  branchName: string;
  phone: string | null;
  canCancel: boolean;
  /** Haberler e-postayla da gidecek. Eski sunucuda yoktur; takvim dosyası da onunla gelir. */
  emailUpdates?: boolean;
  /** Eski sunucuda yoktur; form gösterilmez. */
  canReview?: boolean;
  review?: { stars: number; comment: string | null } | null;
  /** Gün, saat ve kişi sayısı buradan değişir; `page` boş günlerin okunduğu sayfa. Eski sunucuda yoktur. */
  canChange?: boolean;
  page?: string;
  /** Bekleme listesinde: önünde kaç misafir var. Masası verilip boşalınca yerine masanın adı, o ana kadar `tablePending` gelir. */
  queue?: { ahead: number };
  tableReady?: { name: string };
  tablePending?: boolean;
  /** Yemek önceden seçilebiliyorsa gelir; boşsa henüz seçilmemiştir. */
  preorder?: PreorderItem[];
}

const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const noon = (day: string) => `${day}T12:00:00`;
const Call = ({ phone }: { phone: string }) => <Typography variant="body2">{t('Telefon:')}{' '}<a href={`tel:${phone.replace(/[^\d+]/g, '')}`} dir="ltr">{phone}</a></Typography>;

/** Kişi, gün ve boş saat seçimi: yeni istek ve değişiklik aynı alanları kullanır. */
function useSlotPicker(path: string, page: Page, start?: { day: string; time: string; partySize: number }) {
  const { api } = useSession();
  const [party, setParty] = useState(Math.min(start?.partySize ?? 2, page.maxParty));
  const [day, setDay] = useState(start?.day ?? '');
  const [picked, setPicked] = useState(start?.time ?? '');
  const inRange = !!day && day >= page.today && day <= page.lastDay;
  const shut = page.closedDays.includes(day);
  const slots = useQuery({
    queryKey: ['public-rezervasyon-saat', path, day, party],
    queryFn: () => api.get<{ day: string; times: string[] }>(`${path}/slots?day=${day}&partySize=${party}`, PUBLIC),
    enabled: inRange && !shut,
    placeholderData: keepPreviousData,
    retry: false,
  });
  // Başka günün saatleri yeni günmüş gibi seçilemesin.
  const times = slots.data && !slots.isPlaceholderData ? slots.data.times : [];
  const time = times.includes(picked) ? picked : '';
  const fields = (disabled: boolean) => (
    <>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <TextField select label={t('Kaç kişi')} value={party} disabled={disabled} onChange={(e) => setParty(Number(e.target.value))} sx={{ flex: 1 }}>
          {Array.from({ length: page.maxParty }, (_, i) => i + 1).map((n) => <MenuItem key={n} value={n}>{t('{n} kişi', { n })}</MenuItem>)}
        </TextField>
        <TextField type="date" label={t('Gün')} value={day} disabled={disabled} onChange={(e) => setDay(e.target.value)} sx={{ flex: 1 }} slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: page.today, max: page.lastDay } }} />
      </Stack>
      {day && !inRange && <Alert severity="warning">{t('{ilk} ile {son} arasında bir gün seçin.', { ilk: fmtLongDay(noon(page.today)), son: fmtLongDay(noon(page.lastDay)) })}</Alert>}
      {inRange && shut && <Alert severity="info">{t('Bu gün kapalıyız. Başka bir gün seçin.')}</Alert>}
      {inRange && !shut && (
        <Box role="group" aria-label={t('Boş saatler')}>
          <Typography variant="subtitle2" gutterBottom>{t('Boş saatler')} · {fmtLongDay(noon(day))}</Typography>
          {slots.isError ? <Alert severity="error" action={<Button color="inherit" size="small" onClick={() => slots.refetch()}>{t('Yeniden dene')}</Button>}>{errorText(slots.error)}</Alert>
            : slots.isPending || slots.isPlaceholderData ? <Loading />
              : !times.length ? <Alert severity="info">{t('Bu gün {n} kişilik boş saat yok. Başka bir gün ya da kişi sayısı deneyin.', { n: party })}</Alert>
                : (
                  <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(84px, 1fr))', gap: 1 }}>
                    {times.map((x) => <Button key={x} type="button" disabled={disabled} variant={x === time ? 'contained' : 'outlined'} aria-pressed={x === time} onClick={() => setPicked(x)} sx={{ minHeight: 44 }}>{x}</Button>)}
                  </Box>
                )}
        </Box>
      )}
    </>
  );
  return { party, day, time, fields, refetch: slots.refetch };
}

function RequestForm({ token, page }: { token: string; page: Page }) {
  const { api } = useSession();
  const go = useNavigate();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [note, setNote] = useState('');
  const safe = useSafePost();
  const path = BASE + encodeURIComponent(token);
  const picker = useSlotPicker(path, page);
  const { party, day, time } = picker;
  const send = useMutation({
    mutationFn: () => safe.post<Request>({ post: <T,>(p: string, b?: unknown) => api.post<T>(p, b, PUBLIC) } as Pick<typeof api, 'post'>, path, { day, time, partySize: party, name: name.trim(), phone: phone.trim(), ...(page.acceptsEmail && email.trim() ? { email: email.trim() } : {}), ...(note.trim() ? { note: note.trim() } : {}) }),
    onSuccess: (r) => go(`/rezervasyon/istek/${encodeURIComponent(r.ref)}`, { replace: true }),
    // Saat bu arada dolduysa liste tazelenir.
    onError: (e) => { if (e instanceof ApiError && e.status === 409) void picker.refetch(); },
  });
  const uncertain = send.isError && safe.uncertain();
  const ready = !!time && name.trim().length > 1 && phone.replace(/\D/g, '').length >= 10 && (!email.trim() || EMAIL.test(email.trim()));
  return (
    <Stack spacing={2} component="form" onSubmit={(e) => { e.preventDefault(); if (ready || uncertain) send.mutate(); }}>
      {page.note && <Alert severity="info">{page.note}</Alert>}
      {picker.fields(uncertain)}
      <TextField label={t('Adınız soyadınız')} value={name} disabled={uncertain} onChange={(e) => setName(e.target.value)} autoComplete="name" required slotProps={{ htmlInput: { maxLength: 60 } }} />
      <TextField label={t('Cep telefonunuz')} type="tel" value={phone} disabled={uncertain} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" required slotProps={{ htmlInput: { maxLength: 20 } }} />
      {page.acceptsEmail && (
        <TextField label={t('E-postanız (isteğe bağlı)')} type="email" value={email} disabled={uncertain} onChange={(e) => setEmail(e.target.value)} autoComplete="email"
          helperText={t('Onayı, değişiklikleri ve bir gün önce hatırlatmayı buraya göndeririz. Ziyaretten bir gün sonra silinir.')} slotProps={{ htmlInput: { maxLength: 120 } }} />
      )}
      <TextField label={t('Notunuz (isteğe bağlı)')} value={note} disabled={uncertain} onChange={(e) => setNote(e.target.value)} multiline minRows={2} slotProps={{ htmlInput: { maxLength: 300 } }} />
      <Typography variant="body2" color="text.secondary">{t('Adınız ve telefonunuz bu rezervasyon için {isletme} işletmesine iletilir. Silinmesini işletmeden isteyebilirsiniz.', { isletme: page.businessName })}</Typography>
      {send.error && !uncertain && <Alert severity="error">{errorText(send.error)}</Alert>}
      {uncertain && <Alert severity="warning">{t('Yanıt gelmedi, istek ulaşmış olabilir. Yeniden gönderin; ikinci kayıt açılmaz.')}</Alert>}
      <Button type="submit" variant="contained" size="large" disabled={!(ready || uncertain) || send.isPending}>{uncertain ? t('Yeniden gönder') : t('Rezervasyon iste')}</Button>
    </Stack>
  );
}

export function RezervasyonPage() {
  const { token = '' } = useParams();
  const { api } = useSession();
  const q = useQuery({ queryKey: ['public-rezervasyon', token], queryFn: () => api.get<Page>(BASE + encodeURIComponent(token), PUBLIC), retry: false });
  return (
    <AuthShell title={t('Rezervasyon')} subtitle={q.data ? placeOf(q.data) : undefined} wide>
      {q.isPending && <Loading />}
      {q.error && <Alert severity="error">{errorText(q.error)}</Alert>}
      {q.data && (
        <Stack spacing={2}>
          {(q.data.address || q.data.phone) && (
            <Box>
              {q.data.address && <Typography variant="body2" color="text.secondary">{q.data.address}</Typography>}
              {q.data.phone && <Call phone={q.data.phone} />}
            </Box>
          )}
          <RequestForm token={token} page={q.data} />
        </Stack>
      )}
    </AuthShell>
  );
}

/** Misafir gününü, saatini ya da kişi sayısını değiştirir. Aynı saatte daha az kişi dışında yeni hâli yeniden onay bekler. */
function ChangeForm({ path, request, onDone, onCancel, onFixed }: { path: string; request: Request; onDone(r: Request): void; onCancel(): void; /** Kayıt bu arada kapandı ya da değişmez oldu. */ onFixed(e: ApiError): void }) {
  const { api } = useSession();
  const page = useQuery({ queryKey: ['public-rezervasyon', request.page], queryFn: () => api.get<Page>(BASE + encodeURIComponent(request.page!), PUBLIC), retry: false });
  if (page.isPending) return <Loading />;
  if (!page.data) return <Alert severity="error" action={<Button color="inherit" size="small" onClick={onCancel}>{t('Vazgeç')}</Button>}>{errorText(page.error)}</Alert>;
  // İşletme sınırın üstüne çıkarmış: form açılsa sayı habersiz düşerdi.
  if (request.partySize > page.data.maxParty) return <Alert severity="info" action={<Button color="inherit" size="small" onClick={onCancel}>{t('Vazgeç')}</Button>}>{t('Bu kalabalıktaki rezervasyon buradan değiştirilemez. Lütfen işletmeyi arayın.')}</Alert>;
  return <ChangeFields path={path} page={page.data} request={request} onDone={onDone} onCancel={onCancel} onFixed={onFixed} />;
}
function ChangeFields({ path, page, request, onDone, onCancel, onFixed }: { path: string; page: Page; request: Request; onDone(r: Request): void; onCancel(): void; onFixed(e: ApiError): void }) {
  const { api } = useSession();
  const { party, day, time, fields, refetch } = useSlotPicker(path, page, request);
  const save = useMutation({
    mutationFn: () => api.post<Request>(`${path}/change`, { day, time, partySize: party }, PUBLIC),
    onSuccess: onDone,
    onError: (e) => { if (e instanceof ApiError && e.code === 'RESERVATION_STATE') onFixed(e); else if (e instanceof ApiError && e.status === 409) void refetch(); },
  });
  const sameTime = day === request.day && time === request.time;
  const same = sameTime && party === request.partySize;
  return (
    <Stack component="form" spacing={2} aria-labelledby="rez-degistir" onSubmit={(e) => { e.preventDefault(); if (time && !same) save.mutate(); }}>
      <Typography id="rez-degistir" variant="subtitle1" component="h2">{t('Rezervasyonu değiştir')}</Typography>
      {fields(save.isPending)}
      {request.status === 'CONFIRMED' && !!time && !same && !(sameTime && party < request.partySize) && <Alert severity="warning">{t('Yeni saat işletmenin onayına gider ve şimdiki onayınız kalkar.')}</Alert>}
      {save.error && <Alert severity="error">{errorText(save.error)}</Alert>}
      <Stack direction="row" spacing={1}>
        <Button type="submit" variant="contained" disabled={!time || same || save.isPending}>{t('Değişikliği gönder')}</Button>
        <Button disabled={save.isPending} onClick={onCancel}>{t('Vazgeç')}</Button>
      </Stack>
    </Stack>
  );
}

function ReviewForm({ path, onDone }: { path: string; onDone(r: Request): void }) {
  const { api } = useSession();
  const [stars, setStars] = useState<number | null>(null);
  const [comment, setComment] = useState('');
  const send = useMutation({ mutationFn: () => api.post<Request>(`${path}/review`, { stars, ...(comment.trim() ? { comment: comment.trim() } : {}) }, PUBLIC), onSuccess: onDone });
  return (
    <Stack component="form" spacing={1.5} aria-labelledby="rez-yorum" onSubmit={(e) => { e.preventDefault(); if (stars) send.mutate(); }}>
      <Typography id="rez-yorum" variant="subtitle1" component="h2">{t('Ziyaretiniz nasıldı?')}</Typography>
      <Rating name="rez-puan" size="large" value={stars} disabled={send.isPending} onChange={(_, v) => setStars(v)} getLabelText={(n) => t('{n} yıldız', { n })} sx={{ alignSelf: 'flex-start' }} />
      <TextField label={t('Yorumunuz (isteğe bağlı)')} value={comment} disabled={send.isPending} onChange={(e) => setComment(e.target.value)} multiline minRows={2} slotProps={{ htmlInput: { maxLength: 500 } }} />
      <Typography variant="body2" color="text.secondary">{t('Yorumunuzu yalnız işletme görür. Bir kez gönderilir, sonra değiştirilemez.')}</Typography>
      {send.error && <Alert severity="error">{errorText(send.error)}</Alert>}
      <Button type="submit" variant="contained" disabled={!stars || send.isPending} sx={{ alignSelf: 'flex-start' }}>{t('Yorumu gönder')}</Button>
    </Stack>
  );
}

/** Misafir yemeğini önceden seçer; seçtikleri oturunca sipariş edilir. */
function PreorderBox({ path, reference, items, onDone }: { path: string; reference: string; items: PreorderItem[]; onDone(r: Request): void }) {
  const { api } = useSession();
  const clear = useMutation({ mutationFn: () => api.post<Request>(`${path}/on-siparis`, { lines: [] }, PUBLIC), onSuccess: onDone });
  return (
    <Stack spacing={1} component="section" aria-labelledby="rez-yemek">
      <Typography id="rez-yemek" variant="subtitle1" component="h2">{items.length ? t('Önceden seçtikleriniz') : t('Yemeğinizi önceden seçin')}</Typography>
      {items.length ? items.map((x, i) => <Typography key={i} variant="body2" sx={{ overflowWrap: 'anywhere' }}>{preorderLine(x)}</Typography>) : null}
      <Typography variant="body2" color="text.secondary">{items.length ? t('Masaya oturunca sipariş edilir. O zamana kadar değiştirebilirsiniz.') : t('İsterseniz menüden şimdi seçin, masaya oturunca sipariş edilsin.')}</Typography>
      {clear.error && <Alert severity="error">{errorText(clear.error)}</Alert>}
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
        <Button component={Link} to={`/rezervasyon/istek/${encodeURIComponent(reference)}/yemek`} variant="outlined">{items.length ? t('Yemekleri değiştir') : t('Menüden seç')}</Button>
        {items.length > 0 && <Button disabled={clear.isPending} onClick={() => clear.mutate()}>{t('Seçimi sil')}</Button>}
      </Stack>
    </Stack>
  );
}

export function RezervasyonIstekPage() {
  const { reference = '' } = useParams();
  const { api } = useSession();
  const cache = useQueryClient();
  const [asking, setAsking] = useState(false);
  const [changing, setChanging] = useState(false);
  const [fixed, setFixed] = useState<ApiError>();
  const key = ['public-rezervasyon-istek', reference];
  const path = `${BASE}istek/${encodeURIComponent(reference)}`;
  // İşletme onaylayınca misafir sayfayı yenilemeden görür.
  const q = useQuery({ queryKey: key, queryFn: () => api.get<Request>(path, PUBLIC), retry: false, refetchInterval: (x) => (!x.state.data?.canCancel ? false : x.state.data.queue || x.state.data.tablePending ? 15_000 : 30_000), refetchOnWindowFocus: 'always' });
  const cancel = useMutation({ mutationFn: () => api.post<Request>(`${path}/cancel`, {}, PUBLIC), onSuccess: (r) => { cache.setQueryData(key, r); setAsking(false); } });
  const r = q.data;
  const line = !!(r?.queue || r?.tableReady || r?.tablePending);
  const status = r?.tableReady ? { severity: 'success' as const, text: t('Masanız hazır: {masa}. Sizi bekliyoruz.', { masa: r.tableReady.name }) }
    : r?.tablePending ? { severity: 'info' as const, text: t('Masanız hazırlanıyor. Hazır olunca burada görürsünüz.') }
    : r?.queue ? { severity: 'info' as const, text: r.queue.ahead ? t('Önünüzde {n} misafir var. Masanız hazır olunca burada görürsünüz.', { n: r.queue.ahead }) : t('Sıradaki misafir sizsiniz. Masanız hazır olunca burada görürsünüz.') }
    : r && {
    PENDING: { severity: 'info' as const, text: t('İsteğiniz işletmeye ulaştı, onay bekliyor. Onaylanınca bu sayfada görürsünüz.') },
    CONFIRMED: { severity: 'success' as const, text: t('Rezervasyonunuz onaylandı. Sizi bekliyoruz.') },
    SEATED: { severity: 'success' as const, text: t('Hoş geldiniz, afiyet olsun.') },
    CANCELLED: { severity: 'warning' as const, text: t('Rezervasyon iptal edildi.') },
    REJECTED: { severity: 'warning' as const, text: t('İşletme bu saat için rezervasyon alamadı.') },
    CLOSED: { severity: 'info' as const, text: t('Bu rezervasyon kapandı.') },
  }[r.status];
  return (
    <AuthShell title={line ? t('Sıranız') : t('Rezervasyonunuz')} subtitle={r ? placeOf(r) : undefined} wide>
      {q.isPending && <Loading />}
      {q.error && !r && <Alert severity="error">{errorText(q.error)}</Alert>}
      {r && status && (
        <Stack spacing={2}>
          <Typography variant="h6" component="p">{!line && `${fmtLongDay(noon(r.day))} · ${r.time} · `}{t('{n} kişi', { n: r.partySize })}</Typography>
          <Alert severity={status.severity} role="status">{status.text}</Alert>
          {r.emailUpdates && r.canCancel && <Typography variant="body2" color="text.secondary">{t('Bu rezervasyonun haberleri e-postanıza da gelir.')}</Typography>}
          {r.status === 'CONFIRMED' && r.canCancel && !line && r.emailUpdates !== undefined && <Button href={`${API_BASE}${path}/takvim.ics`} variant="outlined" sx={{ alignSelf: 'flex-start' }}>{t('Takvime ekle')}</Button>}
          {r.phone && <Call phone={r.phone} />}
          {r.preorder && !changing && <PreorderBox path={path} reference={reference} items={r.preorder} onDone={(x) => cache.setQueryData(key, x)} />}
          {r.canChange && r.page && (changing
            ? <ChangeForm path={path} request={r} onDone={(x) => { cache.setQueryData(key, x); setChanging(false); }} onCancel={() => setChanging(false)}
              onFixed={(e) => { setFixed(e); setChanging(false); void q.refetch(); }} />
            : <Button variant="outlined" sx={{ alignSelf: 'flex-start' }} onClick={() => { setAsking(false); setFixed(undefined); setChanging(true); }}>{t('Günü, saati ya da kişi sayısını değiştir')}</Button>)}
          {r.canReview && <ReviewForm path={path} onDone={(x) => cache.setQueryData(key, x)} />}
          {r.review && (
            <Box>
              <Alert severity="success" role="status">{t('Teşekkürler, yorumunuz işletmeye ulaştı.')}</Alert>
              <Rating value={r.review.stars} readOnly sx={{ mt: 1.5 }} />
              {r.review.comment && <Typography sx={{ overflowWrap: 'anywhere', whiteSpace: 'pre-line' }}>{r.review.comment}</Typography>}
            </Box>
          )}
          {r.canCancel && <Typography variant="body2" color="text.secondary">{line ? t('Bu sayfayı açık tutun; kendiliğinden yenilenir. Yanlışlıkla kapatırsanız aynı bağlantıdan yeniden açın.') : r.canChange ? t('Bu sayfanın adresini saklayın; rezervasyonunuzu buradan izler, değiştirir ya da iptal edersiniz.') : t('Bu sayfanın adresini saklayın; rezervasyonunuzu buradan izler ya da iptal edersiniz.')}</Typography>}
          {fixed && r.canCancel && <Alert severity="error">{errorText(fixed)}</Alert>}
          {cancel.error && <Alert severity="error">{errorText(cancel.error)}</Alert>}
          {r.canCancel && !asking && !changing && <Button color="error" sx={{ alignSelf: 'flex-start' }} onClick={() => setAsking(true)}>{line ? t('Sıradan çık') : t('Rezervasyonu iptal et')}</Button>}
          {r.canCancel && asking && !changing && (
            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center" role="group" aria-label={line ? t('Sıradan çıkmak istiyor musunuz?') : t('Rezervasyon iptal edilsin mi?')}>
              <Typography>{line ? t('Sıradan çıkmak istiyor musunuz?') : t('Rezervasyon iptal edilsin mi?')}</Typography>
              <Button color="error" variant="contained" disabled={cancel.isPending} onClick={() => cancel.mutate()}>{line ? t('Evet, sıradan çık') : t('Evet, iptal et')}</Button>
              <Button disabled={cancel.isPending} onClick={() => setAsking(false)}>{line ? t('Sırada kal') : t('Vazgeç')}</Button>
            </Stack>
          )}
        </Stack>
      )}
    </AuthShell>
  );
}
