/**
 * Yanıtı kopyalar: metin ve tablo birlikte (tablo, hesap tablosuna hücre
 * hücre yapışır), ekranda grafik açıksa görseli de. Tarayıcı zengin kopyayı
 * desteklemiyorsa düz metin kopyalanır.
 */
import DoneIcon from '@mui/icons-material/Done';
import CopyIcon from '@mui/icons-material/ContentCopy';
import ErrorIcon from '@mui/icons-material/ErrorOutline';
import { IconButton, Tooltip } from '@mui/material';
import { useState } from 'react';

import { t } from '../../i18n';
import type { AiMessage } from '../../lib/ai';
import { MARK, sourceLabel } from './AnswerSources';
import { lightTokens } from '../../design/tokens';

/** `[K1]` imi panelin dışında anlamsızdır; yerine kaynağın adı yazılır. */
function plainContent(m: AiMessage): string {
  const names = new Map(m.sources.filter((s) => s.ref).map((s) => [s.ref!, sourceLabel(s)]));
  return m.content.replace(MARK, (mark, ref: string) => (names.has(ref) ? `(${names.get(ref)})` : mark));
}

const cell = (v: string | number) => String(v).replace(/\s+/g, ' ');
const escape = (v: string | number) => String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export function answerAsText(m: AiMessage): string {
  const table = m.table?.rows.length ? [m.table.columns, ...m.table.rows].map((r) => r.map(cell).join('\t')).join('\n') : '';
  return [plainContent(m), table].filter(Boolean).join('\n\n');
}

function answerAsHtml(m: AiMessage): string {
  const row = (cells: (string | number)[], tag: 'th' | 'td') => `<tr>${cells.map((c) => `<${tag}>${escape(c)}</${tag}>`).join('')}</tr>`;
  const table = m.table?.rows.length ? `<table><thead>${row(m.table.columns, 'th')}</thead><tbody>${m.table.rows.map((r) => row(r, 'td')).join('')}</tbody></table>` : '';
  return `<p>${escape(plainContent(m)).replace(/\n/g, '<br>')}</p>${table}`;
}

/** Açık grafiğin tek başına açılan SVG metni: koyu temada da koyu yazı. */
export function chartSource(svg: SVGSVGElement): string {
  const { width, height } = svg.viewBox.baseVal;
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.setAttribute('width', String(width));
  copy.setAttribute('height', String(height));
  copy.setAttribute('style', `color:${lightTokens.ink};background:${lightTokens.surface};font-family:sans-serif`);
  return new XMLSerializer().serializeToString(copy);
}

/** Açık grafiğin görseli: koyu temada da beyaz zemin ve koyu yazı. */
export async function chartImage(svg: SVGSVGElement): Promise<Blob> {
  const { width, height } = svg.viewBox.baseVal;
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(chartSource(svg))}`;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = width * 2;
  canvas.height = height * 2;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = lightTokens.surface;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('png'))), 'image/png'));
}

async function copyAnswer(m: AiMessage, chart: SVGSVGElement | null): Promise<void> {
  const text = answerAsText(m);
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([new ClipboardItem({
        'text/plain': new Blob([text], { type: 'text/plain' }),
        'text/html': new Blob([answerAsHtml(m)], { type: 'text/html' }),
        ...(chart ? { 'image/png': chartImage(chart) } : {}),
      })]);
      return;
    } catch {
      // Zengin kopya reddedildi: düz metin yine de kopyalanır.
    }
  }
  await navigator.clipboard.writeText(text);
}

export function AnswerCopy({ m, chart }: { m: AiMessage; /** Ekrandaki grafik; kapalıysa null. */ chart(): SVGSVGElement | null }) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');
  const label = state === 'done' ? t('Kopyalandı') : state === 'failed' ? t('Kopyalanamadı. Metni seçip elle kopyalayın.') : t('Yanıtı kopyala');
  return (
    <Tooltip title={label}>
      <IconButton size="small" aria-label={label} aria-live="polite" color={state === 'failed' ? 'error' : 'default'}
        onBlur={() => setState('idle')}
        onClick={() => void copyAnswer(m, chart()).then(() => setState('done'), () => setState('failed'))}>
        {state === 'done' ? <DoneIcon fontSize="inherit" /> : state === 'failed' ? <ErrorIcon fontSize="inherit" /> : <CopyIcon fontSize="inherit" />}
      </IconButton>
    </Tooltip>
  );
}
