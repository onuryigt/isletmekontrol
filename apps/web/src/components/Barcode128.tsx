import { Box } from '@mui/material';

import { code128Widths } from '../lib/code128';
import { PAPER_COLORS } from '../design/tokens';
import { t } from '../i18n';

/** Code 128 barkodu SVG olarak çizer; zemin her zaman beyaz (okuyucular için karşıtlık). */
export function Barcode128({ value, height = 64, label }: { value: string; height?: number; label?: string }) {
  let widths: number[];
  try {
    widths = code128Widths(value);
  } catch {
    return null;
  }
  const quiet = 10;
  const total = widths.reduce((a, b) => a + b, 0) + quiet * 2;
  let x = quiet;
  const bars = widths.flatMap((w, i) => {
    const at = x;
    x += w;
    return i % 2 === 0 ? [<rect key={i} x={at} y={0} width={w} height={height} />] : [];
  });
  return <Box sx={{ bgcolor: PAPER_COLORS.paper, color: PAPER_COLORS.ink, borderRadius: 1, p: 1, textAlign: 'center' }}>
    <svg role="img" aria-label={label ?? t('Code 128 barkodu: {value}', { value })} viewBox={`0 0 ${total} ${height}`} width="100%" height={height}
      preserveAspectRatio="none" shapeRendering="crispEdges" fill="currentColor">
      {bars}
    </svg>
    <Box component="span" sx={{ fontFamily: 'monospace', letterSpacing: 2, fontSize: 14 }}>{value}</Box>
  </Box>;
}
