import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, Stack, Typography } from '@mui/material';
import { ApiError } from '../../api/client';
import { errorText } from '../../components/common';
import type { FloorTable } from '../../lib/posFloor';
import { newOpId, type PosApi } from './posApi';
import { useLanguage } from './terminalLanguage';

export interface Booking {
  id: string;
  version: number;
  status: string;
  time: string;
  name: string;
  partySize: number;
  tables: { id: string; name: string }[];
  tableRemoved?: boolean;
  ticket?: { id: string; status: string } | null;
}
export interface SeatRequest {
  clientRequestId: string;
  version: number;
  tableIds: string[];
  ticketId?: string;
  newTicket?: true;
}
type Choice = { id: string; number: number; tableId: string; hidden?: boolean };

export function ReservationSeat({ api, tableId, summary, multi, onFatal, onClose, onOpen }: {
  api: PosApi['reservationSeat'];
  tableId: string;
  summary: NonNullable<FloorTable['reservation']>;
  multi: boolean;
  onFatal(err: unknown): boolean;
  onClose(): void;
  onOpen(id: string): void;
}) {
  const { t } = useLanguage();
  const [row, setRow] = useState<Booking>();
  const [problem, setProblem] = useState('');
  const [choices, setChoices] = useState<Choice[]>();
  const [retry, setRetry] = useState<SeatRequest>();
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const active = useRef(false);
  const fatal = useRef(onFatal);
  fatal.current = onFatal;
  const changed = t('Rezervasyon değişti. Masa planını yenileyin.', 'Reservation changed. Refresh the floor.');
  useEffect(() => {
    let current = true;
    active.current = true;
    void api.read(summary.id).then(r => {
      if (!current) return;
      if (!Number.isInteger(r.version) || r.id !== summary.id || r.status !== 'CONFIRMED' || r.tableRemoved || !r.tables.some(x => x.id === tableId)) {
        setProblem(changed);
        return;
      }
      setRow(r);
    }, err => {
      if (current && !fatal.current(err)) setProblem(errorText(err));
    });
    return () => { current = false; active.current = false; };
  }, [api, tableId, summary.id, changed]);

  async function seat(selection: Pick<SeatRequest, 'ticketId' | 'newTicket'> = {}) {
    if (!row || sending.current) return;
    sending.current = true;
    setBusy(true);
    setProblem('');
    // Masa sonradan taşınırsa sunucu başka masadaki adisyona bağlamayı reddetsin.
    const request = retry ?? { clientRequestId: newOpId(), version: row.version,
      tableIds: [tableId, ...row.tables.map(x => x.id).filter(id => id !== tableId)], ...selection };
    try {
      const result = await api.seat(row.id, request);
      if (!active.current) return;
      if (result.id === row.id && result.status === 'SEATED' && result.ticket?.status === 'OPEN' && result.ticket.id &&
          (!request.ticketId || request.ticketId === result.ticket.id)) {
        onOpen(result.ticket.id);
        return;
      }
      setRow(undefined);
      setProblem(changed);
    } catch (err) {
      if (!active.current || fatal.current(err)) return;
      setProblem(errorText(err));
      if (err instanceof ApiError && err.status === 409 && err.code === 'TABLE_OCCUPIED') {
        // Sunucu metninde başka personele ait adisyon numarası yer alabilir.
        setProblem(t('Bu masada açık adisyon var.', 'There is an open ticket at this table.'));
        const options = (err.details as { tickets?: Choice[] } | undefined)?.tickets;
        setChoices(Array.isArray(options) ? options.filter(x => !x.hidden && x.id && request.tableIds.includes(x.tableId)) : []);
        setRetry(undefined);
      } else if (!(err instanceof ApiError) || !err.status || err.status >= 500 || err.status === 408) {
        setRetry(request);
      } else {
        setRow(undefined);
      }
    } finally {
      sending.current = false;
      if (active.current) setBusy(false);
    }
  }

  const title = t('Rezervasyon', 'Reservation');
  return <Dialog open aria-label={title} fullWidth maxWidth="xs" onClose={busy ? undefined : onClose}>
    <DialogTitle>{title}</DialogTitle>
    <DialogContent dividers>
      <Stack spacing={2}>
        {(busy || (!row && !problem)) && <LinearProgress />}
        {row && <>
          <Typography variant="h6">{row.name} · {row.partySize} {t('kişi', 'guests')}</Typography>
          <Typography>{row.time} · {row.tables.map(x => x.name).join(', ')}</Typography>
        </>}
        {problem && <Alert severity="warning">{problem}</Alert>}
        {row && (retry ? <Button variant="contained" disabled={busy} onClick={() => void seat()}>{t('Tekrar dene', 'Retry')}</Button>
          : choices ? <>
            {choices.map(x => <Button key={x.id} disabled={busy} variant="outlined" sx={{ minHeight: 48 }}
              onClick={() => void seat({ ticketId: x.id })}>
              {row.tables.find(a => a.id === x.tableId)?.name} · {t('Adisyona bağla', 'Link to ticket')} #{x.number}
            </Button>)}
            {multi && <Button variant="contained" disabled={busy} sx={{ minHeight: 48 }} onClick={() => void seat({ newTicket: true })}>
              {t('Ayrı adisyon aç', 'Open separate ticket')}
            </Button>}
          </> : <Button variant="contained" sx={{ minHeight: 48 }} disabled={busy} onClick={() => void seat()}>
            {t('Misafiri oturt', 'Seat guests')}
          </Button>)}
      </Stack>
    </DialogContent>
    <DialogActions><Button disabled={busy} onClick={onClose}>{t('Kapat', 'Close')}</Button></DialogActions>
  </Dialog>;
}
