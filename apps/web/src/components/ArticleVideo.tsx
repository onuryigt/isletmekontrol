import { Box, FormHelperText } from '@mui/material';
import { useState } from 'react';

/** Yazının videosu: müşteri başlatınca oynar. Açılmayan biçimde neden yazar. */
export function ArticleVideo({ src, poster, title, broken }: { src: string; poster?: string | null; title: string; broken: string }) {
  const [failed, setFailed] = useState('');
  if (failed === src) return <FormHelperText error role="alert">{broken}</FormHelperText>;
  return <Box component="video" key={src} src={src} poster={poster || undefined} controls playsInline preload="metadata" aria-label={title} onError={() => setFailed(src)} sx={{ display: 'block', width: '100%', maxHeight: '45dvh', borderRadius: 2, bgcolor: 'common.black' }} />;
}
