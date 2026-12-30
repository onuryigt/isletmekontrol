/**
 * POS cari ekranı (Kardo `/running_accounts`; bizde POS_ACCOUNT_MANAGE
 * ister): liste (ad, telefon, bakiye, limit), arama, detay (hareketler) ve
 * tahsilat (nakit, kart, EFT, hesaba ödeme, diğer). ⋮ menüsünden açılır.
 */
import { useOfflineOptional } from '../offline/OfflineContext';
import { ApiError } from '../../../api/client';
import { RegisterTextField } from '../RegisterTextField';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import { NoteKeyboard } from '../NoteKeyboard';
import CloseIcon from '@mui/icons-material/Close';
import { Alert, Box, Button, ButtonBase, Checkbox, Chip, FormControlLabel, CircularProgress, Dialog, IconButton, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useDs } from '../../../design/ds';
import { FONT_DISPLAY } from '../../../design/tokens';
import { fmtMoney, timeOf } from '../../../lib/format';
import { errorCode } from '../../../lib/posTicketOps';
import { posPhrase } from '../../../lib/posPhrases';
import type { PosApi } from '../posApi';
import { type Say, useSharedLocale, useSteadyText } from '../terminalLanguage';
import { displayNumberSx, useFocusRing } from '../ui';
import { limitText, NewAccount, type PosAccount } from './AccountPicker';
import { type CollectionFlags, CollectionChanged, collectionRejected, collectionTickets, collectionRevision, clearCollection, lookupCollection, pendingCollection, sendCollection } from './collectionRequest';
import { listOf } from './directCommand';
import { amountText, parseAmount, payErrorText } from './paymentModel';

/** Kaydın değiştiğini bildiren iç hata, terminalin dilinde. */
const changedText = (err: Error, tr: Say) => (err.message === new CollectionChanged().message ? tr('Tahsilat durumu değişti. Önce kayıtları kontrol edin.', 'The collection status changed. Check the records first.') : err.message);

export const COLLECT_METHODS = [
  { value: 'CASH', label: 'Nakit' },
  { value: 'CARD', label: 'Kart' },
  { value: 'EFT', label: 'EFT / havale' },
  { value: 'PAID_TO_ACCOUNT', label: 'Hesaba ödendi' },
  { value: 'OTHER', label: 'Diğer' },
] as const;

/** Yöntemin terminalin dilindeki adı; tanınmayan yöntemde sunucunun adı. */
const methodName = (method: string | null | undefined, fallback: string, tr: Say) =>
  method === 'CASH' ? tr('Nakit', 'Cash') : method === 'CARD' ? tr('Kart', 'Card') : method === 'EFT' ? tr('EFT / havale', 'Bank transfer')
    : method === 'PAID_TO_ACCOUNT' ? tr('Hesaba ödendi', 'Paid into account') : method === 'OTHER' ? tr('Diğer', 'Other') : fallback;
const kindName = (e: Entry, tr: Say) => {
  if (e.kind === 'COLLECTION' && e.amount === 0) return tr('Tahsilatsız işlem', 'No payment taken');
  if (e.reversesId) return tr('Tahsilat iadesi', 'Collection reversed');
  if (e.kind === 'ADJUST') return tr('Düzeltme', 'Adjustment');
  if (e.kind && e.kind !== 'COLLECTION' && e.kind !== 'CHARGE') return e.kindLabel ?? e.kind;
  return (e.kind ? e.kind === 'COLLECTION' : e.amount >= 0) ? tr('Tahsilat', 'Collection') : tr('Harcama', 'Charge');
};

interface Entry {
  id: string;
  amount: number;
  kind?: string;
  kindLabel?: string;
  method?: string | null;
  methodLabel?: string | null;
  reversed?: boolean;
  reversal?: unknown;
  reversesId?: string;
  type?: string;
  note?: string | null;
  createdAt: string;
  ticketNumber?: number | null;
  byName?: string | null;
}

export function AccountsScreen({ api, currency, open, onClose }: { api: PosApi; currency?: string; open: boolean; onClose(): void }) {
  const tr = useSteadyText();
  const ds = useDs();
  const ring = useFocusRing();
  const [initial, setInitial] = useState('');
  const [creating, setCreating] = useState(false);
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<PosAccount[] | null>(null);
  const [error, setError] = useState<{ message: string; blocked: boolean } | null>(null);
  const [sel, setSel] = useState<PosAccount | null>(null);

  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision((n) => n + 1);

  useEffect(() => {
    if (!open) return;
    // Önceki süzgecin geç gelen yanıtı yeni sorgunun yetki hatasını kaldırmasın.
    let active = true;
    const t = setTimeout(async () => {
      try {
        const result = await api.accounts(q.trim(), initial);
        if (!active) return;
        setRows(listOf<PosAccount>(result, 'accounts', 'items', 'rows'));
        setError(null);
      } catch (err) {
        if (!active) return;
        setRows(null);
        // Liste yenilenemese de seçili hesabın tahsilat sonucu ve kontrol düğmesi kalır.
        if (err instanceof ApiError && err.status === 0) {
          setError({ message: tr('Cari listesi yenilenemedi.', 'The account list could not be refreshed.'), blocked: false });
          return;
        }
        setSel(null);
        const code = errorCode(err);
        const blocked = code === 'ACCOUNTS_DISABLED' || code === 'POS_ACCOUNT_NOT_ALLOWED';
        if (blocked) setCreating(false);
        setError({ message: payErrorText(err, tr), blocked });
      }
    }, 250);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [api, open, q, initial, revision, tr]);

  return (
    <Dialog open={open} onClose={onClose} fullScreen aria-labelledby="pos-accounts-title" slotProps={{ paper: { sx: { bgcolor: ds.bg } } }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ px: 2, minHeight: 60, bgcolor: ds.surface, borderBottom: `1px solid ${ds.line}` }}>
        {sel && (
          <IconButton aria-label={tr('Listeye dön', 'Back to list')} onClick={() => setSel(null)} sx={{ display: { md: 'none' } }}>
            <ArrowBackIcon />
          </IconButton>
        )}
        <Typography id="pos-accounts-title" component="h1" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, fontSize: 20, flex: 1 }}>
          {tr('Cari hesaplar', 'Customer accounts')}
        </Typography>
        <IconButton aria-label={tr('Kapat', 'Close')} onClick={onClose}>
          <CloseIcon />
        </IconButton>
      </Stack>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '400px minmax(0,1fr)' }, minHeight: 0, flex: 1 }}>
        <Box sx={{ display: { xs: sel ? 'none' : 'flex', md: 'flex' }, flexDirection: 'column', minHeight: 0, borderRight: { md: `1px solid ${ds.line}` } }}>
          {!error?.blocked && <Box sx={{ p: 1.5 }}>
            <RegisterTextField label={tr('Ara (ad ya da telefon)', 'Search (name or phone)')} value={q} onValue={v => setQ(v)} fullWidth autoComplete="off" />
            <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
              <TextField select fullWidth size="small" label={tr('Baş harf', 'First letter')} value={initial} onChange={(e) => setInitial(e.target.value)}>
                <MenuItem value="">{tr('Tümü', 'All')}</MenuItem>
                {[...'ABCÇDEFGĞHIİJKLMNOÖPRSŞTUÜVYZ'].map((l) => <MenuItem key={l} value={l}>{l}</MenuItem>)}
              </TextField>
              <Button onClick={() => setCreating(!creating)} sx={{ flexShrink: 0 }}>{creating ? tr('Vazgeç', 'Cancel') : tr('Yeni müşteri', 'New customer')}</Button>
            </Stack>
            {creating && <NewAccount api={api} onCreated={(a) => {
              setCreating(false); setSel(a); setQ(''); setInitial(''); refresh();
            }} />}
          </Box>}
          {error && (
            <Alert severity="error" sx={{ mx: 1.5 }} action={!error.blocked && <Button onClick={refresh}>{tr('Yenile', 'Refresh')}</Button>}>
              {error.message}
            </Alert>
          )}
          <Box sx={{ overflow: 'auto', px: 1.5, pb: 1.5 }}>
            {error ? null : !rows ? (
              <Box sx={{ display: 'grid', placeItems: 'center', py: 4 }}>
                <CircularProgress aria-label={tr('Yükleniyor', 'Loading')} />
              </Box>
            ) : !rows.length ? (
              <Typography color="text.secondary" sx={{ textAlign: 'center', py: 4 }}>
                {tr('Cari hesap bulunamadı.', 'No accounts found.')}
              </Typography>
            ) : (
              <Box component="ul" aria-label={tr('Cari listesi', 'Account list')} sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gap: 0.75 }}>
                {rows.map((a) => (
                  <Box component="li" key={a.id}>
                    <ButtonBase
                      onClick={() => setSel(a)}
                      aria-current={sel?.id === a.id ? 'true' : undefined}
                      sx={{ width: '100%', minHeight: 56, px: 1.5, py: 1, justifyContent: 'space-between', textAlign: 'left', border: `1px solid ${sel?.id === a.id ? ds.accent : ds.line}`, borderRadius: '12px', bgcolor: ds.surface, ...ring }}
                    >
                      <Box sx={{ minWidth: 0 }}>
                        <Typography sx={{ fontWeight: 700 }} noWrap>
                          {a.name}
                        </Typography>
                        <Typography variant="body2" color="text.secondary">
                          {a.phone ?? '—'}
                        </Typography>
                      </Box>
                      <Typography sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: a.balance < 0 ? ds.crit : ds.ink }}>{fmtMoney(a.balance, currency)}</Typography>
                    </ButtonBase>
                  </Box>
                ))}
              </Box>
            )}
          </Box>
        </Box>
        <Box sx={{ display: { xs: sel ? 'block' : 'none', md: 'block' }, overflow: 'auto', p: 2 }}>
          {error?.blocked ? null : sel ? (
            <AccountDetail currency={currency} key={sel.id} api={api} account={sel} onChanged={refresh} />
          ) : (
            <Typography color="text.secondary" sx={{ textAlign: 'center', py: 6 }}>
              {tr('Bir cari seçin.', 'Choose an account.')}
            </Typography>
          )}
        </Box>
      </Box>
    </Dialog>
  );
}

// Yalnız hareket kimliği kalır. Yanıt kaybolursa para hareketi tekrarlanmaz.
const undoKey = (accountId: string, branchId?: string) =>
  'pos.collection.undo.' + accountId + '.' + (branchId ?? '');
function clearUndo(key: string, id: string) {
  if (localStorage.getItem(key) === id) localStorage.removeItem(key);
}

const unknownCollection = (tr: Say) => tr('Tahsilatın sonucu bilinmiyor. Yeniden ödeme almadan önce sonucu kontrol edin.', 'The result of the collection is unknown. Check it before taking payment again.');

type CollectionNotice = { severity: 'success' | 'warning' | 'info'; message: string };

function previousCollection(tr: Say, net: number, reversed: boolean, currency?: string): CollectionNotice {
  if (net === 0) return reversed
    ? { severity: 'warning', message: tr('Önceki tam indirim geri alınmış.', 'The previous full discount was reversed.') }
    : { severity: 'info', message: tr('Önceki tam indirim kaydedilmiş. Para alınmadı.', 'The previous full discount was recorded. No money was taken.') };
  return reversed
    ? { severity: 'warning', message: tr('Önceki tahsilat geri alınmış.', 'The previous collection was reversed.') }
    : { severity: 'info', message: tr('Önceki tahsilat kaydedilmiş. {amount}', 'The previous collection was recorded. {amount}', { amount: fmtMoney(net, currency) }) };
}

// Oran yüzde biriminde iki ondalığa kadar girilir. Kuruşa yalnız bir kez yuvarla.
function percentCut(value: number | null, text: string) {
  const rate = /^\d{1,3}([.,]\d{0,2})?$/.test(text) ? parseAmount(text) : null;
  if (!value || value > 1_000_000_000 || rate === null || rate > 10000) return null;
  const cents = Math.round(value * rate / 10000);
  return (rate > 0 && !cents) || (rate < 10000 && cents === value) ? null : cents;
}

function AccountDetail({ api, currency, account, onChanged }: { api: PosApi; currency?: string; account: PosAccount; onChanged(): void }) {
  const locale = useSharedLocale();
  const tr = useSteadyText();
  const ds = useDs();
  const [acc, setAcc] = useState<PosAccount>(() => ({ ...account, qrTopUp: false }));
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [discount, setDiscount] = useState('');
  const [percent, setPercent] = useState(false);
  const [undo, setUndo] = useState<(Entry & { discountAmount?: number }) | null>(null);
  const [uncertainUndo, setUncertainUndo] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [method, setMethod] = useState<string>('CASH');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<CollectionNotice | null>(null);
  const rt = useOfflineOptional()?.rt;
  // Önceki tahsilatın sonucu her sunucuda yöntem içermiyor. Yalnız sonuç
  // bildiriminde kasayı oku, form açılışında veya belirsiz yanıtta değil.
  useEffect(() => {
    if (notice) void rt?.refreshDrawer();
  }, [notice, rt]);

  const [advanceApproved, setAdvanceApproved] = useState(false);
  // null: en eski borçtan otomatik dağıt. []: seçim bekle, asla otomatiğe düşme.
  const [selection, setSelection] = useState<string[] | null>(null);
  const [sheet, setSheet] = useState<Awaited<ReturnType<PosApi['openAccountTickets']>> | null>(null);
  const [flags, setFlags] = useState<(CollectionFlags & { revision: string | null }) | null>(null);
  const [retryId, setRetryId] = useState<string | null>(null);
  const [unresolved, setUnresolved] = useState(false);
  const sending = useRef(false);
  const generation = useRef(0);

  const resetForm = () => {
    setAmount('');
    setDiscount('');
    setPercent(false);
    setNote('');
    setRetryId(null);
  };

  const [branchWarning, setBranchWarning] = useState('');
  const branch = useRef<string | undefined>(undefined);
  const drawer = useRef<string | null | undefined>(undefined);
  const load = useCallback(async (reason?: string, checkUndo = false) => {
    let checking = false;
    const request = ++generation.current;
    setFlags(null);
    setSheet(null);
    setSelection(null);
    setAdvanceApproved(false);
    setUnresolved(false);
    setRetryId(null);
    try {
      checking = !!pendingCollection(account.id, branch.current);
      const revision = collectionRevision(account.id);
      const r = await api.account(account.id) as CollectionFlags & ((PosAccount | { account: PosAccount }) & { entries?: Entry[] });
      if (generation.current !== request) return;
      const a = 'account' in r ? r.account : r;
      if (a.id !== account.id) throw new Error(tr('Cari hesap doğrulanamadı.', 'The account could not be verified.'));
      // Eşleme yanıt beklerken değişebilir. Eski tutarı yeni şubeye taşımayalım.
      if (branch.current !== undefined && branch.current !== r.branchId) {
        resetForm();
        setEntries([]);
        setBranchWarning(checking
          ? tr('Şube değişti. Tahsilatın sonucunu önceki şubede kontrol edin. Yeni işlem için hesabı yeniden açın.', 'The branch changed. Check the collection at the previous branch. Reopen the account for a new action.')
          : tr('Şube değişti. Yeni işlem için hesabı yeniden açın.', 'The branch changed. Reopen the account for a new action.'));
        return;
      }
      setAcc(a);
      const rows = listOf<Entry>(r, 'entries', 'movements');
      setEntries(rows);
      const key = undoKey(account.id, r.branchId);
      const uncertain = localStorage.getItem(key);
      const original = rows.find(e => e.id === uncertain && e.kind === 'COLLECTION' && e.amount >= 0 && !e.reversesId);
      // Liste son hareketlerle sınırlı. Satır listeden çıktıysa kendi kimliğiyle sorgula.
      const archived = uncertain && !original && r.acceptsRequestId
        ? await lookupCollection(api, account.id, uncertain).catch(() => null) : null;
      if (generation.current !== request) return;
      if (uncertain && (original?.reversed || original?.reversal || archived?.reversed)) {
        clearUndo(key, uncertain);
        setUncertainUndo(null);
        setNotice({ severity: 'info', message: tr('Geri alma kayıtlarda görünüyor. Tekrar ödeme yapmayın.', 'The reversal is on record. Do not pay out again.') });
      } else if (uncertain && checkUndo && (original || archived)) {
        clearUndo(key, uncertain);
        setUncertainUndo(null);
        setNotice({ severity: 'warning', message: tr('Son kontrolde geri alma görünmüyor. Para vermeden önce kasayı kontrol edin.', 'The last check found no reversal. Check the till before paying out.') });
      } else {
        setUncertainUndo(uncertain);
      }
      branch.current = r.branchId;
      // Yanıt gecikirken kasa kapanmış olabilir. Aynı istek numarasını
      // koru ama önceki kasanın tutarını, indirimini ve notunu taşıma.
      const session = r.acceptsSessionId ? r.drawerSessionId ?? null : null;
      const changed = drawer.current !== undefined && drawer.current !== session;
      if (changed) {
        resetForm();
        setMethod('CASH');
      }
      const id = pendingCollection(account.id, branch.current);
      checking = !!id;
      if (id) {
        if (!r.acceptsRequestId) throw new Error(tr('Önceki tahsilatın sonucu kontrol edilemiyor.', 'The previous collection cannot be checked.'));
        const result = await lookupCollection(api, account.id, id);
        if (generation.current !== request) return;
        if (result) {
          clearCollection(account.id, id, r.branchId);
          resetForm();
          setError(null);
          setNotice(previousCollection(tr, result.net, !!result.reversed, currency));
        } else {
          setRetryId(id);
          setError(changed
            ? tr('Kasa oturumu değişti. Önceki tahsilat bulunamadı. Parayı tekrar almadan önce kasa hareketlerini kontrol edin.', 'The till session changed. The previous collection was not found. Check the cash movements before taking the money again.')
            : reason || tr('Kayıt bulunamadı. Aynı tahsilatı aynı işlem numarasıyla yeniden deneyebilirsiniz.', 'No record found. You can retry the same collection with the same reference.'));
        }
      }
      checking = false;
      if (r.acceptsTickets) {
        const open = await api.openAccountTickets(account.id);
        if (generation.current !== request) return;
        if (open.totals.balance !== a.balance || !Array.isArray(open.items)) throw new CollectionChanged();
        setSheet(open);
      }
      drawer.current = session;
      setFlags({ ...r, revision });
    } catch (err) {
      if (generation.current !== request) return;
      const readError = err instanceof ApiError && err.status === 0 ? tr('Cari bilgileri güncellenemedi.', 'The account could not be updated.') : payErrorText(err, tr);
      setError(checking ? unknownCollection(tr) : reason || (err instanceof CollectionChanged ? changedText(err, tr) : readError));
      setUnresolved(true);
      setEntries([]);
    }
  }, [api, account.id, currency, tr]);
  useEffect(() => {
    void load();
    return () => { generation.current++; };
  }, [load]);

  const value = parseAmount(amount);
  const cut = !discount ? 0 : !acc.canDiscount ? null : percent ? percentCut(value, discount) : parseAmount(discount);
  const net = value && cut !== null ? value - cut : 0;
  const debt = Math.max(0, -acc.balance);
  const advance = Math.max(0, (value ?? 0) - debt);
  const byId = new Map(sheet?.items.map(row => [row.id, row]));
  const rows = selection?.flatMap(id => byId.get(id) ?? []) ?? sheet?.items ?? [];
  const selectedDue = rows.reduce((sum, row) => sum + row.due, 0);
  const selectTickets = (ids: string[] | null) => {
    setSelection(ids);
    const due = ids?.reduce((sum, id) => sum + (byId.get(id)?.due ?? 0), 0);
    setAmount(due ? amountText(Math.min(debt, due)) : '');
    setDiscount('');
    setPercent(false);
    setAdvanceApproved(false);
  };
  const selectionInvalid = selection !== null && (rows.some(row => row.due <= 0) || !selection.length || selection.length !== rows.length ||
    !Number.isSafeInteger(selectedDue) || (value ?? 0) > Math.min(selectedDue, debt));
  const tickets = sheet && value ? collectionTickets(rows, debt, value) : undefined;
  const canFullyDiscount = acc.fullDiscount === true && acc.canDiscount === true && flags?.acceptsRequestId === true;
  const full = canFullyDiscount && !!value && cut === value && advance === 0;
  const noteLabel = full ? tr('İndirim gerekçesi', 'Reason for discount') : tr('Not', 'Note');
  const invalid = (!full && net <= 0) || !Number.isSafeInteger(debt) || (!!cut && advance > 0) || tickets === null;
  const blocked = selectionInvalid || invalid || (full && (!note.trim() || note.trim().length > 200)) || (advance > 0 && !advanceApproved);
  const collect = async () => {
    if (!value || blocked || sending.current || !flags) return;
    const request = generation.current;
    const active = () => generation.current === request;
    sending.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await sendCollection(api, account.id, flags, {
        ...(flags.acceptsExpectedBalance === true ? { expectedBalance: acc.balance } : {}),
        ...(tickets?.length ? { tickets } : {}),
        amount: value, ...(cut ? { discount: cut } : {}), method: full ? 'CASH' : method, ...(note.trim() ? { note: note.trim() } : {}),
      }, retryId, active);
      if (!active()) return;
      const reversed = !!(result?.entry?.reversed || result?.entry?.reversal);
      setNotice(reversed || result?.duplicate
        ? previousCollection(tr, net, reversed, currency)
        : { severity: 'success', message: full ? tr('{amount} tam indirim kaydedildi. Para alınmadı.', '{amount} full discount saved. No money was taken.', { amount: fmtMoney(value, currency) }) : tr('{amount} tahsil edildi.', '{amount} collected.', { amount: fmtMoney(net, currency) }) });
      resetForm();
      await load();
      onChanged();
    } catch (err) {
      if (!active()) return;
      const code = errorCode(err);
      if (err instanceof CollectionChanged || code === 'POS_DRAWER_SESSION_CHANGED' || code === 'ACCOUNT_BALANCE_CHANGED' || code === 'ACCOUNT_TICKET_CHANGED' || code === 'ACCOUNT_TICKET_SETTLED') resetForm();
      const reason = collectionRejected(err) || err instanceof CollectionChanged ? changedText(err, tr) : undefined;
      setError(reason || (flags.acceptsRequestId ? unknownCollection(tr) : payErrorText(err, tr)));
      // Yeniden okunduğunda seçilen borç kapanmış olabilir. Tutarı başka satıra taşıma.
      if (selection !== null) resetForm();
      await load(reason);
      onChanged();
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  const reversible = (entry: Entry) => flags?.canReverseCollection === true && flags.acceptsSessionId === true &&
    !uncertainUndo && !retryId && !unresolved &&
    entry.kind === 'COLLECTION' && !entry.reversed && !entry.reversal && !entry.reversesId &&
    (entry.amount > 0 || (entry.amount === 0 && flags.acceptsRequestId === true && acc.fullDiscount === true));
  const startUndo = async (entry: Entry) => {
    if (!reversible(entry) || !flags?.drawerSessionId || sending.current) return;
    setReason('');
    if (entry.amount > 0) return setUndo(entry);
    const request = generation.current;
    setBusy(true);
    setError(null);
    setNotice(null);
    sending.current = true;
    try {
      const saved = await lookupCollection(api, account.id, entry.id);
      if (generation.current !== request) return;
      if (!saved || saved.reversed || saved.net !== 0 || !saved.discount) throw new CollectionChanged();
      setUndo({ ...entry, discountAmount: saved.discount });
    } catch {
      if (generation.current === request) setError(tr('Tam indirim doğrulanamadı. Cari hareketlerini yenileyin.', 'The full discount could not be verified. Refresh the account entries.'));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };
  const reverse = async () => {
    if (!undo || (undo.amount === 0 && !undo.discountAmount) || !reversible(undo) || !flags?.drawerSessionId || sending.current || !reason.trim() || reason.trim().length > 200) return;
    const request = generation.current;
    const key = undoKey(account.id, flags.branchId);
    sending.current = true;
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      if (pendingCollection(account.id, flags.branchId) || collectionRevision(account.id) !== flags.revision) throw new CollectionChanged();
      const pending = localStorage.getItem(key);
      if (pending) throw new CollectionChanged();
      localStorage.setItem(key, undo.id);
      const reply = await api.reverseCollection(account.id, undo.id, { reason: reason.trim(), sessionId: flags.drawerSessionId });
      if (generation.current !== request) return;
      if (reply?.account?.id !== account.id || reply.entry?.id !== undo.id || !(reply.entry.reversed || reply.entry.reversal)) {
        throw new Error(tr('Geri alma doğrulanamadı.', 'The reversal could not be verified.'));
      }
      clearUndo(key, undo.id);
      setUncertainUndo(null);
      setNotice(undo.discountAmount ? { severity: 'info', message: reply.duplicate
        ? tr('Tam indirim daha önce geri alınmış. Para vermeyin.', 'The full discount was already reversed. Do not pay out.') : tr('Tam indirim geri alındı. Kasadan para çıkmadı.', 'Full discount reversed. No cash left the till.') }
        : reply.duplicate ? { severity: 'info', message: tr('Bu tahsilat zaten geri alınmış. Tekrar ödeme yapmayın.', 'This collection was already reversed. Do not pay out again.') }
        : { severity: 'success', message: reply.entry.reversal?.entryId
          ? tr('Tahsilat geri alındı. Önceki sayım korundu, bugüne ters kayıt işlendi.', 'Collection reversed. The earlier count was kept and a reversing entry was posted today.') : tr('Tahsilat geri alındı.', 'Collection reversed.') });
    } catch (err) {
      if (generation.current !== request) return;
      if (err instanceof CollectionChanged || collectionRejected(err)) {
        if (collectionRejected(err) && !uncertainUndo) clearUndo(key, undo.id);
        setError(posPhrase(err.message, tr));
      } else {
        setUncertainUndo(undo.id);
      }
    } finally {
      if (generation.current === request) {
        setUndo(null);
        setReason('');
        resetForm();
        await load();
        onChanged();
        sending.current = false;
        setBusy(false);
      }
    }
  };

  // Bakiyenin sıfır olması bile tüm adisyonların eşleştiği anlamına gelmez.
  const credit = (sheet?.totals.advance ?? 0) + (sheet?.totals.unmatched ?? 0);
  const canMatch = !!flags && !retryId && Number.isSafeInteger(credit) && credit > 0 &&
    !!sheet?.items.some(row => row.remaining > 0);
  const match = async () => {
    if (!canMatch || sending.current || !flags || !sheet || selection?.length === 0) return;
    const request = generation.current;
    sending.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (pendingCollection(account.id, flags.branchId) || collectionRevision(account.id) !== flags.revision) {
        throw new CollectionChanged();
      }
      const result = await api.matchAccount(account.id, selection ? { tickets: selection } : {});
      if (generation.current !== request) return;
      if (!Number.isSafeInteger(result?.matched) || result.matched < 0) throw new Error();
      setNotice({ severity: result.matched ? 'success' : 'info',
        message: tr('Borçla eşleştirildi', 'Matched with debt') + ' · ' + fmtMoney(result.matched, currency) });
    } catch (err) {
      if (generation.current !== request) return;
      setError(collectionRejected(err) || err instanceof CollectionChanged ? changedText(err, tr)
        : tr('Eşleştirme doğrulanamadı. Açık borçları kontrol edin.', 'The matching could not be verified. Check the open debts.'));
    } finally {
      if (generation.current === request) {
        resetForm();
        await load();
      }
      sending.current = false;
      setBusy(false);
    }
  };

  if (branchWarning) {
    return <Stack spacing={1}>
      {notice && <Alert severity={notice.severity}>{notice.message}</Alert>}
      <Alert severity="warning">{branchWarning}</Alert>
    </Stack>;
  }

  const lim = limitText(acc, tr, currency);
  return (
    <Stack spacing={2} sx={{ maxWidth: 760 }}>
      <Box>
        <Typography component="h2" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, fontSize: 22 }}>
          {acc.name}
        </Typography>
        <Typography color="text.secondary">{acc.phone ?? ''}</Typography>
      </Box>
      <Stack direction="row" spacing={2} alignItems="baseline" sx={{ flexWrap: 'wrap' }}>
        <Typography sx={{ ...displayNumberSx, fontSize: 36, color: acc.balance < 0 ? ds.crit : ds.ink }} aria-label={tr('Bakiye', 'Balance')}>
          {fmtMoney(acc.balance, currency)}
        </Typography>
        <Chip label={lim.text} />
      </Stack>
      <Box component="form" onSubmit={(e) => { e.preventDefault(); void collect(); }} sx={{ containerType: 'inline-size', p: 1.5, borderRadius: '12px', bgcolor: ds.surface, border: `1px solid ${ds.line}` }}>
        <Typography sx={{ fontWeight: 700, mb: 1 }}>{tr('Tahsilat al', 'Take payment')}</Typography>
        {canMatch && <Alert severity="info" sx={{ mb: 1 }}>
          {tr('Önceden ödenen tutar', 'Amount already paid')} · {fmtMoney(credit, currency)}
          <Typography variant="body2">{tr('Eşleştirme bakiyeyi değiştirmez. Yeni ödeme alınmaz.', 'Matching does not change the balance. No new payment is taken.')}</Typography>
          <Button type="button" disabled={busy || selection?.length === 0} onClick={() => void match()} sx={{ minHeight: 44 }}>
            {selection ? tr('Seçilen borçlarla eşleştir', 'Match with selected debts') : tr('En eskiden başlayarak eşleştir', 'Match from the oldest')}
          </Button>
        </Alert>}
        {sheet && sheet.items.length > 0 && (
          <Stack spacing={1} sx={{ mb: 1.5 }}>
            <Button type="button" variant="outlined" disabled={busy || !flags} sx={{ minHeight: 44 }}
              onClick={() => selectTickets(selection === null ? [] : null)}>
              {selection === null ? tr('Adisyon seç', 'Choose tickets') : tr('En eskiden başla', 'Start from the oldest')}
            </Button>
            {selection !== null && <>
              {sheet.truncated && <Alert severity="info">{tr('Yalnızca en eski 500 borç gösteriliyor.', 'Only the 500 oldest debts are shown.')}</Alert>}
              <Box sx={{ maxHeight: '32vh', overflowY: 'auto' }}>
                {sheet.items.map((row, i) => {
                  const order = selection.indexOf(row.id);
                  const part = tickets?.find(t => t.id === row.id)?.amount ?? 0;
                  const label = row.ticketNumber != null ? '#' + row.ticketNumber : tr('Borç kaydı', 'Debt entry') + ' ' + (i + 1);
                  return <FormControlLabel key={row.id} sx={{ display: 'flex', m: 0, minHeight: 48 }}
                    control={<Checkbox checked={order >= 0} disabled={busy || (row.due <= 0 && !canMatch) || (order < 0 && selection.length >= 200)}
                      onChange={(_, on) => selectTickets(on ? [...selection, row.id] : selection.filter(id => id !== row.id))} />}
                    label={[order >= 0 ? (order + 1) + '.' : '', label, row.at && new Date(row.at).toLocaleDateString(locale),
                      row.remaining > row.due ? fmtMoney(row.remaining, currency) + ' → ' + fmtMoney(row.due, currency) : fmtMoney(row.due, currency),
                      order >= 0 && !selectionInvalid && part < row.due ? '→ ' + fmtMoney(part, currency) : ''].filter(Boolean).join(' ')} />;
                })}
              </Box>
              <Typography role="status" variant="body2">
                {tr('Seçim sırasına göre tahsil edilir.', 'Collected in the order chosen.')} {selection.length}/200 · {fmtMoney(Math.min(debt, selectedDue), currency)}
              </Typography>
            </>}
          </Stack>
        )}
        {acc.canDiscount && <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap" mb={1}>
          <Typography variant="body2">{tr('İndirim türü', 'Discount type')}</Typography>
          {[false, true].map(rate => <Button key={String(rate)} type="button" disabled={busy} aria-pressed={percent === rate}
            variant={percent === rate ? 'contained' : 'outlined'} sx={{ minHeight: 44 }}
            onClick={() => { if (percent !== rate) { setPercent(rate); setDiscount(''); setAdvanceApproved(false); } }}>
            {rate ? tr('Yüzde', 'Percent') : tr('Sabit tutar', 'Fixed amount')}
          </Button>)}
        </Stack>}
        <Box sx={{
          display: 'grid', gap: 1, gridTemplateColumns: 'minmax(0, 1fr)',
          '@container (min-width: 440px)': {
            gridTemplateColumns: acc.canDiscount ? 'repeat(2, minmax(0, 1fr)) minmax(170px, 1fr)' : 'repeat(2, minmax(0, 1fr))',
          },
        }}>
          <RegisterTextField label={tr('Tutar', 'Amount')} disabled={busy} value={amount} onValue={v => { setAmount(v); setAdvanceApproved(false); }} mode="decimal" error={!!amount && value === null} />
          {acc.canDiscount && <RegisterTextField label={percent ? tr('İndirim ({unit})', 'Discount ({unit})', { unit: '%' }) : tr('İndirim ({unit})', 'Discount ({unit})', { unit: currency && currency !== 'TRY' ? currency : 'TL' })} disabled={busy} value={discount} onValue={v => { setDiscount(v); setAdvanceApproved(false); }} error={!!discount && invalid} mode="decimal" />}
          {!full && <TextField select label={tr('Yöntem', 'Method')} disabled={busy} value={method} onChange={(e) => setMethod(e.target.value)}>
            {COLLECT_METHODS.map((m) => (
              <MenuItem key={m.value} value={m.value}>
                {methodName(m.value, m.label, tr)}
              </MenuItem>
            ))}
          </TextField>}
        </Box>
        <Box sx={{
          display: 'grid', mt: 1, gap: 1, alignItems: 'center', gridTemplateColumns: 'minmax(0, 1fr)',
          '@container (min-width: 390px)': { gridTemplateColumns: 'minmax(0, 1fr) minmax(148px, 32%)' },
        }}>
          <NoteKeyboard value={note} onChange={setNote} label={noteLabel} maxLength={200} disabled={busy}>
            <RegisterTextField label={noteLabel} disabled={busy} value={note} onValue={v => setNote(v)} fullWidth />
          </NoteKeyboard>
          <Button type="submit" variant="contained" disabled={!value || blocked || busy || !flags} sx={{ minHeight: 56, flex: 'none' }}>
            {busy ? tr('Kaydediliyor…', 'Saving…') : full ? tr('İndirimi kaydet', 'Save discount') : tr('Tahsil et', 'Collect')}
          </Button>
        </Box>
        {(tickets === null || (!!value && selectionInvalid)) && <Alert severity="warning">{tr('Bu tutar açık adisyonlarla eşleştirilemedi. Daha küçük bir tutar girin veya hesabı yenileyin.', 'This amount could not be matched with open tickets. Enter a smaller amount or refresh the account.')}</Alert>}
        {flags && selection === null && !invalid && advance > 0 && (
          <FormControlLabel
            control={<Checkbox checked={advanceApproved} disabled={busy} onChange={(_, checked) => setAdvanceApproved(checked)} />}
            label={tr('{amount} avans olarak kaydedilsin', 'Record {amount} as an advance', { amount: fmtMoney(advance, currency) })}
          />
        )}
        {uncertainUndo && <Alert severity="warning">{tr('Geri alma sonucu doğrulanamadı. Para vermeden önce kasa hareketlerini kontrol edin.', 'The reversal could not be verified. Check the cash movements before paying out.')}</Alert>}
        {(unresolved || uncertainUndo) && <Button type="button" disabled={busy || (!flags && !unresolved)} onClick={() => { setError(null); void load(undefined, !!uncertainUndo); }}>{tr('Sonucu kontrol et', 'Check result')}</Button>}
        {!!discount && !selectionInvalid && <Typography sx={{ mt: 1 }} color={invalid ? 'error' : undefined}>
          {full ? tr('Para alınmayacak. İndirim {discount} · Son bakiye {balance}', 'No money will be taken. Discount {discount} · New balance {balance}', { discount: fmtMoney(cut, currency), balance: fmtMoney(acc.balance + cut, currency) })
            : invalid && canFullyDiscount ? tr('İndirim borcu veya tutarı aşamaz. Tam indirim için tutarın tamamını veya %100 girin.', 'The discount cannot exceed the debt or the amount. For a full discount enter the whole amount or 100%.')
            : percent && (cut === null || net <= 0) ? tr('%100’den küçük bir oran seçin. İndirim ve net tahsilat sıfıra yuvarlanmamalı.', 'Choose a rate below 100%. The discount and the net collection must not round to zero.')
            : invalid ? tr('İndirim tutardan küçük olmalı ve brüt tutar borcu aşmamalı.', 'The discount must be below the amount, and the gross amount must not exceed the debt.') : (percent ? tr('İndirim', 'Discount') + ' ' + fmtMoney(cut ?? 0, currency) + ' · ' : '') + tr('Net tahsilat {net} · Son bakiye {balance}', 'Net collection {net} · New balance {balance}', { net: fmtMoney(net, currency), balance: fmtMoney(acc.balance + (value ?? 0), currency) })}
        </Typography>}
        {notice && (
          <Alert severity={notice.severity} sx={{ mt: 1 }}>
            {notice.message}
          </Alert>
        )}
        {error && (
          <Alert severity="error" sx={{ mt: 1 }}>
            {error}
          </Alert>
        )}
      </Box>
      {undo && <Dialog open slotProps={{ paper: { 'aria-label': undo.discountAmount ? tr('İndirimi geri al', 'Reverse discount') : tr('Tahsilatı geri al', 'Reverse collection') } }} onClose={() => { if (!busy) setUndo(null); }} maxWidth="xs" fullWidth>
        <Stack spacing={2} p={2}>
          <Typography variant="h6">{acc.name} · {fmtMoney(undo.discountAmount ?? undo.amount, currency)}</Typography>
          <Typography>{undo.discountAmount ? tr('Tam indirim', 'Full discount') : methodName(undo.method, undo.methodLabel ?? '', tr)} · {new Date(undo.createdAt).toLocaleDateString(locale)} {timeOf(undo.createdAt)} · {undo.byName}</Typography>
          <Alert severity="warning">{undo.discountAmount ? tr('Borç yeniden açılacak. Kasadan para çıkmayacak.', 'The debt will be reopened. No cash will leave the till.') : tr('Varsa bağlı indirim ve borç eşleşmeleri geri alınır. Sayım yapıldıysa bugüne ters kayıt düşülür.', 'Any linked discount and debt matches are reversed. If the till was counted, a reversing entry is posted today.')}</Alert>
          <NoteKeyboard label={tr('Geri alma nedeni', 'Reason for reversal')} value={reason} onChange={setReason} maxLength={200} disabled={busy}>
            <RegisterTextField label={tr('Geri alma nedeni', 'Reason for reversal')} value={reason} onValue={setReason} disabled={busy} error={reason.trim().length > 200} fullWidth />
          </NoteKeyboard>
          <Button variant="contained" color="error" sx={{ minHeight: 48 }} disabled={busy || !reason.trim() || reason.trim().length > 200}
            onClick={() => void reverse()}>{tr('Geri almayı onayla', 'Confirm reversal')}</Button>
          <Button disabled={busy} sx={{ minHeight: 44 }} onClick={() => setUndo(null)}>{tr('Vazgeç', 'Cancel')}</Button>
        </Stack>
      </Dialog>}
      {acc.qrTopUp && <TopUp currency={currency} api={api} accountId={account.id} options={acc.topUpOptions} disabled={!flags || busy} />}
      <Box>
        <Typography sx={{ fontWeight: 700, mb: 1 }}>{tr('Hareketler', 'Entries')}</Typography>
        {!entries ? (
          <CircularProgress aria-label={tr('Yükleniyor', 'Loading')} />
        ) : !entries.length ? (
          <Typography color="text.secondary">{tr('Hareket yok.', 'No entries.')}</Typography>
        ) : (
          <Box component="ul" aria-label={tr('Cari hareketleri', 'Account entries')} sx={{ listStyle: 'none', m: 0, p: 0 }}>
            {entries.map((e) => (
              <Stack component="li" key={e.id} direction="row" spacing={1} sx={{ py: 0.75, borderBottom: `1px solid ${ds.line}` }}>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontWeight: 600 }}>
                    {kindName(e, tr)}
                    {e.ticketNumber ? ` · ${tr('Adisyon #{n}', 'Ticket #{n}', { n: e.ticketNumber })}` : ''}
                    {e.amount !== 0 && (e.method || e.methodLabel) ? ` · ${methodName(e.method, e.methodLabel ?? '', tr)}` : ''}
                    {e.note ? ` · ${e.note}` : ''}
                    {e.reversed || e.reversal ? ` · ${tr('geri alındı', 'reversed')}` : ''}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {new Date(e.createdAt).toLocaleDateString(locale)} {timeOf(e.createdAt)}
                    {e.byName ? ` · ${e.byName}` : ''}
                  </Typography>
                  {reversible(e) && (flags?.drawerSessionId
                    ? <Button disabled={busy} sx={{ minHeight: 44 }} onClick={() => void startUndo(e)}>{e.amount === 0 ? tr('İndirimi geri al', 'Reverse discount') : tr('Tahsilatı geri al', 'Reverse collection')}</Button>
                    : <Typography variant="body2">{tr('Geri almak için kasa açın.', 'Open the till to reverse.')}</Typography>)}
                </Box>
                <Typography sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: e.amount < 0 ? ds.crit : ds.good }}>{fmtMoney(e.amount, currency)}</Typography>
              </Stack>
            ))}
          </Box>
        )}
      </Box>
    </Stack>
  );
}

const validTopUp = (n: number | null | undefined): n is number =>
  n != null && Number.isSafeInteger(n) && n > 0 && n <= 1_000_000_000;
const topUpText = (cents: number) => (cents / 100).toFixed(2).replace(/\.00$/, '').replace('.', ',');

function TopUp({ api, currency, accountId, options, disabled }: {
  currency?: string;
  api: PosApi; accountId: string; options: PosAccount['topUpOptions']; disabled: boolean;
}) {
  const tr = useSteadyText();
  // Yalnız eski sunucu alanı hiç göndermediğinde önceki kısayolları koru.
  const values = options === undefined ? [10000, 25000, 50000] : options?.amounts;
  const amounts = Array.isArray(values) ? [...new Set(values.filter(validTopUp))] : [];
  const preset = options?.default;
  const [typed, setText] = useState<string>();
  const text = typed ?? (validTopUp(preset) && amounts.includes(preset) ? topUpText(preset) : '');
  const submitting = useRef(false);
  const [request, setRequest] = useState<Awaited<ReturnType<PosApi['topUp']>>>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const amount = parseAmount(text);
  async function start() {
    if (!validTopUp(amount) || disabled || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      setRequest(await api.topUp(accountId, amount));
    } catch (err) {
      setError(payErrorText(err, tr));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  useEffect(() => {
    if (request?.status !== 'PENDING') return;
    let active = true;
    let checking = false;
    const timer = window.setInterval(async () => {
      if (checking) return;
      checking = true;
      try {
        const result = await api.topUpStatus(request.id);
        if (!active) return;
        setError('');
        if (result.status !== request.status) setRequest({ ...request, status: result.status });
      } catch (err) {
        if (active) setError(payErrorText(err, tr));
      } finally {
        checking = false;
      }
    }, 3000);
    return () => { active = false; clearInterval(timer); };
  }, [request, api, tr]);
  return <Stack spacing={1}>
    <Typography fontWeight={700}>{tr('QR ile bakiye yükle', 'Top up by QR')}</Typography>
    <Alert severity="info">{tr('Ödeme bağlantısı kurulmadı. Bu QR bakiyeyi değiştirmez.', 'No payment connection is set up. This QR does not change the balance.')}</Alert>
    {request ? <>
      {request.status === 'PENDING' && <Box component="img" src={request.qr} alt={tr('Yükleme QR kodu', 'Top-up QR code')} sx={{ width: 190 }} />}
      <Typography role="status">{fmtMoney(request.amount, currency)} · {request.status === 'PENDING' ? tr('Ödeme bekleniyor', 'Awaiting payment') : request.status === 'EXPIRED' ? tr('Süre doldu', 'Expired') : tr('İşlem sonlandı', 'Ended')}</Typography>
      <Button onClick={() => { setRequest(undefined); setText(undefined); setError(''); }}>{tr('Yeni talep', 'New request')}</Button>
    </> : <>
      {amounts.length > 0 && <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
        {amounts.map(n => <Button key={n} disabled={disabled || busy} sx={{ minHeight: 44 }}
          aria-pressed={amount === n} variant={amount === n ? 'contained' : 'outlined'}
          onClick={() => setText(topUpText(n))}>{topUpText(n)} {currency && currency !== 'TRY' ? currency : 'TL'}</Button>)}
      </Stack>}
      <RegisterTextField label={tr('Yükleme tutarı', 'Top-up amount')} mode="decimal" disabled={disabled || busy}
        error={!!text && !validTopUp(amount)} value={text} onValue={v => setText(v)} />
      <Button variant="contained" disabled={!validTopUp(amount) || disabled || busy} onClick={() => void start()}>{tr('QR oluştur', 'Create QR')}</Button>
    </>}
    {error && <Alert severity="error">{error}</Alert>}
  </Stack>;
}
