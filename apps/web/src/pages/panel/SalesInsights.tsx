/**
 * Satışlar sayfasının derin sekmeleri: yoğunluk haritası (haftanın günü ×
 * saat), garsona göre satış, KDV dökümü, fiş listesi ve fiş ayrıntısı, ürün
 * ayrıntısı. Tutarlar kuruş, KDV dahil, iadeler düşülmüş.
 */
import CloseIcon from '@mui/icons-material/Close';
import SearchIcon from '@mui/icons-material/Search';
import {
  Alert,
  Box,
  Button,
  Card,
  Chip,
  Divider,
  Drawer,
  Grid,
  IconButton,
  InputAdornment,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { StackedTable } from '../../components/table/StackedTable';
import { alpha } from '@mui/material/styles';
import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import type { SaleDetail, SaleListRow, SalesBreakdown, SalesProductDetail } from '../../api/types';
import { EmptyState, ErrorAlert, Loading } from '../../components/common';
import { BarChart } from '../../components/charts/BarChart';
import { StatTile, StatusBadge } from '../../components/ui';
import { useDs } from '../../design/ds';
import { fmtChange, fmtDate, fmtDateTime, fmtMoney, fmtPct, fmtNumber } from '../../lib/format';
import { useSession } from '../../lib/session';
import { salesQuery, type SalesFilters } from './salesFilters';
import { t as translate, tx, currentLocale, numberFormat, signMark } from '../../i18n';

const compactNumber = { format: (n: number) => numberFormat({ notation: 'compact', maximumFractionDigits: 1 }).format(n) };
const SHORT_DAYS = [tx('Pzt'), tx('Sal'), tx('Çar'), tx('Per'), tx('Cum'), tx('Cmt'), tx('Paz')];
const hh = (h: number) => String(h).padStart(2, '0');

export function useBreakdown(filters: SalesFilters, enabled: boolean) {
  const { api, accountId } = useSession();
  const path = `/sales/breakdown?${salesQuery(filters)}`;
  return useQuery({
    queryKey: ['sales-breakdown', accountId, path],
    queryFn: () => api.get<SalesBreakdown>(path),
    enabled: !!accountId && enabled,
  });
}

// ---- Yoğunluk ----

/** Haritada gösterilecek saat aralığı: satış olan ilk ve son saat (en az 8 saat). */
export function heatHours(cells: SalesBreakdown['heatmap']): number[] {
  const active = cells.filter((c) => c.receipts > 0 || c.net !== 0).map((c) => c.hour);
  if (!active.length) return [];
  let lo = Math.min(...active);
  let hi = Math.max(...active);
  while (hi - lo < 7) {
    if (hi < 23) hi += 1;
    else lo -= 1;
  }
  return Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
}

/** En yoğun hücreler: gün başına ortalama ciroya göre ilk n. */
export function peakCells(cells: SalesBreakdown['heatmap'], n = 3) {
  return [...cells].filter((c) => c.avgNet > 0).sort((a, b) => b.avgNet - a.avgNet).slice(0, n);
}

function Heatmap({ data }: { data: SalesBreakdown }) {
  const ds = useDs();
  const hours = heatHours(data.heatmap);
  const byKey = new Map(data.heatmap.map((c) => [`${c.weekday}-${c.hour}`, c]));
  const max = Math.max(0, ...data.heatmap.map((c) => c.avgNet));
  const [hover, setHover] = useState<string | null>(null);
  if (!hours.length) return null;
  const hovered = hover ? byKey.get(hover) : undefined;
  const [hw, hh2] = hover ? hover.split('-').map(Number) : [0, 0];
  return (
    <Card sx={{ p: 2.5, mb: 2 }} component="section" aria-label={translate('Yoğunluk haritası')}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1} sx={{ mb: 1.5 }}>
        <Box>
          <Typography sx={{ fontWeight: 600 }}>{translate('Yoğunluk haritası')}</Typography>
          <Typography variant="body2" color="text.secondary">
            {translate('Haftanın günü ve saate göre, o günlerin ortalama net cirosu. Koyu hücreler en yoğun saatler; vardiya planlarken bakın.')}
          </Typography>
        </Box>
        <Typography variant="body2" sx={{ color: ds.ink2, minHeight: 20, whiteSpace: 'nowrap' }} aria-live="polite">
          {hover ? `${data.weekdays[hw - 1]?.label ?? ''} ${hh(hh2)}:00 · ${hovered ? translate('{tutar} · {fis} fiş (ortalama)', { tutar: fmtMoney(hovered.avgNet, data.currency), fis: fmtNumber(hovered.avgReceipts) }) : translate('satış yok')}` : ''}
        </Typography>
      </Stack>
      <Box sx={{ overflowX: 'auto' }}>
        <Box
          role="grid"
          aria-label={translate('Gün ve saate göre ortalama ciro')}
          sx={{ display: 'grid', gridTemplateColumns: `40px repeat(${hours.length}, minmax(22px, 1fr))`, gap: '2px', minWidth: 40 + hours.length * 24 }}
        >
          <Box />
          {hours.map((h) => (
            <Typography key={h} variant="caption" sx={{ color: ds.ink3, textAlign: 'center' }}>
              {h % 2 === 0 ? hh(h) : ''}
            </Typography>
          ))}
          {SHORT_DAYS.map((d, i) => (
            <Box key={d} role="row" sx={{ display: 'contents' }}>
              <Typography variant="caption" sx={{ color: ds.ink3, alignSelf: 'center' }} role="rowheader">
                {translate(d)}
              </Typography>
              {hours.map((h) => {
                const key = `${i + 1}-${h}`;
                const c = byKey.get(key);
                const ratio = c && max > 0 ? Math.max(0, c.avgNet) / max : 0;
                return (
                  <Box
                    key={key}
                    role="gridcell"
                    tabIndex={0}
                    aria-label={`${data.weekdays[i]?.label} ${hh(h)}:00 ${c ? fmtMoney(c.avgNet, data.currency) : translate('satış yok')}`}
                    onMouseEnter={() => setHover(key)}
                    onMouseLeave={() => setHover(null)}
                    onFocus={() => setHover(key)}
                    onBlur={() => setHover(null)}
                    sx={{
                      height: 24,
                      borderRadius: '4px',
                      bgcolor: ratio > 0 ? alpha(ds.series1, 0.12 + 0.88 * ratio) : ds.surface2,
                      outline: hover === key ? `2px solid ${ds.ink}` : 'none',
                      outlineOffset: -1,
                      cursor: 'default',
                    }}
                  />
                );
              })}
            </Box>
          ))}
        </Box>
      </Box>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mt: 1.5 }}>
        <Typography variant="caption" sx={{ color: ds.ink3 }}>
          {translate('Az')}
        </Typography>
        {[0.15, 0.35, 0.55, 0.75, 1].map((r) => (
          <Box key={r} sx={{ width: 18, height: 10, borderRadius: '3px', bgcolor: alpha(ds.series1, 0.12 + 0.88 * r) }} />
        ))}
        <Typography variant="caption" sx={{ color: ds.ink3 }}>
          {translate('Çok')}
        </Typography>
      </Stack>
    </Card>
  );
}

export function HoursPanel({ q, hours }: { q: ReturnType<typeof useBreakdown>; hours: { hour: number; net: number; receipts: number }[] }) {
  const data = q.isError ? undefined : q.data;
  const peaks = data ? peakCells(data.heatmap) : [];
  const best = data ? [...data.weekdays].filter((w) => w.days > 0).sort((a, b) => b.avgNet - a.avgNet)[0] : undefined;
  const maxWd = data ? Math.max(0, ...data.weekdays.map((w) => w.avgNet)) : 0;
  const hourRows = hours.filter((h) => h.receipts > 0 || h.net !== 0);
  const maxHour = Math.max(0, ...hourRows.map((h) => h.net));
  return (
    <>
      <ErrorAlert error={q.error} />
      {q.isPending && <Loading />}
      {data && data.heatmap.length === 0 && <EmptyState title={translate('Bu aralıkta satış yok')} text={translate('Tarihleri ya da şube seçimini değiştirerek tekrar bakabilirsiniz.')} />}
      {data && data.heatmap.length > 0 && (
        <>
          {(peaks.length > 0 || best) && (
            <Alert severity="info" icon={false} sx={{ mb: 2 }}>
              {peaks.length > 0 && (
                <>
                  {translate('En yoğun saatler:')}{' '}
                  {peaks.map((c, i) => (
                    <span key={`${c.weekday}-${c.hour}`}>
                      {i > 0 ? ', ' : ''}
                      <b>
                        {data.weekdays[c.weekday - 1]?.label} {hh(c.hour)}:00
                      </b>{' '}
                      ({fmtMoney(c.avgNet, data.currency)})
                    </span>
                  ))}
                  .{' '}
                </>
              )}
              {best && (
                <>
                  {translate('Ortalamada en iyi gün')} <b>{best.label}</b> ({fmtMoney(best.avgNet, data.currency)}).
                </>
              )}
            </Alert>
          )}
          <Heatmap data={data} />
          <Grid container spacing={2}>
            <Grid size={{ xs: 12, md: 6 }}>
              <SimpleTable label={translate('Haftanın günleri')} head={[translate('Gün'), translate('Günlük ort. ciro'), translate('Günlük ort. fiş'), '']}>
                {data.weekdays.map((w) => (
                  <Row key={w.weekday} cells={[`${w.label}${w.days ? translate(' ({days} gün)', { days: w.days }) : ''}`, w.days ? fmtMoney(w.avgNet, data.currency) : '–', w.days ? w.avgReceipts.toLocaleString(currentLocale()) : '–', <Bar key="b" value={w.avgNet} max={maxWd} />]} />
                ))}
              </SimpleTable>
            </Grid>
            <Grid size={{ xs: 12, md: 6 }}>
              <SimpleTable label={translate('Saatler')} head={[translate('Saat'), translate('Net ciro'), translate('Fiş'), '']}>
                {hourRows.map((h) => (
                  <Row key={h.hour} cells={[`${hh(h.hour)}:00–${hh(h.hour + 1)}:00`, fmtMoney(h.net, data.currency), h.receipts, <Bar key="b" value={h.net} max={maxHour} />]} />
                ))}
              </SimpleTable>
            </Grid>
          </Grid>
        </>
      )}
    </>
  );
}

// ---- Personel (garson) ----

export function StaffPanel({ q, canManage }: { q: ReturnType<typeof useBreakdown>; canManage: boolean }) {
  const data = q.isError ? undefined : q.data;
  const rows = data?.staff ?? [];
  const unmapped = rows.filter((r) => !r.mapped && r.name !== 'Garson bilgisi yok');
  const noInfo = rows.find((r) => r.name === 'Garson bilgisi yok');
  const max = Math.max(0, ...rows.map((r) => r.net));
  return (
    <>
      <ErrorAlert error={q.error} />
      {q.isPending && <Loading />}
      {data && rows.length === 0 && <EmptyState title={translate('Bu aralıkta satış yok')} text={translate('Tarihleri ya da şube seçimini değiştirerek tekrar bakabilirsiniz.')} />}
      {data && rows.length > 0 && (
        <>
          {unmapped.length > 0 && (
            <Alert severity="warning" sx={{ mb: 2 }}>
              {translate('Kasadaki {n} ad bir kişiye eşlenmemiş ({adlar}). Bu satışlar prim ve hedeflere yazılmaz.', { n: unmapped.length, adlar: unmapped.slice(0, 3).map((r) => r.name).join(', ') + (unmapped.length > 3 ? '…' : '') })}{' '}
              {canManage && (
                <RouterLink to="/panel/kasa-merkezi">{translate('Kasa bağlantı merkezinden eşleyin')}</RouterLink>
              )}
            </Alert>
          )}
          {noInfo && noInfo.share >= 50 && (
            <Alert severity="info" sx={{ mb: 2 }}>
              {translate('Satışların {oran} kadarında garson bilgisi yok. Kasanız fişte garsonu gönderiyorsa bu tablo dolar.', { oran: fmtPct(noInfo.share) })}
            </Alert>
          )}
          <SimpleTable label={translate('Personele göre satış')} head={[translate('Personel'), translate('Net ciro'), translate('Pay'), translate('Fiş'), translate('Ort. adisyon'), translate('Fiş başına ürün'), translate('İndirim'), translate('İkram'), translate('Silinen'), translate('Atık')]}>
            {rows.map((r) => (
              <Row
                key={`${r.membershipId ?? 'x'}-${r.name}`}
                cells={[
                  <Stack key="n" direction="row" spacing={1} alignItems="center">
                    <span>{r.name}</span>
                    {!r.mapped && r.name !== 'Garson bilgisi yok' && <StatusBadge status="behind" label={translate('Eşlenmedi')} />}
                  </Stack>,
                  <b key="net">{fmtMoney(r.net, data.currency)}</b>,
                  <Stack key="s" direction="row" spacing={1} alignItems="center" justifyContent="flex-end">
                    <Bar value={r.net} max={max} width={80} />
                    <span>{fmtPct(r.share)}</span>
                  </Stack>,
                  r.receipts,
                  r.receipts ? fmtMoney(r.avgBasket, data.currency) : '–',
                  r.receipts ? r.itemsPerReceipt.toLocaleString(currentLocale()) : '–',
                  r.discount ? fmtMoney(r.discount, data.currency) : '–',
                  r.treatQty ? translate('{n} adet · {tutar}', { n: fmtNumber(r.treatQty), tutar: fmtMoney(r.treatValue, data.currency) }) : '–',
                  r.removedQty ? translate('{n} adet · {tutar}', { n: fmtNumber(r.removedQty), tutar: fmtMoney(r.removedValue, data.currency) }) : '–',
                  r.wasteValue ? fmtMoney(r.wasteValue, data.currency) : '–',
                ]}
              />
            ))}
          </SimpleTable>
        </>
      )}
    </>
  );
}

// ---- KDV ----

export function TaxPanel({ q }: { q: ReturnType<typeof useBreakdown> }) {
  const d = q.isError ? undefined : q.data;
  const unknown = d ? (d.taxTotals.unknownLines ?? d.taxTotals.unknownGross) : 0;
  return (
    <>
      <ErrorAlert error={q.error} />
      {q.isPending && <Loading />}
      {d && d.tax.length === 0 && <EmptyState title={translate('KDV bilgisi yok')} text={translate('KDV dökümü, kasa ya da dosya ürün satırlarını gönderdiğinde görünür.')} />}
      {d && d.tax.length > 0 && (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={translate('KDV dahil')} value={fmtMoney(d.taxTotals.gross, d.currency)} note={d.tax.every((t) => t.rateBp !== null) ? translate('ürün satırlarından') : undefined} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={translate('KDV hariç')} value={fmtMoney(d.taxTotals.base, d.currency)} note={d.taxTotals.unknownGross ? translate('oranı bilinenler') : undefined} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={translate('Toplam KDV')} value={fmtMoney(d.taxTotals.tax, d.currency)} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={translate('İndirim')} value={fmtMoney(d.discount.total, d.currency)} note={d.discount.total ? translate('{receipts} fiş · indirimsiz tutarın {oran}', { receipts: d.discount.receipts, oran: fmtPct(d.discount.rate) }) : translate('indirim yok')} />
            </Grid>
          </Grid>
          {unknown > 0 && (
            <Alert severity="info" sx={{ mb: 2 }}>
              {translate('{tutar} tutarındaki satırların KDV oranı gelmedi. Oranı kasa bağlantı merkezindeki KDV eşlemesinden tanımlayabilirsiniz.', { tutar: fmtMoney(unknown, d.currency) })}
            </Alert>
          )}
          <SimpleTable
            label={translate('KDV dökümü')}
            head={[translate('KDV oranı'), translate('KDV dahil'), translate('KDV hariç'), translate('KDV')]}
            footer={[translate('Toplam'), fmtMoney(d.taxTotals.gross, d.currency), fmtMoney(d.taxTotals.base, d.currency), fmtMoney(d.taxTotals.tax, d.currency)]}
          >
            {d.tax.map((t) => (
              <Row key={t.label} cells={[t.label, fmtMoney(t.gross, d.currency), t.base === null ? '–' : fmtMoney(t.base, d.currency), t.tax === null ? '–' : fmtMoney(t.tax, d.currency)]} />
            ))}
          </SimpleTable>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            {translate('Kasa fişin KDV’sini gönderdiyse o tutar, göndermediyse ürün satırlarından oranla hesaplanan tutar yazar; gün defteriyle aynıdır. Resmi beyan için muhasebe kayıtlarınızı esas alın.')}
          </Typography>
        </>
      )}
    </>
  );
}

// ---- Fişler ----

const PAGE = 50;
type ReceiptKind = 'ALL' | 'CANCELLED' | 'RETURN';

export function ReceiptsPanel({ filters, initialKind = 'ALL' }: { filters: SalesFilters; initialKind?: ReceiptKind }) {
  const { api, accountId } = useSession();
  const [kind, setKind] = useState<ReceiptKind>(initialKind);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const extra: Record<string, string> = { kind, limit: String(PAGE), offset: String(page * PAGE) };
  if (search.trim()) extra.q = search.trim();
  const path = `/sales?${salesQuery(filters, extra)}`;
  const list = useQuery({
    queryKey: ['sales-list', accountId, path],
    queryFn: () => api.get<{ total: number; rows: SaleListRow[] }>(path),
    enabled: !!accountId,
  });
  const total = list.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const pick = (k: ReceiptKind) => {
    setKind(k);
    setPage(0);
  };
  return (
    <>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} sx={{ mb: 2 }}>
        <Stack direction="row" spacing={1}>
          <Chip label={translate('Hepsi')} color={kind === 'ALL' ? 'primary' : 'default'} onClick={() => pick('ALL')} />
          <Chip label={translate('İptaller')} color={kind === 'CANCELLED' ? 'primary' : 'default'} onClick={() => pick('CANCELLED')} />
          <Chip label={translate('İadeler')} color={kind === 'RETURN' ? 'primary' : 'default'} onClick={() => pick('RETURN')} />
        </Stack>
        <TextField
          size="small"
          label={translate('Fiş no ara')}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(0);
          }}
          slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> } }}
          sx={{ minWidth: 220 }}
        />
      </Stack>
      <ErrorAlert error={list.error} />
      {list.isPending && <Loading />}
      {list.data && (
        <>
          <SimpleTable
            label={translate('Fişler')}
            empty={list.data.rows.length === 0}
            emptyText={search ? translate('Aramaya uyan fiş yok.') : kind === 'CANCELLED' ? translate('Bu aralıkta iptal edilen fiş yok.') : kind === 'RETURN' ? translate('Bu aralıkta iade yok.') : undefined}
            head={[translate('Fiş no'), translate('Şube'), translate('Zaman'), translate('Garson'), translate('Ürün'), translate('Tutar'), translate('Ödeme'), '']}
          >
            {list.data.rows.map((s) => (
              <TableRow key={s.id} hover onClick={() => setOpen(s.id)} sx={{ cursor: 'pointer' }}>
                <TableCell>
                  <Button size="small" variant="text" onClick={(e) => { e.stopPropagation(); setOpen(s.id); }} sx={{ p: 0, minWidth: 0, fontWeight: 600 }}>
                    {s.receiptNo ?? s.externalId}
                  </Button>
                </TableCell>
                <TableCell align="right">{s.branchName}</TableCell>
                <TableCell align="right">{fmtDateTime(s.soldAt)}</TableCell>
                <TableCell align="right">{s.staffName ?? '–'}</TableCell>
                <TableCell align="right">{s.itemCount || '–'}</TableCell>
                <TableCell align="right">
                  {s.type === 'RETURN' ? signMark('−') : ''}
                  {fmtMoney(s.total, s.currency)}
                </TableCell>
                <TableCell align="right">{s.payments.map((p) => p.label).join(', ') || '–'}</TableCell>
                <TableCell align="right">
                  <ReceiptBadge row={s} />
                </TableCell>
              </TableRow>
            ))}
          </SimpleTable>
          {total > PAGE && (
            <Stack direction="row" spacing={1} alignItems="center" justifyContent="flex-end" sx={{ mt: 1.5 }}>
              <Typography variant="body2" color="text.secondary">
                {translate('{toplam} fişten {ilk}–{son}', { toplam: fmtNumber(total), ilk: fmtNumber(page * PAGE + 1), son: fmtNumber(Math.min(total, (page + 1) * PAGE)) })}
              </Typography>
              <Button size="small" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                {translate('Önceki')}
              </Button>
              <Button size="small" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>
                {translate('Sonraki')}
              </Button>
            </Stack>
          )}
        </>
      )}
      <ReceiptDrawer id={open} onClose={() => setOpen(null)} />
    </>
  );
}

function ReceiptBadge({ row }: { row: { type: string; status: string; discountTotal: number } }) {
  if (row.status === 'CANCELLED') return <StatusBadge status="critical" label={translate('İptal|durum')} />;
  if (row.type === 'RETURN') return <StatusBadge status="behind" label={translate('İade')} />;
  if (row.discountTotal > 0) return <StatusBadge status="info" label={translate('İndirimli')} />;
  return null;
}

function ReceiptDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { api, accountId } = useSession();
  const q = useQuery({ queryKey: ['sale', accountId, id], queryFn: () => api.get<SaleDetail>(`/sales/${id}`), enabled: !!accountId && !!id });
  const s = q.data;
  return (
    <Drawer anchor="right" open={!!id} onClose={onClose} slotProps={{ paper: { sx: { width: { xs: '100%', sm: 460 } } } }}>
      <Box sx={{ p: 3 }} role="dialog" aria-label={translate('Fiş ayrıntısı')}>
        <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
          <Box>
            <Typography variant="overline" color="text.secondary">
              {translate('Fiş')}
            </Typography>
            <Typography variant="h6">{s ? (s.receiptNo ?? s.externalId) : ''}</Typography>
          </Box>
          <IconButton aria-label={translate('Kapat')} onClick={onClose}>
            <CloseIcon />
          </IconButton>
        </Stack>
        <ErrorAlert error={q.error} />
        {q.isPending && id && <Loading />}
        {s && (
          <>
            <Stack direction="row" spacing={1} sx={{ mb: 2 }} flexWrap="wrap" useFlexGap>
              <ReceiptBadge row={s} />
              <Typography variant="body2" color="text.secondary">
                {s.branchName} · {fmtDateTime(s.soldAt)}
              </Typography>
            </Stack>
            <Facts
              rows={[
                [translate('Garson'), s.staffName ? `${s.staffName}${s.staffMapped ? '' : translate(' (eşlenmedi)')}` : '–'],
                [translate('Toplam'), `${s.type === 'RETURN' ? signMark('−') : ''}${fmtMoney(s.total, s.currency)}`],
                ...(s.discountTotal ? ([[translate('İndirim'), fmtMoney(s.discountTotal, s.currency)]] as [string, string][]) : []),
                ...(s.taxTotal !== null ? ([['KDV', fmtMoney(s.taxTotal, s.currency)]] as [string, string][]) : []),
                ...(s.cancelledAt ? ([[translate('İptal|durum'), fmtDateTime(s.cancelledAt)]] as [string, string][]) : []),
              ]}
            />
            <Divider sx={{ my: 2 }} />
            <Typography sx={{ fontWeight: 600, mb: 1 }}>{translate('Ürünler')}</Typography>
            {s.items.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                {translate('Kasa bu fişin ürün satırlarını göndermedi.')}
              </Typography>
            ) : (
              <StackedTable>
                <Table size="small" aria-label={translate('Fişteki ürünler')}>
                  <TableHead>
                    <TableRow>
                      <TableCell>{translate('Ürün')}</TableCell>
                      <TableCell align="right">{translate('Adet')}</TableCell>
                      <TableCell align="right">{translate('KDV')}</TableCell>
                      <TableCell align="right">{translate('Tutar')}</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {s.items.map((i, n) => (
                      <TableRow key={n}>
                        <TableCell>
                          {i.name}
                          {i.staffName && i.staffName !== s.staffName && (
                            <Typography variant="caption" color="text.secondary" component="div">
                              {i.staffName}
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell align="right">{i.quantity.toLocaleString(currentLocale())}</TableCell>
                        <TableCell align="right">{i.taxRateBp === null ? '–' : fmtPct(i.taxRateBp / 100)}</TableCell>
                        <TableCell align="right">{fmtMoney(i.total, s.currency)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </StackedTable>
            )}
            <Divider sx={{ my: 2 }} />
            <Typography sx={{ fontWeight: 600, mb: 1 }}>{translate('Ödeme')}</Typography>
            {s.payments.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                {translate('Ödeme bilgisi yok.')}
              </Typography>
            ) : (
              <Facts rows={s.payments.map((p) => [p.label, fmtMoney(p.amount, s.currency)] as [string, string])} />
            )}
          </>
        )}
      </Box>
    </Drawer>
  );
}

// ---- Ürün ayrıntısı ----

export function useProductDetail(filters: SalesFilters, name: string | null) {
  const { api, accountId } = useSession();
  const path = `/sales/product?${salesQuery(filters, name ? { name } : {})}`;
  return useQuery({ queryKey: ['sales-product', accountId, path], queryFn: () => api.get<SalesProductDetail>(path), enabled: !!accountId && !!name });
}

export function ProductDrawer({ name, q, onClose }: { name: string | null; q: ReturnType<typeof useProductDetail>; onClose: () => void }) {
  const p = q.isError ? undefined : q.data;
  const topHours = useMemo(() => (p ? [...p.hours].filter((h) => h.quantity > 0).sort((a, b) => b.quantity - a.quantity).slice(0, 3) : []), [p]);
  const prevNote = p ? translate('önceki dönem ({baslangic} – {bitis})', { baslangic: fmtDate(p.previousPeriod.from), bitis: fmtDate(p.previousPeriod.to) }) : '';
  return (
    <Drawer anchor="right" open={!!name} onClose={onClose} slotProps={{ paper: { sx: { width: { xs: '100%', sm: 560 } } } }}>
      <Box sx={{ p: 3 }} role="dialog" aria-label={translate('Ürün ayrıntısı')}>
        <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
          <Box>
            <Typography variant="overline" color="text.secondary">
              {p?.category ?? translate('Ürün')}
            </Typography>
            <Typography variant="h6">{name}</Typography>
          </Box>
          <IconButton aria-label={translate('Kapat')} onClick={onClose}>
            <CloseIcon />
          </IconButton>
        </Stack>
        <ErrorAlert error={q.error} />
        {q.isPending && name && <Loading />}
        {p && (
          <>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              {fmtDate(p.period.from)} – {fmtDate(p.period.to)}
            </Typography>
            <Grid container spacing={1.5} sx={{ mb: 2 }}>
              <Grid size={6}>
                <StatTile
                  label={translate('Satılan adet')}
                  value={p.quantity.toLocaleString(currentLocale())}
                  change={fmtChange(p.change.quantity)}
                  trend={p.change.quantity === null ? 'neutral' : p.change.quantity >= 0 ? 'good' : 'bad'}
                  note={prevNote}
                />
              </Grid>
              <Grid size={6}>
                <StatTile
                  label={translate('Ciro')}
                  value={fmtMoney(p.revenue, p.currency)}
                  change={fmtChange(p.change.revenue)}
                  trend={p.change.revenue === null ? 'neutral' : p.change.revenue >= 0 ? 'good' : 'bad'}
                  note={[
                    translate('net cironun {oran}', { oran: fmtPct(p.revenueShare) }),
                    translate('önceki dönem {tutar}', { tutar: p.previous.revenue == null ? '–' : fmtMoney(p.previous.revenue, p.currency) }),
                  ].join(' · ')}
                />
              </Grid>
              <Grid size={6}>
                <StatTile label={translate('Ortalama fiyat')} value={p.quantity ? fmtMoney(p.avgPrice, p.currency) : '–'} note={translate('indirimler düşülmüş')} />
              </Grid>
              <Grid size={6}>
                <StatTile label={translate('Fişlerde geçme')} value={fmtPct(p.receiptShare)} note={translate('{n} fiş', { n: fmtNumber(p.receipts) })} />
              </Grid>
            </Grid>
            {p.days.length > 1 && (
              <Card variant="outlined" sx={{ p: 2, mb: 2 }}>
                <BarChart
                  title={translate('Günlere göre satılan adet')}
                  axis={(v) => compactNumber.format(v)}
                  points={p.days.map((d) => ({ key: d.day, label: d.day.slice(8), value: d.quantity, title: fmtDate(d.day), detail: translate('{n} adet · {tutar}', { n: fmtNumber(d.quantity), tutar: fmtMoney(d.revenue, p.currency) }) }))}
                />
              </Card>
            )}
            {topHours.length > 0 && (
              <Typography variant="body2" sx={{ mb: 2 }}>
                {translate('En çok satıldığı saatler:')} {topHours.map((h) => `${hh(h.hour)}:00 (${h.quantity.toLocaleString(currentLocale())})`).join(', ')}
              </Typography>
            )}
            {p.branches.length > 1 && (
              <Box sx={{ mb: 2 }}>
                <Typography sx={{ fontWeight: 600, mb: 1 }}>{translate('Şubeler')}</Typography>
                <Facts rows={p.branches.map((b) => [b.branchName, translate('{n} adet · {tutar}', { n: fmtNumber(b.quantity), tutar: fmtMoney(b.revenue, p.currency) })] as [string, string])} />
              </Box>
            )}
            {p.staff.length > 0 && (
              <Box>
                <Typography sx={{ fontWeight: 600, mb: 1 }}>{translate('En çok satan personel')}</Typography>
                <Facts rows={p.staff.map((s) => [s.mapped || s.name === 'Garson bilgisi yok' ? translate(s.name) : translate('{name} (eşlenmedi)', { name: s.name }), translate('{n} adet · {tutar}', { n: fmtNumber(s.quantity), tutar: fmtMoney(s.revenue, p.currency) })] as [string, string])} />
              </Box>
            )}
          </>
        )}
      </Box>
    </Drawer>
  );
}

// ---- küçük parçalar ----

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  const ds = useDs();
  return (
    <Box component="dl" sx={{ m: 0 }}>
      {rows.map(([k, v], i) => (
        <Stack key={`${k}-${i}`} direction="row" justifyContent="space-between" spacing={2} sx={{ py: 0.75, borderBottom: `1px solid ${ds.line}` }}>
          <Typography component="dt" variant="body2" sx={{ color: ds.ink2 }}>
            {k}
          </Typography>
          <Typography component="dd" variant="body2" sx={{ m: 0, fontWeight: 600, textAlign: 'right' }}>
            {v}
          </Typography>
        </Stack>
      ))}
    </Box>
  );
}

export function Bar({ value, max, width = 160 }: { value: number; max: number; width?: number }) {
  const ds = useDs();
  const pct = max > 0 ? Math.max(0, Math.round((value / max) * 100)) : 0;
  return (
    <Box sx={{ width, height: 8, bgcolor: ds.accentSoft, borderRadius: '4px', display: 'inline-block', verticalAlign: 'middle' }}>
      <Box sx={{ width: `${pct}%`, height: '100%', bgcolor: ds.series1, borderRadius: '4px' }} />
    </Box>
  );
}

export function SimpleTable({
  head,
  children,
  empty = false,
  emptyText,
  label,
  footer,
  step,
}: {
  head: ReactNode[];
  children: ReactNode;
  empty?: boolean;
  emptyText?: string;
  label?: string;
  footer?: ReactNode[];
  /** Telefonda ilk görünen satır sayısı. */
  step?: number;
}) {
  if (empty) return <EmptyState title={translate('Bu aralıkta kayıt yok')} text={emptyText ?? translate('Tarihleri ya da şube seçimini değiştirerek tekrar bakabilirsiniz.')} />;
  return (
    <StackedTable step={step} component={Card}>
      <Table size="small" aria-label={label}>
        <TableHead>
          <TableRow>
            {head.map((h, i) => (
              <TableCell key={i} align={i === 0 ? 'left' : 'right'}>
                {h}
              </TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>{children}</TableBody>
        {footer && (
          <TableFooter>
            <TableRow>
              {footer.map((f, i) => (
                <TableCell key={i} align={i === 0 ? 'left' : 'right'} sx={{ fontWeight: 700, color: 'text.primary', fontSize: 14 }}>
                  {f}
                </TableCell>
              ))}
            </TableRow>
          </TableFooter>
        )}
      </Table>
    </StackedTable>
  );
}

/** Tablo dar ekranda yana kayar: cümleler sözcük sözcük bölünmez, süre ve tarih tek satır kalır. */
const cellWidth = (cell: ReactNode, i: number) => {
  if (i === 0 || typeof cell !== 'string') return undefined;
  return cell.length <= 24 ? { whiteSpace: 'nowrap' } : { minWidth: 160 };
};

export function Row({ cells, onClick }: { cells: ReactNode[]; onClick?: () => void }) {
  return (
    <TableRow hover={!!onClick} onClick={onClick} sx={onClick ? { cursor: 'pointer' } : undefined}>
      {cells.map((c, i) => (
        <TableCell key={i} align={i === 0 ? 'left' : 'right'} sx={cellWidth(c, i)}>
          {c}
        </TableCell>
      ))}
    </TableRow>
  );
}
