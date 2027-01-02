import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Checkbox,
  Chip,
  Divider,
  FormControlLabel,
  FormGroup,
  Grid,
  Radio,
  RadioGroup,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { FormEvent, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import type { AccountModule, BillingOverview, BillingPeriod, BillingProfile, Payment, Quote } from '../../api/types';
import { ConfirmDialog, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { Meter } from '../../components/ui';
import { isStandardModule, MODULE_LABEL, type ModuleKey } from '../../lib/modules';
import { readPlanIntent, savePlanIntent } from '../../lib/planIntent';
import { useAccountMutation, useModules } from '../../lib/queries';
import { useSession } from '../../lib/session';
import { branchUsageText, paymentsSummary, periodProgress, periodText } from './billingInsights';
import { NextInvoiceCard } from './NextInvoiceCard';
import { currentLocale, numberFormat, t, t as translate, tx, withSign } from '../../i18n';
import { fmtNumber } from '../../lib/format';

const money = { format: (n: number) => numberFormat({ style: 'currency', currency: 'TRY' }).format(n) };
export const tl = (kurus: number) => money.format(kurus / 100);
/** "12/2030". */
const monthYear = (iso: string) =>
  new Date(iso).toLocaleDateString(currentLocale(), { timeZone: 'Europe/Istanbul', month: '2-digit', year: 'numeric' }).replace('.', '/');

/** Kartın süresi 30 gün içinde mi doluyor. */
const cardExpiresSoon = (iso: string) => {
  const left = new Date(iso).getTime() - Date.now();
  return left > 0 && left <= 30 * 86_400_000;
};

/** Ödemeler tablosundaki fatura sütunu. */
function invoiceText(p: Payment): string {
  const i = p.invoice;
  if (!i) return '–';
  if (i.status === 'ISSUED' && i.number) return `${i.documentType === 'E_FATURA' ? 'e-Fatura' : t('e-Arşiv')} ${i.number}`;
  return t('Hazırlanıyor');
}

const day = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString(currentLocale(), { day: 'numeric', month: 'long', year: 'numeric' }) : '');

const PERIOD_LABEL: Record<BillingPeriod, string> = { MONTHLY: tx('Aylık'), YEARLY: tx('Yıllık') };
const KIND_LABEL: Record<Payment['kind'], string> = { NEW: tx('Abonelik'), RENEWAL: tx('Yenileme'), UPGRADE: tx('Abonelik farkı'), CARD_UPDATE: tx('Kart doğrulama'), AI_CREDITS: tx('Yapay zekâ kredisi') };

const moduleName = (key: string, list?: AccountModule[]) => list?.find((m) => m.key === key)?.label ?? (MODULE_LABEL[key as ModuleKey] ? t(MODULE_LABEL[key as ModuleKey]) : key);

/** "Stok, Prim ve hedef" ya da "yalnızca standart abonelik". */
export function moduleList(keys: string[] | null | undefined, list?: AccountModule[]): string {
  return keys?.length ? keys.map((k) => moduleName(k, list)).join(', ') : t('Yalnızca standart abonelik');
}

/**
 * Modül seçimini bağımlılıklarla tutarlı tutar: bir modül eklenince ihtiyaç
 * duyduğu modüller de eklenir; çıkarılınca ona bağlı olanlar da çıkar.
 * Sonuç sunucunun sırasıyla (liste sırası) döner.
 */
export function toggleModule(selected: string[], key: string, on: boolean, list: Pick<AccountModule, 'key' | 'requires' | 'open' | 'purchased'>[]): string[] {
  const set = new Set(selected);
  if (on) {
    const add = (k: string) => {
      if (set.has(k)) return;
      set.add(k);
      for (const r of list.find((m) => m.key === k)?.requires ?? []) add(r);
    };
    add(key);
    if (list.some(m => set.has(m.key) && !selected.includes(m.key) && m.open === false && !m.purchased)) return selected;
  } else {
    const remove = (k: string) => {
      if (!set.delete(k)) return;
      for (const m of list) if (m.requires?.includes(k)) remove(m.key);
    };
    remove(key);
  }
  return list.map((m) => m.key).filter((k) => set.has(k));
}

const PAYMENT_STATUS: Record<Payment['status'], { label: string; color: 'default' | 'success' | 'error' }> = {
  PENDING: { label: tx('Bekliyor'), color: 'default' },
  SUCCEEDED: { label: tx('Ödendi'), color: 'success' },
  FAILED: { label: tx('Alınamadı'), color: 'error' },
};

function useOverview() {
  const { api, accountId } = useSession();
  return useQuery({ queryKey: ['billing', accountId], queryFn: () => api.get<BillingOverview>('/billing'), enabled: !!accountId });
}

function useQuote(branches: number, period: BillingPeriod, modules: string[] = [], enabled = true) {
  const { api } = useSession();
  const mods = modules.join(',');
  return useQuery({
    queryKey: ['quote', branches, period, mods],
    queryFn: () => api.get<Quote>(`/billing/quote?branches=${branches}&period=${period}${mods ? `&modules=${mods}` : ''}`, { account: false }),
    enabled: enabled && Number.isInteger(branches) && branches >= 1,
  });
}

/** Ödenmiş dönemi süren hesap. Dönemi bitip yalnız ücretsiz süreyle açık kalan hesap yeniden abone olur. */
const isPaid = (o: BillingOverview) => !!o.subscription && !o.subscription.ended && o.account.status === 'ACTIVE';

/** Standart aboneliğe tanımlı, süren ücretsiz sürenin sonu. */
function freeEnd(o: BillingOverview, wholeAccount = false, now = Date.now()): string | null {
  const ends = (o.freeGrants ?? []).filter((g) => !g.module && !(wholeAccount && g.branchName) && Date.parse(g.startsAt) <= now && Date.parse(g.endsAt) > now).map((g) => g.endsAt);
  return ends.length ? ends.reduce((a, b) => (Date.parse(a) > Date.parse(b) ? a : b)) : null;
}

/** Abonelikte seçilebilen, ayrıca ücretlenen modüller. */
const paidOnly = (list: AccountModule[] | undefined) => (list ?? []).filter((m) => !isStandardModule(m));

/** Abonelik ekranı. Yalnızca hesap sahibi görür (API de yalnızca sahibe açık). */
export function BillingPage() {
  const overview = useOverview();
  if (overview.isPending) return <Loading />;
  if (overview.isError) return <ErrorAlert error={overview.error} />;
  const o = overview.data;
  const paid = isPaid(o);

  return (
    <>
      <PageHeader title={t('Abonelik')} subtitle={t('Plan, şube sayısı, fatura bilgileri ve ödemeler. Bu sayfayı yalnızca hesap sahibi görür.')} />
      <PaymentReturnNotice />
      {o.provider.testMode && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {t('Test ödeme sistemi açık: gerçek kart istenmez ve para çekilmez.')}
        </Alert>
      )}
      {!o.provider.enabled && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {t('Ödeme altyapısı henüz bağlanmadı. Abonelik şimdilik başlatılamıyor.')}
        </Alert>
      )}
      <Grid container spacing={2}>
        <Grid size={{ xs: 12, md: 5 }} data-tour="c-abonelik-durum">
          <StatusCard o={o} />
        </Grid>
        <Grid size={{ xs: 12, md: 7 }} data-tour="c-abonelik-plan">{paid ? <ManageCard o={o} /> : <SubscribeCard key={o.account.id} o={o} />}</Grid>
        <Grid size={12} data-tour="c-abonelik-fatura">
          <ProfileCard profile={o.profile} />
        </Grid>
        <Grid size={12} data-tour="c-abonelik-odemeler">
          <PaymentsCard payments={o.payments} />
        </Grid>
      </Grid>
    </>
  );
}

/**
 * Ödeme sağlayıcısının sayfasından dönünce (`?odeme=...`) sonucu bildirir.
 * Sonuç sunucuda sağlayıcıya sorularak doğrulanmıştır; adres yalnızca mesajı seçer.
 */
export function returnMessage(result: string | null, kind: string | null): { severity: 'success' | 'error' | 'info'; text: string } | null {
  const card = kind === 'kart';
  switch (result) {
    case 'basarili':
      return { severity: 'success', text: card ? t('Kartınız değişti. Doğrulama için çekilen tutar iade edildi.') : t('Ödemeniz alındı. Aboneliğiniz başladı.') };
    case 'basarisiz':
      return { severity: 'error', text: card ? t('Kart değiştirilemedi. Ayrıntı aşağıdaki ödemeler listesinde.') : t('Ödeme alınamadı. Ayrıntı aşağıdaki ödemeler listesinde; tekrar deneyebilirsiniz.') };
    case 'bekliyor':
      return { severity: 'info', text: t('Ödemenin sonucu henüz kesinleşmedi. Birkaç dakika içinde bu sayfada görünür.') };
    case 'hata':
      return { severity: 'error', text: t('Ödemenin sonucu alınamadı. Kartınızdan para çekildiyse birkaç dakika içinde burada görünür; görünmezse destekle iletişime geçin.') };
    default:
      return null;
  }
}

function PaymentReturnNotice() {
  const [params, setParams] = useSearchParams();
  const [msg] = useState(() => returnMessage(params.get('odeme'), params.get('islem')));
  useEffect(() => {
    if (params.has('odeme')) setParams({}, { replace: true });
  }, [params, setParams]);
  if (!msg) return null;
  return (
    <Alert severity={msg.severity} sx={{ mb: 2 }}>
      {msg.text}
    </Alert>
  );
}

export function statusLine(o: BillingOverview): { label: string; color: 'default' | 'success' | 'warning' | 'error'; text: string } {
  const s = o.subscription;
  if (o.account.status === 'TRIAL') {
    return {
      label: t('Deneme'),
      color: 'default',
      text: s
        ? t('Ödemeniz alındı. Ücretli dönem {day} tarihinde, deneme bitince başlar.', { day: day(s.currentPeriodStart) })
        : t('Denemenin bitmesine {n} gün var ({tarih}).', { n: o.trialDaysLeft ?? 0, tarih: day(o.account.trialEndsAt) }),
    };
  }
  if (o.account.status === 'READ_ONLY') {
    const text =
      o.account.reason === 'TRIAL_ENDED'
        ? t('Deneme süresi bitti. Hesap salt okunur; abone olunca kaldığınız yerden devam edersiniz.')
        : o.account.reason === 'TRIAL_NOT_AVAILABLE'
          ? t('Bu telefon ya da vergi numarasıyla daha önce ücretsiz deneme kullanıldı. Abone olarak hemen başlayabilirsiniz.')
        : o.account.reason === 'SUBSCRIPTION_ENDED'
          ? translate('Abonelik sona erdi. Hesap salt okunur; yeniden abone olunca devam edersiniz.')
          : t('Hesap salt okunur. Destekle iletişime geçin.');
    return { label: t('Salt okunur'), color: 'warning', text };
  }
  if (o.account.status === 'SUSPENDED') return { label: t('Askıda'), color: 'error', text: t('Hesap askıda. Destekle iletişime geçin.') };
  const free = !s || s.ended ? freeEnd(o) : null;
  if (free) return { label: t('Ücretsiz süre'), color: 'success', text: t('Hesabınız {tarih} tarihine kadar ücretsiz açık.', { tarih: day(free) }) };
  if (!s) return { label: t('Etkin'), color: 'success', text: t('Hesap etkin.') };
  if (s.cancelAtPeriodEnd) {
    return { label: t('İptal edildi'), color: 'warning', text: t('Abonelik {day} tarihinde sona erecek ve yenilenmeyecek.', { day: day(s.currentPeriodEnd) }) };
  }
  if (s.status === 'PAST_DUE') {
    return {
      label: t('Ödeme alınamadı'),
      color: 'error',
      text: t('Yenileme ödemesi alınamadı. Birkaç saatte bir tekrar denenir; kartı değiştirebilir ya da hemen tekrar deneyebilirsiniz. {day} tarihine kadar alınamazsa hesap salt okunur olur.', { day: day(o.account.accessEndsAt) }),
    };
  }
  return { label: t('Etkin'), color: 'success', text: t('{donem} abonelik. Sonraki yenileme {tarih}.', { donem: t(PERIOD_LABEL[s.period]), tarih: day(s.currentPeriodEnd) }) };
}

type SavedCard = NonNullable<BillingOverview['cards']>[number];
type CardRenewal = 'RENEWED' | 'FAILED' | 'SKIPPED' | 'ERROR' | null;

/** Seçilen kartın sonucu: bekleyen yenileme varsa onun ne olduğu da söylenir. */
function cardPicked(renewal: CardRenewal): { severity: 'success' | 'warning'; text: string } {
  if (renewal === 'RENEWED') return { severity: 'success', text: t('Ödeme alındı. Abonelik yenilendi.') };
  if (renewal === 'FAILED') return { severity: 'warning', text: t('Kart seçildi ama bekleyen ödeme bu karttan da alınamadı.') };
  // Çekim isteği gitti, yanıtı gelmedi: para alınmış olabilir.
  if (renewal === 'ERROR') return { severity: 'warning', text: t('Kart seçildi. Bekleyen ödemenin sonucu henüz belli değil; yeniden ödemeyin. Sonuç gelince burada görünür.') };
  if (renewal) return { severity: 'warning', text: t('Kart seçildi. Bekleyen ödeme şu an denenemedi; birazdan yeniden deneyin.') };
  return { severity: 'success', text: t('Sonraki ödemeler bu karttan alınacak.') };
}

/** Saklanan öteki kartlar: biri seçilince ödemeler ondan alınır, kullanılmayan silinir. Abonelik bitince yalnız silinir. */
function OtherCards({ cards, usable, pastDue, testMode }: { cards: SavedCard[]; usable: boolean; pastDue: boolean; testMode: boolean }) {
  const [ask, setAsk] = useState<{ card: SavedCard; remove: boolean } | null>(null);
  const [done, setDone] = useState<ReturnType<typeof cardPicked> | null>(null);
  const invalidate = ['billing', 'me-access'];
  const pick = useAccountMutation<string, { renewal: CardRenewal }>((api, id) => api.post(`/billing/cards/${id}/default`), invalidate);
  const remove = useAccountMutation<string, unknown>((api, id) => api.delete(`/billing/cards/${id}`), invalidate);
  const run = ask?.remove ? remove : pick;
  const start = (card: SavedCard, removing: boolean) => {
    pick.reset();
    remove.reset();
    setDone(null);
    setAsk({ card, remove: removing });
  };
  const confirm = () => {
    if (!ask) return;
    if (ask.remove) remove.mutate(ask.card.id, { onSuccess: () => { setAsk(null); setDone({ severity: 'success', text: t('Kart silindi.') }); } });
    else pick.mutate(ask.card.id, { onSuccess: (r) => { setAsk(null); setDone(cardPicked(r.renewal)); } });
  };
  // Son kart silinince liste kalkar, sonucu söyleyen yazı kalır.
  return (
    <Box sx={{ mt: cards.length || done ? 2 : 0 }}>
      {!!cards.length && <Typography variant="body2" fontWeight={600}>{t('Saklanan öteki kartlar')}</Typography>}
      <Box component="ul" hidden={!cards.length} aria-label={t('Saklanan öteki kartlar')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
        {cards.map((c) => {
          const expired = !!c.expiresAt && new Date(c.expiresAt).getTime() <= Date.now();
          return (
            <Stack component="li" key={c.id} direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center" sx={{ py: 0.5 }}>
              <Typography variant="body2" sx={{ flex: 1, minWidth: 160 }}>
                {c.expiresAt && !expired ? t('{kart} (son kullanma {ay})', { kart: c.label, ay: monthYear(c.expiresAt) }) : c.label}
              </Typography>
              {expired ? <Chip size="small" color="warning" label={t('Süresi doldu')} /> : usable && (
                <Button size="small" aria-label={t('{kart}: bu kartı kullan', { kart: c.label })} onClick={() => start(c, false)}>{t('Bu kartı kullan')}</Button>
              )}
              <Button size="small" color="error" aria-label={t('{kart}: sil', { kart: c.label })} onClick={() => start(c, true)}>{t('Sil')}</Button>
            </Stack>
          );
        })}
      </Box>
      {done && <Alert severity={done.severity} sx={{ mt: 1 }} onClose={() => setDone(null)}>{done.text}</Alert>}
      <ConfirmDialog
        open={!!ask}
        title={ask?.remove ? t('Kartı sil') : t('Bu kartı kullan')}
        text={!ask ? '' : ask.remove
          ? t('{kart} silinir. Yeniden kullanmak için kartı baştan eklemeniz gerekir.', { kart: ask.card.label })
          : t('Sonraki ödemeler {kart} kartından alınır.', { kart: ask.card.label }) + (pastDue ? ` ${t('Bekleyen yenileme ödemesi bu karttan hemen denenir.')}` : '') + (testMode ? ` ${t('Test ödemesi: para çekilmez.')}` : '')}
        confirmLabel={ask?.remove ? t('Sil') : t('Bu kartı kullan')}
        busy={run.isPending}
        error={run.error}
        onConfirm={confirm}
        onClose={() => setAsk(null)}
      />
    </Box>
  );
}

function StatusCard({ o }: { o: BillingOverview }) {
  const st = statusLine(o);
  const s = o.subscription;
  const paid = isPaid(o);
  const running = s && !s.ended ? s : null;
  const progress = s && s.status !== 'CANCELED' ? periodProgress(s, new Date()) : null;
  const canUpdateCard = paid && !!o.provider.cardUpdate;
  const full = canUpdateCard && !!o.provider.maxCards && (o.cards?.length ?? 0) + (s?.paymentMethodLabel ? 1 : 0) >= o.provider.maxCards;
  const [confirmCard, setConfirmCard] = useState(false);
  const [notice, setNotice] = useState('');
  const invalidate = ['billing', 'me-access'];
  const updateCard = useAccountMutation<void, { status: 'UPDATED' | 'REDIRECT'; redirectUrl?: string }>((api) => api.post('/billing/card'), invalidate);
  const retry = useAccountMutation<void, { status: 'ACTIVE' }>((api) => api.post('/billing/retry'), invalidate);
  const check = o.provider.cardCheckKurus ? tl(o.provider.cardCheckKurus) : t('küçük bir tutar');

  return (
    <Card sx={{ height: '100%' }}>
      <CardContent>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
          <Typography variant="h6" component="h2" sx={{ flex: 1 }}>
            {t('Durum')}
          </Typography>
          <Chip label={st.label} color={st.color} size="small" />
        </Stack>
        <Typography color="text.secondary">{st.text}</Typography>
        <Divider sx={{ my: 2 }} />
        <Stack spacing={1}>
          <Row label={t('Etkin şube')} value={o.branches.limit === null ? String(o.branches.active) : `${o.branches.active} / ${o.branches.limit}`} />
          {o.branches.limit !== null && (
            <Box>
              <Meter value={o.branches.active} max={o.branches.limit} label={t('Şube kullanımı')} height={6} />
              <Typography variant="caption" color="text.secondary">
                {branchUsageText(o.branches)}
              </Typography>
            </Box>
          )}
          {s && <Row label={t('Ödeme dönemi')} value={t(PERIOD_LABEL[s.period])} />}
          {(o.freeGrants ?? []).map((g) => (
            <Row key={g.id} label={`${t('Ücretsiz süre')} · ${g.module ? moduleName(g.module) : t('Standart abonelik')}${g.branchName ? ` · ${g.branchName}` : ''}`}
              value={`${day(g.startsAt)} – ${day(g.endsAt)}`} />
          ))}
          {running && progress && (
            <Box>
              <Meter value={progress.elapsed} max={progress.total} label={t('Dönem ilerlemesi')} height={6} />
              <Typography variant="caption" color="text.secondary">
                {periodText(progress, running.cancelAtPeriodEnd)}
              </Typography>
            </Box>
          )}
          {s?.modules && <Row label={t('Modüller')} value={moduleList(s.modules)} />}
          {s?.nextModules && !s.cancelAtPeriodEnd && <Row label={t('{day} sonrası modüller', { day: day(s.currentPeriodEnd) })} value={moduleList(s.nextModules)} />}
          {s?.paymentMethodLabel && (
            <Row
              label={t('Kayıtlı kart')}
              value={s.paymentMethodExpiresAt ? t('{kart} (son kullanma {ay})', { kart: s.paymentMethodLabel ?? '', ay: monthYear(s.paymentMethodExpiresAt) }) : s.paymentMethodLabel}
            />
          )}
          {s?.paymentMethodExpiresAt && !s.cancelAtPeriodEnd && cardExpiresSoon(s.paymentMethodExpiresAt) && (
            <Alert severity="warning" sx={{ mt: 1 }}>
              {t('Kayıtlı kartın süresi {ay} sonunda doluyor. Yenilemenin aksamaması için kartı değiştirebilirsiniz.', { ay: monthYear(s.paymentMethodExpiresAt) })}
            </Alert>
          )}
          {o.renewalError && <Alert severity="warning">{o.renewalError}</Alert>}
          {!o.renewalError && o.renewal && running && (
            <Row label={t('{tarih} ödemesi', { tarih: day(running.currentPeriodEnd) })} value={t('{tutar} ({subeler} şube, {donem})', { tutar: tl(o.renewal.totalKurus), subeler: o.renewal.branches, donem: t(PERIOD_LABEL[o.renewal.period]).toLocaleLowerCase(currentLocale()) })} />
          )}
        </Stack>
        {!o.renewalError && o.nextInvoice && running && !running.cancelAtPeriodEnd && <NextInvoiceCard invoice={o.nextInvoice} />}
        {paid && !s?.paymentMethodLabel && !s?.cancelAtPeriodEnd && (
          <Alert severity="warning" sx={{ mt: 2 }}>
            {t('Kayıtlı kart yok; abonelik kendiliğinden yenilenemez.')}{canUpdateCard ? ` ${t('Kart ekleyin.')}` : ''}
          </Alert>
        )}
        {notice && (
          <Alert severity="success" sx={{ mt: 2 }} onClose={() => setNotice('')}>
            {notice}
          </Alert>
        )}
        {o.cards && <OtherCards cards={o.cards} usable={canUpdateCard} pastDue={s?.status === 'PAST_DUE'} testMode={o.provider.testMode} />}
        <ErrorAlert error={retry.error} />
        {full && (
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 2 }}>
            {t('En fazla {n} kart saklanır. Yeni kart için kullanmadığınız birini silin.', { n: o.provider.maxCards! })}
          </Typography>
        )}
        {(canUpdateCard || (paid && s?.status === 'PAST_DUE')) && (
          <Stack direction="row" spacing={1} sx={{ mt: 2 }} flexWrap="wrap" useFlexGap>
            {paid && s?.status === 'PAST_DUE' && (
              <Button variant="contained" disabled={retry.isPending} onClick={() => retry.mutate(undefined, { onSuccess: () => setNotice(t('Ödeme alındı. Abonelik yenilendi.')) })}>
                {t('Şimdi tekrar dene')}
              </Button>
            )}
            {canUpdateCard && (
              <Button variant="outlined" disabled={full} onClick={() => setConfirmCard(true)}>
                {s?.paymentMethodLabel && !o.cards ? t('Kartı değiştir') : translate('Kart ekle')}
              </Button>
            )}
          </Stack>
        )}
      </CardContent>
      <ConfirmDialog
        open={confirmCard}
        title={s?.paymentMethodLabel && !o.cards ? t('Kartı değiştir') : t('Kart ekle')}
        text={t('Ödeme sayfasında yeni kartınızı girin. Kartı doğrulamak için {tutar} çekilir ve hemen iade edilir. Sonraki ödemeler bu karttan alınır.', { tutar: check }) + (s?.paymentMethodLabel && o.cards ? ` ${t('Şimdiki kartınız da saklanır.')}` : '') + (s?.status === 'PAST_DUE' ? ` ${t('Bekleyen yenileme ödemesi yeni karttan hemen denenir.')}` : '') + (o.provider.testMode ? ` ${t('Test ödemesi: para çekilmez.')}` : '')}
        confirmLabel={t('Devam et')}
        busy={updateCard.isPending}
        error={updateCard.error}
        onConfirm={() =>
          updateCard.mutate(undefined, {
            onSuccess: (res) => {
              setConfirmCard(false);
              if (res.status === 'REDIRECT' && res.redirectUrl) window.location.assign(res.redirectUrl);
              else setNotice(t('Kartınız değişti.'));
            },
          })
        }
        onClose={() => setConfirmCard(false)}
      />
    </Card>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <Stack direction="row" justifyContent="space-between" spacing={2}>
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
      <Typography variant="body2" fontWeight={600} textAlign="right">
        {value}
      </Typography>
    </Stack>
  );
}

export function QuoteBox({ q }: { q: Quote | undefined }) {
  if (!q) return null;
  return (
    <Box sx={{ p: 2, borderRadius: 2, bgcolor: 'action.hover' }}>
      <Stack spacing={0.5}>
        {q.moduleLines?.length ? (
          <>
            <Row label={t('Standart abonelik, {branches} şube', { branches: q.branches })} value={t('{tutar} / ay', { tutar: tl(q.baseMonthlyNetKurus ?? 0) })} />
            {q.moduleLines.map((l) => (
              <Row key={l.key} label={`${moduleName(l.key)} (${q.branches} × ${tl(l.perBranchMonthlyKurus)})`} value={t('{tutar} / ay', { tutar: tl(l.monthlyNetKurus) })} />
            ))}
            <Divider sx={{ my: 0.5 }} />
          </>
        ) : null}
        {!!q.discountKurus && (
          <>
            <Row label={t('İndirim öncesi tutar')} value={tl(q.netKurus + q.discountKurus)} />
            <Row label={t('İlk ödeme indirimi')} value={withSign('−', tl(q.discountKurus))} />
            <Typography variant="caption">{t('Kupon yalnızca ilk ödemede geçerlidir. Yenilemede uygulanmaz. Şubeye özel kuponlarda indirim, ilgili modülün tek şubelik tutarı üzerinden hesaplanır.')}</Typography>
          </>
        )}
        <Row label={t('{subeler} şube, {donem}', { subeler: q.branches, donem: t(PERIOD_LABEL[q.period]).toLocaleLowerCase(currentLocale()) })} value={tl(q.netKurus)} />
        <Row label={t('KDV (%{vatPercent})', { vatPercent: q.vatPercent })} value={tl(q.taxKurus)} />
        <Divider sx={{ my: 0.5 }} />
        <Row label={t('Toplam')} value={tl(q.totalKurus)} />
        <Typography variant="caption" color="text.secondary">
          {q.discountKurus
                  ? q.moduleLines?.length ? t('Kupon öncesi şube başına aylık ortalama {tutar} + KDV (modüller dahil).', { tutar: tl(q.perBranchMonthlyKurus) }) : t('Kupon öncesi şube başına aylık ortalama {tutar} + KDV.', { tutar: tl(q.perBranchMonthlyKurus) })
                  : q.moduleLines?.length ? t('Şube başına aylık ortalama {tutar} + KDV (modüller dahil).', { tutar: tl(q.perBranchMonthlyKurus) }) : t('Şube başına aylık ortalama {tutar} + KDV.', { tutar: tl(q.perBranchMonthlyKurus) })}
          {q.savingKurus > 0 ? ` ${t('Yıllık ödemede {tutar} + KDV daha az ödersiniz.', { tutar: tl(q.savingKurus) })}` : ''}
        </Typography>
        {!!q.installments?.length && (
          <Box component="section" aria-label={t('Taksit seçenekleri')} sx={{ pt: 0.5 }}>
            <Typography variant="body2" fontWeight={600}>{t('Kartla taksit seçenekleri')}</Typography>
            <Stack direction="row" useFlexGap spacing={1} sx={{ flexWrap: 'wrap', my: 0.5 }}>
              {q.installments.map((i) => <Chip key={i.count} size="small" variant="outlined" label={`${i.count} × ~${tl(i.perInstallmentKurus)}`} />)}
            </Stack>
            <Typography variant="caption" color="text.secondary">
              {t('Taksidi ödeme sayfasında kartınıza göre seçersiniz. Tutarlar vade farkı olmadan yaklaşık hesaplanmıştır; vade farkını kartınızın bankası belirler ve ödeme sayfasında gösterilir.')}
            </Typography>
          </Box>
        )}
      </Stack>
    </Box>
  );
}

function BranchCountField({ value, min, onChange }: { value: number; min: number; onChange(n: number): void }) {
  return (
    <TextField
      label={t('Şube sayısı')}
      type="number"
      value={Number.isFinite(value) ? value : ''}
      onChange={(e) => onChange(Math.floor(Number(e.target.value)))}
      inputProps={{ min, step: 1, inputMode: 'numeric' }}
      helperText={min > 1 ? t('Hesapta {min} etkin şube var; en az {min2} seçin.', { min, min2: min }) : undefined}
      sx={{ maxWidth: 220 }}
    />
  );
}

function PeriodToggle({ value, onChange, free }: { value: BillingPeriod; free?: number; onChange(p: BillingPeriod): void }) {
  return (
    <ToggleButtonGroup exclusive value={value} onChange={(_, v) => v && onChange(v)} size="small" aria-label={t('Ödeme dönemi')}>
      <ToggleButton value="MONTHLY">{t('Aylık')}</ToggleButton>
      <ToggleButton value="YEARLY">{free ? t('Yıllık ({n} ay bedava)', { n: free }) : t('Yıllık')}</ToggleButton>
    </ToggleButtonGroup>
  );
}

/** Abonelikte seçilebilen modüller, şube başı fiyatlarıyla. */
function ModulePicker({
  list,
  value,
  onChange,
  disabled,
}: {
  list: AccountModule[];
  value: string[];
  onChange(v: string[]): void;
  disabled?: boolean;
}) {
  if (!list.length) return null;
  return (
    <Box>
      <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
        {t('Ek modüller')}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        {t('Satış ekranı, kasa, satış raporları, personel ve vardiya standart abonelikte. Ek modülleri işletmenize göre seçin.')}
      </Typography>
      <FormGroup>
        {list.map((m) => {
          const checked = value.includes(m.key);
          const closed = !checked && !toggleModule(value, m.key, true, list).includes(m.key);
          const needs = (m.requires ?? []).filter((r) => !value.includes(r) && list.some((x) => x.key === r));
          return (
            <FormControlLabel
              key={m.key}
              sx={{ alignItems: 'flex-start', mb: 1 }}
              control={
                <Checkbox
                  checked={checked}
                  disabled={disabled || closed}
                  onChange={(e) => onChange(toggleModule(value, m.key, e.target.checked, list))}
                  sx={{ mt: -0.75 }}
                />
              }
              label={
                <Box>
                  <Typography fontWeight={600}>
                    {m.label}
                    {typeof m.monthlyPerBranchKurus === 'number' && (
                      <Typography component="span" color="text.secondary" fontWeight={400}>
                        {' '}
                        · {t('şube başına {tutar} / ay', { tutar: tl(m.monthlyPerBranchKurus) })}
                      </Typography>
                    )}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {m.description}
                    {closed ? ` ${t('Yeni satışlara kapalı.')}` : !checked && needs.length ? ` ${t('{moduller} de eklenir.', { moduller: needs.map((r) => moduleName(r, list)).join(', ') })}` : ''}
                  </Typography>
                </Box>
              }
            />
          );
        })}
      </FormGroup>
    </Box>
  );
}

/** Abone olurken başlangıç seçimi: menüden istenen modül ve denemede açık olanlar. */
export function initialModules(list: AccountModule[], wanted: string | null): string[] {
  let v: string[] = [];
  for (const m of list) if (m.switchedOn ?? m.enabled) v = toggleModule(v, m.key, true, list);
  if (wanted && list.some((m) => m.key === wanted)) v = toggleModule(v, wanted, true, list);
  return v;
}

type Checkout = { branches: number; period: BillingPeriod; modules: string[]; couponCode?: string; expectedTotalKurus?: number };

function SubscribeCard({ o }: { o: BillingOverview }) {
  const min = Math.max(1, o.branches.active);
  // Kayıttan önce fiyat sayfasında seçilen plan varsa onunla başlar.
  const [intent] = useState(readPlanIntent);
  const [branches, setBranches] = useState(Math.max(min, intent?.branches ?? min));
  const [period, setPeriod] = useState<BillingPeriod>(intent?.period ?? 'MONTHLY');
  const [confirm, setConfirm] = useState<number | null>(null);
  const moduleList_ = useModules();
  const [search] = useSearchParams();
  const wanted = search.get('modul');
  const [mods, setMods] = useState<string[] | null>(null);
  const list = paidOnly(moduleList_.data);
  // Modül listesi gelince bir kez başlangıç seçimi yapılır.
  useEffect(() => {
    if (mods === null && moduleList_.data) setMods(initialModules(paidOnly(moduleList_.data), wanted));
  }, [moduleList_.data, mods, wanted]);
  const selected = mods ?? [];
  const { api, accountId } = useSession();
  const [draft, setDraft] = useState('');
  const [coupon, setCoupon] = useState('');
  const code = draft.trim();
  const couponValid = /^[A-Za-z0-9_-]{4,40}$/.test(code);
  const plan: Checkout = { branches, period, modules: selected, ...(coupon ? { couponCode: coupon } : {}) };
  const valid = Number.isInteger(branches) && branches >= min && code === coupon;
  const regular = useQuote(branches, period, selected, !coupon);
  const discounted = useQuery({
    queryKey: ['discount-quote', accountId, plan],
    queryFn: async () => {
      const result = await api.post<Quote>('/billing/discount-quote', plan);
      if (!(result.discountKurus && result.discountKurus > 0) || !Number.isSafeInteger(result.totalKurus) ||
          result.branches !== branches || result.period !== period) {
        throw new Error(t('İndirim doğrulanamadı. Kodu yeniden uygulayın.'));
      }
      return result;
    },
    enabled: valid && !!coupon && !!accountId,
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const quote = coupon ? discounted : regular;
  const checkout = useAccountMutation<Checkout, { status: 'ACTIVE' | 'REDIRECT'; redirectUrl?: string }>(
    (api, body) => api.post('/billing/checkout', body),
    ['billing', 'me-access', 'branches', 'modules'],
  );
  const ready = o.checkoutOpen !== false && !!o.profile && o.provider.enabled && valid && quote.isSuccess && !quote.isFetching && !checkout.isPending;
  const total = quote.data?.totalKurus;
  const stale = confirm !== null && total !== confirm;

  function pay() {
    if (!ready || confirm === null || stale) return;
    checkout.mutate(
      { ...plan, expectedTotalKurus: confirm },
      {
        onSuccess: (res) => {
          setConfirm(null);
          savePlanIntent(null);
          if (res.status === 'REDIRECT' && res.redirectUrl) window.location.assign(res.redirectUrl);
        },
      },
    );
  }

  return (
    <Card sx={{ height: '100%' }}>
      <CardContent>
        <Typography variant="h6" component="h2" sx={{ mb: 2 }}>
          {t('Abone ol')}
        </Typography>
        <Stack spacing={2}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }}>
            <BranchCountField value={branches} min={min} onChange={setBranches} />
            <PeriodToggle value={period} onChange={setPeriod} free={quote.data?.yearlyFreeMonths ?? regular.data?.yearlyFreeMonths} />
          </Stack>
          <ModulePicker list={list} value={selected} onChange={setMods} />
          {!o.subscription && (
            <Stack direction="row" alignItems="flex-start" spacing={1}>
            <TextField size="small" fullWidth label={t('Kupon kodu')} value={draft} disabled={!!coupon}
              onChange={e => setDraft(e.target.value)} inputProps={{ maxLength: 40 }}
              error={!!code && !couponValid}
              helperText={code && !couponValid ? t('4–40 karakter kullanın. İngilizce harf, rakam, kısa çizgi ve alt çizgi kabul edilir.') : code && !coupon ? t('Tutarı görmek için kodu uygulayın veya temizleyin.') : t('İsteğe bağlı, yalnızca ilk ödeme için.')} />
            <Button variant="outlined" disabled={!coupon && !couponValid} onClick={() => {
              if (coupon) { setCoupon(''); setDraft(''); }
              else setCoupon(code);
            }}>{coupon ? t('Kaldır') : translate('Uygula')}</Button>
            </Stack>
          )}
          {valid && <ErrorAlert error={quote.error} />}
          {valid && quote.isFetching && <Typography role="status">{t('Tutar hesaplanıyor…')}</Typography>}
          <QuoteBox q={valid && quote.isSuccess && !quote.isFetching ? quote.data : undefined} />
          {o.account.status === 'TRIAL' && list.some((m) => (m.switchedOn ?? m.enabled) && !selected.includes(m.key)) && (
            <Alert severity="warning">
              {t('Seçmediğiniz modüller ({moduller}) ücretli dönem başlayınca kilitlenir. Ayarları silinmez; sonradan ekleyebilirsiniz.', { moduller: list.filter((m) => (m.switchedOn ?? m.enabled) && !selected.includes(m.key)).map((m) => m.label).join(', ') })}
            </Alert>
          )}
          {o.account.status === 'TRIAL' && (
            <Typography variant="body2" color="text.secondary">
              {t('Şimdi abone olursanız ücretli dönem deneme bitince başlar; kalan deneme günleriniz kaybolmaz.')}
            </Typography>
          )}
          {o.account.status === 'ACTIVE' && !!freeEnd(o, true) && (
            <Typography variant="body2" color="text.secondary">
              {t('Şimdi abone olursanız ücretli dönem ücretsiz süre bitince başlar.')}
            </Typography>
          )}
          {o.checkoutOpen === false && <Alert severity="warning">{t('Yeni abonelikler geçici olarak kapalı.')}</Alert>}
          {!o.profile && <Alert severity="info">{t('Abone olmadan önce aşağıdaki fatura bilgilerini doldurun.')}</Alert>}
          <Box>
            <Button variant="contained" size="large" disabled={!ready} onClick={() => { checkout.reset(); setConfirm(total ?? null); }}>
              {o.provider.testMode ? t('Test ödemesiyle abone ol') : translate('Abone ol')}
            </Button>
          </Box>
        </Stack>
      </CardContent>
      <ConfirmDialog
        open={confirm !== null}
        title={t('Aboneliği başlat')}
        text={[
            t('{subeler} şube, {donem} ödeme.', { subeler: branches, donem: t(PERIOD_LABEL[period]).toLocaleLowerCase(currentLocale()) }),
            t('Modüller: {moduller}.', { moduller: selected.length ? moduleList(selected, list) : t('yok, yalnızca standart abonelik') }),
            t('Toplam {tutar} (KDV dahil).', { tutar: confirm !== null ? tl(confirm) : '' }),
            coupon ? t('Kupon yalnızca ilk ödemeye uygulanır.') : '',
            t('Dönem sonunda kayıtlı karttan otomatik yenilenir; istediğiniz zaman iptal edebilirsiniz.'),
            o.provider.testMode ? t('Test ödemesi: para çekilmez.') : '',
          ].filter(Boolean).join(' ')}
        confirmLabel={t('Öde ve başlat')}
        busy={checkout.isPending}
        blocked={!ready || stale}
        error={stale ? new Error(t('Tutar değişti. Pencereyi kapatıp yeni tutarı kontrol edin.')) : checkout.error}
        onConfirm={pay}
        onClose={() => {
          if (checkout.isPending) return;
          setConfirm(null);
          if (coupon && checkout.isError) void discounted.refetch();
        }}
      />
    </Card>
  );
}

type UpgradeCap = { marketRevision: number; maximumChargeKurus: number; subscriptionRevision: number };

function ManageCard({ o }: { o: BillingOverview }) {
  const s = o.subscription!;
  const min = Math.max(1, o.branches.active);
  const [branches, setBranches] = useState(s.nextBranchLimit ?? s.branchLimit);
  const [period, setPeriod] = useState<BillingPeriod>(s.nextPeriod ?? s.period);
  const [dialog, setDialog] = useState<'branches' | 'cancel' | 'modules' | null>(null);
  const { accountId } = useSession();
  const preview = useAccountMutation<{kind: 'branches' | 'modules'; selection: string; body: object}, UpgradeCap>(
    (api, request) => api.post('/billing/' + request.kind + '/preview', request.body), []);
  const cap = preview.data;
  const consent = cap ? { maximumChargeKurus: cap.maximumChargeKurus, subscriptionRevision: cap.subscriptionRevision, marketRevision: cap.marketRevision }
    : { maximumChargeKurus: 0 };
  const invalidate = ['billing', 'me-access', 'branches'];
  const changeBranches = useAccountMutation<number, { status: string; chargedKurus?: number }>((api, n) => api.post('/billing/branches', { branches: n, ...consent }), invalidate);
  const changePeriod = useAccountMutation<BillingPeriod>((api, p) => api.post('/billing/period', { period: p }), invalidate);
  const moduleQuery = useModules();
  const list = paidOnly(moduleQuery.data);
  const owned = s.modules ?? [];
  const planned = s.nextModules ?? owned;
  const [mods, setMods] = useState<string[]>(planned);
  const [search] = useSearchParams();
  const wanted = search.get('modul');
  useEffect(() => {
    setMods(wanted && list.length && !planned.includes(wanted) ? toggleModule(planned, wanted, true, list) : planned);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planned.join(','), wanted, list.length]);
  const added = mods.filter((k) => !owned.includes(k));
  const removed = owned.filter((k) => !mods.includes(k));
  const modulesChanged = mods.join(',') !== planned.join(',');
  const upgradeQuote = useQuote(Math.max(s.nextBranchLimit ?? s.branchLimit, min), s.nextPeriod ?? s.period, mods);
  const changeModules = useAccountMutation<string[], { status: 'UPDATED' | 'SCHEDULED'; chargedKurus?: number }>(
    (api, m) => api.post('/billing/modules', { modules: m, ...consent }),
    [...invalidate, 'modules'],
  );
  const cancel = useAccountMutation<void>((api) => api.post('/billing/cancel'), invalidate);
  const resume = useAccountMutation<void>((api) => api.post('/billing/resume'), invalidate);
  const [notice, setNotice] = useState('');
  const valid = Number.isInteger(branches) && branches >= min;
  const targetBranches = s.nextBranchLimit ?? s.branchLimit;
  const increase = branches > s.branchLimit;
  const branchQuote = useQuote(branches, s.period, owned, valid && increase);
  const selection = JSON.stringify([accountId, s.currentPeriodEnd, s.branchLimit, owned, branches, mods]);
  const prepare = (kind: 'branches' | 'modules', marketRevision?: number) => {
    changeBranches.reset();
    changeModules.reset();
    preview.reset();
    if (kind === 'branches' ? increase : added.length > 0) {
      preview.mutate({ kind, selection, body: kind === 'branches' ? { branches, marketRevision } : { modules: mods, marketRevision } });
    }
    setDialog(kind);
  };
  const changed = preview.variables && preview.variables.selection !== selection;
  const validCap = cap && Number.isSafeInteger(cap.maximumChargeKurus) && cap.maximumChargeKurus >= 0
    && Number.isSafeInteger(cap.subscriptionRevision) && Number.isSafeInteger(cap.marketRevision);
  const previewError = changed ? new Error(t('Seçim değişti. Pencereyi kapatıp yeniden kontrol edin.'))
    : preview.error ?? (preview.isSuccess && !validCap ? new Error(t('Dönem farkı doğrulanamadı.')) : null);
  const limitText = preview.isPending ? t('Dönem farkı hesaplanıyor…')
    : validCap && !changed ? t('Şimdi çekilecek tutar KDV dahil en fazla {tutar}.', { tutar: tl(cap.maximumChargeKurus) })
    : '';

  useEffect(() => setPeriod(s.nextPeriod ?? s.period), [s.nextPeriod, s.period]);

  return (
    <Card sx={{ height: '100%' }}>
      <CardContent>
        <Typography variant="h6" component="h2" sx={{ mb: 2 }}>
          {t('Aboneliği yönet')}
        </Typography>
        {notice && (
          <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice('')}>
            {notice}
          </Alert>
        )}
        <ErrorAlert error={changePeriod.error ?? resume.error} />
        {s.cancelAtPeriodEnd ? (
          <Stack spacing={2}>
            <Typography color="text.secondary">{t('Abonelik {tarih} tarihinde sona erecek. Vazgeçerseniz kayıtlı karttan yenilenmeye devam eder.', { tarih: day(s.currentPeriodEnd) })}</Typography>
            <Box>
              <Button variant="contained" disabled={resume.isPending} onClick={() => resume.mutate(undefined, { onSuccess: () => setNotice(translate('Abonelik devam edecek.')) })}>
                {t('İptalden vazgeç')}
              </Button>
            </Box>
          </Stack>
        ) : (
          <Stack spacing={2.5}>
            <Stack spacing={1}>
              <Typography variant="subtitle2">{t('Şube sayısı')}</Typography>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'flex-start' }}>
                <BranchCountField value={branches} min={min} onChange={setBranches} />
                <Button variant="outlined" disabled={changeBranches.isPending || !valid || branches === targetBranches || (increase && (!branchQuote.isSuccess || branchQuote.isFetching))}
                  onClick={() => prepare('branches', branchQuote.data?.marketRevision)} sx={{ mt: { sm: 1 } }}>
                  {t('Değiştir')}
                </Button>
              </Stack>
              <Typography variant="caption" color="text.secondary">
                {increase && branchQuote.data && `${t('Mevcut modüllerle tam dönem tutarı {tutar} (KDV dahil).', { tutar: tl(branchQuote.data.totalKurus) })} `}
                {t('Artırma hemen geçerli olur; dönemin kalanı için fark kayıtlı karttan çekilir. Azaltma bir sonraki dönemde geçerli olur.')}
              </Typography>
            </Stack>
            {increase && <ErrorAlert error={branchQuote.error} />}
            {list.length > 0 && (
              <Stack spacing={1}>
                <ModulePicker list={list} value={mods} onChange={setMods} disabled={changeModules.isPending} />
                {modulesChanged && <ErrorAlert error={upgradeQuote.error} />}
                {modulesChanged && (
                  <Typography variant="body2" color="text.secondary">
                    {added.length ? `${t('Eklenecek: {moduleList}. Hemen açılır; dönemin kalanı için fark kayıtlı karttan çekilir.', { moduleList: moduleList(added, list) })} ` : ''}
                    {removed.length ? t('Çıkarılacak: {moduleList}. {day} tarihine kadar çalışır, sonra kilitlenir.', { moduleList: moduleList(removed, list), day: day(s.currentPeriodEnd) }) : ''}
                    {upgradeQuote.data ? ` ${t('Yenilemeden itibaren dönem tutarı {tutar} (KDV dahil).', { tutar: tl(upgradeQuote.data.totalKurus) })}` : ''}
                  </Typography>
                )}
                <Box>
                  <Button variant="outlined" disabled={!modulesChanged || changeModules.isPending || (!!added.length && (!upgradeQuote.isSuccess || upgradeQuote.isFetching))}
                    onClick={() => prepare('modules', added.length ? upgradeQuote.data?.marketRevision : undefined)}>
                    {t('Modülleri güncelle')}
                  </Button>
                </Box>
              </Stack>
            )}
            <Stack spacing={1}>
              <Typography variant="subtitle2">{t('Ödeme dönemi')}</Typography>
              <Stack direction="row" spacing={2} alignItems="center">
                <PeriodToggle value={period} onChange={setPeriod} free={upgradeQuote.data?.yearlyFreeMonths} />
                <Button
                  variant="outlined"
                  disabled={period === (s.nextPeriod ?? s.period) || changePeriod.isPending}
                  onClick={() => changePeriod.mutate(period, { onSuccess: () => setNotice(t('Ödeme dönemi {tarih} tarihinden itibaren {donem} olacak.', { tarih: day(s.currentPeriodEnd), donem: t(PERIOD_LABEL[period]).toLocaleLowerCase(currentLocale()) })) })}
                >
                  {t('Kaydet')}
                </Button>
              </Stack>
              <Typography variant="caption" color="text.secondary">
                {t('Dönem değişikliği bir sonraki yenilemede geçerli olur.')}
              </Typography>
            </Stack>
            <Divider />
            <Box>
              <Button color="error" onClick={() => setDialog('cancel')}>
                {t('Aboneliği iptal et')}
              </Button>
            </Box>
          </Stack>
        )}
      </CardContent>
      <ConfirmDialog
        open={dialog === 'branches'}
        title={t('Şube sayısını değiştir')}
        text={
          increase
            ? t('Şube sayısı {eski} → {yeni}. {limitText} Dönemin kalanı için fark kayıtlı karttan hemen çekilir.', { eski: s.branchLimit, yeni: branches, limitText }) + (o.provider.testMode ? ` ${t('Test ödemesi: para çekilmez.')}` : '')
            : t('Şube sayısı {day} tarihinden itibaren {branches} olacak. Bu dönem {branchLimit} şube kullanmaya devam edersiniz.', { day: day(s.currentPeriodEnd), branches, branchLimit: s.branchLimit })
        }
        confirmLabel={increase ? t('Öde ve artır') : t('Kaydet')}
        busy={changeBranches.isPending}
        blocked={!!changed || (increase && !validCap)}
        error={previewError ?? changeBranches.error}
        onConfirm={() =>
          changeBranches.mutate(branches, {
            onSuccess: (res) => {
              setDialog(null);
              setNotice(res.chargedKurus ? t('Şube sayısı {branches} oldu. {tl} çekildi.', { branches, tl: tl(res.chargedKurus) }) : t('Şube sayısı güncellendi.'));
            },
          })
        }
        onClose={() => { if (!changeBranches.isPending) setDialog(null); }}
      />
      <ConfirmDialog
        open={dialog === 'modules'}
        title={t('Modülleri güncelle')}
        text={[
          added.length
            ? t('{moduleList} hemen açılır. {limitText} Dönemin kalanı için fark kayıtlı karttan çekilir.', { moduleList: moduleList(added, list), limitText }) + (o.provider.testMode ? ` ${t('Test ödemesi: para çekilmez.')}` : '')
            : '',
          removed.length ? t('{moduleList} {day} tarihine kadar çalışır, sonraki dönemde ücretlendirilmez. Verileri silinmez.', { moduleList: moduleList(removed, list), day: day(s.currentPeriodEnd) }) : '',
          !added.length && !removed.length ? t('Planlanan değişiklik geri alınır; modülleriniz olduğu gibi yenilenir.') : '',
        ]
          .filter(Boolean)
          .join(' ')}
        confirmLabel={added.length ? t('Öde ve ekle') : t('Kaydet')}
        busy={changeModules.isPending}
        blocked={!!changed || (!!added.length && !validCap)}
        error={previewError ?? changeModules.error}
        onConfirm={() =>
          changeModules.mutate(mods, {
            onSuccess: (res) => {
              setDialog(null);
              setNotice(
                [
                  added.length ? res.chargedKurus ? t('{moduleList} açıldı. {tutar} çekildi.', { moduleList: moduleList(added, list), tutar: tl(res.chargedKurus) }) : t('{moduleList} açıldı.', { moduleList: moduleList(added, list) }) : '',
                  removed.length ? t('{moduleList} {day} sonrasında kapanacak.', { moduleList: moduleList(removed, list), day: day(s.currentPeriodEnd) }) : '',
                ]
                  .filter(Boolean)
                  .join(' ') || t('Modüller güncellendi.'),
              );
            },
          })
        }
        onClose={() => { if (!changeModules.isPending) setDialog(null); }}
      />
      <ConfirmDialog
        open={dialog === 'cancel'}
        danger
        title={t('Aboneliği iptal et')}
        text={t('Abonelik {day} tarihine kadar sürer, sonra yenilenmez ve hesap salt okunur olur. Verileriniz silinmez; yeniden abone olunca devam edersiniz.', { day: day(s.currentPeriodEnd) })}
        confirmLabel={t('İptal et')}
        busy={cancel.isPending}
        error={cancel.error}
        onConfirm={() => cancel.mutate(undefined, { onSuccess: () => setDialog(null) })}
        onClose={() => setDialog(null)}
      />
    </Card>
  );
}

type ProfileForm = {
  partyType: 'INDIVIDUAL' | 'CORPORATE';
  name: string;
  taxId: string;
  taxOffice: string;
  address: string;
  district: string;
  city: string;
  postalCode: string;
  email: string;
  phone: string;
};

/** T.C. kimlik numarası sağlama kuralı (sunucudakiyle aynı). */
export function isValidTckn(v: string): boolean {
  if (!/^[1-9]\d{10}$/.test(v)) return false;
  const d = v.split('').map(Number);
  const odd = d[0] + d[2] + d[4] + d[6] + d[8];
  const even = d[1] + d[3] + d[5] + d[7];
  const d10 = (((odd * 7 - even) % 10) + 10) % 10;
  const d11 = d.slice(0, 10).reduce((a, b) => a + b, 0) % 10;
  return d[9] === d10 && d[10] === d11;
}

export function validateProfile(f: ProfileForm) {
  const e: Partial<Record<keyof ProfileForm, string>> = {};
  if (f.name.trim().length < 2) e.name = f.partyType === 'CORPORATE' ? t('Şirket unvanını yazın.') : t('Adınızı ve soyadınızı yazın.');
  if (f.partyType === 'CORPORATE') {
    if (!/^\d{10}$/.test(f.taxId.trim())) e.taxId = t('Vergi kimlik numarası 10 haneli olmalı.');
    if (f.taxOffice.trim().length < 2) e.taxOffice = t('Vergi dairesini yazın.');
  } else if (!isValidTckn(f.taxId.trim())) {
    e.taxId = t('Geçerli bir T.C. kimlik numarası yazın.');
  }
  if (f.address.trim().length < 5) e.address = t('Fatura adresini yazın.');
  if (f.city.trim().length < 2) e.city = t('İli yazın.');
  if (f.postalCode.trim() && !/^\d{5}$/.test(f.postalCode.trim())) e.postalCode = t('Posta kodu 5 haneli olmalı.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) e.email = t('Faturanın gideceği e-posta adresini yazın.');
  if (f.phone.trim() && !/^\+?[0-9 ]{10,20}$/.test(f.phone.trim())) e.phone = t('Telefonu 05xx xxx xx xx biçiminde yazın.');
  return e;
}

export function profileBody(f: ProfileForm) {
  const opt = (v: string) => v.trim() || undefined;
  return {
    partyType: f.partyType,
    name: f.name.trim(),
    taxId: f.taxId.trim(),
    taxOffice: f.partyType === 'CORPORATE' ? opt(f.taxOffice) : undefined,
    address: f.address.trim(),
    district: opt(f.district),
    city: f.city.trim(),
    postalCode: opt(f.postalCode),
    email: f.email.trim(),
    phone: opt(f.phone),
  };
}

const PROFILE_LABEL: Record<keyof ProfileForm, string> = {
  partyType: tx('Fatura türü'), name: tx('Ad ya da unvan'), taxId: tx('Vergi ya da kimlik numarası'), taxOffice: tx('Vergi dairesi'), address: tx('Adres'),
  district: tx('İlçe'), city: tx('İl'), postalCode: tx('Posta kodu'), email: tx('Fatura e-postası'), phone: tx('Telefon'),
};

function toForm(p: BillingProfile | null): ProfileForm {
  return {
    partyType: p?.partyType ?? 'CORPORATE',
    name: p?.name ?? '',
    taxId: p?.taxId ?? '',
    taxOffice: p?.taxOffice ?? '',
    address: p?.address ?? '',
    district: p?.district ?? '',
    city: p?.city ?? '',
    postalCode: p?.postalCode ?? '',
    email: p?.email ?? '',
    phone: p?.phone ?? '',
  };
}

function ProfileCard({ profile }: { profile: BillingProfile | null }) {
  const [f, setF] = useState<ProfileForm>(() => toForm(profile));
  const [touched, setTouched] = useState(false);
  const [saved, setSaved] = useState(false);
  const errors = validateProfile(f);
  // Kayıtlı bilgide eksik kalan alanlar; yazılanla değil kaydedilenle değişir.
  const missing = profile ? Object.keys(validateProfile(toForm(profile))).map((k) => t(PROFILE_LABEL[k as keyof ProfileForm])) : [];
  const show = (k: keyof ProfileForm) => (touched ? errors[k] : undefined);
  const save = useAccountMutation<ProfileForm>((api, form) => api.put('/billing/profile', profileBody(form)), ['billing']);
  const set = (k: keyof ProfileForm) => (e: { target: { value: string } }) => {
    setSaved(false);
    setF({ ...f, [k]: e.target.value });
  };
  const corporate = f.partyType === 'CORPORATE';

  function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (Object.keys(errors).length) return;
    save.mutate(f, { onSuccess: () => setSaved(true) });
  }

  return (
    <Card>
      <CardContent>
        <Typography variant="h6" component="h2">
          {t('Fatura bilgileri')}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {t('Faturalar bu bilgilerle kesilir.')}
        </Typography>
        {missing.length > 0 && (
          <Alert severity="warning" sx={{ mb: 2 }}>
            {t('Eksik ya da hatalı fatura bilgisi: {alanlar}. Tamamlayıp kaydedin.', { alanlar: missing.join(', ') })}
          </Alert>
        )}
        <form onSubmit={submit} noValidate>
          <ErrorAlert error={save.error} />
          {saved && (
            <Alert severity="success" sx={{ mb: 2 }}>
              {t('Fatura bilgileri kaydedildi.')}
            </Alert>
          )}
          <Stack spacing={2}>
            <RadioGroup row value={f.partyType} onChange={set('partyType')} aria-label={t('Fatura türü')}>
              <FormControlLabel value="CORPORATE" control={<Radio />} label={t('Şirket')} />
              <FormControlLabel value="INDIVIDUAL" control={<Radio />} label={t('Şahıs')} />
            </RadioGroup>
            <TextField label={corporate ? t('Şirket unvanı') : t('Ad soyad')} value={f.name} onChange={set('name')} error={!!show('name')} helperText={show('name')} />
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField
                label={corporate ? t('Vergi kimlik numarası') : t('T.C. kimlik numarası')}
                value={f.taxId}
                onChange={set('taxId')}
                error={!!show('taxId')}
                helperText={show('taxId')}
                inputProps={{ inputMode: 'numeric', maxLength: corporate ? 10 : 11 }}
                fullWidth
              />
              {corporate && <TextField label={t('Vergi dairesi')} value={f.taxOffice} onChange={set('taxOffice')} error={!!show('taxOffice')} helperText={show('taxOffice')} fullWidth />}
            </Stack>
            <TextField label={t('Adres')} value={f.address} onChange={set('address')} error={!!show('address')} helperText={show('address')} multiline minRows={2} />
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label={t('İlçe')} value={f.district} onChange={set('district')} fullWidth />
              <TextField label={t('İl')} value={f.city} onChange={set('city')} error={!!show('city')} helperText={show('city')} fullWidth />
              <TextField label={t('Posta kodu')} value={f.postalCode} onChange={set('postalCode')} error={!!show('postalCode')} helperText={show('postalCode')} inputProps={{ inputMode: 'numeric', maxLength: 5 }} fullWidth />
            </Stack>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label={t('Fatura e-postası')} type="email" value={f.email} onChange={set('email')} error={!!show('email')} helperText={show('email')} fullWidth />
              <TextField label={t('Telefon (isteğe bağlı)')} type="tel" value={f.phone} onChange={set('phone')} error={!!show('phone')} helperText={show('phone')} fullWidth />
            </Stack>
            <Box>
              <Button type="submit" variant="contained" disabled={save.isPending}>
                {t('Kaydet')}
              </Button>
            </Box>
          </Stack>
        </form>
      </CardContent>
    </Card>
  );
}

function PaymentsCard({ payments }: { payments: Payment[] }) {
  return (
    <Card>
      <CardContent>
        <Typography variant="h6" component="h2" sx={{ mb: 1 }}>
          {t('Ödemeler')}
        </Typography>
        {paymentsSummary(payments, new Date()).length > 0 && (
          <Typography variant="body2" color="text.secondary" aria-label={t('Ödeme özeti')} sx={{ mb: 1.5 }}>
            {paymentsSummary(payments, new Date()).join(' ')}
          </Typography>
        )}
        {payments.length === 0 ? (
          <Typography color="text.secondary">{t('Henüz ödeme yok.')}</Typography>
        ) : (
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small" aria-label={t('Ödemeler')}>
              <TableHead>
                <TableRow>
                  <TableCell>{t('Tarih')}</TableCell>
                  <TableCell>{t('Açıklama')}</TableCell>
                  <TableCell>{t('Dönem')}</TableCell>
                  <TableCell align="right">{t('Tutar (KDV dahil)')}</TableCell>
                  <TableCell>{t('Durum')}</TableCell>
                  <TableCell>{t('Fatura')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {payments.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell>{day(p.createdAt)}</TableCell>
                    <TableCell>
                      {p.kind === 'CARD_UPDATE'
                        ? p.refundedAt ? t('{tur} (iade edildi)', { tur: t(KIND_LABEL[p.kind]) }) : t(KIND_LABEL[p.kind])
                        : p.kind === 'AI_CREDITS'
                        ? t('{tur}, {n} kredi', { tur: t(KIND_LABEL[p.kind]), n: fmtNumber(p.aiCredits ?? 0) })
                        : (t('{tur}, {n} şube', { tur: t(KIND_LABEL[p.kind]), n: p.branchCount }) + (p.modules?.length ? ` + ${moduleList(p.modules)}` : ''))}
                      {p.failureReason && (
                        <Typography variant="caption" color="error" component="div">
                          {p.failureReason}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell>{p.kind === 'CARD_UPDATE' || p.kind === 'AI_CREDITS' ? '–' : `${day(p.periodStart)} – ${day(p.periodEnd)}`}</TableCell>
                    <TableCell align="right">{tl(p.totalKurus)}</TableCell>
                    <TableCell>
                      <Chip size="small" label={t(PAYMENT_STATUS[p.status].label)} color={PAYMENT_STATUS[p.status].color} />
                    </TableCell>
                    <TableCell>{invoiceText(p)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        )}
      </CardContent>
    </Card>
  );
}

