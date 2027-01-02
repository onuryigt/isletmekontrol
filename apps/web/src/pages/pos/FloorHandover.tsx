import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Checkbox, FormControlLabel, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { errorText } from '../../components/common';
import { fmtMoney } from '../../lib/format';
import type { FloorTicket } from '../../lib/posFloor';
import { useLanguage } from './terminalLanguage';

export type HandoverStaff = { membershipId: string; name: string; locked: boolean };
export interface FloorHandoverProps {
  tickets: (FloorTicket & { label?: string })[];
  /** Mesaiden çıkmış, açık adisyonu kalmış garsonlar. */
  left?: { membershipId: string; at: string }[];
  /** Uyarı araç çubuğunda, düğme "Görünüm" bölümünde durur; verilmezse ikisi birlikte. */
  show?: 'LEFT' | 'BUTTON';
  staff: HandoverStaff[];
  online: boolean;
  transfer(ticket: FloorTicket, target: string): Promise<void>;
  refresh(): void;
}

export function FloorHandover({ tickets, left = [], show, staff, online, transfer, refresh }: FloorHandoverProps) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState('');
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ success: number; errors: string[] } | null>(null);
  const [skipped, setSkipped] = useState<string[]>([]);
  const mine = tickets.filter(x => x.waiterMembershipId === source);
  const selected = mine.filter(x => !skipped.includes(x.id));
  const count = (id: string) => tickets.filter(x => x.waiterMembershipId === id).length;
  // Personel listesinden çıkmış garsonun adisyonu da devredilebilsin diye kaynak adisyonlardan okunur.
  const sources = [...new Map(tickets.flatMap(x => x.waiterMembershipId
    ? [[x.waiterMembershipId, staff.find(s => s.membershipId === x.waiterMembershipId)?.name ?? x.waiterName ?? '—'] as const] : []))]
    .map(([id, name]) => ({ id, name, count: count(id), gone: left.some(l => l.membershipId === id) }))
    .sort((a, b) => Number(b.gone) - Number(a.gone) || b.count - a.count);
  const gone = sources.filter(x => x.gone);
  const goneCount = gone.reduce((n, x) => n + x.count, 0);
  const openText = (n: number) => t('{n} açık adisyon', '{n} open tickets', { n });
  const pick = (id: string) => { setSource(id); setSkipped([]); if (id === target) setTarget(''); };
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
  const close = () => { if (!busy) { setOpen(false); setResult(null); pick(''); setTarget(''); } };
  return <>
    {show !== 'BUTTON' && gone.length > 0 && <Button variant="contained" color="warning" disabled={!online} sx={{ minHeight: 44 }} onClick={() => { pick(gone[0].id); setOpen(true); }}>
      {(gone.length === 1 ? t('{name} çıkış yaptı', '{name} clocked out', { name: gone[0].name }) : t('{n} kişi çıkış yaptı', '{n} people clocked out', { n: gone.length })) + ' · ' + openText(goneCount)}
    </Button>}
    {show !== 'LEFT' && <Button variant="outlined" onClick={() => setOpen(true)} disabled={!online}>{t('Adisyonları devret', 'Hand over tickets')}</Button>}
    <Dialog open={open} onClose={close} fullWidth maxWidth="sm" aria-labelledby="handover-title">
      <DialogTitle id="handover-title">{t('Açık adisyonları devret', 'Hand over open tickets')}</DialogTitle>
      <DialogContent>
        {result ? <Stack spacing={1} sx={{ pt: 1 }}>
          <Alert severity={result.errors.length ? 'warning' : 'success'}>{result.success} {t('adisyon devredildi.', 'tickets transferred.')}</Alert>
          {result.errors.length > 0 && <><Typography>{t('Devredilemeyen adisyonlar:', 'Tickets not transferred:')}</Typography>{result.errors.map((e, i) => <Typography key={i} color="error">{e}</Typography>)}</>}
        </Stack> : <Stack spacing={2} sx={{ pt: 1 }}>
          <Typography>{t('Seçilen personelin açık adisyonları devredilir. Kilitli veya ödeme işlemi süren adisyonlar atlanır.', 'Open tickets for the selected staff member will be transferred. Locked tickets and tickets with payments in progress are skipped.')}</Typography>
          <TextField select label={t('Devreden', 'From')} value={source} onChange={e => pick(e.target.value)} disabled={busy}>
            {sources.map(s => <MenuItem key={s.id} value={s.id}><Name name={s.name} note={[s.gone && t('Çıkış yaptı', 'Clocked out'), openText(s.count)].filter(Boolean).join(' · ')} /></MenuItem>)}
          </TextField>
          <TextField select label={t('Devralan', 'To')} value={target} onChange={e => setTarget(e.target.value)} disabled={busy}>
            {staff.filter(s => !s.locked && s.membershipId !== source).map(s => <MenuItem key={s.membershipId} value={s.membershipId}><Name name={s.name} note={openText(count(s.membershipId))} /></MenuItem>)}
          </TextField>
          {mine.length > 0 && <Stack sx={{ maxHeight: '32dvh', overflowY: 'auto' }}>
            {mine.map(x => <FormControlLabel key={x.id} sx={{ minHeight: 44, mr: 0 }} disabled={busy}
              control={<Checkbox checked={!skipped.includes(x.id)} onChange={(_, on) => setSkipped(on ? skipped.filter(id => id !== x.id) : [...skipped, x.id])} />}
              label={[`#${x.number}`, x.label, fmtMoney(x.total)].filter(Boolean).join(' · ')} />)}
          </Stack>}
          <Typography>{openText(selected.length)}</Typography>
          {!online && <Alert severity="warning">{t('Bağlantı gerekli.', 'Connection required.')}</Alert>}
        </Stack>}
      </DialogContent>
      <DialogActions><Button onClick={close} disabled={busy}>{result ? t('Kapat', 'Close') : t('Vazgeç', 'Cancel')}</Button>{!result && <Button variant="contained" onClick={() => void run()} disabled={busy || !online || !source || !target || target === source || !selected.length}>{busy ? t('Devrediliyor…', 'Transferring…') : t('Devret', 'Transfer')}</Button>}</DialogActions>
    </Dialog>
  </>;
}

function Name({ name, note }: { name: string; note: string }) {
  return <span><span>{name}</span><Typography component="span" variant="body2" color="text.secondary" sx={{ ml: 1 }}>{note}</Typography></span>;
}
