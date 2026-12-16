import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { errorText } from '../../components/common';
import type { FloorTicket } from '../../lib/posFloor';
import { useLanguage } from './terminalLanguage';

export type HandoverStaff = { membershipId: string; name: string; locked: boolean };
export interface FloorHandoverProps {
  tickets: FloorTicket[];
  staff: HandoverStaff[];
  online: boolean;
  transfer(ticket: FloorTicket, target: string): Promise<void>;
  refresh(): void;
}

export function FloorHandover({ tickets, staff, online, transfer, refresh }: FloorHandoverProps) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState('');
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ success: number; errors: string[] } | null>(null);
  const selected = tickets.filter(x => x.waiterMembershipId === source);
  const run = async () => {
    if (!online || !source || !target || source === target || !selected.length || busy) return;
    setBusy(true);
    const errors: string[] = [];
    let success = 0;
    for (const ticket of selected) {
      try { await transfer(ticket, target); success++; }
      catch (e) { errors.push(`#${ticket.number ?? ticket.id}: ${errorText(e)}`); }
    }
    setResult({ success, errors });
    refresh();
    setBusy(false);
  };
  const close = () => { if (!busy) { setOpen(false); setResult(null); setSource(''); setTarget(''); } };
  return <>
    <Button variant="outlined" onClick={() => setOpen(true)} disabled={!online}>{t('Adisyonları devret', 'Hand over tickets')}</Button>
    <Dialog open={open} onClose={close} fullWidth maxWidth="sm" aria-labelledby="handover-title">
      <DialogTitle id="handover-title">{t('Açık adisyonları devret', 'Hand over open tickets')}</DialogTitle>
      <DialogContent>
        {result ? <Stack spacing={1} sx={{ pt: 1 }}>
          <Alert severity={result.errors.length ? 'warning' : 'success'}>{result.success} {t('adisyon devredildi.', 'tickets transferred.')}</Alert>
          {result.errors.length > 0 && <><Typography>{t('Devredilemeyen adisyonlar:', 'Tickets not transferred:')}</Typography>{result.errors.map((e, i) => <Typography key={i} color="error">{e}</Typography>)}</>}
        </Stack> : <Stack spacing={2} sx={{ pt: 1 }}>
          <Typography>{t('Seçilen personelin açık adisyonları devredilir. Kilitli veya ödeme işlemi süren adisyonlar atlanır.', 'Open tickets for the selected staff member will be transferred. Locked tickets and tickets with payments in progress are skipped.')}</Typography>
          <TextField select label={t('Devreden', 'From')} value={source} onChange={e => setSource(e.target.value)} disabled={busy}>
            {staff.map(s => <MenuItem key={s.membershipId} value={s.membershipId}>{s.name}</MenuItem>)}
          </TextField>
          <TextField select label={t('Devralan', 'To')} value={target} onChange={e => setTarget(e.target.value)} disabled={busy}>
            {staff.filter(s => !s.locked && s.membershipId !== source).map(s => <MenuItem key={s.membershipId} value={s.membershipId}>{s.name}</MenuItem>)}
          </TextField>
          <Typography>{selected.length} {t('açık adisyon', 'open tickets')}</Typography>
          {!online && <Alert severity="warning">{t('Bağlantı gerekli.', 'Connection required.')}</Alert>}
        </Stack>}
      </DialogContent>
      <DialogActions><Button onClick={close} disabled={busy}>{result ? t('Kapat', 'Close') : t('Vazgeç', 'Cancel')}</Button>{!result && <Button variant="contained" onClick={() => void run()} disabled={busy || !online || !source || !target || target === source || !selected.length}>{busy ? t('Devrediliyor…', 'Transferring…') : t('Devret', 'Transfer')}</Button>}</DialogActions>
    </Dialog>
  </>;
}
