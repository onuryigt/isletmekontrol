import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Divider, Stack, Typography } from '@mui/material';
import { useLayoutEffect, useRef, useState } from 'react';
import { ApiError } from '../../../api/client';
import { fmtMoney } from '../../../lib/format';
import { posPhrase } from '../../../lib/posPhrases';
import { RegisterTextField } from '../RegisterTextField';
import { newOpId, type GiftEntry, type GiftView, type PosApi } from '../posApi';
import { useLanguage, useSharedLocale } from '../terminalLanguage';
import { giftRevision, loadGift, pendingGift, reconcileGift, validGift, type Pending } from './giftLoad';
import { parseAmount } from './paymentModel';

type Props = {
  api: Pick<PosApi, 'giftLookup' | 'giftLoadStatus' | 'giftLoad' | 'giftReverse'> & { drawer: Pick<PosApi['drawer'], 'get'> };
  terminal: string; cashier: string; currency: string; onFatal(e: unknown): boolean; close(): void;
};

export function GiftDesk({ api, terminal, cashier, currency, onFatal, close }: Props) {
  const { t } = useLanguage();
  const locale = useSharedLocale();
  const [value, input] = useState('');
  const [view, show] = useState<GiftView>();
  const [session, setSession] = useState('');
  const [revision, setRevision] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<'CASH' | 'CARD'>();
  const [reverse, setReverse] = useState<GiftEntry>();
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState<Pending | null>(null);
  const [reconciled, setReconciled] = useState(false);
  const [confirm, ask] = useState(false);
  const [error, fail] = useState('');
  const [notice, notify] = useState('');
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  const locked = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const money = (v: number) => fmtMoney(v, currency);
  const number = value.replace(/[\s-]/g, '').toUpperCase();
  const card = view?.card;
  const total = parseAmount(amount);
  const unknown = t('Sonuç doğrulanamadı. Tekrar para almayın veya vermeyin. Kart hareketlerini kontrol edin.', 'Unknown result. Do not collect or return money again. Check card activity.');
  const cash = t('Nakit', 'Cash');
  const external = t('Harici kart', 'External card');
  function reset() {
    ask(false); setAmount(''); setMethod(undefined); setReverse(undefined); setReason('');
  }
  async function run(work: () => Promise<void>) {
    if (locked.current || !active.current) return;
    locked.current = true;
    setBusy(true); fail(''); notify('');
    try {
      await work();
    } catch (e) {
      if (active.current && !onFatal(e)) {
        reset();
        show(undefined); setSession(''); setPending(null);
        fail(e instanceof ApiError && e.status >= 400 && e.status < 500 && !pending ? posPhrase(e.message, t) : unknown);
      }
    } finally {
      locked.current = false;
      if (active.current) setBusy(false);
    }
  }
  function lookup() {
    if (number.length < 4 || number.length > 60 || view) return;
    void run(async () => {
      const snapshot = giftRevision(terminal);
      const result = await api.giftLookup(number);
      if (!active.current) return;
      if (!validGift(result, number)) throw new Error(unknown);
      const old = pendingGift(terminal, result.card.id);
      const drawer = await api.drawer.get<{ session?: { id: string } | null; closed: boolean }>('/day-end');
      if (!active.current) return;
      setSession(drawer.closed === false ? drawer.session?.id ?? '' : '');
      setRevision(snapshot);
      const match = old && await reconcileGift(api, terminal, result, old, snapshot, () => active.current);
      if (!active.current) return;
      setReconciled(!!match);
      if (match) notify(match.reversed
        ? t('Daha önce geri alınmış. Tekrar ödeme yapmayın.', 'Already reversed. Do not pay twice.')
        : t('Yükleme doğrulandı. Tekrar para almayın.', 'Load verified. Do not collect twice.'));
      setPending(match ? null : old); show(match?.current ?? result); input('');
    });
  }

  const available = !!card?.usable && !!card.validHere && card.state === 'ACTIVE';
  const canLoad = available && card.canLoad && card.dailyAmount === null;
  const canRetry = !!pending && pending.cashier === cashier && pending.sessionId === session;
  const ready = !!session && (pending ? canRetry : reverse ? !!reason.trim() && reason.trim().length <= 200 :
    canLoad && !!method && !!total && total > 0 && total <= 100_000_000);
  function submit() {
    if (!view || !card || !ready || !confirm) return;
    void run(async () => {
      if (reverse) {
        const result = await api.giftReverse(reverse.id, { sessionId: session, reason: reason.trim() });
        if (!active.current) return;
        if (!validGift(result, card.number) || result.card.id !== card.id) throw new Error(unknown);
        const rows = result.entries.filter(e => e.id === reverse.id);
        if (rows.length) {
          const [entry] = rows;
          if (rows.length !== 1 || entry.kind !== 'LOAD' || entry.reversed !== true ||
              entry.amount !== reverse.amount || entry.method !== reverse.method) throw new Error(unknown);
        } else {
          // Geri alma kaydı, yüklemeyi son 20 hareketten çıkarmış olabilir.
          const status = await api.giftLoadStatus(reverse.id).catch(() => null);
          if (!active.current) return;
          if (status?.recorded !== true || status.cardId !== card.id || status.reversed !== true ||
              status.amount !== reverse.amount || status.method !== reverse.method) throw new Error(unknown);
        }
        show(result);
        notify(result.duplicate ? t('Daha önce geri alınmış. Tekrar ödeme yapmayın.', 'Already reversed. Do not pay twice.')
          : t('Yükleme geri alındı.', 'Load reversed.'));
      } else {
        const attempt = pending ?? { cashier, sessionId: session, clientRequestId: newOpId(), amount: total!, method: method! };
        const result = await loadGift(api, terminal, view, attempt, !!pending, () => active.current, revision);
        if (!active.current) return;
        setRevision(attempt.clientRequestId); show(result); setPending(null);
        notify(result.duplicate || pending ? t('Yükleme doğrulandı. Tekrar para almayın.', 'Load verified. Do not collect twice.')
          : t('Yükleme kaydedildi.', 'Load recorded.'));
      }
      reset();
    });
  }
  const selected = pending?.method ?? reverse?.method ?? method;
  return <Dialog open fullWidth maxWidth="sm" onClose={busy ? undefined : close} aria-labelledby="gift-desk">
    <DialogTitle id="gift-desk">{t('Hediye kartı işlemleri', 'Gift card activity')}</DialogTitle>
    <DialogContent dividers>
      <Stack spacing={2} sx={{ '& button': { minHeight: 48 } }}>
        {error && <Alert severity="error">{error}</Alert>}
        {notice && <Alert severity="success">{notice}</Alert>}
        {view?.gift && <Alert severity="info">
          {t('İlk yükleme hediyesi: {ad}. Kod: {kod}', 'First load gift: {ad}. Code: {kod}', { ad: view.gift.name, kod: view.gift.code })}
        </Alert>}
        {view?.cashLimit && <Alert severity="warning">
          {t('Nakit sınırı aşıldı', 'Cash limit exceeded')} · {money(view.cashLimit.cashTotal)} / {money(view.cashLimit.limit)}
        </Alert>}
        {!card ? <>
          <RegisterTextField label={t('Kart numarası', 'Card number')} autoFocus autoComplete="off" disabled={busy}
            value={value} onValue={input} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); lookup(); } }} />
          <Button disabled={busy || number.length < 4 || number.length > 60} variant="contained" onClick={lookup}>{t('Kartı sorgula', 'Check card')}</Button>
        </> : <>
          <Typography>{card.groupName} · •••• {card.number.slice(-4)}</Typography>
          <Typography variant="h6">{t('Bakiye', 'Balance')} · {money(card.balance)}</Typography>
          {!session && <Alert severity="warning">{t('Yükleme ve geri alma için açık kasa gerekli.', 'An open till is required.')}</Alert>}
          {pending && <Alert severity="warning">{canRetry
            ? t('Son yükleme belirsiz. Yeni ödeme almayın. Aynı istek gönderilirse eksik yükleme tamamlanır.', 'Unconfirmed load. Do not charge again. Retrying completes a missing load.')
            : t('Önceki kasa veya kasiyerde bekleyen işlem var. Kart hareketlerini kontrol edin.', 'Pending load in another shift. Check activity.')}</Alert>}
          {reverse && !confirm && <RegisterTextField label={t('Geri alma sebebi', 'Reason for reversal')} value={reason} onValue={setReason} />}
          {!reconciled && !pending && !reverse && !confirm && (canLoad ? <>
            <RegisterTextField label={t('Yükleme tutarı', 'Load amount')} value={amount} mode="decimal" onValue={setAmount} disabled={!session} />
            <Stack direction="row" gap={1}>
              {(['CASH', 'CARD'] as const).map(m => <Button key={m} fullWidth disabled={!session} aria-pressed={method === m}
                variant={method === m ? 'contained' : 'outlined'} onClick={() => setMethod(m)}>{m === 'CASH' ? cash : external}</Button>)}
            </Stack>
          </> : <Alert severity="info">{card.dailyAmount != null ? t('Günlük bakiyeli karta yükleme yapılamaz.', 'Daily cards cannot be loaded.')
            : t('Bu karta yükleme yapılamaz.', 'Loading unavailable.')}</Alert>)}
          {(reverse || pending || confirm) && <Typography fontWeight={600}>
            {reverse ? t('Geri alınacak', 'Reverse') : t('Yüklenecek', 'Load')} · {money(reverse?.amount ?? pending?.amount ?? total!)} · {selected === 'CASH' ? cash : external}
          </Typography>}
          {confirm && selected === 'CARD' && <Alert severity="warning">{t('Bu kayıt banka cihazında işlem yapmaz. Harici cihazın sonucunu kontrol edin.', 'This does not operate the bank terminal. Verify the external transaction.')}</Alert>}
          {confirm && reverse && <Typography>{reason}</Typography>}
          {!reconciled && (pending || reverse || canLoad) && <Button variant="contained" disabled={!ready || busy} onClick={() => confirm ? submit() : ask(true)}>
            {confirm ? t('İşlemi onayla', 'Confirm transaction') : pending ? t('Aynı yüklemeyi kontrol et', 'Check same load')
              : reverse ? t('Geri almayı incele', 'Review reversal') : t('Yüklemeyi incele', 'Review load')}
          </Button>}
          {(confirm || reverse) && <Button disabled={busy} onClick={reset}>{t('Vazgeç', 'Cancel')}</Button>}
          {!confirm && !reverse && <>
            <Divider />
            <Typography fontWeight={600}>{t('Son hareketler', 'Recent activity')}</Typography>
            {view.entries.map(e => <Stack key={e.id} direction="row" alignItems="center" spacing={1}>
              <Typography sx={{ flex: 1 }}>{e.kindLabel} · {e.methodLabel} {e.reversed && t('· Geri alındı', '· Reversed')}
                <br />{new Date(e.createdAt).toLocaleString(locale)}</Typography>
              <Typography>{money(e.amount)}</Typography>
              {!reconciled && !pending && card.canReverse && e.kind === 'LOAD' && e.reversed === false && (e.method === 'CASH' || e.method === 'CARD') &&
                <Button disabled={!session || busy || e.amount > card.balance} onClick={() => { reset(); setReverse(e); }}>{t('Geri al', 'Reverse')}</Button>}
            </Stack>)}
          </>}
        </>}
      </Stack>
    </DialogContent>
    <DialogActions><Button disabled={busy} onClick={close} sx={{ minHeight: 48 }}>{t('Kapat', 'Close')}</Button></DialogActions>
  </Dialog>;
}
