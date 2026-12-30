import { useId, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Stack, Typography } from '@mui/material';
import { fmtMoney } from '../../lib/format';
import { useItemCurrency } from './itemCurrency';
import { useLanguage } from './terminalLanguage';
import type { Ticket, TicketCommand, TicketLine } from '../../lib/pos';
import type { PosSettingsValues } from '../../lib/posFloor';
import { operationHint, type UsageScope } from './offline/opsUsage';
import { isDraftLine, opsErrorText, type TerminalOps } from '../../lib/posTicketOps';
import type { LoadDiscountStaff } from './DiscountDetails';
import { DiscountDialog } from './DiscountDialog';
import { ReasonDialog } from './ReasonDialog';
import { qtyText } from './ticketModel';

const actions = [
  ['TREAT', 'treat', 'TREAT'],
  ['UNTREAT', 'treat', 'TREAT'],
  ['DISCOUNT', 'discount', 'DISCOUNT'],
  ['REMOVE_DISCOUNT', 'discount', 'DISCOUNT'],
  ['VOID_LINE', 'void', 'LINE_VOID'],
  ['WASTE_LINE', 'waste', 'WASTE'],
] as const;
type Action = typeof actions[number][0];
const allowed = (ops: TerminalOps) => actions.filter(([, right, rule]) =>
  ops.can[right] || ops.rules.some(r => r.action === rule));
export const canBulk = (ops: TerminalOps | null) => !!ops && allowed(ops).length > 0;
const actionText = (a: Action, tr: ReturnType<typeof useLanguage>['t']) => ({
  TREAT: () => tr('İkram et', 'Make complimentary'),
  UNTREAT: () => tr('İkramı kaldır', 'Remove complimentary'),
  DISCOUNT: () => tr('İndirim uygula', 'Apply discount'),
  REMOVE_DISCOUNT: () => tr('İndirimi kaldır', 'Remove discount'),
  VOID_LINE: () => tr('İptal et', 'Void item'),
  WASTE_LINE: () => tr('Zayi olarak düş', 'Record as waste'),
})[a]();
const gross = (l: TicketLine) => l.displayTotal ?? l.total;
const paid = (l: TicketLine) => !!(l.paidAmount || l.paidQuantity);

export function BulkLinesDialog({ usageScope, loadStaff, menu, ticket, ops, settings, blocked, onClose, submit }: {
  usageScope?: () => UsageScope;
  loadStaff?: LoadDiscountStaff;
  menu?: import('./categoryDiscount').DiscountMenu | null;
  ticket: Ticket; ops: TerminalOps; settings: PosSettingsValues; blocked: string | null;
  onClose(): void; submit(command: TicketCommand, summary: string): Promise<void>;
}) {
  const { t: tr } = useLanguage();
  const currency = useItemCurrency();
  const title = useId();
  const [ids, setIds] = useState<string[]>([]);
  const [action, setAction] = useState<Action>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const lines = ticket.lines.filter(l => ids.includes(l.id));
  const total = lines.reduce((sum, l) => sum + gross(l), 0);
  const back = () => { setAction(undefined); setError(undefined); };
  const options = allowed(ops).filter(([a]) => {
    if (a === 'UNTREAT') return lines.every(l => l.treat);
    if (a === 'REMOVE_DISCOUNT') return lines.every(l => l.discount);
    if (a === 'DISCOUNT' || a === 'TREAT') return lines.every(l => !l.treat);
    return true;
  });
  const label = action && options.some(([a]) => a === action) ? actionText(action, tr) : undefined;
  const valid = ids.length >= 2 && ids.length <= 100 && ids.length === lines.length && !lines.some(paid);
  const summary = lines.map(l => `${qtyText(l.quantity)} × ${l.name}`).join(', ');
  const send = async (command: TicketCommand) => {
    if (!valid || blocked || !label || sending.current) return;
    sending.current = true;
    setBusy(true);
    try { await submit(command, `${label} · ${tr('{n} kalem', '{n} items', { n: ids.length })}`); }
    finally { sending.current = false; setBusy(false); }
  };
  if (action === 'DISCOUNT' && label && valid) return (
    <DiscountDialog loadStaff={loadStaff} lines={lines} otherLines={ticket.lines.filter(l => !ids.includes(l.id))} menu={menu} title={tr('{n} kaleme indirim', 'Discount on {n} items', { n: ids.length })} scope="LINE" base={total} bases={lines.map(gross)}
      settings={settings} ops={ops} blocked={blocked} onClose={back}
      onSubmit={(choice, reason, note) => send({ type: 'DISCOUNT', lineIds: ids, ...choice,
        ...(reason ? { reason } : {}), ...(note ? { reasonNote: note } : {}) })} />
  );
  if ((action === 'VOID_LINE' || action === 'WASTE_LINE' || action === 'TREAT') && label && valid) {
    const kind = action === 'VOID_LINE' ? 'VOID' : action === 'WASTE_LINE' ? 'WASTE' : 'TREAT';
    return <ReasonDialog title={`${tr('{n} kalem', '{n} items', { n: ids.length })} · ${label}`} subtitle={summary}
      modes={[{ kind, label }]} reasons={ops.reasons} settings={settings} ticketNote={ticket.ticketNote}
      effect={() => ({ label: tr('Seçilen kalemlerin brüt tutarı', 'Gross amount of the selected items'), amount: total })}
      confirmLabel={() => `${label} · ${fmtMoney(total, currency)}`} danger={() => kind !== 'TREAT'}
      approvalHint={() => {
        const scope = usageScope?.();
        const charged = kind === 'VOID' && scope ? lines.filter(l => !isDraftLine(l, ticket, scope.membershipId)) : lines;
        return charged.length ? operationHint(ops, kind === 'VOID' ? 'LINE_VOID' : kind,
          charged.reduce((sum, l) => sum + gross(l), 0), charged.length, scope, currency, tr) : null;
      }}
      blocked={blocked} onClose={back}
      onSubmit={({ reason, note }) => send({ type: action, lineIds: ids,
        ...(reason ? { reason } : {}), ...(note ? { reasonNote: note } : {}) })} />;
  }
  const remove = action === 'UNTREAT' || action === 'REMOVE_DISCOUNT' ? action : undefined;
  return <Dialog open fullWidth maxWidth="xs" aria-labelledby={title} onClose={busy ? undefined : remove ? back : onClose}>
    <DialogTitle id={title}>{remove ? label : tr('Toplu işlem', 'Bulk action')}</DialogTitle>
    <DialogContent dividers>
      {blocked && <Alert severity="warning">{blocked}</Alert>}
      {error && <Alert severity="error">{error}</Alert>}
      {remove ? <Typography>{summary}</Typography> : <>
        <Typography variant="body2">{tr('En az iki kalem seçin. İşlem seçilen satırların tüm adetlerine uygulanır.', 'Select at least two items. The action applies to the full quantity of the selected lines.')}</Typography>
        {ticket.lines.map(l => {
          const checked = ids.includes(l.id);
          return <FormControlLabel key={l.id} sx={{ width: '100%', minHeight: 48, m: 0 }}
            disabled={paid(l) || (!checked && ids.length >= 100)}
            control={<Checkbox checked={checked} onChange={(_, on) => setIds(old => on ? [...old, l.id] : old.filter(id => id !== l.id))} />}
            label={`${qtyText(l.quantity)} × ${l.name} · ${fmtMoney(gross(l), currency)}${paid(l) ? ` · ${tr('Ödeme var', 'Has a payment')}` : l.treat ? ` · ${tr('İkram', 'Complimentary')}` : l.discount ? ` · ${tr('İndirimli', 'Discounted')}` : ''}${l.note ? ' · ' + l.note : ''}`} />;
        })}
      </>}
      <Typography role="status" sx={{ mt: 1 }}>{tr('{n} kalem', '{n} items', { n: ids.length })} · {tr('Brüt', 'Gross')} {fmtMoney(total, currency)}</Typography>
      {!remove && valid && !options.length && <Alert severity="info">{tr('Seçilen kalemlerde ortak bir işlem yok.', 'The selected items have no action in common.')}</Alert>}
      {!remove && valid && <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1} mt={1}>
        {options.map(([a]) => <Button key={a} variant="outlined" sx={{ minHeight: 48, flexGrow: 1 }}
          disabled={!!blocked} color={a === 'VOID_LINE' || a === 'WASTE_LINE' ? 'error' : 'primary'}
          onClick={() => setAction(a)}>{actionText(a, tr)}</Button>)}
      </Stack>}
    </DialogContent>
    <DialogActions>
      <Button disabled={busy} onClick={remove ? back : onClose}>{remove ? tr('Geri', 'Back') : tr('Vazgeç', 'Cancel')}</Button>
      {remove && <Button variant="contained" disabled={busy || !!blocked || !valid || !label}
        onClick={() => send({ type: remove, lineIds: ids }).catch(e => setError(opsErrorText(e, tr)))}>{label}</Button>}
    </DialogActions>
  </Dialog>;
}
