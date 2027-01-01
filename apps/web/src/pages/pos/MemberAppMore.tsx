/** Müşteri uygulamasının tanıtımı, "Nasıl kullanılır" rehberleri, yazıları, kuponları ve öneri kutusu (docs/sozlesme/uygulama-icerigi.md, uygulama-kuponlari.md). */
import { Alert, Box, Button, Chip, Container, Dialog, DialogActions, DialogContent, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useRef, useState } from 'react';
import HelpOutlineIcon from '@mui/icons-material/HelpOutline';

import { ApiError } from '../../api/client';
import { ArticleVideo } from '../../components/ArticleVideo';
import { Barcode128 } from '../../components/Barcode128';
import { ErrorAlert, Loading } from '../../components/common';
import { SectionCard } from '../../components/ui';
import { dateFormat, t, tx } from '../../i18n';
import { fmtDate, fmtDateTime } from '../../lib/format';
import { cleanHtml } from '../../lib/richText';
import { useSession } from '../../lib/session';
import { useBranchList } from './MemberAppLocation';

const touch = { minHeight: 44 };

export interface IntroItem { id: string; title: string; body: string | null; imageUrl: string; linkUrl: string | null; updatedAt: string }

/** Girişten önce bir kez gösterilen görseller. */
export function Intro({ business, items, onDone }: { business: string; items: IntroItem[]; onDone(): void }) {
  const [i, setI] = useState(0);
  const cur = items[i]!;
  const last = i === items.length - 1;
  return (
    <Container component="main" maxWidth="sm" sx={{ minHeight: '100dvh', display: 'flex', flexDirection: 'column', py: 2 }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
        <Typography fontWeight={600} noWrap>{business}</Typography>
        <Button sx={touch} onClick={onDone}>{t('Geç|tanıtım')}</Button>
      </Stack>
      <Box aria-live="polite" sx={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 2, py: 2 }}>
        <Box component="img" src={cur.imageUrl} alt="" sx={{ width: '100%', maxHeight: '55dvh', objectFit: 'contain', borderRadius: 2 }} />
        <Typography variant="h5" component="h1" fontWeight={700} sx={{ overflowWrap: 'anywhere' }}>{cur.title}</Typography>
        {cur.body && <Typography color="text.secondary" sx={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{cur.body}</Typography>}
        {cur.linkUrl && <Button href={cur.linkUrl} sx={{ ...touch, alignSelf: 'flex-start' }}>{t('İncele')}</Button>}
      </Box>
      <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={2}>
        <Typography variant="body2" color="text.secondary">{`${i + 1} / ${items.length}`}</Typography>
        <Stack direction="row" spacing={1}>
          {i > 0 && <Button sx={touch} onClick={() => setI(i - 1)}>{t('Geri')}</Button>}
          <Button variant="contained" sx={touch} onClick={() => (last ? onDone() : setI(i + 1))}>{last ? t('Başla') : t('İleri')}</Button>
        </Stack>
      </Stack>
    </Container>
  );
}

export interface Guide { id: string; title: string; summary: string | null; imageUrl: string | null; video?: boolean }
/** İlk bakışta gösterilen rehber. */
const FIRST_GUIDES = 4;

/** İşletmenin yazdığı "Nasıl kullanılır" rehberleri; yoksa görünmez. */
export function GuidesCard({ token, items }: { token: string; items: Guide[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  if (!items.length) return null;
  return (
    <SectionCard title={t('Nasıl kullanılır')}>
      <Stack role="list" aria-label={t('Nasıl kullanılır')}>
        {(all ? items : items.slice(0, FIRST_GUIDES)).map((g) => (
          <Box key={g.id} role="listitem">
            <Button color="inherit" onClick={() => setOpen(g.id)} sx={{ width: '100%', textAlign: 'start', justifyContent: 'flex-start', gap: 1.5, p: 1, minHeight: 48 }}>
              {g.imageUrl ? <Box component="img" src={g.imageUrl} alt="" loading="lazy" sx={{ width: 48, height: 48, borderRadius: 1, objectFit: 'cover', flexShrink: 0 }} /> : <HelpOutlineIcon color="primary" />}
              <Box sx={{ minWidth: 0 }}>
                <Typography fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>{g.title}</Typography>
                {(g.summary || g.video) && <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{[g.summary, g.video && t('Video')].filter(Boolean).join(' · ')}</Typography>}
              </Box>
            </Button>
          </Box>
        ))}
      </Stack>
      {items.length > FIRST_GUIDES && <Button sx={touch} aria-expanded={all} onClick={() => setAll(!all)}>{all ? t('Daha az göster') : t('Tümünü göster ({n})', { n: items.length })}</Button>}
      {open && <ArticleDialog token={token} id={open} dated={false} onClose={() => setOpen(null)} />}
    </SectionCard>
  );
}

interface Article { id: string; title: string; summary: string | null; imageUrl: string | null; video?: boolean; publishedAt: string; updatedAt: string }

export function ArticlesCard({ token }: { token: string }) {
  const { api } = useSession();
  const init = { account: false, headers: { 'x-app-token': token } };
  const [open, setOpen] = useState<string | null>(null);
  const q = useInfiniteQuery({
    queryKey: ['uye-yazilar', token],
    retry: false,
    initialPageParam: 1,
    queryFn: ({ pageParam }) => api.get<{ items: Article[]; total: number; page: number; pageSize: number }>(`/mobile-app/articles?page=${pageParam}&pageSize=5`, init),
    getNextPageParam: (p) => (p.page * p.pageSize < p.total ? p.page + 1 : undefined),
  });
  // Yazılar ikinci plandadır: okunamazsa kart hiç çıkmaz. Sayfa okunurken yeni yazı girerse aynısı iki kez gelebilir.
  const items = [...new Map((q.data?.pages ?? []).flatMap((p) => p.items).map((a) => [a.id, a])).values()];
  if (!items.length) return null;
  return (
    <SectionCard title={t('Yazılar')}>
      <Stack spacing={1} role="list" aria-label={t('Yazılar')}>
        {items.map((a) => (
          <Box key={a.id} role="listitem">
            <Button color="inherit" onClick={() => setOpen(a.id)} sx={{ width: '100%', textAlign: 'start', justifyContent: 'flex-start', gap: 1.5, p: 1, minHeight: 44 }}>
              {a.imageUrl && <Box component="img" src={a.imageUrl} alt="" loading="lazy" sx={{ width: 72, height: 72, borderRadius: 1, objectFit: 'cover', flexShrink: 0 }} />}
              <Box sx={{ minWidth: 0 }}>
                <Typography fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>{a.title}</Typography>
                {a.summary && <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{a.summary}</Typography>}
                <Typography variant="caption" color="text.secondary">{fmtDate(a.publishedAt)}{a.video && ' · ' + t('Video')}</Typography>
              </Box>
            </Button>
          </Box>
        ))}
      </Stack>
      {q.hasNextPage && <Button sx={{ ...touch, mt: 1 }} disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>{t('Daha fazla göster')}</Button>}
      {open && <ArticleDialog token={token} id={open} onClose={() => setOpen(null)} />}
    </SectionCard>
  );
}

function ArticleDialog({ token, id, dated = true, onClose }: { token: string; id: string; dated?: boolean; onClose(): void }) {
  const { api } = useSession();
  const q = useQuery({ queryKey: ['uye-yazi', token, id], retry: false, queryFn: () => api.get<Article & { html: string; videoUrl?: string | null }>(`/mobile-app/articles/${id}`, { account: false, headers: { 'x-app-token': token } }) });
  const html = useMemo(() => cleanHtml(q.data?.html ?? ''), [q.data?.html]);
  return (
    <Dialog open fullScreen onClose={onClose} slotProps={{ paper: { 'aria-label': q.data?.title ?? t('Yazı') } }}>
      <DialogContent>
        <Container maxWidth="sm" disableGutters>
          {q.isPending && <Loading />}
          <ErrorAlert error={q.error} />
          {q.data && (
            <Stack spacing={1.5}>
              {q.data.videoUrl ? <ArticleVideo src={q.data.videoUrl} poster={q.data.imageUrl} title={q.data.title} broken={t('Video bu telefonda açılamadı.')} /> : q.data.imageUrl && <Box component="img" src={q.data.imageUrl} alt="" sx={{ width: '100%', maxHeight: '45dvh', objectFit: 'cover', borderRadius: 2 }} />}
              <Typography variant="h5" component="h1" fontWeight={700} sx={{ overflowWrap: 'anywhere' }}>{q.data.title}</Typography>
              {dated && <Typography variant="caption" color="text.secondary">{fmtDate(q.data.publishedAt)}</Typography>}
              <Box sx={{ overflowWrap: 'anywhere', lineHeight: 1.6, '& a': { color: 'primary.main', textDecoration: 'underline' }, '& h2': { fontSize: 20 }, '& h3': { fontSize: 17 }, '& blockquote': { bgcolor: 'action.hover', borderRadius: 1, px: 1.5, py: 1, mx: 0 } }} dangerouslySetInnerHTML={{ __html: html }} />
            </Stack>
          )}
        </Container>
      </DialogContent>
      <DialogActions><Button variant="contained" sx={touch} onClick={onClose}>{t('Kapat')}</Button></DialogActions>
    </Dialog>
  );
}

interface Coupon {
  id: string; code: string; name: string; description: string | null; freeItem: boolean; status: 'AVAILABLE' | 'RESERVED' | 'USED' | 'CANCELLED' | 'EXPIRED';
  startsAt: string | null; endsAt: string | null; weekdays: number[]; dailyStart: string | null; dailyEnd: string | null; branches: string[]; claimedAt: string;
}
const COUPON_STATUS: Record<Coupon['status'], string> = { AVAILABLE: tx('Kullanılabilir'), RESERVED: tx('Şu anda bir adisyonda'), USED: tx('Kullanıldı'), CANCELLED: tx('İptal edildi'), EXPIRED: tx('Süresi doldu') };

/** Kodun geçtiği gün, saat, tarih ve şubeler; koşul yoksa boş. */
function couponTerms(c: Coupon) {
  // 1 Ocak 2024 pazartesidir: gün adları dilin kendi kısaltmasıyla gelir.
  const day = (n: number) => dateFormat({ weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, n)));
  return [
    c.startsAt && new Date(c.startsAt).getTime() > Date.now() && t('{tarih} tarihinden itibaren', { tarih: fmtDateTime(c.startsAt) }),
    c.endsAt && t('{tarih} tarihine kadar', { tarih: fmtDateTime(c.endsAt) }),
    c.weekdays.length > 0 && c.weekdays.length < 7 && [...c.weekdays].sort((a, b) => a - b).map(day).join(', '),
    c.dailyStart && c.dailyEnd && `${c.dailyStart}–${c.dailyEnd}`,
    c.branches.length > 0 && c.branches.join(', '),
  ].filter(Boolean).join(' · ');
}

export function CouponsCard({ session }: { session: string }) {
  const { api } = useSession();
  const qc = useQueryClient();
  const init = { account: false, headers: { 'x-member-session': session } };
  const [code, setCode] = useState('');
  const [bars, setBars] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['uye-kuponlar', session], retry: false, queryFn: () => api.get<{ items: Coupon[] }>('/mobile-app/coupons', init) });
  const add = useMutation({
    mutationFn: () => api.post<{ coupon: Coupon; duplicate?: boolean }>('/mobile-app/coupons', { code: code.trim() }, init),
    onSuccess: () => { setCode(''); void qc.invalidateQueries({ queryKey: ['uye-kuponlar'] }); },
  });
  const items = q.data?.items ?? [];
  return (
    <SectionCard title={t('Kuponlarım')} subtitle={t('Fişte ya da mesajda gelen kodu ekleyin, kasada gösterip kullanın.')}>
      <Stack spacing={2}>
        <Stack component="form" direction="row" spacing={1} alignItems="flex-start" onSubmit={(e) => { e.preventDefault(); if (code.trim() && !add.isPending) add.mutate(); }}>
          <TextField fullWidth label={t('Kupon kodu')} value={code} onChange={(e) => { setCode(e.target.value); add.reset(); }} slotProps={{ htmlInput: { maxLength: 40, autoCapitalize: 'characters', autoComplete: 'off', dir: 'ltr' } }} />
          <Button type="submit" variant="contained" sx={{ minHeight: 56 }} disabled={!code.trim() || add.isPending}>{t('Ekle')}</Button>
        </Stack>
        {add.isSuccess && <Alert severity="success">{add.data.duplicate ? t('Bu kod zaten kuponlarınızda.') : t('Kupon eklendi.')}</Alert>}
        <ErrorAlert error={add.error} />
        {q.isPending ? <Loading /> : <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />}
        {q.data && !items.length && <Typography variant="body2" color="text.secondary">{t('Henüz kuponunuz yok.')}</Typography>}
        <Stack spacing={2} role="list" aria-label={t('Kuponlarım')}>
          {items.map((c) => {
            const live = c.status === 'AVAILABLE' || c.status === 'RESERVED';
            const terms = couponTerms(c);
            return (
              <Box key={c.id} role="listitem" sx={{ opacity: live ? 1 : 0.7 }}>
                <Stack direction="row" spacing={1} justifyContent="space-between" alignItems="flex-start">
                  <Typography fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>{c.name}</Typography>
                  <Chip size="small" color={c.status === 'AVAILABLE' ? 'success' : 'default'} label={t(COUPON_STATUS[c.status] ?? c.status)} />
                </Stack>
                {c.description && <Typography variant="body2">{c.description}</Typography>}
                {terms && <Typography variant="caption" color="text.secondary" display="block">{terms}</Typography>}
                {live && (
                  <>
                    <Typography variant="h5" component="p" dir="ltr" sx={{ letterSpacing: 2, my: 1, textAlign: 'center' }}>{c.code}</Typography>
                    {bars === c.id ? <Barcode128 value={c.code} label={t('Kupon barkodu {kod}', { kod: c.code })} /> : <Button sx={touch} aria-label={t('{ad}: barkodu göster', { ad: c.name })} onClick={() => setBars(c.id)}>{t('Barkodu göster')}</Button>}
                  </>
                )}
              </Box>
            );
          })}
        </Stack>
      </Stack>
    </SectionCard>
  );
}

interface Suggestion { id: string; message: string; createdAt: string; branchName: string | null; replies: { text: string; createdAt: string }[] }

export function SuggestionBox({ token, session }: { token: string; session: string }) {
  const { api } = useSession();
  const qc = useQueryClient();
  const init = { account: false, headers: { 'x-member-session': session } };
  const branches = useBranchList(token).data?.items ?? [];
  const [message, setMessage] = useState('');
  const [branchId, setBranchId] = useState('');
  // Aynı metnin yinelemesi aynı kimlikle gider: yanıtı kaybolan öneri iki kez kaydedilmez.
  const request = useRef(crypto.randomUUID());
  const q = useQuery({ queryKey: ['uye-oneriler', session], retry: false, queryFn: () => api.get<{ items: Suggestion[] }>('/mobile-app/suggestions', init) });
  const send = useMutation({
    mutationFn: () => api.post('/mobile-app/suggestions', { message: message.trim(), ...(branchId ? { branchId } : {}), clientRequestId: request.current }, init),
    onSuccess: () => { setMessage(''); request.current = crypto.randomUUID(); void qc.invalidateQueries({ queryKey: ['uye-oneriler'] }); },
  });
  const off = send.error instanceof ApiError && send.error.code === 'SUGGESTIONS_OFF';
  return (
    <SectionCard title={t('Öneri gönder')} subtitle={t('Önerinizi ya da şikâyetinizi yazın; yanıt burada görünür.')}>
      <Stack spacing={2}>
        {!off && (
          <>
            {branches.length > 1 && (
              <TextField select label={t('Şube (isteğe bağlı)')} value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                <MenuItem value="">{t('Genel')}</MenuItem>
                {branches.map((b) => <MenuItem key={b.id} value={b.id}>{b.name}</MenuItem>)}
              </TextField>
            )}
            <TextField multiline minRows={3} label={t('Mesajınız')} value={message} onChange={(e) => { setMessage(e.target.value); request.current = crypto.randomUUID(); if (!send.isPending) send.reset(); }} disabled={send.isPending} slotProps={{ htmlInput: { maxLength: 1000 } }} />
          </>
        )}
        {send.isSuccess && <Alert severity="success">{t('Öneriniz iletildi. Teşekkürler.')}</Alert>}
        <ErrorAlert error={send.error} />
        {!off && <Button variant="contained" sx={touch} disabled={message.trim().length < 5 || send.isPending} onClick={() => send.mutate()}>{t('Gönder')}</Button>}
        {!!q.data?.items.length && (
          <Stack spacing={2} role="list" aria-label={t('Önerilerim')}>
            <Typography variant="subtitle2" component="h3">{t('Önerilerim')}</Typography>
            {q.data.items.map((s) => (
              <Box key={s.id} role="listitem">
                <Typography variant="body2" sx={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{s.message}</Typography>
                <Typography variant="caption" color="text.secondary">{[fmtDateTime(s.createdAt), s.branchName].filter(Boolean).join(' · ')}</Typography>
                {s.replies.map((r, i) => (
                  <Box key={i} sx={{ mt: 1, px: 1.5, py: 1, borderRadius: 1, bgcolor: 'action.hover' }}>
                    <Typography variant="caption" color="text.secondary">{t('İşletmenin yanıtı')} · {fmtDateTime(r.createdAt)}</Typography>
                    <Typography variant="body2" sx={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{r.text}</Typography>
                  </Box>
                ))}
              </Box>
            ))}
          </Stack>
        )}
      </Stack>
    </SectionCard>
  );
}
