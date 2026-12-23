import { useCloseGuard } from './useCloseGuard';
import { Alert, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Stack, Typography } from '@mui/material';
import { useState } from 'react';
import { fmtDate } from '../../../lib/format';
import { useLanguage } from '../terminalLanguage';
import { countMoney } from './countMoney';
import { OpenList } from './Report';
import type { Count, MoneyShare, OfflineDay, State } from './types';

export function splitClose(state: State) {
  // Özellikle eski sunucuda endDay alanı tanınmazsa gün yanlışlıkla kapanır.
  const checks = state.tillControl;
  return typeof state.canFinishDay === 'boolean' && (state.finishBlock === null || typeof state.finishBlock === 'string') &&
    Array.isArray(state.unfinishedDays) && !!checks && Array.isArray(checks.offline?.queues) &&
    Array.isArray(state.tills) && state.tills.some(d => d.id === state.id && d.session?.id === state.session?.id) &&
    typeof state.canCloseTill === 'boolean' && typeof state.canFinalizeDay === 'boolean';
}

type Queue = OfflineDay['queues'][number];
// Onay cihaz, ödeme sayısı ve tutar içindir. Cihazın bildirim saati ya da adı değişince bozulmaz.
const sameQueue = (a: Queue, b: Queue) => a.terminalId === b.terminalId && a.payments === b.payments && a.amount === b.amount;

export function pendingQueues(state: State) {
  const queues = state.control.offline?.queues ?? [];
  const extra = state.tillControl?.offline?.queues ?? [];
  return [...queues, ...extra.filter(q => !queues.some(row => sameQueue(row, q)))];
}

/** Yeni durumda görülmemiş kuyruk yok. Boşalan cihaz onayı düşürmez. */
export function queuesCovered(seen: State, now: State) {
  const rows = pendingQueues(seen);
  return pendingQueues(now).every(q => rows.some(row => sameQueue(row, q)));
}

/** Ekranda görülen kuyruk. Alanı tanımayan sunucu isteği reddeder; `carryOpenTicketDays` desteği gösterir. */
export function seenQueues(state: State) {
  if (!Array.isArray(state.carryOpenTicketDays)) return {};
  return { offlineQueueSeen: pendingQueues(state).map(({ terminalId, payments, amount }) => ({ terminalId, payments, amount })) };
}

/** Sunucunun 409 ile döndürdüğü güncel kuyruk; biçimi tanınmıyorsa undefined. */
export function refusedQueues(details: unknown): Queue[] | undefined {
  const rows = (details as { queues?: unknown } | null | undefined)?.queues;
  if (!Array.isArray(rows)) return undefined;
  return rows.every(q => q && typeof q.terminalId === 'string' && typeof q.name === 'string' &&
    Number.isSafeInteger(q.payments) && Number.isSafeInteger(q.amount)) ? rows : undefined;
}

export function withQueues(state: State, queues: Queue[]): State {
  const none = { payments: { count: 0, amount: 0 }, unmatched: { count: 0, amount: 0 }, diffs: { count: 0, kept: 0, refunded: 0 } };
  return { ...state, control: { ...state.control, offline: { ...none, ...state.control.offline, queues } },
    ...(state.tillControl && { tillControl: { ...state.tillControl, offline: { ...state.tillControl.offline, queues } } }) };
}

/**
 * Geçmiş günü durduran açık adisyonlar: o iş günü bitmeden açılanlar. Yalnız
 * gösterim içindir, kararı sunucu verir; gün sınırı `from` değerinden sayılır.
 */
export function ticketsBlocking(state: State, day: string) {
  if (!Array.isArray(state.carryOpenTicketDays) || carriesTickets(state, day)) return [];
  const end = Date.parse(state.from) + Date.parse(day) + 86_400_000 - Date.parse(state.day);
  return state.control.open.filter(row => Date.parse(row.openedAt) < end);
}

export function countBlocked(state: State, acknowledged = false) {
  const checks = state.tillControl;
  return !checks || checks.pending !== 0 || checks.pendingVoid !== 0 || checks.couriers !== 0 ||
    (!acknowledged && pendingQueues(state).length > 0);
}

export function carriesTickets(state: State, day: string) {
  return day === state.day ? state.carriesOpenTickets === true
    : Array.isArray(state.carryOpenTicketDays) && state.carryOpenTicketDays.includes(day);
}

// Şube ve kasanın kapsamları farklı. Gün kapatılırken ikisi de temiz olmalı.
export function dayPaymentBlock(state: State) {
  const { control, tillControl } = state;
  if (control.couriers || tillControl?.couriers) return 'COURIER_CASH_PENDING';
  if (control.pending || control.pendingVoid || tillControl?.pending || tillControl?.pendingVoid) return 'PENDING_PAYMENTS';
  return null;
}

export function sameCarry(before: State, after: State) {
  // Sıralama ve süre uyarısı değişebilir. Onay, görülen hesaplara ve bakiyelere aittir.
  const rows = (state: State) => state.control.open.map(row =>
    JSON.stringify([row.id, row.name, row.total, row.unpaid, row.openedAt])).sort();
  const old = rows(before);
  const next = rows(after);
  return old.length === next.length && old.every((key, index) => key === next[index]);
}

export function finishBlocked(state: State, acknowledged = false) {
  return !state.canFinalizeDay || !state.canFinishDay || !!state.finishBlock || state.closed || !!state.session ||
    countBlocked(state, acknowledged) || !!dayPaymentBlock(state) || (!carriesTickets(state, state.day) && !!state.control.open.length) || !!state.control.approvals ||
    !state.tills?.length || state.tills.some(d => !!d.session);
}

export function TillInformation({ state }: { state: State }) {
  const { t } = useLanguage();
  const s = state.session;
  const late = state.tillControl?.lateOffline?.count;
  return <>
    {s?.previousCarryOver != null && s.openingDifference != null &&
      <Alert severity={s.openingDifference ? 'warning' : 'info'}>
        {t('Önceki kasadan kalan', 'Previous float')} {countMoney(s.previousCarryOver, state.currency)}
        {' · '}{t('Açılış farkı', 'Opening difference')} {countMoney(s.openingDifference, state.currency)}
      </Alert>}
    {!!late && <Alert severity="info">{t('Önceki vardiyadan gelen ödemeler', 'Payments from an earlier shift')} · {late}</Alert>}
  </>;
}

export type CloseChoice = { kind: 'till'; day: string; sessionId: string } | { kind: 'day'; day: string };

export function ClosePrompt({ choice, busy, cancel, accept, carry }: {
  choice: CloseChoice; carry: boolean; busy: boolean; cancel(): void; accept(print: boolean): void;
}) {
  const { t } = useLanguage();
  const [print, setPrint] = useState(false);
  const guard = useCloseGuard(true);
  const till = choice.kind === 'till';
  return <Dialog open {...guard.dialog} fullWidth maxWidth="xs" onClose={busy ? undefined : cancel}
    sx={{ '& .MuiButton-root, & .MuiFormControlLabel-root': { minHeight: 48 } }} aria-labelledby="confirm-day-title">
    <DialogTitle id="confirm-day-title">{till ? t('Yalnız kasayı kapat', 'Close register only') : t('Günü bitir', 'Finish business day')}</DialogTitle>
    <DialogContent dividers>
      <Stack spacing={1.5}>
        <Typography fontWeight={700}>{fmtDate(choice.day)}</Typography>
        {!till && carry && <Alert severity="info">{t('Açık adisyon varsa sonraki kasaya devredilir.', 'Any open checks will carry over to the next register.')}</Alert>}
        <Typography>{till
          ? t('Bu sayım kaydedilir. Gün açık kalır, Z raporu alınmaz. Satışa devam etmek için kasayı yeniden açabilirsiniz.', 'Saves this count without a Z report. You can reopen the register today.')
          : t('Kayıtlı sayımlarla Z raporu alınır. Bu güne yeni satış eklenemez.', 'Creates the Z report from saved counts. No more sales can be recorded for this day.')}</Typography>
        {!till && <FormControlLabel control={<Checkbox checked={print} disabled={busy} onChange={e => setPrint(e.target.checked)}/>}
          label={t('Kapanış fişini yazdır','Print closing receipt')}/>}
      </Stack>
    </DialogContent>
    <DialogActions>
      <Button autoFocus disabled={busy} onClick={cancel}>{t('Vazgeç', 'Cancel')}</Button>
      <Button disabled={busy || !guard.ready} variant="contained" onClick={event => { if (guard.accepts(event)) accept(print); }}>
        {till ? t('Sayımı kaydet', 'Save count') : t('Günü bitir ve Z al', 'Finish day and issue Z')}
      </Button>
    </DialogActions>
  </Dialog>;
}

export function AwaitingClose({ state, choose, acknowledged }: { state: State; acknowledged: boolean; choose(day: string): void }) {
  const { t } = useLanguage();
  if (!state.canFinalizeDay) return null;
  const reason = state.finishBlock || dayPaymentBlock(state);
  const messages: Record<string, string> = {
    UNCOUNTED_PAYMENTS: t('Kasa kapalıyken ödeme alındı. Kasayı yeniden açıp sayın.', 'Payments received after close. Reopen and count the register.'),
    OPEN_TICKETS: t('Açık adisyonları kapatın.', 'Close open tickets first.'),
    PENDING_APPROVALS: t('Yönetici onayı','Manager approval'),
    PENDING_PAYMENTS: t('Bekleyen ödeme / iade','Pending payment / refund'),
    COURIER_CASH_PENDING: t('Kurye nakdi bekliyor','Pending courier cash'),
    TILLS_OPEN: t('Önce açık kasaları sayın.', 'Count open registers first.'),
  };
  const queues = pendingQueues(state);
  return <>
    {!state.session && !state.closed && state.canFinishDay && <Stack spacing={1.25}>
      <Typography variant="h6">{t('Kasa sayıldı, gün açık', 'Register counted, day still open')}</Typography>
      {state.tills?.map(d => <Typography key={d.id}>{d.name} · {t('Sayım', 'Counts')} {d.countedToday}</Typography>)}
      {!!reason && <Alert severity="warning">{messages[reason] ?? t('Kapanış kontrollerini yenileyin.', 'Refresh closing checks.')}</Alert>}
      {!!queues.length && <Alert severity="warning">{t('Cihazda gönderilmemiş çevrimdışı ödeme var','Unsent offline payments on a device')}
        {' · '}{queues.map(q => q.name).join(', ')}</Alert>}
      <Button variant="contained" disabled={finishBlocked(state, acknowledged)} onClick={() => choose(state.day)}>
        {t('Günü bitir', 'Finish business day')} · {fmtDate(state.day)}
      </Button>
    </Stack>}
    {!!state.unfinishedDays?.length && <Stack spacing={1}>
      <Typography variant="subtitle1" fontWeight={700}>{t('Kapanmamış iş günleri', 'Unfinished business days')}</Typography>
      {state.unfinishedDays.map(day => {
        const open = ticketsBlocking(state, day);
        return <Stack key={day} spacing={1} role="group" aria-label={fmtDate(day)}>
          <Button sx={{ minHeight: 48 }} disabled={!!queues.length && !acknowledged} variant="outlined" onClick={() => choose(day)}>
            {fmtDate(day)} · {t('Günü bitir', 'Finish business day')}
          </Button>
          {!!open.length && <>
            <Typography variant="body2">
              {t('Günü bitirmek için bu adisyonları kapatın. Kapanmazsa sonraki iş günü bitince devredilebilir.', 'Close these checks to finish the day. After the next business day ends, they can be carried over.')}
            </Typography>
            <OpenList currency={state.currency} rows={open} t={t}/>
          </>}
        </Stack>;
      })}
    </Stack>}
  </>;
}

export function formatShare(share: MoneyShare, currency?: string) {
  if (share.currencyTotals.length) return share.currencyTotals.map(row => countMoney(row.total, row.currency)).join(' · ');
  return share.total == null ? '–' : countMoney(share.total, currency);
}

export function CountSummary({ data }: { data: Count }) {
  const { t } = useLanguage();
  const late = data.lateRefunds;
  return <>
    {data.businessDate && <Typography fontWeight={700}>{fmtDate(data.businessDate.slice(0, 10))}</Typography>}
    {data.dayEnded !== false && !!data.carriedTickets && <Alert severity="info">{t('Devredilen açık adisyon', 'Open checks carried over')} · {data.carriedTickets}</Alert>}
    {data.dayEnded === false && <Alert severity="success">{t('Kasa kapandı. Gün açık, Z alınmadı.', 'Register closed. Day still open, no Z issued.')}</Alert>}
    {!!data.unassignedExpenses && <Typography>{t('Sayımdan sonra girilen gider', 'Expenses after count')} · {countMoney(data.unassignedExpenses, data.currency)}</Typography>}
    {data.share && <Typography>{t('Kasa payı', 'Register share')} · {formatShare(data.share, data.currency)}</Typography>}
    {data.tills?.map(row => <Typography key={row.sessionId}>
      {row.name} · {row.cashier} · {formatShare(row.share, data.currency)}
    </Typography>)}
    {data.noTill && <Typography>{t('Kasa dışı', 'Outside the register')} · {formatShare(data.noTill.share, data.currency)}</Typography>}
    {late && <Typography>{t('Geç gelen iadeler', 'Late refunds')} · {late.count} · {formatShare({ total: late.amount, currencyTotals: late.currencyTotals }, data.currency)}</Typography>}
    {data.dayDifference != null && data.dayDifference !== 0 && <Alert severity="warning">
      {t('Gün farkı', 'Business day difference')} · {countMoney(data.dayDifference, data.currency)}
    </Alert>}
  </>;
}
