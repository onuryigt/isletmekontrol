import { useRefundQuote } from './useRefundQuote';
import type { PosApi } from '../posApi';
import { Alert, Box, Button, Checkbox, FormControlLabel, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { useState } from 'react';

import { useDs } from '../../../design/ds';
import { t as translate } from '../../../i18n';
import { fmtMoney } from '../../../lib/format';
import type { Ticket, TicketLine } from '../../../lib/pos';
import { qtyText } from '../ticketModel';
import { QtyStepper } from '../ui';
import { lineSelectionAmount } from './paymentModel';
import { refundDestination, refundPreview } from './refundPreview';
import { ReasonPrompt, type ReasonValue } from './ReasonPrompt';

export interface RefundInput extends ReasonValue {
  lines?: { lineId: string; quantity: number }[];
  restock: boolean;
}

const refundable = (l: TicketLine) => l.refundable ? (l.refundable.amount + l.refundable.service > 0 ? l.refundable.quantity : 0) : Math.max(0, l.quantity - (l.refundedQuantity ?? 0));
export const refundShare = (l: TicketLine, q: number, returned = 0) => {
  const net = Math.max(0, (l.treat ? 0 : (l.netAfterDiscounts ?? l.netTotal ?? l.displayTotal ?? l.total)) - returned);
  return lineSelectionAmount({ net, quantity: refundable(l), paid: false }, q);
};

export function RefundDialog({ loadPreview, ticket, reasons, hint, onSubmit, onClose }: { loadPreview?: PosApi['refundPreview']; ticket: Ticket; reasons: string[]; hint?: string | null; onSubmit(v: RefundInput, amount: number): Promise<void>; onClose(): void }) {
  const ds = useDs();
  const [mode, setMode] = useState<'FULL' | 'PARTIAL'>('FULL');
  const [qty, setQty] = useState<Map<string, number>>(() => new Map());
  const [restock, setRestock] = useState(true);
  const lines = ticket.lines.filter((l) => refundable(l) > 0);
  const fullAmount = ticket.refundableTotal ?? Math.max(0, ticket.total - (ticket.refundedTotal ?? 0));
  const returned = new Map<string, number>();
  for (const r of ticket.refunds ?? []) for (const l of r.lines) returned.set(l.lineId, (returned.get(l.lineId) ?? 0) + l.amount);
  const share = (l: TicketLine) => refundShare(l, qty.get(l.id) ?? 0, returned.get(l.id));
  // Servis payı sunucudan gelir. Kalan bütün kalemler seçilince iade tama döner.
  const service = lines.reduce((a, l) => a + lineSelectionAmount({ net: l.refundable?.service ?? 0, quantity: refundable(l), paid: false }, qty.get(l.id) ?? 0), 0);
  const closing = !!lines.some((l) => l.refundable) && lines.every((l) => (qty.get(l.id) ?? 0) >= refundable(l));
  const partialAmount = closing ? fullAmount : Math.min(fullAmount, lines.reduce((a, l) => a + share(l), 0) + service);
  const picked = [...qty.entries()].filter(([, q]) => q > 0).map(([lineId, quantity]) => ({ lineId, quantity }));
  const serviceKept = mode === 'PARTIAL' && picked.length > 0 && !closing && !service && (ticket.refundableService ?? ticket.serviceChargeTotal ?? 0) > 0;
  const pending = (ticket.refundAttempts ?? []).filter((a) => a.status === 'PENDING');
  const failed = (ticket.refundAttempts ?? []).filter((a) => a.status === 'FAILED');
  const { quote, legacy, loading, error, retry } = useRefundQuote(ticket, mode === 'FULL' ? undefined : picked, !!pending.length, loadPreview);
  const amount = quote?.amount ?? (legacy ? (mode === 'FULL' ? fullAmount : partialAmount) : 0);

  const preview = quote?.parts ?? (legacy ? refundPreview(ticket, amount) : null);
  const device = preview?.some(({ payment: p }) => p.source === 'TERMINAL' || p.source === 'QR');
  const manual = preview?.some(({ payment: p }) => !['CASH', 'ACCOUNT', 'LOYALTY'].includes(p.kind) && p.source !== 'TERMINAL' && p.source !== 'QR');

  return (
    <ReasonPrompt
      title={`Adisyon #${ticket.number}: iade`}
      subtitle={`Toplam ${fmtMoney(ticket.total)}${ticket.refundedTotal ? ` · daha önce iade ${fmtMoney(ticket.refundedTotal)}` : ''}`}
      reasons={reasons}
      effect={pending.length || !amount ? null : { label: 'İade edilecek tutar', amount }}
      confirmLabel={pending.length ? 'İade bekliyor' : loading ? 'Hesaplanıyor…' : !amount ? 'İade et' : `İade et · ${fmtMoney(amount)}`}
      danger
      hint={hint}
      canSubmit={!pending.length && amount > 0}
      onSubmit={(r) => onSubmit({ ...r, restock, ...(mode === 'PARTIAL' ? { lines: picked } : {}) }, amount)}
      onClose={onClose}
    >
      {pending.map((a) => <Alert key={a.id} severity="warning" sx={{ mb: 1 }}> {fmtMoney(a.amount)} tutarındaki iade işlemi bekliyor. Tekrar göndermeyin; cihazı kontrol edin.</Alert>)}
      {failed.map((a) => <Alert key={a.id} severity="error" sx={{ mb: 1 }}>{fmtMoney(a.amount)} tutarındaki iade cihaz tarafından reddedildi. Cihazı kontrol edin.</Alert>)}
      <ToggleButtonGroup exclusive value={mode} onChange={(_, v) => v && setMode(v)} size="small" aria-label="İade türü" sx={{ mb: 1.5 }}>
        <ToggleButton value="FULL" sx={{ minHeight: 44, px: 2 }}>
          Tam iade
        </ToggleButton>
        <ToggleButton value="PARTIAL" sx={{ minHeight: 44, px: 2 }} disabled={!lines.length}>
          Kalem seç
        </ToggleButton>
      </ToggleButtonGroup>
      {mode === 'PARTIAL' && (
        <Box component="ul" aria-label="İade edilecek kalemler" sx={{ listStyle: 'none', m: 0, p: 0, mb: 1 }}>
          {lines.map((l) => {
            const max = refundable(l);
            const q = qty.get(l.id) ?? 0;
            return (
              <Stack component="li" key={l.id} direction="row" alignItems="center" spacing={1} sx={{ py: 0.75, borderBottom: `1px solid ${ds.line}` }}>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontWeight: 600 }} noWrap>
                    {l.name}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {qtyText(max)} adet iade edilebilir{q > 0 && (quote || legacy) && ` · ${fmtMoney(quote?.shares.get(l.id) ?? share(l))}`}
                  </Typography>
                </Box>
                <QtyStepper value={q} min={0} max={max} onChange={(n) => setQty((m) => new Map(m).set(l.id, n))} label={`${l.name} iade adedi`} size={44} />
              </Stack>
            );
          })}
        </Box>
      )}
      {serviceKept && <Typography variant="body2" role="status" sx={{ mb: 1 }}>{translate('Bu iadede servis ücreti geri verilmez.')}</Typography>}
      {error && <Alert severity="error" action={<Button color="inherit" onClick={retry}>Tekrar dene</Button>}>İade tutarı doğrulanamadı. Adisyonu kontrol edin.</Alert>}
      {quote && quote.service > 0 && <Stack direction="row" justifyContent="space-between" sx={{ my: 1 }}>
        <Typography>Toplama dahil servis ücreti</Typography><Typography>{fmtMoney(quote.service)}</Typography>
      </Stack>}
      {!pending.length && amount > 0 && (preview ? (
        <Stack component="section" aria-label="İade dağılımı" spacing={0.75} sx={{ my: 1.5 }} aria-live="polite">
          <Typography variant="subtitle2">İade dağılımı</Typography>
          {preview.map(({ payment, amount: part }) => (
            <Stack key={payment.id} direction="row" justifyContent="space-between" spacing={1}>
              <Typography sx={{ overflowWrap: 'anywhere' }}>{refundDestination(payment)}</Typography>
              <Typography fontWeight={700} sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{fmtMoney(part)}</Typography>
            </Stack>
          ))}
          {device && <Alert severity="info">Cihaz onayını bekleyin. İşlem sonuçlanmadan nakit vermeyin.</Alert>}
          {manual && <Alert severity="warning">Harici ödemede para aktarımını ilgili sistemden ayrıca doğrulayın.</Alert>}
        </Stack>
      ) : <Alert severity="warning">İade dağılımı kesinleştirilemedi. Ödeme kayıtlarını kontrol edin.</Alert>)}
      <FormControlLabel control={<Checkbox checked={restock} onChange={(e) => setRestock(e.target.checked)} />} label="Ürünleri stoğa geri al" sx={{ minHeight: 44 }} />
    </ReasonPrompt>
  );
}
