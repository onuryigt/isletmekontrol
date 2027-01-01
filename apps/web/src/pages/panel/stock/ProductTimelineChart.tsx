/**
 * Ürün ayrıntısı, "Zaman grafiği" sekmesi: dönem dönem (gün, hafta, ay)
 * giriş, satış tüketimi, zayi ve diğer çıkışlar yığılmış çubukla; dönem sonu
 * bakiyesi çizgiyle. Grafiğin altında aynı verinin tablosu her zaman durur
 * (ekran okuyucu ve dar ekran için). Sınıflama tüketim raporuyla aynıdır.
 */
import { Box, Card, Grid, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableFooter, TableHead, TableRow, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { niceMax } from '../../../components/charts/HourlyChart';
import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { StatTile } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { useSession } from '../../../lib/session';
import { convertQty, fmtQty, type Product, stockQs } from '../../../lib/stock';
import { ExportButtons, Filters, numCell, RangeFields, shiftDayKey, todayKey } from './common';
import { currentLocale, t as translate, tx } from '../../../i18n';

export type Granularity = 'day' | 'week' | 'month';

type InKey = 'purchase' | 'transfer' | 'production' | 'countSurplus' | 'initial' | 'adjustment';
type OutKey = 'sale' | 'waste' | 'production' | 'countLoss' | 'transfer' | 'adjustment';
interface Money {
  purchase: number;
  consumption: number;
  waste: number;
  totalIn: number;
  totalOut: number;
}

export interface TimelinePeriod {
  key: string;
  from: string;
  to: string;
  in: Record<InKey, number>;
  out: Record<OutKey, number>;
  totalIn: number;
  totalOut: number;
  consumption: number;
  balance: number;
  value: Money | null;
}

export interface ProductTimeline {
  product: { id: string; name: string; code: string; unit: string };
  granularity: Granularity;
  from: string;
  to: string;
  days: number;
  branches: { id: string; name: string }[];
  warehouses: { id: string; name: string; branchId: string; archived: boolean }[];
  seesCost: boolean;
  opening: number;
  closing: number;
  closingValue: number | null;
  periods: TimelinePeriod[];
  totals: { in: Record<InKey, number>; out: Record<OutKey, number>; totalIn: number; totalOut: number; consumption: number; avgDailyConsumption: number; value: Money | null };
}

const GRANULARITY_LABEL: Record<Granularity, string> = { day: tx('Gün'), week: tx('Hafta'), month: tx('Ay') };
/** Varsayılan aralık (gün): 30 gün, 12 hafta, 12 ay. */
const DEFAULT_DAYS: Record<Granularity, number> = { day: 30, week: 84, month: 365 };
const MONTHS = [tx('Oca'), tx('Şub'), tx('Mar'), tx('Nis'), tx('May'), tx('Haz'), tx('Tem'), tx('Ağu'), tx('Eyl'), tx('Eki'), tx('Kas'), tx('Ara')];

/** Grafikte "diğer çıkış": sayım eksiği, transfer çıkışı ve eksi düzeltme. */
export const otherOut = (p: Pick<TimelinePeriod, 'out'>) => p.out.production + p.out.countLoss + p.out.transfer + p.out.adjustment;

/** Dönemin eksendeki kısa adı: gün "14", hafta "14 Ara", ay "Ara 26". */
export function periodLabel(p: Pick<TimelinePeriod, 'key' | 'from' | 'to'>, g: Granularity): string {
  const [y, m, d] = p.from.split('-').map(Number);
  if (g === 'month') return `${translate(MONTHS[m - 1])} ${String(y).slice(2)}`;
  if (g === 'week') return `${d} ${translate(MONTHS[m - 1])}`;
  return String(d);
}

/** Dönemin uzun adı (tablo ve ipucu). */
export function periodTitle(p: Pick<TimelinePeriod, 'from' | 'to'>): string {
  return p.from === p.to ? fmtDate(p.from) : `${fmtDate(p.from)} – ${fmtDate(p.to)}`;
}

export function defaultRange(g: Granularity, today: string) {
  return { from: shiftDayKey(today, -(DEFAULT_DAYS[g] - 1)), to: today };
}

function useTimeline(productId: string, f: { granularity: Granularity; from: string; to: string; branchId?: string; warehouseId?: string }) {
  const { api, accountId } = useSession();
  const path = `/stock/products/${productId}/timeline${stockQs(f)}`;
  return useQuery({
    queryKey: ['stock-product-timeline', accountId, path],
    queryFn: () => api.get<ProductTimeline>(path),
    enabled: !!accountId && f.from <= f.to,
    placeholderData: keepPreviousData,
  });
}

// ---------------------------------------------------------------------------
// Grafik
// ---------------------------------------------------------------------------

const HEIGHT = 200;
const PAD_LEFT = 52;
const PAD_RIGHT = 8;
const PAD_BOTTOM = 22;
const PAD_TOP = 8;
const compactFmt = () => new Intl.NumberFormat(currentLocale(), { notation: 'compact', maximumFractionDigits: 1 });

function useWidth(fallback = 640) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.clientWidth) setWidth(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width) || fallback));
    ro.observe(el);
    return () => ro.disconnect();
  }, [fallback]);
  return [ref, width] as const;
}

interface Series {
  key: 'in' | 'sale' | 'waste' | 'other';
  label: string;
  color: string;
}

function TimelineSvg({ data, conv, unit }: { data: ProductTimeline; conv(n: number): number; unit: string }) {
  const ds = useDs();
  const titleId = useId();
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const series: Series[] = [
    { key: 'in', label: translate('Giriş|stok'), color: ds.series1 },
    { key: 'sale', label: translate('Satış tüketimi'), color: ds.warn },
    { key: 'waste', label: translate('Zayi'), color: ds.crit },
    { key: 'other', label: translate('Diğer çıkış'), color: ds.series0 },
  ];
  const pts = data.periods.map((p) => ({
    p,
    in: Math.max(0, conv(p.totalIn)),
    sale: Math.max(0, conv(p.out.sale)),
    waste: Math.max(0, conv(p.out.waste)),
    other: Math.max(0, conv(otherOut(p))),
    balance: conv(p.balance),
  }));
  const top = niceMax(Math.max(1, ...pts.map((x) => Math.max(x.in, x.sale + x.waste + x.other, x.balance))));
  const minBalance = Math.min(0, ...pts.map((x) => x.balance));
  const bottom = minBalance < 0 ? -niceMax(-minBalance) : 0;
  const plotW = Math.max(120, width - PAD_LEFT - PAD_RIGHT);
  const plotH = HEIGHT - PAD_BOTTOM - PAD_TOP;
  const slot = plotW / pts.length;
  const barW = Math.max(2, Math.min(14, (slot - 3) / 2));
  const y = (v: number) => PAD_TOP + plotH - ((v - bottom) / (top - bottom)) * plotH;
  const zero = y(0);
  const labelEvery = Math.max(1, Math.ceil(44 / slot));
  const cx = (i: number) => PAD_LEFT + i * slot + slot / 2;
  const line = pts.map((x, i) => `${i === 0 ? 'M' : 'L'}${cx(i).toFixed(1)},${y(x.balance).toFixed(1)}`).join(' ');
  const hp = hover === null ? null : pts[hover];
  const ticks = bottom < 0 ? [bottom, 0, top / 2, top] : [0, top / 2, top];
  const t = data.totals;
  const summary = translate('{name}: {periodTitle} arasında toplam giriş {miktar} {unit}, tüketim {fmtQty2} {unit2}, zayi {fmtQty3} {unit3}; dönem sonu bakiye {fmtQty4} {unit4}. Ayrıntı aşağıdaki tabloda.', { name: data.product.name, periodTitle: periodTitle(data), miktar: fmtQty(conv(t.totalIn)), unit, fmtQty2: fmtQty(conv(t.consumption)), unit2: unit, fmtQty3: fmtQty(conv(t.out.waste)), unit3: unit, fmtQty4: fmtQty(conv(data.closing)), unit4: unit });

  return (
    <Box>
      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" alignItems="center" sx={{ fontSize: 12, color: 'text.secondary', mb: 1 }} aria-hidden>
        {series.map((s) => (
          <Stack key={s.key} direction="row" spacing={0.75} alignItems="center">
            <Box sx={{ width: 10, height: 10, borderRadius: 0.5, bgcolor: s.color }} />
            <span>{s.label}</span>
          </Stack>
        ))}
        <Stack direction="row" spacing={0.75} alignItems="center">
          <Box sx={{ width: 14, height: 0, borderTop: 2, borderColor: ds.ink }} />
          <span>{translate('Dönem sonu bakiye')}</span>
        </Stack>
      </Stack>
      <Box ref={ref} sx={{ position: 'relative', width: '100%' }} onMouseLeave={() => setHover(null)}>
        <span id={titleId} style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>
          {summary}
        </span>
        <svg direction="ltr" width={width} height={HEIGHT} role="img" aria-labelledby={titleId} style={{ display: 'block', overflow: 'visible' }}>
          {ticks.map((v) => (
            <g key={v}>
              <line x1={PAD_LEFT} x2={PAD_LEFT + plotW} y1={y(v)} y2={y(v)} stroke={v === 0 ? ds.line2 : ds.line} strokeWidth={1} />
              <text x={PAD_LEFT - 8} y={y(v) + 4} textAnchor="end" fontSize={11} fill={ds.ink3}>
                {compactFmt().format(v)}
              </text>
            </g>
          ))}
          {pts.map((x, i) => {
            const left = PAD_LEFT + i * slot + (slot - 2 * barW - 1) / 2;
            const right = left + barW + 1;
            let acc = 0;
            const stack = (['sale', 'waste', 'other'] as const).map((k) => {
              const from = acc;
              acc += x[k];
              return { k, from, to: acc };
            });
            const dim = hover === null || hover === i ? 1 : 0.6;
            return (
              <g key={x.p.key} opacity={dim}>
                {x.in > 0 && <rect x={left} y={y(x.in)} width={barW} height={Math.max(0.5, zero - y(x.in))} fill={series[0].color} rx={Math.min(2, barW / 2)} />}
                {stack.map((s) =>
                  s.to > s.from ? <rect key={s.k} x={right} y={y(s.to)} width={barW} height={Math.max(0.5, y(s.from) - y(s.to))} fill={series.find((z) => z.key === s.k)!.color} /> : null,
                )}
                {i % labelEvery === 0 && (
                  <text x={cx(i)} y={HEIGHT - 6} textAnchor="middle" fontSize={11} fill={ds.ink3}>
                    {periodLabel(x.p, data.granularity)}
                  </text>
                )}
              </g>
            );
          })}
          <path d={line} fill="none" stroke={ds.ink} strokeWidth={1.75} strokeLinejoin="round" />
          {pts.length <= 60 && pts.map((x, i) => <circle key={x.p.key} cx={cx(i)} cy={y(x.balance)} r={hover === i ? 3.5 : 2} fill={ds.ink} />)}
          {pts.map((x, i) => (
            <rect key={x.p.key} data-testid={`donem-${x.p.key}`} x={PAD_LEFT + i * slot} y={PAD_TOP} width={slot} height={plotH} fill="transparent" onMouseEnter={() => setHover(i)} onTouchStart={() => setHover(i)} />
          ))}
        </svg>
        {hp && (
          <Box
            role="tooltip"
            sx={{
              position: 'absolute',
              top: 0,
              left: Math.min(Math.max(0, cx(hover!) - 95), Math.max(0, width - 190)),
              width: 190,
              pointerEvents: 'none',
              bgcolor: 'background.paper',
              border: 1,
              borderColor: 'divider',
              borderRadius: 1.5,
              boxShadow: 2,
              px: 1.5,
              py: 1,
              fontSize: 12.5,
            }}
          >
            <Box sx={{ fontWeight: 600, mb: 0.5 }}>{periodTitle(hp.p)}</Box>
            <Box>{translate('Giriş:')}{' '}{fmtQty(hp.in)} {unit}</Box>
            <Box>{translate('Satış tüketimi:')}{' '}{fmtQty(hp.sale)} {unit}</Box>
            <Box>{translate('Zayi:')}{' '}{fmtQty(hp.waste)} {unit}</Box>
            <Box>{translate('Diğer çıkış:')}{' '}{fmtQty(hp.other)} {unit}</Box>
            <Box sx={{ fontWeight: 600 }}>{translate('Bakiye:')}{' '}{fmtQty(hp.balance)} {unit}</Box>
          </Box>
        )}
      </Box>
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Tablo
// ---------------------------------------------------------------------------

const hideXs = { display: { xs: 'none', sm: 'table-cell' } } as const;

function TimelineTable({ data, conv }: { data: ProductTimeline; conv(n: number): number }) {
  const q = (n: number) => fmtQty(conv(n));
  const t = data.totals;
  const cost = data.seesCost;
  return (
    <TableContainer component={Card} sx={{ mt: 2 }}>
      <Table size="small" aria-label={translate('Dönemlere göre giriş, tüketim ve bakiye')}>
        <TableHead>
          <TableRow>
            <TableCell>{translate('Dönem')}</TableCell>
            <TableCell align="right">{translate('Giriş|stok')}</TableCell>
            <TableCell align="right">{translate('Satış tüketimi')}</TableCell>
            <TableCell align="right">{translate('Zayi')}</TableCell>
            <TableCell align="right" sx={hideXs}>
              {translate('Diğer çıkış')}
            </TableCell>
            <TableCell align="right" sx={hideXs}>
              {translate('Tüketim')}
            </TableCell>
            <TableCell align="right">{translate('Bakiye|stok')}</TableCell>
            {cost && (
              <TableCell align="right" sx={hideXs}>
                {translate('Tüketim maliyeti')}
              </TableCell>
            )}
          </TableRow>
        </TableHead>
        <TableBody>
          {data.periods.map((p) => {
            const empty = p.totalIn === 0 && p.totalOut === 0;
            return (
              <TableRow key={p.key} hover sx={empty ? { '& td': { color: 'text.secondary' } } : undefined}>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{periodTitle(p)}</TableCell>
                <TableCell align="right" sx={numCell}>
                  {q(p.totalIn)}
                </TableCell>
                <TableCell align="right" sx={numCell}>
                  {q(p.out.sale)}
                </TableCell>
                <TableCell align="right" sx={numCell}>
                  {q(p.out.waste)}
                </TableCell>
                <TableCell align="right" sx={{ ...numCell, ...hideXs }}>
                  {q(otherOut(p))}
                </TableCell>
                <TableCell align="right" sx={{ ...numCell, ...hideXs }}>
                  {q(p.consumption)}
                </TableCell>
                <TableCell align="right" sx={{ ...numCell, fontWeight: 600, color: p.balance < 0 ? 'error.main' : undefined }}>
                  {q(p.balance)}
                </TableCell>
                {cost && (
                  <TableCell align="right" sx={{ ...numCell, ...hideXs }}>
                    {p.value ? fmtMoney(p.value.consumption) : '–'}
                  </TableCell>
                )}
              </TableRow>
            );
          })}
        </TableBody>
        <TableFooter>
          <TableRow sx={{ '& td': { fontWeight: 600, color: 'text.primary' } }}>
            <TableCell>{translate('Toplam')}</TableCell>
            <TableCell align="right" sx={numCell}>
              {q(t.totalIn)}
            </TableCell>
            <TableCell align="right" sx={numCell}>
              {q(t.out.sale)}
            </TableCell>
            <TableCell align="right" sx={numCell}>
              {q(t.out.waste)}
            </TableCell>
            <TableCell align="right" sx={{ ...numCell, ...hideXs }}>
              {q(otherOut(t))}
            </TableCell>
            <TableCell align="right" sx={{ ...numCell, ...hideXs }}>
              {q(t.consumption)}
            </TableCell>
            <TableCell align="right" sx={numCell}>
              {q(data.closing)}
            </TableCell>
            {cost && (
              <TableCell align="right" sx={{ ...numCell, ...hideXs }}>
                {t.value ? fmtMoney(t.value.consumption) : '–'}
              </TableCell>
            )}
          </TableRow>
        </TableFooter>
      </Table>
    </TableContainer>
  );
}

// ---------------------------------------------------------------------------
// Sekme
// ---------------------------------------------------------------------------

export function ProductTimelineTab({ product }: { product: Pick<Product, 'id' | 'unit' | 'displayUnit'> }) {
  const today = todayKey();
  const [granularity, setGranularity] = useState<Granularity>('week');
  const [range, setRange] = useState(() => defaultRange('week', today));
  const [branchId, setBranchId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const filter = { granularity, from: range.from, to: range.to, branchId: branchId || undefined, warehouseId: warehouseId || undefined };
  const q = useTimeline(product.id, filter);
  const data = q.data;
  const unit = product.displayUnit && product.displayUnit.family === product.unit.family ? product.displayUnit : product.unit;
  const conv = useMemo(() => (unit === product.unit ? (n: number) => n : (n: number) => convertQty(n, product.unit, unit)), [unit, product.unit]);
  const warehouses = (data?.warehouses ?? []).filter((w) => !branchId || w.branchId === branchId);
  const manyBranches = (data?.branches.length ?? 0) > 1;
  const hasMoves = !!data && data.periods.some((p) => p.totalIn !== 0 || p.totalOut !== 0);
  const qty = (n: number) => `${fmtQty(conv(n))} ${unit.abbreviation}`;

  return (
    <>
      <Filters>
        <ToggleButtonGroup
          size="small"
          exclusive
          value={granularity}
          aria-label={translate('Dönem')}
          onChange={(_, v: Granularity | null) => {
            if (!v) return;
            setGranularity(v);
            setRange(defaultRange(v, today));
          }}
        >
          {(['day', 'week', 'month'] as const).map((g) => (
            <ToggleButton key={g} value={g} sx={{ px: 1.75 }}>
              {translate(GRANULARITY_LABEL[g])}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
        <RangeFields range={range} onRange={setRange} today={today} />
        {manyBranches && (
          <TextField
            select
            size="small"
            label={translate('Şube')}
            value={branchId}
            onChange={(e) => {
              setBranchId(e.target.value);
              setWarehouseId('');
            }}
            sx={{ minWidth: 170 }}
          >
            <MenuItem value="">{translate('Bütün şubeler')}</MenuItem>
            {data!.branches.map((b) => (
              <MenuItem key={b.id} value={b.id}>
                {b.name}
              </MenuItem>
            ))}
          </TextField>
        )}
        {(data?.warehouses.length ?? 0) > 1 && (
          <TextField select size="small" label={translate('Depo')} value={warehouses.some((w) => w.id === warehouseId) ? warehouseId : ''} onChange={(e) => setWarehouseId(e.target.value)} sx={{ minWidth: 170 }}>
            <MenuItem value="">{translate('Bütün depolar')}</MenuItem>
            {warehouses.map((w) => (
              <MenuItem key={w.id} value={w.id}>
                {manyBranches && !branchId ? `${data!.branches.find((b) => b.id === w.branchId)?.name ?? ''} · ` : ''}
                {w.name}
                {w.archived ? translate(' (arşivli)') : ''}
              </MenuItem>
            ))}
          </TextField>
        )}
      </Filters>
      {range.from > range.to && <ErrorAlert error={new Error(translate('Başlangıç tarihi bitişten sonra olamaz.'))} />}
      {q.isPending && range.from <= range.to && <Loading label={translate('Grafik yükleniyor')} />}
      <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
      {data && (
        <Box sx={{ opacity: q.isFetching ? 0.7 : 1, transition: 'opacity .15s' }} aria-busy={q.isFetching}>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={translate('Toplam giriş')} value={qty(data.totals.totalIn)} note={data.totals.value ? translate('Alış {tutar}', { tutar: fmtMoney(data.totals.value.purchase) }) : undefined} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={translate('Toplam tüketim')} value={qty(data.totals.consumption)} note={data.totals.value ? translate('Maliyet {tutar}', { tutar: fmtMoney(data.totals.value.consumption) }) : translate('Satış, zayi ve sayım farkı')} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={translate('Ortalama günlük tüketim')} value={qty(data.totals.avgDailyConsumption)} note={translate('{days} gün üzerinden', { days: data.days })} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={translate('Dönem sonu bakiye')} value={qty(data.closing)} note={translate('Dönem başı {miktar}', { miktar: qty(data.opening) })} trend={data.closing < 0 ? 'bad' : 'neutral'} />
            </Grid>
          </Grid>
          <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ xs: 'flex-start', sm: 'center' }} spacing={1} sx={{ mb: 1.5 }}>
            <Typography component="h2" sx={{ fontSize: 15, fontWeight: 600 }}>
              {translate('{olcek} bazında giriş, tüketim ve zayi · {donem}', { olcek: translate(GRANULARITY_LABEL[data.granularity]), donem: periodTitle(data) })}
            </Typography>
            <ExportButtons path={`/stock/products/${product.id}/timeline/export${stockQs(filter)}`} name="urun-zaman-grafigi" disabled={!hasMoves} />
          </Stack>
          {!hasMoves ? (
            <EmptyState title={translate('Bu aralıkta hareket yok')} text={data.opening !== 0 ? translate('Bakiye aralık boyunca {miktar} olarak kaldı. Tarih aralığını genişletin.', { miktar: qty(data.opening) }) : translate('Tarih aralığını genişletin ya da başka şube veya depo seçin.')} />
          ) : (
            <>
              <Card sx={{ p: { xs: 1.5, sm: 2 } }}>
                <TimelineSvg data={data} conv={conv} unit={unit.abbreviation} />
              </Card>
              <TimelineTable data={data} conv={conv} />
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
                {translate('Miktarlar {birim} cinsindendir. Tüketim, tüketim raporuyla aynı hesaplanır: satış (reçeteden) + zayi + sayım farkı. Diğer çıkış: sayım eksiği, depo transferi ve elle düzeltme.', { birim: unit.abbreviation })}
              </Typography>
            </>
          )}
        </Box>
      )}
    </>
  );
}
