import { fillWords } from '../terminalDictionary';
import { ReopenDay } from './ReopenDay';
import { cashDenominations } from '../../../lib/cashDenominations';
import { countCurrencies, currencies, CurrencyInputs } from './ForeignCount';
import { matchesTransfer, transferChoices, transferAmount, cashAmount, cashAttempt, cashRequestId, keepDraft, pastCash, readCash, readDraft, writeCash, type CashAction, type CashBody } from './cashRequests';
import { AbandonedCash, cashKind, cashLabel, PastCash, PendingCash, useAlertFocus } from './PendingCash';
import { useCloseGuard } from './useCloseGuard';
import { Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, MenuItem, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';
import { NoteKeyboard } from '../NoteKeyboard';
import { useCallback, useLayoutEffect, useEffect, useRef, useState, type RefObject } from 'react';
import { errorText } from '../../../components/common';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { isRetryable, newOpId, PosApi } from '../posApi';
import { useLanguage } from '../terminalLanguage';
import { RegisterReport } from './RegisterReport';
import { countMoney } from './countMoney';
import { AwaitingClose, carriesTickets, ClosePrompt, type CloseChoice, countBlocked, dayPaymentBlock, sameCarry, finishBlocked, pendingQueues, queuesCovered, refusedQueues, seenQueues, splitClose, TillInformation, withQueues } from './DayClosing';
import { ApiError } from '../../../api/client';
import { CashWarning } from './CashWarning';
import { CountPad, validCount } from './CountPad';
import { SpotCountForm, allowsSpot } from './SpotCountForm';
import { DrawerHistory } from './DrawerHistory';
import { OpenList, Result, wrap, ZReport } from './Report';
import { Count, decimal, Expense, kurus, localInput, OfflineDay, State } from './types';

export type DrawerView = 'spot' | 'cash' | 'expense' | 'close' | 'report' | 'history';
type Props = { openingPresets?: readonly number[]; api: PosApi; memberId: string; initial: DrawerView; dismiss(): void; lock(): void; onDayEnd(request: Promise<Count>, staffEnded?: boolean, recheck?: () => Promise<unknown>): Promise<void> };

export function UnknownClosing({ dismiss }: { dismiss(): void }) {
  const { t } = useLanguage();
  return <Alert severity="warning" onClose={dismiss}>
    {t('Kapanış kaydedilmiş olabilir. Yeniden giriş yapıp raporu kontrol edin.', 'Closing may have been recorded. Sign in again and check the report.')}
  </Alert>;
}

// Kapanış personel oturumunu sunucuda geçersiz kılar. Bu görünümde satış,
// oturum ve arka plan istekleri yoktur. Sonuç yalnız bellekte tutulur.
export function ClosingResult({ data, dismiss }: { data: Count | 'pending'; dismiss(): void }) {
  const { t } = useLanguage();
  useEffect(() => {
    const timer = typeof data === 'object' ? setTimeout(dismiss, 10_000) : undefined;
    const hidden = () => { if (document.hidden) dismiss(); };
    document.addEventListener('visibilitychange', hidden);
    hidden();
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [dismiss, data]);
  return <Dialog open maxWidth="md" fullWidth sx={touch} onClose={dismiss} aria-labelledby="closing-title">
    <DialogTitle id="closing-title">{t('Kasa ve gün sonu', 'Register and day end')}</DialogTitle>
    <DialogContent dividers>
      {data === 'pending' ? <Typography role="status">{t('Kapanış sonucu bekleniyor…', 'Waiting for closing result…')}</Typography> : <Result data={data} currency={data.currency}/>}
    </DialogContent>
    <DialogActions><Button onClick={dismiss}>{t('PIN ekranına dön', 'Return to PIN')}</Button></DialogActions>
  </Dialog>;
}

function sameCount(before: State, after: State) {
  return sameShift(before, after) && before.currency === after.currency &&
    currencies(before).join() === currencies(after).join();
}

function sameShift(before: State, after: State) {
  return before.id === after.id && before.day === after.day &&
    before.session?.id === after.session?.id && before.session?.cashierId === after.session?.cashierId;
}

function singleClose(state: State) {
  return state.tills === undefined && state.canCloseTill === undefined && state.canFinalizeDay === undefined &&
    state.canFinishDay === undefined && state.finishBlock === undefined && state.unfinishedDays === undefined && state.tillControl === undefined &&
    state.carriesOpenTickets === undefined && state.carryOpenTicketDays === undefined;
}

function expiredTill(state: State) {
  return !!state.session && state.till?.expired === true && state.till.businessDate === state.day;
}

// Dokunma hedefleri en az 48 piksel.
const touch = { '& .MuiButton-root, & .MuiFormControlLabel-root, & .MuiChip-clickable': { minHeight: 48 } } as const;

function startField(tab: DrawerView, state: State, count: boolean) {
  if (!state.session) return 'opening';
  if (tab === 'expense') return 'expense';
  if (tab === 'close') return count ? 'coin' + state.denominations[0] : 'cash';
  return 'movement';
}

export function Drawer(props: Props) {
  return <ShiftForm key={props.memberId} {...props}/>;
}

function ShiftForm({ openingPresets, api, memberId, initial, dismiss, lock, onDayEnd }: Props) {
  const { t } = useLanguage();
  const [state, setState] = useState<State>();
  const [tab, setTab] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [savedBeforeRefresh, setSavedBeforeRefresh] = useState('');
  const [receiptWarning, setReceiptWarning] = useState('');
  const [shiftChanged, setShiftChanged] = useState(false);
  const [values, setValues] = useState<Record<string,string>>({});
  const [focus, setFocus] = useState('opening');
  const [destination, setDestination] = useState('');
  const [move, setMove] = useState('IN');
  const [why, setWhy] = useState('');
  const [next, setNext] = useState('');
  const [expense, setExpense] = useState<Expense>();
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('');
  const [photo, setPhoto] = useState<File>();
  const [manager, setManager] = useState('');
  const [pin, setPin] = useState('');
  const [banks, setBanks] = useState(['']);
  const [count, setCount] = useState(true);
  const [print, setPrint] = useState(false);
  const [diffReason, setDiffReason] = useState('');
  const [confirmClose, setConfirmClose] = useState(false);
  const closeGuard = useCloseGuard(confirmClose);
  const [choice, setChoice] = useState<CloseChoice>();
  const [finished, setFinished] = useState<Count>();
  const [queueAck, setQueueAck] = useState(false);
  const ackField = useRef<HTMLInputElement>(null);
  const askAgain = useRef(false);
  useLayoutEffect(() => {
    if (busy || !askAgain.current) return;
    askAgain.current = false;
    ackField.current?.focus({ preventScroll: true });
  }, [busy]);

  const previous = useRef<State | undefined>(undefined);
  const running = useRef(false);
  const active = useRef(false);
  const cashContext = useRef<PosApi | null>(null);
  const currentCashier = () => active.current && cashContext.current === api;
  useLayoutEffect(() => {
    active.current = true;
    cashContext.current = api;
    return () => { active.current = false; cashContext.current = null; };
  }, [api]);
  const refresh = useCallback(async () => {
    // Yeni bir yetki listesi eskiden verilen onayı devralmaz.
    setConfirmClose(false);
    setDestination('');
    setManager('');
    setPin('');
    const result = await api.drawer.get<State>('/day-end');
    const data = { ...result, denominations: cashDenominations(result.denominations, result.currency) };
    const before = previous.current;
    // Kuyruk onayı yalnız görülen cihaz ve tutarlar aynı kaldıkça ya da azaldıkça sürer.
    if (!before || !sameShift(before, data) || !pendingQueues(data).length || !queuesCovered(before, data)) setQueueAck(false);
    previous.current = data;
    setState(data);
    setSavedBeforeRefresh('');
    if (!before || !sameCount(before, data)) {
      const first = before ? 'cash' : initial;
      setValues({ opening: decimal(data.suggested ?? 0) });
      // Rapor açıksa yeni iş gününün raporunu yükle. Sayım ve gider formları taşınmaz.
      setTab(current => {
        if (before && current === 'report' && data.canReport) return 'report';
        if (before && current === 'spot' && sameShift(before, data) && allowsSpot(data)) return 'spot';
        return first;
      });
      setFocus(startField(first, data, !!data.denominations.length));
      setBanks(['']); setCount(!!data.denominations.length); setDiffReason(''); setPrint(false);
      setMove('IN'); setWhy(''); setNext('');
      setExpense(undefined); setCategory(''); setDescription(''); setPhoto(undefined);
      setShiftChanged(!!before?.session && !data.closed);
    } else if (data.denominations.join() !== before.denominations.join()) {
      // Küpürü konumuyla değil tutarıyla izle. Kaldırılıp geri gelen satır boş başlar.
      if (!data.denominations.length) setCount(false);
      const keys = new Set(data.denominations.map(value => 'coin' + value));
      setValues(old => Object.fromEntries(Object.entries(old).filter(([key]) => !key.startsWith('coin') || keys.has(key))));
      setFocus(old => old.startsWith('coin') && !keys.has(old) ? startField('close', data, !!data.denominations.length) : old);
    }
    if (!data.canReport) {
      setTab(old => old === 'history' || old === 'report' ? 'cash' : old);
    }
    if (!allowsSpot(data)) setTab(old => old === 'spot' ? 'cash' : old);
    if (expiredTill(data)) {
      setTab(current => current === 'cash' || current === 'expense' ? 'close' : current);
    }
    if (!data.canOpenDrawer) setMove(old => old === 'NO_SALE' ? 'IN' : old);
    return data;
  }, [api, initial]);
  const run = useCallback(async (work: () => Promise<unknown>) => {
    // İkinci dokunuş, düğme ekranda kilitlenmeden de ulaşabilir.
    if (running.current) return;
    running.current = true;
    setError(''); setNotice(''); setBusy(true);
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error && e.constructor === Error ? e.message : errorText(e));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, []);
  useEffect(() => { void run(refresh); }, [run, refresh]);

  const set = (key: string, value: string) => setValues(old => ({ ...old, [key]: value }));
  const reportTab = tab === 'history' || tab === 'report';
  const split = !!state && splitClose(state);
  const waiting = split && state.canFinalizeDay && (state.canFinishDay || !!state.unfinishedDays?.length);
  // Eski sunucuda tek adımlı kapanış sürer. Yeni alanların bir kısmı eksikse yetki varsayma.
  const legacy = !!state && singleClose(state);
  const expired = !!state && expiredTill(state);
  const canCount = !!state?.session && (legacy || (split && state.canCloseTill));
  const permittedTab = (tab === 'close' ? !canCount && !waiting : tab === 'spot' ? !state || !allowsSpot(state) : reportTab ? !state?.canReport : !state?.session) ? 'cash' : tab;
  // Kapanış yetkisi yoksa bile süresi dolmuş kasada para hareketi başlatılamaz.
  const handover = expired && state.people.some(p => p.id !== state.session?.cashierId);
  const correcting = expired && expense && state.expenses.some(r => r.id === expense.id && r.source === 'POS');
  const view = expired && (
    (permittedTab === 'cash' && !(tab === 'cash' && handover && move === 'HANDOVER')) ||
    (permittedTab === 'expense' && !correcting)
  ) ? 'close' : permittedTab;
  // Süre dolup sayım ekranına geçildiğinde tuşlar eski gider veya para girişine yazmasın.
  const countFocus = view === 'close' && !['movement', 'opening', 'expense'].includes(focus);
  const padField = countFocus || !state ? focus : startField(view, state, count);
  // Eski kasa yanıtında alan yoksa lira gösterimi korunur. Bilinmeyen kodu liraya çevirme.
  const code = state?.currency === undefined ? 'TRY' : state.currency;
  const currency = /^[A-Z]{3}$/.test(code) ? code : '';
  const unit = currency === 'TRY' ? '₺' : currency;
  const amountLabel = (label: string) => unit ? `${label} (${unit})` : label;
  const targets = transferChoices(state);
  const target = targets.find(d => d.session === destination);
  const expectedCash = state?.canReport === true ? (state.expectedCash ?? state.cashLimit?.cash) : undefined;
  const transferSum = transferAmount(values.movement ?? '');
  const money = (amount: number) => fmtMoney(amount, currency);
  const input = (key: string, label: string) => <TextField key={key} label={label} size="small" value={values[key] ?? ''}
    error={key.startsWith('coin') && !validCount(values[key] ?? '')}
    focused={padField === key ? true : undefined}
    onFocus={() => setFocus(key)} onChange={e => set(key, e.target.value)}
    inputProps={{ inputMode: key.startsWith('coin') ? 'numeric' : 'decimal' }}
    sx={{ minWidth: 105, flex: 1, '& input': { textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }}/>;
  const keypad = <CountPad whole={padField.startsWith('coin')} signed={/^(bank|mobile)/.test(padField)} value={values[padField]} change={v => set(padField, v)}/>;
  const path = '/drawers/' + state?.id;
  const scope = JSON.stringify([memberId, path, state?.day, state?.session?.id, state?.session?.cashierId]);
  const marker = 'pos.cash.pending.' + scope;
  const ownPrefix = 'pos.cash.pending.' + JSON.stringify([memberId, path]).slice(0, -1) + ',';
  const [pending, setPending] = useState('');
  const contentRef = useRef<HTMLDivElement>(null);
  const [missing, setMissing] = useState(false);
  const [abandoned, setAbandoned] = useState<{ label: string; past?: boolean }>();
  const [past, setPast] = useState<{ key: string; value: string }>();
  const pendingFocus = useAlertFocus(busy);
  const lookupId = state?.acceptsRequestId === true ? cashRequestId(pending) : undefined;
  useEffect(() => {
    if (!pending && !past) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [pending, past]);
  // Yatay telefonda kaydet düğmesine kadar kaydırılmış form, sonucu gizlemesin.
  useLayoutEffect(() => {
    if (!busy && (pending || notice || error) && contentRef.current) contentRef.current.scrollTop = 0;
  }, [busy, pending, notice, error]);
  const [review, setReview] = useState(false);
  useLayoutEffect(() => {
    setMissing(false);
    setAbandoned(undefined);
    setPending(readCash(api, marker));
    setPast(pastCash(api, ownPrefix, marker));
    setReview(false);
  }, [api, marker, ownPrefix]);
  function mark(value: string) {
    setMissing(false);
    setPending(value);
    writeCash(api, marker, value);
  }
  async function checkHistory() {
    setReview(false);
    const current = await refresh();
    setReview(true);
    if (current.canReport) setTab('history');
  }
  const postCash = async <T,>(action: CashAction, body: CashBody, again = false, file?: File) => {
    const url = path + '/' + action;
    const supported = state?.acceptsRequestId === true;
    const prior = readCash(api, marker);
    const priorId = cashRequestId(prior);
    // Aynı taslak yeniden gönderiliyorsa içerik zaten aynıdır.
    const transfer = body.kind === 'TRANSFER';
    const attempt = !supported ? null : again && priorId && !transfer ? { id: priorId, marker: prior }
      : await cashAttempt(action, body, prior, state?.session?.id);
    if (transfer && (!attempt || !state?.acceptsSessionId || (again && !priorId))) {
      throw new Error(t('Kayıt doğrulanamadı.', 'Could not verify the record.'));
    }
    // İstek hazırlanırken kasiyer değişirse yeni oturumun anahtarıyla yazma.
    if (!currentCashier()) throw new Error(t('Kasa oturumu değişti.', 'Register session changed.'));
    if (prior && (!attempt || review)) {
      // Sunucuya sorulabiliyorsa kişi formda kalır, çıkış yolu uyarıdadır.
      if (supported && priorId) {
        throw new Error(t('Önce bekleyen işlemi sonuçlandırın. “Sonucu öğren”e basın.', 'Resolve the pending transaction first. Tap Check result.'));
      }
      await checkHistory();
      throw new Error(t('Önce bekleyen işlemi kasa hareketlerinden kontrol edin.', 'Check the pending transaction in register history first.'));
    }
    mark(attempt?.marker ?? 'legacy');
    if (attempt) keepDraft(api, marker, { marker: attempt.marker, action, body, photo: file ?? readDraft(api, marker, attempt.marker)?.photo });
    // Açılış oturumu kendisi başlatır. Alanı bildirmeyen sunucu isteği reddeder.
    const session = action !== 'open' && state?.acceptsSessionId === true ? state.session?.id : undefined;
    try {
      const result = await api.drawer.post<T>(url, { ...body, ...(session && { sessionId: session }), ...(attempt && { clientRequestId: attempt.id }) });
      if (!currentCashier()) throw new Error(t('Kasa oturumu değişti.', 'Register session changed.'));
      // Başarılı HTTP durumu tek başına kaydın kanıtı değildir.
      const receipt = result as { id?: unknown; ok?: unknown } | null;
      if (action === 'movements' ? receipt?.ok !== true : typeof receipt?.id !== 'string' || !receipt.id.trim()) {
        throw new Error(t('Kayıt doğrulanamadı.', 'Could not verify the record.'));
      }
      mark('');
      return result;
    } catch (e) {
      if (!currentCashier()) throw e;
      if (transfer && e instanceof ApiError && e.status === 409 &&
          (e.code === 'TRANSFER_TARGET_CHANGED' || e.code === 'TRANSFER_TARGET_CLOSED')) {
        // Sunucu aynı kimlikli başarılı işlemi hedefi sınamadan önce bulur.
        mark('');
        setDestination('');
        await refresh().catch(() => undefined);
        throw e;
      }
      if (e instanceof ApiError && e.status === 409 && e.code === 'POS_DRAWER_SESSION_CHANGED') {
        // Sunucu önce kaydedilmiş tekrarı arar: bu yanıt ilk isteğin de yazılmadığını,
        // geç kalan kopyasının yazılamayacağını söyler. İşlem yeni kasaya kendiliğinden gitmez.
        mark('');
        await refresh().catch(() => undefined);
        throw new Error(t('Kasa kapanıp yeniden açıldı. Bu işlem kaydedilmedi. Yeni kasa için yeniden girin.', 'The register was closed and reopened. Nothing was saved. Enter it again for the new session.'));
      }
      if (e instanceof ApiError && e.status >= 400 && e.status < 500 && ![401,408].includes(e.status)) {
        if (e.code === 'REQUEST_ID_REUSED' || (prior && e.status === 400)) {
          mark('legacy');
          await checkHistory();
          throw new Error(t('Önceki kaydı kontrol edin. İşlem tekrarlanmadı.', 'Check the previous record. No retry was sent.'));
        }
        // Reddedilen tekrar, ilk isteğin kaydedilmediğini kanıtlamaz.
        if (!prior) mark('');
        throw e;
      }
      if (!attempt) {
        await checkHistory();
        throw new Error(t('Sonuç alınamadı. Tekrar kaydetmeden önce kasa hareketlerini kontrol edin.', 'No response. Check register history before saving again.'));
      }
      if (e instanceof ApiError && e.status === 401) throw e;
      throw new Error(t('Sonuç alınamadı. Aynı bilgilerle tekrar deneyin.', 'No response. Retry with the same details.'));
    }
  };
  const switchTab = (v: DrawerView) => {
    if (expired && v === 'cash') { setMove('HANDOVER'); setNext(''); }
    setDestination('');
    setTab(v); setError(''); setNotice(''); setWhy('');
    setPin(''); setManager(''); setQueueAck(false);
    if (state) setFocus(startField(v, state, count));
  };
  const changeExpense = (row?: Expense) => {
    setExpense(row); setCategory(row?.categoryId ?? ''); setDescription(row?.description ?? '');
    set('expense', row ? decimal(row.amount) : ''); setWhy(''); setPhoto(undefined); setManager(''); setPin('');
    if (row) switchTab('expense');
    else if (expired) switchTab('close');
  };
  const finishReview = () => {
    mark('');
    setReview(false);
    setError('');
    changeExpense();
    set('movement', '');
    setNext('');
    setMove('IN');
    if (!state?.session) set('opening', decimal(state?.suggested ?? 0));
  };
  type Saved = { recorded: true; kind: string; amount: number | null; createdAt: string; sessionId?: string | null;
    transfer?: { drawerId: string; name: string; sessionId: string | null } };
  const askServer = async (value: string) => {
    const result = await api.drawer.get<{ recorded: false } | Saved>(
      '/drawers/requests/' + cashRequestId(value));
    // Eski kayıtlarda ve vardiya devrinde karşılaştırılacak tutar olmayabilir.
    const expectedAmount = cashAmount(value);
    if (result.recorded !== false && (result.recorded !== true || (value.startsWith('TRANSFER|')
        ? !matchesTransfer(value, result) : result.kind !== value.split('|')[0] || result.transfer !== undefined) ||
      typeof result.createdAt !== 'string' || !Number.isFinite(Date.parse(result.createdAt)) ||
      (expectedAmount !== undefined && result.amount !== expectedAmount) ||
      (result.amount !== null && !Number.isSafeInteger(result.amount)))) {
      throw new Error(t('Kayıt doğrulanamadı.', 'Could not verify the record.'));
    }
    return result;
  };
  const foundText = (result: Saved) => [t('Kayıt bulundu','Record found'),
    cashKind(result.transfer ? 'TRANSFER' : result.kind, t), result.transfer?.name,
    result.amount === null ? '' : countMoney(result.amount, state?.currency),
    localInput(result.createdAt, state!.timezone).replace('T', ' ')].filter(Boolean).join(' · ');
  const previousTill = () => ' · ' + t('Önceki kasaya yazıldı', 'Saved to the previous register session');
  const checkPast = async () => {
    if (!past || !state) return;
    const result = await askServer(past.value);
    if (!currentCashier()) return;
    writeCash(api, past.key, '');
    setPast(pastCash(api, ownPrefix, marker));
    if (result.recorded === false) setAbandoned({ label: cashLabel(past.value, state.currency, t), past: true });
    else setNotice(foundText(result) + (result.sessionId && result.sessionId !== state.session?.id ? previousTill() : ''));
  };
  // Kayıt kesinleşti. Bakiye okunamazsa yalnızca listeyi yeniden iste, hareketi tekrarlama.
  const refreshAfterRecord = async (message: string) => {
    try { return await refresh(); }
    catch {
      setSavedBeforeRefresh(message);
      throw new Error(t('Kayıt doğrulandı. Güncel liste için Yenile’ye basın.', 'Record confirmed. Tap Refresh for the current list.'));
    }
  };
  const checkResult = async (abandon = false) => {
    if (!lookupId || !state) return;
    setMissing(false);
    const result = await askServer(pending);
    if (!currentCashier()) return;
    if (result.recorded === false && abandon) {
      // Formdaki yeni tutar kalır, sonraki kayıt yeni kimlikle gider.
      setAbandoned({ label: cashLabel(pending, state.currency, t) });
      setReview(false);
      mark('');
      return;
    }
    if (result.recorded === false) {
      setMissing(true);
      setReview(false);
      return;
    }
    const details = foundText(result);
    finishReview();
    setNotice(details);
    if (result.kind === 'HANDOVER') return lock();
    const fresh = await refreshAfterRecord(details);
    if (result.sessionId && result.sessionId !== fresh.session?.id) {
      setNotice(details + previousTill());
    }
  };
  const sendOpening = async (body: CashBody, again?: boolean) => {
    const opened = await postCash<{ id: string }>('open', body, again);
    const recorded = t('Açılış kaydı bulundu. Güncel kasa oturumunu kontrol edin.', 'Opening recorded. Check the current register session.');
    const fresh = await refreshAfterRecord(recorded);
    if (!fresh.session || fresh.closed || fresh.session.id !== opened.id || fresh.session.cashierId !== memberId) {
      throw new Error(recorded);
    }
    setNotice(t('Kasa açıldı. Nakit ödeme alabilirsiniz.','Register open. Cash payments are available.'));
  };
  const sendMovement = async (body: CashBody, again?: boolean) => {
    await postCash('movements', body, again);
    if (body.kind === 'HANDOVER') return lock();
    setDestination('');
    const message = t('Kasa hareketi kaydedildi.','Register movement recorded.');
    setNotice(message);
    setWhy(''); set('movement',''); await refreshAfterRecord(message);
  };
  const sendExpense = async (body: CashBody, file: File | undefined, again?: boolean) => {
    const saved = await postCash<{ id: string }>('expenses', body, again, file);
    changeExpense();
    let warning = '';
    if (file && !body.remove) {
      try { await api.drawer.photo(saved.id, file); }
      catch { warning = t('Fiş yüklenemedi. Gideri düzenleyerek tekrar deneyin.', 'Receipt upload failed. Edit the expense to retry.'); }
    }
    if (!currentCashier()) return;
    // Gider kaydı, ek dosya ve yeni bakiye ayrı sonuçlardır.
    setReceiptWarning(warning);
    const message = t('Gider kaydedildi.', 'Expense saved.');
    await refreshAfterRecord(message);
    setNotice(message);
  };
  const saveExpense = (remove: boolean) => run(() => sendExpense({
    id: expense?.id, reason: why, remove, description, categoryId: category || state?.categories[0]?.id,
    amount: remove ? undefined : kurus(values.expense ?? ''), approval: manager ? { membershipId: manager, pin } : undefined,
  }, photo));
  const draft = readDraft(api, marker, pending);
  // Yenilemede taslak kaybolur. Sunucu kayıt bulamadıysa aynı bilgileri forma
  // girerek aynı kimlikle tekrar denemeye izin ver. cashAttempt değişen içeriği reddeder.
  const transferBlocked = !target || !transferSum ||
    (!!pending && !(missing && lookupId && !draft && pending.startsWith('TRANSFER|')));
  const retryPending = async () => {
    if (!draft || !state) return;
    if (draft.action === 'open') return sendOpening(draft.body, true);
    if (draft.action === 'movements') return sendMovement(draft.body, true);
    if (!draft.approval) return sendExpense(draft.body, draft.photo, true);
    if (!manager || !pin) {
      // PIN saklanmaz. Aynı düzeltme forma geri konur, yalnız onay yeniden istenir.
      const row = state.expenses.find(r => r.id === draft.body.id);
      if (row) changeExpense(row);
      setTab('expense');
      setCategory(draft.body.categoryId ?? ''); setDescription(draft.body.description ?? ''); setWhy(draft.body.reason ?? '');
      if (draft.body.amount !== undefined) set('expense', decimal(draft.body.amount));
      setPhoto(draft.photo);
      throw new Error(t('Yönetici onayını yeniden girin, sonra yeniden deneyin.', 'Enter the manager approval again, then retry.'));
    }
    return sendExpense({ ...draft.body, approval: { membershipId: manager, pin } }, draft.photo, true);
  };
  const expenseList = state && <Stack spacing={1}>
    <Typography variant="h6">{t('Kasadan giderler','Register expenses')}</Typography>
    {!state.expenses.length && <Typography color="text.secondary">{t('Henüz gider yok.','No expenses yet.')}</Typography>}
    {state.expenses.map(r => <Box key={r.id} sx={{ ...wrap, borderBottom: 1, borderColor: 'divider', py: 1 }}>
      <Box sx={{ flex: 1 }}><b>{r.description}</b><Typography variant="body2">{r.createdByName} · {localInput(r.createdAt,state.timezone).replace('T',' ')}</Typography></Box>
      <b>{money(r.amount)}</b>
      {r.source === 'POS' && <Button onClick={() => changeExpense(r)}>{t('Düzenle','Edit')}</Button>}
    </Box>)}
  </Stack>;
  const s = state?.session;
  const matches = state?.tills && state.tills.length > 1 ? state.tills.filter(row => row.id === state.id) : [];
  const tillName = matches.length === 1 && matches[0].session?.id === s?.id ? matches[0].name?.trim() : undefined;
  const control = state?.control;
  const queued = state ? pendingQueues(state) : [];
  const acknowledged = queueAck && queued.length > 0;
  const sameQueues = (fresh: State) => !!state && queuesCovered(state, fresh);
  /** Kayıt anında kuyruk değişmişse hiçbir şey yazılmamıştır: güncel liste gösterilir, onay yeniden istenir. */
  const reviewQueues = async (e: unknown) => {
    if (!(e instanceof ApiError) || e.status !== 409 || e.code !== 'POS_OFFLINE_QUEUE_CHANGED') return;
    const rows = refusedQueues(e.details);
    if (rows && previous.current) {
      previous.current = withQueues(previous.current, rows);
      setState(previous.current);
    } else await refresh().catch(() => undefined);
    setQueueAck(false);
    askAgain.current = true;
    throw new Error(t('Gönderilmemiş çevrimdışı ödemeler değişti. Listeyi inceleyip yeniden onaylayın.', 'Unsent offline payments changed. Review the list and confirm again.'));
  };
  const countedCarry = waiting && !s && !state.closed && state.canFinishDay && carriesTickets(state, state.day);
  const carryNotice = (countedCarry || (expired && (legacy || state?.canFinalizeDay))) && !!control?.open.length && <Alert severity="info">
    {t('Sonraki kasaya devredilecek açık adisyon', 'Open checks to carry over')} · {control.open.length}
  </Alert>;
  const anotherOpen = (data: State) => data.tills?.some(row => row.id !== data.id && !!row.session);
  const blocked = state && control && !!(anotherOpen(state) || (!expired && control.open.length) || dayPaymentBlock(state) || control.approvals || (queued.length && !queueAck));
  const coins = (state?.denominations ?? []).map(value => ({ value, count: Number(values['coin'+value] || 0) }));
  const cashTotal = coins.reduce((total, coin) => total + coin.value * coin.count, 0);
  const fx = countCurrencies(state, values);
  const invalidCoins = count && (
    coins.some(c => !validCount(values['coin'+c.value] ?? '')) || cashTotal > 2_147_483_647
  );
  const removeBank = () => {
    const removed = 'bank' + (banks.length - 1);
    setBanks(old => old.slice(0, -1));
    setValues(old => {
      const rest = { ...old };
      delete rest[removed];
      return rest;
    });
    if (focus === removed) setFocus('bank' + (banks.length - 2));
  };
  const only = split && canCount && !state.closed;
  const recheckClosing = async () => {
    const fresh = await refresh();
    if (!fresh.closed || fresh.day !== state?.day || fresh.id !== state.id) {
      setError([state?.day, t('Kapanış kaydedilmiş olabilir. Raporu kontrol edin.', 'Closing may have been recorded. Check the report.')].join(' · '));
    }
  };
  const close = async (tillOnly: boolean) => {
    if (!s || !control || !state || !canCount || state.closed || !fx || invalidCoins || (!tillOnly && !legacy && !state.canFinalizeDay)) return;
    if (tillOnly ? !only || countBlocked(state, acknowledged) : blocked) return;
    const rows = banks.map((name,i) => ({ name: name || (banks.length === 1 ? 'Kart' : ''), amount: kurus(values['bank'+i] || '0') }));
    await onDayEnd(api.drawer.post<Count>('/day-end', {
      ...fx, sessionId: s.id, reason: diffReason, print: !tillOnly && print, banks: rows,
      ...(tillOnly ? { endDay: false } : {}),
      ...(acknowledged ? { offlineQueueAck: true } : {}), ...seenQueues(state),
      carryOver: kurus(values.carry || '0'), mobile: kurus(values.mobile || '0'),
      ...(count ? { denominations: coins } : { cash: kurus(values.cash ?? '') }),
    }).then(data => ({ ...data, currency: data.currency ?? currency, businessDate: data.businessDate ?? state.day })), false, recheckClosing).catch(async e => {
      if (active.current) await reviewQueues(e);
      throw e;
    });
  };
  const confirmCountAndDay = () => run(async () => {
    if (!state) return;
    setConfirmClose(false);
    if (split) {
      const fresh = await refresh();
      if (!active.current) return;
      const checks = fresh.control;
      if (!splitClose(fresh) || !sameCount(state, fresh) || fresh.closed || !fresh.canCloseTill ||
          !fresh.canFinalizeDay || fresh.currency !== state.currency ||
          fresh.denominations.join() !== state.denominations.join() ||
          expiredTill(fresh) !== expired || anotherOpen(fresh) ||
          (expired ? !sameCarry(state, fresh) : checks.open.length) || dayPaymentBlock(fresh) || checks.approvals ||
          !sameQueues(fresh)) {
        throw new Error(t('Kapanış bilgileri değişti. Yeniden kontrol edin.', 'Closing details changed. Check again.'));
      }
    }
    await close(false);
  });
  const confirm = (printReceipt: boolean) => run(async () => {
    if (!choice || !split || !state) return;
    setChoice(undefined);
    // Ne tarih, ne de ikinci bir sayım sessizce önceki onayın yerini alabilir.
    const fresh = await refresh();
    const changed = () => new Error(t('Kapanış bilgileri değişti. Yeniden kontrol edin.', 'Closing details changed. Check again.'));
    if (!active.current) return;
    if (state.currency !== fresh.currency || !splitClose(fresh) || !sameQueues(fresh) || (queued.length && !acknowledged) || !sameCount(state, fresh)) throw changed();
    if (choice.kind === 'till') {
      if (!fresh.canCloseTill || choice.sessionId !== fresh.session?.id || countBlocked(fresh, acknowledged) || fresh.closed ||
          fresh.denominations.join() !== state.denominations.join()) throw changed();
      await close(true);
      return;
    }
    if (!fresh.canFinalizeDay || carriesTickets(fresh, choice.day) !== carriesTickets(state, choice.day)) throw changed();
    const current = choice.day === fresh.day;
    if (current) {
      if (finishBlocked(fresh, acknowledged) || !sameCarry(state, fresh) || fresh.tills?.length !== state.tills?.length ||
          fresh.tills?.some(d => d.countedToday !== state.tills?.find(row => row.id === d.id)?.countedToday)) throw changed();
    } else if (!fresh.unfinishedDays?.includes(choice.day)) throw changed();
    try {
      const request = api.drawer.post<Count>('/day-end/finish', {
        businessDate: choice.day, print: printReceipt, offlineQueueAck: acknowledged, ...seenQueues(state),
      }).then(data => ({ ...data, currency: data.currency ?? fresh.currency, businessDate: choice.day }));
      // Bugünün Z işlemi personel oturumlarını sonlandırdı. Geçersiz oturumla özet isteme.
      if (current) {
        await onDayEnd(request, true, recheckClosing);
        return;
      }
      // Önceki günü kapatmak bugünkü kasayı ve oturumu etkilemez.
      setFinished(await request);
      // Onay bu günün Z'si içindi. Başka gün yeniden sorar.
      setQueueAck(false);
      setState({ ...fresh, unfinishedDays: fresh.unfinishedDays?.filter(day => day !== choice.day) });
    } catch (e) {
      if (active.current) await reviewQueues(e);
      if (!current && (isRetryable(e) || (e instanceof ApiError && e.status === 408))) {
        const latest = await refresh().catch(() => undefined);
        // Gün bekleyenler arasında yoksa ve kasası yeniden açılmadıysa gün sonu alınmıştır.
        if (latest?.unfinishedDays && latest.day !== choice.day && !latest.unfinishedDays.includes(choice.day)) {
          setQueueAck(false);
          setNotice(fmtDate(choice.day) + ' · ' + t('Gün sonu alındı.', 'Day end completed.'));
          return;
        }
        throw new Error(t('Kapanış kaydedilmiş olabilir. Raporu kontrol edin.', 'Closing may have been recorded. Check the report.'));
      }
      if (e instanceof ApiError && e.status === 409) await refresh().catch(() => undefined);
      throw e;
    }
    await refresh();
  });

  return <Dialog open maxWidth="lg" fullWidth sx={view === 'report' ? {
    '& .MuiDialog-paper': { m: { xs: 0, sm: 4 }, width: { xs: '100%', sm: 'calc(100% - 64px)' },
      maxHeight: { xs: '100dvh', sm: 'calc(100% - 64px)' }, height: { xs: '100dvh', sm: 'auto' } },
    '& .MuiDialogContent-root': { px: { xs: 1.75, sm: 3 } },
  } : {
    ...touch,
    '& .MuiTab-root, & .MuiDialogContent-root .MuiInputBase-root, & .MuiIconButton-root': { minHeight: 48, minWidth: 48 },
    '& .MuiInputLabel-root:not(.MuiInputLabel-shrink)': { mt: '4px' },
    '& .MuiDialog-paper': { mx: { xs: 1, sm: 4 }, width: { xs: 'calc(100% - 16px)', sm: 'calc(100% - 64px)' },
      '@media (max-height: 420px)': { my: 0.5, maxHeight: 'calc(100dvh - 8px)' } },
    '& .MuiDialogContent-root': { px: { xs: 1.75, sm: 3 } },
  }} onClose={busy ? undefined : dismiss} aria-labelledby="drawer-title">
    <DialogTitle id="drawer-title" sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 0.75, px: { xs: 1.75, sm: 3 },
      '@media (max-height: 420px)': { py: 0.5, rowGap: 0.25, fontSize: 16, maxHeight: '30dvh', overflowY: 'auto' },
    }}>{t('Kasa ve gün sonu','Register and day end')} {state && ' · ' + state.day}
      {tillName && <Typography component="bdi" dir="auto" fontWeight={700} sx={{ overflowWrap: 'anywhere', maxWidth: '100%' }}>{tillName}</Typography>}
      {s && <Chip sx={{ maxWidth: '100%', height: 'auto', '& .MuiChip-label': { whiteSpace: 'normal', overflowWrap: 'anywhere', py: 0.5 } }}
        label={s.cashier + ' · ' + t('Açılış','Opening') + ' ' + countMoney(s.opening, state?.currency)}/>}</DialogTitle>
    {state && !savedBeforeRefresh && <Tabs variant="scrollable" value={view} onChange={(_,v: DrawerView) => { if (busy) return; switchTab(v); }}>
      <Tab disabled={busy || (expired && !handover)} value="cash" label={handover ? t('Vardiya devri','Handover') : t('Kasa','Register')}/><Tab disabled={busy || !s || (expired && view !== 'expense')} value="expense" label={t('Giderler','Expenses')}/>
      {allowsSpot(state) && <Tab disabled={busy} value="spot" label={t('Ara sayım','Spot count')}/>}
      <Tab disabled={busy || (!expired && !canCount && !waiting)} value="close" label={t('Gün sonu','Day end')}/>
      {state.canReport && <Tab disabled={busy} value="report" label={t('X raporu','X report')}/>}
      {state.canReport && <Tab disabled={busy} value="history" label={t('Hareketler','Timeline')}/>}
    </Tabs>}
    <DialogContent ref={contentRef} dividers sx={{ overflowAnchor: 'none', '@media (max-height: 420px)': { py: 0.5 } }}>
      <Box ref={pendingFocus.box} tabIndex={-1} sx={{ outline: 'none' }}>
        {pending && !busy && <PendingCash label={cashLabel(pending, state?.currency, t)} missing={missing} canLookup={!!lookupId} canRetry={!!draft}
          canReport={!!state?.canReport} reviewing={review} reviewed={!state?.canReport || view === 'history'} finishReview={finishReview}
          check={() => { pendingFocus.hold(); void run(() => checkResult()); }}
          history={() => { pendingFocus.hold(); void run(checkHistory); }}
          retry={() => { pendingFocus.hold(); void run(retryPending); }}
          abandon={() => { pendingFocus.hold(); void run(() => checkResult(true)); }}/>}
        {past && !busy && state?.acceptsRequestId === true && <PastCash label={cashLabel(past.value, state.currency, t)}
          check={() => { pendingFocus.hold(); void run(checkPast); }}/>}
        {abandoned && <AbandonedCash label={abandoned.label} past={abandoned.past} canReport={!!state?.canReport} dismiss={() => setAbandoned(undefined)}/>}
      </Box>
      {expired && <Alert severity="warning">{t('Kasanın süresi doldu. Nakit almak için gün sonunu tamamlayıp yeni kasa açın.', 'Register expired. Close the day and open a new register before taking cash.')}</Alert>}
      {busy && <CircularProgress size={24}/>}
      {error && <Alert severity="error" role="alert" sx={{ mb: 1 }}>{error}</Alert>}
      {shiftChanged && <Alert severity="warning" onClose={() => setShiftChanged(false)}>
        {t('Kasa oturumu değişti. Yeni sayım için tutarları tekrar girin.', 'Register session changed. Enter fresh amounts for this count.')}
      </Alert>}
      {!savedBeforeRefresh && s && state?.cashLimit?.over === true && <CashWarning/>}
      {s?.overdue && <Alert severity="warning" sx={{ mb: 1 }}>
        {t('Kasa önceki iş gününden açık kaldı.', 'The register is still open from the previous business day.')}
        {s.openedMinutes != null && ' · ' + s.openedMinutes + ' ' + t('dk', 'min')}
      </Alert>}
      {(savedBeforeRefresh || notice) && <Alert severity="success">{savedBeforeRefresh || notice}</Alert>}
      {receiptWarning && <Alert severity="warning" onClose={() => setReceiptWarning('')}>{receiptWarning}</Alert>}
      {state && !savedBeforeRefresh && <Box component="fieldset" disabled={busy} sx={{ border: 0, p: 0, m: 0, minWidth: 0 }}>
        {view === 'report' && state.canReport && <RegisterReport key={JSON.stringify([state.id, memberId, state.day, state.session?.id, state.session?.cashierId])}
          api={api} state={state} memberId={memberId} lock={lock}/>}
        {view === 'history' && <DrawerHistory currency={currency} rows={state.timeline} tz={state.timezone}/>}
        {view === 'spot' && s && <SpotCountForm key={JSON.stringify([state.id, state.day, s.id, s.cashierId, memberId, state.currency, currencies(state), state.spotCountKinds])} state={state} api={api} memberId={memberId}
          refresh={refresh} sameShift={sameCount} run={run} busy={busy}/>}
        {view !== 'spot' && view !== 'history' && view !== 'report' && <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: 'minmax(0,1fr) auto' } }}>
          <Stack spacing={2}>
            {view === 'cash' && waiting && <Button variant="outlined" onClick={() => switchTab('close')}>
              {t('Gün sonu bekliyor', 'Day end pending')}
            </Button>}
            {view === 'cash' && s && <TillInformation state={state}/>}
            {view === 'cash' && (!s ? state.closed ? <>
              {(!state.fiscalZ || state.fiscalZ.status === 'NOT_CONFIGURED') && <Alert severity="info">{t('Bu iş günü kapandı.','This business day is closed.')}</Alert>}
              {state.fiscalZ && <ZReport currency={currency} z={state.fiscalZ}/>}
              <ReopenDay key={JSON.stringify([state.id, state.dayReopen])} state={state} api={api} memberId={memberId}
                disabled={busy || !!pending} run={run} refresh={refresh} currentCashier={currentCashier} notice={setNotice}/>
            </> : <>
              <Typography variant="h6">{t('Kasayı başlat','Start register')}</Typography>
              {input('opening', amountLabel(t('Açılış tutarı', 'Opening amount')))}
              {Array.isArray(openingPresets) && openingPresets.length > 0 && <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
                {Array.from(new Set(openingPresets)).filter(n => Number.isInteger(n) && n >= 0 && n <= 2_000_000_000).slice(0, 6).map(n => (
                  <Button key={n} variant="outlined" disabled={busy || !!pending} sx={{ minHeight: 48 }}
                    aria-pressed={values.opening === decimal(n)}
                    onClick={() => { setFocus('opening'); set('opening', decimal(n)); }}>{money(n)}</Button>
                ))}
              </Stack>}
              {state.suggested !== null && <Alert severity={decimal(state.suggested) === values.opening ? 'info' : 'warning'}>
                {decimal(state.suggested) !== values.opening && t('Açılış tutarı farklı. ', 'Opening amount differs. ')}{t('Önceki kapanışta bırakılan', 'Previous closing float')} {money(state.suggested)}</Alert>}
              <Button variant="contained" onClick={() => run(async () => sendOpening({ opening: kurus(values.opening) }))}>{missing && pending.startsWith('OPEN|') ? t('Açılışı tekrar gönder','Retry opening') : t('Kasayı aç','Open register')}</Button>
            </> : <>
              {!expired && <Box sx={wrap}>
                {['IN','OUT','DROP','HANDOVER',...(state.canOpenDrawer ? ['NO_SALE'] : [])].map((k,i) =>
                  <Button key={k} variant={move === k ? 'contained' : 'outlined'} onClick={() => { if (move === 'TRANSFER') { set('movement', ''); setWhy(''); } setMove(k); setDestination(''); setFocus('movement'); }}>{[t('Para girişi','Cash in'),t('Para çıkışı','Cash out'),t('Ara çekim','Cash drop'),t('Vardiya devri','Handover'),t('Çekmeceyi aç','Open drawer')][i]}</Button>)}
                {(targets.length > 0 || move === 'TRANSFER') && <Button variant={move === 'TRANSFER' ? 'contained' : 'outlined'}
                  onClick={() => { setMove('TRANSFER'); setFocus('movement'); setDestination(''); set('movement', ''); setWhy(''); }}>
                  {t('Kasa aktarımı', 'Cash transfer')}</Button>}
              </Box>}
              {move === 'TRANSFER' && <Box sx={wrap}>
                {targets.map(d => <Button key={d.session} aria-pressed={target === d}
                  variant={target === d ? 'contained' : 'outlined'} sx={{ minHeight: 48, overflowWrap: 'anywhere' }}
                  onClick={() => setDestination(d.session)}>{d.name}</Button>)}
              </Box>}
              {move === 'HANDOVER' ? <TextField select label={t('Yeni kasiyer','New cashier')} value={next} onChange={e => setNext(e.target.value)}>
                {state.people.filter(p => p.id !== s.cashierId).map(p => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
              </TextField> : move !== 'NO_SALE' && input('movement',amountLabel(t('Tutar', 'Amount')))}
              {move === 'TRANSFER' && !!transferSum && expectedCash != null && Number.isSafeInteger(expectedCash) && transferSum > expectedCash &&
                <Alert severity="warning">
                  {fillWords(t('Beklenen nakit {cash}. Aktarmak istediğiniz {amount} bu tutarı aşıyor.',
                    'Expected cash is {cash}. Your transfer of {amount} exceeds this amount.'),
                  { cash: money(expectedCash), amount: money(transferSum) })}
                </Alert>}
              <NoteKeyboard value={why} onChange={setWhy} label={t('Neden','Reason')} maxLength={move === 'NO_SALE' ? 200 : 300}>
                <TextField label={t('Neden','Reason')} value={why} onChange={e => setWhy(e.target.value)}/>
              </NoteKeyboard>
              <Button variant="contained" disabled={!why.trim() || (move === 'TRANSFER' && transferBlocked) || (move === 'HANDOVER' && !state.people.some(p => p.id === next && next !== s.cashierId))} onClick={() => run(async () => {
                if (move === 'TRANSFER') {
                  if (!target || transferBlocked) return;
                  return sendMovement({ kind: move, amount: transferSum, reason: why, toDrawerId: target.id, toSessionId: target.session });
                }
                if (move === 'NO_SALE') {
                  const command = await api.drawer.post<{ status: string }>('/drawer/open', { reason: move, note: why, clientRequestId: newOpId() });
                  setNotice(t('Çekmece komutu', 'Drawer command') + ' · ' + command.status);
                  setWhy(''); set('movement',''); await refresh();
                  return;
                }
                await sendMovement({ kind: move, reason: why, ...(move === 'HANDOVER' ? { cashierId: next } : { amount: kurus(values.movement ?? '') }) });
              })}>{move === 'TRANSFER' && target && transferSum ? target.from + ' → ' + target.name + ' · ' + money(transferSum) : move === 'NO_SALE' ? t('Açma isteği gönder','Request opening') : missing && pending.startsWith(move + '|') ? t('Hareketi tekrar gönder','Retry movement') : t('Kaydet','Save')}</Button>
            </>)}
            {view === 'expense' && <>
              <Box sx={wrap}>{state.categories.map(c => <Chip key={c.id} label={c.name} onClick={() => { setCategory(c.id); if (!description) setDescription(c.name); }}
                color={(category || state.categories[0]?.id) === c.id ? 'primary' : 'default'}/>)}</Box>
              <NoteKeyboard value={description} onChange={setDescription} label={t('Açıklama','Description')} maxLength={300}>
                <TextField label={t('Açıklama','Description')} required value={description} onChange={e => setDescription(e.target.value)}/>
              </NoteKeyboard>
              {input('expense',amountLabel(t('Gider tutarı', 'Expense amount')))}
              <Button component="label">{photo?.name ?? t('Fiş fotoğrafı ekle','Add receipt photo')}<input hidden type="file" accept="image/*" capture="environment" onChange={e => setPhoto(e.target.files?.[0])}/></Button>
              {expense && <>
                <NoteKeyboard value={why} onChange={setWhy} label={t('Değişiklik / silme gerekçesi','Reason for editing or deleting')} maxLength={300}>
                  <TextField label={t('Değişiklik / silme gerekçesi','Reason for editing or deleting')} value={why} onChange={e => setWhy(e.target.value)}/>
                </NoteKeyboard>
                {!state.canApprove && <Box sx={wrap}>
                  <TextField select label={t('Onaylayan','Approver')} value={manager} sx={{ minWidth: 150 }} onChange={e => { setManager(e.target.value); setPin(''); }}>
                    {state.people.filter(p => p.approve && p.id !== memberId).map(p => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
                  </TextField>
                  <TextField type="password" label={t('Yönetici PIN','Manager PIN')} value={pin} onChange={e => setPin(e.target.value)}/>
                </Box>}
              </>}
              <Box sx={wrap}>
                <Button variant="contained" onClick={() => saveExpense(false)}>{missing && pending.startsWith('EXPENSE|') && !expense ? t('Gideri tekrar gönder','Retry expense') : expense ? t('Düzeltmeyi onayla','Approve edit') : t('Gider ekle','Add expense')}</Button>
                {expense && <>{!expired && <Button color="error" onClick={() => saveExpense(true)}>{t('Silmeyi onayla','Approve deletion')}</Button>}<Button onClick={() => changeExpense()}>{t('Vazgeç','Cancel')}</Button></>}
              </Box>
              {expenseList}
            </>}
            {view === 'close' && countedCarry && control && !!control.open.length && <>
              {carryNotice}
              <OpenList currency={currency} rows={control.open} t={t}/>
            </>}
            {view === 'close' && waiting && <AwaitingClose state={state} acknowledged={acknowledged} choose={day => setChoice({ kind: 'day', day })}/>}
            {view === 'close' && (canCount || waiting) && control?.offline && <OfflineChecks expired={expired} currency={currency}
              data={{ ...control.offline, ...(canCount && state.tillControl?.offline), queues: queued }} ack={queueAck} onAck={setQueueAck} field={ackField} t={t}/>}
            {view === 'close' && canCount && s && control && <>
              <Typography variant="h6">{t('1 · Kapanış kontrolleri','1 · Closing checks')}</Typography>
              {carryNotice}
              <OpenList currency={currency} rows={control.open} t={t}/>
              <Box sx={wrap}>{[t('Bekleyen ödeme / iade','Pending payment / refund'),t('Cihaz iptali','Device reversal'),t('Yönetici onayı','Manager approval'),t('Kurye nakdi bekliyor','Pending courier cash'),t('Tutarı tutmayan fiş','Receipt mismatch'),t('Entegrasyonsuz ödeme','Manual payment')].map((label,i) => {
                const branch = [control.pending, control.pendingVoid, control.approvals, control.couriers ?? 0, control.issues, control.manual][i];
                const local = [state.tillControl?.pending, state.tillControl?.pendingVoid, 0, state.tillControl?.couriers][i];
                const n = branch || local || 0;
                return <Chip key={label} color={n ? i < 4 ? 'error' : 'warning' : 'success'} label={label + ' · ' + n}/>;
              })}</Box>
              {!!state.unmatched?.length && <Alert severity="warning">
                {t('ÖKC ile eşlenmemiş adisyonlar', 'Checks not matched to the fiscal device')} · {state.unmatched.length}
                {state.unmatched.map(row => <Typography variant="body2" key={row.id}>#{row.number} · {row.reason}</Typography>)}
              </Alert>}
              {blocked && <Alert severity="warning">{anotherOpen(state) ? t('Önce açık kasaları sayın.', 'Count open registers first.') : expired ? t('Bekleyen işlemleri sonuçlandırın.', 'Resolve pending operations.') : t('Kırmızı satırları ve açık adisyonları sonuçlandırın.','Resolve pending items and open tickets.')}</Alert>}
              {expenseList}{!expired && <Button onClick={() => switchTab('expense')}>{t('Gider ekle','Add expense')}</Button>}
              <Typography variant="h6">{t('2 · Kör sayım','2 · Blind count')}</Typography>
              <FormControlLabel control={<Checkbox disabled={!coins.length} checked={count} onChange={e => { if (!coins.length) return; setCount(e.target.checked); setFocus(startField('close', state, e.target.checked)); }}/>} label={t('Küpür adediyle say','Count by denomination')}/>
              {count ? <><Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(120px,1fr))', gap: 1.5 }}>
                {coins.map(c => input('coin'+c.value, money(c.value) + ' ' + t('× adet', '× units')))}
              </Box>
                {invalidCoins ? <Alert severity="error">
                  {t('Küpür adetlerini tam sayı olarak girin ve toplamı kontrol edin.', 'Enter whole banknote counts and check the total.')}
                </Alert> : <b>{t('Sayılan nakit', 'Counted cash')} {money(cashTotal)}</b>}
              </> : input('cash',amountLabel(t('Nakit', 'Cash')))}
              <CurrencyInputs state={state} values={values} focus={padField} select={setFocus} change={set}/>
              {banks.map((b,i) => <Box key={i} sx={wrap}>
                <TextField size="small" label={t('Banka adı','Bank name')} value={b} onChange={e => setBanks(banks.map((v,j) => i === j ? e.target.value : v))}/>
                {input('bank'+i,amountLabel(t('Kart', 'Card')))}
              </Box>)}
              <Box sx={wrap}>
                <Button disabled={banks.length >= 50} onClick={() => { setFocus('bank' + banks.length); setBanks([...banks,'']); }}>
                  {t('Banka ekle','Add bank')}
                </Button>
                {banks.length > 1 && <Button onClick={removeBank}>{t('Son bankayı kaldır','Remove last bank')}</Button>}
              </Box>
              {input('mobile',amountLabel(t('Mobil ödeme', 'Mobile payment')))}{input('carry',amountLabel(t('Kasada bırakılan', 'Float left')))}
              <Typography variant="h6">{t('3 · Gün sonu','3 · Day end')}</Typography>
              <NoteKeyboard value={diffReason} onChange={setDiffReason} label={t('Fark varsa gerekçesi','Reason for any difference')} maxLength={300}>
                <TextField label={t('Fark varsa gerekçesi','Reason for any difference')} value={diffReason} onChange={e => setDiffReason(e.target.value)}/>
              </NoteKeyboard>
              {legacy && <FormControlLabel control={<Checkbox checked={print} onChange={e => setPrint(e.target.checked)}/>} label={t('Kapanış fişini yazdır','Print closing receipt')}/>}
              {only && <>
                <Typography color="text.secondary" variant="body2">
                  {t('Vardiya bitiyorsa yalnız kasayı kapatın. Gün açık kalır.', 'For a shift change, close only the register. The day stays open.')}
                </Typography>
                <Button variant="outlined" disabled={busy || countBlocked(state, acknowledged) || !fx || invalidCoins}
                  onClick={() => setChoice({ kind: 'till', sessionId: s.id, day: state.day })}>
                  {t('Yalnız kasayı kapat', 'Close register only')}
                </Button>
              </>}
              {(legacy || state.canFinalizeDay) && <Button color="primary" variant="contained" disabled={busy || state.closed || !!blocked || !fx || invalidCoins} onClick={() => setConfirmClose(true)}>{t('Sayımı kaydet ve Z al','Save count and close business day')}</Button>}
            </>}
          </Stack>
          {!state.closed && !(view === 'close' && !canCount) && !(view === 'cash' && s && (move === 'HANDOVER' || move === 'NO_SALE')) &&
            <Box sx={{ position: { md: 'sticky' }, top: 0, alignSelf: 'start', width: { md: 236 } }}>{keypad}</Box>}
        </Box>}
      </Box>}
    </DialogContent>
    {confirmClose && state && <Dialog open maxWidth="xs" fullWidth sx={touch}
      {...closeGuard.dialog}
      onClose={(_, reason) => {
        if (reason === 'backdropClick' && !closeGuard.ready) return;
        setConfirmClose(false);
      }}
      aria-labelledby="end-day-title" aria-describedby="end-day-message">
      <DialogTitle id="end-day-title">{t('İş günü kapatılsın mı?', 'Close this business day?')}</DialogTitle>
      <DialogContent id="end-day-message">
        {carryNotice}
        <Typography>{state.day} · {s?.cashier}</Typography>
        {tillName && <Typography component="bdi" dir="auto" fontWeight={700} sx={{ overflowWrap: 'anywhere' }}>{tillName}</Typography>}
        {split && <FormControlLabel control={<Checkbox checked={print} onChange={e => setPrint(e.target.checked)}/>} label={t('Kapanış fişini yazdır','Print closing receipt')}/>}
        <Alert severity="warning" sx={{ mt: 2 }}>{t('Gün sonu alındığında bu şubede aynı iş günü içinde tekrar satış yapılamaz.', 'After closing, this branch cannot make more sales for this business day.')}</Alert>
      </DialogContent>
      <DialogActions>
        <Button autoFocus onClick={() => setConfirmClose(false)}>{t('Vazgeç','Cancel')}</Button>
        <Button color="error" variant="contained" disabled={!closeGuard.ready || !fx || invalidCoins || busy || !!blocked || !s || state.closed}
          onClick={event => { if (closeGuard.accepts(event)) void confirmCountAndDay(); }}>{t('Günü kapat','Close day')}</Button>
      </DialogActions>
    </Dialog>}
    {choice && state && <ClosePrompt tillName={tillName} carry={carriesTickets(state, choice.day)} choice={choice} busy={busy} cancel={() => setChoice(undefined)} accept={confirm}/>}
    {finished && <Dialog open maxWidth="sm" fullWidth sx={touch} onClose={() => setFinished(undefined)} aria-labelledby="finished-day-title">
      <DialogTitle id="finished-day-title">{t('Gün sonu', 'Day end')}</DialogTitle>
      <DialogContent dividers><Result data={finished}/></DialogContent>
      <DialogActions><Button onClick={() => setFinished(undefined)}>{t('Kapat', 'Close')}</Button></DialogActions>
    </Dialog>}
    <DialogActions>
      {(savedBeforeRefresh || view !== 'report') && <Button disabled={busy} onClick={() => run(savedBeforeRefresh ? () => refreshAfterRecord(savedBeforeRefresh) : refresh)}>{t('Yenile','Refresh')}</Button>}
      <Button disabled={busy} onClick={dismiss}>{t('Kapat','Close')}</Button>
    </DialogActions>
  </Dialog>;
}

/** POS-10b: gün sonunda çevrimdışı ödemeler (docs/pos-cevrimdisi.md §16). */
function OfflineChecks({ data, ack, onAck, field, t, currency, expired }: { field: RefObject<HTMLInputElement | null>; expired: boolean; currency: string; data: OfflineDay; ack: boolean; onAck(v: boolean): void; t(tr: string, en: string): string }) {
  const { queues, payments, unmatched, diffs } = data;
  if (!queues.length && !payments.count && !unmatched.count && !diffs.count) return null;
  return <Stack spacing={1}>
    {!!queues.length && <Alert severity="error" role="alert">
      <b>{t('Cihazda gönderilmemiş çevrimdışı ödeme var','Unsent offline payments on a device')}</b>
      {queues.map((q, i) => <Typography variant="body2" key={q.terminalId + i}>{q.name} · {q.payments} {t('ödeme','payments')} · {fmtMoney(q.amount, currency)}</Typography>)}
      <Typography variant="body2">{expired
        ? t('Bu kasanın süresi doldu. Gönderilemeyen nakit ödemeleri kontrol edin. Kapatmak için kutuyu işaretleyin, günü kapatın ve yeni kasa açın. Çakışmalar ekranından yeniden deneyin. Bu ödemeler kapanan güne yazılamaz.', 'This register expired. Review unsent cash payments. To proceed, tick the box, close the day and open a new register. Retry from Conflicts. These payments cannot be posted to the closed day.')
        : t('Cihazı internete bağlayıp kuyruğun gitmesini bekleyin. Z alınırsa bu ödemeler bu güne yazılamaz; cihazda kasa farkı olarak kaydedilir.','Connect the device and wait for its queue. After Z these payments cannot be written to this day and become cash differences.')}</Typography>
      <FormControlLabel sx={{ minHeight: 48 }} control={<Checkbox checked={ack} inputRef={field} onChange={e => onAck(e.target.checked)}/>} label={t('Bekleyemiyorum, bilerek kapat','Close anyway')}/>
    </Alert>}
    {(!!payments.count || !!unmatched.count || !!diffs.count) && <Alert severity={unmatched.count ? 'warning' : 'info'}>
      {!!payments.count && <Typography variant="body2">{t('Çevrimdışı alınan ödemeler','Offline payments')}: {payments.count} · {fmtMoney(payments.amount, currency)} ({t('beklenen tutara dahil','included in expected')})</Typography>}
      {!!unmatched.count && <Typography variant="body2">{t('Eşlenecek kart ("sonra eşle")','Cards to match')}: {unmatched.count} · {fmtMoney(unmatched.amount, currency)}</Typography>}
      {!!diffs.count && <Typography variant="body2">{t('Kasa farkı (çevrimdışı)','Offline cash differences')}: {t('kasada fazla','kept')} {fmtMoney(diffs.kept, currency)} · {t('iade','refunded')} {fmtMoney(diffs.refunded, currency)}</Typography>}
    </Alert>}
  </Stack>;
}
