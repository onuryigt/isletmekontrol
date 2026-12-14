/** Ödeme penceresi ve ödeme sonrası başarı ekranı. */
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import { Alert, Box, Button, Dialog, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';
import { type FormEvent, useEffect, useRef, useState } from 'react';

import { errorText } from '../../components/common';
import { useDs } from '../../design/ds';
import { FONT_DISPLAY } from '../../design/tokens';
import { fmtMoney } from '../../lib/format';
import { cashSuggestions, PAYMENT_KIND_LABEL, type SalePackage, type Ticket, usesChangeCalculator } from '../../lib/pos';
import { parseMoneyInput } from './ticketModel';
import { displayNumberSx, Kbd } from './ui';
import { useSystemKeyboardHidden } from './OnScreenKeyboard';
import { applyKey, Numpad } from './QuantityDialogs';

type Method = SalePackage['paymentMethods'][number];

export function PaymentDialog({
  method,
  total,
  onClose,
  onConfirm,
}: {
  method: Method | null;
  total: number;
  onClose(): void;
  /** Ödemeyi gönderir; hata dönerse pencere açık kalır ve hata gösterilir. */
  onConfirm(tendered: number | undefined): Promise<void>;
}) {
  const ds = useDs();
  const [text, setText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  // Para üstü adımı yalnız nakitte ve yöntemin "Para üstü hesaplayıcı" bayrağı açıksa (POS-1b).
  const cash = !!method && usesChangeCalculator(method);
  // A·S-13: nakitte ekran tuş takımı; dokunmatik kasada sistem klavyesi açılmaz.
  const noSystemKeyboard = useSystemKeyboardHidden();

  useEffect(() => {
    setText('');
    setError(null);
    setSubmitting(false);
  }, [method?.id]);

  const parsed = parseMoneyInput(text);
  const tendered = text.trim() ? parsed : total;
  const invalid = cash && text.trim() !== '' && parsed === null;
  const short = cash && tendered !== null && tendered < total;
  const change = cash && tendered !== null && tendered >= total ? tendered - total : 0;
  const canPay = !submitting && !invalid && !short;

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (!canPay || !method) return;
    setSubmitting(true);
    setError(null);
    try {
      await onConfirm(cash ? (tendered ?? total) : undefined);
    } catch (err) {
      setError(err);
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={!!method} onClose={submitting ? undefined : onClose} fullWidth maxWidth={cash ? 'sm' : 'xs'} aria-labelledby="pos-pay-title">
      {method && (
        <Box component="form" onSubmit={submit} noValidate>
          <DialogTitle id="pos-pay-title" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, pb: 0.5 }}>
            {method.name} ile ödeme
          </DialogTitle>
          <DialogContent>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              {PAYMENT_KIND_LABEL[method.kind]}
            </Typography>
            <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ mb: 2 }}>
              <Typography color="text.secondary">Ödenecek</Typography>
              <Typography sx={{ ...displayNumberSx, fontSize: 34 }} aria-label="Ödenecek tutar">
                {fmtMoney(total)}
              </Typography>
            </Stack>

            {cash ? (
              <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: 'minmax(0,1fr) 216px' }, alignItems: 'start' }}>
              <Box>
                <TextField
                  label="Alınan nakit"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  autoFocus
                  fullWidth
                  autoComplete="off"
                  placeholder={fmtMoney(total).replace('₺', '')}
                  error={invalid || short}
                  helperText={invalid ? 'Tutarı rakamla yazın (ör. 200 ya da 152,50).' : short ? `Eksik: ${fmtMoney(total - (tendered ?? 0))}` : 'Boş bırakılırsa tam tutar alınmış sayılır.'}
                  slotProps={{
                    htmlInput: { inputMode: noSystemKeyboard ? 'none' : 'decimal', style: { fontSize: 24, fontWeight: 600, height: 40 } },
                    input: { startAdornment: <Box sx={{ mr: 1, color: ds.ink3, fontSize: 22 }}>₺</Box> },
                  }}
                />
                <Box role="group" aria-label="Hızlı tutarlar" sx={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 1, mt: 1.5 }}>
                  {cashSuggestions(total).map((v) => (
                    <Button
                      key={v}
                      variant={tendered === v && text.trim() ? 'contained' : 'outlined'}
                      color="inherit"
                      onClick={() => {
                        setText(String(v / 100).replace('.', ','));
                        confirmRef.current?.focus();
                      }}
                      aria-label={v === total ? `Tam tutar ${fmtMoney(v)}` : `${fmtMoney(v)} alındı`}
                      sx={{ minHeight: 52, px: 0.5, fontWeight: 700, borderColor: ds.line2, fontVariantNumeric: 'tabular-nums' }}
                    >
                      {v === total ? 'Tam' : fmtMoney(v).replace(',00', '')}
                    </Button>
                  ))}
                </Box>
                <Box sx={{ mt: 2.5, p: 2, borderRadius: '12px', bgcolor: change > 0 ? ds.goodSoft : ds.surface2, border: `1px solid ${ds.line}` }}>
                  <Typography variant="body2" sx={{ color: ds.ink2, fontWeight: 600 }}>
                    Para üstü
                  </Typography>
                  <Typography aria-label="Para üstü" aria-live="polite" sx={{ ...displayNumberSx, fontSize: 48, lineHeight: 1.1, color: change > 0 ? ds.good : ds.ink }}>
                    {short ? '—' : fmtMoney(change)}
                  </Typography>
                </Box>
              </Box>
              <Numpad label="Alınan nakit tuş takımı" onKey={(k) => setText((t) => applyKey(t, k, 9))} />
              </Box>
            ) : (
              <Alert severity="info" icon={false}>
                {method.kind === 'CASH'
                  ? `${fmtMoney(total)} tutarını nakit alın.`
                  : `${fmtMoney(total)} tutarını ${method.kind === 'MEAL_CARD' ? 'yemek kartı' : 'kart'} cihazından çekin. Cihaz onayladıktan sonra adisyonu kapatın.`}
              </Alert>
            )}

            {!!error && (
              <Alert severity="error" sx={{ mt: 2 }}>
                {errorText(error)}
              </Alert>
            )}

            <Stack direction="row" spacing={1} sx={{ mt: 3 }}>
              <Button onClick={onClose} disabled={submitting} sx={{ flex: 1, minHeight: 52 }} aria-keyshortcuts="Escape">
                Vazgeç <Kbd sx={{ ml: 1 }}>Esc</Kbd>
              </Button>
              <Button
                ref={confirmRef}
                type="submit"
                variant="contained"
                disabled={!canPay}
                sx={{ flex: 2, minHeight: 52, fontSize: 16, fontWeight: 700 }}
                aria-keyshortcuts="Enter"
                autoFocus={!cash}
              >
                {submitting ? 'Ödeme alınıyor…' : cash ? 'Ödemeyi al' : 'Onaylandı, kapat'}
                <Kbd sx={{ ml: 1, bgcolor: 'transparent', color: 'inherit', borderColor: 'currentColor', opacity: 0.8 }}>Enter</Kbd>
              </Button>
            </Stack>
          </DialogContent>
        </Box>
      )}
    </Dialog>
  );
}

/** Ödeme alındı: fiş no, tutar ve para üstü çok büyük; Enter ile yeni satış. */
export function PaidScreen({ ticket, onNew }: { ticket: Ticket | null; onNew(): void }) {
  const ds = useDs();
  const payment = ticket?.payments[ticket.payments.length - 1];
  const change = ticket?.changeGiven ?? 0;
  return (
    <Dialog open={!!ticket} fullScreen onClose={onNew} aria-labelledby="pos-paid-title" slotProps={{ paper: { sx: { bgcolor: ds.bg } } }}>
      {ticket && (
        <Box sx={{ minHeight: '100%', display: 'grid', placeItems: 'center', p: 3, textAlign: 'center' }}>
          <Stack alignItems="center" spacing={1.5} sx={{ maxWidth: 640 }}>
            <CheckCircleRoundedIcon sx={{ fontSize: 72, color: ds.good }} />
            <Typography id="pos-paid-title" variant="h4" component="h1" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700 }}>
              Ödeme alındı
            </Typography>
            <Typography color="text.secondary" sx={{ fontSize: 18 }}>
              Fiş #{ticket.number} · {fmtMoney(ticket.total)}
              {payment ? ` · ${payment.name}` : ''}
              {payment?.tendered ? ` · Alınan ${fmtMoney(payment.tendered)}` : ''}
            </Typography>
            <Box sx={{ mt: 2, px: { xs: 3, sm: 6 }, py: 3, borderRadius: '20px', bgcolor: change > 0 ? ds.goodSoft : ds.surface, border: `1px solid ${ds.line}` }}>
              <Typography sx={{ fontWeight: 700, letterSpacing: '0.08em', color: ds.ink2 }}>PARA ÜSTÜ</Typography>
              <Typography aria-label="Verilecek para üstü" sx={{ ...displayNumberSx, fontSize: { xs: 64, sm: 96 }, lineHeight: 1.05, color: change > 0 ? ds.good : ds.ink }}>
                {fmtMoney(change)}
              </Typography>
            </Box>
            <Button variant="contained" size="large" onClick={onNew} autoFocus aria-keyshortcuts="Enter" sx={{ mt: 3, minWidth: 260, minHeight: 60, fontSize: 18, fontWeight: 700 }}>
              Yeni satış
              <Kbd sx={{ ml: 1.5, bgcolor: 'transparent', color: 'inherit', borderColor: 'currentColor', opacity: 0.8 }}>Enter</Kbd>
            </Button>
          </Stack>
        </Box>
      )}
    </Dialog>
  );
}
