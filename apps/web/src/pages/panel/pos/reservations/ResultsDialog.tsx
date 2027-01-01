/** Rezervasyonların sonucu: son 90 günde kaçı gelmedi, en çok hangi grupta, önümüzdeki hafta kim aranmalı. */
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Link, Stack, Typography } from '@mui/material';
import type { ReactNode } from 'react';

import { EmptyState, ErrorAlert, Loading } from '../../../../components/common';
import { t } from '../../../../i18n';
import { WEEKDAY_LONG } from '../../../../lib/availability';
import { fmtDate, fmtDay, fmtMoneyWhole, fmtPct } from '../../../../lib/format';
import { clockIn, phoneText, type ReservationResults, useReservationResults } from '../../../../lib/reservations';
import { useNarrow } from '../common';

type Group = ReservationResults['worst'][number];
function groupName({ kind, key }: Group): string {
  if (kind === 'DAY') return t(WEEKDAY_LONG[Number(key)]);
  if (kind === 'HOUR') return t('Saat {bas} ile {son} arası', { bas: `${key.padStart(2, '0')}:00`, son: `${String((Number(key) + 1) % 24).padStart(2, '0')}:00` });
  if (kind === 'PARTY') return t('{n} kişilik rezervasyonlar', { n: key.replace('-', '–') });
  if (kind === 'SOURCE') return key === 'ONLINE' ? t('İnternetten alınanlar') : t('Telefonla ya da kapıda alınanlar');
  return { SAME: t('Aynı gün alınanlar'), NEAR: t('1–2 gün önce alınanlar'), WEEK: t('3–6 gün önce alınanlar'), LONG: t('Bir hafta ve daha önce alınanlar') }[key] ?? key;
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return <Box component="section" aria-label={title}><Typography variant="subtitle1" component="h3">{title}</Typography>{children}</Box>;
}
const List = ({ children }: { children: ReactNode }) => <Stack component="ul" spacing={1} sx={{ m: 0, p: 0, listStyle: 'none' }}>{children}</Stack>;

function Spend({ r }: { r: ReservationResults }) {
  const s = r.spend;
  if (!s?.guests) return null;
  const each = s.amount / s.guests, lost = Math.round(each * r.lostGuests);
  return (
    <Typography variant="body2" color="text.secondary">
      {[
        t('Rezervasyonlu masada kişi başı {tutar}', { tutar: fmtMoneyWhole(Math.round(each)) }) + (s.otherGuests ? `, ${t('ötekilerde {tutar}', { tutar: fmtMoneyWhole(Math.round(s.otherAmount / s.otherGuests)) })}` : ''),
        lost > 0 && t('Gelmeyen {n} kişi aynı harcasaydı yaklaşık {tutar} olurdu', { n: r.lostGuests, tutar: fmtMoneyWhole(lost) }),
      ].filter(Boolean).map((x) => `${x}.`).join(' ')}
    </Typography>
  );
}

function Body({ r, timezone, onGuest }: { r: ReservationResults; timezone: string; onGuest(id: string): void }) {
  const total = r.came + r.noShow;
  if (!total && !r.cancelled && !r.unmarked && !r.queue && !r.calls.length) return <EmptyState title={t('Son {n} günde sonuçlanan rezervasyon yok', { n: r.days })} text={t('Rezervasyonlar geldi ya da gelmedi olarak işaretlendikçe burada toplanır.')} />;
  return (
    <Stack spacing={2.5}>
      <Box>
        <Typography variant="h6" component="p">{t('{geldi} geldi, {gelmedi} gelmedi', { geldi: r.came, gelmedi: r.noShow })}{total > 0 && r.measured && ` (${fmtPct((r.noShow / total) * 100, 0)})`}</Typography>
        <Typography variant="body2" color="text.secondary">{[`${fmtDate(r.from)} – ${fmtDate(r.to)}`, r.cancelled > 0 && t('{n} iptal edilen rezervasyon', { n: r.cancelled })].filter(Boolean).join(' · ')}</Typography>
        <Spend r={r} />
      </Box>
      {r.unmarked > 0 && <Alert severity="warning">{t('{n} rezervasyonun sonucu işaretlenmemiş, orana girmedi. Bundan sonra gelenleri kasada rezervasyondan oturtun, gelmeyenlere "Gelmedi" deyin.', { n: r.unmarked })}{!r.measured && ` ${t('İşaretsiz çok olduğu için gelmeme oranı yazılmıyor.')}`}</Alert>}
      {r.worst.length > 0 && (
        <Part title={t('En çok gelinmeyenler')}>
          <List>
            {r.worst.map((g) => (
              <Stack key={g.kind + g.key} component="li" direction="row" justifyContent="space-between" spacing={2}>
                <Typography variant="body2">{groupName(g)}</Typography>
                <Typography variant="body2" sx={{ textAlign: 'right' }}>{t('{n} rezervasyon, {gelmedi} gelmedi', { n: g.total, gelmedi: g.noShow })} ({fmtPct((g.noShow / g.total) * 100, 0)})</Typography>
              </Stack>
            ))}
          </List>
          {r.worst.some((g) => g.key !== 'SAME') && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>{t('Bu rezervasyonları bir gün önce arayıp geleceklerini sorun.')}</Typography>}
        </Part>
      )}
      {r.calls.length > 0 && (
        <Part title={t('Önümüzdeki hafta aranacaklar')}>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{t('Önümüzdeki günlerde rezervasyonu olan ve daha önceki bir rezervasyonuna gelmemiş misafirler.')}</Typography>
          <List>
            {r.calls.map((c) => {
              const at = clockIn(c.startsAt, timezone);
              return (
                <Stack key={c.id} component="li" direction="row" useFlexGap flexWrap="wrap" alignItems="center" justifyContent="space-between" columnGap={2}>
                  <Box sx={{ minWidth: 0 }}>
                    <Button size="small" sx={{ px: 0, minWidth: 0, textAlign: 'left', overflowWrap: 'anywhere' }} aria-label={t('{ad} kartını aç', { ad: c.name })} onClick={() => onGuest(c.guestId)}>{c.name}</Button>
                    <Typography variant="body2" color="text.secondary">{[`${fmtDay(`${at.day}T12:00:00`)} ${at.time}`, t('{n} kişi', { n: c.partySize }), t('{n} kez gelmedi', { n: c.noShows }), c.visits > 0 && t('{n} ziyaret', { n: c.visits })].filter(Boolean).join(' · ')}</Typography>
                  </Box>
                  {c.phone && <Link href={`tel:+${c.phone.replace(/^\+/, '')}`} variant="body2" dir="ltr" sx={{ py: 1.5 }}>{phoneText(c.phone)}</Link>}
                </Stack>
              );
            })}
          </List>
          {r.callCount > r.calls.length && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>{t('En yakın {n} tanesi gösterilir; toplam {toplam}.', { n: r.calls.length, toplam: r.callCount })}</Typography>}
        </Part>
      )}
      {r.queue && (
        <Part title={t('Bekleme listesi')}>
          <Typography variant="body2">{[t('{n} misafir oturdu, {vazgecen} oturmadan çıktı', { n: r.queue.seated, vazgecen: r.queue.left }), r.queue.unmarked > 0 && t('sonucu işaretlenmemiş: {n}', { n: r.queue.unmarked }), r.queue.minutes !== null && t('çoğunlukla {n} dk beklendi', { n: r.queue.minutes })].filter(Boolean).join(' · ')}</Typography>
        </Part>
      )}
    </Stack>
  );
}

export function ResultsDialog({ branchId, timezone, onGuest, onClose }: { branchId: string; timezone: string; onGuest(id: string): void; onClose(): void }) {
  const q = useReservationResults(branchId);
  const narrow = useNarrow();
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth fullScreen={narrow} aria-labelledby="rez-sonuc">
      <DialogTitle id="rez-sonuc">{t('Rezervasyonların sonucu')}</DialogTitle>
      <DialogContent>{q.data ? <Body r={q.data} timezone={timezone} onGuest={onGuest} /> : q.error ? <ErrorAlert error={q.error} onRetry={() => q.refetch()} /> : <Loading />}</DialogContent>
      <DialogActions><Button onClick={onClose}>{t('Kapat')}</Button></DialogActions>
    </Dialog>
  );
}
