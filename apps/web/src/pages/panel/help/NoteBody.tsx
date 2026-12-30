import { Box, Typography } from '@mui/material';

import { noteBlocks } from '../../../lib/releaseNotes';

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
