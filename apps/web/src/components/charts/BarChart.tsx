/**
 * Tek seri sütun grafiği (ör. günlere göre ciro). Tek seri olduğu için
 * açıklama kutusu yok; başlık neyi gösterdiğini söyler. Üzerine gelince
 * o sütunun değeri; ayrıntılı tablo sayfada ayrı bir sekmede durur.
 * Kurallar: docs/tasarim-dili.md, "Grafikler".
 */
import { Box, Stack, Typography } from '@mui/material';
import { useId, useLayoutEffect, useRef, useState } from 'react';

import { useDs } from '../../design/ds';
import { ChartDownloads } from './chartExport';
import { niceMax } from './HourlyChart';
import { t } from '../../i18n';

export interface BarPoint {
  key: string;
  /** Eksendeki kısa etiket ("12", "Pzt"). */
  label: string;
  value: number;
  /** Üzerine gelince görünen başlık ("Pzt 14 Ara"). */
  title: string;
  /** Üzerine gelince görünen değer ("₺12.400 · 84 fiş"). */
  detail: string;
}

const HEIGHT = 150;
/** Eksen yazısına ayrılan en dar yer; uzun tutar yazısında genişler. */
const MIN_LEFT = 48;
const PAD_BOTTOM = 22;
const PAD_TOP = 8;

/**
 * `total` verilirse başlığın yanında serinin toplamı yazılır (ör. "Toplam ₺84.200").
 * Sağ üstte PNG ve SVG indirme düğmeleri durur.
 */
export function BarChart({ title, points, axis, total }: { title: string; points: BarPoint[]; axis: (v: number) => string; total?: string }) {
  const ds = useDs();
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(640);
  const [hover, setHover] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.clientWidth) setWidth(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width) || 640));
    ro.observe(el);
    return () => ro.disconnect();
  }, [points.length > 0]);

  if (points.length === 0) return null;
  const high = Math.max(...points.map((p) => p.value));
  const low = Math.min(...points.map((p) => p.value));
  const max = high > 0 || low >= 0 ? niceMax(high) : 0;
  // Eksi değer (ör. sayım fazlası) sıfır çizgisinin altına çizilir.
  const min = low < 0 ? -niceMax(-low) : 0;
  const plotH = HEIGHT - PAD_BOTTOM - PAD_TOP;
  const y = (v: number) => PAD_TOP + ((max - v) / (max - min)) * plotH;
  const ticks = min < 0 ? [min, 0, ...(max > 0 ? [max] : [])] : [0, max / 2, max];
  const left = Math.max(MIN_LEFT, 12 + 6.2 * Math.max(...ticks.map((v) => axis(v).length)));
  const plotW = Math.max(120, width - left);
  const slot = plotW / points.length;
  const barW = slot >= 5 ? Math.min(24, slot - 2) : slot * 0.7;
  const labelW = Math.max(28, 10 + 6 * Math.max(...points.map((p) => p.label.length)));
  const labelEvery = Math.max(1, Math.ceil(labelW / slot));
  const hp = hover === null ? null : points[hover];

  return (
    <Box>
      <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ mb: 1 }}>
        <Typography id={titleId} component="h3" sx={{ fontSize: 13, fontWeight: 600 }}>
          {title}
          {total && (
            <Box component="span" sx={{ fontWeight: 400, color: 'text.secondary', ml: 1, display: 'inline-block', whiteSpace: 'nowrap' }}>
              {t('· Toplam {total}', { total })}
            </Box>
          )}
        </Typography>
        <ChartDownloads svg={svgRef} title={title} />
      </Stack>
      <Box ref={ref} sx={{ position: 'relative', width: '100%' }} onMouseLeave={() => setHover(null)}>
        <svg direction="ltr" ref={svgRef} width={width} height={HEIGHT} role="img" aria-labelledby={titleId} style={{ display: 'block', overflow: 'visible' }}>
          {ticks.map((v) => (
            <g key={v}>
              <line x1={left} x2={left + plotW} y1={y(v)} y2={y(v)} stroke={ds.line} strokeWidth={1} />
              {/* Sıfıra çok yakın uç sıfırın yazısına binmesin. */}
              {(v === 0 || Math.abs(y(v) - y(0)) >= 12) && (
                <text x={left - 8} y={y(v) + 4} textAnchor="end" fontSize={11} fill={ds.ink3}>
                  {axis(v)}
                </text>
              )}
            </g>
          ))}
          {points.map((p, i) => {
            const top = y(p.value);
            const x = left + i * slot + (slot - barW) / 2;
            const h = Math.abs(y(0) - top);
            const r = Math.min(4, barW / 2, h);
            return (
              <g key={p.key}>
                {p.value < 0 && (
                  <path
                    d={`M${x},${top - h} V${top - r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top - r} V${top - h} Z`}
                    fill={ds.series1}
                    opacity={hover === null || hover === i ? 1 : 0.7}
                  />
                )}
                {p.value > 0 && (
                  <path
                    d={`M${x},${top + h} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${top + h} Z`}
                    fill={ds.series1}
                    opacity={hover === null || hover === i ? 1 : 0.7}
                  />
                )}
                {i % labelEvery === 0 && (
                  <text x={left + i * slot + slot / 2} y={HEIGHT - 6} textAnchor="middle" fontSize={11} fill={ds.ink3}>
                    {p.label}
                  </text>
                )}
                <rect data-testid={`bar-${p.key}`} x={left + i * slot} y={PAD_TOP} width={slot} height={plotH} fill="transparent" onMouseEnter={() => setHover(i)} />
              </g>
            );
          })}
        </svg>
        {hp && (
          <Box
            role="tooltip"
            sx={{
              position: 'absolute',
              top: 0,
              left: Math.min(Math.max(0, left + hover! * slot + slot / 2 - 80), Math.max(0, width - 160)),
              width: 160,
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
            <Box sx={{ fontWeight: 600 }}>{hp.title}</Box>
            <Box>{hp.detail}</Box>
          </Box>
        )}
      </Box>
    </Box>
  );
}
