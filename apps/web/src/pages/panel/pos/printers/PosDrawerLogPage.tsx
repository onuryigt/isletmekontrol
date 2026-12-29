import RefreshIcon from '@mui/icons-material/Refresh';
import {
  Alert, Box, Button, Chip, MenuItem, Stack, Table, TableBody, TableCell, TableContainer,
  TableHead, TablePagination, TableRow, TextField, Typography,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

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
  businessName?: string;
  staffId?: string | null;
  terminalId?: string | null;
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
  pageSize?: number;
  staff?: { id: string | null; name: string | null }[];
  options?: {
    staff: { id: string; name: string }[];
    terminals: { id: string; name: string; branchName: string; branchId?: string; businessName?: string; removed?: boolean }[];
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

type Option = { id: string; name: string };
const none: Option = { id: '', name: '' };

// Aynı görünen iki seçeneği sıra değişse bile ayırt edebilmek için kimliğin
// yalnız ayırt etmeye yetecek son bölümünü ekle.
function distinct<T extends Option>(options: T[], group = (item: T) => item.name) {
  const names = new Map<string, string[]>();
  for (const option of options) {
    const key = group(option);
    if (!names.has(key)) names.set(key, []);
    names.get(key)!.push(option.id);
  }
  const lengths = new Map<string, number>();
  for (const [name, ids] of names) {
    if (ids.length < 2) continue;
    let length = 4;
    const max = ids.reduce((n, id) => Math.max(n, id.length), 0);
    while (length < max && new Set(ids.map(id => id.slice(-length))).size !== ids.length) length += 2;
    lengths.set(name, length);
  }
  return options.map(option => {
    const length = lengths.get(group(option));
    return length ? { ...option, name: option.name + ' · ' + option.id.slice(-length) } : option;
  });
}

// Sağdan sola formda etiketin dayandığı köşe ve yatay kayma birlikte döner.
const fieldLabels = {
  '[dir="rtl"] & .MuiInputLabel-outlined': {
    transformOrigin: 'top right',
    transform: 'translate(-14px, 9px) scale(1)',
    '&.MuiInputLabel-shrink': { transform: 'translate(-14px, -9px) scale(0.75)' },
  },
};

// Kayıt anındaki ada yalnız aynı adlı seçeneklerin ayıracını ekle.
function recordedName(name: string | null, id: string | null | undefined, options: Map<string, string>) {
  const label = id && options.get(id);
  return name && label?.startsWith(name + ' · ') ? label : name || '–';
}

function oldValidation(e: ApiError) {
  const messages = (e.details as { message?: unknown } | undefined)?.message;
  return [messages].flat().some(m => typeof m === 'string' && /^property (limit|offset|staffId|terminalId|reason|result) should not exist/.test(m));
}

export function PosDrawerLogPage() {
  const { units, branch, setBranchId } = usePosBranch();
  const { accountId } = useSession();
  if (units.query.isPending) return <Loading />;
  if (units.query.error) return <ErrorAlert error={units.query.error} />;
  if (!branch) return <NoUnits />;
  return <LogView key={accountId} branch={branch} units={units.branches} changeBranch={setBranchId} />;
}

function LogView({ branch, units, changeBranch }: {
  branch: PosUnitBranch; units: PosUnitBranch[]; changeBranch(id: string): void;
}) {
  const { api, accountId } = useSession();
  const [all, setAll] = useState(false);
  const [modern, setModern] = useState<boolean>();
  const [skipPages, setSkipPages] = useState(false);
  const [staff, setStaff] = useState(none);
  const [terminal, setTerminal] = useState(none);
  const staffId = staff.id;
  const terminalId = terminal.id;
  const [saleId, setSale] = useState<string>();
  const { id: branchId } = branch;
  const [selected, setSelected] = useState(branchId);
  const access = useAccess();
  const branches = useBranches(can(access.data, 'BRANCH_VIEW'));
  const businesses = useBusinesses(can(access.data, 'BUSINESS_VIEW'));
  const tz = useMemo(() => {
    const byBranch = new Map(branches.data?.map(b => [b.id, b.timezone]));
    const byBusiness = new Map(businesses.data?.map(b => [b.id, b.timezone]));
    const zoneOf = (b: PosUnitBranch) => b.timezone ?? byBranch.get(b.id) ?? byBusiness.get(b.businessId);
    const zone = zoneOf(branch);
    return safeZone(!all || units.every(b => zoneOf(b) === zone) ? zone : null);
  }, [all, branch, units, branches.data, businesses.data]);
  const [period, setPeriod] = useState<Period>('rolling');
  const [dates, setDates] = useState({ from: '', to: '' });
  const [reason, setReason] = useState('');
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [loaded, setLoaded] = useState({ page: 0, size: 25 });
  const pageButton = useRef<HTMLButtonElement | null>(null);
  const pagination = useRef<HTMLDivElement>(null);
  const [windowRange, setWindowRange] = useState<Pick<Log, 'from' | 'to'>>();
  const [size, setSize] = useState(25);
  const [now, setNow] = useState(() => new Date().toISOString());
  const today = zonedOf(now, tz).date;
  const custom = period === 'custom';
  // Tekrar açılan sekmede de takvim süzgecini şubenin gününe taşı.
  useEffect(() => {
    if (custom || period === 'rolling') return;
    const tick = () => {
      const instant = new Date().toISOString();
      if (zonedOf(instant, tz).date !== today) {
        setNow(instant);
        setPage(0);
      }
    };
    const midnight = Date.parse(zonedIso(shift(today, 1), '00:00', tz));
    const timer = window.setTimeout(tick, Math.max(1000, midnight - Date.now() + 50));
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('focus', tick);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', tick);
      window.removeEventListener('focus', tick);
    };
  }, [tz, today, custom, period]);
  // Ortak şube seçimi (adres ya da üst menü) değiştiğinde eski şubenin
  // fişini, kişi ve terminal kimliklerini yeni şubeye taşıma.
  if (selected !== branchId) {
    setSelected(branchId);
    setAll(false);
    setWindowRange(undefined);
    setSale(undefined);
    resetPage();
    if (modern === false && !skipPages) setModern(undefined);
  }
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
  if (skipPages && reason) params.set('reason', reason);
  if (skipPages && staffId) params.set('staffId', staffId);
  const base = '/pos/drawer/log?' + params.toString();
  params.set('limit', String(size));
  params.set('offset', String(page * size));
  if (reason) params.set('reason', reason);
  if (status) params.set('result', status);
  if (staffId) params.set('staffId', staffId);
  if (terminalId) params.set('terminalId', terminalId);
  const path = '/pos/drawer/log?' + params.toString();
  const initial = !reason && !status && !staffId && !terminalId && page === 0 && size === 25;
  const keyPath = initial || modern === false ? base : path;
  // Yalnız aynı kapsamın sayfası değişirken tabloyu yerinde tut. Şube,
  // dönem, süzgeç veya yetki değişince önceki satırları gösterme.
  const scope = JSON.stringify([
    accountId, all ? '*' : branchId, period, period === 'rolling' ? null : [from, to, tz], now,
    modern === false || (!reason && !status && !staffId && !terminalId)
      ? null : [reason, status, staffId, terminalId],
  ]);
  const q = useQuery<Log>({
    queryKey: ['pos6', accountId, keyPath, scope],
    enabled: selected === branchId && !issue && !!accountId,
    placeholderData: (previous, query) => query?.queryKey[3] === scope && previous?.options ? previous : undefined,
    queryFn: async ({ signal }) => {
      // Ara sürümde sonuç ve metin araması yerel. Sayfaları aynı zaman
      // aralığında oku. Çok büyük dönemlerde mevcut kısmi liste uyarısı kalır.
      async function readLegacy(first: Log) {
        const { total, pageSize, from, to } = first;
        if (first.options || !pageSize || !total || !from || !to || first.items.length !== pageSize || total <= pageSize) return first;
        const args = new URLSearchParams(base.split('?')[1]);
        args.set('from', from);
        args.set('to', to);
        const items = [...first.items];
        const ids = new Set(items.map(row => row.id));
        for (let skip = pageSize; skip < total && skip < 10 * pageSize && !signal.aborted; skip += pageSize) {
          args.set('skip', String(skip));
          const next = await api.get<Log>('/pos/drawer/log?' + args);
          if (next.options || next.from !== from || next.to !== to || next.total !== total || next.pageSize !== pageSize
            || next.items.length !== Math.min(pageSize, total - skip)) break;
          for (const row of next.items) ids.add(row.id);
          if (ids.size !== skip + next.items.length) break;
          items.push(...next.items);
        }
        return { ...first, items };
      }
      // Sürüm bilinmiyorsa ortak parametrelerle başla. İlk yanıt 1000
      // satıra kadar çıkabilir. Sayfalı sürümde yalnız görünür kısmı tut.
      if (modern !== true) {
        const old = await api.get<Log>(base);
        if (initial && old.options && typeof old.total === 'number' && !search.trim()) {
          return { ...old, items: old.items.slice(0, size) };
        }
        // Sunucu açık sayfada güncellenmiş olabilir. Sınır uygulanmamış
        // yanıtı göstermeden, seçili sayfa ve süzgeçlerle yeniden sor.
        if (!old.options || old.total === undefined) return readLegacy(old);
        if (search.trim()) throw new ApiError(400, t('Bu sürüm seçili süzgeçleri desteklemiyor. Bir şube seçip süzgeçleri temizleyin.'));
      }
      try { return await api.get<Log>(path); }
      catch (e) {
        if (!(e instanceof ApiError) || e.status !== 400) throw e;
        const downgrade = oldValidation(e);
        if (downgrade && (all || staffId || terminalId)) {
          throw new ApiError(400, t('Bu sürüm seçili süzgeçleri desteklemiyor. Bir şube seçip süzgeçleri temizleyin.'));
        }
        if (!all && downgrade) {
          const old = await api.get<Log>(base);
          // skip kullanan sürüm toplam ve sayfa boyu döndürür ama seçenekleri yoktur.
          if (!old.options && (old.total === undefined || (old.pageSize ?? 0) > 0)) return readLegacy(old);
        }
        throw e;
      }
    },
  });
  const log = issue || q.error || selected !== branchId ? undefined : q.data;
  const paged = !!log?.options && typeof log.total === 'number';
  useEffect(() => {
    if (!log || q.isPlaceholderData) return;
    setLoaded(prev => prev.page === page && prev.size === size ? prev : { page, size });
    setModern(paged);
    setSkipPages(!paged && !!log.pageSize && typeof log.total === 'number' && Array.isArray(log.staff));
    if (paged) setSearch('');
  }, [log, page, size, paged, q.isPlaceholderData]);
  const locale = currentLocale();
  const staffOptions = useMemo(() => distinct(log?.options?.staff ?? log?.staff?.flatMap(s => s.id ? [{ id: s.id, name: s.name || '–' }] : []) ?? []), [log]);
  const staffNames = useMemo(() => new Map(staffOptions.map(o => [o.id, o.name])), [staffOptions]);
  const terminalNames = useMemo(() => {
    const labels = distinct(log?.options?.terminals ?? [], s => JSON.stringify([s.businessName, s.branchName, s.name, !!s.removed]));
    return new Map(labels.map(s => [s.id, s.removed ? s.name + ' · ' + t('Kaldırıldı') : s.name]));
  }, [log, locale]);
  const terminalOptions = useMemo(() => distinct((log?.options?.terminals ?? []).map(s => ({
    id: s.id,
    name: [...(all ? [s.businessName, s.branchName] : []), terminalNames.get(s.id)].filter(Boolean).join(' · '),
  }))), [all, log, locale, terminalNames]);
  const summary = log?.summary;
  const needle = search.trim().toLocaleLowerCase(locale);
  const rows = useMemo(() => {
    if (paged && log) return log.items;
    return (log?.items ?? []).filter(item =>
      (!reason || item.reason === reason) && (!status || outcome(item) === status)
      && (!needle || [item.staffName, item.terminalName, item.note].some(v => v?.toLocaleLowerCase(locale).includes(needle))));
  }, [log, paged, needle, reason, status, locale]);
  const partial = !paged && !!log && (log.total ?? log.summary.total) > log.items.length;
  const total = paged ? (log?.total ?? rows.length) : rows.length;
  const visibleSize = q.isPlaceholderData ? loaded.size : size;
  const current = Math.min(q.isPlaceholderData ? loaded.page : page, Math.max(0, Math.ceil(total / visibleSize) - 1));
  useLayoutEffect(() => {
    if (q.isPlaceholderData) return;
    const button = pageButton.current;
    pageButton.current = null;
    // Son sayfada devre dışı kalan düğme odağını kaybeder. Beklerken
    // başka bir alana geçen kullanıcının odağını geri alma.
    if (button?.isConnected && button.disabled && (document.activeElement === button || document.activeElement === document.body)) {
      const other = button.parentElement?.querySelector<HTMLButtonElement>('button:enabled');
      (other ?? pagination.current?.querySelector<HTMLElement>('[role="combobox"]'))?.focus();
    }
    if (pagination.current?.contains(document.activeElement)) {
      pagination.current.scrollIntoView?.({ block: 'nearest' });
    }
  }, [log, current, visibleSize, q.isPlaceholderData]);
  useEffect(() => {
    if (log && !q.isPlaceholderData && current !== page) setPage(current);
  }, [log, current, page, q.isPlaceholderData]);
  function changePage(next: number) {
    // Yeni açılışlar sonraki sayfada satırları kaydırmasın. Saat sunucudan gelir.
    if (!windowRange && period === 'rolling' && paged && log?.from && log.to) {
      setWindowRange({ from: log.from, to: log.to });
    }
    setPage(next);
  }
  function resetPage() {
    setStaff(none);
    setTerminal(none);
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
      action={(units.length > 1 || modern || skipPages) && (
        <TextField select size="small" label={t('Şube')} value={all ? '*' : branchId} sx={{ ...fieldLabels, minWidth: 190, maxWidth: '100%' }}
          onChange={e => {
            const id = e.target.value;
            setSale(undefined);
            setAll(id === '*');
            setWindowRange(undefined);
            resetPage();
            if (id !== '*') changeBranch(id);
          }}>
          {(modern || skipPages) && <MenuItem value="*">{t('Tüm şubeler')}</MenuItem>}
          {units.map(b => <MenuItem key={b.id} value={b.id}>{b.businessName} · {b.name}</MenuItem>)}
        </TextField>
      )} />
    <Stack spacing={2}>
    <Stack spacing={1.5}>
      <Box sx={{ ...fieldLabels, display: 'grid', gap: 1.5, gridTemplateColumns: { xs: 'repeat(2,minmax(0,1fr))', sm: 'repeat(auto-fit,minmax(min(100%,175px),1fr))' } }}>
        <TextField select size="small" label={t('Tarih aralığı')} sx={{ gridColumn: { xs: '1/-1', sm: 'auto' } }} value={period} onChange={e => {
          setPage(0);
          const instant = new Date().toISOString();
          setNow(instant);
          if (e.target.value === 'custom') {
            const day = zonedOf(instant, tz).date;
            setDates(period === 'rolling' ? { from: day, to: day } : { from, to });
          }
          setWindowRange(undefined);
          setPeriod(e.target.value as Period);
        }}>
          {Object.entries(periods).map(([k, label]) => <MenuItem key={k} value={k}>{t(label)}</MenuItem>)}
        </TextField>
        {custom && (['from', 'to'] as const).map(key => (
          <TextField key={key} type="date" size="small" label={key === 'from' ? t('Başlangıç') : t('Bitiş')}
            value={dates[key]} error={!!issue} onChange={e => { setPage(0); setDates({ ...dates, [key]: e.target.value }); }}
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
        {(modern || skipPages) && (
          <TextField select size="small" label={t('Personel')} value={staffId} onChange={e => { setPage(0); setStaff(staffOptions.find(s => s.id === e.target.value) ?? none); }}>
            <MenuItem value="">{t('Tümü')}</MenuItem>
            {staffId && !staffOptions.some(s => s.id === staffId) && <MenuItem value={staffId}>{staff.name}</MenuItem>}
            {staffOptions.map(s => <MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>)}
          </TextField>
        )}
        {modern ? (
          <TextField select size="small" label={t('Terminal')} value={terminalId} onChange={e => { setPage(0); setTerminal(terminalOptions.find(s => s.id === e.target.value) ?? none); }}>
            <MenuItem value="">{t('Tümü')}</MenuItem>
            {terminalId && !terminalOptions.some(s => s.id === terminalId) && <MenuItem value={terminalId}>{terminal.name}</MenuItem>}
            {terminalOptions.map(s => <MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>)}
          </TextField>
        ) : modern === false && <TextField size="small" label={t('Personel, terminal veya not')} type="search" value={search}
          sx={{ gridColumn: { xs: '1/-1', sm: 'auto' } }} onChange={e => { setPage(0); setSearch(e.target.value); }} />}
      </Box>
      {issue && <Alert id="drawer-range-error" severity="warning">{issue}</Alert>}
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
        <Typography variant="body2" color="text.secondary" sx={{ flex: '1 1 200px' }}>
          {log?.from && log.to && <>{stamp(log.from)} – {stamp(log.to)} · </>}
          <bdi>{tz}</bdi>
        </Typography>
        {active && <Button onClick={() => { setReason(''); setStatus(''); setSearch(''); resetPage(); if (q.error) setNow(new Date().toISOString()); }}>{t('Süzgeçleri temizle')}</Button>}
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
      {!paged && (status || search || reason || partial) && <Typography role="status" variant="body2">{t('Dönem özeti değişmez. Eşleşen kayıt sayısı {n}.', { n: rows.length })}</Typography>}
      {!rows.length ? <Typography color="text.secondary">{t('Kayıt yok')}</Typography> : <>
        <TableContainer aria-busy={q.isPlaceholderData} sx={{ opacity: q.isPlaceholderData ? 0.55 : 1 }}>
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
                    {all && narrow && <Typography variant="body2" fontWeight={600}>{[item.businessName, item.branchName].filter(Boolean).join(' · ')}</Typography>}
                    {narrow && <Typography variant="body2" color="text.secondary">{recordedName(item.terminalName, item.terminalId, terminalNames)}</Typography>}
                  </TableCell>
                  {all && !narrow && <TableCell>{[item.businessName, item.branchName].filter(Boolean).join(' · ')}</TableCell>}
                  <TableCell sx={{ px: narrow ? 0.5 : 2 }}>
                    {reasonName(item.reason)}
                    {(!item.saleId || !canOpen) && item.ticketNumber != null && <Typography variant="body2">#{item.ticketNumber}</Typography>}
                    {item.saleId && canOpen && <Box>
                      <Button size="small" disabled={q.isPlaceholderData} onClick={() => setSale(item.saleId!)} sx={{ px: 0, minHeight: 44 }}>
                        {t('Fişi aç')}{item.ticketNumber != null && ' #' + item.ticketNumber}
                      </Button>
                    </Box>}
                    {narrow && <Typography variant="body2" color="text.secondary">{recordedName(item.staffName, item.staffId, staffNames)}</Typography>}
                  </TableCell>
                  {!narrow && <><TableCell>{recordedName(item.staffName, item.staffId, staffNames)}</TableCell><TableCell>{recordedName(item.terminalName, item.terminalId, terminalNames)}</TableCell><TableCell>{item.note || '–'}</TableCell></>}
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
        {total > 10 && <TablePagination ref={pagination} component="div" count={total} rowsPerPage={visibleSize} page={current}
          labelRowsPerPage={t('Sayfa başına satır')} rowsPerPageOptions={[10, 25, 50, 100]}
          labelDisplayedRows={({ from, to, count }) => from + '–' + to + ' / ' + count}
          onPageChange={(event, next) => {
            if (q.isPlaceholderData) return;
            pageButton.current = event?.currentTarget === document.activeElement ? event.currentTarget : null;
            changePage(next);
          }}
          onRowsPerPageChange={e => { setSize(Number(e.target.value)); changePage(0); }}
          sx={{ '& .MuiTablePagination-toolbar': { flexWrap: 'wrap', justifyContent: 'center', px: 0.5 } }} />}
      </>}
    </Section>}
    </Stack>
    {saleId && canOpen && <ReceiptDetailDialog saleId={saleId} onClose={() => setSale(undefined)} />}
  </>;
}
