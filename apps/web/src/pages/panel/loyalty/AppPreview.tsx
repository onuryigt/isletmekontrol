/**
 * Bildirimin ve uygulama içeriğinin müşterinin telefonunda nasıl görüneceği. Yalnız gösterir, hiçbir şey göndermez;
 * düzen `pages/pos/MemberAppPage.tsx` ve `MemberAppMore.tsx` ile aynıdır. İçindeki düğmeler süstür, basılmaz.
 */
import { Box, Button, Stack, Typography } from '@mui/material';
import { type ReactNode, useMemo, useState } from 'react';

import { ArticleVideo } from '../../../components/ArticleVideo';
import { t } from '../../../i18n';
import { fmtDate } from '../../../lib/format';
import { cleanHtml } from '../../../lib/richText';
import type { ContentKind } from './appAdmin';

const wrap = { overflowWrap: 'anywhere' } as const;
const lines = (n: number) => ({ ...wrap, display: '-webkit-box', WebkitLineClamp: n, WebkitBoxOrient: 'vertical', overflow: 'hidden' }) as const;

export function Frame({ note, children }: { note?: string; children: ReactNode }) {
  return (
    <Stack component="section" aria-label={t('Telefonda ön izleme')} spacing={1} sx={{ width: '100%', maxWidth: 300, mx: 'auto' }}>
      <Typography variant="subtitle2" component="p">{t('Telefonda ön izleme')}</Typography>
      <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 4, overflow: 'hidden', bgcolor: 'background.default' }}>{children}</Box>
      {note && <Typography variant="caption" color="text.secondary">{note}</Typography>}
    </Stack>
  );
}

/** Adres yazılırken yarım kalan ya da açılmayan görsel kırık simge yerine boş yer olarak görünür. */
function Picture({ src, sx }: { src: string; sx: object }) {
  const [broken, setBroken] = useState('');
  if (src && broken !== src) return <Box component="img" src={src} alt="" onError={() => setBroken(src)} sx={{ display: 'block', ...sx }} />;
  return (
    <Box sx={{ display: 'grid', placeItems: 'center', minHeight: 60, p: 1, bgcolor: 'action.hover', textAlign: 'center', ...sx }}>
      <Typography variant="caption" color="text.secondary">{src ? t('Görsel açılmıyor') : t('Görsel seçilmedi')}</Typography>
    </Box>
  );
}

const Fake = ({ children, strong }: { children: ReactNode; strong?: boolean }) => (
  <Box component="span" sx={{ display: 'inline-block', px: 1.5, py: 0.75, borderRadius: 1, typography: 'button', ...(strong ? { bgcolor: 'primary.main', color: 'primary.contrastText' } : { color: 'primary.main' }) }}>{children}</Box>
);

export function NotificationPreview({ business, title, body, imageUrl }: { business: string; title: string; body: string; imageUrl?: string | null }) {
  return (
    <Frame note={t('Telefona göre uzun metin kısalabilir, görsel kırpılabilir.')}>
      <Box sx={{ p: 1.5 }}>
        <Stack spacing={1} sx={{ p: 1.5, borderRadius: 3, bgcolor: 'background.paper', border: 1, borderColor: 'divider' }}>
          <Stack direction="row" spacing={1} alignItems="center">
            <Box component="img" src="/icons/icon-192.png" alt="" sx={{ width: 20, height: 20, borderRadius: 0.5 }} />
            <Typography variant="caption" color="text.secondary" noWrap sx={{ flex: 1, minWidth: 0 }}>{business}</Typography>
            <Typography variant="caption" color="text.secondary">{t('şimdi|bildirim')}</Typography>
          </Stack>
          <Box>
            <Typography variant="body2" fontWeight={600} sx={wrap}>{title.trim() || t('Başlık')}</Typography>
            <Typography variant="body2" sx={{ ...lines(4), whiteSpace: 'pre-line' }}>{body.trim() || t('Metin')}</Typography>
          </Box>
          {imageUrl && <Picture src={imageUrl} sx={{ width: '100%', maxHeight: 140, objectFit: 'cover', borderRadius: 1 }} />}
        </Stack>
      </Box>
    </Frame>
  );
}

export interface PreviewContent {
  title: string;
  body: string;
  summary: string;
  imageUrl: string;
  coverUrl: string;
  videoUrl?: string;
  frames: { imageUrl: string; caption: string }[];
  linkUrl: string;
  startsAt: string;
}

function StoryPreview({ f }: { f: PreviewContent }) {
  const [at, setAt] = useState(0);
  // Kayda yalnız görseli olan kareler gider; uygulama da onları gösterir.
  const frames = f.frames.filter((x) => x.imageUrl);
  const i = Math.min(at, Math.max(frames.length - 1, 0));
  const cur = frames[i];
  return (
    <Frame note={frames.length > 1 ? t('Kare {n} / {toplam}', { n: i + 1, toplam: frames.length }) : undefined}>
      <Stack alignItems="center" spacing={0.5} sx={{ p: 1.5, width: 96 }}>
        <Box sx={{ p: '3px', border: 2, borderColor: 'primary.main', borderRadius: '50%' }}>
          <Picture src={f.coverUrl || cur?.imageUrl || ''} sx={{ width: 60, height: 60, borderRadius: '50%', objectFit: 'cover', overflow: 'hidden' }} />
        </Box>
        <Typography variant="caption" noWrap sx={{ maxWidth: 72 }}>{f.title.trim() || t('Başlık')}</Typography>
      </Stack>
      <Box sx={{ position: 'relative', height: 380, bgcolor: 'common.black', color: 'common.white' }}>
        {cur && <Picture src={cur.imageUrl} sx={{ width: '100%', height: '100%', objectFit: 'contain' }} />}
        <Box sx={{ position: 'absolute', bottom: 16, left: 16, right: 16 }}>
          <Typography fontWeight={600} sx={wrap}>{f.title.trim() || t('Başlık')}</Typography>
          {cur?.caption && <Typography variant="body2" sx={wrap}>{cur.caption}</Typography>}
          {f.linkUrl && <Box sx={{ mt: 1 }}><Fake strong>{t('İncele')}</Fake></Box>}
        </Box>
      </Box>
      {frames.length > 1 && (
        <Stack direction="row" justifyContent="space-between" sx={{ p: 0.5 }}>
          <Button sx={{ minHeight: 44 }} disabled={i === 0} onClick={() => setAt(i - 1)}>{t('Önceki kare')}</Button>
          <Button sx={{ minHeight: 44 }} disabled={i === frames.length - 1} onClick={() => setAt(i + 1)}>{t('Sonraki kare')}</Button>
        </Stack>
      )}
    </Frame>
  );
}

function ArticlePreview({ f, dated }: { f: PreviewContent; dated: boolean }) {
  const html = useMemo(() => cleanHtml(f.body), [f.body]);
  return (
    <Frame note={t('Üstte listedeki, altta açılmış hâli.')}>
      <Stack direction="row" spacing={1.5} sx={{ p: 1.5, bgcolor: 'background.paper', borderBottom: 1, borderColor: 'divider' }}>
        {f.imageUrl && <Picture src={f.imageUrl} sx={{ width: 72, height: 72, borderRadius: 1, objectFit: 'cover', flexShrink: 0 }} />}
        <Box sx={{ minWidth: 0 }}>
          <Typography fontWeight={600} sx={wrap}>{f.title.trim() || t('Başlık')}</Typography>
          {f.summary.trim() && <Typography variant="body2" color="text.secondary" sx={lines(2)}>{f.summary}</Typography>}
          {dated && <Typography variant="caption" color="text.secondary">{fmtDate(f.startsAt || new Date().toISOString())}</Typography>}
        </Box>
      </Stack>
      <Stack spacing={1.5} tabIndex={0} sx={{ p: 1.5, maxHeight: 360, overflowY: 'auto' }}>
        {f.videoUrl ? <ArticleVideo src={f.videoUrl} poster={f.imageUrl} title={f.title} broken={t('Video bu tarayıcıda açılmıyor; müşterilerin bir kısmı da göremeyebilir. MP4 (H.264) olarak kaydedip yeniden yükleyin.')} /> : f.imageUrl && <Picture src={f.imageUrl} sx={{ width: '100%', maxHeight: 180, objectFit: 'cover', borderRadius: 2 }} />}
        <Typography variant="h6" component="p" fontWeight={700} sx={wrap}>{f.title.trim() || t('Başlık')}</Typography>
        <Box inert sx={{ ...wrap, lineHeight: 1.6, '& a': { color: 'primary.main', textDecoration: 'underline' }, '& h2': { fontSize: 20 }, '& h3': { fontSize: 17 }, '& blockquote': { bgcolor: 'action.hover', borderRadius: 1, px: 1.5, py: 1, mx: 0 } }} dangerouslySetInnerHTML={{ __html: html }} />
      </Stack>
    </Frame>
  );
}

export function ContentPreview({ kind, business, f }: { kind: ContentKind; business: string; f: PreviewContent }) {
  const title = f.title.trim() || t('Başlık');
  if (kind === 'STORY') return <StoryPreview f={f} />;
  if (kind === 'ARTICLE' || kind === 'GUIDE') return <ArticlePreview f={f} dated={kind === 'ARTICLE'} />;
  if (kind === 'SLIDER') return (
    <Frame note={t('Görsel yatay kırpılır. Başlık uygulamada yazmaz, yalnız ekran okuyucuya söylenir.')}>
      <Box sx={{ p: 1.5 }}>
        <Typography fontWeight={600} noWrap sx={{ mb: 1 }}>{business}</Typography>
        <Picture src={f.imageUrl} sx={{ width: '88%', aspectRatio: '16 / 9', objectFit: 'cover', borderRadius: 2 }} />
      </Box>
    </Frame>
  );
  if (kind === 'POPUP') return (
    <Frame>
      <Box sx={{ p: 2, bgcolor: 'action.disabledBackground' }}>
        <Box sx={{ bgcolor: 'background.paper', borderRadius: 2, overflow: 'hidden' }}>
          {f.imageUrl && <Picture src={f.imageUrl} sx={{ width: '100%' }} />}
          <Box sx={{ p: 2 }}>
            <Typography variant="h6" component="p" sx={wrap}>{title}</Typography>
            {f.body && <Typography sx={{ ...wrap, mt: 1 }}>{f.body}</Typography>}
            <Stack direction="row" justifyContent="flex-end" spacing={1} sx={{ mt: 2 }}>
              {f.linkUrl && <Fake>{t('İncele')}</Fake>}
              <Fake strong>{t('Tamam')}</Fake>
            </Stack>
          </Box>
        </Box>
      </Box>
    </Frame>
  );
  return (
    <Frame>
      <Stack spacing={1.5} sx={{ p: 1.5 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
          <Typography fontWeight={600} noWrap>{business}</Typography>
          <Fake>{t('Geç|tanıtım')}</Fake>
        </Stack>
        <Picture src={f.imageUrl} sx={{ width: '100%', maxHeight: 260, objectFit: 'contain', borderRadius: 2 }} />
        <Typography variant="h6" component="p" fontWeight={700} sx={wrap}>{title}</Typography>
        {f.body && <Typography variant="body2" color="text.secondary" sx={{ ...wrap, whiteSpace: 'pre-line' }}>{f.body}</Typography>}
        {f.linkUrl && <Box><Fake>{t('İncele')}</Fake></Box>}
        <Stack direction="row" justifyContent="flex-end"><Fake strong>{t('İleri')}</Fake></Stack>
      </Stack>
    </Frame>
  );
}
