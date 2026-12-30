/**
 * Grafik görselini indirme: SVG olduğu gibi, PNG ise SVG'yi tuvale çizerek.
 * Ek bağımlılık yok; dosya tarayıcıda üretilir, sunucuya gitmez.
 */
import DownloadIcon from '@mui/icons-material/DownloadOutlined';
import { Button, Stack } from '@mui/material';
import { type RefObject, useState } from 'react';

import { saveBlob } from '../../lib/download';
import { PAPER_COLORS } from '../../design/tokens';
import { t } from '../../i18n';

/** Dosya adı için güvenli kısa ad ("Net ciro" → "net-ciro"). */
export function chartFileName(title: string): string {
  const map: Record<string, string> = { ç: 'c', ğ: 'g', ı: 'i', İ: 'i', ö: 'o', ş: 's', ü: 'u' };
  const base = title
    .toLocaleLowerCase('tr')
    .replace(/[çğıİöşü]/g, (ch) => map[ch] ?? ch)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return base || 'grafik';
}

function serialize(svg: SVGSVGElement, background?: string): string {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const w = svg.getAttribute('width') ?? String(svg.clientWidth || 640);
  const h = svg.getAttribute('height') ?? String(svg.clientHeight || 300);
  copy.setAttribute('width', w);
  copy.setAttribute('height', h);
  if (background) copy.style.backgroundColor = background;
  return new XMLSerializer().serializeToString(copy);
}

export function downloadSvg(svg: SVGSVGElement, name: string, background?: string) {
  saveBlob(new Blob([serialize(svg, background)], { type: 'image/svg+xml' }), `${name}.svg`);
}

/** Tarayıcıların çizebildiği en uzun kenar ve en büyük alan (telefonda da geçerli olan). */
const MAX_SIDE = 16_384;
const MAX_AREA = 16_777_216;
/** İki kat; çok uzun grafikte (ör. iki yılın günleri) resim sınıra sığacak kadar. */
export const pngScale = (width: number, height: number) => Math.min(2, MAX_SIDE / Math.max(width, height), Math.sqrt(MAX_AREA / (width * height)));

/** PNG: iki kat çözünürlükte (uzun grafikte sınıra sığacak kadar); arka plan verilmezse beyaz. */
export function downloadPng(svg: SVGSVGElement, name: string, background: string = PAPER_COLORS.paper): Promise<void> {
  const text = serialize(svg, background);
  const width = Number(svg.getAttribute('width')) || svg.clientWidth || 640;
  const height = Number(svg.getAttribute('height')) || svg.clientHeight || 300;
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml;charset=utf-8' }));
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        const scale = pngScale(width, height);
        canvas.width = Math.floor(width * scale);
        canvas.height = Math.floor(height * scale);
        const g = canvas.getContext('2d');
        if (!g) throw new Error(t('Tuval açılamadı'));
        g.fillStyle = background;
        g.fillRect(0, 0, canvas.width, canvas.height);
        g.scale(scale, scale);
        g.drawImage(img, 0, 0, width, height);
        canvas.toBlob((blob) => {
          URL.revokeObjectURL(url);
          if (!blob) return reject(new Error(t('Görsel üretilemedi')));
          saveBlob(blob, `${name}.png`);
          resolve();
        }, 'image/png');
      } catch (e) {
        URL.revokeObjectURL(url);
        reject(e);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(t('Görsel üretilemedi')));
    };
    img.src = url;
  });
}

/** Grafiğin üst satırındaki iki küçük indirme düğmesi. */
export function ChartDownloads({ svg, title, background }: { svg: RefObject<SVGSVGElement | null>; title: string; background?: string }) {
  const [failed, setFailed] = useState(false);
  const name = chartFileName(title);
  return (
    <Stack direction="row" spacing={0.5} className="no-print" role="group" aria-label={t('{title} grafiğini indir', { title })}>
      <Button
        size="small"
        startIcon={<DownloadIcon fontSize="small" />}
        aria-label={t('{title} grafiğini PNG olarak indir', { title })}
        onClick={() => {
          setFailed(false);
          if (svg.current) downloadPng(svg.current, name, background).catch(() => setFailed(true));
        }}
      >
        {t('PNG')}
      </Button>
      <Button size="small" aria-label={t('{title} grafiğini SVG olarak indir', { title })} onClick={() => svg.current && downloadSvg(svg.current, name, background)}>
        {t('SVG')}
      </Button>
      {failed && (
        <Button size="small" color="error" disabled>
          {t('PNG üretilemedi, SVG deneyin')}
        </Button>
      )}
    </Stack>
  );
}
