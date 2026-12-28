/**
 * Ödeme adımı penceresi ve ödeme sonrası başarı ekranı.
 *
 * POS-5: pencere hem adisyon panelinin hızlı ödemesinde (Nakit → Enter: iki
 * dokunuş) hem ödeme ekranında kullanılır. Nakitte alınan tutar, hızlı
 * tutarlar ve para üstü; alınan, ödenecekten azsa kısmi ödeme olur ve
 * "kalan X kalacak" söylenir. Diğer yöntemlerde onay ("Onaylandı, kapat" ya
 * da "Terminale gönder"); bahşiş varsa çekilecek tutar ayrıca yazılır.
 */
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
import type { CashRoom } from './payment/cashRoom';
import { amountText, cashChange, exceededTipLimit, tipAllowed, lastChange, isExternalCard, isTerminalMethod, MODE_LABEL, partialCash, paymentStatus, payErrorText, usesCashStep } from './payment/paymentModel';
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
  tip: number;
  /** §24: "Başka kasada ödeme alınıyor olabilir" uyarısına rağmen kasiyer ödemeyi alır. */
  force?: boolean;
}

export function PaymentDialog({
  cashRoom,
  tipsEnabled = false,
  step,
  warning,
  checking = false,
  attempted = false,
  onRestart,
  restartLabel = 'Güncel tutarla devam et',
  onClose,
  onConfirm,
  // Eski çağrı biçimi (POS-1): yöntem + toplam.
  method: legacyMethod,
  total: legacyTotal,
}: {
  cashRoom?: CashRoom;
  tipsEnabled?: boolean;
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
  const { t } = useLanguage();
  const s: PayStep | null = step ?? (legacyMethod ? { method: legacyMethod, amount: legacyTotal ?? 0, mode: 'FULL', remaining: legacyTotal ?? 0, tip: 0 } : null);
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
  const tendered = pasteRejected ? null : text.trim() ? parseMoneyInput(text) : need;
  const invalid = cash && tendered === null;
  const { change: offeredChange, short } = cash && tendered !== null ? cashChange(tendered, due, tip) : { change: 0, short: 0 };
  const offerTip = cash && method && !tip && !s?.offline && offeredChange > 0 &&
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
  const consentKey = excess?.mode === 'WARN' ? JSON.stringify([key, amount, excess.limit, excess.remaining]) : null;
  const [accepted, setAccepted] = useState<string | null>(null);
  useEffect(() => { setAccepted(null); }, [consentKey]);
  const limitOk = excess?.mode !== 'BLOCK' && (!consentKey || accepted === consentKey);
  const canPay = (!requireNote || !!note.trim()) && !reviewChange && limitOk && !warning && !submitting && !invalid && !blockedShort && !!s && (tendered ?? 0) > 0;
  const terminal = !!method && isTerminalMethod(method);
  const external = !!method && isExternalCard(method);

  async function submit(e?: FormEvent, force = false) {
    e?.preventDefault();
    if (!canPay || checking || !s || submitLock.current) return;
    submitLock.current = true;
    setSubmitting(true);
    setError(null);
    try {
      const f = { ...(force ? { force: true } : {}), ...(wantsNote && note.trim() ? { note: note.trim() } : {}) };
      if (partial) await onConfirm({ amount: partial.amount, mode: 'AMOUNT', tendered: partial.amount, tip: 0, ...f });
      else await onConfirm({ amount: s.amount, mode: s.mode, tip: selectedTip, ...(cash ? { tendered: tendered ?? need } : {}), ...f });
    } catch (err) {
      setError(err);
    } finally {
      // Cancelling manager approval resolves without closing this dialog.
      submitLock.current = false;
      setSubmitting(false);
    }
  }

  const reservedLabel = attempted ? t('Kapat, ödemeyi kontrol et', 'Close and check payment') : t('Çekim yapılmadı', 'Card not charged');
  if (warning && method) {
    return (
      <Dialog open onClose={s?.reserved ? undefined : onClose} fullWidth maxWidth="xs" aria-labelledby="pos-pay-changed">
        <DialogTitle id="pos-pay-changed">{method.name} ile ödeme</DialogTitle>
        <DialogContent>
          <Alert severity="warning">{warning}</Alert>
          {onRestart && <Button onClick={onRestart} fullWidth sx={{ mt: 2, minHeight: 52 }} variant="outlined">{restartLabel}</Button>}
          <Button onClick={onClose} fullWidth sx={{ mt: 2, minHeight: 52 }} variant="contained">{s?.reserved ? reservedLabel : 'Vazgeç'}</Button>
        </DialogContent>
      </Dialog>
    );
  }

  const kindText = method ? `${PAYMENT_KIND_LABEL[method.kind] ?? method.kind}${method.provider ? ` · ${method.provider}` : ''}` : '';
  return (
    <Dialog
      open={!!s}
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
            {method.name} ile ödeme
          </DialogTitle>
          <DialogContent>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              {kindText}
              {s.mode !== 'FULL' ? ` · ${MODE_LABEL[s.mode]} ödeme` : ''}
              {s.label ? ` · ${s.label}` : ''}
            </Typography>
            {excess && (
              <Alert severity={excess.mode === 'BLOCK' ? 'error' : 'warning'} sx={{ mb: 2 }}>
                {t('Bu adisyonda nakit sınırı aşılıyor.', 'This ticket exceeds the cash limit.')}
                {' '}{t('Sınır', 'Limit')} {fmtMoney(excess.limit)} · {t('Kalan', 'Remaining')} {fmtMoney(excess.remaining)}
                {excess.mode === 'BLOCK' && cash && !s.fullPaymentOnly && !tip && !warning && !s.ticket?.split && partialCash(excess.remaining, due, s.remaining, s.mode) && (
                  <Button type="button" disabled={submitting} variant="outlined" color="inherit"
                    sx={{ display: 'flex', minHeight: 48, mt: 1 }}
                    onClick={() => changeCash(amountText(excess.remaining))}>
                    {t('Nakit sınırını kullan', 'Use cash limit')} · {fmtMoney(excess.remaining)}
                  </Button>
                )}
                {excess.mode === 'INFO' && <div>{t('Bağlantı gelince aşım kaydedilir.', 'The excess will be recorded when reconnected.')}</div>}
                {consentKey && <FormControlLabel sx={{ display: 'flex' }}
                  control={<Checkbox checked={accepted === consentKey} disabled={submitting}
                    onChange={(_, checked) => setAccepted(checked ? consentKey : null)} />}
                  label={t('Sınırı aşarak devam et', 'Continue above the limit') + ' · ' + fmtMoney(amount)} />}
              </Alert>
            )}
            {wantsNote && <PaymentNote method={requireNote ? { ...method, noteMode: 'REQUIRED' } : method} value={note} onChange={setNote} disabled={submitting}/>}
            {(method.askConfirm || (s.confirm && !cash && !s.offline)) && (
              <Typography sx={{ fontWeight: 600, mb: 1 }} role="alert">
                Emin misiniz? Bu ödeme kayda geçer.
              </Typography>
            )}
            {s.offline && (
              <Alert severity="warning" icon={<CloudOffIcon />} sx={{ mb: 2 }} role="status">
                {s.matchLater
                  ? 'Çevrimdışı: kartı bağımsız POS cihazından çekin. Ödeme "sonra eşle" olarak bu cihazda kuyruğa yazılır; yönetici panelde cihaz raporuyla eşler.'
                  : 'Çevrimdışı: ödeme bu cihazda kuyruğa yazılır, bağlantı gelince sunucuya gönderilir. Para üstünü şimdi verin.'}
              </Alert>
            )}
            <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ mb: tip ? 0.5 : 2 }}>
              <Typography color="text.secondary">Ödenecek</Typography>
              <Typography sx={{ ...displayNumberSx, fontSize: 34 }} aria-label="Ödenecek tutar">
                {fmtMoney(due)}
              </Typography>
            </Stack>
            {tip > 0 && (
              <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ mb: 2 }}>
                <Typography color="text.secondary">+ Bahşiş</Typography>
                <Typography sx={{ ...displayNumberSx, fontSize: 20 }} aria-label="Bahşiş">
                  {fmtMoney(tip)}
                </Typography>
              </Stack>
            )}

            {cash ? (
              <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: 'minmax(0,1fr) 216px' }, alignItems: 'start' }}>
                <Box>
                  <TextField data-pos-decimal=""
                    label="Alınan nakit"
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
                    placeholder={fmtMoney(need).replace('₺', '')}
                    error={invalid || blockedShort}
                    helperText={
                      invalid
                        ? 'Tutarı rakamla yazın (ör. 200 ya da 152,50).'
                        : blockedShort
                          ? `Eksik: ${fmtMoney(short)}`
                          : partial
                            ? `Kısmi ödeme: ${fmtMoney(partial.amount)} alınır.`
                            : 'Boş bırakılırsa tam tutar alınmış sayılır.'
                    }
                    slotProps={{
                      htmlInput: { inputMode: noSystemKeyboard ? 'none' : 'decimal', style: { fontSize: 24, fontWeight: 600, height: 40 } },
                      input: { startAdornment: <Box sx={{ mr: 1, color: ds.ink3, fontSize: 22 }}>₺</Box> },
                    }}
                  />
                  <Box role="group" aria-label="Hızlı tutarlar" sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(76px, 1fr))', gap: 1, mt: 1.5 }}>
                    {cashButtons(need).map((v) => (
                      <Button
                        key={v}
                        variant={tendered === v && text.trim() ? 'contained' : 'outlined'}
                        color="inherit"
                        onClick={() => {
                          changeCash(String(v / 100).replace('.', ','));
                          confirmRef.current?.focus();
                        }}
                        aria-label={v === need ? `Tam tutar ${fmtMoney(v)}` : `${fmtMoney(v)} alındı`}
                        sx={{ minHeight: 52, px: 0.5, fontWeight: 700, borderColor: ds.line2, fontVariantNumeric: 'tabular-nums' }}
                      >
                        {v === need ? ([10_000, 15_000, 20_000].includes(v) ? 'Tam · ' + fmtMoney(v).replace(',00', '') : 'Tam') : fmtMoney(v).replace(',00', '')}
                      </Button>
                    ))}
                  </Box>
                  {partial ? (
                    <Alert severity="warning" sx={{ mt: 2.5, fontSize: 16 }} role="status" aria-live="polite">
                      Alınan tutar eksik: <b>{fmtMoney(partial.amount)}</b> ödenir, <b>kalan {fmtMoney(partial.leftAfter)} kalacak</b>.
                    </Alert>
                  ) : (
                    <Box sx={{ mt: 2.5, p: 2, borderRadius: '12px', bgcolor: change > 0 ? ds.goodSoft : ds.surface2, border: `1px solid ${ds.line}` }}>
                      <Typography variant="body2" sx={{ color: ds.ink2, fontWeight: 600 }}>
                        Para üstü
                      </Typography>
                      <Typography aria-label="Para üstü" aria-live="polite" sx={{ ...displayNumberSx, fontSize: 48, lineHeight: 1.1, color: change > 0 ? ds.good : ds.ink }}>
                        {invalid || short ? '—' : fmtMoney(change)}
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
                          label={t('Üstü kalsın', 'Keep the change') + ' · ' + fmtMoney(offeredChange) + ' ' + t('Bahşiş', 'Tip')} />
                      )}
                    </Box>
                  )}
                </Box>
                <Numpad label="Alınan nakit tuş takımı" onKey={(k) => {
                  setChangeChoice('return');
                  if (pasteRejected) changeCash(applyKey('', k, 9));
                  else setText((v) => applyKey(v, k, 9));
                }} />
              </Box>
            ) : (
              <Alert severity="info" icon={false}>
                {method.kind === 'CASH'
                  ? t('Nakit tutarı', 'Cash amount') + ' · ' + fmtMoney(need)
                  : s.recordedOffline
                    ? `Kartı yeniden çekmeyin. Cihazda ${fmtMoney(need)} tutarındaki önceki işlemi doğrulayın. Yalnızca onaylanmış işlemi eşleme için kaydedin.`
                  : s.matchLater
                    ? `Çekilecek: ${fmtMoney(need)}. Bağımsız kart cihazından çekin; cihaz onayladıktan sonra onaylayın.`
                    : external
                    ? `Bağlı ödeme cihazı yok. Bu kasa karttan para çekmez. Ayrı cihazda ${fmtMoney(need)} tutarı onaylandıysa işlemi kaydedin.`
                    : terminal
                    ? `Çekilecek: ${fmtMoney(need)}${tip ? ` (${fmtMoney(due)} + bahşiş ${fmtMoney(tip)})` : ''}. Tutar terminale gönderilir; müşteri kartını cihaza okutur.`
                    : `Çekilecek: ${fmtMoney(need)}${tip ? ` (${fmtMoney(due)} + bahşiş ${fmtMoney(tip)})` : ''}. ${method.kind === 'MEAL_CARD' ? 'Yemek kartı' : 'Kart'} cihazından çekin; cihaz onayladıktan sonra onaylayın.`}
              </Alert>
            )}

            {!!error && s.mode !== 'SPLIT' && (error as { code?: string }).code === 'POS_HUB_PAY_BUSY' ? (
              // §24: bilgi, engel değil: kasiyer önce öteki kasaya sorar, gerekirse yine de alır.
              <Alert
                severity="warning"
                sx={{ mt: 2 }}
                action={
                  <Button color="inherit" disabled={!canPay} sx={{ minHeight: 48 }} onClick={() => void submit(undefined, true)}>
                    Yine de al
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
              <Button onClick={onClose} disabled={submitting} sx={{ flex: 1, minHeight: 52 }} aria-keyshortcuts="Escape">
                {s?.reserved ? reservedLabel : <>Vazgeç <Kbd sx={{ ml: 1 }}>Esc</Kbd></>}
              </Button>
              <Button
                ref={confirmRef}
                type="submit"
                variant="contained"
                color={partial ? 'warning' : 'primary'}
                disabled={!canPay}
                aria-disabled={checking || undefined}
                sx={{ flex: 2, ...(checking ? { opacity: 0.6 } : {}), minHeight: 52, fontSize: 16, fontWeight: 700 }}
                aria-keyshortcuts="Enter"
                autoFocus={!cash}
              >
                {submitting ? 'Ödeme alınıyor…' : checking ? t('Adisyon kontrol ediliyor…', 'Checking the ticket…') : partial ? `${fmtMoney(partial.amount)} al, kalanı bırak` : cash ? (s.offline ? 'Ödemeyi al (kuyruğa)' : offerTip && keepChange
                    ? 'Ödemeyi al · ' + t('Bahşiş', 'Tip') + ' ' + fmtMoney(selectedTip)
                    : 'Ödemeyi al') : s.recordedOffline ? 'Cihaz kaydını doğruladım, kaydet' : s.matchLater ? 'Kart çekildi, sonra eşle' : external ? 'Cihazda onaylandı, kaydet' : terminal ? 'Terminale gönder' : 'Onaylandı, kapat'}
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
export function PaidScreen({ ticket, onNew, onRefund, onReopen, persistent = true }: { persistent?: boolean; ticket: Ticket | null; onNew(): void; onRefund?(t: Ticket): void; onReopen?(t: Ticket): void }) {
  const ds = useDs();
  const payments = (ticket?.payments ?? []).filter((p) => paymentStatus(p) === 'SUCCESS');
  const payment = payments[payments.length - 1];
  const change = lastChange(ticket);
  const changeLabel = fmtMoney(change);
  // 640 px iç genişlikten veya dar ekranda kalan alandan kartın iki kenarını düş.
  const changeSize = `calc((min(100vw - 48px, 640px) - 34px) / ${changeLabel.length * 0.68})`;
  const zero = ticket?.total === 0 && !ticket.paidTotal;
  const tipTotal = ticket?.tipTotal ?? 0;
  return (
    <Dialog open={!!ticket} fullScreen onClose={onNew} aria-labelledby="pos-paid-title" slotProps={{ paper: { sx: { bgcolor: ds.bg } } }}>
      {ticket && (
        <Box sx={{ minHeight: '100%', flexShrink: 0, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', placeItems: 'center', p: 3, textAlign: 'center', [shortScreen]: { p: 1.5 } }}>
          <Stack alignItems="center" sx={{ gap: 1.5, maxWidth: 640, width: '100%', [shortScreen]: { gap: 1 } }}>
            <CheckCircleRoundedIcon sx={{ fontSize: 72, color: ds.good, [shortScreen]: { display: 'none' } }} />
            <Typography id="pos-paid-title" variant="h4" component="h1" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, [shortScreen]: { fontSize: 24 } }}>
              {zero ? (ticket.treatTotal ? 'İkramla kapatıldı' : 'Adisyon kapatıldı') : 'Ödeme alındı'}
            </Typography>
            {ticket.queuedClose && (
              <Alert severity="warning" icon={<CloudOffIcon />} role="status" sx={paidWarningSx}>
                <b>Kapandı (kuyrukta).</b> {persistent ? 'Ödeme bu cihazda kayıtlı. Bağlantı gelince sunucuya gönderilecek.' : 'Ödeme yalnızca bellekte. Eşitleme bitene kadar bu sayfayı kapatmayın veya yenilemeyin.'}
              </Alert>
            )}
            {ticket.localPrintWarning && (
              <Alert severity="warning" sx={paidWarningSx}>{ticket.localPrintWarning}</Alert>
            )}
            <Typography color="text.secondary" sx={{ fontSize: 18, [shortScreen]: { fontSize: 16 } }}>
              Fiş {ticketLabel(ticket)} · {fmtMoney(ticket.total)}
              {payments.length === 1 && payment ? ` · ${payment.name}` : payments.length > 1 ? ` · ${payments.length} ödeme` : ''}
              {payments.length === 1 && payment?.tendered ? ` · Alınan ${fmtMoney(payment.tendered)}` : ''}
              {tipTotal ? ` · Bahşiş ${fmtMoney(tipTotal)}` : ''}
            </Typography>
            {!zero && <Box sx={{ maxWidth: '100%', px: 2, py: 3, [shortScreen]: { py: 1 }, borderRadius: '20px', bgcolor: change > 0 ? ds.goodSoft : ds.surface, border: `1px solid ${ds.line}` }}>
              <Typography sx={{ fontWeight: 700, letterSpacing: '0.08em', color: ds.ink2 }}>PARA ÜSTÜ</Typography>
              <Typography aria-label="Verilecek para üstü" aria-live="polite" sx={{ ...displayNumberSx, fontSize: { xs: `min(64px, ${changeSize})`, sm: `min(96px, ${changeSize})` }, [shortScreen]: { fontSize: `min(48px, ${changeSize})` }, lineHeight: 1.05, color: change > 0 ? ds.good : ds.ink }}>
                {changeLabel}
              </Typography>
            </Box>}
            {payments.length > 1 && (
              <Box component="ul" aria-label="Ödemeler" sx={{ listStyle: 'none', p: 0, m: 0, width: '100%', maxWidth: 420, textAlign: 'left' }}>
                {payments.map((p) => (
                  <Box component="li" key={p.id} sx={{ display: 'flex', justifyContent: 'space-between', gap: 1, py: 0.5, borderBottom: `1px solid ${ds.line}`, fontVariantNumeric: 'tabular-nums' }}>
                    <span>
                      {p.name}
                      {p.splitLabel ? ` · ${p.splitLabel}` : ''}
                      <Box component="span" sx={{ color: ds.ink3, ml: 1, fontSize: 13 }}>
                        {timeOf(p.createdAt)}
                      </Box>
                    </span>
                    <span>
                      {fmtMoney(p.amount)}
                      {p.tip ? ` + ${fmtMoney(p.tip)}` : ''}
                    </span>
                  </Box>
                ))}
              </Box>
            )}
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
              <Button variant="contained" size="large" onClick={onNew} ref={focusWithoutScroll} aria-keyshortcuts="Enter" sx={{ minWidth: 260, minHeight: 60, fontSize: 18, fontWeight: 700 }}>
                Yeni satış
                <Kbd sx={{ ml: 1.5, bgcolor: 'transparent', color: 'inherit', borderColor: 'currentColor', opacity: 0.8 }}>Enter</Kbd>
              </Button>
              {onRefund && !zero && (
                <Button variant="outlined" color="inherit" size="large" onClick={() => onRefund(ticket)} sx={{ minHeight: 60, borderColor: ds.line2 }}>
                  İade
                </Button>
              )}
              {onReopen && (
                <Button variant="outlined" color="inherit" size="large" onClick={() => onReopen(ticket)} sx={{ minHeight: 60, borderColor: ds.line2 }}>
                  Yeniden aç
                </Button>
              )}
            </Stack>
          </Stack>
        </Box>
      )}
    </Dialog>
  );
}
