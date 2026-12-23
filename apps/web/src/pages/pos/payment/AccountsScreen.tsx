/**
 * POS cari ekranı (Kardo `/running_accounts`; bizde POS_ACCOUNT_MANAGE
 * ister): liste (ad, telefon, bakiye, limit), arama, detay (hareketler) ve
 * tahsilat (nakit, kart, EFT, hesaba ödeme, diğer). ⋮ menüsünden açılır.
 */
import { RegisterTextField } from '../RegisterTextField';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import { NoteKeyboard } from '../NoteKeyboard';
import CloseIcon from '@mui/icons-material/Close';
import { Alert, Box, Button, ButtonBase, Chip, CircularProgress, Dialog, IconButton, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useCallback, useEffect, useState } from 'react';

import { useDs } from '../../../design/ds';
import { FONT_DISPLAY } from '../../../design/tokens';
import { fmtMoney, timeOf } from '../../../lib/format';
import { errorCode } from '../../../lib/posTicketOps';
import { t } from '../../../i18n';
import type { PosApi } from '../posApi';
import { displayNumberSx, useFocusRing } from '../ui';
import { limitText, NewAccount, type PosAccount } from './AccountPicker';
import { acceptTill, dropCollection, newCollection, pendingCollection, sendCollection, type CollectCaps, type CollectDraft } from './collectionDraft';
import { listOf } from './directCommand';
import { parseAmount, payErrorText } from './paymentModel';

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
  type?: string;
  note?: string | null;
  createdAt: string;
  ticketNumber?: number | null;
  byName?: string | null;
}

export function AccountsScreen({ api, open, onClose }: { api: PosApi; open: boolean; onClose(): void }) {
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
            <Alert severity="error" sx={{ mx: 1.5 }}>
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
                      <Typography sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: a.balance < 0 ? ds.crit : ds.ink }}>{fmtMoney(a.balance)}</Typography>
                    </ButtonBase>
                  </Box>
                ))}
              </Box>
            )}
          </Box>
        </Box>
        <Box sx={{ display: { xs: sel ? 'block' : 'none', md: 'block' }, overflow: 'auto', p: 2 }}>
          {error ? null : sel ? (
            <AccountDetail key={sel.id} api={api} account={sel} onChanged={refresh} />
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

/** Kuruş → alanın kabul ettiği metin ("125,50"). */
const moneyText = (kurus: number) => (kurus / 100).toFixed(2).replace('.', ',');

function AccountDetail({ api, account, onChanged }: { api: PosApi; account: PosAccount; onChanged(): void }) {
  const ds = useDs();
  const [acc, setAcc] = useState<PosAccount>(account);
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Kesin yanıt alınmamış tahsilat: alanlar kilitlidir, yalnız aynı istek sürer. */
  const [draft, setDraft] = useState<CollectDraft | undefined>(() => pendingCollection(account.id));
  const [amount, setAmount] = useState(draft ? moneyText(draft.content.amount) : '');
  const [discount, setDiscount] = useState(draft?.content.discount ? moneyText(draft.content.discount) : '');
  const [method, setMethod] = useState<string>(draft?.content.method ?? 'CASH');
  const [note, setNote] = useState(draft?.content.note ?? '');
  const [busy, setBusy] = useState(false);
  const [ok, setOk] = useState<string | null>(null);
  /** Kişinin gördüğü kasa; gönderirken arkada yenilenmez. */
  const [caps, setCaps] = useState<CollectCaps | null>(null);

  const load = useCallback(async (): Promise<CollectCaps | null> => {
    try {
      const r = (await api.account(account.id)) as ((PosAccount & { entries?: Entry[] }) | { account: PosAccount; entries?: Entry[] }) & CollectCaps;
      const a = 'account' in r ? r.account : r;
      const seen: CollectCaps = { acceptsRequestId: r.acceptsRequestId, acceptsSessionId: r.acceptsSessionId, drawerSessionId: r.drawerSessionId };
      setAcc(a);
      setEntries(listOf<Entry>(r, 'entries', 'movements'));
      setCaps(seen);
      return seen;
    } catch (err) {
      setError(payErrorText(err));
      setEntries((old) => old ?? []);
      return null;
    }
  }, [api, account.id]);
  useEffect(() => {
    void load();
  }, [load]);

  const value = parseAmount(amount);
  const cut = discount ? parseAmount(discount) : 0;
  const net = value && cut !== null ? value - cut : 0;
  const invalid = net <= 0 || (!!cut && (value ?? 0) > -acc.balance);
  const run = async (work: () => Promise<Omit<CollectDraft, 'state'> | null>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setOk(null);
    try {
      const request = await work();
      if (!request) return;
      const result = await sendCollection(api, account.id, request);
      setDraft(pendingCollection(account.id));
      if (result.kind === 'done') {
        const taken = request.content.amount - (request.content.discount ?? 0);
        setOk([t('{tutar} tahsil edildi.', { tutar: fmtMoney(taken) }), result.otherTill ? t('Tahsilat önceki kasaya yazıldı.') : ''].filter(Boolean).join(' '));
        setAmount('');
        setDiscount('');
        setNote('');
        await load();
        onChanged();
      } else if (result.kind === 'reused') {
        await load();
        setError(t('Bu tahsilat doğrulanamadı. Hareketleri kontrol edin; tahsilat yoksa yeniden girin.'));
      } else if (result.kind === 'till') {
        await load();
      } else if (result.kind === 'unknown') {
        await load();
        setError(t('Tahsilatın sonucu alınamadı; kaydedilmiş olabilir. Yeniden girmeden önce hareketleri kontrol edin.'));
      } else if (result.kind === 'failed') {
        setError(payErrorText(result.error));
      }
    } finally {
      setBusy(false);
    }
  };
  const collect = () =>
    run(async () => {
      if (draft) return draft.state === 'uncertain' ? draft : null;
      if (!value || invalid) return null;
      // Cari hiç okunamadıysa sunucunun tekrar koruması bilinmez: önce okunur.
      const seen = caps ?? (await load());
      return seen && newCollection(account.id, { amount: value, ...(cut ? { discount: cut } : {}), method, ...(note.trim() ? { note: note.trim() } : {}) }, seen);
    });
  const confirmTill = () =>
    run(async () => {
      if (!draft || !caps) return null;
      return acceptTill(draft, caps);
    });
  const cancelTill = () => {
    dropCollection(account.id);
    setDraft(undefined);
  };
  const locked = busy || !!draft;

  const lim = limitText(acc);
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
          {fmtMoney(acc.balance)}
        </Typography>
        <Chip label={lim.text} />
      </Stack>
      <Box component="form" onSubmit={(e) => { e.preventDefault(); void collect(); }} sx={{ p: 1.5, borderRadius: '12px', bgcolor: ds.surface, border: `1px solid ${ds.line}` }}>
        <Typography sx={{ fontWeight: 700, mb: 1 }}>Tahsilat al</Typography>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
          <RegisterTextField label="Tutar" value={amount} onValue={v => setAmount(v)} mode="decimal" error={!!amount && value === null} disabled={locked} />
          {acc.canDiscount && <RegisterTextField label="İndirim (TL)" value={discount} onValue={v => setDiscount(v)} error={!!discount && !draft && invalid} mode="decimal" disabled={locked} />}
          <TextField select label="Yöntem" value={method} onChange={(e) => setMethod(e.target.value)} sx={{ minWidth: 180 }} disabled={locked}>
            {COLLECT_METHODS.map((m) => (
              <MenuItem key={m.value} value={m.value}>
                {m.label}
              </MenuItem>
            ))}
          </TextField>
          <NoteKeyboard value={note} onChange={setNote} label="Not" maxLength={200} disabled={locked}>
            <RegisterTextField label="Not" value={note} onValue={v => setNote(v)} fullWidth disabled={locked} />
          </NoteKeyboard>
          <Button type="submit" variant="contained" disabled={busy || (draft ? draft.state === 'till' : !value || invalid)} sx={{ minHeight: 56, flex: 'none' }}>
            {busy ? 'Kaydediliyor…' : draft?.state === 'uncertain' ? t('Yeniden gönder') : 'Tahsil et'}
          </Button>
        </Stack>
        {!!discount && !draft && <Typography sx={{ mt: 1 }} color={invalid ? 'error' : undefined}>
          {invalid ? 'İndirim tutardan küçük olmalı ve brüt tutar borcu aşmamalı.' : 'Net tahsilat ' + fmtMoney(net) + ' · Son bakiye ' + fmtMoney(acc.balance + (value ?? 0))}
        </Typography>}
        {draft?.state === 'uncertain' && !busy && (
          <Alert severity="warning" sx={{ mt: 1 }}>
            {t('Tahsilatın sonucu alınamadı; kaydedilmiş olabilir. "Yeniden gönder" ile güvenle sürdürün: ikinci tahsilat yazılmaz.')}
          </Alert>
        )}
        {draft?.state === 'till' && !busy && (
          <Alert severity="warning" sx={{ mt: 1 }}>
            {caps?.drawerSessionId ? t('Siz bu ekrandayken kasa kapanıp yeniden açıldı. Tahsilat kaydedilmedi. Şimdi açık olan kasaya yazılsın mı?') : t('Siz bu ekrandayken kasa kapandı. Tahsilat kaydedilmedi. Açık kasa olmadan kaydedilsin mi?')}
            <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
              <Button variant="contained" onClick={() => void confirmTill()} disabled={!caps} sx={{ minHeight: 48 }}>
                {t('Onayla ve kaydet')}
              </Button>
              <Button onClick={cancelTill} sx={{ minHeight: 48 }}>
                {t('Vazgeç')}
              </Button>
            </Stack>
          </Alert>
        )}
        {ok && (
          <Alert severity="success" sx={{ mt: 1 }}>
            {ok}
          </Alert>
        )}
        {error && (
          <Alert severity="error" sx={{ mt: 1 }}>
            {error}
          </Alert>
        )}
      </Box>
      {acc.qrTopUp && <TopUp api={api} accountId={account.id} />}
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
                    {e.kindLabel ?? (e.amount >= 0 ? 'Tahsilat' : 'Harcama')}
                    {e.ticketNumber ? ` · Adisyon #${e.ticketNumber}` : ''}
                    {e.methodLabel ? ` · ${e.methodLabel}` : ''}
                    {e.note ? ` · ${e.note}` : ''}
                    {e.reversed ? ' · geri alındı' : ''}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {new Date(e.createdAt).toLocaleDateString('tr-TR')} {timeOf(e.createdAt)}
                    {e.byName ? ` · ${e.byName}` : ''}
                  </Typography>
                </Box>
                <Typography sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: e.amount < 0 ? ds.crit : ds.good }}>{fmtMoney(e.amount)}</Typography>
              </Stack>
            ))}
          </Box>
        )}
      </Box>
    </Stack>
  );
}

function TopUp({ api, accountId }: { api: PosApi; accountId: string }) {
  const [text, setText] = useState('');
  const [request, setRequest] = useState<Awaited<ReturnType<PosApi['topUp']>>>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const amount = parseAmount(text);
  async function start() {
    if (!amount || busy) return;
    setBusy(true);
    setError('');
    try {
      setRequest(await api.topUp(accountId, amount));
    } catch (err) {
      setError(payErrorText(err));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (request?.status !== 'PENDING') return;
    let active = true;
    const timer = window.setInterval(async () => {
      try {
        const result = await api.topUpStatus(request.id);
        if (active && result.status !== request.status) setRequest({ ...request, ...result });
      } catch (err) {
        if (active) setError(payErrorText(err));
      }
    }, 3000);
    return () => { active = false; clearInterval(timer); };
  }, [request, api]);
  return <Stack spacing={1}>
    <Typography fontWeight={700}>QR ile bakiye yükle</Typography>
    <Alert severity="info">Ödeme bağlantısı kurulmadı. Bu QR bakiyeyi değiştirmez.</Alert>
    {request ? <>
      <Box component="img" src={request.qr} alt="Yükleme QR kodu" sx={{ width: 190 }} />
      <Typography role="status">{fmtMoney(request.amount)} · {request.status === 'PENDING' ? 'Ödeme bekleniyor' : request.status === 'EXPIRED' ? 'Süre doldu' : 'İşlem sonlandı'}</Typography>
      <Button onClick={() => setRequest(undefined)}>Yeni talep</Button>
    </> : <>
      <Stack direction="row" spacing={1}>
        {[100, 250, 500].map((n) => <Button key={n} variant="outlined" onClick={() => setText(String(n))}>{n} TL</Button>)}
      </Stack>
      <RegisterTextField label="Yükleme tutarı" mode="decimal" value={text} onValue={v => setText(v)} />
      <Button variant="contained" disabled={!amount || busy} onClick={() => void start()}>QR oluştur</Button>
    </>}
    {error && <Alert severity="error">{error}</Alert>}
  </Stack>;
}
