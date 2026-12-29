import { Box } from '@mui/material';
import { type ReactNode, useState } from 'react';
import { API_BASE } from '../../../config';
import { contrastRatio, customerDisplayColors as colors } from '../../../design/tokens';
import { fmtMoney } from '../../../lib/format';

export interface DisplayDesign {
  layout: 'LOGO' | 'SLIDES' | 'SPLIT';
  showLogo: boolean;
  background: string;
  welcome: string;
  fit: 'cover' | 'contain';
}
export const DEFAULT_DESIGN: DisplayDesign = {
  layout: 'SLIDES', showLogo: true, background: colors.background, welcome: '', fit: 'contain',
};
export interface Slide {
  id: string; kind: string; url?: string | null; title?: string | null; durationSec: number;
  startsAt?: string | null; endsAt?: string | null;
  product?: { name: string; price: number; imageUrl?: string | null } | null;
}

export function displayColors(background: string) {
  const bg = /^#[0-9a-f]{6}$/i.test(background) ? background : DEFAULT_DESIGN.background;
  return { backgroundColor: bg, color: contrastRatio(bg, colors.light) >= 4.5 ? colors.light : colors.dark };
}

function mediaUrl(path?: string | null) {
  if (path?.startsWith('blob:')) return path; // Local editor preview.
  if (path?.startsWith('/pos/slides/files/') || path?.startsWith('/pos/images/')) return API_BASE + path;
  return undefined;
}

/** The editor and the customer screen use the same container-relative composition. */
export function DisplayStage({ currency, design, name, logo, slide, onFailure }: {
  currency?: string; design: DisplayDesign; name: string; logo?: ReactNode; slide?: Slide; onFailure?(id: string): void;
}) {
  const [broken, setBroken] = useState<string>();
  const selected = design.layout === 'LOGO' ? undefined : slide;
  const product = selected?.kind === 'PRODUCT' ? selected.product : null;
  const url = mediaUrl(product ? product.imageUrl : selected?.url);
  const src = url !== broken ? url : undefined;
  const hasMedia = !!(src || product);
  const split = hasMedia && design.layout === 'SPLIT';
  const overlay = hasMedia && !split;
  const fail = () => {
    if (selected && !product && onFailure) onFailure(selected.id);
    else setBroken(url);
  };
  const badge = design.showLogo && logo;
  return <Box sx={{ containerType: 'size', width: '100%', height: '100%', ...displayColors(design.background),
    overflow: 'hidden', overflowWrap: 'anywhere', position: 'relative', lineHeight: 1.2 }}>
    <Box sx={{
      height: '100%', display: 'grid', gridTemplateColumns: split ? '40% 60%' : '100%', gridTemplateRows: '100%',
      ...(split && { '@container (aspect-ratio < 1)': { gridTemplateColumns: '100%', gridTemplateRows: '38% 62%' } }),
    }}>
      <Box sx={{
        display: 'flex', flexDirection: overlay ? 'row' : 'column', alignItems: 'center', justifyContent: 'center',
        gap: '2cqh', textAlign: overlay ? 'left' : 'center', minWidth: 0, p: '4cqmin', zIndex: 1,
        ...(overlay && {
          position: 'absolute', top: 0, left: 0, right: 0, justifyContent: 'flex-start',
          background: colors.header, color: colors.light, pb: '7cqh',
        }),
      }}>
        {badge && <Box sx={{
          '&:empty': { display: 'none' }, '& > *, & img': { width: '100%', height: '100%', objectFit: 'contain' },
          width: overlay ? '10cqmin' : 'min(85%, 45cqmin)', height: overlay ? '10cqmin' : split ? '16cqmin' : '32cqmin',
          flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
        }}>{badge}</Box>}
        <Box>
          <Box sx={{ fontSize: overlay ? '4.2cqmin' : split ? '5cqmin' : '7cqmin', fontWeight: 750, letterSpacing: '-.025em',
            display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: 2, overflow: 'hidden' }}>{name}</Box>
          {design.welcome && <Box sx={{ fontSize: overlay || split ? '2.8cqmin' : '4cqmin', mt: '1cqmin', textWrap: 'balance' }}>{design.welcome}</Box>}
        </Box>
      </Box>
      {hasMedia && <Box sx={{
        position: 'relative', display: 'grid', placeItems: 'center', minHeight: 0, overflow: 'hidden',
        '& img, & video': { width: '100%', height: '100%', position: 'absolute', inset: 0, objectFit: design.fit },
      }}>
        {src && (selected?.kind === 'VIDEO'
          ? <video key={src} aria-label={selected.title || 'Video'} autoPlay muted playsInline loop src={src} onError={fail} />
          : <img key={src} alt={selected?.title || product?.name || ''} src={src} onError={fail} />)}
        {(selected?.title || product) && <Box sx={{
          alignSelf: 'end', justifySelf: 'stretch', zIndex: 1, p: '4cqmin', pt: '9cqmin',
          background: colors.caption, color: colors.light, fontSize: product ? '3cqmin' : '5cqmin', fontWeight: 600,
        }}>
          {selected?.title && <div>{selected.title}</div>}
          {product && <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: '2cqmin', justifyContent: 'space-between', fontSize: '5cqmin' }}>
            <span>{product.name}</span><strong>{fmtMoney(product.price, currency)}</strong>
          </Box>}
        </Box>}
      </Box>}
    </Box>
  </Box>;
}
