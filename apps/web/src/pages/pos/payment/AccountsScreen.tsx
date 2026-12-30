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
import type { PosApi } from '../posApi';
import { displayNumberSx, useFocusRing } from '../ui';
import { limitText, NewAccount, type PosAccount } from './AccountPicker';
import { type CollectionFlags, CollectionChanged, collectionRejected, collectionTickets, collectionRevision, clearCollection, lookupCollection, pendingCollection, sendCollection } from './collectionRequest';
import { listOf } from './directCommand';
import { t as translate } from '../../../i18n';
import { amountText, parseAmount, payErrorText } from './paymentModel';

export const COLLECT_METHODS = [
  { value: 'CASH', label: 'Nakit' },
  { value: 'CARD', label: 'Kart' },
  { value: 'EFT', label: 'EFT / havale' },
  { value: 'PAID_TO_ACCOUNT', label: 'Hesaba ödendi' },
  { value: 'OTHER', label: 'Diğer' },
] as const;

interface Entry {
  id: string;
  amount: number;
  kind?: string;
  kindLabel?: string;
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
          setError({ message: 'Cari listesi yenilenemedi.', blocked: false });
          return;
        }
        setSel(null);
        const code = errorCode(err);
        const blocked = code === 'ACCOUNTS_DISABLED' || code === 'POS_ACCOUNT_NOT_ALLOWED';
        if (blocked) setCreating(false);
        setError({ message: payErrorText(err), blocked });
      }
    }, 250);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [api, open, q, initial, revision]);

  return (
    <Dialog open={open} onClose={onClose} fullScreen aria-labelledby="pos-accounts-title" slotProps={{ paper: { sx: { bgcolor: ds.bg } } }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ px: 2, minHeight: 60, bgcolor: ds.surface, borderBottom: `1px solid ${ds.line}` }}>
        {sel && (
          <IconButton aria-label="Listeye dön" onClick={() => setSel(null)} sx={{ display: { md: 'none' } }}>
            <ArrowBackIcon />
          </IconButton>
        )}
        <Typography id="pos-accounts-title" component="h1" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, fontSize: 20, flex: 1 }}>
          Cari hesaplar
        </Typography>
        <IconButton aria-label="Kapat" onClick={onClose}>
          <CloseIcon />
        </IconButton>
      </Stack>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '400px minmax(0,1fr)' }, minHeight: 0, flex: 1 }}>
        <Box sx={{ display: { xs: sel ? 'none' : 'flex', md: 'flex' }, flexDirection: 'column', minHeight: 0, borderRight: { md: `1px solid ${ds.line}` } }}>
          {!error?.blocked && <Box sx={{ p: 1.5 }}>
            <RegisterTextField label="Ara (ad ya da telefon)" value={q} onValue={v => setQ(v)} fullWidth autoComplete="off" />
            <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
              <TextField select fullWidth size="small" label="Baş harf" value={initial} onChange={(e) => setInitial(e.target.value)}>
                <MenuItem value="">Tümü</MenuItem>
                {[...'ABCÇDEFGĞHIİJKLMNOÖPRSŞTUÜVYZ'].map((l) => <MenuItem key={l} value={l}>{l}</MenuItem>)}
              </TextField>
              <Button onClick={() => setCreating(!creating)} sx={{ flexShrink: 0 }}>{creating ? 'Vazgeç' : 'Yeni müşteri'}</Button>
            </Stack>
            {creating && <NewAccount api={api} onCreated={(a) => {
              setCreating(false); setSel(a); setQ(''); setInitial(''); refresh();
            }} />}
          </Box>}
          {error && (
            <Alert severity="error" sx={{ mx: 1.5 }} action={!error.blocked && <Button onClick={refresh}>Yenile</Button>}>
              {error.message}
            </Alert>
          )}
          <Box sx={{ overflow: 'auto', px: 1.5, pb: 1.5 }}>
            {error ? null : !rows ? (
              <Box sx={{ display: 'grid', placeItems: 'center', py: 4 }}>
                <CircularProgress aria-label="Yükleniyor" />
              </Box>
            ) : !rows.length ? (
              <Typography color="text.secondary" sx={{ textAlign: 'center', py: 4 }}>
                Cari hesap bulunamadı.
              </Typography>
            ) : (
              <Box component="ul" aria-label="Cari listesi" sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gap: 0.75 }}>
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
              Bir cari seçin.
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
const unknownUndo = 'Geri alma sonucu doğrulanamadı. Para vermeden önce kasa hareketlerini kontrol edin.';
function clearUndo(key: string, id: string) {
  if (localStorage.getItem(key) === id) localStorage.removeItem(key);
}

const unknownCollection = 'Tahsilatın sonucu bilinmiyor. Yeniden ödeme almadan önce sonucu kontrol edin.';

type CollectionNotice = { severity: 'success' | 'warning' | 'info'; message: string };

function previousCollection(net: number, reversed: boolean, currency?: string): CollectionNotice {
  if (net === 0) return reversed
    ? { severity: 'warning', message: 'Önceki tam indirim geri alınmış.' }
    : { severity: 'info', message: 'Önceki tam indirim kaydedilmiş. Para alınmadı.' };
  return reversed
    ? { severity: 'warning', message: 'Önceki tahsilat geri alınmış.' }
    : { severity: 'info', message: 'Önceki tahsilat kaydedilmiş. ' + fmtMoney(net, currency) };
}

// Oran yüzde biriminde iki ondalığa kadar girilir. Kuruşa yalnız bir kez yuvarla.
function percentCut(value: number | null, text: string) {
  const rate = /^\d{1,3}([.,]\d{0,2})?$/.test(text) ? parseAmount(text) : null;
  if (!value || value > 1_000_000_000 || rate === null || rate > 10000) return null;
  const cents = Math.round(value * rate / 10000);
  return (rate > 0 && !cents) || (rate < 10000 && cents === value) ? null : cents;
}

function AccountDetail({ api, currency, account, onChanged }: { api: PosApi; currency?: string; account: PosAccount; onChanged(): void }) {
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
      if (a.id !== account.id) throw new Error('Cari hesap doğrulanamadı.');
      // Eşleme yanıt beklerken değişebilir. Eski tutarı yeni şubeye taşımayalım.
      if (branch.current !== undefined && branch.current !== r.branchId) {
        resetForm();
        setEntries([]);
        setBranchWarning(checking
          ? 'Şube değişti. Tahsilatın sonucunu önceki şubede kontrol edin. Yeni işlem için hesabı yeniden açın.'
          : 'Şube değişti. Yeni işlem için hesabı yeniden açın.');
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
        setNotice({ severity: 'info', message: 'Geri alma kayıtlarda görünüyor. Tekrar ödeme yapmayın.' });
      } else if (uncertain && checkUndo && (original || archived)) {
        clearUndo(key, uncertain);
        setUncertainUndo(null);
        setNotice({ severity: 'warning', message: 'Son kontrolde geri alma görünmüyor. Para vermeden önce kasayı kontrol edin.' });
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
        if (!r.acceptsRequestId) throw new Error('Önceki tahsilatın sonucu kontrol edilemiyor.');
        const result = await lookupCollection(api, account.id, id);
        if (generation.current !== request) return;
        if (result) {
          clearCollection(account.id, id, r.branchId);
          resetForm();
          setError(null);
          setNotice(previousCollection(result.net, !!result.reversed, currency));
        } else {
          setRetryId(id);
          setError(changed
            ? 'Kasa oturumu değişti. Önceki tahsilat bulunamadı. Parayı tekrar almadan önce kasa hareketlerini kontrol edin.'
            : reason || 'Kayıt bulunamadı. Aynı tahsilatı aynı işlem numarasıyla yeniden deneyebilirsiniz.');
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
      const readError = err instanceof ApiError && err.status === 0 ? 'Cari bilgileri güncellenemedi.' : payErrorText(err);
      setError(checking ? unknownCollection : reason || (err instanceof CollectionChanged ? err.message : readError));
      setUnresolved(true);
      setEntries([]);
    }
  }, [api, account.id, currency]);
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
  const noteLabel = full ? 'İndirim gerekçesi' : 'Not';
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
        ? previousCollection(net, reversed, currency)
        : { severity: 'success', message: full ? fmtMoney(value, currency) + ' tam indirim kaydedildi. Para alınmadı.' : `${fmtMoney(net, currency)} tahsil edildi.` });
      resetForm();
      await load();
      onChanged();
    } catch (err) {
      if (!active()) return;
      const code = errorCode(err);
      if (err instanceof CollectionChanged || code === 'POS_DRAWER_SESSION_CHANGED' || code === 'ACCOUNT_BALANCE_CHANGED' || code === 'ACCOUNT_TICKET_CHANGED' || code === 'ACCOUNT_TICKET_SETTLED') resetForm();
      const reason = collectionRejected(err) || err instanceof CollectionChanged ? err.message : undefined;
      setError(reason || (flags.acceptsRequestId ? unknownCollection : payErrorText(err)));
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
      if (generation.current === request) setError('Tam indirim doğrulanamadı. Cari hareketlerini yenileyin.');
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
        throw new Error('Geri alma doğrulanamadı.');
      }
      clearUndo(key, undo.id);
      setUncertainUndo(null);
      setNotice(undo.discountAmount ? { severity: 'info', message: reply.duplicate
        ? 'Tam indirim daha önce geri alınmış. Para vermeyin.' : 'Tam indirim geri alındı. Kasadan para çıkmadı.' }
        : reply.duplicate ? { severity: 'info', message: 'Bu tahsilat zaten geri alınmış. Tekrar ödeme yapmayın.' }
        : { severity: 'success', message: reply.entry.reversal?.entryId
          ? 'Tahsilat geri alındı. Önceki sayım korundu, bugüne ters kayıt işlendi.' : 'Tahsilat geri alındı.' });
    } catch (err) {
      if (generation.current !== request) return;
      if (err instanceof CollectionChanged || collectionRejected(err)) {
        if (collectionRejected(err) && !uncertainUndo) clearUndo(key, undo.id);
        setError(err.message);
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
        message: translate('Borçla eşleştirildi') + ' · ' + fmtMoney(result.matched, currency) });
    } catch (err) {
      if (generation.current !== request) return;
      setError(collectionRejected(err) || err instanceof CollectionChanged ? err.message
        : translate('Eşleştirme doğrulanamadı. Açık borçları kontrol edin.'));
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

  const lim = limitText(acc, currency);
  return (
    <Stack spacing={2} sx={{ maxWidth: 760 }}>
      <Box>
        <Typography component="h2" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, fontSize: 22 }}>
          {acc.name}
        </Typography>
        <Typography color="text.secondary">{acc.phone ?? ''}</Typography>
      </Box>
      <Stack direction="row" spacing={2} alignItems="baseline" sx={{ flexWrap: 'wrap' }}>
        <Typography sx={{ ...displayNumberSx, fontSize: 36, color: acc.balance < 0 ? ds.crit : ds.ink }} aria-label="Bakiye">
          {fmtMoney(acc.balance, currency)}
        </Typography>
        <Chip label={lim.text} />
      </Stack>
      <Box component="form" onSubmit={(e) => { e.preventDefault(); void collect(); }} sx={{ containerType: 'inline-size', p: 1.5, borderRadius: '12px', bgcolor: ds.surface, border: `1px solid ${ds.line}` }}>
        <Typography sx={{ fontWeight: 700, mb: 1 }}>Tahsilat al</Typography>
        {canMatch && <Alert severity="info" sx={{ mb: 1 }}>
          {translate('Önceden ödenen tutar')} · {fmtMoney(credit, currency)}
          <Typography variant="body2">{translate('Eşleştirme bakiyeyi değiştirmez. Yeni ödeme alınmaz.')}</Typography>
          <Button type="button" disabled={busy || selection?.length === 0} onClick={() => void match()} sx={{ minHeight: 44 }}>
            {selection ? translate('Seçilen borçlarla eşleştir') : translate('En eskiden başlayarak eşleştir')}
          </Button>
        </Alert>}
        {sheet && sheet.items.length > 0 && (
          <Stack spacing={1} sx={{ mb: 1.5 }}>
            <Button type="button" variant="outlined" disabled={busy || !flags} sx={{ minHeight: 44 }}
              onClick={() => selectTickets(selection === null ? [] : null)}>
              {selection === null ? translate('Adisyon seç') : translate('En eskiden başla')}
            </Button>
            {selection !== null && <>
              {sheet.truncated && <Alert severity="info">{translate('Yalnızca en eski 500 borç gösteriliyor.')}</Alert>}
              <Box sx={{ maxHeight: '32vh', overflowY: 'auto' }}>
                {sheet.items.map((row, i) => {
                  const order = selection.indexOf(row.id);
                  const part = tickets?.find(t => t.id === row.id)?.amount ?? 0;
                  const label = row.ticketNumber != null ? '#' + row.ticketNumber : translate('Borç kaydı') + ' ' + (i + 1);
                  return <FormControlLabel key={row.id} sx={{ display: 'flex', m: 0, minHeight: 48 }}
                    control={<Checkbox checked={order >= 0} disabled={busy || (row.due <= 0 && !canMatch) || (order < 0 && selection.length >= 200)}
                      onChange={(_, on) => selectTickets(on ? [...selection, row.id] : selection.filter(id => id !== row.id))} />}
                    label={[order >= 0 ? (order + 1) + '.' : '', label, row.at && new Date(row.at).toLocaleDateString(),
                      row.remaining > row.due ? fmtMoney(row.remaining, currency) + ' → ' + fmtMoney(row.due, currency) : fmtMoney(row.due, currency),
                      order >= 0 && !selectionInvalid && part < row.due ? '→ ' + fmtMoney(part, currency) : ''].filter(Boolean).join(' ')} />;
                })}
              </Box>
              <Typography role="status" variant="body2">
                {translate('Seçim sırasına göre tahsil edilir.')} {selection.length}/200 · {fmtMoney(Math.min(debt, selectedDue), currency)}
              </Typography>
            </>}
          </Stack>
        )}
        {acc.canDiscount && <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap" mb={1}>
          <Typography variant="body2">İndirim türü</Typography>
          {[false, true].map(rate => <Button key={String(rate)} type="button" disabled={busy} aria-pressed={percent === rate}
            variant={percent === rate ? 'contained' : 'outlined'} sx={{ minHeight: 44 }}
            onClick={() => { if (percent !== rate) { setPercent(rate); setDiscount(''); setAdvanceApproved(false); } }}>
            {rate ? 'Yüzde' : 'Sabit tutar'}
          </Button>)}
        </Stack>}
        <Box sx={{
          display: 'grid', gap: 1, gridTemplateColumns: 'minmax(0, 1fr)',
          '@container (min-width: 440px)': {
            gridTemplateColumns: acc.canDiscount ? 'repeat(2, minmax(0, 1fr)) minmax(170px, 1fr)' : 'repeat(2, minmax(0, 1fr))',
          },
        }}>
          <RegisterTextField label="Tutar" disabled={busy} value={amount} onValue={v => { setAmount(v); setAdvanceApproved(false); }} mode="decimal" error={!!amount && value === null} />
          {acc.canDiscount && <RegisterTextField label={percent ? 'İndirim (%)' : currency && currency !== 'TRY' ? `İndirim (${currency})` : 'İndirim (TL)'} disabled={busy} value={discount} onValue={v => { setDiscount(v); setAdvanceApproved(false); }} error={!!discount && invalid} mode="decimal" />}
          {!full && <TextField select label="Yöntem" disabled={busy} value={method} onChange={(e) => setMethod(e.target.value)}>
            {COLLECT_METHODS.map((m) => (
              <MenuItem key={m.value} value={m.value}>
                {m.label}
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
            {busy ? 'Kaydediliyor…' : full ? 'İndirimi kaydet' : 'Tahsil et'}
          </Button>
        </Box>
        {(tickets === null || (!!value && selectionInvalid)) && <Alert severity="warning">Bu tutar açık adisyonlarla eşleştirilemedi. Daha küçük bir tutar girin veya hesabı yenileyin.</Alert>}
        {flags && selection === null && !invalid && advance > 0 && (
          <FormControlLabel
            control={<Checkbox checked={advanceApproved} disabled={busy} onChange={(_, checked) => setAdvanceApproved(checked)} />}
            label={fmtMoney(advance, currency) + ' avans olarak kaydedilsin'}
          />
        )}
        {uncertainUndo && <Alert severity="warning">{unknownUndo}</Alert>}
        {(unresolved || uncertainUndo) && <Button type="button" disabled={busy || (!flags && !unresolved)} onClick={() => { setError(null); void load(undefined, !!uncertainUndo); }}>Sonucu kontrol et</Button>}
        {!!discount && !selectionInvalid && <Typography sx={{ mt: 1 }} color={invalid ? 'error' : undefined}>
          {full ? 'Para alınmayacak. İndirim ' + fmtMoney(cut, currency) + ' · Son bakiye ' + fmtMoney(acc.balance + cut, currency)
            : invalid && canFullyDiscount ? 'İndirim borcu veya tutarı aşamaz. Tam indirim için tutarın tamamını veya %100 girin.'
            : percent && (cut === null || net <= 0) ? '%100’den küçük bir oran seçin. İndirim ve net tahsilat sıfıra yuvarlanmamalı.'
            : invalid ? 'İndirim tutardan küçük olmalı ve brüt tutar borcu aşmamalı.' : (percent ? 'İndirim ' + fmtMoney(cut ?? 0, currency) + ' · ' : '') + 'Net tahsilat ' + fmtMoney(net, currency) + ' · Son bakiye ' + fmtMoney(acc.balance + (value ?? 0), currency)}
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
      {undo && <Dialog open slotProps={{ paper: { 'aria-label': undo.discountAmount ? 'İndirimi geri al' : 'Tahsilatı geri al' } }} onClose={() => { if (!busy) setUndo(null); }} maxWidth="xs" fullWidth>
        <Stack spacing={2} p={2}>
          <Typography variant="h6">{acc.name} · {fmtMoney(undo.discountAmount ?? undo.amount, currency)}</Typography>
          <Typography>{undo.discountAmount ? 'Tam indirim' : undo.methodLabel} · {new Date(undo.createdAt).toLocaleDateString('tr-TR')} {timeOf(undo.createdAt)} · {undo.byName}</Typography>
          <Alert severity="warning">{undo.discountAmount ? 'Borç yeniden açılacak. Kasadan para çıkmayacak.' : 'Varsa bağlı indirim ve borç eşleşmeleri geri alınır. Sayım yapıldıysa bugüne ters kayıt düşülür.'}</Alert>
          <NoteKeyboard label="Geri alma nedeni" value={reason} onChange={setReason} maxLength={200} disabled={busy}>
            <RegisterTextField label="Geri alma nedeni" value={reason} onValue={setReason} disabled={busy} error={reason.trim().length > 200} fullWidth />
          </NoteKeyboard>
          <Button variant="contained" color="error" sx={{ minHeight: 48 }} disabled={busy || !reason.trim() || reason.trim().length > 200}
            onClick={() => void reverse()}>Geri almayı onayla</Button>
          <Button disabled={busy} sx={{ minHeight: 44 }} onClick={() => setUndo(null)}>Vazgeç</Button>
        </Stack>
      </Dialog>}
      {acc.qrTopUp && <TopUp currency={currency} api={api} accountId={account.id} options={acc.topUpOptions} disabled={!flags || busy} />}
      <Box>
        <Typography sx={{ fontWeight: 700, mb: 1 }}>Hareketler</Typography>
        {!entries ? (
          <CircularProgress aria-label="Yükleniyor" />
        ) : !entries.length ? (
          <Typography color="text.secondary">Hareket yok.</Typography>
        ) : (
          <Box component="ul" aria-label="Cari hareketleri" sx={{ listStyle: 'none', m: 0, p: 0 }}>
            {entries.map((e) => (
              <Stack component="li" key={e.id} direction="row" spacing={1} sx={{ py: 0.75, borderBottom: `1px solid ${ds.line}` }}>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontWeight: 600 }}>
                    {e.kind === 'COLLECTION' && e.amount === 0 ? 'Tahsilatsız işlem' : e.kindLabel ?? (e.amount >= 0 ? 'Tahsilat' : 'Harcama')}
                    {e.ticketNumber ? ` · Adisyon #${e.ticketNumber}` : ''}
                    {e.amount !== 0 && e.methodLabel ? ` · ${e.methodLabel}` : ''}
                    {e.note ? ` · ${e.note}` : ''}
                    {e.reversed || e.reversal ? ' · geri alındı' : ''}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {new Date(e.createdAt).toLocaleDateString('tr-TR')} {timeOf(e.createdAt)}
                    {e.byName ? ` · ${e.byName}` : ''}
                  </Typography>
                  {reversible(e) && (flags?.drawerSessionId
                    ? <Button disabled={busy} sx={{ minHeight: 44 }} onClick={() => void startUndo(e)}>{e.amount === 0 ? 'İndirimi geri al' : 'Tahsilatı geri al'}</Button>
                    : <Typography variant="body2">Geri almak için kasa açın.</Typography>)}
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
      setError(payErrorText(err));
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
        if (active) setError(payErrorText(err));
      } finally {
        checking = false;
      }
    }, 3000);
    return () => { active = false; clearInterval(timer); };
  }, [request, api]);
  return <Stack spacing={1}>
    <Typography fontWeight={700}>QR ile bakiye yükle</Typography>
    <Alert severity="info">Ödeme bağlantısı kurulmadı. Bu QR bakiyeyi değiştirmez.</Alert>
    {request ? <>
      {request.status === 'PENDING' && <Box component="img" src={request.qr} alt="Yükleme QR kodu" sx={{ width: 190 }} />}
      <Typography role="status">{fmtMoney(request.amount, currency)} · {request.status === 'PENDING' ? 'Ödeme bekleniyor' : request.status === 'EXPIRED' ? 'Süre doldu' : 'İşlem sonlandı'}</Typography>
      <Button onClick={() => { setRequest(undefined); setText(undefined); setError(''); }}>Yeni talep</Button>
    </> : <>
      {amounts.length > 0 && <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
        {amounts.map(n => <Button key={n} disabled={disabled || busy} sx={{ minHeight: 44 }}
          aria-pressed={amount === n} variant={amount === n ? 'contained' : 'outlined'}
          onClick={() => setText(topUpText(n))}>{topUpText(n)} {currency && currency !== 'TRY' ? currency : 'TL'}</Button>)}
      </Stack>}
      <RegisterTextField label="Yükleme tutarı" mode="decimal" disabled={disabled || busy}
        error={!!text && !validTopUp(amount)} value={text} onValue={v => setText(v)} />
      <Button variant="contained" disabled={!validTopUp(amount) || disabled || busy} onClick={() => void start()}>QR oluştur</Button>
    </>}
    {error && <Alert severity="error">{error}</Alert>}
  </Stack>;
}
