/**
 * İmza çizimi ve gösterimi. Çizgiler 600 × 200 birimlik alanda tam sayı
 * olarak tutulur; resim değil, çizgi saklanır ve her boyda net görünür.
 */
import { Box } from '@mui/material';
import { type PointerEvent, useRef } from 'react';

import { useDs } from '../../design/ds';
import { t } from '../../i18n';

const W = 600;
const H = 200;
/** Sunucunun kabul ettiği en çok çizgi ve sayı. */
const MAX_STROKES = 80;
const MAX_NUMBERS = 8000;
/** Bundan yakın noktalar atlanır: çizgi aynı görünür, kayıt küçük kalır. */
const STEP = 3;

function Lines({ strokes }: { strokes: number[][] }) {
  return strokes.map((s, i) => (
    // Tek noktalık dokunuş da görünsün diye nokta kendisine bağlanır.
    <polyline key={i} points={(s.length === 2 ? [...s, ...s] : s).join(' ')} fill="none" stroke="currentColor" strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" />
  ));
}

export function SignatureView({ strokes, label }: { strokes: number[][]; label: string }) {
  return (
    <Box component="svg" role="img" aria-label={label} viewBox={`0 0 ${W} ${H}`} sx={{ display: 'block', width: 210, maxWidth: '100%', height: 'auto', color: 'text.primary' }}>
      <Lines strokes={strokes} />
    </Box>
  );
}

export function SignaturePad({ strokes, onChange, disabled }: { strokes: number[][]; onChange(next: number[][]): void; disabled?: boolean }) {
  const ds = useDs();
  const drawing = useRef<number | null>(null);
  // Ekran yenilenmeden gelen hareketler de kaybolmasın.
  const now = useRef(strokes);
  now.current = strokes;
  const put = (next: number[][]) => {
    now.current = next;
    onChange(next);
  };
  const point = (e: PointerEvent<SVGSVGElement>): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect();
    const at = (v: number, size: number, max: number) => Math.min(max, Math.max(0, Math.round((v / (size || max)) * max)));
    return [at(e.clientX - r.left, r.width, W), at(e.clientY - r.top, r.height, H)];
  };
  const down = (e: PointerEvent<SVGSVGElement>) => {
    if (disabled || drawing.current !== null || e.button > 0 || now.current.length >= MAX_STROKES) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    drawing.current = e.pointerId;
    put([...now.current, point(e)]);
  };
  const move = (e: PointerEvent<SVGSVGElement>) => {
    const last = now.current.at(-1);
    if (drawing.current !== e.pointerId || !last || now.current.reduce((n, s) => n + s.length, 0) >= MAX_NUMBERS) return;
    const [x, y] = point(e);
    if (Math.hypot(x - last.at(-2)!, y - last.at(-1)!) < STEP) return;
    put([...now.current.slice(0, -1), [...last, x, y]]);
  };
  const up = (e: PointerEvent<SVGSVGElement>) => {
    if (drawing.current === e.pointerId) drawing.current = null;
  };
  return (
    <Box
      component="svg"
      role="img"
      aria-label={t('İmza alanı')}
      viewBox={`0 0 ${W} ${H}`}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      sx={{ display: 'block', width: '100%', height: 'auto', touchAction: 'none', cursor: 'crosshair', color: 'text.primary', bgcolor: 'background.default', border: `1px solid ${ds.line}`, borderRadius: 1.5 }}
    >
      <line x1={40} x2={W - 40} y1={160} y2={160} stroke={ds.line} strokeWidth={2} />
      <Lines strokes={strokes} />
    </Box>
  );
}
