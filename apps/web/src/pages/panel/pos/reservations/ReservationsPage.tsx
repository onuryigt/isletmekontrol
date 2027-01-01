/** Rezervasyonlar: günün listesi, bekleme listesi, onay bekleyen istekler. Misafiri masaya kasadaki terminal oturtur. */
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { Alert, Box, Button, Card, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../../components/common';
import { SectionCard, type Status, StatusBadge } from '../../../../components/ui';
import { t } from '../../../../i18n';
import { fmtDay, fmtLongDay, fmtNumber } from '../../../../lib/format';
import { clockIn, phoneText, preorderCount, type PreorderItem, preorderLine, RESERVATION_STATUS_LABEL, type Reservation, type ReservationDay, type ReservationStatus, shiftDay, useReservationBranches, useReservationDay, useReservationWrite } from '../../../../lib/reservations';
import { useSharedBranch } from '../../../../lib/sharedBranch';
import { whatsappLink } from '../../../../lib/whatsapp';
import { BranchPicker, NoUnits } from '../common';
import { GuestDialog } from './GuestDialog';
import { guestMessage, queueMessage, shopName } from './guestMessage';
import { OnlinePageDialog } from './OnlinePageDialog';
import { type FormMode, ReservationForm } from './ReservationForm';
import { ResultsDialog } from './ResultsDialog';

const CLOSED: ReservationStatus[] = ['CANCELLED', 'REJECTED', 'NO_SHOW', 'CLOSED'];
const TONE: Record<ReservationStatus, Status> = {
  PENDING: 'behind', WAITING: 'behind', CONFIRMED: 'ahead', SEATED: 'ahead', COMPLETED: 'info', TICKET_CANCELLED: 'critical', CANCELLED: 'info', REJECTED: 'info', NO_SHOW: 'critical', CLOSED: 'info',
};
type CloseKind = 'cancel' | 'reject' | 'no-show';
const noon = (day: string) => `${day}T12:00:00`;

function CloseDialog({ branchId, r, kind, onClose }: { branchId: string; r: Reservation; kind: CloseKind; onClose(): void }) {
  const [reason, setReason] = useState('');
  const save = useReservationWrite(branchId);
  const text = {
    cancel: { title: t('Rezervasyon iptal edilsin mi?'), go: t('Rezervasyonu iptal et') },
    reject: { title: t('İstek reddedilsin mi?'), go: t('İsteği reddet') },
    'no-show': { title: t('Misafir gelmedi mi?'), go: t('Gelmedi işaretle') },
  }[kind];
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="rez-kapat">
      <DialogTitle id="rez-kapat">{text.title}</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <Typography variant="body2">{r.name} · {fmtDay(noon(r.day))} {r.time} · {t('{n} kişi', { n: r.partySize })}. {t('Masası boşalır; yanlış olduysa saati geçmeden geri açabilirsiniz.')}</Typography>
          <TextField size="small" label={t('Neden (isteğe bağlı)')} value={reason} onChange={(e) => setReason(e.target.value)} disabled={save.uncertain} fullWidth slotProps={{ htmlInput: { maxLength: 200 } }} />
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button color="error" variant="contained" disabled={save.isPending} onClick={() => save.mutate({ path: `/${r.id}/${kind}`, body: { version: r.version, ...(reason.trim() ? { reason: reason.trim() } : {}) } }, { onSuccess: onClose })}>{text.go}</Button>
      </DialogActions>
    </Dialog>
  );
}

/** Yorum yazmamış misafire gönderilecek bağlantı. Kopyalanamazsa adres seçilebilir biçimde görünür. */
function ReviewLink({ url }: { url: string }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  return (
    <Box>
      <Button size="small" sx={{ px: 0, minWidth: 0 }} onClick={async () => { try { await navigator.clipboard.writeText(url); setCopied(true); } catch { setCopied(false); } }}>{t('Yorum bağlantısını kopyala')}</Button>
      {copied === true && <Typography variant="body2" color="text.secondary" role="status">{t('Bağlantı kopyalandı. Misafire gönderin; puanı ve yorumu burada görünür.')}</Typography>}
      {copied === false && <TextField size="small" fullWidth label={t('Yorum bağlantısı')} value={url} onFocus={(e) => e.target.select()} slotProps={{ htmlInput: { readOnly: true, dir: 'ltr' } }} />}
    </Box>
  );
}

interface RowActions { onForm(mode: FormMode, r: Reservation): void; onEnd(kind: CloseKind, r: Reservation): void; onGuest(id: string): void }

function ReservationRow({ r, d, shop, onForm, onEnd, onGuest }: { r: Reservation; d: ReservationDay; shop: string } & RowActions) {
  const now = Date.parse(d.serverNow);
  const waiting = r.status === 'WAITING';
  const closed = CLOSED.includes(r.status);
  const message = r.guest ? guestMessage(r, shop, now) : null;
  const queue = r.guest ? queueMessage(r, shop) : null;
  const warnings = [
    r.late && t('Gecikti'),
    r.tableBusy && t('Masasında açık adisyon var'),
    r.tableRemoved && t('Masası kaldırıldı, başka masa verin'),
    r.seatsShort && t('Sandalye yetmiyor'),
    r.guest?.blocked && t('Engellenmiş misafir'),
  ].filter(Boolean);
  const fit = waiting ? d.waiting?.parties.find((x) => x.id === r.id) : undefined;
  const waited = Math.max(0, Math.floor((now - Date.parse(r.createdAt)) / 60_000));
  return (
    <Card variant="outlined" component="li" role="group" aria-label={`${r.time} ${r.name}`} sx={{ p: 1.5, listStyle: 'none', opacity: closed ? 0.75 : 1 }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
        <Box sx={{ minWidth: 104 }}>
          <Typography variant="h6" component="p" sx={{ lineHeight: 1.2 }}>{waiting ? t('{n} dk', { n: waited }) : r.time}</Typography>
          <Typography variant="caption" color="text.secondary">
            {waiting ? t('bekliyor') : t('{saat} bitiş', { saat: clockIn(r.endsAt, d.timezone).time })}
            {!waiting && r.day !== d.day && ` · ${fmtDay(noon(r.day))}`}
          </Typography>
        </Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
            <Typography sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{r.name}</Typography>
            <StatusBadge status={TONE[r.status]} label={t(RESERVATION_STATUS_LABEL[r.status])} />
            {r.online && <StatusBadge status="info" label={t('İnternetten')} />}
          </Stack>
          <Typography variant="body2">
            {[t('{n} kişi', { n: r.partySize }), r.tables.length ? r.tables.map((x) => x.name).join(' + ') : waiting ? null : t('Masa verilmedi'), r.ticket && t('Adisyon {no}', { no: r.ticket.number })].filter(Boolean).join(' · ')}
          </Typography>
          {fit && (fit.tables.length > 0
            ? <StatusBadge status="ahead" label={t('{masa} şimdi boş', { masa: fit.tables.map((x) => x.name).join(' + ') })} />
            : fit.minutes ? <Typography variant="body2" color="text.secondary">{t('Yaklaşık {n} dk sonra masa boşalır', { n: fit.minutes })}</Typography> : null)}
          {r.guest && (
            <Button size="small" sx={{ px: 0, minWidth: 0, textAlign: 'left' }} aria-label={t('{ad} kartını aç', { ad: r.guest.name })} onClick={() => onGuest(r.guest!.id)}>
              {[phoneText(r.guest.phone), r.guest.visits ? t('{n} ziyaret', { n: r.guest.visits }) : null, r.guest.noShows ? t('{n} kez gelmedi', { n: r.guest.noShows }) : null].filter(Boolean).join(' · ')}
            </Button>
          )}
          {[r.note, r.guest?.note].filter(Boolean).map((n, i) => <Typography key={i} variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{n}</Typography>)}
          {!!r.preorder?.items.length && (
            <Box component="section" aria-label={t('Önceden seçtikleri')} sx={{ mt: 0.5 }}>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>{t('Önceden seçtikleri')}</Typography>
              {r.preorder.items.map((x, i) => <Typography key={i} variant="body2" sx={{ overflowWrap: 'anywhere' }}>{preorderLine(x)}</Typography>)}
              {!!r.preorder.missing?.length && <Typography variant="body2" color="warning.main">{t('Adisyona eklenemedi: {adlar}', { adlar: r.preorder.missing.join(', ') })}</Typography>}
            </Box>
          )}
          {r.review && (
            <Box sx={{ mt: 0.5 }}>
              <StatusBadge status={r.review.stars > 3 ? 'ahead' : r.review.stars > 2 ? 'behind' : 'critical'} label={`${r.review.stars}/5`} />
              {r.review.comment && <Typography variant="body2" sx={{ overflowWrap: 'anywhere', whiteSpace: 'pre-line' }}>{r.review.comment}</Typography>}
            </Box>
          )}
          {r.reviewUrl && <ReviewLink url={r.reviewUrl} />}
          {closed && (r.closedByName || r.closeReason) && <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{[r.closedByName, r.closeReason].filter(Boolean).join(' · ')}</Typography>}
          {!closed && warnings.length > 0 && (
            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mt: 0.5 }}>
              {warnings.map((w) => <StatusBadge key={String(w)} status="critical" label={String(w)} />)}
            </Stack>
          )}
        </Box>
        <Stack direction="row" useFlexGap flexWrap="wrap" alignItems="center" sx={{ '& .MuiButton-root': { minHeight: 44 } }}>
          {r.status === 'PENDING' && <Button variant="contained" onClick={() => onForm('confirm', r)}>{t('Onayla')}</Button>}
          {r.status === 'PENDING' && <Button color="error" onClick={() => onEnd('reject', r)}>{t('Reddet')}</Button>}
          {waiting && <Button variant="contained" onClick={() => onForm('confirm', r)}>{t('Masa ver')}</Button>}
          {['PENDING', 'WAITING', 'CONFIRMED', 'SEATED'].includes(r.status) && <Button onClick={() => onForm('edit', r)}>{t('Düzelt')}</Button>}
          {r.status === 'CONFIRMED' && Date.parse(r.startsAt) <= now && <Button onClick={() => onEnd('no-show', r)}>{t('Gelmedi')}</Button>}
          {['WAITING', 'CONFIRMED', 'TICKET_CANCELLED'].includes(r.status) && <Button color="error" onClick={() => onEnd('cancel', r)}>{t('İptal et')}</Button>}
          {queue && <Button component="a" href={whatsappLink(r.guest!.phone, queue).href} target="_blank" rel="noopener noreferrer">{t('Sıra sayfasını WhatsApp’tan yaz')}</Button>}
          {message && <Button component="a" href={whatsappLink(r.guest!.phone, message.text).href} target="_blank" rel="noopener noreferrer">{message.label}</Button>}
          {['CANCELLED', 'REJECTED', 'NO_SHOW', 'TICKET_CANCELLED'].includes(r.status) && Date.parse(r.endsAt) > now && <Button onClick={() => onForm('confirm', r)}>{t('Geri aç')}</Button>}
        </Stack>
      </Stack>
    </Card>
  );
}

function Rows({ items, label, ...rest }: { items: Reservation[]; label: string; d: ReservationDay; shop: string } & RowActions) {
  return <Stack component="ul" spacing={1} aria-label={label} sx={{ m: 0, p: 0 }}>{items.map((r) => <ReservationRow key={r.id} r={r} {...rest} />)}</Stack>;
}

/** Kapıdaki misafire söylenecek süre, sıradakilerden sonrası. Herkese yer varken yazılmaz. */
function WalkIns({ d }: { d: ReservationDay }) {
  const known = d.waiting?.walkIns.filter((x) => x.minutes !== null) ?? [];
  if (!known.some((x) => x.minutes! > 0)) return null;
  return (
    <Box role="group" aria-label={t('Şimdi gelene söylenecek süre')}>
      <Typography variant="body2">
        {t('Şimdi gelene söylenecek süre')}: {known.map((x) => `${t('{n} kişi', { n: x.partySize })} ${x.minutes ? t('yaklaşık {n} dk', { n: x.minutes }) : t('hemen')}`).join(' · ')}
      </Typography>
      {d.waiting!.usualMinutes !== null && <Typography variant="caption" color="text.secondary">{t('Son 4 haftada masalar çoğunlukla {n} dk oturdu; tahmindir.', { n: d.waiting!.usualMinutes })}</Typography>}
    </Box>
  );
}

/** Günün onaylı rezervasyonlarında önceden seçilenlerin toplamı: mutfak hazırlığını buna göre yapar. */
function PreorderTotals({ items }: { items: Reservation[] }) {
  const totals = new Map<string, PreorderItem>();
  for (const x of items.filter((r) => r.status === 'CONFIRMED').flatMap((r) => r.preorder?.items ?? [])) totals.set((x.kg ? 'kg ' : '') + x.name, { ...x, quantity: (totals.get((x.kg ? 'kg ' : '') + x.name)?.quantity ?? 0) + x.quantity });
  if (!totals.size) return null;
  return <Typography variant="body2">{t('Önceden seçilenler')}: {[...totals.values()].sort((a, b) => b.quantity - a.quantity).map(preorderCount).join(' · ')}</Typography>;
}

function Day({ branchId, shop }: { branchId: string; /** İletide yazan işletme ve şube adı. */ shop: string }) {
  const [day, setDay] = useState('');
  const [showClosed, setShowClosed] = useState(false);
  const [form, setForm] = useState<{ mode: FormMode; r?: Reservation } | null>(null);
  const [ending, setEnding] = useState<{ kind: CloseKind; r: Reservation } | null>(null);
  const [guestId, setGuestId] = useState<string | null>(null);
  const [settings, setSettings] = useState(false);
  const [results, setResults] = useState(false);
  const q = useReservationDay(branchId, day);
  const d = q.data;
  if (!d) {
    return q.error ? (
      <>
        <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
        {day && <Button sx={{ alignSelf: 'flex-start' }} onClick={() => setDay('')}>{t('Bugün')}</Button>}
      </>
    ) : <Loading />;
  }
  // Yeni gün yüklenirken eldeki kayıtlar önceki günündür: gün düğmeleri kalır, kayıtlar ve işlemleri gösterilmez.
  const loading = q.isPlaceholderData;
  const shown = day || d.day;
  const waiting = d.items.filter((r) => r.status === 'WAITING').sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  // İstekler günden bağımsız kendi bölümündedir; aynı kayıt iki yerde durmasın.
  const booked = d.items.filter((r) => !['WAITING', 'PENDING'].includes(r.status) && !CLOSED.includes(r.status));
  const closed = d.items.filter((r) => CLOSED.includes(r.status));
  const stars = booked.flatMap((r) => (r.review ? [r.review.stars] : []));
  const expired = d.items.filter((r) => r.status === 'PENDING' && !d.requests.some((x) => x.id === r.id));
  const actions: RowActions & { d: ReservationDay; shop: string } = { d, shop, onForm: (mode, r) => setForm({ mode, r }), onEnd: (kind, r) => setEnding({ kind, r }), onGuest: setGuestId };
  return (
    <>
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
        <IconButton aria-label={t('Önceki gün')} onClick={() => setDay(shiftDay(shown, -1))}><ChevronLeftIcon /></IconButton>
        <TextField data-tour="c-rez-gun" size="small" type="date" label={t('Gün')} value={shown} onChange={(e) => e.target.value && setDay(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
        <IconButton aria-label={t('Sonraki gün')} onClick={() => setDay(shiftDay(shown, 1))}><ChevronRightIcon /></IconButton>
        {shown !== d.today && <Button onClick={() => setDay('')}>{t('Bugün')}</Button>}
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>{fmtLongDay(noon(shown))}</Typography>
        {d.results && <Button onClick={() => setResults(true)}>{t('Sonuçlar')}</Button>}
        <Button onClick={() => setSettings(true)}>{t('İnternet sayfası')}</Button>
        <Button data-tour="c-rez-al" variant="contained" onClick={() => setForm({ mode: 'create' })}>{t('Rezervasyon al')}</Button>
      </Stack>
      <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
      {loading && <Loading />}
      {!loading && <WalkIns d={d} />}
      {!loading && <PreorderTotals items={booked} />}
      {!loading && d.requests.length > 0 && (
        <SectionCard title={t('Onay bekleyen istekler')} subtitle={t('Bütün günlerden; onaylanana kadar masa tutmaz.')}>
          <Rows items={d.requests} label={t('Onay bekleyen istekler')} {...actions} />
        </SectionCard>
      )}
      {!loading && waiting.length > 0 && (
        <SectionCard title={t('Bekleme listesi')} subtitle={t('{n} misafir, ilk gelen üstte.', { n: waiting.length })}>
          <Rows items={waiting} label={t('Bekleme listesi')} {...actions} />
        </SectionCard>
      )}
      {!loading && <Box data-tour="c-rez-liste">
        <SectionCard title={t('Rezervasyonlar')} subtitle={booked.length ? [
          t('{n} rezervasyon, {kisi} kişi', { n: booked.length, kisi: booked.reduce((s, r) => s + r.partySize, 0) }),
          stars.length ? t('puan {puan} ({n} yorum)', { puan: fmtNumber(stars.reduce((a, b) => a + b, 0) / stars.length, 1), n: stars.length }) : null,
        ].filter(Boolean).join(' · ') : undefined}>
          {booked.length ? <Rows items={booked} label={t('Rezervasyonlar')} {...actions} /> : <EmptyState title={t('Bu günde rezervasyon yok')} text={t('Telefonla ya da kapıda alınan rezervasyonu "Rezervasyon al" ile yazın.')} />}
          {closed.length + expired.length > 0 && (
            <Button sx={{ mt: 1 }} onClick={() => setShowClosed(!showClosed)} aria-expanded={showClosed}>
              {showClosed ? t('Kapananları gizle') : t('Kapananları göster ({n})', { n: closed.length + expired.length })}
            </Button>
          )}
          {showClosed && <Box sx={{ mt: 1 }}><Rows items={[...expired, ...closed]} label={t('Kapananlar')} {...actions} /></Box>}
        </SectionCard>
      </Box>}
      <Alert severity="info">{t('Misafiri masaya satış ekranındaki terminalden oturtun; adisyon orada açılır.')}</Alert>
      {form && <ReservationForm branchId={branchId} d={d} shown={shown} mode={form.mode} r={form.r} offer={form.mode === 'confirm' ? d.waiting?.parties.find((x) => x.id === form.r?.id)?.tables.map((x) => x.id) : undefined} onClose={() => setForm(null)} />}
      {ending && <CloseDialog branchId={branchId} r={ending.r} kind={ending.kind} onClose={() => setEnding(null)} />}
      {settings && <OnlinePageDialog branchId={branchId} onClose={() => setSettings(false)} />}
      {results && <ResultsDialog branchId={branchId} timezone={d.timezone} onGuest={setGuestId} onClose={() => setResults(false)} />}
      {guestId && <GuestDialog branchId={branchId} id={guestId} onClose={() => setGuestId(null)} />}
    </>
  );
}

export function ReservationsPage() {
  const branches = useReservationBranches();
  const [stored, setBranchId] = useSharedBranch(branches.data);
  if (branches.isPending) return <Loading />;
  if (branches.error) return <ErrorAlert error={branches.error} onRetry={() => branches.refetch()} />;
  const branch = branches.data.find((b) => b.id === stored) ?? branches.data[0];
  if (!branch) return <NoUnits />;
  return (
    <>
      <PageHeader title={t('Rezervasyonlar')} subtitle={t('Günün rezervasyonları, bekleme listesi ve misafir kartları.')} action={<BranchPicker branches={branches.data} value={branch.id} onChange={setBranchId} />} />
      <Stack spacing={2} key={branch.id}><Day branchId={branch.id} shop={shopName(branch)} /></Stack>
    </>
  );
}
