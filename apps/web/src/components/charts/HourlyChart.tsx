/**
 * Saatlik ciro grafiği: bu günün her saati bir çubuk (series1), geçen
 * haftanın aynı günü ince bir çizgi (series0). Tek eksen, sakin ızgara,
 * üzerine gelince o saatin iki tutarı; tablo görünümü her zaman bir tık
 * uzakta. Kurallar: docs/tasarim-dili.md, "Grafikler".
 */
import { Box, Button, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

import { useDs } from '../../design/ds';
import { fmtMoneyWhole } from '../../lib/format';
import { numberFormat, t } from '../../i18n';

const HEIGHT = 168;
const PAD_BOTTOM = 22;
const PAD_TOP = 8;

/** Eksen etiketleri de tablo ve bilgi kutusuyla aynı para biriminde. */
function axisMoney(kurus: number, currency?: string | null) {
  const code = currency ?? 'TRY';
  if (!/^[A-Z]{3}$/.test(code)) return fmtMoneyWhole(kurus, currency);
  try {
    return numberFormat({ style: 'currency', currency: code, notation: 'compact', minimumFractionDigits: 0, maximumFractionDigits: 1 }).format(kurus / 100);
  } catch {
    return fmtMoneyWhole(kurus, currency);
  }
}
const hh = (h: number) => `${String(h).padStart(2, '0')}:00`;

/** Gösterilecek saat aralığı: verisi olan ilk ve son saat, en az 8 saat. */
export function visibleHours(day: number[], lastWeek: number[], currentHour: number | null): [number, number] {
  const has = (i: number) => (day[i] ?? 0) !== 0 || (lastWeek[i] ?? 0) !== 0;
  let first = 24;
  let last = -1;
  for (let i = 0; i < 24; i++) {
    if (has(i)) {
      first = Math.min(first, i);
      last = Math.max(last, i);
    }
  }
  if (currentHour !== null) {
    first = Math.min(first, currentHour);
    last = Math.max(last, currentHour);
  }
  if (last < 0) return [8, 23];
  // Kısa aralıklar sağa doğru 8 saate tamamlanır; gün sonunu aşarsa sola.
  while (last - first < 7) {
    if (last < 23) last++;
    else if (first > 0) first--;
    else break;
  }
  return [first, last];
}

/** Eksen için yuvarlak üst sınır: 1, 2, 2,5 ya da 5'in katları. */
export function niceMax(value: number): number {
  if (value <= 0) return 100_000;
  const exp = Math.pow(10, Math.floor(Math.log10(value)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * exp >= value) return m * exp;
  return 10 * exp;
}

/** Üst köşeleri 4px yuvarlak, alta oturan çubuk. */
function barPath(x: number, y: number, w: number, h: number): string {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
}

function useWidth<T extends HTMLElement>(visible: boolean, fallback = 640) {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.clientWidth) setWidth(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width) || fallback));
    ro.observe(el);
    return () => ro.disconnect();
  }, [fallback, visible]);
  return [ref, width] as const;
}

export function HourlyChart({
  day,
  lastWeek,
  currentHour,
  currency,
  dayLabel = t('Bugün'),
  compareLabel = t('Geçen hafta aynı gün'),
}: {
  day: number[];
  lastWeek: number[];
  currentHour: number | null;
  currency?: string | null;
  dayLabel?: string;
  compareLabel?: string;
}) {
  const ds = useDs();
  const titleId = useId();
  const [hover, setHover] = useState<number | null>(null);
  const [showTable, setShowTable] = useState(false);
  const [boxRef, width] = useWidth<HTMLDivElement>(!showTable);
  useEffect(() => setHover(null), [day, lastWeek]);

  const [first, last] = visibleHours(day, lastWeek, currentHour);
  const hours = Array.from({ length: last - first + 1 }, (_, i) => first + i);
  const max = niceMax(Math.max(...hours.map((h) => Math.max(day[h] ?? 0, lastWeek[h] ?? 0))));
  const ticks = [0, 0.5, 1].map((f) => ({ value: max * f, label: axisMoney(max * f, currency) }));
  const padLeft = Math.max(48, ...ticks.map(({ label }) => 10 + label.length * 6));
  const plotW = Math.max(120, width - padLeft);
  const plotH = HEIGHT - PAD_BOTTOM - PAD_TOP;
  const slot = plotW / hours.length;
  const barW = Math.max(4, Math.min(24, slot - 2));
  const y = (v: number) => PAD_TOP + plotH - (Math.max(0, v) / max) * plotH;
  const xOf = (i: number) => padLeft + i * slot;
  // Geçen haftanın çizgisi saat ortalarından geçer; gelecek saatler de çizilir.
  const line = hours.map((h, i) => `${i ? 'L' : 'M'}${(xOf(i) + slot / 2).toFixed(1)},${y(lastWeek[h] ?? 0).toFixed(1)}`).join(' ');
  const labelEvery = slot < 34 ? 3 : slot < 52 ? 2 : 1;
  const hovered = hover === null ? null : hours[hover];

  return (
    <Box>
      <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={2} sx={{ mb: 1 }}>
        <Typography id={titleId} component="h3" sx={{ fontSize: 13, fontWeight: 600 }}>
          {t('Saatlere göre ciro')}
        </Typography>
        <Stack direction="row" spacing={2} alignItems="center" sx={{ fontSize: 12, color: 'text.secondary' }} aria-label={t('Gösterim')}>
          <Stack direction="row" spacing={0.75} alignItems="center">
            <Box component="span" sx={{ width: 10, height: 10, borderRadius: '3px', bgcolor: ds.series1 }} />
            <span>{dayLabel}</span>
          </Stack>
          <Stack direction="row" spacing={0.75} alignItems="center">
            <Box component="span" sx={{ width: 14, height: 2, borderRadius: 1, bgcolor: ds.series0 }} />
            <span>{compareLabel}</span>
          </Stack>
          <Button size="small" onClick={() => setShowTable((v) => !v)} sx={{ minWidth: 0, px: 1 }}>
            {showTable ? t('Grafiği göster') : t('Tabloyu göster')}
          </Button>
        </Stack>
      </Stack>
      {showTable ? (
        <Table size="small" aria-label={t('Saatlere göre ciro')}>
          <TableHead>
            <TableRow>
              <TableCell>{t('Saat')}</TableCell>
              <TableCell align="right">{dayLabel}</TableCell>
              <TableCell align="right">{compareLabel}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {hours.map((h) => (
              <TableRow key={h}>
                <TableCell>
                  {hh(h)}–{hh((h + 1) % 24)}
                  {h === currentHour ? t(' (sürüyor)') : ''}
                </TableCell>
                <TableCell align="right">{currentHour !== null && h > currentHour ? '–' : fmtMoneyWhole(day[h] ?? 0, currency)}</TableCell>
                <TableCell align="right">{fmtMoneyWhole(lastWeek[h] ?? 0, currency)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        <Box ref={boxRef} sx={{ position: 'relative', width: '100%' }} onMouseLeave={() => setHover(null)}>
          <svg width={width} height={HEIGHT} role="img" aria-labelledby={titleId} style={{ display: 'block', overflow: 'visible' }}>
            {ticks.map(({ value, label }) => (
              <g key={value}>
                <line x1={padLeft} x2={padLeft + plotW} y1={y(value)} y2={y(value)} stroke={ds.line} strokeWidth={1} />
                <text x={padLeft - 8} y={y(value) + 4} textAnchor="end" fontSize={11} fill={ds.ink3}>
                  {label}
                </text>
              </g>
            ))}
            {hours.map((h, i) => {
              const v = day[h] ?? 0;
              const future = currentHour !== null && h > currentHour;
              const top = y(v);
              const x = xOf(i) + (slot - barW) / 2;
              return (
                <g key={h}>
                  {!future && v > 0 && (
                    <path d={barPath(x, top, barW, PAD_TOP + plotH - top)} fill={ds.series1} opacity={h === currentHour ? 0.55 : hover === null || hover === i ? 1 : 0.7} />
                  )}
                  {i % labelEvery === 0 && (
                    <text x={xOf(i) + slot / 2} y={HEIGHT - 6} textAnchor="middle" fontSize={11} fill={ds.ink3}>
                      {String(h).padStart(2, '0')}
                    </text>
                  )}
                </g>
              );
            })}
            <path d={line} fill="none" stroke={ds.series0} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            {hovered !== null && (
              <circle cx={xOf(hover!) + slot / 2} cy={y(lastWeek[hovered] ?? 0)} r={4} fill={ds.series0} stroke={ds.surface} strokeWidth={2} />
            )}
            {hours.map((h, i) => (
              <rect
                key={h}
                data-testid={`hour-${h}`}
                x={xOf(i)}
                y={PAD_TOP}
                width={slot}
                height={plotH}
                fill="transparent"
                onMouseEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
              />
            ))}
          </svg>
          {hovered !== null && (
            <Box
              role="tooltip"
              sx={{
                position: 'absolute',
                top: 0,
                left: Math.min(Math.max(0, xOf(hover!) + slot / 2 - 90), Math.max(0, width - 180)),
                width: 180,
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
              <Box sx={{ fontWeight: 600, mb: 0.5 }}>
                {hh(hovered)}–{hh((hovered + 1) % 24)}
                {hovered === currentHour ? t(', sürüyor') : ''}
              </Box>
              <Stack direction="row" justifyContent="space-between">
                <span>{dayLabel}</span>
                <b>{currentHour !== null && hovered > currentHour ? '–' : fmtMoneyWhole(day[hovered] ?? 0, currency)}</b>
              </Stack>
              <Stack direction="row" justifyContent="space-between" sx={{ color: 'text.secondary' }}>
                <span>{compareLabel}</span>
                <span>{fmtMoneyWhole(lastWeek[hovered] ?? 0, currency)}</span>
              </Stack>
            </Box>
          )}
        </Box>
      )}
    </Box>
  );
}
