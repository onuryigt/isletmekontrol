/**
 * İade (POS_REFUND): kapanmış adisyonda tam ya da kalem bazlı kısmi iade,
 * sebep zorunlu, "stoğa geri al" varsayılan açık. Tutar ve ödemelere dağılım
 * sunucunun önizlemesinden gelir (`refund-preview`); yalnız bu ucu bilmeyen
 * eski sunucuda ekranda hesaplanır. Puanla ödenen pay para değil puan döner.
 */
import { Alert, Box, Button, Checkbox, FormControlLabel, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { useState } from 'react';

import { useDs } from '../../../design/ds';
import { QTY_SCALE, toMilli } from '../../../lib/posPricing/money';
import { fmtRecordedMoney, recordedCurrency } from '../../../lib/format';
import type { Ticket, TicketLine } from '../../../lib/pos';
import { qtyText } from '../ticketModel';
import { QtyStepper } from '../ui';
import { lineSelectionAmount } from './paymentModel';
import { errorCode } from '../../../lib/posTicketOps';
import type { PosApi } from '../posApi';
import { useLanguage } from '../terminalLanguage';
import { pointsSplit, refundDestination, refundPreview } from './refundPreview';
import { useRefundQuote } from './useRefundQuote';
import { ReasonPrompt, type ReasonValue } from './ReasonPrompt';
import { TillLinkRow } from '../TillLinkRow';

export interface RefundInput extends ReasonValue {
  lines?: { lineId: string; quantity: number }[];
  restock: boolean;
}

const refundable = (l: TicketLine) => l.refundable ? (l.refundable.amount + l.refundable.service > 0 ? l.refundable.quantity : 0) : Math.max(0, toMilli(l.quantity) - toMilli(l.refundedQuantity ?? 0)) / QTY_SCALE;
/** Aynı adlı iki satır karışmasın: seçenekler, porsiyon ve menü bileşenleri. */
const choicesOf = (children: TicketLine['children'] | undefined): string => (children ?? []).map((c) => c.name + (c.children?.length ? ` (${choicesOf(c.children)})` : '')).join(', ');
export const refundShare = (l: TicketLine, q: number, returned = 0) => {
  const net = Math.max(0, (l.treat ? 0 : (l.netAfterDiscounts ?? l.netTotal ?? l.displayTotal ?? l.total)) - returned);
  return lineSelectionAmount({ net, quantity: refundable(l), paid: false }, q);
};

export function RefundDialog({ pick, loadPreview, ticket, reasons, hint, onSubmit, onClose }: { /** Adisyon aranan ürünlerle bulunduysa o kalemler seçili gelir; boşsa hangisi olduğunu kasiyer seçer. */ pick?: { lineId: string; quantity: number }[]; loadPreview?: PosApi['refundPreview']; ticket: Ticket; reasons: string[]; hint?: string | null; onSubmit(v: RefundInput, amount: number): Promise<void>; onClose(): void }) {
  const ds = useDs();
  const { t } = useLanguage();
  const [mode, setMode] = useState<'FULL' | 'PARTIAL'>(pick ? 'PARTIAL' : 'FULL');
  // Aynı üründen hâlâ iade edilebilir adet kalsa da önceki onay taşınmaz.
  const basis = JSON.stringify([ticket.id, ticket.refundedTotal ?? 0, ticket.refundableTotal]);
  const [selection, setSelection] = useState(() => ({ basis, qty: new Map<string, number>(pick?.map(x => [x.lineId, x.quantity])) }));
  const qty = selection.basis === basis ? selection.qty : new Map<string, number>();
  const [restock, setRestock] = useState(true);
  // Eski hesap yeni bir nesne olarak dönebilir. Aynı pencerede ikinci iade önermeyiz.
  const [unsettledId, setUnsettledId] = useState<Ticket['id'] | null>(null);
  const lines = ticket.lines.filter((l) => refundable(l) > 0);
  const currency = recordedCurrency(ticket.currency);
  const recorded = (value: number) => fmtRecordedMoney(value, currency);
  const fullAmount = ticket.refundableTotal ?? Math.max(0, ticket.total - (ticket.refundedTotal ?? 0));
  const returned = new Map<string, number>();
  for (const r of ticket.refunds ?? []) for (const l of r.lines) returned.set(l.lineId, (returned.get(l.lineId) ?? 0) + l.amount);
  // Hesap yenilenince seçim, kalemin yeni kalanını aşamaz.
  function changeQuantity(id: string, next: number, max: number) {
    // Sunucu en çok üç basamak kabul eder. Son eksiltmede bir kilodan az kalabilir.
    const units = Math.max(0, Math.min(toMilli(next), toMilli(max)));
    setSelection({ basis, qty: new Map(qty).set(id, units / QTY_SCALE) });
  }
  const pickedOf = (l: TicketLine) => Math.min(qty.get(l.id) ?? 0, refundable(l));
  const share = (l: TicketLine) => refundShare(l, pickedOf(l), returned.get(l.id));
  // Servis payı sunucudan gelir. Kalan bütün kalemler seçilince iade tama döner.
  const service = lines.reduce((a, l) => a + lineSelectionAmount({ net: l.refundable?.service ?? 0, quantity: refundable(l), paid: false }, pickedOf(l)), 0);
  const closing = !!lines.some((l) => l.refundable) && lines.every((l) => pickedOf(l) >= refundable(l));
  const partialAmount = closing ? fullAmount : Math.min(fullAmount, lines.reduce((a, l) => a + share(l), 0) + service);
  const picked = lines.map((l) => ({ lineId: l.id, quantity: pickedOf(l) })).filter((x) => x.quantity > 0);
  const pending = (ticket.refundAttempts ?? []).filter((a) => a.status === 'PENDING');
  const failed = (ticket.refundAttempts ?? []).filter((a) => a.status === 'FAILED');
  const waiting = !!pending.length || unsettledId === ticket.id;
  const { quote, legacy, loading, error, retry } = useRefundQuote(ticket, mode === 'FULL' ? undefined : picked, waiting, loadPreview);
  const amount = quote?.amount ?? (legacy ? (mode === 'FULL' ? fullAmount : partialAmount) : 0);

  const serviceKept = mode === 'PARTIAL' && picked.length > 0 && !closing && !(quote ? quote.service : service) && (ticket.refundableService ?? ticket.serviceChargeTotal ?? 0) > 0;

  const preview = quote?.parts ?? (legacy ? refundPreview(ticket, amount) : null);
  const split = pointsSplit((preview ?? []).map((p) => ({ kind: p.payment.kind, amount: p.amount })));
  // Puan varken nakit tek satırda, verilecek para olarak yazılır.
  const rows = (preview ?? []).filter(({ payment: p }) => !split || p.kind !== 'CASH');
  const device = preview?.some(({ payment: p }) => p.source === 'TERMINAL' || p.source === 'QR');
  const manual = preview?.some(({ payment: p }) => !['CASH', 'ACCOUNT', 'LOYALTY'].includes(p.kind) && p.source !== 'TERMINAL' && p.source !== 'QR');

  // Gecikmiş tutar, servis ve cihaz uyarıları sebep düğmelerini kaydırmasın.
  const breakdown = (
    <>
      {error && <Alert severity="error" action={<Button color="inherit" onClick={retry} sx={{ minHeight: 48 }}>{t('Tekrar dene', 'Retry')}</Button>}>{t('İade tutarı doğrulanamadı. Adisyonu kontrol edin.', 'The refund amount could not be confirmed. Check the ticket.')}</Alert>}
      {quote && quote.service > 0 && <Stack direction="row" justifyContent="space-between" spacing={1} sx={{ my: 1 }}>
        <Typography>{t('Toplama dahil servis ücreti', 'Service charge included in the total')}</Typography><Typography>{recorded(quote.service)}</Typography>
      </Stack>}
      {!waiting && amount > 0 && (preview ? (
        <Stack component="section" aria-label={t('İade dağılımı', 'Refund breakdown')} spacing={0.75} sx={{ my: 1.5 }} aria-live="polite">
          <Typography variant="subtitle2">{t('İade dağılımı', 'Refund breakdown')}</Typography>
          {rows.map(({ payment, amount: part }) => (
            <Stack key={payment.id} direction="row" justifyContent="space-between" spacing={1}>
              <Typography sx={{ overflowWrap: 'anywhere' }}>{refundDestination(payment, t)}</Typography>
              <Typography fontWeight={700} sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{recorded(part)}</Typography>
            </Stack>
          ))}
          {split && (
            <Stack direction="row" justifyContent="space-between" spacing={1} sx={{ borderTop: `1px solid ${ds.line}`, pt: 0.75 }}>
              <Typography fontWeight={700}>{t('Müşteriye verilecek nakit', 'Cash to give the customer')}</Typography>
              <Typography fontWeight={700} sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{recorded(split.cash)}</Typography>
            </Stack>
          )}
          {device && <Alert severity="info">{t('Cihaz onayını bekleyin. İşlem sonuçlanmadan nakit vermeyin.', 'Wait for the device to confirm. Do not hand over cash before it finishes.')}</Alert>}
          {manual && <Alert severity="warning">{t('Harici ödemede para aktarımını ilgili sistemden ayrıca doğrulayın.', 'For external payments, confirm the transfer in that system as well.')}</Alert>}
        </Stack>
      ) : <Alert severity="warning">{t('İade dağılımı kesinleştirilemedi. Ödeme kayıtlarını kontrol edin.', 'The refund breakdown could not be confirmed. Check the payment records.')}</Alert>)}
      {serviceKept && <Typography variant="body2" role="status" sx={{ mb: 1 }}>{t('Bu iadede servis ücreti geri verilmez.', 'The service charge is not refunded.')}</Typography>}
    </>
  );
  return (
    <ReasonPrompt
      title={t('Adisyon #{n}: iade', 'Ticket #{n}: refund', { n: ticket.number })}
      subtitle={`${t('Toplam', 'Total')} ${recorded(ticket.total)}${ticket.refundedTotal ? ` · ${t('daha önce iade {amount}', '{amount} already refunded', { amount: recorded(ticket.refundedTotal) })}` : ''}`}
      reasons={reasons}
      afterReason={breakdown}
      effect={waiting || !amount ? null : { currency, label: split ? t('İade edilecek tutar (puan dahil)', 'Amount to refund (points included)') : t('İade edilecek tutar', 'Amount to refund'), amount }}
      confirmLabel={waiting ? t('İade bekliyor', 'Refund pending') : loading ? t('Hesaplanıyor…', 'Calculating…')
        : t('İade et', 'Refund') + (amount ? ` · ${recorded(amount)}` : '') + (split ? ` (${t('puan dahil', 'points included')})` : '')}
      danger
      hint={hint}
      canSubmit={!waiting && amount > 0}
      onSubmit={async (r) => {
        try {
          await onSubmit({ ...r, restock, ...(mode === 'PARTIAL' ? { lines: picked } : {}) }, amount);
        } catch (err) {
          if (errorCode(err) === 'POS_REFUND_PENDING' || errorCode(err) === 'POS_REFUND_UNCERTAIN') setUnsettledId(ticket.id);
          throw err;
        }
      }}
      onClose={onClose}
    >
      {pending.map((a) => <Alert key={a.id} severity="warning" sx={{ mb: 1 }}>{t('{amount} tutarındaki iade işlemi bekliyor. Tekrar göndermeyin; cihazı kontrol edin.', 'A refund of {amount} is pending. Do not send it again; check the device.', { amount: recorded(a.amount) })}</Alert>)}
      {failed.map((a) => <Alert key={a.id} severity="error" sx={{ mb: 1 }}>{t('{amount} tutarındaki iade cihaz tarafından reddedildi. Cihazı kontrol edin.', 'The device declined a refund of {amount}. Check the device.', { amount: recorded(a.amount) })}</Alert>)}
      <ToggleButtonGroup exclusive value={mode} onChange={(_, v) => v && setMode(v)} size="small" aria-label={t('İade türü', 'Refund type')} sx={{ mb: 1.5 }}>
        <ToggleButton value="FULL" sx={{ minHeight: 48, px: 2 }}>
          {t('Tam iade', 'Full refund')}
        </ToggleButton>
        <ToggleButton value="PARTIAL" sx={{ minHeight: 48, px: 2 }} disabled={!lines.length}>
          {t('Kalem seç', 'Choose items')}
        </ToggleButton>
      </ToggleButtonGroup>
      {mode === 'PARTIAL' && (
        <Box component="ul" aria-label={t('İade edilecek kalemler', 'Items to refund')} sx={{ listStyle: 'none', m: 0, p: 0, mb: 1 }}>
          {lines.map((l) => {
            const max = refundable(l);
            const q = pickedOf(l);
            const chosen = choicesOf(l.children);
            return (
              <Stack component="li" key={l.id} direction="row" alignItems="center" spacing={1} sx={{ py: 0.75, borderBottom: `1px solid ${ds.line}` }}>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontWeight: 600 }} noWrap>
                    {l.name}
                  </Typography>
                  {chosen && <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{chosen}</Typography>}
                  <Typography variant="body2" color="text.secondary">
                    {t('{n} adet iade edilebilir', '{n} can be refunded', { n: qtyText(max) })}
                    {q > 0 && (
                      <Box component="span" sx={{ display: 'block', fontVariantNumeric: 'tabular-nums' }}>
                        {quote || legacy ? recorded(quote?.shares.get(l.id) ?? share(l)) : '—'}
                      </Box>
                    )}
                  </Typography>
                </Box>
                <QtyStepper value={q} min={0} max={max} onChange={(n) => changeQuantity(l.id, n, max)} label={t('{name} iade adedi', 'Refund quantity: {name}', { name: chosen ? `${l.name} (${chosen})` : l.name })} size={48} />
              </Stack>
            );
          })}
        </Box>
      )}
      <FormControlLabel control={<Checkbox checked={restock} onChange={(e) => setRestock(e.target.checked)} />} label={t('Ürünleri stoğa geri al', 'Return items to stock')} sx={{ minHeight: 48 }} />
      <TillLinkRow screen="REFUND" ticket={ticket} />
    </ReasonPrompt>
  );
}
