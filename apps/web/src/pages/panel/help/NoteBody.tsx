import { Box, Typography } from '@mui/material';

import { noteBlocks } from '../../../lib/releaseNotes';

/** Notun kapağı; anlamı başlıkta yazdığı için ekran okuyucuya okunmaz. */
export function NoteCover({ url, small = false, height = 360 }: { url: string | null | undefined; small?: boolean; height?: number }) {
  if (!url) return null;
  return <Box component="img" src={url} alt="" loading="lazy" sx={{ display: 'block', borderRadius: 1, objectFit: 'cover', ...(small ? { width: { xs: 72, sm: 128 }, height: { xs: 54, sm: 72 }, flexShrink: 0 } : { width: 1, maxHeight: height, my: 2 }) }} />;
}

/** Yenilik ve duyuru metni: paragraflar ve maddeler. HTML yorumlanmaz. */
export function NoteBody({ body }: { body: string }) {
  return (
    <Box sx={{ mt: 2, maxWidth: 720, overflowWrap: 'anywhere', '& p': { mt: 0, mb: 1.5, lineHeight: 1.6 }, '& ul': { mt: 0, mb: 1.5, pl: 3 } }}>
      {noteBlocks(body).map((b, i) =>
        b.kind === 'p' ? (
          <Typography key={i} component="p">
            {b.text}
          </Typography>
        ) : (
          <Box component="ul" key={i}>
            {b.items.map((it, j) => (
              <Typography component="li" key={j} sx={{ mb: 0.5 }}>
                {it}
              </Typography>
            ))}
          </Box>
        ),
      )}
    </Box>
  );
}
