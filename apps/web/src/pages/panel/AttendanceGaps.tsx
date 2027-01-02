/**
 * Tamamlanacak kayıtlar: unutulan çıkış ve kasada çalıştığı hâlde giriş çıkışı
 * olmayan vardiya. Saat önerisi vardiya bitişine, kasadaki son işleme ve
 * kişinin alıştığı süreye dayanır; yönetici onaylar
 * (docs/sozlesme/tamamlanacak-kayitlar.md).
 */
import { Alert, Box, Button, Stack, Typography } from '@mui/material';
import { useId, useState } from 'react';

import { ConfirmDialog, ErrorAlert } from '../../components/common';
import { t } from '../../i18n';
import { isOldServer } from '../../lib/accountCollection';
import { fmtDay, fmtDuration, timeOf } from '../../lib/format';
import { type RangeParams, useAccountMutation, useAccountQuery } from '../../lib/queries';
import { linkLost, notSentText } from '../../lib/safePost';

export interface AttendanceGap {
  kind: 'NO_CLOCK_OUT' | 'NO_RECORD';
  id: string;
  recordId: string | null;
  membershipId: string;
  personName: string;
  branchId: string;
  branchName: string;
  at: string;
  shift: { startsAt: string; endsAt: string } | null;
  till: { first: string; last: string; count: number } | null;
  usualOut: string | null;
  /** Kayıttaki giriş aslında çıkış: kişi girişi unutup çıkarken okutmuş. Öneri iki saati birden yazar. */
  swapped?: boolean;
  suggest: { clockInAt: string; clockOutAt: string; sure: boolean; minutes: number } | null;
}

const FIRST = 3;
const span = (a: string, b: string) => `${timeOf(a)}–${timeOf(b)}`;

/** Önerinin dayanağı; düzeltme geçmişine de bu yazılır. */
function evidence(g: AttendanceGap): string {
  return [
    g.shift && (g.kind === 'NO_CLOCK_OUT' && !g.swapped ? t('vardiya bitişi {saat}', { saat: timeOf(g.shift.endsAt) }) : t('vardiya {saat}', { saat: span(g.shift.startsAt, g.shift.endsAt) })),
    // Girişten önceki işlemler "son işlem" değildir; aralık olarak yazılır.
    g.till && (g.kind === 'NO_CLOCK_OUT' && g.till.last >= g.at ? t('kasada son işlem {saat}', { saat: timeOf(g.till.last) }) : t('kasada {n} işlem, {saat}', { n: g.till.count, saat: span(g.till.first, g.till.last) })),
    g.usualOut && t('genelde {saat} gibi çıkıyor', { saat: timeOf(g.usualOut) }),
  ].filter(Boolean).join(', ');
}

const suggestion = (g: AttendanceGap) => (g.swapped ? t('Giriş {giris}, çıkış {cikis} yaz', { giris: timeOf(g.suggest!.clockInAt), cikis: timeOf(g.suggest!.clockOutAt) }) : g.kind === 'NO_CLOCK_OUT' ? t('Çıkışı {saat} yaz', { saat: timeOf(g.suggest!.clockOutAt) }) : t('{saat} kaydını ekle', { saat: span(g.suggest!.clockInAt, g.suggest!.clockOutAt) }));
const sure = (g: AttendanceGap) => !!g.suggest?.sure;

export function AttendanceGaps({ params, enabled, onManual }: { params: RangeParams; enabled: boolean; onManual(g: AttendanceGap): void }) {
  const id = useId();
  const [all, setAll] = useState(false);
  const [chosen, setChosen] = useState<AttendanceGap[] | null>(null);
  const [result, setResult] = useState<{ done: number; failed: string[] } | null>(null);
  const q = useAccountQuery<{ items: AttendanceGap[] }>('attendance', `/attendance/gaps?${new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => !!e[1]))}`, enabled, ['gaps', params]);
  const save = useAccountMutation(async (api, gaps: AttendanceGap[]) => {
    const failed: string[] = [];
    // Sırayla: birinin çakışması ötekileri durdurmaz.
    // Eskiden yeniye: açık kalan eski kayıt, sonraki günün kaydını çakışmış gösterir.
    const queue = [...gaps].sort((a, b) => a.at.localeCompare(b.at));
    for (const [i, g] of queue.entries()) {
      const s = g.suggest!;
      try {
        if (g.recordId) await api.patch(`/attendance/${g.recordId}`, { ...(g.swapped ? { clockInAt: s.clockInAt } : {}), clockOutAt: s.clockOutAt, reason: g.swapped ? t('Çıkışta okutulan giriş: {dayanak}', { dayanak: evidence(g) }) : t('Unutulan çıkış: {dayanak}', { dayanak: evidence(g) }), onlyIfMissing: true });
        else await api.post('/attendance', { membershipId: g.membershipId, branchId: g.branchId, clockInAt: s.clockInAt, clockOutAt: s.clockOutAt, reason: t('Unutulan giriş çıkış: {dayanak}', { dayanak: evidence(g) }) });
      } catch (e) {
        failed.push(`${g.personName}, ${fmtDay(g.at)}: ${e instanceof Error ? e.message : ''}`);
        if (linkLost(e)) {
          failed.push(...queue.slice(i + 1).map((x) => `${x.personName}, ${fmtDay(x.at)}: ${notSentText()}`));
          break;
        }
      }
    }
    return { done: gaps.length - failed.length, failed };
  }, ['attendance', 'attendance-me', 'attendance-corrections']);

  if (q.error) return isOldServer(q.error) ? null : <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />;
  const items = q.data?.items ?? [];
  if (!items.length && !result) return null;
  const ready = items.filter(sure);
  const total = (gs: AttendanceGap[]) => fmtDuration(gs.reduce((n, g) => n + (g.suggest?.minutes ?? 0), 0));
  const ask = (gs: AttendanceGap[]) => {
    setResult(null);
    setChosen(gs);
  };
  const one = chosen?.length === 1 ? chosen[0] : null;
  return (
    <Box component="section" aria-labelledby={id} sx={{ mb: 2.5 }}>
      <Typography id={id} variant="h6" component="h2">{t('Tamamlanacak kayıtlar')}</Typography>
      {result && (
        <Alert severity={result.failed.length ? 'warning' : 'success'} onClose={() => setResult(null)} sx={{ my: 1 }}>
          {result.done > 0 && <div>{t('{n} kayıt tamamlandı.', { n: result.done })}</div>}
          {result.failed.map((f) => <div key={f}>{f}</div>)}
        </Alert>
      )}
      {items.length > 0 && <Typography variant="body2" color="text.secondary">{t('Bu kayıtlar tamamlanana kadar süreleri puantaja girmez.')}</Typography>}
      {ready.length > 1 && <Button variant="outlined" onClick={() => ask(ready)} sx={{ minHeight: 44, my: 1 }}>{t('Dayanağı sağlam {n} kaydı birlikte tamamla', { n: ready.length })}</Button>}
      <Box component="ul" sx={{ listStyle: 'none', m: 0, mt: 0.5, p: 0 }}>
        {(all ? items : items.slice(0, FIRST)).map((g) => {
          const about = `${g.personName}, ${fmtDay(g.at)}`;
          const why = evidence(g);
          return (
            <Box component="li" key={g.id} sx={{ py: 1, borderTop: 1, borderColor: 'divider' }}>
              <Typography variant="body2" fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>{g.personName}</Typography>
              <Typography variant="body2">{g.branchName} · {fmtDay(g.at)} · {g.kind === 'NO_CLOCK_OUT' ? t('giriş {giris}, çıkış yok', { giris: timeOf(g.at) }) : t('giriş çıkış kaydı yok')}</Typography>
              <Typography variant="body2" color="text.secondary">
                {why ? t('Dayanak: {dayanak}.', { dayanak: why }) : t('Saat önerecek dayanak yok: vardiyası ve kasada işlemi bulunamadı.')}
                {g.swapped && ` ${t('Giriş unutulmuş, okutulan saat çıkış görünüyor.')}`}
                {why && !sure(g) && ` ${t('Kesin değil, saati siz girin.')}`}
              </Typography>
              <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1} sx={{ mt: 0.5 }}>
                {sure(g) && <Button size="small" variant="outlined" onClick={() => ask([g])} aria-label={`${about}: ${suggestion(g)}`} sx={{ minHeight: 44 }}>{suggestion(g)}</Button>}
                <Button size="small" variant={sure(g) ? 'text' : 'outlined'} color="inherit" onClick={() => onManual(g)} aria-label={`${about}: ${sure(g) ? t('Başka saat gir') : t('Saati gir')}`} sx={{ minHeight: 44 }}>{sure(g) ? t('Başka saat gir') : t('Saati gir')}</Button>
              </Stack>
            </Box>
          );
        })}
      </Box>
      {items.length > FIRST && <Button size="small" onClick={() => setAll(!all)} aria-expanded={all} sx={{ minHeight: 44 }}>{all ? t('Daha az göster') : t('Hepsini göster ({n})', { n: items.length })}</Button>}
      {chosen && (
        <ConfirmDialog
          open
          title={one ? t('{ad} kaydı tamamlansın mı?', { ad: one.personName }) : t('{n} kayıt tamamlansın mı?', { n: chosen.length })}
          text={
            one
              ? t('{gun}, {saat}. Puantaja molasız {sure} girer. Dayanağı düzeltme geçmişine yazılır.', { gun: fmtDay(one.at), saat: span(one.suggest!.clockInAt, one.suggest!.clockOutAt), sure: total(chosen) })
              : t('Hepsi önerilen saatle yazılır, puantaja molasız toplam {sure} girer. Dayanakları düzeltme geçmişine yazılır.', { sure: total(chosen) })
          }
          confirmLabel={t('Tamamla')}
          busy={save.isPending}
          error={save.error}
          onConfirm={() => save.mutate(chosen, { onSuccess: (r) => { setResult(r); setChosen(null); } })}
          onClose={() => { save.reset(); setChosen(null); }}
        />
      )}
    </Box>
  );
}
