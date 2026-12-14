/**
 * İade (POS_REFUND): kapanmış adisyonda tam ya da kalem bazlı kısmi iade,
 * sebep zorunlu, "stoğa geri al" varsayılan açık. Tutar önizlemesi kalemin
 * net payıdır (sunucu kuralıyla); iade ödemelere sondan başa dağıtılır.
 */
import { Box, Checkbox, FormControlLabel, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { useState } from 'react';

import { useDs } from '../../../design/ds';
import { fmtMoney } from '../../../lib/format';
import type { Ticket, TicketLine } from '../../../lib/pos';
import { qtyText } from '../ticketModel';
import { QtyStepper } from '../ui';
import { ReasonPrompt, type ReasonValue } from './ReasonPrompt';

export interface RefundInput extends ReasonValue {
  lines?: { lineId: string; quantity: number }[];
  restock: boolean;
}

const refundable = (l: TicketLine) => Math.max(0, l.quantity - (l.refundedQuantity ?? 0));
const netOf = (l: TicketLine) => (l.treat ? 0 : (l.netTotal ?? l.displayTotal ?? l.total));
export const refundShare = (l: TicketLine, q: number) => (l.quantity ? Math.round((netOf(l) * Math.min(q, l.quantity)) / l.quantity) : 0);

export function RefundDialog({ ticket, reasons, hint, onSubmit, onClose }: { ticket: Ticket; reasons: string[]; hint?: string | null; onSubmit(v: RefundInput): Promise<void>; onClose(): void }) {
  const ds = useDs();
  const [mode, setMode] = useState<'FULL' | 'PARTIAL'>('FULL');
  const [qty, setQty] = useState<Map<string, number>>(() => new Map());
  const [restock, setRestock] = useState(true);
  const lines = ticket.lines.filter((l) => refundable(l) > 0);
  const fullAmount = Math.max(0, ticket.total - (ticket.refundedTotal ?? 0));
  const partialAmount = lines.reduce((a, l) => a + refundShare(l, qty.get(l.id) ?? 0), 0);
  const picked = [...qty.entries()].filter(([, q]) => q > 0).map(([lineId, quantity]) => ({ lineId, quantity }));
  const amount = mode === 'FULL' ? fullAmount : partialAmount;

  return (
    <ReasonPrompt
      title={`Adisyon #${ticket.number}: iade`}
      subtitle={`Toplam ${fmtMoney(ticket.total)}${ticket.refundedTotal ? ` · daha önce iade ${fmtMoney(ticket.refundedTotal)}` : ''}`}
      reasons={reasons}
      effect={{ label: 'İade edilecek tutar', amount }}
      confirmLabel={`İade et · ${fmtMoney(amount)}`}
      danger
      hint={hint}
      canSubmit={mode === 'FULL' ? fullAmount > 0 : picked.length > 0}
      onSubmit={(r) => onSubmit({ ...r, restock, ...(mode === 'PARTIAL' ? { lines: picked } : {}) })}
      onClose={onClose}
    >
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
                    {qtyText(max)} adet iade edilebilir · {fmtMoney(refundShare(l, q))}
                  </Typography>
                </Box>
                <QtyStepper value={q} min={0} max={max} onChange={(n) => setQty((m) => new Map(m).set(l.id, n))} label={`${l.name} iade adedi`} size={44} />
              </Stack>
            );
          })}
        </Box>
      )}
      <FormControlLabel control={<Checkbox checked={restock} onChange={(e) => setRestock(e.target.checked)} />} label="Ürünleri stoğa geri al" sx={{ minHeight: 44 }} />
    </ReasonPrompt>
  );
}
