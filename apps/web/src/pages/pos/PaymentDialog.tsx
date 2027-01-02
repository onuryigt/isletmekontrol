/**
 * Ödeme adımı penceresi ve ödeme sonrası başarı ekranı.
 *
 * POS-5: pencere hem adisyon panelinin hızlı ödemesinde (Nakit → Enter: iki
 * dokunuş) hem ödeme ekranında kullanılır. Nakitte alınan tutar, hızlı
 * tutarlar ve para üstü; alınan, ödenecekten azsa kısmi ödeme olur ve
 * "kalan X kalacak" söylenir. Diğer yöntemlerde onay ("Onaylandı, kapat" ya
 * da "Terminale gönder"); bahşiş varsa çekilecek tutar ayrıca yazılır.
 */
import { equivalent, validRate, type Rate, type ForeignCash } from './payment/foreignCash';
import { PaymentNote } from './payment/PaymentNote';
import { touchKeyboardDevice } from './keyboardPolicy';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import CloudOffIcon from '@mui/icons-material/CloudOff';
import { Alert, Box, Button, Checkbox, Dialog, DialogContent, DialogTitle, FormControlLabel, Stack, TextField, Typography } from '@mui/material';
import { type FormEvent, useEffect, useRef, useState } from 'react';

import { useDs } from '../../design/ds';
import { FONT_DISPLAY } from '../../design/tokens';
import { fmtMoney, timeOf } from '../../lib/format';
import { cashButtons, PAYMENT_KIND_LABEL, type PayMode, type SalePackage, type Ticket } from '../../lib/pos';
import { posPhrase } from '../../lib/posPhrases';
import type { CashRoom } from './payment/cashRoom';
import { amountText, cashChange, exceededTipLimit, tipAllowed, lastChange, isExternalCard, isTerminalMethod, partialCash, paymentStatus, payErrorText, usesCashStep } from './payment/paymentModel';
import { parseMoneyInput } from './ticketModel';
import { displayNumberSx, Kbd } from './ui';
import { ticketLabel } from './offline/labels';
import { useSystemKeyboardHidden } from './OnScreenKeyboard';
import { applyKey, Numpad } from './QuantityDialogs';
import { useLanguage } from './terminalLanguage';

type Method = SalePackage['paymentMethods'][number];

/** Onaylanacak ödeme. */
export interface PayStep {
  requireNote?: boolean;
  initialTendered?: number;
  initialNote?: string;
  fullPaymentOnly?: boolean;
  ticket?: Pick<Ticket, 'split'>;
  reserved?: boolean;
  splitLabel?: string;
  method: Method;
  /** Bu ödemenin adisyona sayılacak tutarı. */
  amount: number;
  mode: PayMode;
  lines?: { lineId: string; quantity: number }[];
  /** Ödemeden önceki kalan (kısmi nakitte "kalan X kalacak"). */
  remaining: number;
  tip: number;
  /** "Emin misiniz?" (ayar) — nakit hesaplayıcısız yöntemlerde. */
  confirm?: boolean;
  /** Bölme bilgisi: "Kişi 2/3". */
  label?: string | null;
  /** POS-10b: ödeme cihazdaki kuyruğa yazılacak (bağlantı yok ya da adisyonun kuyruğu dolu). */
  offline?: boolean;
  /** POS-10b: kart bağımsız cihazdan çekilir, panelde "sonra eşle". */
  matchLater?: boolean;
  recordedOffline?: boolean;
}

export interface PayConfirm {
  note?: string;
  amount: number;
  mode: PayMode;
  tendered?: number;
  foreign?: ForeignCash;
  tip: number;
  /** §24: "Başka kasada ödeme alınıyor olabilir" uyarısına rağmen kasiyer ödemeyi alır. */
  force?: boolean;
}

export function PaymentDialog({
  currency, currencyRates,
  cashRoom,
  tipsEnabled = false,
  quickCash = false,
  step,
  warning,
  checking = false,
  attempted = false,
  onRestart,
  restartLabel,
  onClose,
  onConfirm,
  // Eski çağrı biçimi (POS-1): yöntem + toplam.
  method: legacyMethod,
  total: legacyTotal,
}: {
  currency?: string;
  currencyRates?: Rate[];
  cashRoom?: CashRoom;
  tipsEnabled?: boolean;
  /** Hazır tutara dokunmak ödemeyi de alır. */
  quickCash?: boolean;
  step?: PayStep | null;
  warning?: string;
  /** Hesap eşitleniyor: yazılan tutar ve odak korunur, onay kısa süre bekler. */
  checking?: boolean;
  attempted?: boolean;
  onRestart?(): void;
  restartLabel?: string;
  method?: Method | null;
  total?: number;
  onClose(): void;
  /** Ödemeyi gönderir; hata fırlatırsa pencere açık kalır ve hata gösterilir. */
  onConfirm(r: PayConfirm): Promise<void>;
}) {
  const ds = useDs();
  const { t, language } = useLanguage();
  const s: PayStep | null = step ?? (legacyMethod ? { method: legacyMethod, amount: legacyTotal ?? 0, mode: 'FULL', remaining: legacyTotal ?? 0, tip: 0 } : null);
  const [rejectedRate, rejectRate] = useState<Rate | null>(null);
  const [selected, select] = useState<Rate | null>(null);
  const [needsReselection, setNeedsReselection] = useState(false);
  const initialText = s?.initialTendered == null ? '' : String(s.initialTendered / 100).replace('.', ',');
  const [text, setText] = useState(initialText);
  const [pasteRejected, setPasteRejected] = useState(false);
  const [changeChoice, setChangeChoice] = useState<'return' | 'tip' | 'review'>('return');
  const keepChange = changeChoice === 'tip';
  function changeCash(value: string) {
    setChangeChoice('return');
    if (value.trim()) setPasteRejected(false);
    setText(value);
  }
  const [submitting, setSubmitting] = useState(false);
  const submitLock = useRef(false);
  const [error, setError] = useState<unknown>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const cashRef = useRef<HTMLInputElement>(null);
  const method = s?.method ?? null;
  const initialNote = s?.initialNote ?? '';
  const [note, setNote] = useState(initialNote);
  const requireNote = !!s?.requireNote || method?.noteMode === 'REQUIRED';
  const wantsNote = requireNote || method?.noteMode === 'OPTIONAL';
  const cash = !!method && usesCashStep(method);
  const key = s ? `${s.method.id}|${s.amount}|${s.mode}|${s.tip}` : '';
  // A·S-13: nakitte ekran tuş takımı; dokunmatik kasada sistem klavyesi açılmaz.
  const noSystemKeyboard = useSystemKeyboardHidden() || touchKeyboardDevice();

  useEffect(() => {
    setPasteRejected(false);
    rejectRate(null);
    select(null);
    setNeedsReselection(false);
    setNote(initialNote);
    setText(initialText);
    setChangeChoice('return');
    setError(null);
    setSubmitting(false);
  }, [key, initialText, initialNote]);

  const due = s?.amount ?? 0;
  const tip = s?.tip ?? 0;
  const need = due + tip;
  // Önceki giriş kutuda kalsa da reddedilen tutardan para üstü veya kalan hesaplanmaz.
  const rates = cash && currency && !s?.offline && !tip && !s?.ticket?.split && (s?.mode === 'FULL' || s?.mode === 'AMOUNT')
    ? (currencyRates ?? []).filter(r => r.code !== currency && validRate(r) && !(rejectedRate?.code === r.code && rejectedRate.rate === r.rate)) : [];
  const unavailable = !!selected && !rates.some(r => r.code === selected.code && r.rate === selected.rate);
  // Yeniden bağlantı aynı kuru getirse bile önceki tutarı kendiliğinden onaylanabilir yapma.
  useEffect(() => {
    if (unavailable) setNeedsReselection(true);
  }, [unavailable]);
  const stale = !!selected && (unavailable || needsReselection);
  const entered = pasteRejected ? null : parseMoneyInput(text);
  const tendered = selected ? stale ? null : equivalent(selected, entered) : pasteRejected || text.trim() ? entered : need;
  const invalid = cash && tendered === null;
  const { change: offeredChange, short } = cash && tendered !== null ? cashChange(tendered, due, tip) : { change: 0, short: 0 };
  const offerTip = !selected && cash && method && !tip && !s?.offline && offeredChange > 0 &&
    tipAllowed(method, { tipsEnabled }) && exceededTipLimit(method, due, offeredChange) === null;
  const selectedTip = offerTip && keepChange ? offeredChange : tip;
  const change = offerTip && keepChange ? 0 : offeredChange;
  // Bağlantı veya izin geri gelse bile önceki bahşiş onayı canlanmaz.
  const reviewChange = changeChoice === 'review' || (keepChange && !offerTip);
  useEffect(() => {
    if (!offerTip) setChangeChoice(previous => previous === 'tip' ? 'review' : previous);
  }, [offerTip]);
  // Alınan, ödenecekten az: tutar bazlı ödemede kısmi (bahşişsiz) ödeme olur.
  const partial = cash && s && !s.fullPaymentOnly && tendered !== null && short > 0 && tip === 0 ? partialCash(tendered, due, s.remaining, s.mode) : null;
  const blockedShort = cash && short > 0 && !partial;
  const amount = partial?.amount ?? due;
  const excess = method?.kind === 'CASH' && cashRoom && amount > cashRoom.remaining ? cashRoom : null;
  const consentKey = excess?.mode === 'WARN' ? JSON.stringify([key, selected, amount, excess.limit, excess.remaining]) : null;
  const [accepted, setAccepted] = useState<string | null>(null);
  useEffect(() => { setAccepted(null); }, [consentKey]);
  const limitOk = excess?.mode !== 'BLOCK' && (!consentKey || accepted === consentKey);
  const canPay = (!requireNote || !!note.trim()) && !reviewChange && limitOk && !warning && !submitting && !invalid && !blockedShort && !!s && (tendered ?? 0) > 0;
  const terminal = !!method && isTerminalMethod(method);
  const external = !!method && isExternalCard(method);

  // Hazır tutar yazıldıktan sonraki çizimde denetlenir: engel varsa dokunuş düşer, sonradan kendiliğinden ödeme almaz.
  const [tapped, setTapped] = useState<number | null>(null);
  useEffect(() => {
    if (tapped === null) return;
    setTapped(null);
    if (tendered === tapped && !partial) void submit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tapped]);

  async function submit(e?: FormEvent, force = false) {
    e?.preventDefault();
    if (!canPay || checking || !s || submitLock.current) return;
    submitLock.current = true;
    setSubmitting(true);
    setError(null);
    try {
      const f = { ...(force ? { force: true } : {}), ...(wantsNote && note.trim() ? { note: note.trim() } : {}) };
      if (selected && entered) await onConfirm({ amount, mode: partial ? 'AMOUNT' : s.mode, tip: 0, foreign: { ...selected, amount: entered }, ...f });
      else if (partial) await onConfirm({ amount: partial.amount, mode: 'AMOUNT', tendered: partial.amount, tip: 0, ...f });
      else await onConfirm({ amount: s.amount, mode: s.mode, tip: selectedTip, ...(cash ? { tendered: tendered ?? need } : {}), ...f });
    } catch (err) {
      if (selected && ['POS_CURRENCY_RATE_CHANGED', 'POS_CURRENCY_CLOSED'].includes((err as { code?: string })?.code ?? '')) {
        rejectRate(selected);
      }
      setError(err);
    } finally {
      // Cancelling manager approval resolves without closing this dialog.
      submitLock.current = false;
      setSubmitting(false);
    }
  }

  const title = t('{method} ile ödeme', 'Pay with {method}').replace('{method}', () => method?.name ?? '');
  const kinds: Partial<Record<Method['kind'], string>> = {
    CASH: t('Nakit', 'Cash'), CARD: t('Kredi/banka kartı', 'Card'),
    MEAL_CARD: t('Yemek kartı', 'Meal card'), MOBILE: t('Mobil ödeme', 'Mobile payment'),
    ONLINE: t('Online / paket platformu', 'Online / delivery platform'), OTHER: t('Diğer', 'Other payment'),
  };
  const mode = s?.mode === 'AMOUNT' ? t('Kısmi ödeme', 'Partial payment')
    : s?.mode === 'ITEMS' ? t('Kalem ödeme', 'Pay by item') : t('Bölme ödeme', 'Split payment');
  const reservedLabel = attempted ? t('Kapat, ödemeyi kontrol et', 'Close and check payment') : t('Çekim yapılmadı', 'Card not charged');
  if (warning && method) {
    return (
      <Dialog open onClose={s?.reserved ? undefined : onClose} fullWidth maxWidth="xs" aria-labelledby="pos-pay-changed">
        <DialogTitle id="pos-pay-changed">{title}</DialogTitle>
        <DialogContent>
          <Alert severity="warning">{warning}</Alert>
          {onRestart && <Button onClick={onRestart} fullWidth sx={{ mt: 2, minHeight: 52 }} variant="outlined">{restartLabel ?? t('Güncel tutarla devam et', 'Continue with updated amount')}</Button>}
          <Button onClick={onClose} fullWidth sx={{ mt: 2, minHeight: 52 }} variant="contained">{s?.reserved ? reservedLabel : t('Vazgeç', 'Cancel')}</Button>
        </DialogContent>
      </Dialog>
    );
  }

  const kindText = method ? `${kinds[method.kind] ?? PAYMENT_KIND_LABEL[method.kind] ?? method.kind}${method.provider ? ` · ${method.provider}` : ''}` : '';
  return (
    <Dialog
      sx={{ overflowWrap: 'anywhere' }} open={!!s}
      onClose={submitting || s?.reserved ? undefined : onClose}
      fullWidth
      maxWidth={cash ? 'sm' : 'xs'}
      aria-labelledby="pos-pay-title"
      // Ödeme ekranının (tam ekran pencere) üstünde açılınca autoFocus kaybolabiliyor: odak geçişten sonra
      // nakitte alınan tutar alanına, diğerlerinde onay düğmesine verilir (Enter ile ödeme).
      slotProps={{ paper: { sx: { m: { xs: 1, sm: 3 }, width: 'calc(100% - 16px)', maxHeight: 'calc(100% - 16px)' } }, transition: { onEntered: () => { if (!cash || !touchKeyboardDevice()) (cashRef.current ?? confirmRef.current)?.focus(); } } }}
    >
      {s && method && (
        <Box component="form" onSubmit={submit} noValidate
          onKeyDownCapture={(e) => {
            // Pencereyi açan Enter basılı kalırsa ikinci bir onay saymayın.
            if (e.key === 'Enter' && e.repeat) {
              e.preventDefault();
              e.stopPropagation();
            }
          }}
          sx={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          <DialogTitle id="pos-pay-title" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, pb: 0.5 }}>
            {title}
          </DialogTitle>
          <DialogContent>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              {kindText}
              {s.mode !== 'FULL' ? ' · ' + mode : ''}
              {s.label ? ` · ${s.label}` : ''}
            </Typography>
            {excess && (
              <Alert severity={excess.mode === 'BLOCK' ? 'error' : 'warning'} sx={{ mb: 2 }}>
                {t('Bu adisyonda nakit sınırı aşılıyor.', 'This ticket exceeds the cash limit.')}
                {' '}{t('Sınır', 'Limit')} {fmtMoney(excess.limit, currency)} · {t('Kalan', 'Remaining')} {fmtMoney(excess.remaining, currency)}
                {excess.mode === 'BLOCK' && !selected && cash && !s.fullPaymentOnly && !tip && !warning && !s.ticket?.split && partialCash(excess.remaining, due, s.remaining, s.mode) && (
                  <Button type="button" disabled={submitting} variant="outlined" color="inherit"
                    sx={{ display: 'flex', minHeight: 48, mt: 1 }}
                    onClick={() => changeCash(amountText(excess.remaining))}>
                    {t('Nakit sınırını kullan', 'Use cash limit')} · {fmtMoney(excess.remaining, currency)}
                  </Button>
                )}
                {excess.mode === 'INFO' && <div>{t('Bağlantı gelince aşım kaydedilir.', 'The excess will be recorded when reconnected.')}</div>}
                {consentKey && <FormControlLabel sx={{ display: 'flex' }}
                  control={<Checkbox checked={accepted === consentKey} disabled={submitting}
                    onChange={(_, checked) => setAccepted(checked ? consentKey : null)} />}
                  label={t('Sınırı aşarak devam et', 'Continue above the limit') + ' · ' + fmtMoney(amount, currency)} />}
              </Alert>
            )}
            {wantsNote && <PaymentNote method={requireNote ? { ...method, noteMode: 'REQUIRED' } : method} value={note} onChange={setNote} disabled={submitting}/>}
            {(method.askConfirm || (s.confirm && !cash && !s.offline)) && (
              <Typography sx={{ fontWeight: 600, mb: 1 }} role="alert">
                {t('Emin misiniz? Bu ödeme kayda geçer.', 'Record this payment?')}
              </Typography>
            )}
            {s.offline && !s.recordedOffline && (
              <Alert severity="warning" icon={<CloudOffIcon />} sx={{ mb: 2 }} role="status">
                {s.matchLater
                  ? t('Çevrimdışı: kartı bağımsız POS cihazından çekin. Ödeme "sonra eşle" olarak bu cihazda kuyruğa yazılır; yönetici panelde cihaz raporuyla eşler.', 'Offline. This card payment will be queued for the manager to match with the terminal report.')
                  : t('Çevrimdışı: ödeme bu cihazda kuyruğa yazılır, bağlantı gelince sunucuya gönderilir. Para üstünü şimdi verin.', 'Offline. This payment will sync when reconnected. Give change now.')}
              </Alert>
            )}
            <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ flexWrap: 'wrap', mb: tip ? 0.5 : 2 }}>
              <Typography color="text.secondary">{t('Ödenecek', 'Balance due')}</Typography>
              <Typography sx={{ ...displayNumberSx, fontSize: 34 }} aria-label={t('Ödenecek tutar', 'Payment amount')}>
                {fmtMoney(due, currency)}
              </Typography>
            </Stack>
            {tip > 0 && (
              <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ mb: 2 }}>
                <Typography color="text.secondary">+ {t('Bahşiş', 'Tip')}</Typography>
                <Typography sx={{ ...displayNumberSx, fontSize: 20 }} aria-label={t('Bahşiş', 'Tip')}>
                  {fmtMoney(tip, currency)}
                </Typography>
              </Stack>
            )}

            {cash ? (
              <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: 'minmax(0,1fr) 216px' }, alignItems: 'start' }}>
                <Box>
                  {(rates.length > 0 || selected) && <Stack direction="row" spacing={1} sx={{ overflowX: 'auto', mb: 1 }}>
                    {[null, ...rates].map(r => <Button key={r?.code ?? 'local'} disabled={submitting}
                      aria-pressed={r?.code === selected?.code && !stale}
                      variant={r?.code === selected?.code && !stale ? 'contained' : 'outlined'} sx={{ minHeight: 46 }}
                      onClick={() => {
                        if (!stale && selected?.code === r?.code) return;
                        select(r); setNeedsReselection(false); changeCash(''); setPasteRejected(false); setError(null);
                      }}>{r?.code ?? currency}</Button>)}
                  </Stack>}
                  {selected && (stale ? <Alert severity="warning">{t('Kur veya bağlantı değişti. Para birimini yeniden seçin.', 'Rate or connection changed. Choose the currency again.')}</Alert>
                    : <Typography role="status" sx={{ mb: 1 }}>1 {selected.code} = {selected.rate.toLocaleString(t('tr-TR', 'en-US'), { maximumFractionDigits: 6 })} {currency}
                      {tendered !== null && ' · ' + fmtMoney(tendered, currency)}</Typography>)}
                  <TextField data-pos-decimal=""
                    label={t('Alınan nakit', 'Cash received')}
                    value={text}
                    onChange={(e) => changeCash(e.target.value)}
                    // Aynı tutar yeniden yapıştırıldığında React onChange göndermeyebilir.
                    onInput={(e) => {
                      if (pasteRejected && e.target instanceof HTMLInputElement &&
                          e.target.value === text && text.trim() && (e.nativeEvent as InputEvent).inputType === 'insertFromPaste') {
                        setPasteRejected(false);
                      }
                    }}
                    // Reddedilen yapıştırmadan sonra boş kutu tam ödeme sayılmasın.
                    onPaste={(e) => {
                      if (e.defaultPrevented) {
                        setChangeChoice('return');
                        setPasteRejected(true);
                        cashRef.current?.select();
                      }
                    }}
                    autoFocus={!touchKeyboardDevice()}
                    inputRef={cashRef}
                    fullWidth
                    autoComplete="off"
                    placeholder={selected ? '0,00' : fmtMoney(need, currency).replace('₺', '')}
                    error={invalid || blockedShort}
                    helperText={
                      invalid
                        ? t('Tutarı rakamla yazın (ör. 200 ya da 152,50).', 'Enter digits, e.g. 200 or 152.50.')
                        : blockedShort
                          ? `${t('Eksik', 'Short by')}: ${fmtMoney(short, currency)}`
                          : partial
                            ? language === 'tr' ? `Kısmi ödeme: ${fmtMoney(partial.amount, currency)} alınır.` : t('Kısmi ödeme', 'Partial payment') + ': ' + fmtMoney(partial.amount, currency)
                            : selected ? t('Para üstü işletmenin para birimindedir.', 'Change is in the local currency.') : t('Boş bırakılırsa tam tutar alınmış sayılır.', 'Leave blank for the exact amount.')
                    }
                    slotProps={{
                      htmlInput: { inputMode: noSystemKeyboard ? 'none' : 'decimal', style: { fontSize: 24, fontWeight: 600, height: 40 } },
                      input: { startAdornment: <Box sx={{ mr: 1, color: ds.ink3, fontSize: 22 }}>{selected?.code ?? (currency && currency !== 'TRY' ? currency : '₺')}</Box> },
                    }}
                  />
                  {!selected && <Box role="group" aria-label={t('Hızlı tutarlar', 'Quick amounts')} sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(76px, 1fr))', gap: 1, mt: 1.5 }}>
                    {cashButtons(need).map((v) => (
                      <Button
                        key={v}
                        variant={tendered === v && text.trim() ? 'contained' : 'outlined'}
                        color="inherit"
                        onClick={() => {
                          changeCash(String(v / 100).replace('.', ','));
                          confirmRef.current?.focus();
                          if (quickCash) setTapped(v);
                        }}
                        aria-label={v === need ? t('Tam tutar', 'Exact amount') + ' ' + fmtMoney(v, currency) : fmtMoney(v, currency) + ' ' + t('alındı', 'Received')}
                        sx={{ minHeight: 52, px: 0.5, fontWeight: 700, borderColor: ds.line2, fontVariantNumeric: 'tabular-nums' }}
                      >
                        {v === need ? ([10_000, 15_000, 20_000].includes(v) ? t('Tam', 'Exact') + ' · ' + fmtMoney(v, currency).replace(',00', '') : t('Tam', 'Exact')) : fmtMoney(v, currency).replace(',00', '')}
                      </Button>
                    ))}
                  </Box>}
                  {partial ? (
                    <Alert severity="warning" sx={{ mt: 2.5, fontSize: 16 }} role="status" aria-live="polite">
                      {language === 'tr' ? <>Alınan tutar eksik: <b>{fmtMoney(partial.amount, currency)}</b> ödenir, <b>kalan {fmtMoney(partial.leftAfter, currency)} kalacak</b>.</>
                        : <>{t('Kısmi ödeme', 'Partial payment')} <b>{fmtMoney(partial.amount, currency)}</b> · {t('Kalan', 'Remaining')} <b>{fmtMoney(partial.leftAfter, currency)}</b></>}
                    </Alert>
                  ) : (
                    <Box sx={{ mt: 2.5, p: 2, borderRadius: '12px', bgcolor: change > 0 ? ds.goodSoft : ds.surface2, border: `1px solid ${ds.line}` }}>
                      <Typography variant="body2" sx={{ color: ds.ink2, fontWeight: 600 }}>
                        {t('Para üstü', 'Change')}
                      </Typography>
                      <Typography aria-label={t('Para üstü', 'Change')} aria-live="polite" sx={{ ...displayNumberSx, fontSize: 48, lineHeight: 1.1, color: change > 0 ? ds.good : ds.ink }}>
                        {invalid || short ? '—' : fmtMoney(change, currency)}
                      </Typography>
                      {reviewChange && (
                        <Alert severity="warning">
                          {t('Bahşiş seçimi kaldırıldı. Para üstünü kontrol edin.', 'Tip selection cleared. Check the change.')}
                          <Button type="button" color="inherit" disabled={submitting || checking}
                            sx={{ minHeight: 48 }} onClick={() => setChangeChoice('return')}>
                            {t('Para üstünü kontrol ettim', 'I checked the change')}
                          </Button>
                        </Alert>
                      )}
                      {offerTip && !reviewChange && (
                        <FormControlLabel sx={{ m: 0, minHeight: 48 }}
                          control={<Checkbox checked={keepChange} disabled={submitting || checking || !!warning}
                            onChange={(_, checked) => setChangeChoice(checked ? 'tip' : 'return')} />}
                          label={t('Üstü kalsın', 'Keep the change') + ' · ' + fmtMoney(offeredChange, currency) + ' ' + t('Bahşiş', 'Tip')} />
                      )}
                    </Box>
                  )}
                </Box>
                <Numpad label={t('Alınan nakit tuş takımı', 'Cash keypad')} onKey={(k) => {
                  setChangeChoice('return');
                  if (pasteRejected) changeCash(applyKey('', k, 9));
                  else setText((v) => applyKey(v, k, 9));
                }} />
              </Box>
            ) : (
              <Alert severity="info" icon={false}>
                {method.kind === 'CASH'
                  ? t('Nakit tutarı', 'Cash amount') + ' · ' + fmtMoney(need, currency)
                  : s.recordedOffline
                    ? t('Kartı yeniden çekmeyin. Cihazda {amount} tutarındaki önceki işlemi doğrulayın. Yalnızca onaylanmış işlemi eşleme için kaydedin.', 'Do not charge the card again. Verify the previous transaction for {amount} on the device. Save only an approved transaction for matching.').replace('{amount}', fmtMoney(need, currency))
                  : s.matchLater
                    ? t('Çekilecek: {amount}. Bağımsız kart cihazından çekin; cihaz onayladıktan sonra onaylayın.', 'Charge {amount} on the separate terminal. Confirm only after approval.').replace('{amount}', fmtMoney(need, currency))
                    : external
                    ? t('Bağlı ödeme cihazı yok. Bu kasa karttan para çekmez. Ayrı cihazda {amount} tutarı onaylandıysa işlemi kaydedin.', 'No terminal connected. This till does not charge the card. Save only if the device approved {amount}.').replace('{amount}', fmtMoney(need, currency))
                    : terminal
                    ? t('Çekilecek: {amount}. Tutar terminale gönderilir; müşteri kartını cihaza okutur.', 'The terminal will receive {amount}. Ask the customer to present their card.').replace('{amount}', fmtMoney(need, currency) + (tip ? ' (' + fmtMoney(due, currency) + ' + ' + t('bahşiş', 'Tip') + ' ' + fmtMoney(tip, currency) + ')' : ''))
                    : method.kind === 'OTHER'
                    ? t('Kasa bu tutarı kendisi almaz. {amount} alındıysa kaydedin.', 'This till does not collect payment. Record only after receiving {amount}.').replace('{amount}', fmtMoney(need, currency))
                    : t('{amount} tutarındaki ödemeyi doğrulayın. Tekrar tahsil etmeyin.', 'Verify the {amount} payment before recording it. Do not charge again.').replace('{amount}', fmtMoney(need, currency))}
              </Alert>
            )}

            {!!error && s.mode !== 'SPLIT' && (error as { code?: string }).code === 'POS_HUB_PAY_BUSY' ? (
              // §24: bilgi, engel değil: kasiyer önce öteki kasaya sorar, gerekirse yine de alır.
              <Alert
                severity="warning"
                sx={{ mt: 2 }}
                action={
                  <Button color="inherit" disabled={!canPay} sx={{ minHeight: 48 }} onClick={() => void submit(undefined, true)}>
                    {t('Yine de al', 'Collect anyway')}
                  </Button>
                }
              >
                {payErrorText(error, t)}
              </Alert>
            ) : !!error && (
              <Alert severity="error" sx={{ mt: 2 }}>
                {payErrorText(error, t)}
              </Alert>
            )}

          </DialogContent>
          <Stack direction="row" spacing={1} sx={{ flexShrink: 0, p: 1.5, borderTop: `1px solid ${ds.line}` }}>
              <Button onClick={onClose} disabled={submitting} sx={{ flexWrap: 'wrap', minWidth: 0, flex: 1, minHeight: 52 }} aria-keyshortcuts="Escape">
                {s?.reserved ? reservedLabel : <>{t('Vazgeç', 'Cancel')} <Kbd sx={{ ml: 1 }}>Esc</Kbd></>}
              </Button>
              <Button
                ref={confirmRef}
                type="submit"
                variant="contained"
                color={partial ? 'warning' : 'primary'}
                disabled={!canPay}
                aria-disabled={checking || undefined}
                sx={{ flexWrap: 'wrap', minWidth: 0, flex: 2, ...(checking ? { opacity: 0.6 } : {}), minHeight: 52, fontSize: 16, fontWeight: 700 }}
                aria-keyshortcuts="Enter"
                autoFocus={!cash}
              >
                {submitting ? t('Ödeme alınıyor…', 'Processing payment…') : checking ? t('Adisyon kontrol ediliyor…', 'Checking the ticket…') : partial ? t('{amount} al, kalanı bırak', 'Collect {amount}, leave balance open').replace('{amount}', fmtMoney(partial.amount, currency)) : cash ? (s.offline ? t('Ödemeyi al (kuyruğa)', 'Take payment (queue)') : offerTip && keepChange
                    ? t('Ödemeyi al', 'Take payment') + ' · ' + t('Bahşiş', 'Tip') + ' ' + fmtMoney(selectedTip, currency)
                    : t('Ödemeyi al', 'Take payment')) : s.recordedOffline ? t('Cihaz kaydını doğruladım, kaydet', 'Device record verified, save') : s.matchLater ? t('Kart çekildi, sonra eşle', 'Card charged, match later') : external ? t('Cihazda onaylandı, kaydet', 'Approved on device, save') : terminal ? t('Terminale gönder', 'Send to terminal') : t('Onaylandı, kapat', 'Verified, close')}
                <Kbd sx={{ ml: 1, bgcolor: 'transparent', color: 'inherit', borderColor: 'currentColor', opacity: 0.8 }}>Enter</Kbd>
              </Button>
          </Stack>
        </Box>
      )}
    </Dialog>
  );
}


// Kısa ekranda uyarıların, para üstünün ve yeni satışın birlikte görünmesi gerekir.
const shortScreen = '@media (max-height: 680px)';
const paidWarningSx = {
  textAlign: 'left', fontSize: 16, overflowWrap: 'anywhere',
  [shortScreen]: { px: 1.5, py: 0, fontSize: 15, '& .MuiAlert-message': { py: 0.75 } },
};
function focusWithoutScroll(button: HTMLButtonElement | null) {
  button?.focus({ preventScroll: true });
}

/**
 * Ödeme alındı: fiş no, tutar ve para üstü çok büyük; Enter ile yeni satış.
 * POS-5: bütün ödemeler (yöntem, tutar, bahşiş, alınan), bahşiş toplamı;
 * yetkiye göre "İade" ve "Yeniden aç".
 */
export function PaidScreen({ currency, ticket, onNew, onRefund, onReopen, persistent = true }: { currency?: string; persistent?: boolean; ticket: Ticket | null; onNew(): void; onRefund?(t: Ticket): void; onReopen?(t: Ticket): void }) {
  const ds = useDs();
  const { t } = useLanguage();
  const payments = (ticket?.payments ?? []).filter((p) => paymentStatus(p) === 'SUCCESS');
  const payment = payments[payments.length - 1];
  const change = lastChange(ticket);
  const together = ticket?.paidTogether;
  const changeLabel = fmtMoney(change, currency);
  // 640 px iç genişlikten veya dar ekranda kalan alandan kartın iki kenarını düş.
  const changeSize = `calc((min(100vw - 48px, 640px) - 34px) / ${changeLabel.length * 0.68})`;
  const zero = ticket?.total === 0 && !ticket.paidTotal;
  const tipTotal = ticket?.tipTotal ?? 0;
  return (
    <Dialog open={!!ticket} fullScreen onClose={onNew} aria-labelledby="pos-paid-title" slotProps={{ paper: { sx: { bgcolor: ds.bg } } }}>
      {ticket && (
        <Box sx={{ minHeight: '100%', flexShrink: 0, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', placeItems: 'center', p: 3, textAlign: 'center', [shortScreen]: { p: 1.5 } }}>
          <Stack alignItems="center" sx={{ gap: 1.5, maxWidth: 640, width: '100%', overflowWrap: 'anywhere', [shortScreen]: { gap: 1 } }}>
            <CheckCircleRoundedIcon sx={{ fontSize: 72, color: ds.good, [shortScreen]: { display: 'none' } }} />
            <Typography id="pos-paid-title" variant="h4" component="h1" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, [shortScreen]: { fontSize: 24 } }}>
              {zero
                ? ticket.treatTotal ? t('İkramla kapatıldı', 'Closed as complimentary') : t('Adisyon kapatıldı', 'Ticket closed')
                : t('Ödeme alındı', 'Payment received')}
            </Typography>
            {ticket.queuedClose && (
              <Alert severity="warning" icon={<CloudOffIcon />} role="status" sx={paidWarningSx}>
                <b>{t('Kapandı (kuyrukta).', 'Closed (queued).')}</b>{' '}
                {persistent
                  ? t('Ödeme bu cihazda kayıtlı. Bağlantı gelince sunucuya gönderilecek.', 'Payment saved on this device. It will be sent to the server when the connection returns.')
                  : t('Ödeme yalnızca bellekte. Eşitleme bitene kadar bu sayfayı kapatmayın veya yenilemeyin.', 'Payment is only in memory. Do not close or reload this page until syncing finishes.')}
              </Alert>
            )}
            {ticket.localPrintWarning && (
              <Alert severity="warning" sx={paidWarningSx}>{posPhrase(ticket.localPrintWarning, t)}</Alert>
            )}
            <Typography color="text.secondary" sx={{ fontSize: 18, [shortScreen]: { fontSize: 16 } }}>
              {t('Fiş', 'Ticket')} {ticketLabel(ticket)} · {fmtMoney(ticket.total, currency)}
              {together ? ` + ${together.name} · ${fmtMoney(together.amount, currency)}` : ''}
              {payments.length === 1 && payment ? ` · ${payment.name}` : payments.length > 1 ? ` · ${payments.length} ${t('ödeme', 'payments')}` : ''}
              {(payments.length === 1 || together) && payment?.tendered ? ` · ${t('Alınan', 'Received')} ${payment.foreign ? fmtMoney(payment.foreign.amount, payment.foreign.code) + ' = ' : ''}${fmtMoney(payment.tendered + (together?.amount ?? 0), currency)}` : ''}
              {tipTotal ? ` · ${t('Bahşiş', 'Tip')} ${fmtMoney(tipTotal, currency)}` : ''}
            </Typography>
            {!zero && <Box sx={{ maxWidth: '100%', px: 2, py: 3, [shortScreen]: { py: 1 }, borderRadius: '20px', bgcolor: change > 0 ? ds.goodSoft : ds.surface, border: `1px solid ${ds.line}` }}>
              <Typography sx={{ fontWeight: 700, letterSpacing: '0.08em', color: ds.ink2 }}>{t('PARA ÜSTÜ', 'Change')}</Typography>
              <Typography aria-label={t('Verilecek para üstü', 'Change due')} aria-live="polite" sx={{ ...displayNumberSx, fontSize: { xs: `min(64px, ${changeSize})`, sm: `min(96px, ${changeSize})` }, [shortScreen]: { fontSize: `min(48px, ${changeSize})` }, lineHeight: 1.05, color: change > 0 ? ds.good : ds.ink }}>
                {changeLabel}
              </Typography>
            </Box>}
            {payments.length > 1 && (
              <Box component="ul" aria-label={t('Ödemeler', 'Payments')} sx={{ listStyle: 'none', p: 0, m: 0, width: '100%', maxWidth: 420, textAlign: 'left' }}>
                {payments.map((p) => (
                  <Box component="li" key={p.id} sx={{ display: 'flex', justifyContent: 'space-between', gap: 1, py: 0.5, borderBottom: `1px solid ${ds.line}`, fontVariantNumeric: 'tabular-nums' }}>
                    <span>
                      {p.name}
                      {p.foreign && ' · ' + fmtMoney(p.foreign.amount, p.foreign.code)}
                      {p.splitLabel ? ` · ${p.splitLabel}` : ''}
                      <Box component="span" sx={{ color: ds.ink3, ml: 1, fontSize: 13 }}>
                        {timeOf(p.createdAt)}
                      </Box>
                    </span>
                    <span>
                      {fmtMoney(p.amount, currency)}
                      {p.tip ? ` + ${fmtMoney(p.tip, currency)}` : ''}
                    </span>
                  </Box>
                ))}
              </Box>
            )}
            <Stack direction={{ xs: 'column', sm: 'row' }} useFlexGap spacing={1} sx={{ maxWidth: '100%', flexWrap: 'wrap', justifyContent: 'center' }}>
              <Button variant="contained" size="large" onClick={onNew} ref={focusWithoutScroll} aria-keyshortcuts="Enter" sx={{ minWidth: 'min(260px, 100%)', minHeight: 60, fontSize: 18, fontWeight: 700 }}>
                {t('Yeni satış', 'New sale')}
                <Kbd sx={{ ml: 1.5, bgcolor: 'transparent', color: 'inherit', borderColor: 'currentColor', opacity: 0.8 }}>Enter</Kbd>
              </Button>
              {onRefund && !zero && (
                <Button variant="outlined" color="inherit" size="large" onClick={() => onRefund(ticket)} sx={{ minHeight: 60, borderColor: ds.line2 }}>
                  {t('İade', 'Refund')}
                </Button>
              )}
              {onReopen && (
                <Button variant="outlined" color="inherit" size="large" onClick={() => onReopen(ticket)} sx={{ minHeight: 60, borderColor: ds.line2 }}>
                  {t('Yeniden aç', 'Reopen')}
                </Button>
              )}
            </Stack>
          </Stack>
        </Box>
      )}
    </Dialog>
  );
}
