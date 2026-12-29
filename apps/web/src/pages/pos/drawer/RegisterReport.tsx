import { ticketStateLabel } from './reportTicketState';
import RefreshIcon from '@mui/icons-material/Refresh';
import { IconButton, useMediaQuery, Alert, Box, Button, CircularProgress, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../../../api/client';
import { errorText } from '../../../components/common';
import type { PosApi } from '../posApi';
import { useLanguage } from '../terminalLanguage';
import { Report, useReportView, wrap } from './Report';
import type { PendingPrint } from './ReportPrint';
import { readPrint, reportPrintKey } from './pendingReportPrint';
import type { ReportQuery } from './ReportLists.types';
import { localInput, type State, type Stats } from './types';

type Props = { api: PosApi; state: State; memberId?: string; lock(): void };
type Filter = Required<Omit<ReportQuery, 'scope' | 'ticketState'>> & { ticketState: NonNullable<ReportQuery['ticketState']> | '' };
type Request = { query: ReportQuery; filter: Filter };

function branchQuery(filter: Filter): ReportQuery {
  const query: ReportQuery = { scope: 'branch' };
  for (const key of ['from', 'to', 'memberId', 'terminalId', 'areaId'] as const) {
    if (filter[key]) query[key] = filter[key];
  }
  if (filter.ticketState) query.ticketState = filter.ticketState;
  return query;
}

export function RegisterReport({ api, state, memberId, lock }: Props) {
  const { t } = useLanguage();
  const compact = useMediaQuery('(max-width:599px)');
  const [expanded, setExpanded] = useState(false);
  const dayFilter: Filter = {
    from: localInput(state.from, state.timezone), to: localInput(state.to, state.timezone),
    memberId: '', terminalId: '', areaId: '', ticketState: '',
  };
  const [filter, setFilter] = useState<Filter>(dayFilter);
  const [request, setRequest] = useState<Request>(() => ({ query: { scope: state.canApprove && state.canReport ? 'branch' : 'shift' }, filter }));
  const [ready, setReady] = useState<{ request: Request; stats: Stats }>();
  const [error, setError] = useState('');
  const [legacyBusy, setLegacyBusy] = useState(false);
  const [notice, setNotice] = useState('');
  // Rapor yüklenirken eski tutarlar ekrandan kalkar. Tekrar için yeni
  // numara üretme. İlk istek yalnız kasiyer tekrar isterse gönderilir.
  const printKey = reportPrintKey(memberId, state.id, state.day, state.session?.id);
  const [pending, remember] = useState<PendingPrint | undefined>(() => {
    const job = readPrint(printKey);
    return job ? { job } : undefined;
  });
  const view = useReportView();
  const sending = useRef(false);
  const data = ready?.request === request ? ready.stats : undefined;
  const loading = !data && !error;

  const denied = (e: unknown) => {
    if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
      setReady(undefined);
      setError(errorText(e));
      if (e.status === 401) lock();
    }
  };

  // Her cevap yalnız kendi isteği ile görüntülenir. Süzgeç kutularında henüz
  // uygulanmamış değişiklikler fişe veya rapor başlığına karışmaz.
  useEffect(() => {
    let live = true;
    const params = new URLSearchParams(request.query);
    void api.drawer.get<Stats>('/reports/x?' + params).then(stats => {
      if (!live) return;
      if ((stats.applied?.ticketState ?? undefined) !== request.query.ticketState) {
        setError(t('Adisyon durumu doğrulanamadı. Raporu yenileyin.', 'Ticket status could not be verified. Refresh the report.'));
        return;
      }
      setReady({ request, stats });
    }, e => {
      if (!live) return;
      setError(errorText(e));
      if (e instanceof ApiError && e.status === 401) lock();
    });
    return () => { live = false; };
  }, [api, request, lock, t]);

  const load = (query: ReportQuery, snapshot = filter) => {
    if (query !== request.query) setExpanded(false);
    setReady(undefined);
    setNotice('');
    setError('');
    setRequest({ query, filter: snapshot });
  };
  const oldPrint = async () => {
    if (sending.current || !data) return;
    sending.current = true;
    setLegacyBusy(true);
    setError('');
    setNotice('');
    try {
      const params = new URLSearchParams({ ...request.query, print: 'yes' });
      await api.drawer.get('/reports/x?' + params);
      setNotice(t('X raporu yazdırma kuyruğunda.', 'X report queued.'));
    } catch (e) {
      setError(errorText(e));
      denied(e);
    } finally {
      sending.current = false;
      setLegacyBusy(false);
    }
  };
  const dirty = (Object.keys(filter) as (keyof Filter)[]).some(key => request.filter[key] !== filter[key]);
  const disabled = loading || legacyBusy;
  const shift = request.query.scope === 'shift';
  const branchDay = !shift && !request.query.from && !request.query.to && !request.query.memberId && !request.query.terminalId && !request.query.areaId && !request.query.ticketState;
  const changeScope = (scope: ReportQuery['scope']) => {
    setFilter(dayFilter);
    load({ scope }, dayFilter);
  };
  return <Stack spacing={1.75} sx={{ minWidth: 0 }}>
    {(!compact || expanded) && <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 195px), 1fr))' }}>
      {(['from', 'to'] as const).map((key, i) =>
        <TextField key={key} type="datetime-local" label={i ? t('Bitiş', 'End') : t('Başlangıç', 'Start')}
          value={filter[key]} onChange={e => setFilter({ ...filter, [key]: e.target.value })} slotProps={{ inputLabel: { shrink: true } }}/>)}
      {(['memberId', 'terminalId'] as const).map((key, i) =>
        <TextField key={key} select label={i ? t('Terminal', 'Terminal') : t('Personel', 'Staff')} value={filter[key]}
          onChange={e => setFilter({ ...filter, [key]: e.target.value })}>
          <MenuItem value="">{t('Tümü', 'All')}</MenuItem>
          {(i ? state.terminals : state.people).map(p => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
        </TextField>)}
      {!!state.reportTicketStates?.length && <TextField select label={t('Adisyon durumu', 'Ticket status')} value={filter.ticketState}
        onChange={e => setFilter({ ...filter, ticketState: e.target.value as Filter['ticketState'] })}>
        <MenuItem value="">{t('Tümü', 'All')}</MenuItem>
        {state.reportTicketStates.map(status => <MenuItem key={status} value={status}>{ticketStateLabel(status, t)}</MenuItem>)}
      </TextField>}
      {!!state.reportAreas?.length && <TextField select label={t('Salon', 'Area')} value={filter.areaId}
        onChange={e => setFilter({ ...filter, areaId: e.target.value })}>
        <MenuItem value="">{t('Tümü', 'All')}</MenuItem>
        {state.reportAreas.map(a => <MenuItem key={a.id} value={a.id}>{a.name}</MenuItem>)}
      </TextField>}
    </Box>}
    <Box sx={wrap}>
      {compact && <Button variant="outlined" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{t('Filtreler', 'Filters')}</Button>}
      {(!compact || expanded) && <Button variant="contained"  disabled={disabled} onClick={() => load(branchQuery(filter))}>{t('Filtrele', 'Filter')}</Button>}
      <Button variant={branchDay ? 'contained' : 'outlined'} aria-pressed={branchDay} disabled={disabled}
        onClick={() => changeScope('branch')}>{t('Şube geneli', 'Whole branch')}</Button>
      <Button variant={shift ? 'contained' : 'outlined'} aria-pressed={shift} disabled={disabled}
        onClick={() => changeScope('shift')}>{t('Vardiyam', 'My shift')}</Button>
      <IconButton aria-label={t('Yenile', 'Refresh')} sx={{ height: 44, width: 44 }} disabled={disabled}
        onClick={() => load(request.query, request.filter)}><RefreshIcon/></IconButton>
      {!data?.products && <Button disabled={!data || disabled || !!pending} onClick={oldPrint}>{t('Yazdır', 'Print')}</Button>}
    </Box>
    {loading && <Stack direction="row" alignItems="center" spacing={1} role="status">
      <CircularProgress size={20}/><Typography>{t('Rapor hazırlanıyor…', 'Preparing report…')}</Typography>
    </Stack>}
    {error && <Alert severity="error">{error}</Alert>}
    {!!notice && <Alert severity="info" role="status">{notice}</Alert>}
    {data && <>
      {dirty && <Typography color="text.secondary" variant="body2" role="status">
        {t('Fiş, ekrandaki son sonuca göre basılır.', 'The receipt uses the last displayed results.')}
      </Typography>}
      <Report data={data} view={view} printing={{ api, query: request.query, dirty, denied, pending, remember, printKey, people: state.people, terminals: state.terminals, areas: state.reportAreas, printers: state.reportPrinters }}/>
    </>}
  </Stack>;
}
