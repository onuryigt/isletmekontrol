import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';
import { useEffect, useId, useRef, useState } from 'react';

import { FONT_DISPLAY } from '../../../design/tokens';
import { fmtMoney } from '../../../lib/format';
import type { Ticket } from '../../../lib/pos';
import { PaymentDialog } from '../PaymentDialog';
import { useLanguage } from '../terminalLanguage';
import { displayNumberSx } from '../ui';
import type { CashRoom } from './cashRoom';
import { amountsOf, type Method } from './paymentModel';

export type TogetherReason = 'AMOUNT' | 'KITCHEN' | 'PAYMENT' | 'GUESTS' | 'BUSY';
export interface TogetherRow { ticketId: string; version: number; name: string; remaining?: number; reason?: TogetherReason }

interface Props {
  ticket: Ticket | null;
  name: string;
  methods: Method[];
  cashRoom?: CashRoom;
  available: boolean;
  busy: boolean;
  load(): Promise<TogetherRow[]>;
  onPay(method: Method, row: TogetherRow & { remaining: number }, tendered: number, remaining: number, note?: string): Promise<Ticket | null>;
  onClose(): void;
}

/** Kesintide iki hesabın nakdini tek seferde alır. Hesaplar birleşmez: her birine kendi kalanı kadar ödeme yazılır. */
export function OfflineTogether({ ticket, name, methods, cashRoom, available, busy, load, onPay, onClose }: Props) {
  const { t } = useLanguage();
  const title = useId();
  const [start] = useState(() => ({ id: ticket?.id, remaining: amountsOf(ticket).remaining }));
  const [rows, setRows] = useState<TogetherRow[] | null>(null);
  const [row, setRow] = useState<(TogetherRow & { remaining: number }) | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const lock = useRef(false);
  const loader = useRef(load);
  loader.current = load;
  useEffect(() => {
    let active = true;
    void loader.current().then(r => active && setRows(r), () => active && setRows([]));
    return () => { active = false; };
  }, []);
  const changed = failed || !available || ticket?.id !== start.id || amountsOf(ticket).remaining !== start.remaining;
  const total = start.remaining + (row?.remaining ?? 0);
  const method = methods.find(m => m.id === selected);
  const money = (value: number) => <bdi dir="ltr">{fmtMoney(value)}</bdi>;
  const why: Record<TogetherReason, string> = {
    AMOUNT: t('Tutarı bu cihazda kesin değil', 'Amount is not certain on this device'),
    KITCHEN: t('Mutfağa gönderilmemiş ürün var', 'Has items not sent to the kitchen'),
    PAYMENT: t('Ödemesi bekliyor ya da alınmış', 'Payment is pending or taken'),
    GUESTS: t('Önce hesabı açıp eksik bilgiyi girin', 'Open the ticket and fill in the missing details first'),
    BUSY: t('Başka kasada açık', 'Open at another register'),
  };

  if (row && method && (!changed || lock.current)) {
    return <PaymentDialog cashRoom={cashRoom} step={{ method, amount: total, remaining: total, mode: 'SPLIT', tip: 0, offline: true, label: `${name} + ${row.name}` }}
      onClose={() => setSelected(null)}
      onConfirm={async result => {
        if (lock.current || busy || changed || result.amount !== total || result.force) return;
        lock.current = true;
        try {
          const paid = await onPay(method, row, result.tendered ?? total, start.remaining, result.note);
          if (paid) onClose();
          else setFailed(true);
        } finally {
          lock.current = false;
        }
      }} />;
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} aria-labelledby={title} fullWidth maxWidth="xs">
      <DialogTitle id={title} sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700 }}>{t('İki hesabı birlikte al', 'Take two bills together')}</DialogTitle>
      <DialogContent>
        <Stack spacing={1.5}>
          {changed ? <Alert severity="warning">{t('Ödeme koşulları değişti. Yeniden para almadan önce adisyonu ve ödemeleri kontrol edin.', 'Payment conditions changed. Check the ticket and payments before taking more cash.')}</Alert>
            : row ? <>
              {[{ name, remaining: start.remaining }, row].map((r, i) => <Stack key={i} direction="row" justifyContent="space-between" gap={2}>
                <Typography>{r.name}</Typography><Typography sx={displayNumberSx}>{money(r.remaining)}</Typography>
              </Stack>)}
              <Stack direction="row" justifyContent="space-between" alignItems="baseline" gap={2} sx={{ borderTop: 1, borderColor: 'divider', pt: 1.5 }}>
                <Typography color="text.secondary">{t('Toplam', 'Total')}</Typography>
                <Typography sx={{ ...displayNumberSx, fontSize: 32 }}>{money(total)}</Typography>
              </Stack>
              {methods.map(m => <Button key={m.id} variant="contained" disabled={busy} sx={{ minHeight: 52, fontSize: 16 }} onClick={() => setSelected(m.id)}>{m.name} · {money(total)}</Button>)}
            </> : !rows ? <Typography role="status">{t('Hesaplar yükleniyor', 'Loading bills')}</Typography>
              : !rows.length ? <Typography>{t('Başka açık hesap yok.', 'No other open bills.')}</Typography>
                : <>
                  <Typography color="text.secondary">{t('Birlikte ödenecek hesabı seçin.', 'Choose the bill to pay with this one.')}</Typography>
                  {rows.map(r => <Button key={r.ticketId} variant="outlined" disabled={r.remaining === undefined} sx={{ minHeight: 52, justifyContent: 'space-between', gap: 2, textTransform: 'none', textAlign: 'start' }}
                    onClick={() => r.remaining !== undefined && setRow({ ...r, remaining: r.remaining })}>
                    <span>{r.name}</span><span>{r.remaining === undefined ? why[r.reason ?? 'AMOUNT'] : money(r.remaining)}</span>
                  </Button>)}
                </>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ p: 2 }}>
        {row && !changed && <Button sx={{ minHeight: 48 }} disabled={busy} onClick={() => setRow(null)}>{t('Başka hesap seç', 'Choose another bill')}</Button>}
        <Button sx={{ minHeight: 48 }} onClick={onClose} disabled={busy}>{t('Vazgeç', 'Cancel')}</Button>
      </DialogActions>
    </Dialog>
  );
}
