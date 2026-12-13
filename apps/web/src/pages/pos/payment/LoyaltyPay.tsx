/**
 * Sadakat puanıyla ödeme: adisyondaki müşteri, kullanılabilir puan (biliniyorsa),
 * tutar ve gerekiyorsa SMS kodu. Puan yetmezse ya da kod gerekirse sunucunun
 * mesajı pencerede kalır (LOYALTY_NOT_ENOUGH, LOYALTY_NO_MEMBER…).
 */
import { Alert, Button, Dialog, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';
import { useId, useState } from 'react';

import { FONT_DISPLAY } from '../../../design/tokens';
import { fmtMoney } from '../../../lib/format';
import { errorCode } from '../../../lib/posTicketOps';
import { amountText, parseAmount, payErrorText } from './paymentModel';

export function LoyaltyPay({
  customer,
  amount,
  available,
  onPay,
  onClose,
}: {
  customer: string | null;
  /** Önerilen tutar (kalan ya da seçilen). */
  amount: number;
  /** Kullanılabilir puanın para karşılığı (kuruş); bilinmiyorsa null. */
  available?: number | null;
  onPay(v: { amount: number; loyaltyCode?: string }): Promise<void>;
  onClose(): void;
}) {
  const titleId = useId();
  const initial = typeof available === 'number' ? Math.min(amount, available) : amount;
  const [text, setText] = useState(amountText(initial));
  const [code, setCode] = useState('');
  const [needCode, setNeedCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const value = parseAmount(text);
  const over = value !== null && value > amount;
  const ok = value !== null && value > 0 && !over && (!needCode || code.trim().length >= 4);

  const submit = async () => {
    if (!ok || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onPay({ amount: value!, ...(code.trim() ? { loyaltyCode: code.trim() } : {}) });
    } catch (err) {
      const c = errorCode(err) ?? '';
      if (/CODE/.test(c)) setNeedCode(true);
      setError(payErrorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={busy ? undefined : onClose} aria-labelledby={titleId} fullWidth maxWidth="xs">
      <DialogTitle id={titleId} sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700 }}>
        Sadakat puanıyla öde
      </DialogTitle>
      <DialogContent>
        <Typography color="text.secondary" sx={{ mb: 1 }}>
          Müşteri: <b>{customer ?? '—'}</b>
          {typeof available === 'number' ? ` · kullanılabilir ${fmtMoney(available)}` : ''}
        </Typography>
        <Stack spacing={1.5} component="form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <TextField
            label="Puanla ödenecek tutar"
            value={text}
            onChange={(e) => setText(e.target.value)}
            autoFocus
            error={over || (text !== '' && value === null)}
            helperText={over ? `Kalan tutardan (${fmtMoney(amount)}) fazla olamaz.` : 'Puan sunucuda doğrulanır; programa göre tutar düzeltilebilir.'}
            slotProps={{ htmlInput: { inputMode: 'decimal' } }}
          />
          <TextField
            label={needCode ? 'SMS doğrulama kodu (zorunlu)' : 'SMS doğrulama kodu (gerekirse)'}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 8))}
            slotProps={{ htmlInput: { inputMode: 'numeric', autoComplete: 'one-time-code' } }}
          />
          {error && <Alert severity="error">{error}</Alert>}
          <Stack direction="row" spacing={1}>
            <Button onClick={onClose} disabled={busy} sx={{ flex: 1, minHeight: 52 }}>
              Vazgeç
            </Button>
            <Button type="submit" variant="contained" disabled={!ok || busy} sx={{ flex: 2, minHeight: 52, fontWeight: 700 }}>
              {busy ? 'Gönderiliyor…' : `${value ? fmtMoney(value) : ''} puanla öde`}
            </Button>
          </Stack>
        </Stack>
      </DialogContent>
    </Dialog>
  );
}
