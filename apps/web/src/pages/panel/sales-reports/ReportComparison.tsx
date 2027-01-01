import { Box, Button, Checkbox, FormControlLabel, Stack, TextField, Typography } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { useRef, useState } from 'react';
import { dsOf } from '../../../design/ds';
import { extraSeriesColor } from '../../../design/tokens';
import { ChartDownloads } from '../../../components/charts/chartExport';
import { cellsForCurrency, productKeys, productsParam, type ReportChart } from '../../../lib/salesReports';
import { currentLocale, t as translate } from '../../../i18n';

type Series = ReportChart['series'][number] & { axis?: 'right' };

/** Serinin toplamı (yalnız sayılabilen değerler). */
export function seriesTotal(values: number[]): number {
  return values.reduce((a, v) => a + (Number.isFinite(v) ? v : 0), 0);
}

/**
 * Aynı zaman diliminde tutar ve adedi, kendi ölçeklerinde gösterir. `stacked` ile seriler
 * üst üste (yığılmış) çizilir; lejantta her serinin toplamı yazar. PNG ve SVG indirilebilir.
 */
export function ReportComparison({ currency, title, labels, series, kind, stacked = false }: Omit<ReportChart, 'series'> & { title: string; series: Series[]; currency?: string | null }) {
  const cellText = cellsForCurrency(currency);
  const [line, setLine] = useState(false);
  const stack = stacked && !line && !series.some(s => s.axis);
  const svg = useRef<SVGSVGElement>(null);
  const theme = useTheme();
  const ds = dsOf(theme);
  const colors = [ds.series1, ds.series0];
  const both = series.some(s => s.axis);
  const slot = Math.max(62, series.length * 13);
  const width = Math.max(650, labels.length * slot + 180);
  const step = (width - 180) / Math.max(1, labels.length);
  const x = (i: number) => 90 + (i + 0.5) * step;
  const scale = (right: boolean) => {
    const values = stack
      ? labels.map((_, i) => series.reduce((a, s) => a + Math.max(0, Number.isFinite(s.values[i]) ? s.values[i] : 0), 0))
      : series.filter(s => !!s.axis === right).flatMap(s => s.values).filter(Number.isFinite);
    const max = values.reduce((a,b) => Math.max(a,b), 1);
    const min = values.reduce((a,b) => Math.min(a,b), 0);
    return { max, min, y: (v: number) => 220 - 178 * (v-min)/(max-min) };
  };
  const left = scale(false), right = scale(true);
  // Yığılmış çizimde her serinin sütun tabanı, önceki serilerin toplamıdır.
  const base = (j: number, i: number) => series.slice(0, j).reduce((a, s) => a + Math.max(0, Number.isFinite(s.values[i]) ? s.values[i] : 0), 0);
  const grand = series.filter(s => !s.axis).reduce((a, s) => a + seriesTotal(s.values), 0);
  if (!labels.length || !series.length) return null;
  return <Box sx={{ mb: 2 }}>
    <Stack direction="row" alignItems="center" useFlexGap flexWrap="wrap" spacing={1}>
      <Typography variant="subtitle2">{title}</Typography>
      <Button size="small" aria-pressed={!line} onClick={() => setLine(false)}>{translate('Çubuk')}</Button>
      <Button size="small" aria-pressed={line} onClick={() => setLine(true)}>{translate('Çizgi')}</Button>
      <ChartDownloads svg={svg} title={title} background={ds.surface} />
    </Stack>
    <Box sx={{ overflowX: 'auto', bgcolor: ds.surface, borderRadius: 2 }}>
      <svg direction="ltr" ref={svg} role="img" aria-label={title} width={width} height={302 + 20 * Math.ceil(series.length / 2)} fontSize={12} fontFamily="sans-serif" fill={ds.ink} style={{ backgroundColor: ds.surface }}>
        <title>{title}</title>
        <text x={12} y={20}>{title}</text>
        {[0, 0.5, 1].map(t => <g key={t}>
          <line x1={90} x2={width-90} y1={42+t*178} y2={42+t*178} stroke={ds.line}/>
          <text x={85} y={46+t*178} textAnchor="end">{cellText(kind, left.max-t*(left.max-left.min))}</text>
          {both && <text x={width-85} y={46+t*178}>{cellText('money', Math.round(right.max-t*(right.max-right.min)))}</text>}
        </g>)}
        {labels.map((label,i) => <text key={i} x={x(i)} y={240} textAnchor="end" transform={`rotate(-25 ${x(i)} 240)`}>{label.slice(0,16)}<title>{label}</title></text>)}
        {series.map((s,j) => {
          const complete = s.values.every(Number.isFinite);
          const color = colors[j] ?? extraSeriesColor(theme.palette.mode, j - colors.length);
          const { y } = s.axis ? right : left;
          const size = Math.min(32, step*0.8/series.length);
          return <g key={j} fill={color}>
            <text x={16 + (j%2)*width/2} y={302 + Math.floor(j/2)*20} fill={ds.ink}><tspan fill={color}>■</tspan> {s.name}{s.axis ? ` · ${translate('sağ')}` : ''} · {translate('Toplam {tutar}', { tutar: cellText(s.axis ? 'money' : kind, seriesTotal(s.values)) })}{!s.axis && stack && grand ? ` (%${(Math.round(seriesTotal(s.values) / grand * 1000) / 10).toLocaleString(currentLocale())})` : ''}</text>
            {line && complete && <polyline stroke={color} strokeWidth={2} fill="none" points={s.values.map((v,i) => x(i)+','+y(v)).join(' ')}/>}
            {s.values.map((v,i) => !Number.isFinite(v) ? null : <g key={i}>
              {line && i > 0 && !complete && Number.isFinite(s.values[i-1]) &&
                <line x1={x(i-1)} x2={x(i)} y1={y(s.values[i-1])} y2={y(v)} stroke={color} strokeWidth={2}/>}
              <title>{labels[i]} · {s.name} · {cellText(s.axis ? 'money' : kind, v)}</title>
              {line ? <circle cx={x(i)} cy={y(v)} r={3}/> : stack ?
                <rect x={x(i)-Math.min(32, step*0.7)/2} width={Math.min(32, step*0.7)} y={y(base(j,i)+Math.max(0,v))} height={Math.abs(y(base(j,i)+Math.max(0,v))-y(base(j,i)))}/> :
                <rect x={x(i)+(j-series.length/2)*size} width={size-1} y={Math.min(y(v), y(0))} height={Math.abs(y(v)-y(0))}/>}
            </g>)}
          </g>;
        })}
      </svg>
    </Box>
  </Box>;
}

/** Kategori adının üst zinciri, kökten en yakın üste (döngüye karşı korumalı). */
export function chainOf(parent: Map<string, string | null>, name: string): string[] {
  const out: string[] = [];
  const seen = new Set([name]);
  for (let p = parent.get(name) ?? null; p && !seen.has(p); p = parent.get(p) ?? null) {
    out.unshift(p);
    seen.add(p);
  }
  return out;
}

export function ReportSelection({ title, options, value, parents = [], onChange }: {
  title: string; options: string[]; value: string; parents?: { name: string; parent: string | null }[]; onChange(v?: string): void;
}) {
  const [open,setOpen] = useState(false);
  const [query,setQuery] = useState('');
  const [pending,setPending] = useState<string[]>([]);
  const parent = new Map(parents.map(p => [p.name,p.parent]));
  const visible = options.filter(o => [...chainOf(parent, o),o].join(' ').toLocaleLowerCase('tr').includes(query.toLocaleLowerCase('tr')));
  const groups = new Map<string,string[]>();
  for (const o of visible) {
    // Derin ağaçta grup başlığı kök kategoridir: başlık seçimi bütün alt ağacı seçer.
    const key = chainOf(parent, o)[0] ?? '';
    groups.set(key, [...groups.get(key) ?? [],o]);
  }
  const toggle = (list: string[], yes: boolean) => setPending(yes ? [...new Set([...pending,...list])] : pending.filter(x => !list.includes(x)));
  return <Box>
    <Button size="small" aria-expanded={open} onClick={() => { setPending(productKeys(value)); setQuery(''); setOpen(!open); }}>{title} · {value ? productKeys(value).length : translate('Tümü')}</Button>
    {open && <Box role="group" aria-label={title} sx={{ p: 1.5, border: 1, borderColor: 'divider', borderRadius: 2, maxWidth: 320 }}>
      <TextField size="small" label={translate('{ad} ara', { ad: title })} value={query} onChange={e => setQuery(e.target.value)}/>
      <Stack direction="row">
        <Button onClick={() => setPending(visible)}>{translate('Tümünü seç')}</Button>
        <Button onClick={() => setPending([])}>{translate('Temizle')}</Button>
      </Stack>
      <Box sx={{ maxHeight: 210, overflowY: 'auto' }}>
        {[...groups].map(([group,list]) => <Stack key={group}>
          {group && <FormControlLabel control={<Checkbox checked={list.every(o => pending.includes(o))} onChange={e => toggle(list,e.target.checked)}/>} label={group}/>}
          {list.map(o => <FormControlLabel key={o} sx={{ pl: group ? 2 : 0 }} label={o} control={<Checkbox size="small" checked={pending.includes(o)} onChange={e => toggle([o],e.target.checked)}/>}/>)}
        </Stack>)}
      </Box>
      {pending.length > 100 && pending.length !== options.length && <Typography color="error">{translate('En fazla 100 seçim ya da tümü')}</Typography>}
      <Button disabled={pending.length > 100 && pending.length !== options.length} onClick={() => { onChange(pending.length === options.length ? undefined : productsParam(pending)); setOpen(false); }}>{translate('Tamam')}</Button>
      <Button onClick={() => setOpen(false)}>{translate('Kapat')}</Button>
    </Box>}
  </Box>;
}
