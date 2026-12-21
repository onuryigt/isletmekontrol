import RefreshIcon from '@mui/icons-material/Refresh';
import {
  Alert, Box, Button, Chip, MenuItem, Stack, Table, TableBody, TableCell, TableContainer,
  TableHead, TablePagination, TableRow, TextField, Typography,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';

import { ApiError } from '../../../../api/client';
import { ErrorAlert, Loading, PageHeader } from '../../../../components/common';
import { currentLocale, dateFormat, t, tx } from '../../../../i18n';
import { can } from '../../../../lib/permissions';
import { zonedIso, zonedOf } from '../../../../lib/posPromos';
import { useBranches, useBusinesses } from '../../../../lib/queries';
import { useAccess, useSession } from '../../../../lib/session';
import type { PosUnitBranch } from '../../../../lib/posPanel';
import { ReceiptDetailDialog } from '../../ReceiptDetail';
import { NoUnits, useNarrow, usePosBranch } from '../common';
import { Section } from '../KitchenPanel';

type Entry = {
  id: string;
  at: string;
  branchName?: string;
  ticketNumber?: number | null;
  saleId?: string | null;
  reason: string;
  note: string | null;
  staffName: string | null;
  terminalName: string | null;
  status: string;
  error: string | null;
};
type Log = {
  from: string;
  to: string;
  summary: { total: number; opened: number; noSaleOpened: number; failed: number };
  items: Entry[];
  total?: number;
  options?: {
    staff: { id: string; name: string }[];
    terminals: { id: string; name: string; branchName: string }[];
  };
};
const reasons: Record<string, string> = {
  NO_SALE: tx('Satışsız'), SALE: tx('Satış'), REFUND: tx('İade'), CASH_IN: tx('Para girişi'), CASH_OUT: tx('Para çıkışı'),
};
const periods = { rolling: tx('Son 24 saat'), today: tx('Bugün'), yesterday: tx('Dün'), week: tx('Son 7 gün'), custom: tx('Özel aralık') };
type Period = keyof typeof periods;
const results = { opened: tx('Açıldı'), waiting: tx('Bekliyor'), failed: tx('Başarısız') };
const outcome = (entry: Entry) => entry.status === 'OK' ? 'opened' : ['PENDING', 'SENT'].includes(entry.status) ? 'waiting' : 'failed';
const reasonName = (code: string) => Object.prototype.hasOwnProperty.call(reasons, code) ? t(reasons[code]) : code || '–';

// Önce takvim gününü ilerlet, sonra şube saatine çevir. Yaz saati günleri 24 saat olmayabilir.
function shift(date: string, days: number) {
  const day = new Date(date + 'T00:00:00Z');
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}

function validDay(date: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= '2000-01-01' && date <= '9998-12-31' && Number.isFinite(Date.parse(date)) && shift(date, 0) === date;
}

function safeZone(zone?: string | null) {
  if (zone) {
    try { return new Intl.DateTimeFormat(undefined, { timeZone: zone }).resolvedOptions().timeZone; }
    catch { /* Bilinmeyen bölge için cihazın saat dilimini açıkça göster. */ }
  }
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export function PosDrawerLogPage() {
  const { units, branch, setBranchId } = usePosBranch();
  const { accountId } = useSession();
  if (units.query.isPending) return <Loading />;
  if (units.query.error) return <ErrorAlert error={units.query.error} />;
  if (!branch) return <NoUnits />;
  return <LogView key={accountId + '-' + branch.id} branch={branch} units={units.branches} changeBranch={setBranchId} />;
}

function LogView({ branch, units, changeBranch }: {
  branch: PosUnitBranch; units: PosUnitBranch[]; changeBranch(id: string): void;
}) {
  const { api, accountId } = useSession();
  const [all, setAll] = useState(false);
  const [modern, setModern] = useState<boolean>();
  const [staffId, setStaff] = useState('');
  const [terminalId, setTerminal] = useState('');
  const [saleId, setSale] = useState<string>();
  const { id: branchId, businessId } = branch;
  const access = useAccess();
  const branches = useBranches(can(access.data, 'BRANCH_VIEW'));
  const businesses = useBusinesses(can(access.data, 'BUSINESS_VIEW'));
  const zone = branches.data?.find(b => b.id === branchId)?.timezone ?? businesses.data?.find(b => b.id === businessId)?.timezone;
  const tz = useMemo(() => safeZone(all ? null : zone), [all, zone]);
  const [period, setPeriod] = useState<Period>('rolling');
  const [dates, setDates] = useState({ from: '', to: '' });
  const [reason, setReason] = useState('');
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [windowRange, setWindowRange] = useState<Pick<Log, 'from' | 'to'>>();
  const [size, setSize] = useState(25);
  const [now, setNow] = useState(() => new Date().toISOString());
  const today = zonedOf(now, tz).date;
  const custom = period === 'custom';
  const from = custom ? dates.from : shift(today, period === 'week' ? -6 : period === 'yesterday' ? -1 : 0);
  const to = custom ? dates.to : period === 'yesterday' ? from : today;
  const days = (Date.parse(to) - Date.parse(from)) / 86400000 + 1;
  const issue = !validDay(from) || !validDay(to) ? t('Tarih seçin.')
    : from > to ? t('Bitiş tarihi başlangıçtan önce olamaz.')
    : days > 92 ? t('{n} gün seçili · En fazla {sinir} gün', { n: days, sinir: 92 }) : '';
  const params = new URLSearchParams();
  if (!all) params.set('branchId', branchId);
  if (period === 'rolling' && windowRange) {
    params.set('from', windowRange.from);
    params.set('to', windowRange.to);
  } else if (!issue && period !== 'rolling') {
    params.set('from', zonedIso(from, '00:00', tz));
    params.set('to', zonedIso(shift(to, 1), '00:00', tz));
  }
  const base = '/pos/drawer/log?' + params.toString();
  if (modern !== false) {
    params.set('limit', String(size));
    params.set('offset', String(page * size));
    if (reason) params.set('reason', reason);
    if (status) params.set('result', status);
    if (staffId) params.set('staffId', staffId);
    if (terminalId) params.set('terminalId', terminalId);
  }
  const path = '/pos/drawer/log?' + params.toString();
  // İlk sayfa eski ve yeni sunucuda aynı görünümü temsil eder.
  // Yeteneği öğrenince anahtar değişirse satırlar kaybolur ve aynı istek tekrarlanır.
  const initial = !reason && !status && !staffId && !terminalId && page === 0 && size === 25;
  const q = useQuery({
    queryKey: ['pos6', accountId, initial ? base : path, now], enabled: !issue && !!accountId,
    queryFn: async () => {
      try { return await api.get<Log>(path); }
      catch (e) {
        // Önceki sürüm yalnız şube ve tarih kabul eder. Yetki hatasında kapsamı değiştirme.
        if (modern === undefined && e instanceof ApiError && e.status === 400 && !all && initial) {
          const old = await api.get<Log>(base);
          if (!old.options && old.total === undefined) return old;
        }
        throw e;
      }
    },
  });
  const log = issue || q.error ? undefined : q.data;
  const paged = !!log?.options && typeof log.total === 'number';
  useEffect(() => {
    if (log) setModern(paged);
  }, [log, paged]);
  const summary = log?.summary;
  const locale = currentLocale();
  const needle = search.trim().toLocaleLowerCase(locale);
  const rows = useMemo(() => {
    if (paged && log) return log.items;
    return (log?.items ?? []).filter(item =>
      (!reason || item.reason === reason) && (!status || outcome(item) === status)
      && (!needle || [item.staffName, item.terminalName, item.note].some(v => v?.toLocaleLowerCase(locale).includes(needle))));
  }, [log, paged, needle, reason, status, locale]);
  const partial = !paged && !!log && log.summary.total > log.items.length;
  const total = paged ? (log?.total ?? rows.length) : rows.length;
  const current = Math.min(page, Math.max(0, Math.ceil(total / size) - 1));
  useEffect(() => {
    if (log && current !== page) setPage(current);
  }, [log, current, page]);
  function changePage(next: number) {
    // Yeni açılışlar sonraki sayfada satırları kaydırmasın. Saat sunucudan gelir.
    if (!windowRange && period === 'rolling' && paged && log?.from && log.to) {
      setWindowRange({ from: log.from, to: log.to });
    }
    setPage(next);
  }
  function resetPage() {
    setStaff('');
    setTerminal('');
    setPage(0);
  }
  const date = dateFormat({ timeZone: tz, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const stamp = (value: string) => Number.isFinite(Date.parse(value)) ? date.format(new Date(value)) : '–';
  const narrow = useNarrow();
  const active = !!(reason || status || search || staffId || terminalId);
  const canOpen = can(access.data, 'SALES_VIEW');
  const visible = paged ? rows : rows.slice(current * size, (current + 1) * size);
  return <>
    <PageHeader title={t('Çekmece kaydı')} subtitle={t('Kasa çekmecesinin açılma kayıtları')}
      action={(units.length > 1 || modern) && (
        <TextField select size="small" label={t('Şube')} value={all ? '*' : branchId} sx={{ minWidth: 190, maxWidth: '100%' }}
          onChange={e => {
            const id = e.target.value;
            setAll(id === '*');
            setWindowRange(undefined);
            resetPage();
            if (id !== '*') changeBranch(id);
          }}>
          {modern && <MenuItem value="*">{t('Tüm şubeler')}</MenuItem>}
          {units.map(b => <MenuItem key={b.id} value={b.id}>{b.businessName} · {b.name}</MenuItem>)}
        </TextField>
      )} />
    <Stack spacing={2}>
    <Stack spacing={1.5}>
      <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: 'repeat(2,minmax(0,1fr))', sm: 'repeat(auto-fit,minmax(min(100%,175px),1fr))' } }}>
        <TextField select size="small" label={t('Tarih aralığı')} sx={{ gridColumn: { xs: '1/-1', sm: 'auto' } }} value={period} onChange={e => {
          resetPage();
          setNow(new Date().toISOString());
          if (e.target.value === 'custom') setDates({ from, to });
          setWindowRange(undefined);
          setPeriod(e.target.value as Period);
        }}>
          {Object.entries(periods).map(([k, label]) => <MenuItem key={k} value={k}>{t(label)}</MenuItem>)}
        </TextField>
        {custom && (['from', 'to'] as const).map(key => (
          <TextField key={key} type="date" size="small" label={key === 'from' ? t('Başlangıç') : t('Bitiş')}
            value={dates[key]} error={!!issue} onChange={e => { resetPage(); setDates({ ...dates, [key]: e.target.value }); }}
            slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: '2000-01-01', max: '9998-12-31', 'aria-describedby': issue ? 'drawer-range-error' : undefined } }} />
        ))}
        <TextField select size="small" label={t('Neden')} disabled={modern === undefined} value={reason} onChange={e => { setPage(0); setReason(e.target.value); }}>
          <MenuItem value="">{t('Tümü')}</MenuItem>
          {Object.keys(reasons).map(k => <MenuItem key={k} value={k}>{reasonName(k)}</MenuItem>)}
        </TextField>
        <TextField select size="small" label={t('Sonuç')} disabled={modern === undefined} value={status} onChange={e => { setPage(0); setStatus(e.target.value); }}>
          <MenuItem value="">{t('Tümü')}</MenuItem>
          {Object.entries(results).map(([k, label]) => <MenuItem key={k} value={k}>{t(label)}</MenuItem>)}
        </TextField>
        {modern ? <>
          <TextField select size="small" label={t('Personel')} value={staffId} onChange={e => { setPage(0); setStaff(e.target.value); }}>
            <MenuItem value="">{t('Tümü')}</MenuItem>
            {staffId && !log?.options?.staff.some(s => s.id === staffId) && <MenuItem value={staffId}>–</MenuItem>}
            {log?.options?.staff.map(s => <MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>)}
          </TextField>
          <TextField select size="small" label={t('Terminal')} value={terminalId} onChange={e => { setPage(0); setTerminal(e.target.value); }}>
            <MenuItem value="">{t('Tümü')}</MenuItem>
            {terminalId && !log?.options?.terminals.some(s => s.id === terminalId) && <MenuItem value={terminalId}>–</MenuItem>}
            {log?.options?.terminals.map(s => <MenuItem key={s.id} value={s.id}>{all ? s.branchName + ' · ' : ''}{s.name}</MenuItem>)}
          </TextField>
        </> : modern === false && <TextField size="small" label={t('Personel, terminal veya not')} type="search" value={search}
          sx={{ gridColumn: { xs: '1/-1', sm: 'auto' } }} onChange={e => { setPage(0); setSearch(e.target.value); }} />}
      </Box>
      {issue && <Alert id="drawer-range-error" severity="warning">{issue}</Alert>}
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
        <Typography variant="body2" color="text.secondary" sx={{ flex: '1 1 200px' }}>
          {log?.from && log.to && <>{stamp(log.from)} – {stamp(log.to)} · </>}
          <bdi>{tz}</bdi>
        </Typography>
        {active && <Button onClick={() => { setReason(''); setStatus(''); setSearch(''); resetPage(); }}>{t('Süzgeçleri temizle')}</Button>}
        <Button startIcon={<RefreshIcon />} disabled={!!issue || q.isFetching} onClick={() => {
          setNow(new Date().toISOString());
          setPage(0);
          setWindowRange(undefined);
        }}>{t('Yenile')}</Button>
      </Stack>
    </Stack>
    {q.isLoading && <Loading />}
    <ErrorAlert error={q.error} />
    {summary && log && <Section title={t('Satışsız açılış · {n}', { n: summary.noSaleOpened })} tour="g-cekmece-kaydi-liste">
      <Typography>{t('{n} istek · {acilis} açılış · {hata} hata', { n: summary.total, acilis: summary.opened, hata: summary.failed })}</Typography>
      {partial && <Alert severity="warning">{t('Süzgeçler yalnızca son {n} kaydı tarar. Tüm kayıtları görmek için tarih aralığını daraltın.', { n: log.items.length })}</Alert>}
      {!paged && (active || partial) && <Typography role="status" variant="body2">{t('Dönem özeti değişmez. Eşleşen kayıt sayısı {n}.', { n: rows.length })}</Typography>}
      {!rows.length ? <Typography color="text.secondary">{t('Kayıt yok')}</Typography> : <>
        <TableContainer>
          <Table size="small" aria-label={t('Çekmece kaydı')} sx={{ tableLayout: narrow ? 'fixed' : 'auto' }}>
            <TableHead><TableRow>
              <TableCell>{t('Tarih')}</TableCell>{all && !narrow && <TableCell>{t('Şube')}</TableCell>}<TableCell>{t('Neden')}</TableCell>
              {!narrow && <><TableCell>{t('Personel')}</TableCell><TableCell>{t('Terminal')}</TableCell><TableCell>{t('Not')}</TableCell></>}
              <TableCell>{t('Sonuç')}</TableCell>
            </TableRow></TableHead>
            <TableBody>
              {visible.map(item => {
                const state = outcome(item);
                return <TableRow key={item.id}>
                  <TableCell sx={{ px: narrow ? 0.5 : 2 }}>
                    {stamp(item.at)}
                    {all && narrow && <Typography variant="body2" fontWeight={600}>{item.branchName}</Typography>}
                    {narrow && <Typography variant="body2" color="text.secondary">{item.terminalName || '–'}</Typography>}
                  </TableCell>
                  {all && !narrow && <TableCell>{item.branchName}</TableCell>}
                  <TableCell sx={{ px: narrow ? 0.5 : 2 }}>
                    {reasonName(item.reason)}
                    {item.saleId && canOpen && <Box>
                      <Button size="small" onClick={() => setSale(item.saleId!)} sx={{ px: 0, minHeight: 44 }}>
                        {t('Fişi aç')}{item.ticketNumber != null && ' #' + item.ticketNumber}
                      </Button>
                    </Box>}
                    {narrow && <Typography variant="body2" color="text.secondary">{item.staffName || '–'}</Typography>}
                  </TableCell>
                  {!narrow && <><TableCell>{item.staffName || '–'}</TableCell><TableCell>{item.terminalName || '–'}</TableCell><TableCell>{item.note || '–'}</TableCell></>}
                  <TableCell sx={{ px: narrow ? 0.5 : 2 }}>
                    <Chip label={t(results[state])} size="small" color={state === 'opened' ? 'success' : state === 'waiting' ? 'default' : 'error'}
                      sx={{ maxWidth: '100%', height: 'auto', '& .MuiChip-label': { whiteSpace: 'normal', py: 0.35 } }} />
                    {item.error && <Typography variant="body2" color="error">{item.error}</Typography>}
                    {narrow && item.note && <Typography variant="body2">{item.note}</Typography>}
                  </TableCell>
                </TableRow>;
              })}
            </TableBody>
          </Table>
        </TableContainer>
        {total > 10 && <TablePagination component="div" count={total} rowsPerPage={size} page={current}
          labelRowsPerPage={t('Sayfa başına satır')} rowsPerPageOptions={[10, 25, 50, 100]}
          labelDisplayedRows={({ from, to, count }) => from + '–' + to + ' / ' + count}
          onPageChange={(_, next) => changePage(next)}
          onRowsPerPageChange={e => { setSize(Number(e.target.value)); changePage(0); }}
          sx={{ '& .MuiTablePagination-toolbar': { flexWrap: 'wrap', justifyContent: 'center', px: 0.5 } }} />}
      </>}
    </Section>}
    </Stack>
    {saleId && canOpen && <ReceiptDetailDialog saleId={saleId} onClose={() => setSale(undefined)} />}
  </>;
}
