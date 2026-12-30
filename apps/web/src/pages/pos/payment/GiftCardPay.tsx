import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';
import { useLayoutEffect, useRef, useState } from 'react';
import { ApiError } from '../../../api/client';
import { fmtMoney } from '../../../lib/format';
import { posPhrase } from '../../../lib/posPhrases';
import type { PosApi } from '../posApi';
import { RegisterTextField } from '../RegisterTextField';
import { useLanguage } from '../terminalLanguage';

type Card = Awaited<ReturnType<PosApi['giftLookup']>>['card'];
const normalize = (s: string) => s.replace(/[\s-]/g, '').toUpperCase();

export function GiftCardPay({ api, amount, currency, onClose, onPay, onFatal }: {
  api: Pick<PosApi, 'giftLookup' | 'giftCode'>;
  amount: number;
  currency?: string;
  onClose(): void;
  onPay(number: string, code?: string): Promise<void>;
  onFatal(error: unknown): boolean;
}) {
  const { t } = useLanguage();
  const [number, setNumber] = useState('');
  const [card, setCard] = useState<Card>();
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mounted = useRef(false);
  const lock = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const key = normalize(number);
  const valid = key.length >= 4 && key.length <= 60;
  const usable = card?.state === 'ACTIVE' && card.usable === true && card.validHere === true && card.balance >= amount;
  const ready = usable && (!card.smsRequired || (sent && /^\d{4,8}$/.test(code)));
  const invalid = t('Kart doğrulanamadı. Numarayı kontrol edin.', 'Could not verify the card. Check the number.');

  async function run(action: () => Promise<void>) {
    if (lock.current || !mounted.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      if (mounted.current && !onFatal(e)) {
        setCode('');
        setError(e instanceof ApiError ? posPhrase(e.message, t) : t('Sonuç doğrulanamadı. Tekrar ödeme almadan önce adisyonu kontrol edin.', 'Result unknown. Check the ticket before collecting again.'));
      }
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  function lookup() {
    if (!valid || card) return;
    void run(async () => {
      const result = (await api.giftLookup(key))?.card;
      if (!mounted.current) return;
      if (!result?.id || typeof result.number !== 'string' || normalize(result.number) !== key ||
          !Number.isSafeInteger(result.balance) || result.balance < 0 || typeof result.smsRequired !== 'boolean') {
        setError(invalid);
        return;
      }
      setCard(result);
    });
  }

  return <Dialog open fullWidth maxWidth="xs" onClose={busy ? undefined : onClose} aria-labelledby="gift-title">
    <DialogTitle id="gift-title">{t('Hediye kartı', 'Gift card')} · {fmtMoney(amount, currency)}</DialogTitle>
    <DialogContent dividers>
      <Stack spacing={2} sx={{ '& button': { minHeight: 48 } }}>
        {!card ? <RegisterTextField autoFocus autoComplete="off" label={t('Kartı okutun veya numarayı girin', 'Scan or enter card number')}
          value={number} disabled={busy} onValue={v => { setError(''); setNumber(v); }}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); lookup(); } }} /> : <>
          <Typography>{card.groupName} · •••• {key.slice(-4)}</Typography>
          <Typography variant="h6">{t('Bakiye', 'Balance')} · {fmtMoney(card.balance, currency)}</Typography>
          {!usable ? <Alert severity="warning">{!card.validHere ? t('Bu kart bu şubede geçmiyor.', 'Card not valid at this branch.')
            : !card.usable || card.state !== 'ACTIVE' ? t('Bu kart kullanıma kapalı.', 'Card unavailable.')
            : t('Bakiye yetersiz. Ödeme ekranından daha düşük bir tutar seçin.', 'Insufficient balance. Select a lower payment amount.')}</Alert>
            : <Typography>{t('Ödemeden sonra', 'After payment')} · {fmtMoney(card.balance - amount, currency)}</Typography>}
          {usable && card.smsRequired && <>
            <Button variant="outlined" disabled={busy} onClick={() => void run(async () => {
              setCode(''); setSent(false);
              const reply = await api.giftCode(card.id);
              if (!mounted.current) return;
              if (reply?.sent === true) setSent(true);
              else setError(t('Kod gönderilemedi.', 'Code not sent.'));
            })}>{sent ? t('Kodu yeniden gönder', 'Resend code') : t('SMS kodu gönder', 'Send SMS code')} · ••{card.phoneEnd}</Button>
            {sent && <RegisterTextField label={t('SMS kodu', 'SMS code')} mode="numeric" type="password" autoComplete="off"
              disabled={busy} value={code} onValue={v => { if (/^\d{0,8}$/.test(v)) setCode(v); }} />}
          </>}
          <Button disabled={busy} onClick={() => { setNumber(''); setCard(undefined); setSent(false); setCode(''); setError(''); }}>
            {t('Başka kart okut', 'Scan another card')}
          </Button>
        </>}
        {error && <Alert severity="error">{error}</Alert>}
      </Stack>
    </DialogContent>
    <DialogActions sx={{ '& button': { minHeight: 48 } }}>
      <Button disabled={busy} onClick={onClose}>{t('Vazgeç', 'Cancel')}</Button>
      {card ? <Button variant="contained" disabled={busy || !ready} onClick={() => void run(() => onPay(key, card.smsRequired ? code : undefined))}>
        {fmtMoney(amount, currency)} · {t('Ödemeyi onayla', 'Confirm payment')}
      </Button> : <Button variant="contained" disabled={busy || !valid} onClick={lookup}>{t('Bakiye sorgula', 'Check balance')}</Button>}
    </DialogActions>
  </Dialog>;
}
