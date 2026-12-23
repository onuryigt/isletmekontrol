import { Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, MenuItem, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';
import { NoteKeyboard } from '../NoteKeyboard';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { errorText } from '../../../components/common';
import { fmtFullDate, fmtMoney } from '../../../lib/format';
import { newOpId, PosApi } from '../posApi';
import { useLanguage } from '../terminalLanguage';
import { RegisterReport } from './RegisterReport';
import { DrawerHistory } from './DrawerHistory';
import { OpenList, Result, wrap, ZReport } from './Report';
import { Count, decimal, Expense, kurus, localInput, OfflineDay, State } from './types';

export type DrawerView = 'cash' | 'expense' | 'close' | 'report' | 'history';
type Props = { api: PosApi; memberId: string; initial: DrawerView; dismiss(): void; lock(): void; onDayEnd(request: Promise<Count>): Promise<void> };

// Kapanış personel oturumunu sunucuda geçersiz kılar. Bu görünümde satış,
// oturum ve arka plan istekleri yoktur. Sonuç yalnız bellekte tutulur.
export function ClosingResult({ data, dismiss }: { data: Count | 'pending'; dismiss(): void }) {
  const { t } = useLanguage();
  useEffect(() => {
    const timer = setTimeout(dismiss, 10_000);
    const hidden = () => { if (document.hidden) dismiss(); };
    document.addEventListener('visibilitychange', hidden);
    hidden();
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [dismiss, data]);
  return <Dialog open maxWidth="md" fullWidth onClose={dismiss} aria-labelledby="closing-title">
    <DialogTitle id="closing-title">{t('Kasa ve gün sonu', 'Register and day end')}</DialogTitle>
    <DialogContent dividers>
      {data !== 'pending' && !!data.carriedTickets && <Alert severity="info">{t('Devredilen açık adisyon', 'Open checks carried over')} · {data.carriedTickets}</Alert>}
      {data === 'pending' ? <Typography role="status">{t('Kapanış sonucu bekleniyor…', 'Waiting for closing result…')}</Typography> : <Result data={data} currency={data.currency}/>}
    </DialogContent>
    <DialogActions><Button onClick={dismiss}>{t('PIN ekranına dön', 'Return to PIN')}</Button></DialogActions>
  </Dialog>;
}

/** Uyarı kaydırılan pencerenin başındadır; alttaki düğmeye basan kişi de görsün. */
const reveal = (alert: HTMLElement | null) => alert?.scrollIntoView?.({ block: 'nearest' });

export function Drawer({ api, memberId, initial, dismiss, lock, onDayEnd }: Props) {
  const { t } = useLanguage();
  const [state, setState] = useState<State>();
  const [tab, setTab] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [values, setValues] = useState<Record<string,string>>({});
  const [focus, setFocus] = useState('opening');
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
  const [confirmClose, setConfirmClose] = useState<'waiting' | 'ready' | null>(null);
  // Erken basıp bekleyen parmak, düğme açıldığında onay vermiş sayılmaz.
  const [touchRound, setTouchRound] = useState(0);
  const pressedReady = useRef(false);
  const readyAfter = useRef(Infinity);
  // Zamanlayıcı gecikebilir. Dokunuşu, düğmenin gerçekten etkinleştiği anda değerlendir.
  useLayoutEffect(() => {
    readyAfter.current = confirmClose === 'ready' ? performance.now() : Infinity;
  }, [confirmClose]);
  useEffect(() => {
    if (confirmClose !== 'waiting') return;
    pressedReady.current = false;
    const timer = setTimeout(() => setConfirmClose('ready'), 750);
    return () => clearTimeout(timer);
  }, [confirmClose, touchRound]);
  const [queueAck, setQueueAck] = useState(false);

  const refresh = useCallback(async () => {
    const data = await api.drawer.get<State>('/day-end');
    setState(data);
    if (data.session && data.till?.expired === true && data.till.businessDate === data.day) {
      setTab(v => v === 'expense' || v === 'cash' ? 'close' : v);
      setFocus('coin0');
      return;
    }
    setFocus(!data.session ? 'opening' : initial === 'expense' ? 'expense' : initial === 'close' ? 'coin0' : 'movement');
    setValues(old => ({ opening: decimal(data.suggested ?? 0), ...old }));
  }, [api, initial]);
  const run = useCallback(async (work: () => Promise<void>) => {
    setError(''); setNotice(''); setBusy(true);
    try { await work(); } catch (e) { setError(e instanceof Error && e.constructor === Error ? e.message : errorText(e)); } finally { setBusy(false); }
  }, []);
  useEffect(() => { void run(refresh); }, [run, refresh]);

  const set = (key: string, value: string) => setValues(old => ({ ...old, [key]: value }));
  // Eski kasa yanıtında alan yoksa lira gösterimi korunur. Bilinmeyen kodu liraya çevirme.
  const code = state?.currency === undefined ? 'TRY' : state.currency;
  const currency = /^[A-Z]{3}$/.test(code) ? code : '';
  const unit = currency === 'TRY' ? '₺' : currency;
  const amountLabel = (label: string) => unit ? `${label} (${unit})` : label;
  const money = (amount: number) => fmtMoney(amount, currency);
  const input = (key: string, label: string) => <TextField key={key} label={label} size="small" value={values[key] ?? ''}
    onFocus={() => setFocus(key)} onChange={e => set(key, e.target.value)} inputProps={{ inputMode: 'decimal' }}
    sx={{ minWidth: 105, flex: 1, '& input': { textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }}/>;
  const keypad = <Box aria-label="Tuş takımı" sx={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 0.75 }}>
    {['1','2','3','4','5','6','7','8','9',',','0','⌫'].map(k => <Button variant="outlined" key={k} sx={{ minHeight: 46, fontSize: 19 }}
      onClick={() => {
        const prev = values[focus] ?? '';
        const raw = k === '⌫' ? prev.slice(0,-1) : (prev === '0,00' ? '' : prev) + k;
        if ((focus.startsWith('coin') ? /^\d{0,6}$/ : /^-?\d{0,8}([,.]\d{0,2})?$/).test(raw)) set(focus, raw);
      }}>{k}</Button>)}
    {/^(bank|mobile)/.test(focus) && <Button variant="outlined" aria-label={t('Eksi ya da artı yap', 'Toggle minus')} sx={{ minHeight: 46, fontSize: 19, gridColumn: '1 / -1' }}
      onClick={() => { const prev = values[focus] ?? ''; set(focus, prev.startsWith('-') ? prev.slice(1) : '-' + prev); }}>±</Button>}
  </Box>;
  const expired = !!state?.session && state.till?.expired === true && state.till.businessDate === state.day;
  const view = state && !state.session && !['history','report'].includes(tab) ? 'cash' : tab;
  const path = '/drawers/' + state?.id;
  const switchTab = (v: DrawerView) => {
    setTab(v); setError(''); setNotice(''); setWhy('');
    setFocus(v === 'expense' ? 'expense' : v === 'close' ? (count ? 'coin0' : 'cash') : state?.session ? 'movement' : 'opening');
  };
  const changeExpense = (row?: Expense) => {
    setExpense(row); setCategory(row?.categoryId ?? ''); setDescription(row?.description ?? '');
    set('expense', row ? decimal(row.amount) : ''); setWhy(''); setPhoto(undefined); setManager(''); setPin('');
    if (row) switchTab('expense');
  };
  const saveExpense = (remove: boolean) => run(async () => {
    const body = { id: expense?.id, reason: why, remove, description, categoryId: category || state?.categories[0]?.id,
      amount: remove ? undefined : kurus(values.expense ?? ''), approval: manager ? { membershipId: manager, pin } : undefined };
    const saved = await api.drawer.post<{ id: string }>(path + '/expenses', body);
    changeExpense(); await refresh();
    if (photo && !remove) await api.drawer.photo(saved.id, photo);
    setNotice(t('Gider kaydedildi.', 'Expense saved.'));
  });
  const expenseList = state && <Stack spacing={1}>
    <Typography variant="h6">{t('Kasadan giderler','Register expenses')}</Typography>
    {!state.expenses.length && <Typography color="text.secondary">{t('Henüz gider yok.','No expenses yet.')}</Typography>}
    {state.expenses.map(r => <Box key={r.id} sx={{ ...wrap, borderBottom: 1, borderColor: 'divider', py: 1 }}>
      <Box sx={{ flex: 1 }}><b>{r.description}</b><Typography variant="body2">{r.createdByName} · {localInput(r.createdAt,state.timezone).replace('T',' ')}</Typography></Box>
      <b>{money(r.amount)}</b>
      {!expired && r.source === 'POS' && <Button onClick={() => changeExpense(r)}>{t('Düzenle','Edit')}</Button>}
    </Box>)}
  </Stack>;
  const s = state?.session;
  const control = state?.control;
  const queued = control?.offline?.queues ?? [];
  const carryNotice = expired && !!control?.open.length && <Alert severity="info">
    {t('Sonraki kasaya devredilecek açık adisyon', 'Open checks to carry over')} · {control.open.length}
  </Alert>;
  const blocked = control && !!((!expired && control.open.length) || control.pending || control.pendingVoid || control.couriers || control.approvals || (queued.length && !queueAck));
  const coins = (state?.denominations ?? []).map((value,i) => ({ value, count: Number(values['coin'+i] || 0) }));
  const end = () => run(async () => {
    const rows = banks.map((name,i) => ({ name: name || (banks.length === 1 ? 'Kart' : ''), amount: kurus(values['bank'+i] || '0') }));
    await onDayEnd(api.drawer.post<Count>('/day-end', {
      sessionId: s?.id, reason: diffReason, print, banks: rows, ...(queued.length && queueAck ? { offlineQueueAck: true } : {}), carryOver: kurus(values.carry || '0'), mobile: kurus(values.mobile || '0'),
      ...(count ? { denominations: coins } : { cash: kurus(values.cash ?? '') }),
    }).then(result => ({ ...result, currency: result.currency ?? currency })));
  });

  return <Dialog open maxWidth="lg" fullWidth sx={view === 'report' ? {
    '& .MuiDialog-paper': { m: { xs: 0, sm: 4 }, width: { xs: '100%', sm: 'calc(100% - 64px)' },
      maxHeight: { xs: '100dvh', sm: 'calc(100% - 64px)' }, height: { xs: '100dvh', sm: 'auto' } },
    '& .MuiDialogContent-root': { px: { xs: 1.75, sm: 3 } },
  } : undefined} onClose={busy ? undefined : dismiss} aria-labelledby="drawer-title">
    <DialogTitle id="drawer-title">{t('Kasa ve gün sonu','Register and day end')} {state && ' · ' + fmtFullDate(state.day)}
      {s && <Chip sx={{ ml: 1 }} label={s.cashier + ' · ' + t('Açılış','Opening') + ' ' + money(s.opening)}/>}</DialogTitle>
    {state && <Tabs variant="scrollable" value={view} onChange={(_, v: DrawerView) => switchTab(v)}>
      <Tab disabled={expired} value="cash" label={t('Kasa','Register')}/><Tab disabled={!s || expired} value="expense" label={t('Giderler','Expenses')}/>
      <Tab disabled={!s} value="close" label={t('Gün sonu','Day end')}/>
      {state.canReport && <Tab value="report" label={t('X raporu','X report')}/>}
      {state.canReport && <Tab value="history" label={t('Hareketler','Timeline')}/>}
    </Tabs>}
    <DialogContent dividers>
      {expired && <Alert severity="warning">{t('Kasanın süresi doldu. Nakit almak için gün sonunu tamamlayıp yeni kasa açın.', 'Register expired. Close the day and open a new register before taking cash.')}</Alert>}
      {busy && <CircularProgress size={24}/>}
      {error && <Alert ref={reveal} severity="error" role="alert" sx={{ mb: 1 }}>{error}</Alert>}
      {notice && <Alert severity="success">{notice}</Alert>}
      {state && <Box component="fieldset" disabled={busy} sx={{ border: 0, p: 0, m: 0, minWidth: 0 }}>
        {view === 'report' && state.canReport && <RegisterReport key={JSON.stringify([state.id, memberId, state.day, state.session?.id])}
          api={api} state={state} memberId={memberId} lock={lock}/>}
        {view === 'history' && <DrawerHistory currency={currency} rows={state.timeline} tz={state.timezone}/>}
        {view !== 'history' && view !== 'report' && <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: 'minmax(0,1fr) 236px' } }}>
          <Stack spacing={2}>
            {view === 'cash' && (!s ? state.closed ? <>
              {(!state.fiscalZ || state.fiscalZ.status === 'NOT_CONFIGURED') && <Alert severity="info">{t('Bu iş günü kapandı.','This business day is closed.')}</Alert>}
              {state.fiscalZ && <ZReport currency={currency} z={state.fiscalZ}/>}
            </> : <>
              <Typography variant="h6">{t('Kasayı başlat','Start register')}</Typography>
              {input('opening', amountLabel(t('Açılış tutarı', 'Opening amount')))}
              {state.suggested !== null && <Alert severity={decimal(state.suggested) === values.opening ? 'info' : 'warning'}>
                {decimal(state.suggested) !== values.opening && 'Açılış tutarı farklı. '}Önceki kapanışta bırakılan {money(state.suggested)}</Alert>}
              <Button variant="contained" onClick={() => run(async () => {
                await api.drawer.post(path + '/open', { opening: kurus(values.opening) });
                await refresh(); setNotice(t('Kasa açıldı. Nakit ödeme alabilirsiniz.','Register open. Cash payments are available.'));
              })}>{t('Kasayı aç','Open register')}</Button>
            </> : <>
              <Box sx={wrap}>
                {['IN','OUT','DROP','HANDOVER',...(state.canOpenDrawer ? ['NO_SALE'] : [])].map((k,i) =>
                  <Button key={k} variant={move === k ? 'contained' : 'outlined'} onClick={() => { setMove(k); setFocus('movement'); }}>{[t('Para girişi','Cash in'),t('Para çıkışı','Cash out'),t('Ara çekim','Cash drop'),t('Vardiya devri','Handover'),t('Çekmeceyi aç','Open drawer')][i]}</Button>)}
              </Box>
              {move === 'HANDOVER' ? <TextField select label={t('Yeni kasiyer','New cashier')} value={next} onChange={e => setNext(e.target.value)}>
                {state.people.filter(p => p.id !== s.cashierId).map(p => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
              </TextField> : move !== 'NO_SALE' && input('movement',amountLabel(t('Tutar', 'Amount')))}
              <NoteKeyboard value={why} onChange={setWhy} label={t('Neden','Reason')} maxLength={move === 'NO_SALE' ? 200 : 300}>
                <TextField label={t('Neden','Reason')} value={why} onChange={e => setWhy(e.target.value)}/>
              </NoteKeyboard>
              <Button variant="contained" disabled={!why.trim()} onClick={() => run(async () => {
                if (move === 'NO_SALE') {
                  const command = await api.drawer.post<{ status: string }>('/drawer/open', { reason: move, note: why, clientRequestId: newOpId() });
                  setNotice('Çekmece komutu · ' + command.status);
                } else {
                  await api.drawer.post(path + '/movements', { kind: move, reason: why, ...(move === 'HANDOVER' ? { cashierId: next } : { amount: kurus(values.movement ?? '') }) });
                  if (move === 'HANDOVER') return lock();
                  setNotice(t('Kasa hareketi kaydedildi.','Register movement recorded.'));
                }
                setWhy(''); set('movement',''); await refresh();
              })}>{move === 'NO_SALE' ? t('Açma isteği gönder','Request opening') : t('Kaydet','Save')}</Button>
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
                  <TextField select label={t('Onaylayan','Approver')} value={manager} sx={{ minWidth: 150 }} onChange={e => setManager(e.target.value)}>
                    {state.people.filter(p => p.approve && p.id !== memberId).map(p => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
                  </TextField>
                  <TextField type="password" label={t('Yönetici PIN','Manager PIN')} value={pin} onChange={e => setPin(e.target.value)}/>
                </Box>}
              </>}
              <Box sx={wrap}>
                <Button variant="contained" onClick={() => saveExpense(false)}>{expense ? t('Düzeltmeyi onayla','Approve edit') : t('Gider ekle','Add expense')}</Button>
                {expense && <><Button color="error" onClick={() => saveExpense(true)}>{t('Silmeyi onayla','Approve deletion')}</Button><Button onClick={() => changeExpense()}>{t('Vazgeç','Cancel')}</Button></>}
              </Box>
              {expenseList}
            </>}
            {view === 'close' && control && <>
              <Typography variant="h6">{t('1 · Kapanış kontrolleri','1 · Closing checks')}</Typography>
              {carryNotice}
              <OpenList currency={currency} rows={control.open} t={t}/>
              <Box sx={wrap}>{[t('Bekleyen ödeme / iade','Pending payment / refund'),t('Cihaz iptali','Device reversal'),t('Yönetici onayı','Manager approval'),t('Kurye nakdi bekliyor','Pending courier cash'),t('Tutarı tutmayan fiş','Receipt mismatch'),t('Entegrasyonsuz ödeme','Manual payment')].map((label,i) => {
                const n = [control.pending, control.pendingVoid, control.approvals, control.couriers ?? 0, control.issues, control.manual][i];
                return <Chip key={label} color={n ? i < 4 ? 'error' : 'warning' : 'success'} label={label + ' · ' + n}/>;
              })}</Box>
              {!!state.unmatched?.length && <Alert severity="warning">
                ÖKC ile eşlenmemiş adisyonlar · {state.unmatched.length}
                {state.unmatched.map(row => <Typography variant="body2" key={row.id}>#{row.number} · {row.reason}</Typography>)}
              </Alert>}
              {control.offline && <OfflineChecks currency={currency} data={control.offline} ack={queueAck} onAck={setQueueAck} t={t}/>}
              {blocked && <Alert severity="warning">{expired ? t('Bekleyen işlemleri sonuçlandırın.', 'Resolve pending operations.') : t('Kırmızı satırları ve açık adisyonları sonuçlandırın.','Resolve pending items and open tickets.')}</Alert>}
              {expenseList}{!expired && <Button onClick={() => switchTab('expense')}>{t('Gider ekle','Add expense')}</Button>}
              <Typography variant="h6">{t('2 · Kör sayım','2 · Blind count')}</Typography>
              <FormControlLabel control={<Checkbox checked={count} onChange={e => { setCount(e.target.checked); setFocus(e.target.checked ? 'coin0' : 'cash'); }}/>} label={t('Küpür adediyle say','Count by denomination')}/>
              {count ? <><Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(120px,1fr))', gap: 1.5 }}>
                {coins.map((c,i) => input('coin'+i, money(c.value) + ' × adet'))}
              </Box><b>Sayılan nakit {money(coins.reduce((a,c) => a + c.value * (c.count || 0),0))}</b></> : input('cash',amountLabel(t('Nakit', 'Cash')))}
              {banks.map((b,i) => <Box key={i} sx={wrap}>
                <TextField size="small" label={t('Banka adı','Bank name')} value={b} onChange={e => setBanks(banks.map((v,j) => i === j ? e.target.value : v))}/>
                {input('bank'+i,amountLabel(t('Kart', 'Card')))}
              </Box>)}
              <Box sx={wrap}><Button onClick={() => setBanks([...banks,''])}>{t('Banka ekle','Add bank')}</Button>{banks.length > 1 && <Button onClick={() => setBanks(banks.slice(0,-1))}>{t('Son bankayı kaldır','Remove last bank')}</Button>}</Box>
              {input('mobile',amountLabel(t('Mobil ödeme', 'Mobile payment')))}{input('carry',amountLabel(t('Kasada bırakılan', 'Float left')))}
              <Typography variant="h6">{t('3 · Gün sonu','3 · Day end')}</Typography>
              <NoteKeyboard value={diffReason} onChange={setDiffReason} label={t('Fark varsa gerekçesi','Reason for any difference')} maxLength={300}>
                <TextField label={t('Fark varsa gerekçesi','Reason for any difference')} value={diffReason} onChange={e => setDiffReason(e.target.value)}/>
              </NoteKeyboard>
              <FormControlLabel control={<Checkbox checked={print} onChange={e => setPrint(e.target.checked)}/>} label={t('Kapanış fişini yazdır','Print closing receipt')}/>
              <Button color="primary" variant="contained" disabled={!!blocked || busy || state.closed} onClick={() => setConfirmClose('waiting')}>{t('Sayımı kaydet ve Z al','Save count and close')}</Button>
            </>}
          </Stack>
          {!state.closed && <Box sx={{ position: { md: 'sticky' }, top: 0, alignSelf: 'start' }}>{keypad}</Box>}
        </Box>}
      </Box>}
    </DialogContent>
    {confirmClose && state && <Dialog open maxWidth="xs" fullWidth
      onPointerDownCapture={event => {
        pressedReady.current = confirmClose === 'ready' && event.timeStamp >= readyAfter.current;
        if (!pressedReady.current) {
          setConfirmClose('waiting');
          setTouchRound(n => n + 1);
        }
      }}
      onPointerCancelCapture={() => { pressedReady.current = false; }}
      onClose={(_, reason) => {
        if (reason === 'backdropClick' && confirmClose !== 'ready') return;
        setConfirmClose(null);
      }}
      aria-labelledby="end-day-title" aria-describedby="end-day-message">
      <DialogTitle id="end-day-title">{t('İş günü kapatılsın mı?', 'Close this business day?')}</DialogTitle>
      <DialogContent id="end-day-message">
        <Typography>{fmtFullDate(state.day)} · {s?.cashier}</Typography>
        {carryNotice}
        <Alert severity="warning" sx={{ mt: 2 }}>{t('Gün sonu alındığında bu şubede aynı iş günü içinde tekrar satış yapılamaz.', 'After closing, this branch cannot make more sales for this business day.')}</Alert>
      </DialogContent>
      <DialogActions>
        <Button autoFocus onClick={() => setConfirmClose(null)}>{t('Vazgeç','Cancel')}</Button>
        <Button color="error" variant="contained" disabled={confirmClose !== 'ready' || busy || !!blocked || !s || state.closed}
          onClick={event => {
            if (event.detail > 0 && !pressedReady.current) return;
            pressedReady.current = false;
            setConfirmClose(null);
            void end();
          }}>{t('Günü kapat','Close day')}</Button>
      </DialogActions>
    </Dialog>}
    <DialogActions>
      {view !== 'report' && <Button disabled={busy} onClick={() => run(refresh)}>{t('Yenile','Refresh')}</Button>}
      <Button disabled={busy} onClick={dismiss}>{t('Kapat','Close')}</Button>
    </DialogActions>
  </Dialog>;
}

/** POS-10b: gün sonunda çevrimdışı ödemeler (docs/pos-cevrimdisi.md §16). */
function OfflineChecks({ data, ack, onAck, t, currency }: { currency: string; data: OfflineDay; ack: boolean; onAck(v: boolean): void; t(tr: string, en: string): string }) {
  const { queues, payments, unmatched, diffs } = data;
  if (!queues.length && !payments.count && !unmatched.count && !diffs.count) return null;
  return <Stack spacing={1}>
    {!!queues.length && <Alert severity="error" role="alert">
      <b>{t('Cihazda gönderilmemiş çevrimdışı ödeme var','Unsent offline payments on a device')}</b>
      {queues.map(q => <Typography variant="body2" key={q.terminalId}>{q.name} · {q.payments} {t('ödeme','payments')} · {fmtMoney(q.amount, currency)}</Typography>)}
      <Typography variant="body2">{t('Cihazı internete bağlayıp kuyruğun gitmesini bekleyin. Z alınırsa bu ödemeler bu güne yazılamaz; cihazda kasa farkı olarak kaydedilir.','Connect the device and wait for its queue. After Z these payments cannot be written to this day and become cash differences.')}</Typography>
      <FormControlLabel control={<Checkbox checked={ack} onChange={e => onAck(e.target.checked)}/>} label={t('Bekleyemiyorum, bilerek kapat','Close anyway')}/>
    </Alert>}
    {(!!payments.count || !!unmatched.count || !!diffs.count) && <Alert severity={unmatched.count ? 'warning' : 'info'}>
      {!!payments.count && <Typography variant="body2">{t('Çevrimdışı alınan ödemeler','Offline payments')}: {payments.count} · {fmtMoney(payments.amount, currency)} ({t('beklenen tutara dahil','included in expected')})</Typography>}
      {!!unmatched.count && <Typography variant="body2">{t('Eşlenecek kart ("sonra eşle")','Cards to match')}: {unmatched.count} · {fmtMoney(unmatched.amount, currency)}</Typography>}
      {!!diffs.count && <Typography variant="body2">{t('Kasa farkı (çevrimdışı)','Offline cash differences')}: {t('kasada fazla','kept')} {fmtMoney(diffs.kept, currency)} · {t('iade','refunded')} {fmtMoney(diffs.refunded, currency)}</Typography>}
    </Alert>}
  </Stack>;
}
