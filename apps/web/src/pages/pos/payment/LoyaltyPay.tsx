/**
 * Sadakat puanıyla ödeme: adisyondaki müşteri, kullanılabilir puan (biliniyorsa),
 * tutar ve gerekiyorsa SMS kodu. Puan yetmezse ya da kod gerekirse sunucunun
 * mesajı pencerede kalır (LOYALTY_NOT_ENOUGH, LOYALTY_NO_MEMBER…).
 */
import { RegisterTextField } from '../RegisterTextField';
import { Alert, Button, Dialog, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';
import { useEffect, useId, useRef, useState } from 'react';

import { FONT_DISPLAY } from '../../../design/tokens';
import { fmtMoney } from '../../../lib/format';
import { errorCode } from '../../../lib/posTicketOps';
import { useCloseGuard } from '../drawer/useCloseGuard';
import { useSteadyText } from '../terminalLanguage';
import { amountText, parseAmount, payErrorText } from './paymentModel';

interface Quote {
  ticketId: string;
  remaining: number;
  tier?: { name: string; next: string | null; left: number };
  /** İşletmenin kendi yazdığı kademe; dolu olduğunda `tier` gelmez. `left`: üst kademeye kalan harcama (kuruş). */
  memberTier?: { name: string; next: { name: string; left: number } | null } | null;
  reserved?: number;
  rewards?: { lineId: string; name: string; amount: number; cost: number }[];
  program?: { type?: string; name?: string } | null;
  member?: { name?: string; balance?: number } | null;
  verification?: 'CARD' | 'SMS_OR_STAFF' | null;
  canPay: boolean;
  reason?: string | null;
  suggestedAmount?: number;
}

type Reward = NonNullable<Quote['rewards']>[number];

function eligible(r: Reward, quote: Quote, limit: number, selected?: string[]) {
  return (!selected || selected.includes(r.lineId)) && r.cost <= (quote.member?.balance ?? 0) && r.amount <= limit;
}

function validQuote(q: unknown, ticketId: string): q is Quote {
  if (!q || typeof q !== 'object') return false;
  const v = q as Quote;
  if (!ticketId || v.ticketId !== ticketId || typeof v.canPay !== 'boolean' ||
    !Number.isSafeInteger(v.remaining) || v.remaining < 0) return false;
  if (v.canPay && (!v.program?.type || !v.member || !Number.isSafeInteger(v.member.balance))) return false;
  return v.rewards === undefined || (Array.isArray(v.rewards) && v.rewards.every(r =>
    !!r?.lineId && Number.isSafeInteger(r.amount) && r.amount > 0 && Number.isSafeInteger(r.cost) && r.cost > 0));
}

export function LoyaltyPay({
  ticketId,
  selectedLineIds,
  customer,
  amount,
  available,
  loadQuote,
  onPay,
  onClose,
}: {
  ticketId: string;
  selectedLineIds?: string[];
  customer: string | null;
  /** Önerilen tutar (kalan ya da seçilen). */
  amount: number;
  /** Kullanılabilir puanın para karşılığı (kuruş); bilinmiyorsa null. */
  available?: number | null;
  /** GET /pos/tickets/:id/loyalty: üye, program, önerilen tutar, doğrulama. */
  loadQuote(): Promise<unknown>;
  onPay(v: { lineId?: string; amount: number; loyaltyCode?: string }): Promise<void>;
  onClose(): void;
}) {
  const tr = useSteadyText();
  const titleId = useId();
  // Açan düğmeye çift dokununca ikincisi pencerenin dışına denk gelir.
  const guard = useCloseGuard(true);
  const initial = typeof available === 'number' ? Math.min(amount, available) : amount;
  const [lineId, setLineId] = useState('');
  const [text, setText] = useState(amountText(initial));
  const [code, setCode] = useState('');
  const [needCode, setNeedCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  // Pencere açılırken bir kez okunur (üst bileşenin her çiziminde yeniden değil).
  const loadRef = useRef(loadQuote);
  const edited = useRef(false);
  const initialScope = useRef({ amount, ticketId, selectedLineIds });
  useEffect(() => {
    const load = loadRef.current;
    let live = true;
    const { amount, ticketId, selectedLineIds } = initialScope.current;
    const failed = () => { if (live) setError(tr('Sadakat bilgisi alınamadı. Pencereyi kapatıp yeniden deneyin.', 'Loyalty details could not be loaded. Close the window and try again.')); };
    load().then(
      (q) => {
        if (!live) return;
        if (!validQuote(q, ticketId)) return failed();
        const limit = Math.min(amount, q.remaining);
        setQuote(q);
        if (!edited.current) {
          setLineId(q.rewards?.find(r => eligible(r, q, limit, selectedLineIds))?.lineId ?? '');
          if (typeof q.suggestedAmount === 'number' && q.suggestedAmount > 0) {
            setText(amountText(Math.min(limit, q.suggestedAmount)));
          }
        }
      },
      failed,
    );
    return () => {
      live = false;
    };
  }, [tr]);
  const limit = Math.min(amount, quote?.remaining ?? amount);
  const reward = quote?.rewards?.find(r => r.lineId === lineId && eligible(r, quote, limit, selectedLineIds));
  const value = quote?.rewards ? reward?.amount ?? null : parseAmount(text);
  const points = quote?.program?.type === 'POINTS' && quote.member?.balance !== undefined ? quote.member.balance : null;
  const after = points === null ? null : points - (quote?.rewards ? reward?.cost ?? 0 : value ?? 0);
  const units = (n: number) => quote?.rewards ? tr('{n} puan', '{n} points', { n: n.toLocaleString('tr-TR') }) : fmtMoney(n);
  const over = value !== null && value > limit;
  const ok = quote?.canPay === true && (!quote?.rewards || !!reward) && (after === null || after >= 0) && value !== null && value > 0 && !over && (!needCode || code.trim().length >= 4);

  const submit = async () => {
    if (!ok || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onPay({ amount: value!, ...(reward ? { lineId: reward.lineId } : {}), ...(code.trim() ? { loyaltyCode: code.trim() } : {}) });
    } catch (err) {
      const c = errorCode(err) ?? '';
      if (/CODE/.test(c)) setNeedCode(true);
      setError(payErrorText(err, tr));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open {...guard.dialog} onClose={(_, reason) => { if (!busy && (reason !== 'backdropClick' || guard.ready)) onClose(); }} aria-labelledby={titleId} fullWidth maxWidth="xs">
      <DialogTitle id={titleId} sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700 }}>
        {tr('Sadakat puanıyla öde', 'Pay with loyalty points')}
      </DialogTitle>
      <DialogContent>
        <Typography color="text.secondary" sx={{ mb: 1 }}>
          {tr('Müşteri', 'Customer')}: <b>{quote?.member?.name ?? customer ?? '—'}</b>
          {!quote && typeof available === 'number' ? ` · ${tr('kullanılabilir {amount}', '{amount} available', { amount: fmtMoney(available) })}` : ''}
          {quote?.program?.name ? ` · ${quote.program.name}` : ''}
          {quote?.program?.type === 'POINTS' && typeof quote.member?.balance === 'number' ? ` · ${tr('kullanılabilir {amount}', '{amount} available', { amount: units(quote.member.balance) })}` : ''}
        </Typography>
        {!quote && !error && <Typography role="status">{tr('Bakiye kontrol ediliyor…', 'Checking balance…')}</Typography>}
        {quote?.tier && <Alert severity="info" sx={{ mb: 1.5 }}>
          <b>{quote.tier.name}</b> · {quote.tier.next ? quote.program?.type === 'STAMP' ? tr('{tier} için {n} damga', '{n} stamps to {tier}', { tier: quote.tier.next, n: quote.tier.left }) : tr('{tier} için {n} puan', '{n} points to {tier}', { tier: quote.tier.next, n: quote.tier.left }) : tr('En üst kademe', 'Top tier')}
        </Alert>}
        {quote?.memberTier && <Alert severity="info" sx={{ mb: 1.5 }}>
          <b>{quote.memberTier.name}</b> · {quote.memberTier.next ? tr('{tier} için {amount} harcama kaldı', '{amount} more spending to {tier}', { tier: quote.memberTier.next.name, amount: fmtMoney(quote.memberTier.next.left) }) : tr('En üst kademe', 'Top tier')}
        </Alert>}
        {after !== null && <Typography sx={{ mb: 1.5 }} color={after < 0 ? 'error' : 'text.secondary'}>
          {tr('Ayrılmış {amount}', '{amount} reserved', { amount: units(quote?.reserved ?? 0) })} · {after < 0 ? tr('Eksik {amount}', '{amount} short', { amount: units(-after) }) : tr('İşlem sonrası {amount}', '{amount} afterwards', { amount: units(after) })}
        </Typography>}
        {quote && quote.canPay === false && quote.reason && (
          <Alert severity="warning" sx={{ mb: 1.5 }}>
            {quote.reason}
          </Alert>
        )}
        {quote?.verification === 'SMS_OR_STAFF' && (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            {tr('Telefonla tanınan müşteri: SMS kodu girin ya da sadakat yetkili personel onaylar.', 'Customer identified by phone: enter the SMS code or have authorised staff approve.')}
          </Typography>
        )}
        <Stack spacing={1.5} component="form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          {quote?.rewards ? quote.rewards.map((r) => (
            <Button key={r.lineId} aria-pressed={r.lineId === lineId} variant={r.lineId === lineId ? 'contained' : 'outlined'}
              disabled={busy || !eligible(r, quote, limit, selectedLineIds)} onClick={() => setLineId(r.lineId)} sx={{ minHeight: 48 }}>
              {r.name} · {tr('{n} puan', '{n} points', { n: r.cost })} · {fmtMoney(r.amount)}
            </Button>
          )) : <RegisterTextField
            label={tr('Puanla ödenecek tutar', 'Amount to pay with points')}
            value={text}
            disabled={busy}
            onValue={v => { edited.current = true; setText(v); }}
            autoFocus
            error={over || (text !== '' && value === null)}
            helperText={over ? tr('Kalan tutardan ({amount}) fazla olamaz.', 'Cannot exceed the remaining {amount}.', { amount: fmtMoney(limit) }) : tr('Puan sunucuda doğrulanır; programa göre tutar düzeltilebilir.', 'Points are verified on the server; the amount may be adjusted to the program.')}
            mode="decimal"
          />}
          <RegisterTextField
            label={needCode ? tr('SMS doğrulama kodu (zorunlu)', 'SMS code (required)') : tr('SMS doğrulama kodu (gerekirse)', 'SMS code (if needed)')}
            value={code}
            onValue={v => setCode(v.replace(/\D/g, '').slice(0, 8))}
            mode="numeric" autoComplete="one-time-code"
          />
          {error && <Alert severity="error">{error}</Alert>}
          {/* Telefonda açan düğmenin yerine bu ikisi gelir. Klavyeyle basış (detail 0) bekletilmez. */}
          <Stack direction="row" spacing={1} onClickCapture={(e) => { if (e.detail > 0 && !guard.accepts(e)) { e.preventDefault(); e.stopPropagation(); } }}>
            <Button onClick={onClose} disabled={busy} sx={{ flex: 1, minHeight: 52 }}>
              {tr('Vazgeç', 'Cancel')}
            </Button>
            <Button type="submit" variant="contained" disabled={!ok || busy} sx={{ flex: 2, minHeight: 52, fontWeight: 700 }}>
              {busy ? tr('Gönderiliyor…', 'Sending…') : value ? tr('{amount} puanla öde', 'Pay {amount} with points', { amount: fmtMoney(value) }) : tr('puanla öde', 'Pay with points')}
            </Button>
          </Stack>
        </Stack>
      </DialogContent>
    </Dialog>
  );
}
