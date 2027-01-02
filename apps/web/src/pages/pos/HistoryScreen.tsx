import { FiscalTools } from './FiscalTools';
/**
 * D1-2: "Önceki adisyonlar" (Kardo `/receipt_history`). Şubenin kapanmış
 * adisyonları sayfalı; tarih aralığı, durum, masa, personel, ödeme yöntemi
 * ve numara süzgeçleri adreste durur (yenilemede ve paylaşılan bağlantıda
 * korunur). Sütunlar: Adisyon No, Masa, Ürünler, Ürün toplamı, Tutar,
 * Ödeme toplamı, Kapanma, İşlemler. Satır detayı fiş görünümü; açan ve
 * kapatan, fiyat değişiklikleri, ödemeler, çıkarılan kalemler, işlem
 * geçmişi. Tekrar yazdırma, yeniden açma ve iade ilgili servisleri kullanır.
 */
import type { ClosedAction } from './payment/usePayments';
import { paymentStatus, statusText } from './payment/paymentModel';
import { useStationEvents } from './kds/TerminalKitchen';
import CloseIcon from '@mui/icons-material/Close';
import CloudOffIcon from '@mui/icons-material/CloudOff';
import FilterAltOffOutlinedIcon from '@mui/icons-material/FilterAltOffOutlined';
import LockOpenOutlinedIcon from '@mui/icons-material/LockOpenOutlined';
import PrintOutlinedIcon from '@mui/icons-material/PrintOutlined';
import RefreshIcon from '@mui/icons-material/Refresh';
import ReceiptLongOutlinedIcon from '@mui/icons-material/ReceiptLongOutlined';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  Divider,
  Drawer,
  IconButton,
  MenuItem,
  Pagination,
  Skeleton,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
  useMediaQuery,
} from '@mui/material';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { errorText } from '../../components/common';
import { posPhrase } from '../../lib/posPhrases';
import { useDs } from '../../design/ds';
import { FONT_DISPLAY } from '../../design/tokens';
import { fmtNumber, fmtRecordedMoney, recordedCurrency } from '../../lib/format';
import { branchTime, type ReceiptDetail, type ReceiptFilter, type ReceiptPage, type ReceiptRow, defaultFilter, diffBadge, filterToQuery, itemsText } from '../../lib/posD1a';
import { SALE_MARKS, searchAmount } from '../../lib/saleSearch';
import { useOskField } from './OnScreenKeyboard';
import { useLanguage, useSharedLocale } from './terminalLanguage';

type Say = ReturnType<typeof useLanguage>['t'];
import { childRows } from './TicketPanel';
import { TillLinkRow } from './TillLinkRow';
import { displayNumberSx } from './ui';

export const HISTORY_PAGE_SIZE = 20;
/** Boş değerde "Tümü" görünsün, etiket yukarıda dursun. */
const SELECT_SLOT = { inputLabel: { shrink: true }, select: { displayEmpty: true } } as const;

export interface HistoryOptions {
  staff: { membershipId: string; name: string }[];
  tables: { id: string; name: string }[];
  methods: { id: string; name: string }[];
}

const dateTime = (iso: string | null, timeZone: string | undefined, locale: string) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return `${d.toLocaleDateString(locale, { timeZone, day: '2-digit', month: '2-digit' })} ${branchTime(iso, timeZone)}`;
};

interface ReceiptActions {
  onAction?(action: ClosedAction): void;
  onReprint(id: string): Promise<string>;
}

export function HistoryScreen({
  allowDates = true,
  revision = 0,
  onAction,
  onReprint,
  open,
  filter,
  detailId,
  options,
  timeZone,
  load,
  loadDetail,
  onFilter,
  onDetail,
  onClose,
}: ReceiptActions & {
  allowDates?: boolean;
  revision?: number;
  open: boolean;
  filter: ReceiptFilter;
  detailId: string | null;
  options: HistoryOptions;
  /** Şubenin saat dilimi ("bugün" ve varsayılan süzgeç). */
  timeZone?: string;
  load(query: string): Promise<ReceiptPage>;
  loadDetail(id: string): Promise<ReceiptDetail>;
  onFilter(f: ReceiptFilter): void;
  onDetail(id: string | null): void;
  onClose(): void;
}) {
  const { t: tr } = useLanguage();
  const ds = useDs();
  // Dar ekranda kart liste, genişte tablo (ölçüm yoksa tablo).
  const wide = !useMediaQuery('(max-width:899.95px)');
  const [data, setData] = useState<ReceiptPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [tick, setTick] = useState(0);
  const seq = useRef(0);
  // Ayrıntı kapatılıp tekrar açılsa da aynı fiş için devam eden baskıyı bekle.
  const prints = useRef(new Map<string, Promise<string>>());
  const [cooling, setCooling] = useState<ReadonlySet<string>>(new Set());
  const reprintOnce = (id: string) => {
    const current = prints.current.get(id);
    if (current) return current;
    const request = onReprint(id).finally(() => {
      // Köprü uyarısı da kuyruğa alınmış bir fişe ait olabilir.
      setCooling(ids => new Set(ids).add(id));
      window.setTimeout(() => {
        prints.current.delete(id);
        setCooling(ids => {
          const next = new Set(ids);
          next.delete(id);
          return next;
        });
      }, 2000);
    });
    prints.current.set(id, request);
    return request;
  };
  const query = useMemo(() => filterToQuery(filter, HISTORY_PAGE_SIZE), [filter]);

  useEffect(() => {
    if (!open) return;
    const mine = ++seq.current;
    setData(null);
    setLoading(true);
    setError(null);
    load(query).then(
      (d) => {
        if (mine !== seq.current) return;
        setData(d);
        setLoading(false);
      },
      (err) => {
        if (mine !== seq.current) return;
        setError(err);
        setLoading(false);
      },
    );
  }, [open, query, load, tick, revision]);

  const set = useCallback((patch: Partial<ReceiptFilter>) => onFilter({ ...filter, page: 1, ...patch }), [filter, onFilter]);
  const filtered = useMemo(() => {
    const d = defaultFilter(new Date(), timeZone);
    return (allowDates && (filter.from !== d.from || filter.to !== d.to)) || !!(filter.table || filter.staff || filter.method || filter.status || filter.number || filter.offline || filter.amount || filter.amountTo || filter.marks.length);
  }, [filter, timeZone, allowDates]);

  return (
    <Dialog open={open} onClose={onClose} fullScreen aria-labelledby="pos-history-title" slotProps={{ paper: { sx: { bgcolor: ds.bg } } }}>
      <Box sx={{ height: 'var(--rp-screen-height, 100dvh)', display: 'grid', gridTemplateRows: 'auto auto minmax(0,1fr) auto' }}>
        <Stack direction="row" alignItems="center" spacing={1} component="header" sx={{ px: { xs: 1.5, sm: 2 }, minHeight: 60, bgcolor: ds.surface, borderBottom: `1px solid ${ds.line}` }}>
          <ReceiptLongOutlinedIcon sx={{ color: ds.ink2 }} />
          <Typography id="pos-history-title" component="h1" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, fontSize: 20, flex: 1 }} noWrap>
            {tr('Önceki adisyonlar', 'Previous tickets')}
          </Typography>
          <Button variant="outlined" color="inherit" startIcon={<RefreshIcon />} onClick={() => setTick((n) => n + 1)} disabled={loading} sx={{ borderColor: ds.line2, minHeight: 44 }}>
            {tr('Yenile', 'Refresh')}
          </Button>
          <IconButton onClick={onClose} aria-label={tr('Kapat', 'Close')} sx={{ width: 44, height: 44 }}>
            <CloseIcon />
          </IconButton>
        </Stack>

        <Box role="search" aria-label={tr('Süzgeçler', 'Filters')} sx={{ px: { xs: 1.5, sm: 2 }, py: 1.5, display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, minmax(0,1fr))', lg: '150px 150px repeat(5, minmax(0,1fr)) 120px auto' }, alignItems: 'center', borderBottom: `1px solid ${ds.line}` }}>
          {allowDates && <>
            <TextField size="small" type="date" label={tr('Başlangıç', 'Start')} value={filter.from} onChange={(e) => e.target.value && set({ from: e.target.value })} slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: filter.to } }} />
            <TextField size="small" type="date" label={tr('Bitiş', 'End')} value={filter.to} onChange={(e) => e.target.value && set({ to: e.target.value })} slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: filter.from } }} />
          </>}
          <TextField size="small" select label={tr('Durum', 'Status')} slotProps={SELECT_SLOT} value={filter.status} onChange={(e) => set({ status: e.target.value as ReceiptFilter['status'] })}>
            <MenuItem value="">{tr('Tümü', 'All')}</MenuItem>
            <MenuItem value="PAID">{tr('Ödenen', 'Paid')}</MenuItem>
            <MenuItem value="CANCELLED">{tr('İptal', 'Cancelled')}</MenuItem>
          </TextField>
          <TextField size="small" select label={tr('Çevrimdışı', 'Offline')} slotProps={SELECT_SLOT} value={filter.offline} onChange={(e) => set({ offline: e.target.value as ReceiptFilter['offline'] })}>
            <MenuItem value="">{tr('Tümü', 'All')}</MenuItem>
            <MenuItem value="only">{tr('Yalnız çevrimdışı', 'Offline only')}</MenuItem>
            <MenuItem value="exclude">{tr('Çevrimdışı hariç', 'Without offline')}</MenuItem>
          </TextField>
          <TextField size="small" select label={tr('Masa', 'Table')} slotProps={SELECT_SLOT} value={filter.table} onChange={(e) => set({ table: e.target.value })}>
            <MenuItem value="">{tr('Tümü', 'All')}</MenuItem>
            <MenuItem value="QUICK">{tr('Masasız (hızlı satış)', 'No table (quick sale)')}</MenuItem>
            {filter.table && filter.table !== 'QUICK' && !options.tables.some(v => v.id === filter.table) && <MenuItem value={filter.table}>{tr('Kayıtlı masa', 'Saved table')}</MenuItem>}
            {options.tables.map((t) => (
              <MenuItem key={t.id} value={t.id}>
                {t.name}
              </MenuItem>
            ))}
          </TextField>
          <TextField size="small" select label={tr('Personel', 'Staff')} slotProps={SELECT_SLOT} value={filter.staff} onChange={(e) => set({ staff: e.target.value })}>
            <MenuItem value="">{tr('Tümü', 'All')}</MenuItem>
            {filter.staff && !options.staff.some(v => v.membershipId === filter.staff) && <MenuItem value={filter.staff}>{tr('Kayıtlı personel', 'Saved staff member')}</MenuItem>}
            {options.staff.map((s) => (
              <MenuItem key={s.membershipId} value={s.membershipId}>
                {s.name}
              </MenuItem>
            ))}
          </TextField>
          <TextField size="small" select label={tr('Ödeme yöntemi', 'Payment method')} slotProps={SELECT_SLOT} value={filter.method} onChange={(e) => set({ method: e.target.value })}>
            <MenuItem value="">{tr('Tümü', 'All')}</MenuItem>
            {filter.method && !options.methods.some(v => v.id === filter.method) && <MenuItem value={filter.method}>{tr('Kayıtlı yöntem', 'Saved method')}</MenuItem>}
            {options.methods.map((m) => (
              <MenuItem key={m.id} value={m.id}>
                {m.name}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            size="small"
            label={tr('Adisyon no', 'Ticket no.')}
            value={filter.number}
            onChange={(e) => set({ number: e.target.value.replace(/\D/g, '').slice(0, 8) })}
            slotProps={{ htmlInput: { inputMode: 'numeric' } }}
          />
          <Button color="inherit" startIcon={<FilterAltOffOutlinedIcon />} disabled={!filtered} onClick={() => onFilter(defaultFilter(new Date(), timeZone))} sx={{ minHeight: 40, justifySelf: 'start' }}>
            {tr('Temizle', 'Clear')}
          </Button>
          <SaleSearch filter={filter} set={set} />
        </Box>

        <Box sx={{ minHeight: 0, overflow: 'auto', px: { xs: 1, sm: 2 }, py: 1.5 }} aria-busy={loading || undefined}>
          {error ? (
            <Alert severity="warning" action={<Button color="inherit" onClick={() => setTick((n) => n + 1)}>{tr('Yeniden dene', 'Try again')}</Button>}>
              {tr('Adisyonlar yüklenemedi:', 'Tickets could not be loaded:')} {posPhrase(errorText(error), tr)}
            </Alert>
          ) : !data ? (
            <Stack spacing={1}>
              {[0, 1, 2, 3, 4].map((i) => (
                <Skeleton key={i} variant="rounded" height={wide ? 48 : 96} />
              ))}
            </Stack>
          ) : !data.rows.length ? (
            <Box sx={{ textAlign: 'center', py: 8, color: ds.ink3 }}>
              <ReceiptLongOutlinedIcon sx={{ fontSize: 48, mb: 1 }} />
              <Typography fontWeight={600} sx={{ color: ds.ink2 }}>
                {tr('Bu süzgeçle kapanmış adisyon yok.', 'No closed tickets match these filters.')}
              </Typography>
              <Typography variant="body2">{tr('Tarih aralığını genişletin ya da süzgeçleri temizleyin.', 'Widen the date range or clear the filters.')}</Typography>
            </Box>
          ) : wide ? (
            <ReceiptTable timeZone={timeZone} rows={data.rows} onOpen={onDetail} />
          ) : (
            <ReceiptCards timeZone={timeZone} rows={data.rows} onOpen={onDetail} />
          )}
        </Box>

        <Stack direction={{ xs: 'column', sm: 'row' }} alignItems="center" spacing={1} sx={{ px: 2, py: 1, bgcolor: ds.surface, borderTop: `1px solid ${ds.line}` }}>
          <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }} aria-live="polite">
            {data ? receiptSummary(data, tr) : ' '}
          </Typography>
          {data && data.pages > 1 && (
            <Pagination
              count={data.pages}
              page={Math.min(filter.page, data.pages)}
              onChange={(_, p) => onFilter({ ...filter, page: p })}
              shape="rounded"
              size="large"
              getItemAriaLabel={(type, page) => (type === 'page' ? tr('{n}. sayfa', 'Page {n}', { n: page ?? 0 }) : type === 'next' ? tr('Sonraki sayfa', 'Next page') : type === 'previous' ? tr('Önceki sayfa', 'Previous page') : type === 'first' ? tr('İlk sayfa', 'First page') : tr('Son sayfa', 'Last page'))}
            />
          )}
        </Stack>
      </Box>
      <ReceiptDrawer actions={{ onAction, onReprint: reprintOnce, cooling }} timeZone={timeZone} id={detailId} load={loadDetail} onClose={() => onDetail(null)} />
    </Dialog>
  );
}

/** Tutar aralığı ve adisyonun özellikleri; hepsi birlikte uygulanır. Dar ekranda tek satır kayar, listeye yer kalır. */
function receiptSummary({ rows, summary, total }: ReceiptPage, tr: Say) {
  const counts = tr('{total} adisyon · ödenen {paid} adisyon', '{total} tickets · {paid} paid', { total: total.toLocaleString('tr-TR'), paid: summary.paidCount.toLocaleString('tr-TR') });
  const paid = rows.filter(r => r.status === 'PAID');
  // Bir sayfanın para birimi diğer sayfalara genellenemez.
  const unit = summary.currency ?? (rows.length === total && paid.length === summary.paidCount ? paid[0]?.currency : null);
  if (!recordedCurrency(unit) || paid.some(r => r.currency !== unit)) return counts;
  const net = summary.refundedTotal && summary.netTotal != null ? ' · net ' + fmtRecordedMoney(summary.netTotal, unit) : '';
  return counts + ', ' + fmtRecordedMoney(summary.total, unit) + net;
}

function SaleSearch({ filter, set }: { filter: ReceiptFilter; set(patch: Partial<ReceiptFilter>): void }) {
  const { t: tr } = useLanguage();
  const ds = useDs();
  return (
    <Box sx={{ gridColumn: '1 / -1', minWidth: 0, display: 'flex', flexWrap: { xs: 'nowrap', md: 'wrap' }, overflowX: 'auto', gap: 1, pt: 1, alignItems: 'center', '& > *': { flexShrink: 0 } }}>
      <AmountField label={tr('Tutar', 'Amount')} value={filter.amount} onChange={(amount) => set({ amount })} />
      <AmountField label={tr('Üst tutar', 'Up to')} value={filter.amountTo} onChange={(amountTo) => set({ amountTo })} />
      {SALE_MARKS.map(({ key, label, en }) => {
        const on = filter.marks.includes(key);
        return (
          <Button key={key} variant={on ? 'contained' : 'outlined'} color={on ? 'primary' : 'inherit'} aria-pressed={on}
            onClick={() => set({ marks: on ? filter.marks.filter((m) => m !== key) : [...filter.marks, key] })} sx={{ minHeight: 44, ...(on ? {} : { borderColor: ds.line2 }) }}>
            {tr(label, en)}
          </Button>
        );
      })}
    </Box>
  );
}

function AmountField({ label, value, onChange }: { label: string; value: string; onChange(v: string): void }) {
  const change = (v: string) => onChange(v.slice(0, 14));
  const keyboard = useOskField({ value, onChange: change, label, layout: 'numeric' });
  return (
    <TextField data-pos-decimal="" size="small" label={label} value={value} error={!!value && searchAmount(value) === null} onChange={(e) => change(e.target.value)}
      sx={{ width: 130, '& .MuiInputBase-root': { minHeight: 44 } }} slotProps={{ htmlInput: { inputMode: 'decimal', autoComplete: 'off', ...keyboard } }} />
  );
}

function StatusChips({ row }: { row: ReceiptRow }) {
  const { t: tr } = useLanguage();
  const amount = (value: number) => fmtRecordedMoney(value, row.currency);
  const badge = diffBadge(row.paymentDiff);
  return (
    <>
      {row.status === 'CANCELLED' && <Chip size="small" color="error" variant="outlined" label={tr('İptal', 'Cancelled')} />}
      {row.offline && (
        <Tooltip title={tr('Çevrimdışı açıldı ya da ödemesi çevrimdışı alındı; bağlantı gelince sunucuya işlendi.', 'Opened or paid while offline; recorded on the server once the connection returned.')}>
          <Chip size="small" variant="outlined" icon={<CloudOffIcon />} label={tr('Çevrimdışı', 'Offline')} />
        </Tooltip>
      )}
      {!!row.refundedTotal && <Chip size="small" color="warning" label={tr('İade {amount} · net {net}', 'Refund {amount} · net {net}', { amount: amount(row.refundedTotal), net: amount(row.netTotal!) })} />}
      {badge && (
        <Tooltip title={tr('Ödeme toplamı {paid}, tutar {total}', 'Payment total {paid}, amount {total}', { paid: amount(row.paymentTotal), total: amount(row.total) })}>
          <Chip size="small" color={badge.kind === 'over' ? 'warning' : 'error'} label={`${badgeText(badge, tr)} ${amount(Math.abs(row.paymentDiff))}`} />
        </Tooltip>
      )}
    </>
  );
}

const badgeText = (badge: { kind: 'over' | 'under' }, tr: Say) => (badge.kind === 'over' ? tr('Fazla ödeme', 'Overpaid') : tr('Eksik ödeme', 'Underpaid'));
const tableText = (r: ReceiptRow, tr: Say) => (r.tableName ? `${r.areaName ? `${r.areaName} · ` : ''}${r.tableName}` : tr('Hızlı satış', 'Quick sale'));

function ReceiptTable({ timeZone, rows, onOpen }: { timeZone?: string; rows: ReceiptRow[]; onOpen(id: string): void }) {
  const { t: tr } = useLanguage();
  const locale = useSharedLocale();
  const ds = useDs();
  const num = { textAlign: 'right' as const, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' as const };
  return (
    <Table size="small" aria-label={tr('Önceki adisyonlar', 'Previous tickets')} sx={{ bgcolor: ds.surface, borderRadius: '12px', overflow: 'hidden', '& th': { fontWeight: 700, color: ds.ink2, bgcolor: ds.surface2 }, '& td, & th': { borderColor: ds.line } }}>
      <TableHead>
        <TableRow>
          <TableCell>{tr('Adisyon No', 'Ticket no.')}</TableCell>
          <TableCell>{tr('Masa', 'Table')}</TableCell>
          <TableCell>{tr('Ürünler', 'Items')}</TableCell>
          <TableCell sx={num}>{tr('Ürün toplamı', 'Item total')}</TableCell>
          <TableCell sx={num}>{tr('Tutar', 'Amount')}</TableCell>
          <TableCell sx={num}>{tr('Ödeme toplamı', 'Payment total')}</TableCell>
          <TableCell>{tr('Kapanma', 'Closed')}</TableCell>
          <TableCell align="right">{tr('İşlemler', 'Actions')}</TableCell>
        </TableRow>
      </TableHead>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.id} hover sx={{ cursor: 'pointer', opacity: r.status === 'CANCELLED' ? 0.75 : 1 }} onClick={() => onOpen(r.id)}>
            <TableCell sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>
              <Stack direction="row" spacing={0.75} alignItems="center">
                <span>#{r.number}</span>
                <StatusChips row={r} />
              </Stack>
            </TableCell>
            <TableCell sx={{ whiteSpace: 'nowrap' }}>{tableText(r, tr)}</TableCell>
            <TableCell sx={{ maxWidth: 360 }}>
              <Typography variant="body2" noWrap title={itemsText(r.items, 50)}>
                {itemsText(r.items) || '—'}
              </Typography>
            </TableCell>
            <TableCell sx={num}>{fmtRecordedMoney(r.productTotal, r.currency)}</TableCell>
            <TableCell sx={{ ...num, fontWeight: 700, textDecoration: r.status === 'CANCELLED' ? 'line-through' : 'none' }}>{fmtRecordedMoney(r.total, r.currency)}</TableCell>
            <TableCell sx={num}>
              {fmtRecordedMoney(r.paymentTotal, r.currency)}
              {r.paymentNames.length > 0 && (
                <Typography variant="caption" color="text.secondary" component="span" sx={{ display: 'block' }}>
                  {r.paymentNames.join(', ')}
                </Typography>
              )}
            </TableCell>
            <TableCell sx={{ whiteSpace: 'nowrap' }}>
              {dateTime(r.closedAt, timeZone, locale)}
              <Typography variant="caption" color="text.secondary" component="span" sx={{ display: 'block' }}>
                {r.closedByName ?? ''}
              </Typography>
            </TableCell>
            <TableCell align="right">
              <Button
                size="small"
                variant="outlined"
                color="inherit"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpen(r.id);
                }}
                aria-label={tr('Adisyon #{n} ayrıntısı', 'Details of ticket #{n}', { n: r.number })}
                sx={{ borderColor: ds.line2, minHeight: 36 }}
              >
                {tr('Ayrıntı', 'Details')}
              </Button>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function ReceiptCards({ timeZone, rows, onOpen }: { timeZone?: string; rows: ReceiptRow[]; onOpen(id: string): void }) {
  const { t: tr } = useLanguage();
  const locale = useSharedLocale();
  const ds = useDs();
  return (
    <Stack component="ul" spacing={1} aria-label={tr('Önceki adisyonlar', 'Previous tickets')} sx={{ listStyle: 'none', m: 0, p: 0 }}>
      {rows.map((r) => (
        <Box
          component="li"
          key={r.id}
          sx={{ bgcolor: ds.surface, border: `1px solid ${ds.line}`, borderRadius: '12px', p: 1.5, cursor: 'pointer' }}
          onClick={() => onOpen(r.id)}
        >
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
            <Typography fontWeight={700}>#{r.number}</Typography>
            <Typography variant="body2" color="text.secondary">
              {tableText(r, tr)}
            </Typography>
            <StatusChips row={r} />
            <Box sx={{ flex: 1 }} />
            <Typography sx={{ ...displayNumberSx, fontSize: 18, textDecoration: r.status === 'CANCELLED' ? 'line-through' : 'none' }}>{fmtRecordedMoney(r.total, r.currency)}</Typography>
          </Stack>
          <Typography variant="body2" noWrap sx={{ mt: 0.5 }}>
            {itemsText(r.items) || '—'}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {dateTime(r.closedAt, timeZone, locale)} · {r.closedByName ?? ''} · {tr('ürün', 'items')} {fmtRecordedMoney(r.productTotal, r.currency)} · {tr('ödeme', 'payment')} {fmtRecordedMoney(r.paymentTotal, r.currency)}
            {r.paymentNames.length ? ` (${r.paymentNames.join(', ')})` : ''}
          </Typography>
          <Button size="small" sx={{ display: 'block', mt: 0.5, minHeight: 44 }} onClick={(e) => { e.stopPropagation(); onOpen(r.id); }} aria-label={tr('Adisyon #{n} ayrıntısı', 'Details of ticket #{n}', { n: r.number })}>
            {tr('Ayrıntı', 'Details')}
          </Button>
        </Box>
      ))}
    </Stack>
  );
}

/** Satır detayı: fiş görünümü ve geçmiş. */
function ReceiptDrawer({ timeZone, id, load, onClose, actions }: { actions: ReceiptActions & { cooling: ReadonlySet<string> }; timeZone?: string; id: string | null; load(id: string): Promise<ReceiptDetail>; onClose(): void }) {
  const { t: tr } = useLanguage();
  const ds = useDs();
  const [d, setD] = useState<ReceiptDetail | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!id) return;
    let stop = false;
    setD(null);
    setError(null);
    load(id).then(
      (x) => !stop && setD(x),
      (e) => !stop && setError(e),
    );
    return () => {
      stop = true;
    };
  }, [id, load, tick]);

  return (
    <Drawer anchor="right" open={!!id} onClose={onClose} sx={{ zIndex: (t) => t.zIndex.modal }} slotProps={{ paper: { sx: { width: { xs: '100%', sm: 460 }, bgcolor: ds.bg }, role: 'dialog', 'aria-labelledby': 'pos-receipt-title' } as object }}>
      <Stack direction="row" alignItems="center" sx={{ px: 2, minHeight: 60, bgcolor: ds.surface, borderBottom: `1px solid ${ds.line}` }}>
        <Typography id="pos-receipt-title" component="h2" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, fontSize: 20, flex: 1 }}>
          {d ? tr('Adisyon #{n}', 'Ticket #{n}', { n: d.number }) : tr('Adisyon', 'Ticket')}
        </Typography>
        <IconButton onClick={onClose} aria-label={tr('Ayrıntıyı kapat', 'Close details')} sx={{ width: 44, height: 44 }}>
          <CloseIcon />
        </IconButton>
      </Stack>
      <Box sx={{ p: 2, overflow: 'auto' }}>
        {error ? (
          <Alert severity="warning" action={<Button color="inherit" onClick={() => setTick((n) => n + 1)}>{tr('Yeniden dene', 'Try again')}</Button>}>
            {posPhrase(errorText(error), tr)}
          </Alert>
        ) : !d ? (
          <Stack spacing={1}>
            <Skeleton variant="rounded" height={220} />
            <Skeleton variant="rounded" height={120} />
          </Stack>
        ) : (
          <ReceiptBody key={d.id} timeZone={timeZone} d={d} {...actions} />
        )}
      </Box>
    </Drawer>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const ds = useDs();
  return (
    <Box component="section" aria-label={title} sx={{ mt: 2 }}>
      <Typography variant="overline" sx={{ color: ds.ink2, fontWeight: 600 }}>
        {title}
      </Typography>
      {children}
    </Box>
  );
}

function ReceiptBody({ timeZone, d, onAction, onReprint, cooling }: ReceiptActions & { cooling: ReadonlySet<string>; timeZone?: string; d: ReceiptDetail }) {
  const station = useStationEvents();
  const printer = station.status?.printers.some((p) => p.kind === 'PRINTER' && p.deviceType !== 'LABEL');
  const [printing, setPrinting] = useState(false);
  const [message, setMessage] = useState('');
  const reprint = async () => {
    setMessage('');
    setPrinting(true);
    try {
      setMessage(await onReprint(d.id));
      station.refresh();
    } catch (err) {
      setMessage(posPhrase(errorText(err), tr));
    } finally {
      setPrinting(false);
    }
  };
  const ds = useDs();
  const { t: tr, language } = useLanguage();
  const locale = useSharedLocale();
  const entered = (lineId: string) => {
    const e = d.entries?.find((x) => x.lineId === lineId);
    if (!e) return null;
    const time = dateTime(e.at, timeZone, locale) + (e.deviceTime ? ` (${tr('cihaz saati', 'device time')})` : '');
    const round = e.round && (language === 'tr' ? `${e.round}. sipariş` : `${tr('Sipariş', 'Order')} ${e.round}`);
    return (
      <Typography variant="caption" component="p" sx={{ pl: 1.5, color: ds.ink3 }}>
        {[e.byName, time, round].filter(Boolean).join(' · ')}
      </Typography>
    );
  };
  const currency = d.ticket.currency && d.currency && d.ticket.currency !== d.currency
    ? null : recordedCurrency(d.ticket.currency ?? d.currency);
  const t = { ...d.ticket, currency };
  const recorded = (value: number) => fmtRecordedMoney(value, currency);
  const badge = diffBadge(d.paymentDiff);
  const row = (label: string, value: React.ReactNode, strong = false) => (
    <Stack direction="row" justifyContent="space-between" sx={{ py: 0.25 }}>
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
      <Typography variant="body2" sx={{ fontWeight: strong ? 700 : 500, fontVariantNumeric: 'tabular-nums', textAlign: 'right' }}>
        {value}
      </Typography>
    </Stack>
  );
  return (
    <>
      <FiscalTools key={d.id} id={d.id} open={d.status === 'OPEN'} />
      {/* Fiş görünümü */}
      <Box sx={{ bgcolor: ds.surface, border: `1px dashed ${ds.line2}`, borderRadius: '12px', p: 2, fontVariantNumeric: 'tabular-nums' }}>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
          <Typography fontWeight={700}>{tr('Fiş', 'Receipt')} #{d.number}</Typography>
          <Typography variant="body2" color="text.secondary">
            {tableText(d, tr)}
            {d.guestCount ? ` · ${tr('{n} kişi', '{n} guests', { n: d.guestCount })}` : ''}
          </Typography>
          <Box sx={{ flex: 1 }} />
          {d.offline && <Chip size="small" variant="outlined" icon={<CloudOffIcon />} label={tr('Çevrimdışı', 'Offline')} />}
          {d.status === 'CANCELLED' && <Chip size="small" color="error" variant="outlined" label={tr('İptal', 'Cancelled')} />}
        </Stack>
        {t.lines.length ? (
          <Box component="ul" aria-label={tr('Kalemler', 'Items')} sx={{ listStyle: 'none', m: 0, p: 0 }}>
            {t.lines.map((l) => (
              <Box component="li" key={l.id} sx={{ py: 0.5, borderBottom: `1px dotted ${ds.line}` }}>
                <Stack direction="row" justifyContent="space-between" spacing={1}>
                  <Typography variant="body2" fontWeight={600}>
                    {String(l.quantity).replace('.', ',')} × {l.name}
                  </Typography>
                  <Typography variant="body2" fontWeight={600}>
                    {recorded(l.displayTotal ?? l.total)}
                  </Typography>
                </Stack>
                {childRows(l.children ?? []).map((c, i) => (
                  <Typography key={i} variant="caption" component="p" sx={{ pl: 1.5 + c.depth * 1.5, color: ds.ink3 }}>
                    {c.text}
                  </Typography>
                ))}
                {l.note && (
                  <Typography variant="caption" component="p" sx={{ pl: 1.5, color: ds.ink2 }}>
                    {tr('Not', 'Note')}: {l.note}
                  </Typography>
                )}
                {entered(l.id)}
              </Box>
            ))}
          </Box>
        ) : (
          <Typography variant="body2" color="text.secondary">
            {tr('Kalem yok.', 'No items.')}
          </Typography>
        )}
        <Divider sx={{ my: 1 }} />
        {row(tr('Ürün toplamı', 'Item total'), recorded(d.productTotal))}
        {!!t.treatTotal && row(tr('İkram', 'Complimentary'), recorded(-t.treatTotal))}
        {!!t.discountTotal && row(tr('İndirim', 'Discount'), recorded(-t.discountTotal))}
        {!!t.promoTotal && row(tr('Promosyon', 'Promotion'), recorded(-t.promoTotal))}
        {!!t.serviceChargeTotal && row(tr('Servis ücreti', 'Service charge'), recorded(t.serviceChargeTotal))}
        {row(tr('KDV', 'VAT'), recorded(t.taxTotal))}
        {row(tr('Tutar', 'Amount'), recorded(d.total), true)}
        {row(tr('Ödeme toplamı', 'Payment total'), recorded(d.paymentTotal), true)}
        {!!t.tipTotal && row(tr('Bahşiş', 'Tip'), recorded(t.tipTotal))}
        {!!t.refundedTotal && row(tr('İade', 'Refund'), recorded(t.refundedTotal))}
        {d.status === 'PAID' && row(tr('Kalan', 'Remaining'), recorded(t.remaining ?? Math.max(0, -d.paymentDiff)))}
        {d.changeGiven > 0 && row(tr('Para üstü', 'Change'), recorded(d.changeGiven))}
        {badge && (
          <Alert severity={badge.kind === 'over' ? 'warning' : 'error'} sx={{ mt: 1 }}>
            {badgeText(badge, tr)}: {recorded(Math.abs(d.paymentDiff))}
          </Alert>
        )}
        {d.customerLabel && row(tr('Müşteri', 'Customer'), d.customerLabel)}
      </Box>

      <Section title={tr('Açan ve kapatan', 'Opened and closed by')}>
        {row(tr('Açan', 'Opened by'), `${d.openedByName} · ${dateTime(d.openedAt, timeZone, locale)}`)}
        {d.waiterName && d.waiterName !== d.openedByName && row(tr('Garson', 'Waiter'), d.waiterName)}
        {row(d.status === 'CANCELLED' ? tr('İptal eden', 'Cancelled by') : tr('Kapatan', 'Closed by'), `${d.closedByName ?? '—'} · ${dateTime(d.closedAt, timeZone, locale)}`)}
        {d.terminalName && row(tr('Terminal', 'Terminal'), d.terminalName)}
      </Section>

      <Section title={tr('Ödemeler', 'Payments')}>
        {t.payments.length ? (
          t.payments.map((p) => (
            <Box key={p.id}>
              {row(`${p.name} · ${p.takenByName} · ${branchTime(p.createdAt, timeZone)} · ${statusText(paymentStatus(p), tr)}${p.offline ? ` · ${tr('çevrimdışı', 'offline')}` : ''}${p.matchStatus === 'UNMATCHED' ? ` · ${tr('kart eşlenecek', 'card to be matched')}` : ''}`, recorded(p.amount))}
              {!!p.tip && row(tr('Bahşiş', 'Tip'), recorded(p.tip))}
              {p.foreign && row(tr('Döviz', 'Foreign currency'), fmtRecordedMoney(p.foreign.amount, p.foreign.code) + ' × ' + fmtNumber(p.foreign.rate, 6))}
              {p.tendered ? row(tr('Alınan / para üstü', 'Received / change'), `${recorded(p.tendered)} / ${recorded(p.change)}`) : null}
            </Box>
          ))
        ) : (
          <Typography variant="body2" color="text.secondary">
            {tr('Ödeme yok.', 'No payments.')}
          </Typography>
        )}
      </Section>

      <Section title={tr('Fiyat değişiklikleri', 'Price changes')}>
        {d.priceChanges.length ? (
          d.priceChanges.map((e) => {
            const change = e.payload as { name?: string; reason?: string; from?: unknown; to?: unknown } | null;
            const prices = e.type === 'PRICE_OVERRIDE' && typeof change?.from === 'number' && typeof change.to === 'number'
              ? `${recorded(change.from)} → ${recorded(change.to)}` : e.amount != null ? recorded(e.amount) : '';
            return (
              <Box key={e.id}>
                {row([e.label, change?.name, e.actorName].filter(Boolean).join(' · '), branchTime(e.createdAt, timeZone))}
                {prices && <Typography variant="body2" fontWeight={600}>{prices}</Typography>}
                {change?.reason && <Typography variant="caption">{change.reason}</Typography>}
              </Box>
            );
          })
        ) : (
          <Typography variant="body2" color="text.secondary">
            {tr('Fiyat değişikliği yok (indirim, ikram ve fiyat değiştirme kayıtları burada görünür).', 'No price changes (discounts, complimentary items and price overrides appear here).')}
          </Typography>
        )}
      </Section>

      {d.removedLines.length > 0 && (
        <Section title={tr('Çıkarılan kalemler', 'Removed items')}>
          {d.removedLines.map((l) => (
            <Box key={l.id}>{row(`${String(l.quantity).replace('.', ',')} × ${l.name} · ${l.removedByName ?? ''} · ${branchTime(l.removedAt, timeZone)}`, recorded(l.total))}{entered(l.id)}</Box>
          ))}
        </Section>
      )}

      <Section title={tr('İşlem geçmişi', 'Ticket history')}>
        <Box component="ol" sx={{ m: 0, pl: 2.5 }}>
          {d.events.map((e) => (
            <Typography component="li" variant="body2" key={e.id} sx={{ py: 0.25 }}>
              <b>{branchTime(e.createdAt, timeZone)}</b> {e.label} · {e.actorName}
            </Typography>
          ))}
        </Box>
      </Section>

      {(d.can.reprint || (onAction && (d.can.reopen || d.can.refund || d.can.refundByApproval))) && (
        <Section title={tr('İşlemler', 'Actions')}>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
            {d.can.reprint && (
              <Tooltip title={printer ? tr('Hesap fişinin kopyasını sıraya al', 'Queue a copy of the receipt') : tr('Kullanılabilir fiş yazıcısı yok.', 'No receipt printer available.')}>
                <span>
                  <Button variant="outlined" color="inherit" startIcon={<PrintOutlinedIcon />} onClick={reprint} disabled={!printer || printing || cooling.has(d.id)} sx={{ minHeight: 44 }}>
                    {tr('Tekrar yazdır', 'Print again')}
                  </Button>
                </span>
              </Tooltip>
            )}
            {onAction && d.can.reopen && t.status === 'PAID' && !t.refundedTotal && (
              <Button variant="outlined" color="inherit" startIcon={<LockOpenOutlinedIcon />} onClick={() => onAction({ kind: 'reopen', ticket: t })} sx={{ minHeight: 44 }}>
                {tr('Yeniden aç', 'Reopen')}
              </Button>
            )}
            {onAction && (d.can.refund || d.can.refundByApproval) && t.status === 'PAID' && (
              <Button variant="outlined" color="inherit" onClick={() => onAction({ kind: 'refund', ticket: t, ...(d.can.refund ? {} : { approval: true }) })} sx={{ minHeight: 44 }}>
                {tr('İade al', 'Take a refund')}
              </Button>
            )}
          </Stack>
          {message && <Typography role="status">{message}</Typography>}
        </Section>
      )}
      <TillLinkRow screen="CLOSED" ticket={t} />
    </>
  );
}
